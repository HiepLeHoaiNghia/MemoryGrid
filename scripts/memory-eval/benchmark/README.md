# Retrieval benchmark: MemoryGrid against other memory servers

A reproducible comparison of how well memory servers find the right note, run the way an agent host runs them: over MCP on stdio.
Everything below was measured on one MacBook on 2026-12-12; the commands to repeat it are at the end of this file.

## What is measured

- **Corpus:** the 189 "concepts" pages of the Kubernetes documentation, `kubernetes/website` at commit `cc19388ff745`, licence CC BY 4.0.
  `prepare-corpus.mjs` fetches exactly that commit.
- **Questions** (`data/questions.jsonl`): 118 answerable questions, each asked twice (as written, and reworded with at most 34% of the words in common),
  and 72 questions the corpus does not answer. They were written by the author of MemoryGrid (an AI agent). **No person checked them**; a script and
  two models did, with controls (below).
- **Numbers:** hit@1, hit@5 and MRR with 95% bootstrap intervals (2,000 resamples) for the answerable questions; for the unanswerable ones, the share
  for which the system still returned at least one note (lower is better; it is not a score of the quality of the answer); size of `tools/list`;
  time until the index is complete; median query time. MRR is the average of 1 divided by the rank of the right page.

## Systems

| Name | What runs |
|---|---|
| `bm25-baseline` | plain keyword scoring over the same files, in this process (not MCP) |
| `mg-keyword`, `mg-hybrid-bge-m3` | the MemoryGrid memory server of this checkout; the second blends keyword and `bge-m3` vectors from a local Ollama |
| `basic-memory-text`, `-hybrid`, `-semantic` | Basic Memory (PyPI `basic-memory==1.1.0`) in a container, `bm_search` with that mode |
| `mcp-reference-memory` | `@modelcontextprotocol/server-memory@2025.9.25` in a container; one entity per page, `search_nodes` |

## Results: the Kubernetes pages (95% intervals)

| System | hit@1 as written | hit@5 as written | MRR as written | MRR reworded | Index | Median query |
|---|---|---|---|---|---|---|
| bm25-baseline (not MCP) | 74.6% [66.9-82.2] | 91.5% [86.4-95.8] | 0.823 [0.766-0.878] | 0.611 [0.539-0.681] | 0.1 s | 0 ms |
| mg-keyword | 74.6% [66.9-82.2] | 91.5% [86.4-95.8] | 0.823 [0.766-0.878] | 0.614 [0.542-0.685] | under 0.1 s | 12 ms |
| mg-hybrid-bge-m3 | 72.9% [65.3-81.4] | 95.8% [91.5-99.2] | 0.833 [0.781-0.887] | 0.713 [0.642-0.782] | 9.7 s | 50 ms |
| basic-memory-text | 40.7% [32.2-50.0] | 58.5% [50.0-67.8] | 0.489 [0.410-0.577] | 0.345 [0.272-0.420] | 252 s | 13 ms |
| basic-memory-hybrid | 44.9% [36.4-54.2] | 88.1% [82.2-93.2] | 0.626 [0.564-0.692] | 0.465 [0.401-0.534] | 278 s | 48 ms |
| basic-memory-semantic | 72.0% [63.6-80.5] | 96.6% [93.2-99.2] | 0.828 [0.772-0.881] | 0.662 [0.587-0.734] | 296 s | 49 ms |
| mcp-reference-memory | 0.0% | 0.0% | 0.000 | 0.000 | 0.1 s | 7 ms |

Six of the seven systems return something for 92% to 100% of the 72 questions with no answer; the reference server returns nothing for almost every question, answerable or not.
`tools/list` is 29,550 characters for MemoryGrid (37 tools), 32,332 for Basic Memory (16), 4,098 for the reference server (9), counted as compact JSON.

Which differences are real (paired bootstrap of the MRR difference over the same questions):

| A minus B | as written | reworded |
|---|---|---|
| mg-hybrid minus basic-memory-semantic | +0.005 [-0.054, 0.064] not distinguishable | +0.051 [-0.027, 0.136] not distinguishable |
| mg-hybrid minus mg-keyword | +0.010 [-0.037, 0.063] not distinguishable | +0.099 [0.043, 0.160] mg-hybrid better |
| mg-keyword minus bm25-baseline | 0.000 identical | +0.003 [-0.006, 0.014] not distinguishable |
| mg-hybrid minus bm25-baseline | +0.010 [-0.037, 0.063] not distinguishable | +0.101 [0.047, 0.162] mg-hybrid better |
| mg-hybrid minus basic-memory-hybrid | +0.208 [0.139, 0.277] mg better | +0.248 [0.157, 0.337] mg better |

## Results: 275 invented notes, English and Vietnamese (40 questions each, MRR with 95% intervals)

| System | English as written | English reworded | Vietnamese as written | Vietnamese reworded |
|---|---|---|---|---|
| bm25-baseline | 0.951 [0.889-1.000] | 0.940 [0.874-0.988] | 0.884 [0.794-0.963] | 0.855 [0.763-0.938] |
| mg-keyword | 0.958 [0.908-1.000] | 0.927 [0.858-0.981] | 0.905 [0.823-0.975] | 0.858 [0.770-0.938] |
| mg-hybrid-bge-m3 | 1.000 | 0.969 [0.919-1.000] | 0.975 [0.938-1.000] | 0.956 [0.900-1.000] |
| basic-memory-text | 0.618 [0.486-0.749] | 0.603 [0.473-0.726] | 0.282 [0.194-0.378] | 0.346 [0.220-0.479] |
| basic-memory-hybrid | 0.717 [0.606-0.825] | 0.719 [0.610-0.822] | 0.403 [0.315-0.503] | 0.447 [0.335-0.566] |
| basic-memory-semantic | 1.000 | 0.988 [0.963-1.000] | 0.847 [0.749-0.931] | 0.784 [0.679-0.880] |

mg-hybrid minus basic-memory-semantic: English 0.000 and -0.019 [-0.075, 0.025], not distinguishable; **Vietnamese +0.128 [0.040, 0.224] and +0.172 [0.068, 0.285]**, mg-hybrid higher.
The notes are short, tidy and invented, the two systems use different embedding models on different hardware, and there are 40 questions per language: treat the Vietnamese result as a hint.

`care-test.mjs` plants defects in the same notes (20 duplicate pairs, 10 contradictions, 15 replaced notes, 15 old notes that are still true) and asks 10 "what was true on this day" scenarios.
Dated facts: all 10 scenarios answered right. The vault-care checks (`mg memory consolidate`, `conflicts`, `review`) did **not** reach the bar written before the run (find at least 70% of what is planted, at most 20% false alarms): `conflicts` found none of the 10 contradictions (it only compares numbers in near-copies of a note), `consolidate` found 18 of 20 duplicate pairs with 40% of its groups holding no planted pair, `review` lists old notes and cannot tell old from wrong. They stay an advanced feature.

## How the questions were checked

| Step | Result |
|---|---|
| The evidence quote is verbatim in the page; the reworded question shares at most 34% of the words | 190 of 190 rows pass `check-questions.mjs` |
| Two models read the whole page and must both say it answers both wordings | 119 of 120 accepted by both; **the same questions against a wrong page: 0 of 40 accepted by each model** |
| One model answers both wordings from the page alone, the other checks the two answers are the same fact and the quote supports it | 101 of 119 fully pass; 17 give the same fact with a fragment as the quote; 1 differs (removed) |
| Unanswerable (72): both models read whole pages and passages found by BM25 | 0 of 72 had an answer; **the same method found the answer for 40 of 40 answerable questions** |

The judges are the models of the tool that ran this, not named humans, and a question that every judge and every system misses together would pass.

## What was not given a fair try, or differs between systems

- **Hardware and models.** MemoryGrid's vectors come from `bge-m3` (1024 dimensions, multilingual) through a local Ollama on an Apple-silicon Mac. Basic Memory ran on CPU inside a container with its own built-in model, which was not identified. A bigger or smaller model on either side could change the order of the two.
- **Basic Memory** ran with its default settings, one project holding the copied pages, no cloud mode, no tuning. Its `text` and `hybrid` modes may suit other kinds of queries. Asking with the content words only did not rescue `text` (hit@5 61.9%).
- **The reference server** is a knowledge graph an agent fills; it matches the whole question as a substring. Each page became one entity with its paragraphs as observations, which is not its intended use. Its 0% says it cannot do this job as configured here.
- **Index time** is what each tool reports as done: Basic Memory from `bm_project_create` returning (container start excluded; its first start took 7.1 s); MemoryGrid until `memory_capabilities` shows no pending files or vectors. Index times differed by 5% to 35% between runs; the hit and MRR numbers of Basic Memory were identical in every complete run.
- It is one corpus of English documentation, one machine; Windows and Linux were not tried. The questions were written by the maker of one of the systems; the reworded set shows how much a system leans on the page's own words.
- Returning the closest notes for a question with no answer is how keyword and vector search behave unless they cut off. MemoryGrid marks each result with how many query words it found (`coverage`); cutting results by that number lost more correct answers than it removed wrong ones.

## Run it

Needs Node 22+, Docker, and (for the hybrid MemoryGrid row) Ollama with `bge-m3` pulled.

```bash
docker build -f docker/basic-memory.Dockerfile  -t mg-bench-basic-memory:1.1.0 docker
docker build -f docker/reference-memory.Dockerfile -t mg-bench-reference-memory:pinned docker
node prepare-corpus.mjs --out /tmp/k8s-corpus
node run-benchmark.mjs --corpus /tmp/k8s-corpus/corpus --questions data/questions.jsonl \
  --out results.json --md table.md          # all systems; --systems a,b to pick some
node coverage-cut.mjs results.json data/questions.jsonl mg-keyword

node care-test.mjs --out care.json          # vault care against the planted defects, and 10 dated-fact scenarios over MCP
node run-benchmark.mjs --corpus data/synthetic-notes --questions data/synthetic-questions.jsonl --out synth.json
node by-language.mjs synth.json data/synthetic-questions.jsonl     # one table per language
```

A full run takes about 15 minutes, most of it Basic Memory building its index (3 to 5 minutes per mode, on CPU, in a container).
`data/synthetic-notes/` holds 275 invented notes (77 in Vietnamese) written by a language model from a table of invented facts; the planted defects are in `data/synthetic-planted.json`. Ten attributes repeat over 90 services, so look-alike notes are more common than in most vaults.

## Licences

- The code and the synthetic notes are MIT, like the rest of this repository.
- The Kubernetes pages are not stored here. `prepare-corpus.mjs` fetches them from `kubernetes/website` at the pinned commit; their text is © The Kubernetes Authors, CC BY 4.0. `data/questions.jsonl` quotes short passages of those pages as evidence for each question, under the same licence, with the page path beside each quote.
