// "Is … your device?", before something is sent in a group that came from a device this computer
// doesn't know yet, and the line that says why nothing can be sent after a no (PROTOCOL §7.2.4).
import { createEffect, createMemo, For, on, Show } from "solid-js";
import type { AskedDevice, GroupQuestion } from "../api";
import type { FirstWriting } from "../lib/firstWriting";
import { KINDS, since } from "../screens/Devices";

const list = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

const called = (d: AskedDevice) => d.name || (d.kind ? KINDS[d.kind] : "a device without a name");

/** `group`: its title, where it isn't clear which is meant. */
export function askTitle(d: AskedDevice, changed: boolean, group?: string): string {
  if (!changed) return d.name ? `Is ${d.name} your device?` : "Is this device yours?";
  const what = group ? `the group ${group}` : "this group";
  return d.name ? `${d.name} changed ${what}. Is it your device?` : `A device changed ${what}. Is it yours?`;
}

/** When it was added, and what came from it or isn't shown yet. */
export function askText(d: AskedDevice, q: Pick<GroupQuestion, "changed" | "waits">, group?: string): string {
  const kind = !d.name && d.kind ? `${KINDS[d.kind]}. ` : "";
  const rest = q.changed
    ? "Until you answer you see the group as it was before."
    : `${group ? `The group ${group}` : "This group"} came from that device.${
        q.waits ? " What members changed since is shown after you answer." : ""
      }`;
  return `${kind}It was added to your account on ${since(d.added_ms)}. ${rest}`;
}

export const disagreeText = (devices: AskedDevice[]) =>
  `${list(devices.map(called))} say different things about this group, for example who is in it. You're asked about each of them.`;

export const closedText = (devices: AskedDevice[], group?: string) =>
  `You can read ${group ? `the group ${group}` : "this group"} but not write in it: you said ${list(devices.map(called))} ${
    devices.length === 1 ? "isn't" : "aren't"
  } yours. That changes when a member or another device of yours brings the group, or when you say yes after all.`;

export function FirstWritingCard(props: {
  first: FirstWriting;
  /** The group's title, where it isn't the one on screen. */
  group?: string | undefined;
}) {
  let title: HTMLHeadingElement | undefined;
  const id = createMemo(() => props.first.device()?.id);
  // After something the person has just done, the keyboard and the screen reader go there. When the question
  // came with the group they stay where they are, and the screen reader says it.
  createEffect(on([id, () => props.first.tried()], ([d, tried]) => d && tried && title?.focus()));
  const devices = () => props.first.question()?.devices ?? [];
  const open = () => devices().filter((d) => !d.said_no);

  return (
    <>
      <Show when={props.first.device()}>
        {(d) => (
          <section class="banner device-card first-writing" aria-labelledby="first-writing" aria-live="polite">
            <h2 id="first-writing" ref={title} tabIndex={-1}>
              {askTitle(d(), props.first.question()?.changed ?? false, props.group)}
            </h2>
            <p>{askText(d(), props.first.question() ?? { changed: false, waits: false }, props.group)}</p>
            <Show when={props.first.question()?.disagree && open().length > 1}>
              <p>{disagreeText(open())}</p>
            </Show>
            <Show when={d().removed}>
              <p>You removed it since. It stays removed after a yes too.</p>
            </Show>
            <p>Say yes only if it's yours. Your answer counts for all groups that came from it.</p>
            <Show when={props.first.holds()}>
              <p class="hint">What you're sending is kept, and goes out after a yes.</p>
            </Show>
            <Show when={props.first.names().length > 0}>
              <p class="hint">Kept only while this chat is open: {props.first.names().join(", ")}.</p>
            </Show>
            <Show when={props.first.error()}>
              <p class="error" role="alert">
                {props.first.error()}
              </p>
            </Show>
            <div class="row wrap">
              <button type="button" class="primary" disabled={props.first.busy()} onClick={() => void props.first.answer(true)}>
                Yes, it's mine
              </button>
              <button type="button" disabled={props.first.busy()} onClick={() => void props.first.answer(false)}>
                No
              </button>
            </div>
          </section>
        )}
      </Show>
      <Show when={props.first.left().length > 0}>
        <section class="banner device-card first-writing" aria-labelledby="first-writing-left" aria-live="polite">
          <h2 id="first-writing-left">Not sent yet: {props.first.left().join(", ")}</h2>
          <p>You can write in this group now. Do you still want to send it?</p>
          <Show when={props.first.error()}>
            <p class="error" role="alert">
              {props.first.error()}
            </p>
          </Show>
          <div class="row wrap">
            <button type="button" class="primary" disabled={props.first.busy()} onClick={() => void props.first.sendLeft()}>
              Send
            </button>
            <button type="button" disabled={props.first.busy()} onClick={() => props.first.dropLeft()}>
              Don't send
            </button>
          </div>
        </section>
      </Show>
      <Show when={props.first.closed()}>
        <div class="status-line group-closed">
          <p class="muted" role="status">
            {closedText(devices(), props.group)}
          </p>
          <For each={devices()}>
            {(d) => (
              <button type="button" onClick={() => props.first.askAgain(d.id)}>
                {d.name ? `${d.name} is mine` : "It is mine"}
              </button>
            )}
          </For>
          <button type="button" onClick={() => props.first.openDevices()}>
            Your devices
          </button>
        </div>
      </Show>
    </>
  );
}
