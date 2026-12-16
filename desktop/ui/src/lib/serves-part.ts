// plan-exempt — plans/261214-engine-app-small-fixes/plan.md (Phase 3, F8b); living-docs-exempt — see the plan
/**
 * Whether the server said it has `part` (`GET /api/capabilities`). `false` while the server has not answered, so a route that only one app serves is never asked in the
 * moment before the page knows which app it talks to. The page asks for parts and never for the name of the app.
 */
export function servesPart(caps: { parts: readonly string[] } | null, part: string): boolean {
  return caps !== null && caps.parts.includes(part);
}
