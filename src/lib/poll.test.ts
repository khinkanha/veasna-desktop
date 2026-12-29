import { expect, it } from "vitest";
import type { Message, Poll } from "../api";
import { answerLabel, countText, keepPollRows, peopleText, pollNotes, pollProblems } from "./poll";

const poll = (over: Partial<Poll> = {}): Poll => ({
  question: "Lunch?",
  several: false,
  answers: [
    { text: "Rice", mine: true, voters: [{ root_hex: "aa", name: "Ana" }, { root_hex: "bb", name: "Bo" }] },
    { text: "Soup", mine: false, voters: [{ root_hex: "cc", name: "Chan" }] },
  ],
  people: 3,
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

it("says what is wrong next to its field", () => {
  expect(pollProblems("Lunch?", ["Rice", "", "Soup"])).toBeNull();
  expect(pollProblems("  ", ["Rice", "Soup"])?.question).toBe("Write a question.");
  expect(pollProblems("Lunch?", ["Rice", " "])?.answers).toEqual([undefined, "Write at least 2 answers."]);
  expect(pollProblems("Lunch?", ["Rice", "  rice "])?.answers[1]).toBe("This answer is already there.");
  expect(pollProblems("Lunch?", ["a".repeat(101), "b"])?.answers[0]).toBe("This is 1 character too long.");
  expect(pollProblems("😀".repeat(300), ["a", "b"])).toBeNull();
  expect(pollProblems("😀".repeat(302), ["a", "b"])?.question).toBe("This is 2 characters too long.");
});

it("says the count, the share and the own choice in words", () => {
  const p = poll();
  expect(countText(p.answers[0]!, p)).toBe("2 votes · 67 %");
  expect(answerLabel(p.answers[0]!, p)).toBe("Rice, 2 votes, 67 percent, your choice");
  expect(answerLabel(p.answers[1]!, p)).toBe("Soup, 1 vote, 33 percent");
  expect(peopleText(p)).toBe("3 people voted");
  expect(peopleText(poll({ people: 0 }))).toBe("No votes yet");
});

it("says that votes are seen only before the first one", () => {
  const first = "Everyone here can see what you vote for.";
  const none = poll().answers.map((a) => ({ ...a, mine: false }));
  expect(pollNotes(poll({ answers: none }))).toEqual([first]);
  expect(pollNotes(poll())).toEqual([]);
  expect(pollNotes(poll({ answers: none, closed: true, can_vote: false, my_vote_missing: true }))).toEqual([
    "Your vote isn't in the result.",
  ]);
});

it("names an unseen character that can't be sent", () => {
  expect(pollProblems("Lunch\u0007?", ["Rice", "Soup"])?.question).toMatch(/^This has an unseen character/);
  expect(pollProblems("Lunch?", ["Rice", "So\u0000up"])?.answers[1]).toMatch(/^This has an unseen character/);
  expect(pollProblems("Lunch\n\u2028now?", ["Rice", "Soup"])).toBeNull();
});

it("keeps the row of a poll while only its votes, ticks or reactions change", () => {
  const m = (id: number, over: Partial<Message>) => ({ id, text: "t", delivered: false, ...over }) as Message;
  const old = [m(1, { poll: poll() }), m(2, {})];
  const votes = [m(1, { poll: poll({ people: 4 }) }), m(2, {})];
  const kept = keepPollRows(old, votes);
  expect(kept[0]).toBe(old[0]);
  expect(kept[1]).toBe(votes[1]);
  const read = m(1, { poll: poll(), delivered: true, read: true, reactions: [["👍", "bb"]] });
  expect(keepPollRows(old, [read])[0]).toBe(old[0]);
  const gone = m(1, { deleted: true, poll: null });
  expect(keepPollRows(old, [gone])[0]).toBe(gone);
});
