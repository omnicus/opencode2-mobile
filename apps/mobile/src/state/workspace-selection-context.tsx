import type {
  FormInfo,
  LocationRef,
  PermissionReply,
  PermissionRequest,
  ProjectListOutput,
  SessionInfo,
} from "@opencode2-mobile/opencode-adapter";
import { useQueryClient } from "@tanstack/react-query";
import { useSQLiteContext } from "expo-sqlite";
import { createContext, type ReactNode, use, useRef } from "react";

import type { CollapsibleInboxSection } from "../storage/session-inbox-repository";
import { useConnectionRuntime } from "./connection-runtime-context";
import {
  buildInboxSections,
  type InboxSections,
  locationKey,
  recentProjectIDs,
  stabilizeInboxSections,
  uniqueLocations,
} from "./session-inbox";
import {
  type AttentionCoverage,
  addLocationInteractions,
  attentionCoverageReasons,
  attentionFreshness,
  attentionLocationFailures,
  canCheckLocationInteractions,
  createInteractionIndex,
  directoryProbesByLocation,
  discoverInboxLocations,
  failedInteractionLocations,
  failedProjectSummaries,
  historicalCandidate,
  historicalCandidates,
  interactionSessionIDs,
  isAttentionReconciling,
  knownCandidateLocations,
  projectIDsByLocation,
  protectedLocationKeys,
  sortedInteractions,
  supplementalInteractionLocations,
  unresolvedConnectionID,
} from "./session-inbox-model";
import { useSessionInboxPreferences, useWorkspaceListSelection } from "./session-inbox-preferences";
import {
  cachedAttentionLookup,
  type InboxQueryScope,
  refetchInbox,
  useActiveSessionAncestries,
  useArchiveSession,
  useEventLocationsQuery,
  useHistoricalDirectoryQueries,
  useInboxSessions,
  useLocationInteractionQueries,
  usePermissionReply,
  useProjectCatalog,
  useSelectedLocationQuery,
  useSessionAncestriesQuery,
  visibleSessionState,
} from "./session-inbox-queries";

export type { AttentionCoverage, AttentionLocationFailure } from "./session-inbox-model";

type WorkspaceSelectionContextValue = {
  archiveSession: (session: SessionInfo, archived: boolean) => Promise<void>;
  archivedExpanded: boolean;
  attentionCoverage: AttentionCoverage;
  blockedSessionIds: ReadonlySet<string>;
  fetchNextPage: () => Promise<unknown>;
  formLocations: ReadonlyMap<string, LocationRef>;
  forms: FormInfo[];
  hasNextPage: boolean;
  sessionsFetchingNextPage: boolean;
  inbox: InboxSections;
  interactionsError: boolean;
  interactionsLoading: boolean;
  location?: LocationRef;
  pendingCount: number;
  failedPermissionReplyId?: string;
  permissions: PermissionRequest[];
  projects: ProjectListOutput;
  projectsError: boolean;
  projectsLoading: boolean;
  // Projects that own a session in the inbox lists, most recent first.
  recentProjectIds: string[];
  refetch: () => Promise<unknown>;
  replyPermission: (requestID: string, sessionID: string, reply: PermissionReply) => void;
  replyingPermissionId?: string;
  search: string;
  sessionsError: boolean;
  sessionsLoading: boolean;
  setLocation: (location: LocationRef | undefined) => void;
  setSearch: (search: string) => void;
  setSectionExpanded: (section: CollapsibleInboxSection, expanded: boolean) => void;
  workingExpanded: boolean;
};

const WorkspaceSelectionContext = createContext<WorkspaceSelectionContextValue | undefined>(
  undefined,
);

// The session inbox across every project on the selected server, as the OpenCode desktop Inbox
// shows it. The device stores no project list of its own.
export function WorkspaceSelectionProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const runtime = useConnectionRuntime();
  const queryClient = useQueryClient();
  const connectionID = runtime.connectionId;
  const connectionKey = connectionID
    ? `${connectionID}\u0000${runtime.connectionUpdatedAtMs ?? 0}`
    : undefined;
  const client = runtime.restClient;
  const revision = runtime.reconciliationRevision;
  const scope: InboxQueryScope = {
    client,
    connectionReady: Boolean(client && connectionID),
    queryConnectionID: connectionID ?? unresolvedConnectionID,
    revision,
  };
  const listSelection = useWorkspaceListSelection(connectionKey);
  const { location } = listSelection;
  const inboxPreferences = useSessionInboxPreferences(
    db,
    connectionID,
    connectionKey,
    runtime.connectionUpdatedAtMs,
  );

  const catalog = useProjectCatalog(scope);
  const { projects } = catalog;
  const projectByID = new Map(projects.map((project) => [project.id, project]));
  const sessions = useInboxSessions(scope, {
    inboxSinceMs: inboxPreferences.inboxSinceMs,
    search: listSelection.search,
  });
  const { rootSessions } = sessions;
  const active = useActiveSessionAncestries(scope);

  const eventLocations = uniqueLocations(runtime.eventLocations);
  const historicalLookup = {
    hasAttention: cachedAttentionLookup(queryClient, scope.queryConnectionID),
    projectByID,
    projects,
    protectedLocationKeys: protectedLocationKeys({
      activeAncestrySessions: active.ancestry.sessions,
      attentionLocations: runtime.attentionLocations,
      projects,
    }),
    rootSessions,
  };
  const findHistoricalCandidate = (candidate: LocationRef) =>
    historicalCandidate(candidate, historicalLookup);
  const eventLocationsQuery = useEventLocationsQuery(scope, {
    activeLocationsPending: active.activeLocationsPending,
    activeLocationsResolved: active.activeLocationsResolved,
    eventLocations,
    findCandidate: findHistoricalCandidate,
    projectsQuery: catalog.projectsQuery,
  });
  const selectedLocationQuery = useSelectedLocationQuery(scope, location);

  const candidateLocations = useAccumulatedLocations(
    connectionKey,
    discoverInboxLocations({
      activeAncestrySessions: active.ancestry.sessions,
      attentionLocations: runtime.attentionLocations,
      eventLocations: eventLocationsQuery.data,
      rootSessions,
      selectedLocation: selectedLocationQuery.data,
    }),
  );
  const retirementCandidates = historicalCandidates(candidateLocations, findHistoricalCandidate);
  const directoryQueries = useHistoricalDirectoryQueries(scope, retirementCandidates);
  const directoryQueryByLocation = directoryProbesByLocation(
    retirementCandidates,
    directoryQueries,
  );
  const knownLocations = knownCandidateLocations(
    candidateLocations,
    directoryQueryByLocation,
    active.activeLocationsResolved,
  );
  const canCheckInteractions = (candidate: LocationRef) =>
    canCheckLocationInteractions(
      directoryQueryByLocation.get(locationKey(candidate)),
      active.activeLocationsPending,
      active.activeLocationsResolved,
    );
  const interactionQueries = useLocationInteractionQueries(
    scope,
    knownLocations,
    canCheckInteractions,
  );
  const interactions = createInteractionIndex();
  addLocationInteractions(interactions, knownLocations, interactionQueries);
  const blockedSessionIDs = interactionSessionIDs(interactions);
  const interactionAncestry = useSessionAncestriesQuery(scope, "interactions", blockedSessionIDs);
  const supplementalLocations = supplementalInteractionLocations(
    interactionAncestry.sessions,
    knownLocations,
  );
  const supplementalInteractionQueries = useLocationInteractionQueries(
    scope,
    supplementalLocations,
    () => true,
  );
  addLocationInteractions(interactions, supplementalLocations, supplementalInteractionQueries);
  const { forms, permissions } = sortedInteractions(interactions);

  const ancestrySessions = { ...active.ancestry.sessions, ...interactionAncestry.sessions };
  const inbox = useStableInbox(
    connectionKey,
    buildInboxSections({
      activeSessionIDs: active.activeSessionIDs,
      ancestrySessions,
      forms,
      permissions,
      projects,
      recentSince: sessions.normalizedSearch ? "all" : inboxPreferences.inboxSinceMs,
      rootSessions: sessions.visibleRootSessions,
    }),
  );

  const allLocations = [...knownLocations, ...supplementalLocations];
  const allInteractionQueries = [...interactionQueries, ...supplementalInteractionQueries];
  const failedLocations = failedInteractionLocations(allLocations, allInteractionQueries);
  const locatedSessions = [...rootSessions, ...Object.values(ancestrySessions)];
  const failureLookup = {
    projectByID,
    projectIDByLocation: projectIDsByLocation({
      eventLocations: eventLocationsQuery.data,
      projects,
      selectedLocation: selectedLocationQuery.data,
      sessions: locatedSessions,
    }),
    projects,
  };
  const failedLocationDetails = attentionLocationFailures(allLocations, allInteractionQueries, {
    ...failureLookup,
    sessions: locatedSessions,
  });
  const reconciling = isAttentionReconciling({
    activeLocationsPending: active.activeLocationsPending,
    defaultLocation: catalog.defaultLocationQuery,
    directoryQueries,
    eventLocationCount: eventLocations.length,
    eventLocationsQuery,
    interactionAncestry: interactionAncestry.query,
    interactionQueries: allInteractionQueries,
    interactionSessionCount: blockedSessionIDs.length,
    location,
    projects: catalog.projectsQuery,
    selectedLocationQuery,
    sessions: sessions.sessionsQuery,
  });
  const coverageReasons = attentionCoverageReasons({
    activeAncestryFailureCount: active.ancestry.failureCount,
    eventLocations: eventLocationsQuery.data,
    failedLocationCount: failedLocations.length,
    interactionAncestryFailureCount: interactionAncestry.failureCount,
    location,
    selectedLocationQuery,
    selectedLocationRetired: Boolean(
      location &&
        candidateLocations.some((candidate) => locationKey(candidate) === locationKey(location)) &&
        !knownLocations.some((candidate) => locationKey(candidate) === locationKey(location)),
    ),
    sessionPageFailed: sessions.sessionPageFailed,
    unmatchedSessionCount: inbox.unmatchedSessionIDs.length,
  });
  const attentionCoverage: AttentionCoverage = {
    completeness: reconciling || coverageReasons.length > 0 ? "incomplete" : "complete",
    failedLocationCount: failedLocations.length,
    failedLocations: failedLocationDetails,
    failedProjects: failedProjectSummaries(failedLocations, failureLookup),
    freshness: attentionFreshness(runtime.status, reconciling),
    knownLocationCount: allLocations.length,
    reasons: coverageReasons,
    reconciledLocationCount: allLocations.length - failedLocations.length,
    revision,
  };

  const permissionReply = usePermissionReply(
    queryClient,
    client,
    connectionID,
    interactions.permissionLocations,
  );
  const archiveSession = useArchiveSession(queryClient, client, connectionID);
  const visibleSessions = visibleSessionState(sessions.visibleSessionsQuery);

  return (
    <WorkspaceSelectionContext
      value={{
        archiveSession,
        archivedExpanded: inboxPreferences.archivedExpanded,
        attentionCoverage,
        blockedSessionIds: new Set(blockedSessionIDs),
        fetchNextPage: visibleSessions.fetchNextPage,
        formLocations: interactions.formLocations,
        forms,
        hasNextPage: visibleSessions.hasNextPage,
        sessionsFetchingNextPage: visibleSessions.sessionsFetchingNextPage,
        inbox,
        interactionsError: failedLocations.length > 0,
        interactionsLoading: reconciling,
        ...(location ? { location } : {}),
        pendingCount: permissions.length + forms.length,
        ...permissionReply.failedPermissionReply,
        permissions,
        projects,
        projectsError: catalog.projectsQuery.isError,
        projectsLoading: catalog.projectsQuery.isPending,
        recentProjectIds: recentProjectIDs([
          ...rootSessions,
          ...inbox.needsYou.map((row) => row.session),
          ...inbox.working.map((row) => row.session),
        ]).filter((projectID) => projectByID.has(projectID)),
        refetch: () =>
          refetchInbox({
            activeSessionsQuery: active.activeSessionsQuery,
            archivedSessionsQuery: sessions.archivedSessionsQuery,
            canCheck: canCheckInteractions,
            defaultLocationQuery: catalog.defaultLocationQuery,
            directoryQueries,
            interactionQueries,
            knownLocations,
            projectsQuery: catalog.projectsQuery,
            search: sessions.normalizedSearch,
            searchSessionsQuery: sessions.searchSessionsQuery,
            sessionsQuery: sessions.sessionsQuery,
            supplementalInteractionQueries,
          }),
        replyPermission: permissionReply.replyPermission,
        ...permissionReply.replyingPermission,
        search: listSelection.search,
        sessionsError: visibleSessions.sessionsError,
        sessionsLoading: visibleSessions.sessionsLoading,
        setLocation: listSelection.setLocation,
        setSearch: listSelection.setSearch,
        setSectionExpanded: inboxPreferences.setSectionExpanded,
        workingExpanded: inboxPreferences.workingExpanded,
      }}
    >
      {children}
    </WorkspaceSelectionContext>
  );
}

export function useWorkspaceSelection() {
  const value = use(WorkspaceSelectionContext);
  if (!value) throw new Error("WorkspaceSelectionProvider is missing");
  return value;
}

function useAccumulatedLocations(scopeKey: string | undefined, discovered: LocationRef[]) {
  const discoveredLocationsRef = useRef<{
    scopeKey: string | undefined;
    locations: LocationRef[];
  }>({ scopeKey: undefined, locations: [] });
  const previousLocations =
    discoveredLocationsRef.current.scopeKey === scopeKey
      ? discoveredLocationsRef.current.locations
      : [];
  const candidateLocations = uniqueLocations([...previousLocations, ...discovered]);
  discoveredLocationsRef.current = { scopeKey, locations: candidateLocations };
  return candidateLocations;
}

function useStableInbox(connectionKey: string | undefined, nextInbox: InboxSections) {
  const inboxOrderRef = useRef<{
    connectionKey: string | undefined;
    inbox: InboxSections;
  }>(undefined);
  const previousInboxOrder = inboxOrderRef.current;
  const inbox = stabilizeInboxSections(
    nextInbox,
    previousInboxOrder && previousInboxOrder.connectionKey === connectionKey
      ? previousInboxOrder.inbox
      : undefined,
  );
  inboxOrderRef.current = { connectionKey, inbox };
  return inbox;
}
