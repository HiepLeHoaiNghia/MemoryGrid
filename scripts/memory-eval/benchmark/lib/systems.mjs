// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — benchmark tooling.
// One adapter per system under test. Each talks MCP over stdio, the way an agent host does, and answers `search(question)` with note paths, best first.
// An adapter gets the system a fair try that its own documentation describes: index the folder of notes, then ask the question as a person would.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpStdio } from './mcp-stdio.mjs';
import { Bm25Index } from '../../lib/bm25.mjs';
import { loadCorpus } from '../../lib/corpus.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
export const LIMIT = 10;
const now = () => performance.now() / 1000;

/** Basic Memory (PyPI package version pinned in docker/basic-memory.Dockerfile) in a container; the notes are copied so nothing writes into the corpus. */
function basicMemory(mode) {
  return {
    name: `basic-memory-${mode}`,
    kind: 'mcp',
    async start({ corpus, log }) {
      const data = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-data-'));
      fs.cpSync(corpus, data, { recursive: true });
      const cache = path.join(os.tmpdir(), 'mg-bench-bm-cache'); // the embedding model is downloaded once and kept
      fs.mkdirSync(cache, { recursive: true });
      const c = new McpStdio('docker', ['run', '--rm', '-i', '-v', `${data}:/data`, '-v', `${cache}:/home/bench/.cache`, 'mg-bench-basic-memory:1.1.0', 'basic-memory', 'mcp']);
      const init = await c.initialize();
      const tools = await c.listTools();
      const t0 = now();
      const made = await c.call('bm_project_create', { name: 'bench', path: '/data', set_default: true, output_format: 'json' }, 1_800_000);
      if (made.isError) throw new Error(`basic memory could not index the notes: ${made.text.slice(0, 300)}`);
      const indexSeconds = now() - t0;
      log(`  basic-memory index: ${indexSeconds.toFixed(1)} s (${made.text.match(/"total_files":\s*(\d+)/)?.[1]} files)`);
      return {
        init, tools, indexSeconds,
        async search(q) {
          const r = await c.call('bm_search', { query: q, mode, project: 'bench', page_size: LIMIT, output_format: 'json' }, 300_000);
          if (r.isError) throw new Error(`bm_search failed: ${r.text.slice(0, 200)}`);
          let j;
          try { j = JSON.parse(r.text); } catch { throw new Error(`bm_search answered something that is not JSON: ${r.text.slice(0, 120)}`); }
          if (j.error) throw new Error(`bm_search: ${j.error} ${j.message ?? ''}`);
          return (j.results ?? []).map((x) => x.file_path).filter(Boolean);
        },
        close: async () => { await c.close(); fs.rmSync(data, { recursive: true, force: true }); },
      };
    },
  };
}

/** The MemoryGrid memory server of this checkout, `memory_search`. With `embed` set it blends keyword and vector results (Ollama on this machine). */
function memoryGrid(name, embed) {
  return {
    name,
    kind: 'mcp',
    async start({ corpus, log }) {
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mg-bench-home-'));
      const env = { PATH: process.env.PATH, HOME: home, MG_MEMORY_VAULT: corpus, MG_MEMORY_EMBED_MODEL: embed };
      const c = new McpStdio('node', ['--no-warnings', path.join(REPO, 'scripts/memory-core/serve.mjs')], { env });
      const init = await c.initialize();
      const tools = await c.listTools();
      const t0 = now();
      // The vectors are built in the background, a batch per search call (measured: 189 pages in about 10 s with bge-m3). A first run asked its questions while they were still pending, which mixed keyword-only and blended answers; so the index counts as built only when `memory_capabilities` says nothing is pending.
      for (;;) {
        await c.call('memory_search', { query: 'warm up the index', limit: 1 }, 1_800_000);
        const cap = JSON.parse((await c.call('memory_capabilities', {})).text);
        if (cap.index_staleness.pending_files === 0 && (cap.index_staleness.pending_vectors ?? 0) === 0) break; // a keyword-only server has no vectors to wait for
        if (now() - t0 > 1800) throw new Error('the index was not complete after 30 minutes');
        await new Promise((r) => setTimeout(r, 500));
      }
      const indexSeconds = now() - t0;
      log(`  ${name} index complete (files and vectors): ${indexSeconds.toFixed(1)} s`);
      return {
        init, tools, indexSeconds,
        async search(q) {
          const r = await c.call('memory_search', { query: q, limit: LIMIT }, 300_000);
          if (r.isError) throw new Error(`memory_search failed: ${r.text.slice(0, 200)}`);
          const start = r.text.indexOf('[');
          const end = r.text.lastIndexOf(']');
          const rows = JSON.parse(r.text.slice(start, end + 1));
          const paths = rows.map((x) => x.path);
          paths.coverage = rows.map((x) => (typeof x.coverage === 'number' ? x.coverage : null)); // the share of the query words found, which MG reports and the others do not
          return paths;
        },
        close: async () => { await c.close(); fs.rmSync(home, { recursive: true, force: true }); },
      };
    },
  };
}

/** The MCP reference memory server (a knowledge graph the agent fills). It has no files: each page becomes one entity whose observations are the paragraphs, then `search_nodes` is asked the question. */
function referenceMemory() {
  return {
    name: 'mcp-reference-memory',
    kind: 'mcp',
    async start({ corpus, log }) {
      const c = new McpStdio('docker', ['run', '--rm', '-i', 'mg-bench-reference-memory:pinned', 'mcp-server-memory']);
      const init = await c.initialize();
      const tools = await c.listTools();
      const t0 = now();
      const entities = loadCorpus(corpus, { extensions: new Set(['.md']), maxBytes: 2_000_000 }).map((d) => ({
        name: d.path,
        entityType: 'note',
        observations: d.text.replace(/^---[\s\S]*?---/, '').split(/\n\s*\n/).map((s) => s.trim()).filter((s) => s.length > 0),
      }));
      const made = await c.call('create_entities', { entities }, 600_000);
      if (made.isError) throw new Error(`reference memory could not take the notes: ${made.text.slice(0, 300)}`);
      const indexSeconds = now() - t0;
      log(`  reference memory ingest: ${indexSeconds.toFixed(1)} s (${entities.length} entities)`);
      return {
        init, tools, indexSeconds,
        async search(q) {
          const r = await c.call('search_nodes', { query: q }, 120_000);
          if (r.isError) throw new Error(`search_nodes failed: ${r.text.slice(0, 200)}`);
          return (JSON.parse(r.text).entities ?? []).map((e) => e.name).slice(0, LIMIT);
        },
        close: () => c.close(),
      };
    },
  };
}

/** The plain keyword baseline: BM25 over the same files, in this process (not MCP). */
function bm25Baseline() {
  return {
    name: 'bm25-baseline',
    kind: 'in-process',
    async start({ corpus, log }) {
      const t0 = now();
      const index = new Bm25Index(loadCorpus(corpus, { extensions: new Set(['.md']), maxBytes: 2_000_000 }).map((d) => [d.path, d.text]));
      const indexSeconds = now() - t0;
      log(`  bm25 baseline index: ${indexSeconds.toFixed(2)} s`);
      return { init: null, tools: null, indexSeconds, search: async (q) => index.search(q, LIMIT).map((r) => r.path), close: async () => {} };
    },
  };
}

export const SYSTEMS = {
  'bm25-baseline': bm25Baseline(),
  'mg-keyword': memoryGrid('mg-keyword', ''),
  'mg-hybrid-bge-m3': memoryGrid('mg-hybrid-bge-m3', 'bge-m3'),
  'basic-memory-text': basicMemory('text'),
  'basic-memory-hybrid': basicMemory('hybrid'),
  'basic-memory-semantic': basicMemory('semantic'),
  'mcp-reference-memory': referenceMemory(),
};
