// Renders chat message text with Markdown formatting, spoilers, clickable links and
// privacy-first link previews (never uses innerHTML).
import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js";
import { api, errorText, type LinkPreview } from "../api";
import { HIDDEN_TEXT, linksIn, parseMarkdown, type BlockToken, type InlineToken } from "../lib/markdown";
import { autoPreviews } from "../lib/previews";

const previewCache = new Map<string, LinkPreview | "error">;

// Previews that load by themselves go out a few at a time, so a chat full of links doesn't ask
// a site for all of them at once.
const MAX_AT_ONCE = 3;
const waiting: (() => void)[] = [];
let inFlight = 0;

function schedule(job: () => Promise<void>) {
  const run = async () => {
    inFlight += 1;
    try {
      await job();
    } finally {
      inFlight -= 1;
      waiting.shift()?.();
    }
  };
  if (inFlight < MAX_AT_ONCE) void run();
  else waiting.push(run);
}

type Item = Extract<BlockToken, { kind: "item" }>;
type View = Exclude<BlockToken, Item> | { kind: "list"; items: Item[] };

/** Puts the list lines that follow each other into one list. */
function withLists(blocks: BlockToken[]): View[] {
  const out: View[] = [];
  for (const b of blocks) {
    const last = out[out.length - 1];
    if (b.kind !== "item") out.push(b);
    else if (last?.kind === "list") last.items.push(b);
    else out.push({ kind: "list", items: [b] });
  }
  return out;
}

export function RichText(props: { text: string }) {
  const blocks = createMemo(() => parseMarkdown(props.text));
  const views = createMemo(() => withLists(blocks()));
  const firstUrl = createMemo(() => linksIn(blocks())[0] ?? null);

  return (
    <div class="rich-text">
      <For each={views()}>
        {(b, i) => (
          <Switch>
            <Match when={b.kind === "codeblock" && b}>
              {(cb) => <CodeBlock lang={cb().lang} code={cb().code} />}
            </Match>
            <Match when={b.kind === "heading" && b}>
              {(h) => (
                // Under the chat's own headings, so level one starts at three.
                <div role="heading" aria-level={h().level + 2} class={`rich-heading rich-heading-${h().level}`}>
                  <InlineList tokens={h().tokens} />
                </div>
              )}
            </Match>
            <Match when={b.kind === "list" && b}>{(l) => <List items={l().items} />}</Match>
            <Match when={b.kind === "paragraph" && b}>
              {(p) => (
                <div class="rich-para">
                  <InlineList tokens={p().tokens} />
                  <Show when={i() < views().length - 1 && endsWithEmptyLine(p().tokens)}>
                    <br />
                  </Show>
                </div>
              )}
            </Match>
          </Switch>
        )}
      </For>
      <Show when={firstUrl()}>
        {(url) => <LinkPreviewBox url={url()} />}
      </Show>
    </div>
  );
}

/** The browser gives an empty line at the end of a paragraph no height by itself. */
function endsWithEmptyLine(tokens: InlineToken[]): boolean {
  const last = tokens[tokens.length - 1];
  return !last || (last.kind === "text" && last.text.endsWith("\n"));
}

function List(props: { items: Item[] }) {
  return (
    <div role="list" class="rich-list">
      <For each={props.items}>
        {(it) => (
          <div role="listitem" aria-level={it.level} class="rich-item" classList={{ "rich-item-inner": it.level === 2 }}>
            <Show
              when={it.marker.endsWith(".")}
              fallback={
                <span class="rich-marker" aria-hidden="true">
                  {it.level === 1 ? "•" : "◦"}
                </span>
              }
            >
              <span class="rich-marker">{it.marker} </span>
            </Show>
            <span class="rich-item-text">
              <InlineList tokens={it.tokens} />
            </span>
          </div>
        )}
      </For>
    </div>
  );
}

function InlineList(props: { tokens: InlineToken[] }) {
  return (
    <For each={props.tokens}>
      {(t) => (
        <Switch>
          <Match when={t.kind === "text" && t}>{(x) => x().text}</Match>
          <Match when={t.kind === "bold" && t}>
            {(x) => (
              <strong>
                <InlineList tokens={x().children} />
              </strong>
            )}
          </Match>
          <Match when={t.kind === "italic" && t}>
            {(x) => (
              <em>
                <InlineList tokens={x().children} />
              </em>
            )}
          </Match>
          <Match when={t.kind === "strike" && t}>
            {(x) => (
              <del>
                <InlineList tokens={x().children} />
              </del>
            )}
          </Match>
          <Match when={t.kind === "code" && t}>{(x) => <code class="inline-code">{x().text}</code>}</Match>
          <Match when={t.kind === "spoiler" && t}>
            {(x) => <Spoiler tokens={x().children} />}
          </Match>
          <Match when={t.kind === "link" && t}>
            {(x) => (
              <a
                href={x().url}
                class="msg-link"
                onClick={(e) => {
                  e.preventDefault();
                  void api.openUrl(x().url);
                }}
              >
                {x().label}
              </a>
            )}
          </Match>
        </Switch>
      )}
    </For>
  );
}

/** Words that stay covered until they are clicked. One button all the time, so the focus stays on it. */
function Spoiler(props: { tokens: InlineToken[] }) {
  const [open, setOpen] = createSignal(false);
  const hint = () => (open() ? "Click to hide it again." : `${HIDDEN_TEXT}. Click to show it.`);
  return (
    <button
      type="button"
      class={open() ? "veil veil-open" : "veil"}
      title={hint()}
      // While covered, this takes the place of the words for a screen reader. Then the words are read.
      aria-label={open() ? undefined : hint()}
      onClick={() => setOpen(!open())}
    >
      <span class="veil-words">
        <InlineList tokens={open() ? props.tokens : withoutLinks(props.tokens)} />
      </span>
    </button>
  );
}

/** A covered link is only words: it can't be opened, or reached with the keyboard, before it is seen. */
function withoutLinks(tokens: InlineToken[]): InlineToken[] {
  return tokens.map((t) => {
    if (t.kind === "link") return { kind: "text", text: t.label };
    return t.kind === "text" || t.kind === "code" ? t : { ...t, children: withoutLinks(t.children) };
  });
}

type CopyState = "ready" | "done" | "failed";
const COPY_WORDS: Record<CopyState, string> = {
  ready: "Copy code",
  done: "Code copied",
  failed: "Couldn't copy",
};
const COPY_NOTE_MS = 2000;

/** What the head of a code block says: the language, or how long the code is when none was given. */
function codeTitle(lang: string, code: string): string {
  if (lang) return lang;
  const lines = code.split("\n").length;
  return lines === 1 ? "1 line" : `${lines} lines`;
}

function CodeBlock(props: { lang: string; code: string }) {
  const [state, setState] = createSignal<CopyState>("ready");
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));

  const copyCode = async () => {
    let result: CopyState = "done";
    try {
      await navigator.clipboard.writeText(props.code);
    } catch {
      // The system can refuse the clipboard. The button says so, and the code can still be selected.
      result = "failed";
    }
    clearTimeout(timer);
    setState(result);
    timer = setTimeout(() => setState("ready"), COPY_NOTE_MS);
  };

  return (
    <figure class="snippet">
      <figcaption class="snippet-head">
        <span class="snippet-title">{codeTitle(props.lang, props.code)}</span>
        <button type="button" class="snippet-copy" onClick={() => void copyCode()}>
          {COPY_WORDS[state()]}
        </button>
        <span class="visually-hidden" role="status">
          {state() === "ready" ? "" : COPY_WORDS[state()]}
        </span>
      </figcaption>
      <pre class="snippet-text">
        <code>{props.code}</code>
      </pre>
    </figure>
  );
}

const NO_PREVIEW = "This page has no preview.";

function LinkPreviewBox(props: { url: string }) {
  const [preview, setPreview] = createSignal<LinkPreview | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [err, setErr] = createSignal("");
  const [dismissed, setDismissed] = createSignal(false);
  /** "Show preview" was pressed for this link: what that load returns is the one to show. */
  const [asked, setAsked] = createSignal(false);

  const show = (u: string, p: LinkPreview) => {
    previewCache.set(u, p);
    if (props.url === u && !dismissed()) setPreview(p);
  };

  const load = async (u: string) => {
    setAsked(true);
    const cached = previewCache.get(u);
    if (cached === "error") {
      setErr(NO_PREVIEW);
      return;
    }
    if (cached) {
      setPreview(cached);
      return;
    }
    setLoading(true);
    setErr("");
    try {
      const p = await api.fetchLinkPreview(u, false);
      if (!p) throw new Error(NO_PREVIEW);
      show(u, p);
    } catch (e) {
      previewCache.set(u, "error");
      if (props.url === u) setErr(errorText(e));
    } finally {
      setLoading(false);
    }
  };

  // A site on the app's built-in list loads by itself, so a contact can't learn that the link
  // was opened. Every other link (and every link, once the setting is off) waits for "Show preview".
  createEffect(() => {
    const u = props.url;
    setPreview(null);
    setErr("");
    setDismissed(false);
    setAsked(false);
    if (!autoPreviews()) return;
    const cached = previewCache.get(u);
    if (cached && cached !== "error") {
      setPreview(cached);
      return;
    }
    schedule(async () => {
      // `null`: the site isn't on the list, or it didn't answer. "Show preview" stays.
      const p = await api.fetchLinkPreview(u, true).catch(() => null);
      if (p && !asked()) show(u, p);
    });
  });

  return (
    <Show when={!dismissed()}>
      <Show
        when={preview()}
        fallback={
          <div class="link-preview-opt">
            <button
              type="button"
              class="link-preview-btn"
              disabled={loading()}
              onClick={() => void load(props.url)}
            >
              Show preview
            </button>
            {/* Always here, so that a screen reader notices when it gets words. */}
            <span role="status" class="muted link-preview-note">
              {loading() ? "Getting the preview…" : err()}
            </span>
          </div>
        }
      >
        {(p) => (
          <div class="link-preview" role="group" aria-label="Link preview">
            <button
              type="button"
              class="link-preview-body"
              onClick={() => void api.openUrl(p().url)}
              aria-label={`${p().title || p().domain}, opens in your browser`}
            >
              <Show when={p().image}>
                {(src) => (
                  <span class="link-preview-thumb">
                    <img src={src()} alt="" width="640" height="360" />
                    <Show when={p().video}>
                      <span class="link-preview-play" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="22" height="22">
                          <path d="M8 5v14l11-7z" fill="currentColor" />
                        </svg>
                      </span>
                    </Show>
                  </span>
                )}
              </Show>
              <span class="link-preview-site">{p().site_name || p().domain}</span>
              <Show when={p().title}>
                <strong class="link-preview-title">{p().title}</strong>
              </Show>
              <Show when={p().description}>
                <span class="link-preview-desc">{p().description}</span>
              </Show>
            </button>
            <button
              type="button"
              class="link-preview-close"
              aria-label="Remove this link preview"
              title="Remove preview"
              onClick={() => setDismissed(true)}
            >
              ×
            </button>
          </div>
        )}
      </Show>
    </Show>
  );
}
