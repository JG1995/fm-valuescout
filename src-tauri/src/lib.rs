mod blocking;
mod db;
mod features;
#[cfg(test)]
mod perf_benchmark;

use tauri::Manager;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

const RELEASE_LOG_MAX_FILE_SIZE_BYTES: u128 = 1_000_000;
const RELEASE_LOG_RETAINED_FILE_COUNT: usize = 3;
const RELEASE_LOG_FILE_NAME: &str = "fm-valuescout";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("graphics", |_ctx, request, responder| {
            let app_handle = _ctx.app_handle().clone();
            // On the blocking pool, whose threads outlive a request: a scrolling table asks
            // for dozens of images a second, and a thread started for each one costs more
            // than reading the image.
            tauri::async_runtime::spawn_blocking(move || {
                let response = features::graphics::commands::respond(
                    request,
                    &app_handle.state::<features::graphics::runtime::GraphicsRuntime>(),
                    &app_handle.state::<features::graphics::faces::GameFaces>(),
                    &app_handle.state::<db::Db>(),
                );
                responder.respond(response);
            });
        })
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.handle().plugin(
                tauri_plugin_log::Builder::default()
                    .level(log::LevelFilter::Info)
                    .max_file_size(RELEASE_LOG_MAX_FILE_SIZE_BYTES)
                    .rotation_strategy(RotationStrategy::KeepSome(RELEASE_LOG_RETAINED_FILE_COUNT))
                    .targets([
                        Target::new(TargetKind::Stdout),
                        Target::new(TargetKind::LogDir {
                            file_name: Some(RELEASE_LOG_FILE_NAME.into()),
                        }),
                    ])
                    .build(),
            )?;

            log::info!(
                "FM ValueScout {} starting; database schema target={}",
                env!("CARGO_PKG_VERSION"),
                db::migrations::latest_version()
            );

            let db_path = db::resolve_db_path(app.handle()).inspect_err(|_error| {
                log::error!("database path resolution failed during startup");
            })?;
            let db = db::open(&db_path).inspect_err(|_error| {
                log::error!("database initialization failed during startup");
            })?;
            let graphics_runtime = {
                let conn = db.0.lock().map_err(|_| "database lock poisoned")?;
                // Read connections cannot create the default save, so it exists before any read.
                features::snapshot::service::ensure_default_save(&conn).inspect_err(|_error| {
                    log::error!("default save initialization failed during startup");
                })?;
                features::graphics::runtime::GraphicsRuntime::new(&conn, app.handle())
                    .map_err(|error| format!("graphics runtime initialization failed: {error}"))?
            };
            app.manage(db);
            app.manage(features::search::commands::SearchCaches::default());
            app.manage(features::moneyball::comparison::ComparisonGroupsCache::default());
            app.manage(features::dashboard::commands::SigningsCache::default());
            app.manage(features::staff::commands::StaffCaches::default());
            app.manage(db::result_cache::TableRegistry::default());
            app.manage(graphics_runtime);
            app.manage(features::graphics::faces::GameFaces::for_fm_install());
            app.state::<features::graphics::runtime::GraphicsRuntime>()
                .start_worker();
            start_idle_release(app.handle());

            log::info!("FM ValueScout startup complete");

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            features::memory_read::commands::get_bridge_status,
            features::memory_read::commands::request_player_dump,
            features::memory_read::commands::get_bridge_install_status,
            features::memory_read::commands::install_bridge_plugin,
            features::memory_read::commands::remove_bridge_plugin,
            features::snapshot::commands::list_saves,
            features::snapshot::commands::create_save,
            features::snapshot::commands::set_save_file_link,
            features::snapshot::commands::rename_save,
            features::snapshot::commands::set_active_save,
            features::snapshot::commands::list_snapshots,
            features::snapshot::commands::rename_snapshot,
            features::snapshot::commands::set_snapshot_kept,
            features::snapshot::commands::delete_snapshot,
            features::snapshot::commands::update_snapshot_game_date,
            features::snapshot::commands::delete_save,
            features::snapshot::commands::get_current_snapshot,
            features::snapshot::commands::load_data,
            features::club_dna::commands::get_club_dna,
            features::club_dna::commands::set_club_dna,
            features::club_dna::commands::remove_club_dna,
            features::dashboard::commands::get_dashboard_signings,
            features::dashboard::commands::send_dashboard_signings_to_fm,
            features::dashboard::commands::get_dashboard_expiring_contracts,
            features::dashboard::commands::get_dashboard_prospects,
            features::managed_club::commands::get_managed_club,
            features::managed_club::commands::list_managed_club_options,
            features::managed_club::commands::set_managed_club,
            features::managed_club_boost::commands::boost_managed_club,
            features::search::commands::search_players,
            features::search::commands::suggest_players,
            features::staff::commands::search_staff,
            features::staff::commands::list_my_staff,
            features::staff::commands::get_staff_assignment_targets,
            features::staff::commands::save_staff_assignment_targets,
            features::staff::commands::optimize_staff_assignments,
            features::staff::commands::set_staff_assignment_skip,
            features::staff::commands::get_staff,
            features::staff::commands::boost_staff_current_ability,
            features::staff::commands::boost_my_staff_current_ability,
            features::player::commands::get_player,
            features::moneyball::commands::get_player_moneyball,
            features::moneyball::commands::get_moneyball_league_adjustment,
            features::moneyball::commands::set_moneyball_league_adjustment,
            features::moneyball::commands::refresh_season_stats,
            features::player::commands::set_hidden_information_revealed,
            features::player::commands::boost_current_ability,
            features::player::commands::boost_wonderkid_mentality,
            features::player::commands::boost_squad_current_ability,
            features::player::commands::boost_squad_wonderkid_mentality,
            features::academy::commands::list_academy_classes,
            features::academy::commands::get_academy_class,
            features::academy::commands::create_academy_class,
            features::academy::commands::delete_academy_class,
            features::academy::commands::list_academy_candidates,
            features::academy::commands::assign_academy_member,
            features::academy::commands::remove_academy_member,
            features::academy::commands::set_academy_member_outcome,
            features::planner::commands::list_squad_players,
            features::planner::commands::get_planner_tactic,
            features::planner::commands::get_planner_role_reference,
            features::planner::commands::get_planner_tactic_options,
            features::planner::commands::save_planner_tactic,
            features::planner::commands::get_planner_depth,
            features::planner::commands::get_planner_team_removal_impacts,
            features::planner::commands::save_planner_teams,
            features::planner::commands::optimize_planner_depth,
            features::planner::commands::get_planner_slot_candidates,
            features::planner::commands::clear_planner_depth,
            features::planner::commands::clear_planner_assignment,
            features::planner::commands::set_planner_assignment_pinned,
            features::planner::commands::get_planner_unassigned_players,
            features::planner::commands::get_planner_loan_candidates,
            features::planner::commands::get_planner_fm_moves,
            features::planner::commands::apply_planner_fm_moves,
            features::planner::commands::get_squad_fm_training,
            features::planner::commands::apply_squad_fm_training,
            features::planner::commands::set_training_basis,
            features::planner::commands::set_development_max_age,
            features::planner::commands::get_recruitment_scope,
            features::planner::commands::save_recruitment_scope,
            features::planner::commands::set_development_position_familiarity,
            features::planner::commands::set_development_slot,
            features::planner::commands::set_planner_optimize_for,
            features::planner::commands::get_planner_development,
            features::staff::commands::get_staff_fm_changes,
            features::staff::commands::apply_staff_fm_changes,
            features::planner::commands::assign_planner_player,
            features::planner::commands::move_planner_player,
            features::graphics::commands::get_graphics_status,
            features::graphics::commands::choose_graphics_root,
            features::graphics::commands::clear_graphics_root,
            features::graphics::commands::rescan_graphics,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                checkpoint_database_at_exit(&app.state::<db::Db>());
            }
        });
}

/// How long the app must have run no read request before it gives back what only a busy app
/// needs, and how often it looks.
const IDLE_RELEASE_AFTER: std::time::Duration = std::time::Duration::from_secs(30);
const IDLE_RELEASE_CHECK_INTERVAL: std::time::Duration = std::time::Duration::from_secs(10);

/// Starts the thread that, once the app has been idle for a while, closes the idle database
/// readers, which unmaps the database file from them, and drops the image bytes kept for
/// repeated requests. The next requests open, map, and read again.
fn start_idle_release(app: &tauri::AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(IDLE_RELEASE_CHECK_INTERVAL);
        app.state::<db::Db>().close_idle_readers(IDLE_RELEASE_AFTER);
        app.state::<features::graphics::runtime::GraphicsRuntime>()
            .release_idle_images(IDLE_RELEASE_AFTER);
        app.state::<features::graphics::faces::GameFaces>()
            .release_idle(IDLE_RELEASE_AFTER);
    });
}

/// How long the exit waits for read requests that are still running.
const EXIT_CHECKPOINT_READER_WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// Folds the WAL into the database file. A writer still busy at exit, such as Load Data,
/// keeps its WAL, which the next start folds in.
fn checkpoint_database_at_exit(db: &db::Db) {
    let Ok(conn) = db.0.try_lock() else {
        log::info!("database checkpoint skipped at exit: the writer is busy");
        return;
    };
    if let Err(error) = db.checkpoint(&conn, EXIT_CHECKPOINT_READER_WAIT) {
        log::warn!("database checkpoint failed at exit: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_logs_have_bounded_local_retention() {
        assert_eq!(RELEASE_LOG_MAX_FILE_SIZE_BYTES, 1_000_000);
        assert_eq!(RELEASE_LOG_RETAINED_FILE_COUNT, 3);
        assert_eq!(RELEASE_LOG_FILE_NAME, "fm-valuescout");
    }
}
