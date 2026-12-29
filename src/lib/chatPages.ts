// The messages of the chat on screen, a part at a time. The app holds the messages around what the
// person looks at and asks for the part around it again when they come near either end, or when
// something changed. So a long chat stays small, and what the engine gives is always one piece: no
// message is there twice, none is left out.
import { createSignal } from "solid-js";
import type { Message, MessagePage } from "../api";

/** Messages on either side of the one in view. */
export const AROUND = 150;
/** Messages shown when the newest is in view. */
export const NEWEST = 200;
/** Asks for more when fewer than this many screens are left. */
const SCREENS_LEFT = 2;

/** `at`: around this message; null: the newest. The answer is null when it isn't on this computer. */
export type LoadPage = (rootHex: string, at: number | null, before: number, after: number) => Promise<MessagePage | null>;

/** What became of a request: "gone" when the message isn't here, "left" when the chat was closed. */
export type Asked = "here" | "gone" | "failed" | "left";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `next`, with the messages that didn't change taken from `old`: their rows aren't drawn again. */
export function keepSame(old: MessagePage | undefined, next: MessagePage): MessagePage {
  if (!old) return next;
  const known = new Map(old.messages.map((m) => [m.id, m]));
  const messages = next.messages.map((m) => {
    const was = known.get(m.id);
    return was && same(was, m) ? was : m;
  });
  const unchanged =
    messages.length === old.messages.length &&
    messages.every((m, i) => m === old.messages[i]) &&
    old.more_before === next.more_before &&
    old.more_after === next.more_after &&
    same(old.quoted, next.quoted);
  return unchanged ? old : { ...next, messages };
}

/** Whether an end with more behind it is near. `above` and `below`: what is left to scroll. */
export function nearEnd(page: MessagePage, above: number, below: number, screen: number): boolean {
  const left = SCREENS_LEFT * screen;
  return (page.more_before && above < left) || (page.more_after && below < left);
}

/** Whether the lower end of a message is on the screen: then it has been shown, however tall it is. */
export function endInView(row: { bottom: number }, screen: { top: number; bottom: number }): boolean {
  // Places are fractions of a pixel: one hidden isn't seen as such.
  return row.bottom > screen.top && row.bottom <= screen.bottom + 1;
}

/** The message a reply answers, also when it isn't among those shown. */
export function answered(page: MessagePage | undefined, id: number | null): Message | undefined {
  if (id == null || !page) return undefined;
  return page.messages.find((m) => m.id === id) ?? page.quoted.find((m) => m.id === id);
}

export type ChatPages = ReturnType<typeof createChatPages>;

export function createChatPages(o: {
  root: () => string;
  load: LoadPage;
  /** The message in the middle of the screen; null while the newest is in view. */
  place: () => number | null;
}) {
  const [page, setPage] = createSignal<MessagePage>();
  const [failed, setFailed] = createSignal(false);
  /** The message the page is around. */
  let around: number | null = null;
  // One request at a time. A refresh that waits for its turn stands for all that come meanwhile.
  let line: Promise<unknown> = Promise.resolve();
  let refreshing: Promise<Asked> | null = null;
  // Goes up when a chat is opened, also the same one again: what was asked before that is over.
  let visit = 0;
  const next = <T>(f: () => Promise<T>): Promise<T> => {
    const turn = line.then(f);
    line = turn.catch(() => undefined);
    return turn;
  };

  const ask = async (mine: number, at: number | null): Promise<Asked> => {
    if (mine !== visit) return "left";
    let got: MessagePage | null;
    try {
      got = await o.load(o.root(), at, at === null ? NEWEST : AROUND, at === null ? 0 : AROUND);
    } catch {
      if (mine !== visit) return "left";
      setFailed(true);
      return "failed";
    }
    if (mine !== visit) return "left";
    if (!got) return "gone";
    const answer = got;
    around = at;
    setFailed(false);
    setPage((old) => keepSame(old, answer));
    return "here";
  };

  /** Reads the part in view again. */
  const refresh = (): Promise<Asked> => {
    if (refreshing) return refreshing;
    const mine = visit;
    const end = next(async (): Promise<Asked> => {
      if (mine !== visit) return "left";
      refreshing = null;
      const got = await ask(mine, o.place());
      return got === "gone" ? ask(mine, null) : got;
    });
    refreshing = end;
    return end;
  };

  return {
    page,
    /** The last request didn't work. */
    failed,
    refresh,
    /** Another chat, or the same one opened again: nothing is loaded yet. `refresh` or `goTo` says where it starts. */
    reset: () => {
      visit++;
      refreshing = null;
      around = null;
      setFailed(false);
      setPage(undefined);
    },
    /** Goes to the part around a message. `there` runs once it is drawn, before anything else is read. */
    goTo: (id: number, there: () => void): Promise<Asked> => {
      const mine = visit;
      return next(async () => {
        const end = await ask(mine, id);
        if (end === "here") there();
        return end;
      });
    },
    /** The list was scrolled: loads more when an end is near. After a failure the person decides. */
    scrolled: (above: number, below: number, screen: number) => {
      const p = page();
      if (!p || failed() || !nearEnd(p, above, below, screen)) return;
      if (o.place() !== around) void refresh();
    },
  };
}
