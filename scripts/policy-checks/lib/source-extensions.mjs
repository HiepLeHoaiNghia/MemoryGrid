// ESM face of source-extensions.cjs.
// plan-exempt — plans/260916-0300-unify-scattered-config-and-hardcoded-constants Phase 4.
// living-docs-exempt — shared lib.
import { createRequire } from 'node:module';
const impl = createRequire(import.meta.url)(new URL('./source-extensions.cjs', import.meta.url).pathname);
export const {
  JVM, WEB, DYNAMIC, SYSTEMS, SHELL, DATA,
  ALL_SOURCE, CODEGRAPH_INDEXED, CODEGRAPH_INDEXED_RE, normalizeExt, isSourceExt,
} = impl;
