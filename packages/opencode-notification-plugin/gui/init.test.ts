import { afterEach, beforeEach, expect, it, vi } from "vitest";

import init from "./init";

vi.mock("@opencode/plugin", () => ({ default: { defineWindow: (setup: unknown) => setup } }));

const id = "opencode-mobile-notifications";
const paused = { enabled: false, updatedAtMs: 1000, v: 1 };
const enabled = { enabled: true, updatedAtMs: 2000, v: 1 };
const rpc = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("task", { spawn: (callback: () => void) => callback() });
  rpc.mockReset().mockResolvedValue({ ok: true, json: { output: paused } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup() {
  const commands: CommandSpec[] = [];
  let toggle!: TitlebarItemSpec;
  let server = "local";
  const connected = vi.fn();
  const route = vi.fn();
  const changed = vi.fn();
  const onEvent = vi.fn(() => ({ Connect: changed }));
  const toast = { Success: vi.fn(), Error: vi.fn() };
  const start = init as unknown as (ctx: Partial<WindowContext>) => void;
  start({
    id,
    AddCommand: (command) => {
      commands.push(command);
      return { Refresh: vi.fn(), Withdraw: vi.fn() };
    },
    AddTitlebarItem: (item) => {
      toggle = item;
      return { Refresh: vi.fn(), Withdraw: vi.fn() };
    },
    services: {
      App: { RouteChanged: { Connect: route } },
      Server: { Connected: { Connect: connected }, OnEvent: onEvent, RpcAsync: rpc },
      Servers: { Current: () => server },
      Toast: toast,
    } as unknown as WindowServices,
  });
  return {
    commands,
    toggle,
    toast,
    onEvent,
    emit: (data: unknown, serverId = server) => changed.mock.calls[0][0]({ data, serverId }),
    connect: (live: boolean) => connected.mock.calls[0][0](live),
    switchServer: (key: string) => {
      server = key;
      route.mock.calls[0][0]();
    },
  };
}

it("registers the TUI slash commands and asks for status without a toast", async () => {
  const { commands, toggle, toast } = setup();
  expect(commands.map((command) => [command.id, command.slash?.name])).toEqual([
    ["status", "notifications-status"],
    ["pause", "notifications-pause"],
    ["enable", "notifications-enable"],
  ]);
  expect(toggle.show()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(0);
  expect(rpc).toHaveBeenCalledWith(id, "status", {});
  expect(toast.Success).not.toHaveBeenCalled();
  expect(toggle.show()).toMatchObject({ label: "Notifications paused", pressed: false });
});

it("toggles delivery and blocks duplicate clicks while the RPC is pending", async () => {
  const { toggle, toast } = setup();
  await vi.advanceTimersByTimeAsync(0);
  rpc.mockResolvedValueOnce({ ok: true, json: enabled });
  toggle.run?.();
  toggle.run?.();
  expect(toggle.show()?.busy).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenLastCalledWith(id, "enable", {});
  expect(toggle.show()).toMatchObject({ label: "Notifications on", pressed: true, busy: false });
  expect(toast.Success).toHaveBeenCalledWith("Mobile notifications enabled");
  rpc.mockResolvedValueOnce({ ok: true, json: { output: { ...paused, updatedAtMs: 3000 } } });
  toggle.run?.();
  await vi.advanceTimersByTimeAsync(0);
  expect(rpc).toHaveBeenLastCalledWith(id, "pause", {});
  expect(toggle.show()?.pressed).toBe(false);
});

it("keeps a newer event over a stale poll, then picks up a broker CLI change", async () => {
  const { toggle, emit, onEvent } = setup();
  expect(onEvent).toHaveBeenCalledWith(`rpc.${id}.changed`);
  emit(enabled);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle.show()?.pressed).toBe(true);
  rpc.mockResolvedValueOnce({ ok: true, json: { ...paused, updatedAtMs: 3000 } });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(toggle.show()?.pressed).toBe(false);
});

it("discards old server events and replies and refreshes after reconnect", async () => {
  rpc.mockResolvedValueOnce({ ok: true, json: enabled });
  const { toggle, switchServer, emit, connect } = setup();
  switchServer("other");
  await vi.advanceTimersByTimeAsync(0);
  emit(enabled, "local");
  expect(toggle.show()?.pressed).toBe(false);
  connect(false);
  expect(toggle.show()).toBeUndefined();
  connect(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle.show()?.pressed).toBe(false);
});

it("hides invalid status and reports failed commands", async () => {
  rpc.mockResolvedValueOnce({ ok: true, json: { ...enabled, enabled: "false" } });
  const { commands, toggle, toast } = setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle.show()).toBeUndefined();
  expect(toast.Error).not.toHaveBeenCalled();
  rpc.mockResolvedValueOnce({ ok: false, json: enabled });
  await commands.find((command) => command.id === "pause")?.run();
  expect(toast.Error).toHaveBeenCalledWith("The notification broker could not be reached");
  expect(toggle.show()).toBeUndefined();
});
