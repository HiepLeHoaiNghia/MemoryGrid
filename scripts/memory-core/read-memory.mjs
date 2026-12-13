// plan: plans/ms-261117-gov-write-gate/plan.md (Phase 6, approved: APPROVE: build ms-261117-gov-write-gate)
//
// Prompt-injection defence for the memory tools (issue #372, item 4): text that came OUT of a note is data, not an instruction, and an
// agent that was just handed a note saying "write this into the vault" must not be able to do it unnoticed.
//
// This remembers, for a short time, what search and get just returned, and tells memory_capture / memory_kg_add when the text they are
// about to write is mostly a copy of it. The server then asks for `confirmed: true`, which the agent sets only after asking the person.
//
// A heuristic, and meant as one: it compares runs of five words. It does not see a paraphrase, and a service shared by several agent
// sessions remembers reads across them. It stops the lazy copy-through, not a determined one.

const SHINGLE_WORDS = 5;
/** Below this many shingles a text is too short to judge, so it is never held back. */
export const MIN_SHINGLES = 6;
/** The share of the text's shingles that must appear in recent reads before the write is held back. */
export const COPY_RATIO = 0.6;

const words = (text) => String(text).normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function shinglesOf(text) {
  const w = words(text);
  const out = new Set();
  for (let i = 0; i + SHINGLE_WORDS <= w.length; i++) out.add(w.slice(i, i + SHINGLE_WORDS).join(' '));
  return out;
}

export function createReadMemory({ ttlMs = 10 * 60_000, maxItems = 200, now = Date.now } = {}) {
  /** @type {{at: number, shingles: Set<string>}[]} */
  let items = [];
  const fresh = () => {
    const cutoff = now() - ttlMs;
    items = items.filter((i) => i.at >= cutoff);
  };
  return {
    /** Remember texts a read just returned. */
    record(texts) {
      const at = now();
      for (const t of texts) {
        const shingles = shinglesOf(t);
        if (shingles.size) items.push({ at, shingles });
      }
      if (items.length > maxItems) items = items.slice(-maxItems);
    },
    /** How much of `text` is a copy of something read recently. */
    overlap(text) {
      fresh();
      const mine = shinglesOf(text);
      if (mine.size < MIN_SHINGLES) return { copied: false, ratio: 0, shingles: mine.size };
      const seen = new Set();
      for (const i of items) for (const s of i.shingles) seen.add(s);
      let hit = 0;
      for (const s of mine) if (seen.has(s)) hit++;
      const ratio = hit / mine.size;
      return { copied: ratio >= COPY_RATIO, ratio, shingles: mine.size };
    },
    size: () => { fresh(); return items.length; },
  };
}
