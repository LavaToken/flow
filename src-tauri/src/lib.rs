mod apple_llm;
mod backup;
mod capture;
mod db;
#[cfg(desktop)]
mod hotkey;
mod keychain;
mod llm_env;
#[cfg(desktop)]
mod login;
mod main_window;
mod mini;
mod notifications;
mod settings;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(notifications::Scheduler::default())
        .manage(notifications::Inbox::default())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(db::DB_URL, db::migrations())
                .build(),
        );
    #[cfg(desktop)]
    let builder = builder
        .plugin(login::plugin())
        .plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .setup(|app| {
            #[cfg(desktop)]
            {
                #[cfg(target_os = "macos")]
                if let Err(err) = capture::round_corners(app.handle()) {
                    eprintln!("flow: failed to round the capture window: {err}");
                }
                #[cfg(target_os = "macos")]
                if let Err(err) = capture::round_window_corners(
                    app.handle(),
                    mini::WINDOW_LABEL,
                    mini::CORNER_RADIUS,
                ) {
                    eprintln!("flow: failed to round the crop-out window: {err}");
                }
                #[cfg(target_os = "macos")]
                if let Err(err) = mini::float_everywhere(app.handle()) {
                    eprintln!("flow: failed to float the crop-out window: {err}");
                }
                notifications::setup(app.handle());
                hotkey::setup(app.handle())?;
                main_window::setup_tray(app.handle())?;
                login::apply_default(app.handle());
                // Started at login: tray icon and hotkey only, no window, until
                // the user opens one from the tray or the Dock.
                if !login::started_at_login() {
                    main_window::show(app.handle())?;
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            main_window::on_window_event(window, event);
            capture::on_window_event(window, event);
            mini::on_window_event(window, event);
        })
        .invoke_handler(tauri::generate_handler![
            apple_llm::apple_llm_availability,
            apple_llm::apple_llm_respond,
            apple_llm::open_apple_intelligence_settings,
            capture::hide_capture,
            backup::write_backup,
            backup::backup_info,
            backup::save_export,
            backup::reveal_path,
            backup::open_backups,
            mini::crop_out_main,
            mini::expand_mini,
            llm_env::llm_env,
            settings::create_settings,
            settings::save_settings,
            keychain::set_api_key,
            keychain::delete_api_key,
            hotkey::capture_hotkey,
            hotkey::set_capture_hotkey,
            hotkey::suspend_capture_hotkey,
            login::launch_at_login,
            login::set_launch_at_login,
            notifications::set_notification_schedule,
            notifications::notifications_ready,
            notifications::notification_status,
            notifications::request_notifications,
            notifications::open_notification_settings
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
