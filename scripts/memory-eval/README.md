# memory-eval

Measures how well a retrieval backend finds the right note for a question. It exists because the first
experiment (19 questions, no uncertainty) showed that "semantic search" is only worth having when it beats
plain keyword search on *your* notes in *your* language, and that has to be re-measured, not assumed.

No dependencies beyond Node 22+. Dense backends need an [Ollama](https://ollama.com) server with the
embedding model pulled (`ollama pull bge-m3`).

## Run it

```bash
node scripts/memory-eval/run.mjs \
  --root /path/to/vault \
  --dataset questions.jsonl \
  --backends bm25,dense:bge-m3,hybrid:bm25+dense:bge-m3 \
  --per-question
```

The table reports hit@1/5/10, MRR and nDCG@10, each with a 95% bootstrap interval, then the paired MRR
difference against a baseline (`bm25` unless you pass `--baseline`). **An interval that contains 0 means
the two systems are not distinguishable on this question set**, whatever the point values say.

| Backend spec | What it is |
|---|---|
| `bm25` | Lexical baseline, Unicode-aware (Vietnamese diacritics do not split words) |
| `dense:<model>` | One vector per document from an Ollama embedding model |
| `hybrid:bm25+dense:<model>` | Reciprocal rank fusion (k = 60) of the two |
| `route-hybrid:<model>` | What the engine does by default: keyword search alone for an identifier lookup, the blend above for everything else |
| `memory-http:<url of /mcp>` | The shared memory service as an agent reaches it; it must be running and indexed, and the token is sent when there is one |
| `memory:<module.mjs>` | Any backend that implements `docs/memory-contract.md`, such as `scripts/memory-core/tier0/index.mjs`; needs `--memory-vault` |

Vectors are cached per model under `~/.cache/mg-memory-eval` (override with `--cache-dir` or
`MG_EVAL_CACHE`) and keyed by a hash of the embedded text, so a second run only embeds new or changed files
and an interrupted run resumes.

## Question sets

```jsonc
// judged (the real dataset): relevance comes from pooled judging, grade 1..3
{"id": "q001", "text": "how do I sync a private fork", "lang": "en", "relevant": [{"path": "docs/a.md", "grade": 3}]}
// legacy: any path containing a substring counts as relevant (reproduces the first experiment)
{"id": "L01", "text": "...", "gold": ["fork-disabled"]}
```

Questions whose relevant documents are not in the corpus are dropped and reported, never scored as misses.

**Keep question sets out of this directory.** They describe private notes; they belong in the vault.

## Pooled judging

`pool.mjs` builds the candidate pool for relevance judging. For each question it merges the top-N documents of
several different systems, so judging is not tied to one system and a system that finds a relevant document
nobody else found is not penalised. The judge must be someone (or some model) that did not write the question.
Documents outside the pool are treated as not relevant.

```bash
node scripts/memory-eval/pool.mjs --root /path/to/vault --questions candidates.jsonl \
  --backends bm25,dense:all-minilm,dense:bge-m3 --depth 10 --out pool.jsonl
```

## Limits

- Documents are represented by their file name plus the first `--embed-chars` characters (default 1200); a dense
  backend that chunks whole files can score differently.
- Results hold for the corpus and language of the question set; a Vietnamese set says little about English.
- **The engine's own defaults were measured on one person's notes.** The model (`bge-m3`), the rule that an identifier lookup uses keyword search alone, and
  the similarity floors were chosen on the author's notes (Vietnamese mixed with English) with 99 independently judged questions: on full-sentence
  questions hit@5 was 0.869 for meaning against 0.545 for keywords; on identifier lookups 0.850 for keywords against 0.575 for meaning. They have not been
  checked on other languages or other kinds of notes that we know of. This tool is how you check them on yours.
- This folder does not generate a question set. You write the questions (30 or more, in the words you would really type) and name the note that answers each;
  `pool.mjs` then helps a second person, or a model that did not write the questions, judge the candidates.
- Small question sets give wide intervals; read the interval, not the point value.

## Tests

```bash
node --test "scripts/memory-eval/test/*.test.mjs"
```
