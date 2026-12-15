mod capture;
mod db;
mod llm_env;
mod main_window;
mod notifications;
mod settings;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(notifications::Scheduler::default())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(db::DB_URL, db::migrations())
                .build(),
        )
        .setup(|app| {
            #[cfg(desktop)]
            {
                register_capture_shortcut(app.handle())?;
                main_window::setup_tray(app.handle())?;
            }
            Ok(())
        })
        .on_window_event(main_window::on_window_event)
        .invoke_handler(tauri::generate_handler![
            capture::hide_capture,
            llm_env::llm_env,
            settings::create_settings,
            notifications::set_notification_schedule
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            // Clicking the dock icon reopens the main window after it was closed.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event
                && let Err(err) = main_window::show(_app)
            {
                eprintln!("flow: failed to show main window: {err}");
            }
        });
}

#[cfg(desktop)]
fn register_capture_shortcut(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

    app.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler(|app, _shortcut, event| {
                if event.state() == ShortcutState::Pressed
                    && let Err(err) = capture::toggle(app)
                {
                    eprintln!("flow: failed to toggle capture window: {err}");
                }
            })
            .build(),
    )?;

    // Another app may already own the shortcut. Keep running so notes already
    // in the database stay reachable; M6 lets the user pick a different one.
    if let Err(err) = app.global_shortcut().register(capture::DEFAULT_SHORTCUT) {
        eprintln!(
            "flow: could not register {}: {err}",
            capture::DEFAULT_SHORTCUT
        );
    }
    Ok(())
}
