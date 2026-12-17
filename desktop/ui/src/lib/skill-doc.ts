// plan-exempt — plans/261217-issue-14-symlinked-skill/plan.md (Phase 1, T3). living-docs-exempt — one pure function of the Skill health view.
// Issue 14: any answer that was not OK became an empty file, and an empty file says "no content yet": a failed load was told as an empty one.

/** The part of a fetch Response this needs, so a test can pass a plain object. */
export interface DocAnswer {
  ok: boolean;
  status: number;
  json: () => Promise<{ content?: string; error?: string } | null>;
}

/** The markdown the Document tab shows: the text, "no content" only for a file that is really empty, and "could not load" with the server's reason when the load failed. */
export async function skillDocText(name: string, res: DocAnswer, words: { empty: string; failed: string }): Promise<string> {
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    return `# ${name}\n\n${words.failed}\n\n${body?.error ?? `HTTP ${res.status}`}`;
  }
  const body = await res.json().catch(() => null);
  return body?.content ? body.content : `# ${name}\n\n${words.empty}`;
}
