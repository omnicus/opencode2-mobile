import type {
  getDefaultOpenCodeLocation,
  LocationRef,
  ProjectListOutput,
} from "@opencode2-mobile/opencode-adapter";

export type Project = ProjectListOutput[number];
export type DefaultLocation = Awaited<ReturnType<typeof getDefaultOpenCodeLocation>>;
export type LocationChoice = { key: string; label: string; location: LocationRef };
export type ProjectBrowserState = "empty" | "error" | "loading" | "projects";
export type CreateRequest = { project: Project; requested: LocationRef };
export type CreateSessionFailure = "aborted" | "failed" | "project-changed";

// Recent projects first, most recent first, then the rest in server order.
export function orderProjects(projects: Project[], recentProjectIds: string[]) {
  const recentOrder = new Map(recentProjectIds.map((projectID, index) => [projectID, index]));
  return projects
    .map((project, serverIndex) => ({ project, serverIndex }))
    .sort((first, second) => {
      const firstPosition = recentOrder.get(first.project.id);
      const secondPosition = recentOrder.get(second.project.id);
      if (firstPosition !== undefined && secondPosition !== undefined) {
        return firstPosition - secondPosition;
      }
      if (firstPosition !== undefined) return -1;
      if (secondPosition !== undefined) return 1;
      return first.serverIndex - second.serverIndex;
    })
    .map(({ project }) => project);
}

export function matchingProjects(projects: Project[], search: string) {
  return search
    ? projects.filter((project) => projectSearchText(project).includes(search))
    : projects;
}

export function projectBrowserState({
  loadFailed,
  loading,
  projectCount,
}: {
  loadFailed: boolean;
  loading: boolean;
  projectCount: number;
}): ProjectBrowserState {
  if (loading) return "loading";
  if (loadFailed) return "error";
  return projectCount === 0 ? "empty" : "projects";
}

export function emptyProjectListCopy(searching: boolean, search: string) {
  return searching
    ? { copy: "Try a project name or path.", title: `No projects match "${search.trim()}"` }
    : { copy: "This server has no projects yet.", title: "No projects" };
}

export function createSessionFailure(caught: unknown): CreateSessionFailure {
  const message = caught instanceof Error ? caught.message : undefined;
  if (message === "REQUEST_ABORTED") return "aborted";
  return message === "LOCATION_PROJECT_MISMATCH" ? "project-changed" : "failed";
}

export function creatingLocationKey(creating: CreateRequest | undefined, project: Project) {
  return creating?.project.id === project.id ? locationKey(creating.requested) : undefined;
}

export function projectLocations(
  project: Project | undefined,
  defaultLocation: DefaultLocation | undefined,
) {
  if (!project) return [];
  const isDefaultProject = defaultLocation?.project.id === project.id;
  const defaultRef = defaultLocation
    ? {
        directory: defaultLocation.directory,
      }
    : undefined;
  const mainLocation =
    isDefaultProject && defaultRef?.directory === project.canonical
      ? defaultRef
      : { directory: project.canonical };
  const choices: LocationChoice[] = [
    { key: locationKey(mainLocation), label: "Main directory", location: mainLocation },
  ];
  if (isDefaultProject && defaultRef && defaultRef.directory !== project.canonical) {
    choices.push({
      key: locationKey(defaultRef),
      label: "Server's working directory",
      location: defaultRef,
    });
  }
  for (const directory of project.sandboxes) {
    if (choices.some((choice) => choice.location.directory === directory)) continue;
    const location = { directory };
    choices.push({
      key: locationKey(location),
      label: directory.split(/[\\/]/).filter(Boolean).at(-1) || directory,
      location,
    });
  }
  return choices;
}

function locationKey(location: LocationRef) {
  return `${location.directory}\u0000${location.workspaceID ?? ""}`;
}

// The device-local draft for a session that does not exist yet. Server session IDs never take
// this shape, so it cannot collide with a real session's draft.
export const newSessionDraftID = "new-session";

// Recent projects shown above the composer. "All projects" reaches the rest.
export const maxPickerProjects = 5;

// The rows above the composer: the projects with the most recent inbox sessions, or the server's
// default project when none has a session yet. A chosen project outside them shows first, so the
// selection is always visible.
export function pickerProjects(
  projects: Project[],
  recentProjectIds: string[],
  chosenProjectID: string | undefined,
  defaultProjectID?: string,
) {
  const shownIDs = recentProjectIds.length
    ? recentProjectIds.slice(0, maxPickerProjects)
    : defaultProjectID
      ? [defaultProjectID]
      : [];
  const shown = new Set(shownIDs);
  const rows = orderProjects(projects, shownIDs).filter((project) => shown.has(project.id));
  const chosen = projects.find((project) => project.id === chosenProjectID);
  return chosen && !shown.has(chosen.id) ? [chosen, ...rows] : rows;
}

// The project's location that matches where the user last worked, or its main directory.
export function initialLocationKey(locations: LocationChoice[], lastLocation?: LocationRef) {
  const match = lastLocation
    ? locations.find((choice) => choice.location.directory === lastLocation.directory)
    : undefined;
  return (match ?? locations[0])?.key;
}

export function projectLabel(project: { canonical: string; id: string; name?: string }) {
  return (
    project.name?.trim() || project.canonical.split(/[\\/]/).filter(Boolean).at(-1) || project.id
  );
}

function projectSearchText(project: Project) {
  return `${projectLabel(project)}\n${project.canonical}\n${project.sandboxes.join("\n")}\n${project.id}`.toLocaleLowerCase();
}
