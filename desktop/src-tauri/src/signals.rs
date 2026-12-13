// plan-exempt — active plan is plans/261102-mg-standalone-desktop-app/plan.md created this session in worktree
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
// living-docs-exempt — new standalone desktop app package under active plan 261102-mg-standalone-desktop-app

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::AppHandle;
use tokio::sync::broadcast;

static SHUTDOWN_INITIATED: AtomicBool = AtomicBool::new(false);

pub fn setup_signal_handler(app_handle: AppHandle, shutdown_tx: broadcast::Sender<()>) {
    tauri::async_runtime::spawn(async move {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{signal, SignalKind};
            if let (Ok(mut sigint), Ok(mut sigterm)) = (
                signal(SignalKind::interrupt()),
                signal(SignalKind::terminate()),
            ) {
                tokio::select! {
                    _ = sigint.recv() => {
                        eprintln!("[signals] Received SIGINT, initiating clean shutdown...");
                    }
                    _ = sigterm.recv() => {
                        eprintln!("[signals] Received SIGTERM, initiating clean shutdown...");
                    }
                }
            }
        }
        #[cfg(not(unix))]
        {
            let _ = tokio::signal::ctrl_c().await;
            eprintln!("[signals] Received Ctrl+C, initiating clean shutdown...");
        }

        SHUTDOWN_INITIATED.store(true, Ordering::SeqCst);
        let _ = shutdown_tx.send(());

        // Exit Tauri main event loop gracefully
        app_handle.exit(0);
    });
}

pub fn is_shutting_down() -> bool {
    SHUTDOWN_INITIATED.load(Ordering::SeqCst)
}
