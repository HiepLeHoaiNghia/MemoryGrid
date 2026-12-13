// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261110-integrate-neural-brain-view
/// <reference types="vite/client" />

declare module '*.module.css' {
  const classes: { readonly [key: string]: string };
  export default classes;
}
