// An open chat gets a new contact object after every refresh: what the person started there stays,
// and someone reading older messages isn't sent to the end. The app's commands are replaced, so
// nothing leaves this test.
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AskedDevice, Contact, Group, GroupQuestion, Message } from "../api";

const { api, drafts } = vi.hoisted(() => ({
  api: {
    messagesAt: vi.fn(),
    pinnedMessages: vi.fn(async () => []),
    wallpaper: vi.fn(async () => null),
    contactStatuses: vi.fn(async () => []),
    onTransfer: vi.fn(async () => () => {}),
    markRead: vi.fn(async () => {}),
    groupQuestion: vi.fn(async (): Promise<GroupQuestion | null> => null),
    answerGroupDevice: vi.fn(async () => {}),
    sendText: vi.fn(async () => {}),
    react: vi.fn(async () => {}),
    avatar: vi.fn(async () => null),
    fileInfoPreview: vi.fn(async (path: string) => ({
      path,
      name: "notes.pdf",
      size: 10,
      mime_type: "application/pdf",
      thumb_url: null,
      photo: false,
    })),
  },
  drafts: { now: () => "", load: async () => "", keep: () => {}, sent: () => {} },
}));
vi.mock("../api", async (original) => ({ ...(await original<typeof import("../api")>()), api, drafts }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => ["/tmp/notes.pdf"], save: async () => null }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));

import { Chat } from "./Chat";

const contact = (root_hex: string, state = "approved") =>
  ({ root_hex, name: "Bob", state, avatar: null, badges: 0, muted_until_ms: 0, note: "" }) as unknown as Contact;
const message = (id: number, text: string) =>
  ({ id, env_id: `e${id}`, text, outgoing: false, sender_hex: "aa", hlc_ms: id * 1000, reactions: [] }) as unknown as Message;

const page = (...messages: Message[]) => ({ messages, quoted: [], more_before: false, more_after: false });

const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top }) as DOMRect;
const frame = () => new Promise((done) => requestAnimationFrame(() => done(undefined)));

beforeEach(() => {
  api.messagesAt.mockResolvedValue(page(message(1, "one"), message(2, "two")));
  for (const f of [api.groupQuestion, api.answerGroupDevice, api.sendText, api.react, openDevices]) f.mockReset();
  api.groupQuestion.mockResolvedValue(null);
  // Without a layout: a list of 1000 with 200 in view, and rows that are in view.
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(1000);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(200);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this.matches("li.msg") ? rect(10, 50) : rect(0, 200);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const openDevices = vi.fn();
const unsent = vi.fn();
function openChat(first: Contact) {
  const [who, setWho] = createSignal(first);
  const [tick, setTick] = createSignal(0);
  render(() => (
    <Chat contact={who()} contacts={[who()]} tick={tick()} back={() => {}} changed={() => {}} openProfile={() => {}} openDevices={openDevices} unsent={unsent} />
  ));
  return { setWho, nextTick: () => setTick((t) => t + 1) };
}

test("a message that arrives leaves the reply, the text, the files and the place alone", async () => {
  const { setWho, nextTick } = openChat(contact("aa"));
  await screen.findByText("two");
  await frame();
  const list = screen.getByRole("list", { name: "Messages with Bob" });
  expect(list.scrollTop).toBe(1000);
  fireEvent.click(screen.getAllByRole("button", { name: "More actions for this message" })[0]!);
  fireEvent.click(screen.getByRole("button", { name: "Reply" }));
  const box = screen.getByRole<HTMLTextAreaElement>("textbox");
  fireEvent.input(box, { target: { value: "half a sentence" } });
  fireEvent.click(screen.getByRole("button", { name: "Send files or photos" }));
  await screen.findByText("notes.pdf");
  list.scrollTop = 300;
  fireEvent.scroll(list);

  api.messagesAt.mockResolvedValue(page(message(1, "one"), message(2, "two"), message(3, "three")));
  nextTick();
  setWho(contact("aa"));
  await screen.findByText("three");
  await frame();
  await frame();

  expect(screen.getByText(/^Replying to/)).toBeTruthy();
  expect(box.value).toBe("half a sentence");
  expect(screen.getByText("notes.pdf")).toBeTruthy();
  expect(list.scrollTop).toBe(300);

  // Another chat starts afresh.
  setWho(contact("bb"));
  await waitFor(() => expect(screen.queryByText("notes.pdf")).toBeNull());
  expect(screen.queryByText(/^Replying to/)).toBeNull();
});

test("the online line starts when a request is accepted, and isn't asked again by a refresh", async () => {
  api.contactStatuses.mockClear();
  const { setWho } = openChat(contact("aa", "requested_out"));
  expect(api.contactStatuses).not.toHaveBeenCalled();
  setWho(contact("aa"));
  await waitFor(() => expect(api.contactStatuses).toHaveBeenCalledTimes(1));
  setWho(contact("aa"));
  await frame();
  expect(api.contactStatuses).toHaveBeenCalledTimes(1);
});

test("a request that is accepted marks the messages that are here as read, once", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  api.markRead.mockClear();
  const { setWho } = openChat(contact("aa", "requested_in"));
  await waitFor(() => expect(api.messagesAt).toHaveBeenCalled());
  await frame();
  await frame();
  expect(api.markRead).not.toHaveBeenCalled();
  setWho(contact("aa"));
  await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("aa", 2));
  setWho(contact("aa"));
  await frame();
  await frame();
  expect(api.markRead).toHaveBeenCalledTimes(1);
});

const group = () => ({ ...contact("cc"), name: "Trip", group: { uid_hex: "cc", title: "Trip", left: false, members: [], admins: [] } as unknown as Group }) as Contact;
const phone: AskedDevice = { id: "p", name: "Pixel", kind: "android", added_ms: 0, removed: false, said_no: false };
const asks = (...devices: AskedDevice[]) => api.groupQuestion.mockResolvedValue({ devices, disagree: false, changed: false, waits: false });

test("a group that an unknown device changed asks when it is opened, and can be read", async () => {
  api.groupQuestion.mockResolvedValue({ devices: [phone], disagree: false, changed: true, waits: true });
  openChat(group());
  await screen.findByText("two");
  const title = await screen.findByRole("heading", { name: "Pixel changed this group. Is it your device?" });
  expect(document.activeElement).not.toBe(title);
  expect(screen.queryByText(/^What you're sending is kept/)).toBeNull();
  expect(screen.getByRole("textbox")).toBeTruthy();
});

test("in a group from an unknown device the first message waits for the answer, and goes out without typing again", async () => {
  asks(phone);
  openChat(group());
  await screen.findByText("two");
  expect(screen.queryByText("Is Pixel your device?")).toBeNull();
  const box = screen.getByRole<HTMLTextAreaElement>("textbox");
  fireEvent.input(box, { target: { value: "hello" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const title = await screen.findByRole("heading", { name: "Is Pixel your device?" });
  await waitFor(() => expect(document.activeElement).toBe(title));
  expect(api.sendText).not.toHaveBeenCalled();
  expect(box.value).toBe("hello");

  // Something else tried meanwhile waits too.
  fireEvent.click(screen.getAllByRole("button", { name: "More actions for this message" })[0]!);
  fireEvent.click(screen.getByRole("button", { name: "React with 👍" }));
  await frame();
  expect(api.react).not.toHaveBeenCalled();
  fireEvent.input(box, { target: { value: "hello all" } });
  api.groupQuestion.mockResolvedValue(null);
  fireEvent.click(screen.getByRole("button", { name: "Yes, it's mine" }));
  await waitFor(() => expect(api.sendText).toHaveBeenCalledWith("cc", "hello all", null));
  expect(api.answerGroupDevice).toHaveBeenCalledWith("p", true);
  expect(api.sendText).toHaveBeenCalledTimes(1);
  expect(api.react).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Is Pixel your device?")).toBeNull();
});

test("when a member brings the group meanwhile, what was typed stays in the box and isn't sent", async () => {
  asks(phone);
  const { nextTick } = openChat(group());
  await screen.findByText("two");
  const box = screen.getByRole<HTMLTextAreaElement>("textbox");
  fireEvent.input(box, { target: { value: "hello" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("heading", { name: "Is Pixel your device?" });
  fireEvent.input(box, { target: { value: "hello, I was just" } });
  api.groupQuestion.mockResolvedValue(null);
  nextTick();
  await waitFor(() => expect(screen.queryByText("Is Pixel your device?")).toBeNull());
  await frame();
  expect(api.sendText).not.toHaveBeenCalled();
  expect(box.value).toBe("hello, I was just");
});

test("a reaction that waits is offered when the question is gone, and named when the chat is closed", async () => {
  asks(phone);
  unsent.mockReset();
  const { nextTick } = openChat(group());
  await screen.findByText("two");
  fireEvent.click(screen.getAllByRole("button", { name: "More actions for this message" })[0]!);
  fireEvent.click(screen.getByRole("button", { name: "React with 👍" }));
  await screen.findByRole("heading", { name: "Is Pixel your device?" });
  api.groupQuestion.mockResolvedValue(null);
  nextTick();
  await screen.findByRole("heading", { name: "Not sent yet: the reaction 👍" });
  expect(api.react).not.toHaveBeenCalled();
  cleanup();
  expect(unsent).toHaveBeenCalledWith("Not sent to Trip: the reaction 👍.");
});

test("after a no the group can be read, and a yes still opens it", async () => {
  asks({ ...phone, said_no: true });
  openChat(group());
  await screen.findByText(/^You can read this group but not write in it: you said Pixel isn't yours/);
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Pixel is mine" }));
  await screen.findByRole("heading", { name: "Is Pixel your device?" });
  api.groupQuestion.mockResolvedValue(null);
  fireEvent.click(screen.getByRole("button", { name: "Yes, it's mine" }));
  await screen.findByRole("textbox");
});
