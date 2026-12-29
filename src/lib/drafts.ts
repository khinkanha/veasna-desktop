// Text typed in a chat but not sent, so that it is still there after a look at another chat or a
// restart. The engine keeps it in the account's encrypted database, on this computer only; it is
// never sent to the account's other devices and goes when the account is signed out here.

/** Where the text is kept: the engine. */
export interface DraftStore {
  read: (root: string) => Promise<string>;
  write: (root: string, text: string) => Promise<void>;
}

const WRITE_AFTER_MS = 400;

export class Drafts {
  /** What this window knows, by chat. A chat that isn't here hasn't been read yet. */
  private known = new Map<string, string>();
  private unsaved = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> = Promise.resolve();

  constructor(private store: DraftStore) {}

  /** What was typed in this chat, as far as this window knows. */
  now(root: string): string {
    return this.known.get(root) ?? "";
  }

  /** The same, read from the engine the first time. What was typed meanwhile wins. */
  async load(root: string): Promise<string> {
    if (!this.known.has(root)) {
      try {
        const kept = await this.store.read(root);
        if (!this.known.has(root)) this.known.set(root, kept);
      } catch {
        /* nothing kept, or the account is closed: an empty box */
      }
    }
    return this.now(root);
  }

  /** Keeps what is in the message box now; nothing but spaces is no draft. */
  keep(root: string, text: string): void {
    const t = text.trim() ? text : "";
    if (this.known.get(root) === t) return;
    this.known.set(root, t);
    this.unsaved.add(root);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), WRITE_AFTER_MS);
  }

  /** The text was sent. Something typed since stays. */
  sent(root: string, text: string): void {
    if (this.known.get(root) !== text) return;
    this.keep(root, "");
    void this.save();
  }

  /** Writes what isn't written yet, one after another. */
  save(): Promise<void> {
    clearTimeout(this.timer);
    this.saving = this.saving.then(async () => {
      for (const root of [...this.unsaved]) {
        this.unsaved.delete(root);
        try {
          await this.store.write(root, this.now(root));
        } catch {
          /* it is still in this window's memory */
        }
      }
    });
    return this.saving;
  }

  /** Another account is about to open: writes what is left, then forgets everything here. */
  async leaveAccount<T>(change: () => Promise<T>): Promise<T> {
    await this.save();
    this.known.clear();
    try {
      return await change();
    } finally {
      clearTimeout(this.timer);
      this.known.clear();
      this.unsaved.clear();
    }
  }
}
