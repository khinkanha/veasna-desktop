// The question before something is sent in a group that came only from own devices which this computer
// doesn't know yet (PROTOCOL §7.2.4). The engine says whether there is one and sends nothing until it is
// answered. What the person wanted to do is held here meanwhile, and done after a yes. When the question
// ends in another way nothing goes out by itself: what has a name waits for the person, the rest is let go.
import { createSignal } from "solid-js";
import { api, errorText, type AskedDevice, type GroupQuestion } from "../api";

/** The first device that has no answer yet. */
export const nextDevice = (q: GroupQuestion | null): AskedDevice | undefined => q?.devices.find((d) => !d.said_no);

/** The person said no to all of them: the group can be read, and nothing is sent in it. */
export const isClosed = (q: GroupQuestion | null): boolean => !!q && !nextDevice(q);

export type FirstWriting = ReturnType<typeof createFirstWriting>;

/** Something that waits. `name`: what it is called, when it is nowhere else on the screen and would be lost. */
interface Held {
  act: () => unknown;
  name: string | undefined;
}

/** `openDevices` opens the list of devices; `remove`: with the question whether to remove this one.
 *  `lost` hears what is gone unsent, because another group is on screen or none. */
export function createFirstWriting(openDevices: (remove?: string) => void, lost?: (names: string[]) => void) {
  /** What the engine said last about the group; undefined before that. */
  const [question, setQuestion] = createSignal<GroupQuestion | null | undefined>(undefined);
  const [asking, setAsking] = createSignal(false);
  /** A device the person said no to, and may say yes to now. */
  const [again, setAgain] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  /** What waits for the answer. The same thing tried twice waits once. */
  const held = new Map<string, Held>();
  const [holds, setHolds] = createSignal(false);
  const [names, setNames] = createSignal<string[]>([]);
  const checking = new Set<string>();
  let group: string | null = null;
  let turn = 0;

  const noteHeld = () => {
    setHolds(held.size > 0);
    setNames([...new Set([...held.values()].flatMap((h) => h.name ?? []))]);
  };

  const start = (g: string | null) => {
    if (g === group) return;
    group = g;
    const gone = names();
    held.clear();
    noteHeld();
    if (gone.length > 0) lost?.(gone);
    checking.clear();
    setQuestion(undefined);
    setAsking(false);
    setAgain("");
    setError("");
  };

  /** Asks the engine. Of two reads at once, the later one counts. */
  const read = async (g: string) => {
    const mine = ++turn;
    const q = await api.groupQuestion(g);
    if (mine === turn && g === group) setQuestion(q);
    return q;
  };

  const goOn = async () => {
    const all = [...held.values()];
    held.clear();
    noteHeld();
    setAsking(false);
    setAgain("");
    for (const h of all) await h.act();
  };

  /** The question is gone without a yes here. While an answer is on its way, that decides what goes out. */
  const ended = () => {
    if (busy()) return;
    for (const [key, h] of held) if (!h.name) held.delete(key);
    noteHeld();
    setAsking(false);
    setAgain("");
  };

  /** The device to ask about now: when something was tried, or when something isn't shown until the answer. */
  const device = (): AskedDevice | undefined => {
    const q = question();
    if (!q || !(asking() || q.waits)) return undefined;
    return q.devices.find((d) => d.id === again()) ?? nextDevice(q);
  };

  /** Does `act`, which sends something in this group: at once, or after a yes. For `name` see `Held`. */
  const before = async (g: string, key: string, act: () => unknown, name?: string): Promise<void> => {
    start(g);
    if (question() === null) {
      // Done again by hand: what is left of it doesn't go out as well.
      held.delete(key);
      noteHeld();
      await act();
      return;
    }
    if (checking.has(key)) return;
    checking.add(key);
    let q: GroupQuestion | null;
    try {
      q = await read(g);
    } finally {
      checking.delete(key);
    }
    if (g !== group) {
      if (name) lost?.([name]);
      return;
    }
    if (!q) {
      held.delete(key);
      ended();
      await act();
      return;
    }
    held.set(key, { act, name });
    noteHeld();
    setAsking(true);
  };

  return {
    question: () => question() ?? null,
    device,
    /** The person tried something, and it waits. Else the question came with the group. */
    tried: asking,
    /** Something waits for a yes. */
    holds,
    /** The names of what waits. */
    names,
    /** The same, once the question is gone without a yes: the person says whether it still goes out. */
    left: () => (question() === null && !asking() ? names() : []),
    sendLeft: async () => {
      const g = group;
      if (!g || busy()) return;
      setBusy(true);
      setError("");
      try {
        const q = await read(g);
        if (g !== group) return;
        if (q) setAsking(true);
        else await goOn();
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    dropLeft: () => {
      held.clear();
      noteHeld();
    },
    closed: () => isClosed(question() ?? null) && !device(),
    busy,
    error,
    openDevices: () => openDevices(),
    before,
    /** The same for several groups, one after the other (`at` says which): `act` runs once, at the end. */
    beforeAll: (groups: string[], key: string, act: () => unknown, at: (group: string) => void): Promise<void> => {
      const next = async (i: number): Promise<void> => {
        const g = groups[i];
        if (g === undefined) {
          await act();
          return;
        }
        at(g);
        await before(g, key, () => next(i + 1));
      };
      return next(0);
    },
    /** A group is on screen (null: none), or something changed. */
    look: async (g: string | null) => {
      start(g);
      if (!g) return;
      const q = await read(g);
      if (g !== group) return;
      if (!q) ended();
      else if (holds()) setAsking(true);
    },
    answer: async (yes: boolean) => {
      const d = device();
      const g = group;
      if (!d || !g || busy()) return;
      setBusy(true);
      setError("");
      try {
        await api.answerGroupDevice(d.id, yes);
        setAgain("");
        if (!(await read(g)) && g === group) {
          if (yes) await goOn();
        }
      } catch (e) {
        setError(errorText(e));
        return;
      } finally {
        setBusy(false);
        // After a no, or when the answer failed and the question ended meanwhile.
        if (g === group && question() === null) ended();
      }
      // A no removes nothing by itself: the removal asks again.
      if (!yes && !d.removed) openDevices(d.id);
    },
    /** The person said no to this device before, and wants to say yes. */
    askAgain: (id: string) => {
      setAgain(id);
      setAsking(true);
    },
  };
}
