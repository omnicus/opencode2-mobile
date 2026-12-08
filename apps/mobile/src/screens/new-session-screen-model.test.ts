import { expect, test } from "@jest/globals";

import {
  createSessionFailure,
  creatingLocationKey,
  emptyProjectListCopy,
  initialLocationKey,
  matchingProjects,
  orderProjects,
  type Project,
  pickerProjects,
  projectBrowserState,
  projectLabel,
  projectLocations,
} from "./new-session-screen-model";

function project(id: string, canonical = `/projects/${id}`, sandboxes: string[] = []): Project {
  return { canonical, id, sandboxes, time: { active: 1, created: 1, updated: 1 } };
}

test("orders recent projects, most recent first, before the server order", () => {
  const projects = [project("a"), project("b"), project("c"), project("d")];

  expect(orderProjects(projects, ["d", "b"]).map(({ id }) => id)).toEqual(["d", "b", "a", "c"]);
});

test("matches projects by label, path, worktree, and id", () => {
  const projects = [project("alpha"), project("beta", "/projects/beta", ["/worktrees/feature"])];

  expect(matchingProjects(projects, "")).toBe(projects);
  expect(matchingProjects(projects, "feature").map(({ id }) => id)).toEqual(["beta"]);
  expect(matchingProjects(projects, "missing")).toEqual([]);
});

test("labels projects by name, final path segment, then id", () => {
  expect(projectLabel({ canonical: "/projects/alpha", id: "a", name: " Alpha " })).toBe("Alpha");
  expect(projectLabel({ canonical: "C:\\work\\beta\\", id: "b", name: " " })).toBe("beta");
  expect(projectLabel({ canonical: "/", id: "root" })).toBe("root");
});

test("offers the main directory, the server directory, and remaining worktrees", () => {
  const beta = project("beta", "/projects/beta", ["/worktrees/current", "/worktrees/other/"]);
  const defaultLocation = {
    directory: "/worktrees/current",
    project: { canonical: beta.canonical, directory: beta.canonical, id: beta.id },
  };

  expect(projectLocations(undefined, defaultLocation)).toEqual([]);
  expect(
    projectLocations(beta, defaultLocation).map(({ label, location }) => [label, location]),
  ).toEqual([
    ["Main directory", { directory: "/projects/beta" }],
    ["Server's working directory", { directory: "/worktrees/current" }],
    ["other", { directory: "/worktrees/other/" }],
  ]);
  expect(
    projectLocations(beta, { ...defaultLocation, directory: beta.canonical }).map(
      ({ label }) => label,
    ),
  ).toEqual(["Main directory", "current", "other"]);
  expect(projectLocations(beta, undefined).map(({ key }) => key)).toEqual([
    "/projects/beta\u0000",
    "/worktrees/current\u0000",
    "/worktrees/other/\u0000",
  ]);
  expect(
    projectLocations(project("root", "/projects/root", ["/"]), undefined).map(({ label }) => label),
  ).toEqual(["Main directory", "/"]);
});

test("finds the location being created for the shown project", () => {
  const alpha = project("alpha");
  const requested = { directory: "/worktrees/alpha", workspaceID: "workspace-alpha" };

  expect(creatingLocationKey(undefined, alpha)).toBeUndefined();
  expect(creatingLocationKey({ project: project("beta"), requested }, alpha)).toBeUndefined();
  expect(creatingLocationKey({ project: alpha, requested }, alpha)).toBe(
    "/worktrees/alpha\u0000workspace-alpha",
  );
});

test("chooses the project browser state in loading, error, empty, list order", () => {
  expect(projectBrowserState({ loadFailed: true, loading: true, projectCount: 0 })).toBe("loading");
  expect(projectBrowserState({ loadFailed: true, loading: false, projectCount: 1 })).toBe("error");
  expect(projectBrowserState({ loadFailed: false, loading: false, projectCount: 0 })).toBe("empty");
  expect(projectBrowserState({ loadFailed: false, loading: false, projectCount: 2 })).toBe(
    "projects",
  );
});

test("describes an empty project list with or without a search", () => {
  expect(emptyProjectListCopy(true, "  Gamma ")).toEqual({
    copy: "Try a project name or path.",
    title: 'No projects match "Gamma"',
  });
  expect(emptyProjectListCopy(false, " ")).toEqual({
    copy: "This server has no projects yet.",
    title: "No projects",
  });
});

test("classifies session creation failures", () => {
  expect(createSessionFailure(new Error("REQUEST_ABORTED"))).toBe("aborted");
  expect(createSessionFailure(new Error("LOCATION_PROJECT_MISMATCH"))).toBe("project-changed");
  expect(createSessionFailure(new Error("boom"))).toBe("failed");
  expect(createSessionFailure("REQUEST_ABORTED")).toBe("failed");
});

test("the picker lists recent projects in order and shows another choice first", () => {
  const projects = [project("a"), project("b"), project("c")];

  expect(pickerProjects(projects, ["b", "a"], "a").map(({ id }) => id)).toEqual(["b", "a"]);
  expect(pickerProjects(projects, ["b", "a"], "c").map(({ id }) => id)).toEqual(["c", "b", "a"]);
  expect(pickerProjects(projects, [], undefined)).toEqual([]);
});

test("the picker falls back to the server's default project and caps recent projects", () => {
  const projects = ["a", "b", "c", "d", "e", "f", "g"].map((id) => project(id));

  expect(pickerProjects(projects, [], undefined, "c").map(({ id }) => id)).toEqual(["c"]);
  expect(pickerProjects(projects, ["a"], undefined, "c").map(({ id }) => id)).toEqual(["a"]);
  expect(
    pickerProjects(projects, ["g", "f", "e", "d", "c", "b", "a"], undefined).map(({ id }) => id),
  ).toEqual(["g", "f", "e", "d", "c"]);
});

test("a new session's location follows the last one worked in, or the main directory", () => {
  const locations = projectLocations(project("b", "/projects/b", ["/worktrees/b-fix"]), undefined);

  expect(initialLocationKey(locations, { directory: "/worktrees/b-fix" })).toBe(locations[1]?.key);
  expect(initialLocationKey(locations, { directory: "/elsewhere" })).toBe(locations[0]?.key);
  expect(initialLocationKey(locations)).toBe(locations[0]?.key);
  expect(initialLocationKey([])).toBeUndefined();
});
