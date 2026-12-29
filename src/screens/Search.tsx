// The search box above the chat list: contacts by name, and messages by their words.
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { api, errorText, type Contact, type SearchHit } from "../api";
import { createDelayedSearch } from "../lib/delayedSearch";
import { messageTime } from "../lib/format";
import { oneLine } from "../lib/markdown";
import { Avatar } from "../ui/Avatar";
import { GroupIcon } from "../ui/GroupIcon";

export function Search(props: {
  contacts: Contact[];
  tick: number;
  /** Opens a chat, at a message when one was found. */
  open: (root: string, at?: number) => void;
  searching: (on: boolean) => void;
}) {
  const [query, setQuery] = createSignal("");
  /** The last answer, and what was asked. */
  const [answer, setAnswer] = createSignal<{ q: string; hits: SearchHit[] }>();
  const [error, setError] = createSignal("");
  const hits = () => answer()?.hits ?? [];
  const answered = () => answer()?.q === query().trim();
  const delayed = createDelayedSearch<SearchHit[]>({
    search: (q) => api.search(q),
    found: (q, found) => {
      setError("");
      setAnswer({ q, hits: found });
    },
    failed: (e) => setError(errorText(e)),
  });
  onCleanup(delayed.stop);

  const active = () => query().trim().length >= 2;
  createEffect(() => props.searching(active()));
  createEffect(
    on([query, () => props.tick], ([typed]) => {
      const q = typed.trim();
      if (q.length >= 2) return delayed.ask(q);
      delayed.stop();
      setError("");
      setAnswer(undefined);
    }),
  );

  const people = () => {
    const q = query().trim().toLowerCase();
    return props.contacts.filter((c) => c.state !== "blocked" && c.name.toLowerCase().includes(q));
  };
  const snippet = (h: SearchHit) => {
    const f = h.message.file;
    const text = h.message.poll ? `Poll: ${h.message.text}` : oneLine(h.message.text) || (f ? f.file_name : "");
    if (h.message.outgoing) return `You: ${text}`;
    return h.group ? `${h.sender || "Someone"}: ${text}` : text;
  };

  return (
    <>
      <div class="search" role="search">
        <label for="search" class="visually-hidden">
          Search chats and messages
        </label>
        <input
          id="search"
          type="search"
          placeholder="Search"
          autocomplete="off"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
          }}
        />
      </div>
      <Show when={active()}>
        <div class="list search-results">
          <Show when={people().length > 0}>
            <h2 class="section-title">Chats</h2>
            <ul class="list" style={{ padding: 0 }}>
              <For each={people()}>
                {(c) => (
                  <li>
                    <button onClick={() => { setQuery(""); props.open(c.root_hex); }}>
                      <Avatar root={c.root_hex} sha={c.avatar} name={c.name} group={Boolean(c.group)} tick={props.tick} />
                      <span class="text">
                        <span class="name">
                          <Show when={c.group}>
                            <GroupIcon />
                          </Show>
                          <span class="name-text">{c.name || "Unnamed"}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <h2 class="section-title">Messages</h2>
          <Show when={hits().length > 0} fallback={
              <Show when={!error()}>
                <p class="muted empty-note" aria-live="polite">
                  {answered() ? `No messages with “${query().trim()}”.` : "Searching…"}
                </p>
              </Show>
            }
          >
            <p class="visually-hidden" aria-live="polite">
              {hits().length === 1 ? "1 message found" : `${hits().length} messages found`}
            </p>
            <ul class="list" style={{ padding: 0 }}>
              <For each={hits()}>
                {(h) => {
                  const c = () => props.contacts.find((x) => x.root_hex === h.root_hex);
                  return (
                    <li>
                      <button onClick={() => { setQuery(""); props.open(h.root_hex, h.message.id); }}>
                        <Avatar root={h.root_hex} sha={c()?.avatar ?? null} name={h.name} group={h.group} tick={props.tick} />
                        <span class="text">
                          <span class="name">
                            <Show when={h.group}>
                              <GroupIcon />
                            </Show>
                            <span class="name-text">{h.name || "Unnamed"}</span>
                          </span>
                          <span class="sub">{snippet(h)}</span>
                        </span>
                        <span class="trail">
                          <span class="when">
                            <span>{messageTime(h.message.hlc_ms)}</span>
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                }}
              </For>
            </ul>
          </Show>
          <Show when={error()}>
            <p class="error" role="alert">
              {error()}
            </p>
          </Show>
        </div>
      </Show>
    </>
  );
}
