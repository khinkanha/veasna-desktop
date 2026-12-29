// The one question about devices that wait for older group messages, and the devices to look
// through once after the update (PROTOCOL §7.2.3). The app's commands are replaced by a small
// account in memory, so nothing leaves this test.
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CoreEvent, OwnDevice, WaitingDevice } from "../api";

const { account, api } = vi.hoisted(() => {
  const account = {
    devices: [] as OwnDevice[],
    waiting: [] as WaitingDevice[],
    groupsWait: false,
    checked: true,
  };
  const api = {
    ownDevices: vi.fn(async () => account.devices.map((d) => ({ ...d }))),
    devicesWaitingForGroups: vi.fn(async () => account.waiting.map((d) => ({ ...d }))),
    groupsWait: vi.fn(async () => account.groupsWait),
    devicesCheckDue: vi.fn(async () => !account.checked),
    devicesChecked: vi.fn(async () => {
      account.checked = true;
    }),
    approveDevicesForGroups: vi.fn(async (ids: string[]) => {
      account.waiting = account.waiting.filter((d) => !ids.includes(d.id));
      account.devices.forEach((d) => (d.groups ||= ids.includes(d.id)));
    }),
    devicesNotNow: vi.fn(async (ids: string[]) => {
      account.waiting.forEach((d) => (d.not_now ||= ids.includes(d.id)));
    }),
    removeDevice: vi.fn(async () => [] as string[]),
    linkDecline: vi.fn(async () => {}),
  };
  return { account, api };
});
vi.mock("../api", () => ({ api, errorText: (e: unknown) => String(e) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { createGroupsQuestion, type GroupsQuestion } from "../lib/groupsQuestion";
import { DeviceCards } from "./DeviceCards";
import { DevicesSection, GROUPS_WAIT } from "./Devices";

const DAY = 86_400_000;
const device = (id: string, name: string, over: Partial<OwnDevice> = {}): OwnDevice => ({
  id,
  name,
  this: false,
  since_ms: Date.now() - DAY,
  kind: "computer",
  seen_ms: 0,
  groups: true,
  ...over,
});
const event = (kind: CoreEvent["kind"], over: Partial<CoreEvent> = {}): CoreEvent => ({
  kind,
  contact_hex: "",
  id: 0,
  ...over,
});
/** The engine asks now. The event may get lost. */
const asks = (...ids: string[]) => account.waiting.forEach((d) => (d.asked ||= ids.includes(d.id)));
/** A device set up from the 24 words, as the engine sees it. */
const arrives = (id: string, name: string, asked = true) => {
  account.devices.push(device(id, name, { groups: false }));
  account.waiting.push({ id, not_now: false, asked });
};

const openDevices = vi.fn();
const announce = vi.fn();
const show = async (): Promise<GroupsQuestion> => {
  const question = createGroupsQuestion();
  render(() => <DeviceCards question={question} openDevices={openDevices} announce={announce} />);
  await question.start();
  return question;
};

beforeEach(() => {
  vi.clearAllMocks();
  account.devices = [device("me", "", { this: true })];
  account.waiting = [];
  account.groupsWait = false;
  account.checked = true;
});
afterEach(cleanup);

it("asks about a waiting device, and gives it the messages", async () => {
  const question = await show();
  expect(screen.queryByRole("heading")).toBeNull();
  arrives("a", "Tablet", false);
  asks("a");
  await question.onEvent(event("groups_ask"));
  expect(screen.getByRole("heading", { name: "Give older group messages to Tablet?" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Yes, give them" }));
  await waitFor(() => expect(screen.queryByRole("heading")).toBeNull());
  expect(api.approveDevicesForGroups).toHaveBeenCalledWith(["a"]);
  // Said right after the card has gone.
  await waitFor(() =>
    expect(announce).toHaveBeenCalledWith("Tablet will get your older group messages once both devices are online."),
  );
});

it("asks about several devices in one question", async () => {
  arrives("a", "Tablet");
  arrives("b", "Old laptop");
  await show();
  expect(screen.getAllByRole("heading")).toHaveLength(1);
  expect(screen.getByText("Tablet")).toBeTruthy();
  expect(screen.getByText("Old laptop")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Yes, give them" }));
  await waitFor(() => expect(api.approveDevicesForGroups).toHaveBeenCalledWith(["a", "b"]));
});

it("doesn't ask before the engine does, but asks again after a restart without an answer", async () => {
  arrives("a", "Tablet", false);
  const question = await show();
  expect(screen.queryByRole("heading")).toBeNull();
  await question.onEvent(event("devices"));
  expect(screen.queryByRole("heading")).toBeNull();
  cleanup();
  // Restarted before the engine asked: still its turn to say when.
  await show();
  expect(screen.queryByRole("heading")).toBeNull();
  cleanup();
  asks("a");
  await show();
  expect(screen.getByRole("heading", { name: "Give older group messages to Tablet?" })).toBeTruthy();
});

it("asks at the next refresh when the engine's question got lost, and only about whom it asked", async () => {
  const question = await show();
  arrives("a", "Tablet", false);
  arrives("b", "Old laptop", false);
  await question.onEvent(event("refresh"));
  expect(screen.queryByRole("heading")).toBeNull();
  asks("a");
  await question.onEvent(event("refresh"));
  expect(screen.getByRole("heading", { name: "Give older group messages to Tablet?" })).toBeTruthy();
});

it("doesn't come back after Not now", async () => {
  arrives("a", "Tablet");
  const question = await show();
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  await waitFor(() => expect(screen.queryByRole("heading")).toBeNull());
  await question.onEvent(event("refresh"));
  expect(screen.queryByRole("heading")).toBeNull();
  cleanup();
  await show();
  expect(screen.queryByRole("heading")).toBeNull();
  expect(api.approveDevicesForGroups).not.toHaveBeenCalled();
});

it("goes away when another device answered", async () => {
  arrives("a", "Tablet");
  arrives("b", "Old laptop");
  const question = await show();
  account.waiting = account.waiting.filter((d) => d.id !== "a");
  await question.onEvent(event("groups_answered", { contact_hex: "a" }));
  expect(screen.getByRole("heading", { name: "Give older group messages to Old laptop?" })).toBeTruthy();
  account.waiting = [];
  await question.onEvent(event("groups_answered", { contact_hex: "b" }));
  expect(screen.queryByRole("heading")).toBeNull();
});

it("stays and says why when the answer didn't work", async () => {
  arrives("a", "Tablet");
  await show();
  api.approveDevicesForGroups.mockRejectedValueOnce("not open");
  fireEvent.click(screen.getByRole("button", { name: "Yes, give them" }));
  expect((await screen.findByRole("alert")).textContent).toBe("not open");
  expect(screen.getByRole("heading", { name: "Give older group messages to Tablet?" })).toBeTruthy();
});

it("a device that isn't mine leads to its removal, and removes nothing by itself", async () => {
  arrives("a", "Tablet");
  const question = await show();
  fireEvent.click(screen.getByRole("button", { name: "This isn't mine" }));
  expect(openDevices).toHaveBeenCalledWith("a");
  cleanup();
  render(() => <DevicesSection tick={0} at={{ remove: "a" }} question={question} />);
  expect(await screen.findByText("Remove this device?")).toBeTruthy();
  expect(api.removeDevice).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Remove device" }));
  await waitFor(() => expect(api.removeDevice).toHaveBeenCalledWith("a"));
});

it("shows the devices once after the update", async () => {
  account.checked = false;
  account.devices.push(device("a", "Tablet"));
  await show();
  expect(screen.getByRole("heading", { name: "Are all these devices yours?" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Yes, all mine" }));
  await waitFor(() => expect(screen.queryByRole("heading")).toBeNull());
  cleanup();
  await show();
  expect(screen.queryByRole("heading")).toBeNull();
});

it("never shows them on a new installation, or when this is the only device", async () => {
  account.devices.push(device("a", "Tablet"));
  await show();
  expect(screen.queryByRole("heading")).toBeNull();
  cleanup();
  account.devices = [device("me", "", { this: true })];
  account.checked = false;
  await show();
  expect(account.checked).toBe(true);
  account.devices.push(device("b", "Phone"));
  cleanup();
  await show();
  expect(screen.queryByRole("heading")).toBeNull();
});

it("the list says who gets older group messages, and can give them later", async () => {
  account.devices.push(device("b", "Phone"));
  arrives("a", "Tablet");
  account.waiting[0]!.not_now = true;
  account.groupsWait = true;
  const question = await show();
  render(() => <DevicesSection tick={0} question={question} />);
  expect(await screen.findByText("Gets older group messages from here")).toBeTruthy();
  expect(screen.getByText("Doesn't get older group messages from here yet")).toBeTruthy();
  expect(screen.getByText(GROUPS_WAIT)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Give older group messages to Tablet" }));
  await waitFor(() => expect(api.approveDevicesForGroups).toHaveBeenCalledWith(["a"]));
  await waitFor(() => expect(screen.getAllByText("Gets older group messages from here")).toHaveLength(2));
});
