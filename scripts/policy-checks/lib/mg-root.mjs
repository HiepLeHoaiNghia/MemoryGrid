// mg-root.mjs — ESM face of the one MG-root resolver. Same reason artifact-paths.mjs exists: the
// resolver must be CJS because hooks require it by path, and every ESM caller would otherwise grow
// its own `createRequire` incantation.
//
// plan-exempt — plans/260916-0300-unify-scattered-config-and-hardcoded-constants Phase 2.
// living-docs-exempt — shared lib.
import { createRequire } from 'node:module';

const impl = createRequire(import.meta.url)(new URL('./mg-root.cjs', import.meta.url).pathname);

export const { ENV_KEYS, looksLikeMgCheckout, resolveMgRoot } = impl;
