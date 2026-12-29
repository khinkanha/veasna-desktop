// A poll's card and the form for a new one. The app's commands are replaced, so nothing leaves this test.
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Poll } from "../api";

const { api } = vi.hoisted(() => ({ api: { vote: vi.fn(async () => {}), closePoll: vi.fn(async () => {}) } }));
vi.mock("../api", () => ({ api, errorText: (e: unknown) => String(e) }));

import { PollBody, PollForm } from "./Poll";

const poll = (over: Partial<Poll> = {}): Poll => ({
  question: "Lunch?",
  several: false,
  answers: [
    { text: "Rice", mine: false, voters: [{ root_hex: "bb", name: "Bo" }] },
    { text: "Soup", mine: false, voters: [] },
  ],
  people: 1,
  closed: false,
  can_vote: true,
  can_close: false,
  my_vote_missing: false,
  my_vote_differs: false,
  author_gone: false,
  includes_left: false,
  some_cannot_vote: false,
  ...over,
});
const withMine = (mine: number[], over: Partial<Poll> = {}) =>
  poll({ ...over, answers: poll().answers.map((a, i) => ({ ...a, mine: mine.includes(i) })) });

const noWait = () => Promise.resolve();

/** Without a question about a device everything goes at once. */
let sends = (_key: string, act: () => unknown) => void act();

function card(first: Poll) {
  const [now, setNow] = createSignal(first);
  render(() => <PollBody envId="e1" poll={now()} changed={noWait} sends={sends} />);
  return setNow;
}

beforeEach(() => {
  vi.clearAllMocks();
  sends = (_key, act) => void act();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
});
afterEach(cleanup);

it("votes with one press, and takes the vote back", async () => {
  const setNow = card(poll());
  expect(screen.getByText("Everyone here can see what you vote for.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Soup, 0 votes, 0 percent" }));
  await waitFor(() => expect(api.vote).toHaveBeenCalledWith("e1", [1]));
  setNow(withMine([1]));
  const mine = screen.getByRole("button", { name: /^Soup.*your choice$/ });
  expect(mine.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(await screen.findByRole("button", { name: "Take back my vote" }));
  await waitFor(() => expect(api.vote).toHaveBeenLastCalledWith("e1", []));
});

it("sends several answers only with Vote, and keeps the ticks when others vote", async () => {
  const setNow = card(poll({ several: true }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^Soup/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^Rice/ }));
  expect(api.vote).not.toHaveBeenCalled();
  setNow(poll({ several: true, people: 2 }));
  expect(screen.getByRole("checkbox", { name: /^Soup/ }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Vote" }));
  await waitFor(() => expect(api.vote).toHaveBeenCalledWith("e1", [0, 1]));
});

it("sends the newest choice once after the vote that is on its way", async () => {
  let done = () => {};
  api.vote.mockImplementationOnce(() => new Promise<void>((r) => (done = r)));
  card(poll());
  fireEvent.click(screen.getByRole("button", { name: /^Soup/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Rice/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Soup/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Rice/ }));
  expect(api.vote).toHaveBeenCalledTimes(1);
  done();
  await waitFor(() => expect(api.vote).toHaveBeenCalledTimes(2));
  expect(api.vote).toHaveBeenLastCalledWith("e1", [0]);
});

it("keeps ticks made while a vote is on its way", async () => {
  const setNow = card(poll({ several: true }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^Soup/ }));
  fireEvent.click(screen.getByRole("button", { name: "Vote" }));
  fireEvent.click(screen.getByRole("checkbox", { name: /^Rice/ }));
  setNow(withMine([1], { several: true }));
  expect(screen.getByRole("checkbox", { name: /^Rice/ }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Change my vote" }));
  await waitFor(() => expect(api.vote).toHaveBeenLastCalledWith("e1", [0, 1]));
});

it("holds a vote and closing for the question about a device", async () => {
  const held = new Map<string, () => unknown>();
  sends = (key, act) => void held.set(key, act);
  card(poll({ can_close: true }));
  fireEvent.click(screen.getByRole("button", { name: /^Soup/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Rice/ }));
  fireEvent.click(screen.getByRole("button", { name: "Close poll…" }));
  expect(api.vote).not.toHaveBeenCalled();
  expect(screen.queryByRole("heading")).toBeNull();
  for (const act of held.values()) act();
  await waitFor(() => expect(api.vote).toHaveBeenCalledWith("e1", [0]));
  expect(api.vote).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("heading", { name: "Close this poll?" })).toBeTruthy();
});

it("shows who voted", () => {
  card(poll());
  expect(screen.queryByText("Bo")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show who voted" }));
  expect(screen.getByRole("list", { name: "Voted for Rice" }).textContent).toBe("Bo");
});

it("closes only after a question, and says why it can't", async () => {
  api.closePoll.mockRejectedValueOnce("Older messages are still being read. Try again later.");
  card(poll({ can_close: true }));
  fireEvent.click(screen.getByRole("button", { name: "Close poll…" }));
  expect(screen.getByRole("heading", { name: "Close this poll?" })).toBeTruthy();
  expect(api.closePoll).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close poll" }));
  expect((await screen.findByRole("alert")).textContent).toContain("still being read");
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Close poll" }).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Close poll" }));
  await waitFor(() => expect(screen.queryByRole("heading")).toBeNull());
});

it("has nothing to press for a vote once it is closed", () => {
  card(withMine([0], { closed: true, can_vote: false }));
  expect(screen.getByText(/Closed/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Rice/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Take back my vote" })).toBeNull();
  expect(screen.getByText("Your choice")).toBeTruthy();
});

it("explains a wrong poll next to its fields, and sends a right one", async () => {
  const send = vi.fn(async () => {});
  const close = vi.fn();
  render(() => <PollForm send={send} close={close} />);
  fireEvent.click(screen.getByRole("button", { name: "Send poll" }));
  const question = screen.getByRole("textbox", { name: "Question" });
  expect(document.getElementById(question.getAttribute("aria-describedby")!)?.textContent).toBe("Write a question.");
  expect(document.activeElement).toBe(question);
  expect(send).not.toHaveBeenCalled();
  fireEvent.input(question, { target: { value: "Lunch?" } });
  expect(screen.queryByText("Write a question.")).toBeNull();
  fireEvent.input(screen.getByRole("textbox", { name: "Answer 1" }), { target: { value: "Rice" } });
  fireEvent.input(screen.getByRole("textbox", { name: "Answer 2" }), { target: { value: "Soup" } });
  fireEvent.click(screen.getByRole("button", { name: "Add an answer" }));
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Answer 3" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Allow several answers" }));
  fireEvent.click(screen.getByRole("button", { name: "Send poll" }));
  await waitFor(() => expect(send).toHaveBeenCalledWith("Lunch?", ["Rice", "Soup", ""], true));
  await waitFor(() => expect(close).toHaveBeenCalled());
});

it("asks before a typed poll is thrown away", () => {
  const close = vi.fn();
  render(() => <PollForm send={noWait} close={close} />);
  fireEvent.input(screen.getByRole("textbox", { name: "Question" }), { target: { value: "Lunch?" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep writing" }));
  expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Question" }).value).toBe("Lunch?");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Throw away" }));
  expect(close).toHaveBeenCalledTimes(1);
});

it("opens again with what was typed when the window closes it by itself", () => {
  const close = vi.fn();
  render(() => <PollForm send={noWait} close={close} />);
  const question = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Question" });
  fireEvent.input(question, { target: { value: "Lunch?" } });
  const dialog = question.closest("dialog")!;
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  dialog.open = false;
  fireEvent(dialog, new Event("close"));
  expect(dialog.open).toBe(true);
  expect(question.value).toBe("Lunch?");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep writing" }));
  expect(close).not.toHaveBeenCalled();
});

it("closes the question about closing when the window does it by itself", () => {
  card(poll({ can_close: true }));
  fireEvent.click(screen.getByRole("button", { name: "Close poll…" }));
  const dialog = screen.getByRole("heading", { name: "Close this poll?" }).closest("dialog")!;
  dialog.open = false;
  fireEvent(dialog, new Event("close"));
  expect(screen.queryByRole("heading")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close poll…" }));
  expect(screen.getByRole("heading", { name: "Close this poll?" })).toBeTruthy();
});
