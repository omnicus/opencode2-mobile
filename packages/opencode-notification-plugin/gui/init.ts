import plugin from "@opencode/plugin";

const commands = {
  status: "Show mobile notification status",
  pause: "Pause mobile notifications",
  enable: "Enable mobile notifications",
} as const;
type Operation = keyof typeof commands;
type Delivery = { enabled: boolean; updatedAtMs: number; v: 1 };

function isDelivery(value: unknown): value is Delivery {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<Delivery>;
  return (
    state.v === 1 &&
    typeof state.enabled === "boolean" &&
    typeof state.updatedAtMs === "number" &&
    Number.isSafeInteger(state.updatedAtMs) &&
    state.updatedAtMs >= 0
  );
}

export default plugin.defineWindow((ctx) => {
  const { Server, Servers, App, Toast } = ctx.services;
  let server = Servers.Current();
  let state: Delivery | undefined;
  let busy = false;
  let generation = 0;

  const toggle = ctx.AddTitlebarItem({
    id: "delivery",
    show: () => {
      if (!state || server !== Servers.Current()) return undefined;
      return {
        busy,
        icon: "notifications",
        label: state.enabled ? "Notifications on" : "Notifications paused",
        pressed: state.enabled,
        title: "Mobile notifications",
      };
    },
    run: () => {
      if (state && server === Servers.Current()) run(state.enabled ? "pause" : "enable");
    },
  });

  // Keep the newest state when a poll and a command answer out of order.
  function accept(next: Delivery) {
    if (state && next.updatedAtMs < state.updatedAtMs) return;
    state = next;
    toggle.Refresh();
  }

  async function run(operation: Operation, silent = false) {
    if (busy || server !== Servers.Current()) return;
    const current = ++generation;
    const previous = state;
    if (!silent) {
      busy = true;
      toggle.Refresh();
    }
    try {
      const response = await Server.RpcAsync<{ output?: unknown }>(ctx.id, operation, {});
      if (generation !== current || server !== Servers.Current()) return;
      const next = response.json?.output ?? response.json;
      if (!response.ok || !isDelivery(next)) throw new Error("Invalid notification status");
      accept(next);
      if (!silent) {
        Toast.Success(
          next.enabled ? "Mobile notifications enabled" : "Mobile notifications paused",
        );
      }
    } catch {
      if (generation !== current || server !== Servers.Current()) return;
      if (state === previous) state = undefined;
      if (!silent) Toast.Error("The notification broker could not be reached");
    } finally {
      if (generation === current) {
        busy = false;
        toggle.Refresh();
      }
    }
  }

  for (const operation of ["status", "pause", "enable"] as const) {
    ctx.AddCommand({
      group: "Notifications",
      id: operation,
      run: () => run(operation),
      slash: { name: `notifications-${operation}` },
      title: commands[operation],
    });
  }

  const refresh = () => run("status", true);
  function reset(connected: boolean) {
    generation++;
    server = Servers.Current();
    state = undefined;
    busy = false;
    toggle.Refresh();
    if (connected) task.spawn(refresh);
  }
  App.RouteChanged.Connect(() => {
    if (server !== Servers.Current()) reset(true);
  });
  Server.Connected.Connect(reset);
  Server.OnEvent<unknown>(`rpc.${ctx.id}.changed`).Connect((event) => {
    if (event.serverId === server && isDelivery(event.data)) accept(event.data);
  });
  task.spawn(refresh);
  // The broker CLI can pause delivery without going through this plugin.
  setInterval(refresh, 60_000);
});
