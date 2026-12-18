// plan-exempt — active plan is plans/261102-mg-standalone-desktop-app/plan.md created this session in worktree
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
// living-docs-exempt — new standalone desktop app package under active plan 261102-mg-standalone-desktop-app

pub mod runtime;
pub mod signals;
// plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C2)
pub mod usage;
// plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C3b)
pub mod brain;
// plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — desktop route, see docs/decisions/2026-11-24-source-adapters.md section 10
pub mod connections;
// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
pub mod tools;
// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 5, approved: APPROVE: build ms-261203-brain-presets)
pub mod features;
// plan-exempt — plans/261210-progress-screen/plan.md (Phase 1, T300): the routes of the progress screen
pub mod progress;
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 32, threshold T94)
pub mod assistants;
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
pub mod mcp_bridge;
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 3)
pub mod engine_edition;
// plan-exempt — plans/261217-one-search/plan.md (Phase 1): one search for both apps
pub mod search_core;
pub mod update_check;
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 5)
pub mod engine_app;
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18)
pub mod engine_care;
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T67)
pub mod private_vaults;

// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Manager,
};
use tokio::sync::broadcast;

// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
pub fn show_and_focus(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn toggle_spotlight(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(visible) = window.is_visible() {
            if visible {
                let _ = window.hide();
            } else {
                show_and_focus(app);
            }
        }
    }
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52d): the first language the system lists (`defaults read -g AppleLanguages`) is Vietnamese. Any failure to ask means English.
fn first_language_is_vietnamese(listing: &str) -> bool {
    listing.lines().map(|l| l.trim().trim_matches(|c| c == '"' || c == ',' || c == '(' || c == ')').trim()).find(|l| !l.is_empty()).is_some_and(|l| l == "vi" || l.starts_with("vi-"))
}

fn system_speaks_vietnamese() -> bool {
    std::process::Command::new("defaults").args(["read", "-g", "AppleLanguages"]).output().ok().filter(|o| o.status.success()).is_some_and(|o| first_language_is_vietnamese(&String::from_utf8_lossy(&o.stdout)))
}

#[cfg(test)]
mod language_tests {
    use super::first_language_is_vietnamese;

    #[test]
    fn only_a_first_language_of_vi_counts() {
        assert!(first_language_is_vietnamese("(\n    \"vi-VN\",\n    \"en-US\"\n)"));
        assert!(first_language_is_vietnamese("(\n    vi,\n    en\n)"));
        assert!(!first_language_is_vietnamese("(\n    \"en-US\",\n    \"vi-VN\"\n)"), "Vietnamese second is not first");
        assert!(!first_language_is_vietnamese("(\n    \"vietnamese-ish\"\n)"));
        assert!(!first_language_is_vietnamese(""));
    }
}

pub fn run() {
    let (shutdown_tx, shutdown_rx) = broadcast::channel(1);

    // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_and_focus(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(move |app| {
            // routing-override: skipped — user approved direct bugfix in current session
            // plan-exempt — plans/261109-fix-desktop-dreaming-worker-node-path: ensure runtime environment PATH has dev tools
            mcp_bridge::ensure_runtime_env();
            // Phase 26: the private app reads a vaults file of its own (the MemoryGrid folder), so its screens agree with its map; the engine app keeps the default file.
            if !mcp_bridge::ENGINE_EDITION {
                let root = mcp_bridge::resolve_mg_repo_root();
                if private_vaults::apply_env(&root) {
                    private_vaults::prewarm(&root);
                }
            }
            // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
            // Setup OS signal listeners inside active async runtime
            signals::setup_signal_handler(app.handle().clone(), shutdown_tx.clone());
            // Spawn axum HTTP health probe server on runtime::PORT (4050, or the port the build names)
            let rx = shutdown_rx;
            tauri::async_runtime::spawn(async move {
                eprintln!("[health_server] Starting on http://127.0.0.1:{}/api/health", runtime::PORT);
                if let Err(e) = runtime::start_health_server(runtime::PORT, rx).await {
                    eprintln!("[health_server] Server error or stopped: {e}");
                }
            });

            // Build Tray Menu
            // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52d): the menu of the tray speaks the language of the system (Vietnamese, else English); the page has its own switch.
            let vi = system_speaks_vietnamese();
            let toggle_item = MenuItem::with_id(app, "toggle", if vi { "Mở Spotlight (Cmd+Shift+M)" } else { "Open Spotlight (Cmd+Shift+M)" }, true, None::<&str>)?;
            let status_item = MenuItem::with_id(app, "status", if vi { format!("Trạng thái: Port {} (Ready)", runtime::PORT) } else { format!("Status: port {} (ready)", runtime::PORT) }, false, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", if vi { "Thoát MemoryGrid" } else { "Quit MemoryGrid" }, true, None::<&str>)?;

            let menu = Menu::with_items(app, &[&toggle_item, &status_item, &quit_item])?;

            // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
            let tray_icon = tauri::include_image!("icons/tray.png");
            let _tray = TrayIconBuilder::with_id("main_tray")
                .icon(tray_icon)
                .icon_as_template(true)
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| {
                    match event.id.as_ref() {
                        "quit" => {
                            app.exit(0);
                        }
                        "toggle" => {
                            show_and_focus(app);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(move |tray, _event| {
                    let app = tray.app_handle();
                    show_and_focus(app);
                })
                .build(app)?;
            // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
            // Register global shortcut Cmd+Shift+M
            {
                use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
                if let Ok(shortcut) = "CmdOrCtrl+Shift+M".parse::<Shortcut>() {
                    let app_h = app.handle().clone();
                    let _ = app.global_shortcut().on_shortcut(shortcut, move |_app, _shortcut, event| {
                        if event.state() == ShortcutState::Pressed {
                            toggle_spotlight(&app_h);
                        }
                    });
                }
            }

            // Bring window to front on launch so user sees it immediately
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
            // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261111-skill-health-leaderboard-panel/plan.md
            let app_h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(tokio::time::Duration::from_millis(400)).await;
                show_and_focus(&app_h);
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building MemoryGrid desktop application")
        // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
        .run(|app_handle, event| {
            if let tauri::RunEvent::Reopen { .. } = event {
                show_and_focus(app_handle);
            }
        });
}
