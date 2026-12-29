import { describe, expect, it } from "vitest";
import type { Message, MessagePage } from "../api";
import { answered, createChatPages, endInView, keepSame, nearEnd } from "./chatPages";

const msg = (id: number, over: Partial<Message> = {}) => ({ id, hlc_ms: id, text: `m${id}`, reply_to_id: null, ...over }) as Message;
const page = (ids: number[], over: Partial<MessagePage> = {}): MessagePage => ({
  messages: ids.map((id) => msg(id)),
  quoted: [],
  more_before: false,
  more_after: false,
  ...over,
});
const settled = () => new Promise((ok) => setTimeout(ok, 0));

/** A chat of `n` messages as the engine gives it, and what the screen shows. */
function chat(n: number) {
  const it = { root: "a", place: null as number | null, count: n, broken: false, asked: [] as (number | null)[] };
  const pages = createChatPages({
    root: () => it.root,
    place: () => it.place,
    load: async (_root, at, before, after) => {
      it.asked.push(at);
      await settled();
      if (it.broken) throw new Error("closed");
      if (at !== null && at > it.count) return null;
      const from = Math.max(1, (at ?? it.count + 1) - before);
      const to = Math.min(it.count, at === null ? it.count : at + after);
      const ids = Array.from({ length: to - from + 1 }, (_, i) => from + i);
      return page(ids, { more_before: from > 1, more_after: to < it.count });
    },
  });
  const ends = () => [pages.page()?.messages[0]?.id, pages.page()?.messages.at(-1)?.id];
  const quiet = async () => {
    for (let i = 0; i < 6; i++) await settled();
  };
  return { it, pages, ends, quiet };
}

describe("a page of a chat", () => {
  it("keeps the messages that didn't change", () => {
    const old = page([1, 2, 3]);
    const next = page([2, 3, 4]);
    next.messages[1] = msg(3, { edited: true });
    const kept = keepSame(old, next);
    expect(kept.messages[0]).toBe(old.messages[1]);
    expect(kept.messages[1]).toBe(next.messages[1]);
    expect(keepSame(old, page([1, 2, 3]))).toBe(old);
    expect(keepSame(old, page([1, 2, 3], { more_after: true }))).not.toBe(old);
  });

  it("asks for more only near an end that has more", () => {
    expect(nearEnd(page([1], { more_before: true }), 500, 9000, 600)).toBe(true);
    expect(nearEnd(page([1], { more_before: true }), 5000, 0, 600)).toBe(false);
    expect(nearEnd(page([1], { more_after: true }), 5000, 100, 600)).toBe(true);
    expect(nearEnd(page([1]), 0, 0, 600)).toBe(false);
  });

  it("counts a message as shown once its lower end is on the screen", () => {
    const screen = { top: 100, bottom: 700 };
    expect(endInView({ bottom: 690 }, screen)).toBe(true);
    expect(endInView({ bottom: 700.5 }, screen)).toBe(true);
    // Only its first lines, or all but its last one.
    expect(endInView({ bottom: 1500 }, screen)).toBe(false);
    expect(endInView({ bottom: 720 }, screen)).toBe(false);
    // Scrolled past, or not drawn.
    expect(endInView({ bottom: 90 }, screen)).toBe(false);
    expect(endInView({ bottom: 0 }, { top: 0, bottom: 0 })).toBe(false);
  });

  it("finds the message a reply answers, also outside the page", () => {
    const p = page([5, 6], { quoted: [msg(1)] });
    expect(answered(p, 6)?.id).toBe(6);
    expect(answered(p, 1)?.id).toBe(1);
    expect(answered(p, 2)).toBeUndefined();
    expect(answered(p, null)).toBeUndefined();
  });
});

describe("reading a long chat", () => {
  it("goes up to the start and back to the newest, and stays small", async () => {
    const { it: c, pages, ends, quiet } = chat(1000);
    pages.reset();
    void pages.refresh();
    await quiet();
    expect(ends()).toEqual([801, 1000]);
    for (const at of [820, 690, 560, 430, 300, 170, 40]) {
      c.place = at;
      pages.scrolled(100, 5000, 600);
      await quiet();
      expect(pages.page()!.messages.some((m) => m.id === at)).toBe(true);
      expect(pages.page()!.messages.length).toBeLessThanOrEqual(301);
    }
    expect(ends()).toEqual([1, 190]);
    expect(pages.page()!.more_before).toBe(false);
    c.place = null;
    pages.refresh();
    await quiet();
    expect(ends()).toEqual([801, 1000]);
  });

  it("stays where the person reads when new messages come", async () => {
    const { it: c, pages, ends, quiet } = chat(1000);
    pages.reset();
    void pages.refresh();
    await quiet();
    c.place = 500;
    for (let i = 0; i < 50; i++) {
      c.count += 10;
      pages.refresh();
    }
    await quiet();
    expect(ends()).toEqual([350, 650]);
    expect(pages.page()!.more_after).toBe(true);
    expect(c.asked.length).toBe(2);
  });

  it("asks once per place, not at every step of the scroll", async () => {
    const { it: c, pages, quiet } = chat(1000);
    pages.reset();
    void pages.refresh();
    await quiet();
    c.place = 820;
    for (let i = 0; i < 20; i++) pages.scrolled(100, 5000, 600);
    await quiet();
    pages.scrolled(100, 5000, 600);
    await quiet();
    expect(c.asked).toEqual([null, 820]);
  });

  it("goes to a message before anything else is read, and says when it is gone", async () => {
    const { it: c, pages, ends, quiet } = chat(1000);
    pages.reset();
    void pages.refresh();
    await quiet();
    const going = pages.goTo(300, () => (c.place = 300));
    pages.refresh();
    expect(await going).toBe("here");
    await quiet();
    expect(ends()).toEqual([150, 450]);
    expect(await pages.goTo(5000, () => (c.place = 5000))).toBe("gone");
    expect(ends()).toEqual([150, 450]);
  });

  it("starts at a message without reading the newest first", async () => {
    const { it: c, pages, ends, quiet } = chat(1000);
    pages.reset();
    expect(await pages.goTo(300, () => (c.place = 300))).toBe("here");
    await quiet();
    expect(c.asked).toEqual([300]);
    expect(ends()).toEqual([150, 450]);
  });

  it("offers to try again after a failure, and doesn't try by itself", async () => {
    const { it: c, pages, ends, quiet } = chat(1000);
    pages.reset();
    void pages.refresh();
    await quiet();
    c.broken = true;
    c.place = 820;
    pages.scrolled(100, 5000, 600);
    await quiet();
    expect(pages.failed()).toBe(true);
    expect(ends()).toEqual([801, 1000]);
    pages.scrolled(100, 5000, 600);
    await quiet();
    expect(c.asked.length).toBe(2);
    c.broken = false;
    pages.refresh();
    await quiet();
    expect(pages.failed()).toBe(false);
    expect(ends()).toEqual([670, 970]);
  });

  it("doesn't jump when the chat was left and opened again meanwhile", async () => {
    const { it: c, pages, ends, quiet } = chat(1000);
    const open = (root: string) => {
      c.root = root;
      pages.reset();
      void pages.refresh();
    };
    open("a");
    await quiet();
    let jumped = false;
    const going = pages.goTo(300, () => (jumped = true));
    open("b");
    open("a");
    expect(await going).toBe("left");
    await quiet();
    expect(jumped).toBe(false);
    expect(ends()).toEqual([801, 1000]);
    // Also when the answer was already on its way.
    const late = pages.goTo(300, () => (jumped = true));
    await settled();
    open("b");
    open("a");
    expect(await late).toBe("left");
    await quiet();
    expect(jumped).toBe(false);
    expect(ends()).toEqual([801, 1000]);
  });

  it("never shows one chat's messages in another", async () => {
    const { it: c, pages, quiet } = chat(10);
    pages.reset();
    void pages.refresh();
    c.root = "b";
    pages.reset();
    void pages.refresh();
    expect(pages.page()).toBeUndefined();
    await quiet();
    expect(c.asked).toEqual([null]);
    expect(pages.page()!.messages).toHaveLength(10);
  });
});
