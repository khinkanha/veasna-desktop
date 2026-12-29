// Above the chats: the one question about devices that wait for older group messages, and the
// account's devices to look through once after the update (PROTOCOL §7.2.3). Neither takes the
// focus or covers anything.
import { createSignal, For, type JSX, Match, Show, Switch } from "solid-js";
import { errorText, type OwnDevice } from "../api";
import type { GroupsQuestion } from "../lib/groupsQuestion";
import { givenText, nameOf, since } from "./Devices";

export function DeviceCards(props: {
  question: GroupsQuestion;
  /** Opens the list of devices, with the question whether to remove this one. */
  openDevices: (remove?: string) => void;
  /** Says it to screen readers. */
  announce: (text: string) => void;
}) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const run = async (what: () => Promise<void>) => {
    setError("");
    setBusy(true);
    try {
      await what();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const asking = () => props.question.asking();
  const ids = () => asking().map((d) => d.id);
  const yes = async () => {
    const devices = asking();
    await props.question.approve(devices.map((d) => d.id));
    props.announce(givenText(devices));
  };
  const only = () => (asking().length === 1 ? asking()[0] : undefined);
  const problem = () => (
    <Show when={error()}>
      <p class="error" role="alert">
        {error()}
      </p>
    </Show>
  );

  return (
    <Switch>
      <Match when={asking().length > 0}>
        <section class="banner device-card" aria-labelledby="groups-question">
          <h2 id="groups-question">
            {only() ? `Give older group messages to ${nameOf(only()!)}?` : "Give older group messages to these devices?"}
          </h2>
          <Show
            when={only()}
            fallback={
              <>
                <p>They were added to your account:</p>
                <DeviceNames devices={asking()} line={(d) => since(d.since_ms)} />
                <p>Say yes only if all of them are yours.</p>
              </>
            }
          >
            {(d) => <p>It was added to your account on {since(d().since_ms)}. Say yes only if it's yours.</p>}
          </Show>
          <p>
            {only()
              ? "It already gets your contacts, 1:1 chats and new group messages; this is only about the older ones."
              : "They already get your contacts, 1:1 chats and new group messages; this is only about the older ones."}
          </p>
          <p class="hint">You can also do this later, in the list of your devices.</p>
          {problem()}
          <div class="row wrap">
            <button class="primary" disabled={busy()} onClick={() => void run(yes)}>
              Yes, give them
            </button>
            <button disabled={busy()} onClick={() => void run(() => props.question.notNow(ids()))}>
              Not now
            </button>
            <button disabled={busy()} onClick={() => props.openDevices(only()?.id)}>
              {only() ? "This isn't mine" : "One isn't mine"}
            </button>
          </div>
        </section>
      </Match>
      <Match when={props.question.toCheck().length > 0}>
        <section class="banner device-card" aria-labelledby="devices-check">
          <h2 id="devices-check">Are all these devices yours?</h2>
          <p>They all use your account. If you don't know one, the list of your devices says what to do.</p>
          <DeviceNames devices={props.question.toCheck()} line={(d) => `Joined ${since(d.since_ms)}`} />
          {problem()}
          <div class="row wrap">
            <button class="primary" disabled={busy()} onClick={() => void run(props.question.checked)}>
              Yes, all mine
            </button>
            <button
              disabled={busy()}
              onClick={() =>
                void run(async () => {
                  await props.question.checked();
                  props.openDevices();
                })
              }
            >
              I don't know one
            </button>
          </div>
        </section>
      </Match>
    </Switch>
  );
}

function DeviceNames(props: { devices: OwnDevice[]; line: (d: OwnDevice) => JSX.Element }) {
  return (
    <ul>
      <For each={props.devices}>
        {(d) => (
          <li>
            <strong>{nameOf(d)}</strong> <span class="muted">{props.line(d)}</span>
          </li>
        )}
      </For>
    </ul>
  );
}
