import { expect, it } from "vitest";
import { Drafts } from "./drafts";

function engine() {
  const kept = new Map<string, string>();
  const store = {
    read: async (root: string) => kept.get(root) ?? "",
    write: async (root: string, text: string) => void (text ? kept.set(root, text) : kept.delete(root)),
  };
  return { kept, store };
}

it("keeps each chat's text apart, also after a restart", async () => {
  const { store } = engine();
  const before = new Drafts(store);
  before.keep("a", "for A");
  before.keep("b", "for B");
  await before.save();
  const after = new Drafts(store);
  expect(await after.load("a")).toBe("for A");
  expect(await after.load("b")).toBe("for B");
  expect(await after.load("c")).toBe("");
});

it("removes what was emptied or sent, but not what was typed since", async () => {
  const { kept, store } = engine();
  const d = new Drafts(store);
  d.keep("a", "first");
  d.keep("a", "  ");
  d.keep("b", "first");
  d.sent("b", "first");
  d.keep("c", "second");
  d.sent("c", "first");
  await d.save();
  expect([...kept]).toEqual([["c", "second"]]);
});

it("doesn't replace what is typed while the old text is read", async () => {
  const { kept, store } = engine();
  kept.set("a", "old");
  const d = new Drafts(store);
  const load = d.load("a");
  d.keep("a", "new");
  expect(await load).toBe("new");
});

it("takes nothing along to another account", async () => {
  const { kept, store } = engine();
  const d = new Drafts(store);
  d.keep("a", "work");
  await d.leaveAccount(async () => {
    expect(kept.get("a")).toBe("work");
    kept.clear(); // The other account's own database.
  });
  await d.save();
  expect(await d.load("a")).toBe("");
  expect(kept.size).toBe(0);
});

it("writes nothing unencrypted", () => {
  new Drafts(engine().store).keep("a", "secret");
  expect(JSON.stringify({ ...localStorage })).not.toContain("secret");
});
