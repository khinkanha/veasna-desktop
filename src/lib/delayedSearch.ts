// Asks the engine once the person stops typing, not at every letter. Only the answer to the last
// question counts, whatever comes back first.

/** How long nothing is typed before the search starts. */
export const SEARCH_WAIT_MS = 250;

export function createDelayedSearch<T>(o: {
  search: (query: string) => Promise<T>;
  found: (query: string, answer: T) => void;
  failed: (error: unknown) => void;
  wait?: number;
}) {
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    turn++;
    clearTimeout(timer);
  };
  return {
    ask: (query: string) => {
      stop();
      const mine = turn;
      timer = setTimeout(() => {
        o.search(query).then(
          (answer) => mine === turn && o.found(query, answer),
          (e) => mine === turn && o.failed(e),
        );
      }, o.wait ?? SEARCH_WAIT_MS);
    },
    /** Nothing is waited for any more. */
    stop,
  };
}
