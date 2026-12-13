// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 2): one place for the address of the app's own server instead of 4050 written in a dozen places
/**
 * The port of the app's own local server: 4050 (the private app), or the one the build names with VITE_MG_PORT (the engine app is built with 4060,
 * so both apps run side by side). The Rust side takes the same number from MEMORYGRID_APP_PORT; one build script sets both.
 */
export const PORT: string = import.meta.env.VITE_MG_PORT ?? '4050';

/** The server's address. VITE_MG_API overrides all of it: a build under test next to the installed app. */
export const API_BASE: string = import.meta.env.VITE_MG_API ?? `http://127.0.0.1:${PORT}`;
