import { describe, expect, it } from "vitest";
import { createDelayedSearch } from "./delayedSearch";

const after = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

function searcher(times: Record<string, number> = {}) {
  const asked: string[] = [];
  const found: string[] = [];
  const failed: string[] = [];
  const s = createDelayedSearch<string>({
    wait: 10,
    search: async (q) => {
      asked.push(q);
      await after(times[q] ?? 0);
      if (q === "broken") throw new Error("closed");
      return `answer to ${q}`;
    },
    found: (q, a) => found.push(`${q}: ${a}`),
    failed: (e) => failed.push(String(e)),
  });
  return { s, asked, found, failed };
}

describe("searching while the person types", () => {
  it("asks once, when they stop", async () => {
    const { s, asked, found } = searcher();
    for (const q of ["an", "ang", "angk", "angkor"]) s.ask(q);
    await after(60);
    expect(asked).toEqual(["angkor"]);
    expect(found).toEqual(["angkor: answer to angkor"]);
  });

  it("never lets an older answer replace a newer one", async () => {
    const { s, asked, found } = searcher({ rice: 80 });
    s.ask("rice");
    await after(30);
    s.ask("rice market");
    await after(150);
    expect(asked).toEqual(["rice", "rice market"]);
    expect(found).toEqual(["rice market: answer to rice market"]);
  });

  it("says when it failed, and nothing after it was stopped", async () => {
    const { s, asked, found, failed } = searcher();
    s.ask("broken");
    await after(60);
    expect(failed).toEqual(["Error: closed"]);
    s.ask("gone");
    s.stop();
    await after(60);
    expect(asked).toEqual(["broken"]);
    expect(found).toEqual([]);
  });
});
