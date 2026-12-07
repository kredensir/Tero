use crate::models::{
    DailyUsage, ModelUsage, ProjectUsage, SessionRow, TokenCounts, UsageSummary, UsageTotals,
};
use crate::store;
use chrono::{Duration as ChronoDuration, Local, NaiveDate, TimeZone};
use notify::{RecursiveMode, Watcher};
use rusqlite::{Connection, OpenFlags};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

fn open_db(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("No se pudo abrir la base de OpenCode: {e}"))?;
    let _ = conn.busy_timeout(Duration::from_millis(1500));
    let _ = conn.execute_batch("PRAGMA query_only = ON;");
    Ok(conn)
}

fn has_session_table(conn: &Connection) -> bool {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_v2' LIMIT 1",
        [],
        |_| Ok(()),
    )
    .is_ok()
}

fn local_date(timestamp_ms: i64) -> Option<NaiveDate> {
    Local
        .timestamp_millis_opt(timestamp_ms)
        .single()
        .map(|dt| dt.date_naive())
}

fn parse_model(raw: &str) -> (String, String) {
    if let Ok(value) = serde_json::from_str::<serde_json::Value>(raw) {
        let model = value
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("Desconocido")
            .to_string();
        let provider = value
            .get("providerID")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        return (model, provider);
    }
    (raw.to_string(), String::new())
}

fn project_label(name: &str, path: &str, directory: &str) -> String {
    if !name.trim().is_empty() {
        return name.trim().to_string();
    }
    let source = if !path.trim().is_empty() { path } else { directory };
    std::path::Path::new(source)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Sin proyecto".into())
}

pub fn sessions(search: Option<String>, limit: usize) -> Result<Vec<SessionRow>, String> {
    let Some(db_path) = store::opencode_db_path() else {
        return Ok(Vec::new());
    };
    let conn = open_db(&db_path)?;
    if !has_session_table(&conn) {
        return Ok(Vec::new());
    }

    let mut stmt = conn
        .prepare(
            "SELECT s.id, COALESCE(s.title, ''), s.project_id, s.directory,
                    COALESCE(s.model, ''), COALESCE(s.agent, ''), s.cost,
                    s.tokens_input, s.tokens_output, s.tokens_reasoning,
                    s.tokens_cache_read, s.tokens_cache_write,
                    s.time_created, s.time_updated,
                    COALESCE(p.name, ''), COALESCE(p.worktree, '')
             FROM session_v2 s
             LEFT JOIN project p ON p.id = s.project_id
             ORDER BY s.time_updated DESC
             LIMIT 500",
        )
        .map_err(|e| format!("No se pudo leer las sesiones: {e}"))?;

    let rows = stmt
        .query_map([], |row| {
            let model_raw: String = row.get(4)?;
            let (model, provider) = parse_model(&model_raw);
            let directory: String = row.get(3)?;
            let project_name_raw: String = row.get(14)?;
            let project_path: String = row.get(15)?;
            let project_name = project_label(&project_name_raw, &project_path, &directory);
            Ok(SessionRow {
                id: row.get(0)?,
                title: row.get(1)?,
                project_id: row.get(2)?,
                project_name,
                directory,
                model,
                provider,
                agent: row.get(5)?,
                cost: row.get(6)?,
                tokens: TokenCounts {
                    input: row.get::<_, i64>(7)?.max(0) as u64,
                    output: row.get::<_, i64>(8)?.max(0) as u64,
                    reasoning: row.get::<_, i64>(9)?.max(0) as u64,
                    cache_read: row.get::<_, i64>(10)?.max(0) as u64,
                    cache_write: row.get::<_, i64>(11)?.max(0) as u64,
                },
                created_at: row.get(12)?,
                updated_at: row.get(13)?,
            })
        })
        .map_err(|e| format!("No se pudo leer las sesiones: {e}"))?
        .filter_map(Result::ok)
        .collect::<Vec<_>>();

    let query = search.unwrap_or_default().trim().to_lowercase();
    let mut rows = if query.is_empty() {
        rows
    } else {
        rows.into_iter()
            .filter(|row| {
                row.title.to_lowercase().contains(&query)
                    || row.project_name.to_lowercase().contains(&query)
                    || row.directory.to_lowercase().contains(&query)
                    || row.model.to_lowercase().contains(&query)
            })
            .collect()
    };
    rows.truncate(limit.clamp(1, 500));
    Ok(rows)
}

struct UsageRow {
    project_id: String,
    model: String,
    provider: String,
    tokens: TokenCounts,
    cost: f64,
    updated_at: i64,
}

fn read_usage_rows(conn: &Connection) -> Result<Vec<UsageRow>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT project_id, COALESCE(model, ''), cost,
                    tokens_input, tokens_output, tokens_reasoning,
                    tokens_cache_read, tokens_cache_write, time_updated
             FROM session_v2",
        )
        .map_err(|e| format!("No se pudo leer el consumo: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            let model_raw: String = row.get(1)?;
            let (model, provider) = parse_model(&model_raw);
            Ok(UsageRow {
                project_id: row.get(0)?,
                model,
                provider,
                cost: row.get(2)?,
                tokens: TokenCounts {
                    input: row.get::<_, i64>(3)?.max(0) as u64,
                    output: row.get::<_, i64>(4)?.max(0) as u64,
                    reasoning: row.get::<_, i64>(5)?.max(0) as u64,
                    cache_read: row.get::<_, i64>(6)?.max(0) as u64,
                    cache_write: row.get::<_, i64>(7)?.max(0) as u64,
                },
                updated_at: row.get(8)?,
            })
        })
        .map_err(|e| format!("No se pudo leer el consumo: {e}"))?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

fn read_project_names(conn: &Connection) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(mut stmt) = conn.prepare("SELECT id, COALESCE(name, ''), worktree FROM project") else {
        return map;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    }) else {
        return map;
    };
    for (id, name, path) in rows.filter_map(Result::ok) {
        let label = project_label(&name, &path, &path);
        map.insert(id, label);
    }
    map
}

pub fn usage() -> UsageSummary {
    let Some(db_path) = store::opencode_db_path() else {
        return UsageSummary::unavailable(
            "Aún no hay datos de OpenCode. Ejecuta una sesión para ver el consumo.".into(),
        );
    };
    let conn = match open_db(&db_path) {
        Ok(c) => c,
        Err(e) => return UsageSummary::unavailable(e),
    };
    if !has_session_table(&conn) {
        return UsageSummary::unavailable(
            "La versión de OpenCode instalada todavía no tiene el formato de datos esperado.".into(),
        );
    }
    let rows = match read_usage_rows(&conn) {
        Ok(r) => r,
        Err(e) => return UsageSummary::unavailable(e),
    };
    let project_names = read_project_names(&conn);

    let today = Local::now().date_naive();
    let start_30 = today - ChronoDuration::days(29);
    let start_7 = today - ChronoDuration::days(6);

    let mut all_time = UsageTotals::default();
    let mut today_totals = UsageTotals::default();
    let mut last7 = UsageTotals::default();
    let mut last30 = UsageTotals::default();
    let mut daily: BTreeMap<NaiveDate, UsageTotals> = BTreeMap::new();
    let mut by_project_map: HashMap<String, ProjectUsage> = HashMap::new();
    let mut by_model_map: HashMap<(String, String), ModelUsage> = HashMap::new();

    for row in rows {
        all_time.add(&row.tokens, row.cost);
        let Some(date) = local_date(row.updated_at) else {
            continue;
        };
        if date == today {
            today_totals.add(&row.tokens, row.cost);
        }
        if date >= start_7 {
            last7.add(&row.tokens, row.cost);
        }
        if date >= start_30 {
            last30.add(&row.tokens, row.cost);
            daily
                .entry(date)
                .or_default()
                .add(&row.tokens, row.cost);
        }

        let project_name = project_names
            .get(&row.project_id)
            .cloned()
            .unwrap_or_else(|| "Sin proyecto".into());
        let project = by_project_map
            .entry(row.project_id.clone())
            .or_insert_with(|| ProjectUsage {
                project_id: row.project_id.clone(),
                name: project_name,
                tokens: TokenCounts::default(),
                cost: 0.0,
                sessions: 0,
            });
        project.tokens.add(&row.tokens);
        project.cost += row.cost;
        project.sessions += 1;

        let model_key = (row.model.clone(), row.provider.clone());
        let model = by_model_map
            .entry(model_key)
            .or_insert_with(|| ModelUsage {
                model: row.model.clone(),
                provider: row.provider.clone(),
                tokens: TokenCounts::default(),
                cost: 0.0,
                sessions: 0,
            });
        model.tokens.add(&row.tokens);
        model.cost += row.cost;
        model.sessions += 1;
    }

    let mut daily_vec = Vec::new();
    for offset in (0..30).rev() {
        let date = today - ChronoDuration::days(offset);
        let totals = daily.get(&date).cloned().unwrap_or_default();
        daily_vec.push(DailyUsage {
            date: date.format("%Y-%m-%d").to_string(),
            tokens: totals.tokens,
            cost: totals.cost,
        });
    }

    let mut by_project = by_project_map.into_values().collect::<Vec<_>>();
    by_project.sort_by(|a, b| b.tokens.total().cmp(&a.tokens.total()));
    by_project.truncate(8);

    let mut by_model = by_model_map.into_values().collect::<Vec<_>>();
    by_model.sort_by(|a, b| b.tokens.total().cmp(&a.tokens.total()));
    by_model.truncate(8);

    UsageSummary {
        available: true,
        error: None,
        today: today_totals,
        last7,
        last30,
        all_time,
        daily: daily_vec,
        by_project,
        by_model,
    }
}

pub fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            if let Some(db_path) = store::opencode_db_path() {
                let Some(dir) = db_path.parent().map(Path::to_path_buf) else {
                    return;
                };
                let (tx, rx) = std::sync::mpsc::channel();
                let mut watcher = match notify::recommended_watcher(move |result| {
                    let _ = tx.send(result);
                }) {
                    Ok(w) => w,
                    Err(_) => {
                        std::thread::sleep(Duration::from_secs(10));
                        continue;
                    }
                };
                if watcher.watch(&dir, RecursiveMode::NonRecursive).is_err() {
                    std::thread::sleep(Duration::from_secs(10));
                    continue;
                }
                loop {
                    match rx.recv() {
                        Ok(_) => {
                            std::thread::sleep(Duration::from_millis(220));
                            while rx.try_recv().is_ok() {}
                            let _ = app.emit("usage-changed", ());
                        }
                        Err(_) => return,
                    }
                }
            }
            std::thread::sleep(Duration::from_secs(5));
        }
    });
}
