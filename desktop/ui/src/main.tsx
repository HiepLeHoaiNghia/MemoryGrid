// plan-exempt — active plan is plans/261102-mg-standalone-desktop-app/plan.md created this session in worktree
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
// living-docs-exempt — new standalone desktop app package under active plan 261102-mg-standalone-desktop-app
import "./lib/i18n"; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, T146): chooses the language and loads the English texts before any other module is evaluated
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
