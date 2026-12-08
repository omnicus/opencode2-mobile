import type { LocationRef } from "@opencode2-mobile/opencode-adapter";
import type { SQLiteDatabase } from "expo-sqlite";
import { useCallback, useEffect, useState } from "react";

import {
  type CollapsibleInboxSection,
  startSessionInbox,
  writeInboxSectionExpanded,
} from "../storage/session-inbox-repository";
import {
  type InboxPreferenceState,
  inboxPreferencesFor,
  type LocationSelection,
  nextLocationSelection,
  withSectionExpanded,
} from "./session-inbox-model";

// The search text and selected location are memory-only and reset with the connection.
export function useWorkspaceListSelection(connectionKey: string | undefined) {
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<LocationSelection>();

  useEffect(() => {
    void connectionKey;
    setSearch("");
    setSelection(undefined);
  }, [connectionKey]);

  const setLocation = useCallback(
    (nextLocation: LocationRef | undefined) => {
      setSelection((current) => nextLocationSelection(current, nextLocation, connectionKey));
    },
    [connectionKey],
  );

  return {
    location:
      selection && selection.connectionKey === connectionKey ? selection.location : undefined,
    search,
    setLocation,
    setSearch,
  };
}

export function useSessionInboxPreferences(
  db: SQLiteDatabase,
  connectionID: string | undefined,
  connectionKey: string | undefined,
  connectionUpdatedAtMs: number | undefined,
) {
  const [inboxPreferenceState, setInboxPreferenceState] = useState<InboxPreferenceState>();
  useEffect(() => {
    setInboxPreferenceState(undefined);
    if (!connectionID || !connectionKey || connectionUpdatedAtMs === undefined) return;
    let active = true;
    const nowMs = Date.now();
    // A device that cannot store its inbox start still shows one, starting now.
    void startSessionInbox(db, connectionID, connectionUpdatedAtMs, nowMs)
      .catch(() => ({ archivedExpanded: true, sinceMs: nowMs, workingExpanded: true }))
      .then((preferences) => {
        if (active) setInboxPreferenceState({ connectionKey, preferences });
      });
    return () => {
      active = false;
    };
  }, [connectionID, connectionKey, connectionUpdatedAtMs, db]);
  const inboxPreferences = inboxPreferencesFor(inboxPreferenceState, connectionKey);

  const setSectionExpanded = useCallback(
    (section: CollapsibleInboxSection, expanded: boolean) => {
      if (!connectionID || !connectionKey) return;
      setInboxPreferenceState((current) =>
        withSectionExpanded(current, connectionKey, section, expanded),
      );
      if (connectionUpdatedAtMs === undefined) return;
      // The section follows the tap even when the device cannot store it.
      void writeInboxSectionExpanded(
        db,
        connectionID,
        connectionUpdatedAtMs,
        section,
        expanded,
      ).catch(() => undefined);
    },
    [connectionID, connectionKey, connectionUpdatedAtMs, db],
  );

  return {
    archivedExpanded: inboxPreferences?.archivedExpanded ?? true,
    inboxSinceMs: inboxPreferences?.sinceMs,
    setSectionExpanded,
    workingExpanded: inboxPreferences?.workingExpanded ?? true,
  };
}
