// plan: plans/261124-source-adapters/plan.md (Phase 3b, approved: APPROVE: build 261124-source-adapters)
// living-docs-exempt — mg-cli host lib (reads Backlog through the shared MCP server; writes nothing), not a docs/features doc.
//
// The `backlog` source: the check of a connection. The history reader (`mg timeline sync`) and the live reader (`mg trace`, `mg timeline show`) still sit in
// timeline.mjs and trace.mjs; this module holds only what a connection needs to be switched on.
import { createMcpClient, DEFAULT_MCP_URL, syncTimeline } from './timeline.mjs';
import { call, attempt, issueView, scanDocuments, flattenTree } from './trace.mjs'; // plan-exempt — plans/261124-source-adapters/plan.md: the reading helpers stay in trace.mjs

const message = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').slice(0, 200);

/** Named steps: the Backlog MCP server answers, it lists projects. `ctx.client` is a test seam. */
export async function check(conn, ctx = {}) {
  const url = conn.settings?.mcp_url || process.env.MG_BACKLOG_MCP_URL || DEFAULT_MCP_URL;
  let client = ctx.client;
  if (!client) {
    try {
      client = await createMcpClient(url);
    } catch (err) {
      return [{ step: `the Backlog MCP server answers at ${url}`, ok: false, fix: `${message(err)}. Start the server, or set mcp_url in the settings of this connection` }];
    }
  }
  const steps = [{ step: `the Backlog MCP server answers at ${url}`, ok: true }];
  try {
    const list = await client.callTool('get_project_list', {});
    const keys = (Array.isArray(list) ? list : []).filter((p) => !p.archived).map((p) => p.projectKey);
    steps.push({ step: `it lists projects (${keys.length})`, ok: keys.length > 0, fix: keys.length ? undefined : 'the account sees no Backlog project: check the key the server was started with' });
  } catch (err) {
    steps.push({ step: 'it lists projects', ok: false, fix: message(err) });
  }
  return steps;
}

// plan-exempt — plans/261124-source-adapters/plan.md: layered review (ADR sections 1 and 2). The role functions of the `backlog` row. `mg trace` and `mg timeline` reach them through
// `callRole` (lib/sources.mjs); the reading helpers they use stay in trace.mjs and timeline.mjs.

/** Role `tracker`: the live state of one ticket. Throws when Backlog does not answer (the caller reports it as unavailable). */
export async function readOne(ctx, key) {
  return { data: issueView(await call(ctx.client, 'get_issue', { issueKey: key }, ctx.o)) };
}

/**
 * Role `docs`: the wiki pages and documents of the ticket's project that name the key. Answers `{ wiki, documents }`, each already `{ ok, ... }`, so a failure of one does not hide the other.
 * In `brief` mode (the session-start hook) neither is read: both are slow (the document tree of the biggest project is about 170 KB).
 */
export async function findDocs(ctx, key) {
  const { client, project, projects, re, o } = ctx;
  if (ctx.brief) return { wiki: { ok: true, pages: [], skipped: true }, documents: { ok: true, total: 0, byTitle: [], byBody: null, unreadable: [], skipped: true } };
  const wiki = await attempt(async () => {
    const pages = await call(client, 'get_wiki_pages', { projectKey: project, keyword: key }, o);
    return { pages: (Array.isArray(pages) ? pages : []).map((w) => ({ id: String(w.id), name: String(w.name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) })) };
  });
  const documents = await attempt(async () => {
    if (ctx.deep) {
      const scanned = await scanDocuments({ client, project, projects, cacheDir: ctx.cacheDir, now: ctx.now, ttlHours: ctx.ttlHours, o });
      const all = scanned.docs;
      return { total: all.length, byTitle: all.filter((d) => re.test(d.title)), byBody: all.filter((d) => d.keys.includes(key)), unreadable: scanned.unreadable };
    }
    const all = flattenTree(await call(client, 'get_document_tree', { projectIdOrKey: project }, o));
    return { total: all.length, byTitle: all.filter((d) => re.test(d.title)), byBody: null, unreadable: [] };
  });
  return { wiki, documents };
}

/** Role `comments`: copies the activity feed of Backlog into derived/backlog/. `ctx` is what `syncTimeline` takes (root, projectKeys, sinceDays, dryRun, log). */
export async function sync(ctx) {
  return syncTimeline(ctx);
}
