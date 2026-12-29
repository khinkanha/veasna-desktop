// A poll in a chat (PROTOCOL §4.9): its card, the question before closing it, and the form for a new one.
import { createEffect, createSignal, createUniqueId, For, Index, onMount, Show } from "solid-js";
import { api, errorText, type Poll } from "../api";
import {
  answerLabel,
  countText,
  MAX_ANSWERS,
  MIN_ANSWERS,
  myPicks,
  newestVote,
  peopleText,
  pollNotes,
  pollProblems,
  samePicks,
  share,
  type PollProblems,
} from "../lib/poll";

export function PollBody(props: {
  envId: string;
  poll: Poll;
  changed: () => Promise<unknown>;
  /** Does something that sends to this chat, after the question about a device if there is one (§7.2.4). */
  sends: (key: string, act: () => unknown, name?: string) => void;
}) {
  const id = createUniqueId();
  const [names, setNames] = createSignal(false);
  const [closing, setClosing] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  /** Several answers: what is ticked and not sent yet. Null: what the vote says. */
  const [ticked, setTicked] = createSignal<number[] | null>(null);
  const chosen = () => ticked() ?? myPicks(props.poll);
  // Once the vote is there the ticks follow it again; ticks made since stay.
  createEffect(() => {
    const t = ticked();
    if (t && samePicks(t, myPicks(props.poll))) setTicked(null);
  });
  let card: HTMLDivElement | undefined;
  let closeButton: HTMLButtonElement | undefined;

  const run = async (what: () => Promise<void>): Promise<boolean> => {
    const inside = card?.contains(document.activeElement);
    setError("");
    try {
      await what();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      // The button that was pressed may be gone: the keyboard goes on from this poll.
      const at = document.activeElement;
      if (inside && (!at || at === document.body)) card?.focus({ preventScroll: true });
    }
  };
  // eslint-disable-next-line solid/reactivity -- runs for a tap and reads props then
  const votes = newestVote(async (picks) => {
    await api.vote(props.envId, picks);
    await props.changed();
  });
  const vote = (picks: number[]) => {
    votes.choose(picks);
    // One choice of several answers stays ticked. Any other isn't seen on the poll while it waits.
    const seen = props.poll.several && picks.length > 0;
    props.sends(`vote ${props.envId}`, () => run(votes.go), seen ? undefined : "your vote");
  };
  const takeBack = () => {
    setTicked(null);
    vote([]);
  };
  const close = async () => {
    if (busy()) return;
    setBusy(true);
    // eslint-disable-next-line solid/reactivity -- an event handler
    const done = await run(async () => {
      await api.closePoll(props.envId);
      await props.changed();
    });
    setBusy(false);
    if (!done) return;
    setClosing(false);
    card?.focus({ preventScroll: true });
  };
  const press = (i: number) => {
    if (!props.poll.several) {
      if (!samePicks(votes.going() ?? myPicks(props.poll), [i])) vote([i]);
      return;
    }
    const now = chosen();
    setTicked(now.includes(i) ? now.filter((n) => n !== i) : [...now, i].sort((a, b) => a - b));
  };
  const unsent = () => props.poll.can_vote && !samePicks(chosen(), myPicks(props.poll));

  return (
    // The list of messages reads out what is new; counts that change aren't.
    <div ref={card} tabindex="-1" class="ballot" role="group" aria-labelledby={`${id}-q`} aria-live="off">
      <p class="ballot-kind">
        <span aria-hidden="true">📊</span>{" "}
        {props.poll.closed ? "Poll · Closed" : props.poll.several ? "Poll · Several answers allowed" : "Poll"}
      </p>
      <p class="ballot-question" id={`${id}-q`}>
        {props.poll.question}
      </p>
      <ul class="ballot-answers">
        <Index each={props.poll.answers}>
          {(a, i) => (
            <li>
              <Show
                when={props.poll.can_vote}
                fallback={
                  <div class="ballot-answer">
                    <AnswerLine poll={props.poll} at={i} on={a().mine} />
                  </div>
                }
              >
                <button
                  type="button"
                  class="ballot-answer"
                  role={props.poll.several ? "checkbox" : undefined}
                  aria-checked={props.poll.several ? chosen().includes(i) : undefined}
                  aria-pressed={props.poll.several ? undefined : a().mine}
                  aria-label={answerLabel(a(), props.poll)}
                  onClick={() => press(i)}
                >
                  <AnswerLine poll={props.poll} at={i} on={chosen().includes(i)} />
                </button>
              </Show>
              <Show when={names() && a().voters.length > 0}>
                <ul class="ballot-names" aria-label={`Voted for ${a().text}`}>
                  <For each={a().voters}>{(v) => <li>{v.name || "Someone"}</li>}</For>
                </ul>
              </Show>
            </li>
          )}
        </Index>
      </ul>
      <p class="ballot-line">{peopleText(props.poll)}</p>
      <For each={pollNotes(props.poll)}>{(n) => <p class="ballot-line">{n}</p>}</For>
      <div class="row ballot-actions">
        <Show when={props.poll.several && unsent() && chosen().length > 0}>
          <button type="button" class="primary" onClick={() => vote(chosen())}>
            {myPicks(props.poll).length > 0 ? "Change my vote" : "Vote"}
          </button>
        </Show>
        <Show when={props.poll.can_vote && myPicks(props.poll).length > 0}>
          <button type="button" onClick={takeBack}>
            Take back my vote
          </button>
        </Show>
        <Show when={props.poll.people > 0}>
          <button type="button" aria-expanded={names()} onClick={() => setNames(!names())}>
            {names() ? "Hide who voted" : "Show who voted"}
          </button>
        </Show>
        <Show when={props.poll.can_close}>
          <button
            ref={closeButton}
            type="button"
            onClick={() =>
              props.sends(`close ${props.envId}`, () => {
                setError("");
                setClosing(true);
              })
            }
          >
            Close poll…
          </button>
        </Show>
      </div>
      <Show when={error() && !closing()}>
        <p class="error" role="alert">
          {error()}
        </p>
      </Show>
      <Show when={closing()}>
        <ClosePoll
          poll={props.poll}
          busy={busy()}
          error={error()}
          close={() => void close()}
          cancel={() => {
            setError("");
            setClosing(false);
            closeButton?.focus();
          }}
        />
      </Show>
    </div>
  );
}

/** An answer with its bar. The words, the count and a tick say it all; the bar only repeats it. */
function AnswerLine(props: { poll: Poll; at: number; on: boolean }) {
  const a = () => props.poll.answers[props.at]!;
  return (
    <>
      <span class="ballot-top">
        <span class="ballot-mark" classList={{ several: props.poll.several, on: props.on }} aria-hidden="true">
          {props.on ? "✓" : ""}
        </span>
        <span class="ballot-text">{a().text}</span>
        <span class="ballot-count">{countText(a(), props.poll)}</span>
      </span>
      <span class="ballot-bar" aria-hidden="true">
        <span style={{ width: `${share(a(), props.poll)}%` }} />
      </span>
      <Show when={a().mine}>
        <span class="ballot-mine">Your choice</span>
      </Show>
    </>
  );
}

/** Asks before a poll is closed for good, with the result as it will stay. */
function ClosePoll(props: { poll: Poll; busy: boolean; error: string; close: () => void; cancel: () => void }) {
  const id = createUniqueId();
  let dialog: HTMLDialogElement | undefined;
  onMount(() => dialog?.showModal());
  return (
    <dialog
      ref={dialog}
      class="ballot-close"
      aria-labelledby={`${id}-t`}
      onCancel={(e) => {
        e.preventDefault();
        if (!props.busy) props.cancel();
      }}
      // The second Escape in a row can close it whatever `onCancel` does.
      onClose={() => {
        if (!dialog?.isConnected) return;
        if (props.busy) dialog.showModal();
        else props.cancel();
      }}
    >
      <h2 id={`${id}-t`}>Close this poll?</h2>
      <p>The result stays as it is now, and the poll can't be opened again. Votes that are still on their way won't count.</p>
      <p class="ballot-question">{props.poll.question}</p>
      <ul class="ballot-result">
        <For each={props.poll.answers}>
          {(a) => (
            <li>
              <span class="ballot-text">{a.text}</span> <span class="ballot-count">{countText(a, props.poll)}</span>
            </li>
          )}
        </For>
      </ul>
      <p class="muted">{peopleText(props.poll)}</p>
      <Show when={props.error}>
        <p class="error" role="alert">
          {props.error}
        </p>
      </Show>
      <div class="form-actions">
        <button type="button" disabled={props.busy} onClick={() => props.cancel()}>
          Cancel
        </button>
        <button type="button" class="primary" disabled={props.busy} onClick={() => props.close()}>
          Close poll
        </button>
      </div>
    </dialog>
  );
}

/** Makes a new poll. `send` fails with words for the person. */
export function PollForm(props: {
  send: (question: string, answers: string[], several: boolean) => Promise<void>;
  close: () => void;
}) {
  const id = createUniqueId();
  const [question, setQuestion] = createSignal("");
  const [answers, setAnswers] = createSignal(["", ""]);
  const [several, setSeveral] = createSignal(false);
  /** Problems show after the first try, and then follow what is typed. */
  const [tried, setTried] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  /** Something was typed, and the person wants to close the form: that is asked first. */
  const [leaving, setLeaving] = createSignal(false);
  let dialog: HTMLDialogElement | undefined;
  let keep: HTMLButtonElement | undefined;
  onMount(() => dialog?.showModal());

  const typed = () => !!question().trim() || answers().some((a) => a.trim());
  const leave = () => {
    if (busy()) return;
    if (leaving()) stay();
    else if (typed()) setLeaving(true);
    else props.close();
  };
  const stay = () => {
    setLeaving(false);
    document.getElementById(`${id}-q`)?.focus();
  };
  const problems = (): PollProblems | null => (tried() ? pollProblems(question(), answers()) : null);
  const answerField = (i: number) => document.getElementById(`${id}-a${i}`);
  const setAnswer = (i: number, words: string) => setAnswers((l) => l.map((a, n) => (n === i ? words : a)));
  const add = () => {
    setAnswers((l) => [...l, ""]);
    answerField(answers().length - 1)?.focus();
  };
  const remove = (i: number) => {
    setAnswers((l) => l.filter((_, n) => n !== i));
    answerField(Math.min(i, answers().length - 1))?.focus();
  };
  const send = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    setTried(true);
    setError("");
    const wrong = problems();
    if (wrong) {
      if (wrong.question) document.getElementById(`${id}-q`)?.focus();
      else answerField(wrong.answers.findIndex(Boolean))?.focus();
      return;
    }
    setBusy(true);
    try {
      await props.send(question(), answers(), several());
      props.close();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      class="ballot-form"
      aria-labelledby={`${id}-t`}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
      // The second Escape in a row can close it whatever `onCancel` does. What is typed stays.
      onClose={() => {
        if (!dialog?.isConnected) return;
        dialog.showModal();
        if (leaving()) keep?.focus();
      }}
    >
      <form onSubmit={send} noValidate>
        <h2 id={`${id}-t`}>New poll</h2>
        <div class="field">
          <label for={`${id}-q`}>Question</label>
          <textarea
            id={`${id}-q`}
            rows={2}
            value={question()}
            aria-invalid={!!problems()?.question}
            aria-describedby={problems()?.question ? `${id}-qe` : undefined}
            onInput={(e) => setQuestion(e.currentTarget.value)}
          />
          <Show when={problems()?.question}>
            <p class="error" id={`${id}-qe`}>
              {problems()?.question}
            </p>
          </Show>
        </div>
        <Index each={answers()}>
          {(a, i) => (
            <div class="field ballot-field">
              <label for={`${id}-a${i}`}>Answer {i + 1}</label>
              <div class="ballot-input">
                <input
                  id={`${id}-a${i}`}
                  type="text"
                  autocomplete="off"
                  value={a()}
                  aria-invalid={!!problems()?.answers[i]}
                  aria-describedby={problems()?.answers[i] ? `${id}-e${i}` : undefined}
                  onInput={(e) => setAnswer(i, e.currentTarget.value)}
                />
                <Show when={answers().length > MIN_ANSWERS}>
                  <button type="button" class="icon" aria-label={`Remove answer ${i + 1}`} title="Remove" onClick={() => remove(i)}>
                    ×
                  </button>
                </Show>
              </div>
              <Show when={problems()?.answers[i]}>
                <p class="error" id={`${id}-e${i}`}>
                  {problems()?.answers[i]}
                </p>
              </Show>
            </div>
          )}
        </Index>
        <Show when={answers().length < MAX_ANSWERS} fallback={<p class="hint">A poll has at most {MAX_ANSWERS} answers.</p>}>
          <button type="button" onClick={add}>
            Add an answer
          </button>
        </Show>
        <label class="check">
          <input type="checkbox" checked={several()} onChange={(e) => setSeveral(e.currentTarget.checked)} />
          Allow several answers
        </label>
        <p class="hint">Everyone here can see who voted for what.</p>
        <Show when={error()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>
        <Show
          when={leaving()}
          fallback={
            <div class="form-actions">
              <button type="button" disabled={busy()} onClick={leave}>
                Cancel
              </button>
              <button type="submit" class="primary" disabled={busy()}>
                {busy() ? "Sending…" : "Send poll"}
              </button>
            </div>
          }
        >
          <div role="group" aria-labelledby={`${id}-l`}>
            <p id={`${id}-l`} role="alert">
              Throw away this poll? What you typed is lost.
            </p>
            <div class="form-actions">
              <button type="button" class="danger" onClick={() => props.close()}>
                Throw away
              </button>
              <button ref={(b) => {
                  keep = b;
                  queueMicrotask(() => b.focus());
                }} type="button" class="primary" onClick={stay}>
                Keep writing
              </button>
            </div>
          </div>
        </Show>
      </form>
    </dialog>
  );
}
