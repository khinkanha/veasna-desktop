// What stands at the two ends of the messages on screen.
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, expect, it, vi } from "vitest";
import type { Message, MessagePage } from "../api";
import type { ChatPages } from "../lib/chatPages";
import { ChatEnd, ToNewest } from "./ChatEnds";

afterEach(cleanup);

const page = (more_before: boolean, more_after: boolean): MessagePage => ({
  messages: [{ id: 1 } as Message],
  quoted: [],
  more_before,
  more_after,
});

function show(p: MessagePage | undefined, failed = false) {
  const refresh = vi.fn(async () => "here" as const);
  const pages = { page: () => p, failed: () => failed, refresh } as unknown as ChatPages;
  render(() => (
    <ol>
      <ChatEnd pages={pages} end="older" />
      <ChatEnd pages={pages} end="newer" />
    </ol>
  ));
  return refresh;
}

it("says that more is on the way", () => {
  show(page(true, true));
  expect(screen.getByText("Loading older messages…")).toBeTruthy();
  expect(screen.getByText("Loading newer messages…")).toBeTruthy();
});

it("says where the chat starts", () => {
  show(page(false, false));
  expect(screen.getByText("This is the start of the chat.")).toBeTruthy();
  expect(screen.queryByText(/Loading/)).toBeNull();
});

it("offers to try again", () => {
  const refresh = show(page(false, false), true);
  expect(screen.getByRole("alert").textContent).toBe("Couldn't load newer messages.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refresh).toHaveBeenCalledOnce();
});

it("says so once when nothing could be loaded", () => {
  show(undefined, true);
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByText("Couldn't load the messages.")).toBeTruthy();
});

it("goes to the newest message", () => {
  const go = vi.fn();
  render(() => <ToNewest go={go} />);
  fireEvent.click(screen.getByRole("button", { name: "Newest messages" }));
  expect(go).toHaveBeenCalledOnce();
});
