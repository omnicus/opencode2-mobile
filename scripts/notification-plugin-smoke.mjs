import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const directory = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
async function get(path) {
  const { stdout } = await promisify(execFile)(
    "opencode",
    ["api", "get", path, "--header", `x-opencode-directory:${directory}`],
    { timeout: 30_000 },
  );
  return JSON.parse(stdout).data;
}

const plugins = await get("/api/plugin");
const path = `${directory}/packages/opencode-notification-plugin/dist`;
const plugin = plugins.find(
  (entry) =>
    entry.source.type === "local" &&
    (entry.source.path === path || entry.source.path === `${path}/index.js`),
);

if (plugin?.state.status !== "active") {
  console.error("FAIL: notification plugin is not active in the OpenCode server");
  if (plugin?.state.ref) console.error(`Server log reference: ${plugin.state.ref}`);
  process.exitCode = 1;
} else if (!plugin.features.gui || !plugin.features.tui || !plugin.features.rpc) {
  console.error("FAIL: notification plugin is missing GUI, TUI, or RPC support");
  process.exitCode = 1;
} else {
  const data = await get(`/api/plugin/gui?id=${plugin.id}&include=files`);
  const files = new Set(data.files?.map((file) => file.path));
  if (data.filesError || !files.has("plugin.toml") || !files.has("init.ts")) {
    console.error("FAIL: notification plugin is missing its Desktop manifest or entry point");
    process.exitCode = 1;
  } else {
    console.log("PASS: notification plugin is active and serves its Desktop GUI");
  }
}
