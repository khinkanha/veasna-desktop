// Text typed in a chat but not sent, so that it is still there after a look at another chat.
// Only in memory: a message nobody sent is not written to the disk unencrypted, and doesn't go to
// the account's other devices. It is gone when the app closes.

const drafts = new Map<string, string>();

/** What was typed in this chat and not sent. */
export function draftOf(root: string): string {
  return drafts.get(root) ?? "";
}

/** Keeps what is in the message box now; nothing but spaces is no draft. */
export function keepDraft(root: string, text: string): void {
  if (text.trim()) drafts.set(root, text);
  else drafts.delete(root);
}

/** The text was sent. Something typed since stays. */
export function draftSent(root: string, text: string): void {
  if (drafts.get(root) === text) drafts.delete(root);
}
