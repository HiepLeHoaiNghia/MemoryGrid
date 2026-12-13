// plan-exempt — active plan is plans/261102-mg-standalone-desktop-app/plan.md created this session in worktree
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
// living-docs-exempt — new standalone desktop app package under active plan 261102-mg-standalone-desktop-app

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    memorygrid_desktop_lib::run();
}
