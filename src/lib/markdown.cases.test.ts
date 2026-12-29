// The rules of formatted text, from the file that the Android and iOS apps run too.
import { describe, expect, it } from "vitest";
import { cutText, oneLine, parseMarkdown, stepsFor, type BlockToken, type InlineToken } from "./markdown";
import file from "./markdown.cases.json";

/** A part as the case file writes it. */
type Part = string | Part[];

function inlinePart(t: InlineToken): Part {
  if (t.kind === "text") return t.text;
  if (t.kind === "code") return ["code", t.text];
  if (t.kind === "link") return ["link", t.url];
  return [t.kind, ...t.children.map(inlinePart)];
}

function blockPart(b: BlockToken): Part {
  if (b.kind === "codeblock") return [b.kind, b.lang, b.code];
  const words = b.tokens.map(inlinePart);
  if (b.kind === "heading") return [b.kind, String(b.level), ...words];
  if (b.kind === "item") return [b.kind, String(b.level), b.marker, ...words];
  return [b.kind, ...words];
}

function count(tokens: InlineToken[]): number {
  return tokens.reduce((n, t) => n + 1 + ("children" in t ? count(t.children) : 0), 0);
}

/** What each spoiler hides, as far as it is plain words and links. */
function hidden(tokens: InlineToken[]): string[] {
  return tokens.flatMap((t) => {
    if (!("children" in t)) return [];
    if (t.kind !== "spoiler") return hidden(t.children);
    return [t.children.map((c) => (c.kind === "text" ? c.text : c.kind === "link" ? c.url : "")).join("")];
  });
}

describe("the shared cases", () => {
  it.each(file.cases)("$name", (c) => {
    expect(parseMarkdown(c.text).map(blockPart)).toEqual(c.blocks);
    expect(oneLine(c.text)).toBe(c.line);
    expect(stepsFor(c.text)).toBeLessThanOrEqual(file.stepsPerLetter * (c.text.length + 1));
  });

  it.each(file.long)("$name, $length letters", (c) => {
    const text = (c.start + c.repeat.repeat(Math.ceil(c.length / c.repeat.length))).slice(0, c.length);
    const blocks = parseMarkdown(text);
    expect(blocks).toHaveLength(c.blocks);
    expect(blocks.reduce((n, b) => n + (b.kind === "codeblock" ? 0 : count(b.tokens)), 0)).toBe(c.parts);
    const covered = blocks.flatMap((b) => (b.kind === "codeblock" ? [] : hidden(b.tokens)));
    expect(covered.length).toBe(c.spoilers);
    expect(covered.slice(0, 3)).toEqual(c.hidden);
    expect(stepsFor(text)).toBeLessThanOrEqual(file.stepsPerLetter * c.length);
  });
});

it("never cuts a line inside a character", () => {
  expect(cutText("abc", 3)).toBe("abc");
  expect(cutText("abcd", 3)).toBe("abc");
  expect(cutText("aស្រី", 2)).toBe("a");
  expect(cutText("aស្រី", 4)).toBe("a");
  expect(cutText("a👍🏽", 3)).toBe("a");
  expect(cutText("a👩‍👩‍👧b", 6)).toBe("a");
  expect(cutText("a🇰🇭b", 3)).toBe("a");
});
