// Safe, zero-dependency Markdown & URL reader for chat messages.
// Produces a typed AST rendered with SolidJS elements (never innerHTML).
//
// The Android and iOS apps have the same reader. All three run the same markdown.cases.json: change a
// rule in all of them together. No step here is repeated over the same letters without a fixed limit,
// so the work grows evenly with the text.

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "bold"; children: InlineToken[] }
  | { kind: "italic"; children: InlineToken[] }
  | { kind: "strike"; children: InlineToken[] }
  | { kind: "spoiler"; children: InlineToken[] }
  | { kind: "code"; text: string }
  | { kind: "link"; url: string; label: string };

export type BlockToken =
  | { kind: "paragraph"; tokens: InlineToken[] }
  | { kind: "codeblock"; lang: string; code: string }
  | { kind: "heading"; level: 1 | 2 | 3; tokens: InlineToken[] }
  /** One line of a list. `marker` is what was typed: "-", "*" or a number like "12.". */
  | { kind: "item"; level: 1 | 2; marker: string; tokens: InlineToken[] };

/** A longer text is shown as it was typed, with its links and with its spoilers hidden. */
const MAX_FORMATTED = 20_000;
/**
 * A text with more headings, list lines and code blocks than this is shown like one that is too long:
 * a few letters each would otherwise fill the screen with thousands of parts.
 */
const MAX_BLOCKS = 200;
/** Marks inside marks: what is inside the fifth is shown as typed. */
const MAX_DEPTH = 4;
/** What the one-line places say instead of a spoiler. */
export const HIDDEN_TEXT = "Hidden text";

const NL = 10;
const CR = 13;
const SPACE = 32;
const HASH = 35;
const STAR = 42;
const PLUS = 43;
const DASH = 45;
const DOT = 46;
const UNDERSCORE = 95;
const BACKTICK = 96;
const PIPE = 124;
const TILDE = 126;

/** White space as `\s` has it. Written out, so that it is the same on every device. */
function isSpace(c: number): boolean {
  if (c < 128) return c === SPACE || (c >= 9 && c <= 13);
  return (
    c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 ||
    c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff
  );
}

function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

function isWordChar(c: number): boolean {
  return isDigit(c) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === UNDERSCORE;
}

/** First and last of the signs that join the letter before them: accents, vowels, emoji parts. */
const JOINING = [
  0x0300, 0x036f, 0x0483, 0x0489, 0x0591, 0x05bd, 0x05bf, 0x05bf, 0x05c1, 0x05c2, 0x05c4, 0x05c5, 0x05c7, 0x05c7,
  0x0610, 0x061a, 0x064b, 0x065f, 0x0670, 0x0670, 0x06d6, 0x06dc, 0x06df, 0x06e4, 0x06e7, 0x06e8, 0x06ea, 0x06ed,
  0x0900, 0x0903, 0x093a, 0x093c, 0x093e, 0x094f, 0x0e31, 0x0e31, 0x0e34, 0x0e3a, 0x0e47, 0x0e4e, 0x0eb1, 0x0eb1,
  0x0eb4, 0x0ebc, 0x0ec8, 0x0ece, 0x102b, 0x103e, 0x17b4, 0x17d3, 0x17dd, 0x17dd, 0x1ab0, 0x1aff, 0x1dc0, 0x1dff,
  0x200c, 0x200d, 0x20d0, 0x20ff, 0xfe00, 0xfe0f, 0xfe20, 0xfe2f,
];

/** A mark with such a sign after it is part of a character, like the star of the keycap *️⃣. */
function joins(c: number): boolean {
  if (c < 0x0300) return false;
  for (let i = 0; i < JOINING.length; i += 2) {
    if (c >= JOINING[i] && c <= JOINING[i + 1]) return true;
  }
  return false;
}

/** A line that is a heading or belongs to a list. `body` is where its words start. */
interface BlockLine {
  start: number;
  end: number;
  next: number;
  body: number;
  level: number;
  /** "" for a heading. */
  marker: string;
}

/** Reads one text. Places are counted in UTF-16 units, as in Kotlin and with Swift's `utf16`. */
class Reader {
  /** How many letters were looked at, for the test that long texts stay quick. */
  steps = 0;
  /** Where the spoilers of the last `inline` call begin and end. */
  private spoilers: [number, number][] = [];
  /** The same for the blocks that were read, in order: what stays hidden above the limits. */
  private hidden: [number, number][] = [];
  private readonly s: string;

  constructor(s: string) {
    this.s = s;
  }

  /** The letter at `i`, or -1 outside of `from`..`to`. */
  private at(i: number, from: number, to: number): number {
    return i >= from && i < to ? this.s.charCodeAt(i) : -1;
  }

  private blank(from: number, to: number): boolean {
    let i = from;
    while (i < to && isSpace(this.s.charCodeAt(i))) i += 1;
    this.steps += i - from + 1;
    return i >= to;
  }

  /** `to` without the line end right before it. */
  private withoutLineEnd(from: number, to: number): number {
    if (this.at(to - 1, from, to) !== NL) return to;
    return this.at(to - 2, from, to) === CR ? to - 2 : to - 1;
  }

  /** `i`, or the place after the line end that starts there. */
  private afterLineEnd(i: number): number {
    const c = this.at(i, 0, this.s.length);
    if (c === NL) return i + 1;
    return c === CR && this.at(i + 1, 0, this.s.length) === NL ? i + 2 : i;
  }

  // ── Blocks ──

  read(): BlockToken[] {
    const whole = this.s.length;
    if (whole === 0) return [{ kind: "paragraph", tokens: [{ kind: "text", text: "" }] }];
    const blocks: BlockToken[] = [];
    let last = 0;
    for (;;) {
      const open = this.fence(last);
      if (open < 0) break;
      let body = open + 3;
      while (this.isLang(this.at(body, 0, whole))) body += 1;
      const lang = this.s.slice(open + 3, body);
      body = this.afterLineEnd(body);
      const close = this.fence(body);
      if (close < 0) break;
      this.section(last, this.withoutLineEnd(last, open), blocks);
      blocks.push({ kind: "codeblock", lang, code: this.s.slice(body, this.withoutLineEnd(body, close)) });
      last = this.afterLineEnd(close + 3);
    }
    this.section(last, whole, blocks);
    const tooMany = blocks.filter((b) => b.kind !== "paragraph").length > MAX_BLOCKS;
    return whole > MAX_FORMATTED || tooMany ? [{ kind: "paragraph", tokens: this.onlySpoilers() }] : blocks;
  }

  /**
   * The whole text as typed, with its links, but with everything hidden that its spoilers hide. They
   * were found by all the rules: a || in code or between other marks hides nothing here either.
   */
  private onlySpoilers(): InlineToken[] {
    const out: InlineToken[] = [];
    let plain = 0;
    for (const [start, end] of this.hidden) {
      out.push(...this.links(plain, start), { kind: "spoiler", children: this.links(start + 2, end - 2) });
      plain = end;
    }
    out.push(...this.links(plain, this.s.length));
    return out;
  }

  private isLang(c: number): boolean {
    this.steps += 1;
    return isWordChar(c) || c === DASH || c === PLUS;
  }

  /** The next ``` from `i` on, or -1. */
  private fence(i: number): number {
    const found = this.s.indexOf("```", i);
    this.steps += (found < 0 ? this.s.length : found) - i + 1;
    return found;
  }

  /** The text between two code blocks: paragraphs, headings and list lines. */
  private section(from: number, to: number, out: BlockToken[]) {
    if (from >= to) return;
    const lines = this.blockLines(from, to);
    const whole = this.inline(from, to, 0);
    if (lines.length === 0 || this.spoilerCrosses(lines)) {
      out.push({ kind: "paragraph", tokens: whole });
      this.hidden.push(...this.spoilers);
      return;
    }
    const read = (start: number, end: number) => {
      const tokens = this.inline(start, end, 0);
      this.hidden.push(...this.spoilers);
      return tokens;
    };
    let at = from;
    for (const l of lines) {
      if (l.start > at) out.push({ kind: "paragraph", tokens: read(at, this.withoutLineEnd(at, l.start)) });
      const tokens = read(l.body, l.end);
      if (l.marker) out.push({ kind: "item", level: l.level === 1 ? 1 : 2, marker: l.marker, tokens });
      else out.push({ kind: "heading", level: l.level === 1 ? 1 : l.level === 2 ? 2 : 3, tokens });
      at = l.next;
    }
    if (at < to) out.push({ kind: "paragraph", tokens: read(at, to) });
  }

  /**
   * Whether a spoiler over several lines has one of `lines` in it. It stays one spoiler then, and the
   * text has no headings and lists: hidden words never show because of how a line starts.
   */
  private spoilerCrosses(lines: BlockLine[]): boolean {
    let l = 0;
    // The spoilers come in order and never overlap.
    for (const [start, end] of this.spoilers) {
      while (l < lines.length && lines[l].end <= start) l += 1;
      this.steps += 1;
      if (l < lines.length && lines[l].start < end && (lines[l].start > start || lines[l].end < end)) return true;
    }
    return false;
  }

  private blockLines(from: number, to: number): BlockLine[] {
    const out: BlockLine[] = [];
    let start = from;
    while (start < to) {
      let nl = start;
      while (nl < to && this.s.charCodeAt(nl) !== NL) nl += 1;
      this.steps += nl - start + 1;
      const next = Math.min(nl + 1, to);
      const line = this.blockLine(start, this.withoutLineEnd(start, next), next);
      if (line) out.push(line);
      start = next;
    }
    return out;
  }

  private blockLine(start: number, end: number, next: number): BlockLine | null {
    let i = start;
    while (i - start < 4 && this.at(i, start, end) === HASH) i += 1;
    const hashes = i - start;
    if (hashes > 0) {
      const heading = hashes < 4 && this.at(i, start, end) === SPACE && !this.blank(i, end);
      return heading ? { start, end, next, body: i + 1, level: hashes, marker: "" } : null;
    }
    while (this.at(i, start, end) === SPACE) i += 1;
    const indent = i - start;
    this.steps += indent + 1;
    if (indent === 1) return null;
    const mark = i;
    const c = this.at(i, start, end);
    if (c === DASH || c === STAR) {
      i += 1;
    } else {
      while (i - mark < 2 && isDigit(this.at(i, start, end))) i += 1;
      if (i === mark || this.at(i, start, end) !== DOT) return null;
      i += 1;
    }
    if (this.at(i, start, end) !== SPACE || this.blank(i, end)) return null;
    return { start, end, next, body: i + 1, level: indent === 0 ? 1 : 2, marker: this.s.slice(mark, i) };
  }

  // ── Inside a block ──

  /** Reads `code`, **bold**, ~~strike~~, ||spoiler||, *italic*, _italic_, and web links. */
  inline(from: number, to: number, depth: number): InlineToken[] {
    if (depth === 0) this.spoilers = [];
    if (from >= to) return [];
    if (depth > MAX_DEPTH) return [{ kind: "text", text: this.s.slice(from, to) }];
    const out: InlineToken[] = [];
    // The next star and underscore that can end italic text. They only move on.
    const ends = { star: from, underscore: from };
    let plain = from;
    let i = from;
    while (i < to) {
      this.steps += 1;
      const c = this.s.charCodeAt(i);
      let end = -1;
      let token: InlineToken | null = null;
      if (c === BACKTICK) {
        end = this.codeEnd(i, to);
        if (end >= 0) token = { kind: "code", text: this.s.slice(i + 1, end) };
        end += 1;
      } else if (c === STAR || c === TILDE || c === PIPE) {
        end = this.pairEnd(c, i, from, to);
        if (end >= 0) {
          if (c === PIPE) this.spoilers.push([i, end + 2]);
          const kind = c === STAR ? "bold" : c === TILDE ? "strike" : "spoiler";
          token = { kind, children: this.inline(i + 2, end, depth + 1) };
        }
        end += 2;
      }
      if (!token && (c === STAR || c === UNDERSCORE)) {
        end = this.italicEnd(c, i, from, to, ends);
        if (end >= 0) token = { kind: "italic", children: this.inline(i + 1, end, depth + 1) };
        end += 1;
      }
      if (token) {
        out.push(...this.links(plain, i), token);
        plain = end;
        i = end;
      } else {
        i += 1;
      }
    }
    out.push(...this.links(plain, to));
    return out;
  }

  /** The backtick that ends the code starting at `i`: on the same line, with something between. */
  private codeEnd(i: number, to: number): number {
    if (joins(this.at(i + 1, i, to))) return -1;
    let e = i + 1;
    while (e < to) {
      const c = this.s.charCodeAt(e);
      if (c === NL) break;
      if (c === BACKTICK && !joins(this.at(e + 1, i, to))) break;
      e += 1;
    }
    this.steps += e - i;
    return e < to && e > i + 1 && this.s.charCodeAt(e) === BACKTICK ? e : -1;
  }

  private isPair(c: number, i: number, from: number, to: number): boolean {
    return this.at(i, from, to) === c && this.at(i + 1, from, to) === c && !joins(this.at(i + 2, from, to));
  }

  /** The next pair of `c` after the one at `i`, when there are words between the two. */
  private pairEnd(c: number, i: number, from: number, to: number): number {
    if (!this.isPair(c, i, from, to)) return -1;
    let e = i + 2;
    while (e < to && !this.isPair(c, e, from, to)) e += 1;
    this.steps += e - i;
    return e < to && e > i + 2 && !this.blank(i + 2, e) ? e : -1;
  }

  /** `*…*` or `_…_`: no white space inside next to the marks, and `_` doesn't count within a word. */
  private italicEnd(c: number, i: number, from: number, to: number, ends: { star: number; underscore: number }): number {
    const next = this.at(i + 1, from, to);
    if (c === UNDERSCORE && isWordChar(this.at(i - 1, from, to))) return -1;
    if (next === c || next === SPACE || next === NL || next === CR || joins(next)) return -1;
    const key = c === STAR ? "star" : "underscore";
    const first = Math.max(ends[key], i + 2);
    let e = first;
    while (e < to && !this.endsItalic(c, e, from, to)) e += 1;
    this.steps += e - first + 1;
    ends[key] = e;
    return e < to ? e : -1;
  }

  private endsItalic(c: number, i: number, from: number, to: number): boolean {
    if (this.s.charCodeAt(i) !== c) return false;
    const before = this.at(i - 1, from, to);
    const next = this.at(i + 1, from, to);
    if (before === SPACE || before === NL || next === c || joins(next)) return false;
    return c === STAR || !isWordChar(next);
  }

  // ── Links ──

  /** Text with its http(s) addresses as links. */
  private links(from: number, to: number): InlineToken[] {
    const out: InlineToken[] = [];
    let plain = from;
    let i = from;
    while (i < to) {
      this.steps += 1;
      const start = this.addressStart(i, to);
      if (start < 0) {
        i += 1;
        continue;
      }
      let end = start;
      while (end < to && !this.endsAddress(this.s.charCodeAt(end))) end += 1;
      this.steps += end - i;
      const stop = this.withoutPunctuation(i, end);
      if (stop - i > "https://".length) {
        if (i > plain) out.push({ kind: "text", text: this.s.slice(plain, i) });
        const url = this.s.slice(i, stop);
        out.push({ kind: "link", url, label: url });
        plain = stop;
      }
      i = end;
    }
    if (plain < to) out.push({ kind: "text", text: this.s.slice(plain, to) });
    return out;
  }

  /** The place after `http://` or `https://` at `i`, or -1. */
  private addressStart(i: number, to: number): number {
    for (const scheme of ["http://", "https://"]) {
      if (i + scheme.length <= to && this.s.startsWith(scheme, i)) return i + scheme.length;
    }
    return -1;
  }

  private endsAddress(c: number): boolean {
    return isSpace(c) || (c < 128 && "<>[]{}\"'`".includes(String.fromCharCode(c)));
  }

  /** Leaves out the punctuation of the sentence, but keeps a `)` that was opened in the address. */
  private withoutPunctuation(from: number, to: number): number {
    let open = 0;
    for (let i = from; i < to; i++) {
      const c = this.s[i];
      if (c === "(") open += 1;
      else if (c === ")") open -= 1;
    }
    this.steps += to - from;
    let end = to;
    while (end > from && ".,!?;:)".includes(this.s[end - 1])) {
      if (this.s[end - 1] === ")") {
        if (open >= 0) break;
        open += 1;
      }
      end -= 1;
    }
    return end;
  }
}

/** Splits text into code blocks, headings, list lines and paragraphs, with their inline formatting. */
export function parseMarkdown(input: string): BlockToken[] {
  return new Reader(input).read();
}

/** How much work reading a text takes, counted in steps (for tests). */
export function stepsFor(input: string): number {
  const r = new Reader(input);
  r.read();
  return r.steps;
}

/** The unique http(s) links of a message that anyone sees: not those in code blocks and spoilers. */
export function linksIn(blocks: BlockToken[]): string[] {
  const seen = new Set<string>();
  for (const b of blocks) if (b.kind !== "codeblock") collectLinks(b.tokens, seen);
  return [...seen];
}

/** Extracts unique http(s) URLs from message text (ignoring fenced code blocks and spoilers). */
export function extractUrls(input: string): string[] {
  return linksIn(parseMarkdown(input));
}

function collectLinks(tokens: InlineToken[], seen: Set<string>) {
  for (const t of tokens) {
    if (t.kind === "link") seen.add(t.url);
    else if (t.kind !== "text" && t.kind !== "code" && t.kind !== "spoiler") collectLinks(t.children, seen);
  }
}

/** A message in one line, for the chat list and quotes: its words without the marks. */
export function oneLine(input: string): string {
  const parts = parseMarkdown(input).map((b) => {
    if (b.kind === "codeblock") return b.code;
    // A number is worth reading, a bullet isn't.
    const number = b.kind === "item" && b.marker.endsWith(".") ? `${b.marker} ` : "";
    return number + words(b.tokens);
  });
  // A message of only marks, like ``` ```, has nothing left: it stays as typed.
  return onOneLine(parts.join(" ")) || onOneLine(input);
}

function onOneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function words(tokens: InlineToken[]): string {
  return tokens
    .map((t) => {
      if (t.kind === "text" || t.kind === "code") return t.text;
      if (t.kind === "link") return t.url;
      return t.kind === "spoiler" ? HIDDEN_TEXT : words(t.children);
    })
    .join("");
}

/** At most `max` letters of a text, never cut inside a character. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  while (end > 0 && insideCharacter(text, end)) end -= 1;
  return text.slice(0, end);
}

function insideCharacter(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  const before = text.charCodeAt(i - 1);
  const second = c === 0xd83c ? text.charCodeAt(i + 1) : 0;
  const skinTone = second >= 0xdffb;
  // A flag is two letters of its own kind.
  const flag = second >= 0xdde6 && second <= 0xddff && before >= 0xdde6 && before <= 0xddff;
  // U+200D joins emoji, U+17D2 puts the next Khmer letter below the one before.
  const joined = before === 0x200d || before === 0x17d2;
  return joins(c) || (c >= 0xdc00 && c <= 0xdfff) || skinTone || flag || joined;
}
