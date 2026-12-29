// Leaving a group that came from an unknown own device (PROTOCOL §7.2.4). The app's commands are
// replaced, so nothing leaves this test.
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AskedDevice, Contact, Group, GroupQuestion } from "../api";

const { api } = vi.hoisted(() => ({
  api: {
    groupQuestion: vi.fn(async (): Promise<GroupQuestion | null> => null),
    answerGroupDevice: vi.fn(async () => {}),
    leaveGroup: vi.fn(async () => {}),
    groups: vi.fn(async (): Promise<Group[]> => []),
    updateGroup: vi.fn(async () => {}),
    avatar: vi.fn(async () => null),
    wallpaper: vi.fn(async () => null),
  },
}));
vi.mock("../api", async (original) => ({ ...(await original<typeof import("../api")>()), api }));

import { GroupPage } from "./GroupPage";

const group = { uid_hex: "cc", title: "Trip", left: false, members: [], admins: [], owner_hex: "", notice: "" } as unknown as Group;
const phone: AskedDevice = { id: "p", name: "Pixel", kind: "android", added_ms: 0, removed: false, said_no: false };
const done = vi.fn();
const open = () =>
  render(() => <GroupPage group={group} contacts={[]} back={() => {}} openDevices={() => {}} tick={0} done={done} />);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

test("a group closed after a no is left on this computer at once", async () => {
  api.groupQuestion.mockResolvedValue({ devices: [{ ...phone, said_no: true }], disagree: false, changed: false, waits: false });
  open();
  await screen.findByText(/^The group goes from this computer only/);
  fireEvent.click(screen.getByRole("button", { name: "Leave group" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, leave" }));
  await waitFor(() => expect(done).toHaveBeenCalledWith(null));
  expect(api.leaveGroup).toHaveBeenCalledWith("cc");
});

test("before an answer, leaving asks first", async () => {
  api.groupQuestion.mockResolvedValue({ devices: [phone], disagree: false, changed: false, waits: false });
  open();
  fireEvent.click(screen.getByRole("button", { name: "Leave group" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, leave" }));
  await screen.findByRole("heading", { name: "Is Pixel your device?" });
  expect(api.leaveGroup).not.toHaveBeenCalled();
  api.groupQuestion.mockResolvedValue(null);
  fireEvent.click(screen.getByRole("button", { name: "Yes, it's mine" }));
  await waitFor(() => expect(done).toHaveBeenCalledWith("cc"));
});

test("people the other device added stay when a waiting change is saved", async () => {
  api.groupQuestion.mockResolvedValue({ devices: [phone], disagree: false, changed: true, waits: false });
  const member = (root_hex: string, name: string, me = false) => ({ root_hex, name, me });
  const before = { ...group, members: [member("me", "Me", true), member("b", "Bob"), member("c", "Chan")] } as unknown as Group;
  const people = ["Bob", "Chan", "Eve"].map((name) => ({ root_hex: name[0]!.toLowerCase(), name, state: "approved", avatar: null }) as unknown as Contact);
  render(() => <GroupPage group={before} contacts={people} back={() => {}} openDevices={() => {}} tick={0} done={done} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /Eve/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Chan/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByRole("heading", { name: "Pixel changed this group. Is it your device?" });
  expect(api.updateGroup).not.toHaveBeenCalled();
  // The answer brings Dan.
  api.groups.mockResolvedValue([{ ...before, title: "Trip 2", members: [...before.members, member("d", "Dan")] } as unknown as Group]);
  api.groupQuestion.mockResolvedValue(null);
  fireEvent.click(screen.getByRole("button", { name: "Yes, it's mine" }));
  await waitFor(() => expect(api.updateGroup).toHaveBeenCalledWith("cc", null, ["b", "d", "e"]));
});
