// The two ends of the messages on screen: more on the way, the start of the chat, or a way to try
// again; and the button back to the newest message.
import { Match, Switch } from "solid-js";
import type { ChatPages } from "../lib/chatPages";

/** A line on the wallpaper, like the one of an empty chat. */
export function ChatEnd(props: { pages: ChatPages; end: "older" | "newer" }) {
  const more = () => {
    const p = props.pages.page();
    return props.end === "older" ? p?.more_before : p?.more_after;
  };
  // Nothing loaded yet: one line is enough. Below, always: there may be new ones.
  const failed = () =>
    props.pages.failed() && (props.end === "older" ? !props.pages.page() || more() : !!props.pages.page());
  const started = () => props.end === "older" && (props.pages.page()?.messages.length ?? 0) > 0;
  return (
    <Switch>
      <Match when={failed()}>
        <li class="chat-end">
          <span role="alert">
            {props.pages.page() ? `Couldn't load ${props.end} messages.` : "Couldn't load the messages."}
          </span>
          <button type="button" onClick={() => void props.pages.refresh()}>
            Try again
          </button>
        </li>
      </Match>
      <Match when={more()}>
        <li class="chat-end muted">Loading {props.end} messages…</li>
      </Match>
      <Match when={started()}>
        <li class="chat-end muted">This is the start of the chat.</li>
      </Match>
    </Switch>
  );
}

/** Shown while the newest message isn't in view. */
export function ToNewest(props: { go: () => void }) {
  return (
    <button type="button" class="to-newest" onClick={() => props.go()}>
      <span aria-hidden="true">↓</span> Newest messages
    </button>
  );
}
