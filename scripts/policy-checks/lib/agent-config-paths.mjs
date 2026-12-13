// ESM face of agent-config-paths.cjs — same reason as mg-root.mjs / artifact-paths.mjs.
// plan-exempt — plans/260916-0300-unify-scattered-config-and-hardcoded-constants Phase 5.
// living-docs-exempt — shared lib.
import { createRequire } from 'node:module';
const impl = createRequire(import.meta.url)(new URL('./agent-config-paths.cjs', import.meta.url).pathname);
export const { DIR, LEGACY_NAMES, agentConfigFile } = impl;
