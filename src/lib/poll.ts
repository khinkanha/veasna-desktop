// Polls (PROTOCOL §4.9): what a person typed for a new one, and the words a card shows. The engine
// makes, counts and closes polls; this only says early, next to its field, what it would refuse.
import type { Message, Poll, PollAnswer } from "../api";

export const MAX_QUESTION = 300;
export const MAX_ANSWER = 100;
export const MIN_ANSWERS = 2;
export const MAX_ANSWERS = 10;

/** Words as the engine sends them: one space for each run of white space, none at the ends. */
export const tidy = (words: string): string => words.normalize("NFC").replace(/[\s\u0085]+/gu, " ").trim();

/** What the engine can't put into a line: unseen control characters, which come along with some pasted text. */
const UNUSABLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

const wrongWords = (words: string, max: number): string | undefined => {
  if (UNUSABLE.test(words)) return "This has an unseen character that can't be sent. Delete the text and type it again.";
  const n = [...words].length;
  return n > max ? `This is ${n - max} ${n - max === 1 ? "character" : "characters"} too long.` : undefined;
};

/** What is wrong with a new poll, by field. */
export interface PollProblems {
  question?: string;
  /** In the order of the answers typed; empty ones aren't sent. */
  answers: (string | undefined)[];
}

/** Null when it can be sent. */
export function pollProblems(question: string, answers: string[]): PollProblems | null {
  const ask = tidy(question);
  const words = answers.map(tidy);
  const seen = new Set<string>();
  const out: PollProblems = {
    question: ask ? wrongWords(ask, MAX_QUESTION) : "Write a question.",
    answers: words.map((w) => {
      if (!w) return undefined;
      const same = seen.has(w.toLowerCase());
      seen.add(w.toLowerCase());
      return same ? "This answer is already there." : wrongWords(w, MAX_ANSWER);
    }),
  };
  if (words.filter(Boolean).length < MIN_ANSWERS) {
    const empty = words.findIndex((w) => !w);
    out.answers[empty < 0 ? words.length : empty] = `Write at least ${MIN_ANSWERS} answers.`;
  }
  return out.question || out.answers.some(Boolean) ? out : null;
}

const votes = (n: number) => (n === 1 ? "1 vote" : `${n} votes`);

/** The share of the voters who chose this, in whole percent. */
export const share = (a: PollAnswer, p: Poll): number =>
  p.people === 0 ? 0 : Math.round((a.voters.length / p.people) * 100);

/** Beside an answer: "3 votes · 60 %". */
export const countText = (a: PollAnswer, p: Poll): string =>
  p.people === 0 ? votes(0) : `${votes(a.voters.length)} · ${share(a, p)} %`;

/** What a screen reader hears for an answer. */
export const answerLabel = (a: PollAnswer, p: Poll): string =>
  [a.text, votes(a.voters.length), p.people > 0 && `${share(a, p)} percent`, a.mine && "your choice"]
    .filter(Boolean)
    .join(", ");

export const peopleText = (p: Poll): string =>
  p.people === 0 ? "No votes yet" : p.people === 1 ? "1 person voted" : `${p.people} people voted`;

/** The numbers of the answers this person chose. */
export const myPicks = (p: Poll): number[] => p.answers.flatMap((a, i) => (a.mine ? [i] : []));

export const samePicks = (a: number[], b: number[]): boolean => a.length === b.length && a.every((n) => b.includes(n));

/** Small notes under a poll, the ones that matter for this person now. */
export function pollNotes(p: Poll): string[] {
  const out: string[] = [];
  if (p.can_vote && myPicks(p).length === 0) out.push("Everyone here can see what you vote for.");
  if (p.some_cannot_vote) out.push("Not everyone here can vote yet: their app may need an update.");
  if (p.author_gone) {
    out.push("The person who made this poll isn't in the group any more, so nobody can close it. Others may see a slightly different count.");
  }
  if (p.my_vote_missing) out.push("Your vote isn't in the result.");
  if (p.my_vote_differs) out.push("The result has another vote of yours.");
  if (p.includes_left) out.push("The result includes people who have left since.");
  return out;
}

/**
 * Sends what was chosen last. One vote goes at a time, and of those chosen while it is on its way only the
 * last goes after it, once.
 */
export function newestVote(send: (picks: number[]) => Promise<unknown>) {
  let next: number[] | null = null;
  let going: number[] | null = null;
  return {
    /** The choice on its way, or the one that goes after it. */
    going: (): number[] | null => going,
    choose: (picks: number[]) => {
      if (going && samePicks(going, picks)) return;
      next = picks;
      if (going) going = picks;
    },
    /** Sends it now. Fails when the last one does. */
    go: async () => {
      if (going) return;
      try {
        for (let picks = next; picks; picks = next) {
          next = null;
          going = picks;
          try {
            await send(picks);
          } catch (e) {
            if (!next) throw e;
          }
        }
      } finally {
        going = null;
      }
    },
  };
}

/** A poll's message without what its row reads as it is now: the votes, the ticks and the reactions. */
const steady = (m: Message) => JSON.stringify({ ...m, poll: null, delivered: false, read: false, reactions: [] });

/**
 * `next`, with the row from `old` for a poll in which only the votes, the ticks or the reactions changed.
 * Its row isn't drawn again, so the keyboard's place and a choice that isn't sent yet stay.
 */
export function keepPollRows(old: Message[], next: Message[]): Message[] {
  const known = new Map(old.filter((m) => m.poll).map((m) => [m.id, m]));
  return next.map((m) => {
    const was = m.poll ? known.get(m.id) : undefined;
    return was && was !== m && steady(was) === steady(m) ? was : m;
  });
}
