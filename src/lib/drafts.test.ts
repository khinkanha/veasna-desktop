import { expect, it } from "vitest";
import { draftOf, draftSent, keepDraft } from "./drafts";

it("keeps each chat's text apart", () => {
  keepDraft("a", "for A");
  keepDraft("b", "for B");
  expect(draftOf("a")).toBe("for A");
  expect(draftOf("b")).toBe("for B");
  expect(draftOf("c")).toBe("");
});

it("forgets what was emptied or sent, but not what was typed since", () => {
  keepDraft("a", "  ");
  expect(draftOf("a")).toBe("");
  keepDraft("b", "first");
  draftSent("b", "first");
  expect(draftOf("b")).toBe("");
  keepDraft("b", "second");
  draftSent("b", "first");
  expect(draftOf("b")).toBe("second");
});

it("writes nothing to the disk", () => {
  keepDraft("a", "secret");
  expect(JSON.stringify({ ...localStorage })).not.toContain("secret");
});
