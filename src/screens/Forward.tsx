// Forward a message: pick contacts, then send its text or file on to each of them.
import { createSignal, For, onMount, Show } from "solid-js";
import { api, errorText, type Contact, type Message } from "../api";
import { createFirstWriting } from "../lib/firstWriting";
import { cutText, oneLine } from "../lib/markdown";
import { Avatar } from "../ui/Avatar";
import { FirstWritingCard } from "../ui/FirstWriting";
import { GroupIcon } from "../ui/GroupIcon";

export function Forward(props: {
  message: Message;
  contacts: Contact[];
  close: (sent: boolean) => void;
  openDevices: (remove?: string) => void;
}) {
  const [picked, setPicked] = createSignal<string[]>([]);
  const [filter, setFilter] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  let dialog: HTMLDialogElement | undefined;

  onMount(() => dialog?.showModal());

  const first = createFirstWriting((remove) => {
    dialog?.close();
    props.close(false);
    props.openDevices(remove);
  });
  /** The group that the question is about. */
  const [about, setAbout] = createSignal("");

  const people = () =>
    props.contacts
      .filter((c) => c.state === "approved" && !c.group?.left)
      .filter((c) => c.name.toLowerCase().includes(filter().trim().toLowerCase()));
  const toggle = (root: string) => {
    void first.look(null);
    setPicked((p) => (p.includes(root) ? p.filter((r) => r !== root) : [...p, root]));
  };
  const what = () => {
    if (props.message.file) return `the file ${props.message.file.file_name}`;
    const poll = props.message.poll;
    const line = poll ? poll.question : oneLine(props.message.text);
    return `${poll ? "the poll " : ""}“${cutText(line, 60)}${line.length > 60 ? "…" : ""}”`;
  };

  // First every group that has a question about a device, so that the message goes to all or to none.
  const send = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    setError("");
    const to = picked();
    const groups = props.contacts.filter((c) => c.group && to.includes(c.root_hex));
    try {
      await first.beforeAll(
        groups.map((g) => g.root_hex),
        "forward",
        () => forward(to),
        (uid) => setAbout(groups.find((g) => g.root_hex === uid)?.name ?? ""),
      );
    } catch (err) {
      setError(errorText(err));
    }
  };
  const forward = async (to: string[]) => {
    setBusy(true);
    try {
      await api.forward(props.message.id, to);
      dialog?.close();
      props.close(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} class="forward" aria-labelledby="fwd-title" onCancel={() => props.close(false)}>
      <form onSubmit={send}>
        <h2 id="fwd-title">Forward</h2>
        <p class="muted">Send {what()} to:</p>
        <Show when={props.message.poll}>
          <p class="hint">Each chat gets a new poll without votes.</p>
        </Show>
        <Show when={props.contacts.filter((c) => c.state === "approved").length > 6}>
          <label for="fwd-filter" class="visually-hidden">
            Find a contact
          </label>
          <input id="fwd-filter" type="text" placeholder="Find a contact" value={filter()} onInput={(e) => setFilter(e.currentTarget.value)} />
        </Show>
        <ul class="pick-list">
          <For each={people()} fallback={<li class="muted">No contacts to send it to.</li>}>
            {(c) => (
              <li>
                <label class="check pick">
                  <input type="checkbox" checked={picked().includes(c.root_hex)} onChange={() => toggle(c.root_hex)} />
                  <Avatar root={c.root_hex} sha={c.avatar} name={c.name} group={Boolean(c.group)} />
                  <span class="pick-name">
                    <Show when={c.group}>
                      <GroupIcon />
                    </Show>
                    <span>{c.name || "Unnamed"}</span>
                  </span>
                </label>
              </li>
            )}
          </For>
        </ul>
        <FirstWritingCard first={first} group={about()} />
        <Show when={error()}>
          <p class="error" role="alert">
            {error()}
          </p>
        </Show>
        <div class="form-actions">
          <button type="button" onClick={() => { dialog?.close(); props.close(false); }}>
            Cancel
          </button>
          <button class="primary" type="submit" disabled={picked().length === 0 || busy()}>
            {busy() ? "Sending…" : picked().length > 1 ? `Send to ${picked().length}` : "Send"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
