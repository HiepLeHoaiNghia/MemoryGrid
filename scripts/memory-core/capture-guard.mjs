// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, C3): before memory_capture writes, look for the note that already says it.
// living-docs-exempt — module of scripts/memory-core; the measure and its threshold are fixed in plans/ms-261201-engine-public-ready/reports/threshold-similar.md.
//
// Measured 2026-12-01: capturing the same text twice made two files, and nothing told the agent that a note on the topic already existed. The failure
// this guards against is not "forgot to write it down", it is "wrote a fifth near-duplicate nobody can find". So, before a write:
//   - a capture whose text is IDENTICAL to an earlier capture is not written again; the earlier one is named (`existing`);
//   - the notes that already hold most of the words of the text are listed (`similar`), so the agent can read one and update it instead.
// The write itself is never blocked by a near match: there is no tool to update a note yet, and the threshold has to be measured on real hosts first.
//
// "Similar" does not use the search score: it has no common scale across keyword, meaning and hybrid search (audit item C2). It is the share of the
// text's distinct words that are already in the candidate note, so it means the same thing whichever way the candidate was found.

export const SIMILAR_MIN_OVERLAP = 0.6;
export const SIMILAR_MAX = 3;
export const MIN_WORDS = 4;
const QUERY_WORDS = 40;
const CANDIDATES = 6;

const normText = (s) => String(s).normalize('NFC').toLowerCase();
const rawWords = (s) => normText(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Distinct words of three characters or more. */
export function wordsOf(text) {
  return new Set(rawWords(text).filter((w) => [...w].length >= 3));
}

/** Share of the distinct words of `text` that are also in `note` (1 means every word of the text is already there). */
export function overlapOf(text, note) {
  const mine = wordsOf(text);
  if (!mine.size) return 0;
  const theirs = wordsOf(note);
  let hit = 0;
  for (const w of mine) if (theirs.has(w)) hit++;
  return hit / mine.size;
}

const squash = (s) => normText(s).replace(/\s+/g, ' ').trim();

/** The text of a capture note without its frontmatter and without the title line the server adds. */
export function captureBody(content) {
  const text = String(content);
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
  let body = fm ? text.slice(fm[0].length) : text;
  if (fm && /^title: /m.test(fm[1])) body = body.replace(/^\s*# [^\n]*\n/, '');
  return squash(body);
}

/**
 * @param {{search: Function, get: Function}} backend
 * @returns {Promise<{existing: {path: string} | null, similar: {path: string, overlap: number, snippet: string}[]}>}
 */
export async function checkBeforeCapture(backend, text) {
  const isCapture = (p) => /(^|\/)captures\//.test(p); // with several vaults a path starts with the vault name
  if (rawWords(text).length < MIN_WORDS) return { existing: null, similar: [] }; // too short to say anything about
  const query = rawWords(text).slice(0, QUERY_WORDS).join(' ');
  let hits = [];
  try {
    hits = await backend.search(query, { limit: CANDIDATES });
  } catch {
    return { existing: null, similar: [] }; // a search that fails must not stop a person from saving a note
  }
  const wanted = squash(text);
  let existing = null;
  const similar = [];
  for (const h of hits) {
    let note = null;
    try {
      note = await backend.get(h.path);
    } catch { /* unreadable now: skip it */ }
    if (!note) continue;
    if (!existing && isCapture(h.path) && captureBody(note.content) === wanted) existing = { path: h.path };
    const overlap = overlapOf(text, note.content);
    if (overlap >= SIMILAR_MIN_OVERLAP) similar.push({ path: h.path, overlap: Math.round(overlap * 100) / 100, snippet: squash(h.snippet ?? '').slice(0, 160) });
  }
  similar.sort((a, b) => b.overlap - a.overlap);
  return { existing, similar: similar.slice(0, SIMILAR_MAX) };
}
