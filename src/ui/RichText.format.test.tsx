// How formatted text looks to a person and to a screen reader.
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn() }));
vi.mock("../api", () => ({
  api: { fetchLinkPreview: vi.fn().mockResolvedValue(null), openUrl },
  errorText: (e: unknown) => String(e),
}));

import { RichText } from "./RichText";

const writeText = vi.fn();

beforeEach(() => {
  openUrl.mockReset();
  writeText.mockReset();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("announces headings and list lines as such, with the numbers as typed", () => {
  render(() => <RichText text={"## Shopping\n- rice\n  - brown\n7. salt\nThanks"} />);
  expect(screen.getByRole("heading", { level: 4 }).textContent).toBe("Shopping");
  expect(screen.getAllByRole("list")).toHaveLength(1);
  expect(screen.getAllByRole("listitem").map((l) => l.textContent)).toEqual(["•rice", "◦brown", "7. salt"]);
});

it("keeps each spoiler covered until it is clicked, and covers it again", () => {
  render(() => <RichText text="||one|| and ||two||" />);
  const [first, second] = screen.getAllByRole("button", { name: "Hidden text. Click to show it." });
  expect(first.title).toBe("Hidden text. Click to show it.");

  fireEvent.click(first);
  // Its name is now the words themselves, and the other one is still covered.
  expect(screen.getByRole("button", { name: "one" })).toBe(first);
  expect(first.title).toBe("Click to hide it again.");
  expect(second.getAttribute("aria-label")).toBe("Hidden text. Click to show it.");

  fireEvent.click(first);
  expect(first.getAttribute("aria-label")).toBe("Hidden text. Click to show it.");
});

it("has no link to open in a covered spoiler, and no preview of it", () => {
  const { container } = render(() => <RichText text="||https://example.org/x||" />);
  expect(container.querySelector("a")).toBeNull();
  expect(screen.queryByRole("button", { name: "Show preview" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Hidden text. Click to show it." }));
  expect(container.querySelector("a")?.textContent).toBe("https://example.org/x");
});

it("names the language of a code block, or says how long it is", () => {
  render(() => <RichText text={"```rust\na\n```\n```\nb\nc\n```\n```\nd\n```"} />);
  expect(screen.getByText("rust")).toBeTruthy();
  expect(screen.getByText("2 lines")).toBeTruthy();
  expect(screen.getByText("1 line")).toBeTruthy();
});

it("copies the code and says so for a moment", async () => {
  vi.useFakeTimers();
  writeText.mockResolvedValue(undefined);
  render(() => <RichText text={"```\na\n b\n```"} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(writeText).toHaveBeenCalledWith("a\n b");
  expect(screen.getByRole("button", { name: "Code copied" })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Code copied");
  await vi.advanceTimersByTimeAsync(2000);
  expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
});

it("says when the code could not be copied", async () => {
  writeText.mockRejectedValue(new Error("not allowed"));
  render(() => <RichText text={"```\na\n```"} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
  expect(await screen.findByRole("button", { name: "Couldn't copy" })).toBeTruthy();
});
