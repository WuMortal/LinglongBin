use chrono::{DateTime, Local};
use cron::Schedule;
use rusqlite::Connection;
use std::collections::{HashMap, HashSet};
use std::str::FromStr;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// 定时任务规则存放在应用配置库 sys.db（与前端 app_settings 同库，独立于业务库）
const DB_FILE: &str = "sys.db";

#[derive(Clone, serde::Serialize)]
struct JobRunEvent {
    job_type: String,
}

/// 将单个星期数字转换为 cron crate 内部编码
/// cron crate 0.12 使用非标准编码: 1=Sunday, 2=Monday, ..., 7=Saturday
/// 标准编码: 1=Monday, 2=Tuesday, ..., 7=Sunday
/// 转换公式: cron_crate_value = (standard_value % 7) + 1
/// 兼容旧版编辑器的 0=Sunday
fn translate_day_number(num_str: &str) -> String {
    if let Ok(num) = num_str.parse::<u8>() {
        let translated = (num % 7) + 1;
        translated.to_string()
    } else {
        num_str.to_string()
    }
}

/// 翻译单个星期 token (处理范围和间隔)
fn translate_token(token: &str) -> String {
    if token == "*" {
        return "*".to_string();
    }

    let parts: Vec<&str> = token.split('/').collect();
    if parts.len() == 2 {
        let base = translate_range(parts[0]);
        return format!("{}/{}", base, parts[1]);
    }

    translate_range(token)
}

/// 翻译范围表达式 (如 1-5)
fn translate_range(range: &str) -> String {
    let parts: Vec<&str> = range.split('-').collect();
    if parts.len() == 2 {
        let start = translate_day_number(parts[0]);
        let end = translate_day_number(parts[1]);
        return format!("{}-{}", start, end);
    }

    translate_day_number(range)
}

/// 将星期字段中的数字转换为 cron crate 内部编码
fn translate_weekday_field(weekday_field: &str) -> String {
    let tokens: Vec<&str> = weekday_field.split(',').collect();
    let translated: Vec<String> = tokens.iter().map(|t| translate_token(t)).collect();
    translated.join(",")
}

/// 预处理 cron 表达式: 标准 5 字段中只有星期字段需要重编码
fn preprocess_cron_expr(cron_expr: &str) -> String {
    let parts: Vec<&str> = cron_expr.trim().split_whitespace().collect();
    if parts.len() != 5 {
        return cron_expr.to_string();
    }

    let translated_weekday = translate_weekday_field(parts[4]);
    format!(
        "{} {} {} {} {}",
        parts[0], parts[1], parts[2], parts[3], translated_weekday
    )
}

/// 检查 cron 表达式是否匹配当前时间 (精确到分钟)
fn cron_matches(cron_expr: &str, now: DateTime<Local>) -> bool {
    let processed_expr = preprocess_cron_expr(cron_expr);

    // 标准 cron 是 5 字段 (分 时 日 月 周), cron crate 需要 6 字段 (秒 分 时 日 月 周)
    let full_cron = format!("0 {}", processed_expr);
    let schedule = match Schedule::from_str(&full_cron) {
        Ok(s) => s,
        Err(_) => return false,
    };

    // 从上一分钟开始查找下一个匹配时间, 与当前分钟相同即视为命中
    let prev = now - chrono::Duration::minutes(1);
    let now_str = now.format("%Y-%m-%d %H:%M").to_string();
    match schedule.after(&prev).next() {
        Some(next) => next.format("%Y-%m-%d %H:%M").to_string() == now_str,
        None => false,
    }
}

struct Rule {
    id: i64,
    task_type: String,
    cron_expr: String,
}

fn load_rules(conn: &Connection) -> rusqlite::Result<Vec<Rule>> {
    let mut stmt = conn.prepare(
        "SELECT r.id, t.task_type, r.cron_expr
         FROM job_rules r JOIN jobs t ON r.task_id = t.id
         WHERE r.enabled = 1 AND t.enabled = 1 AND r.cron_expr IS NOT NULL",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Rule {
            id: row.get(0)?,
            task_type: row.get(1)?,
            cron_expr: row.get(2)?,
        })
    })?;
    rows.collect()
}

/// 打开 sys.db 并确保定时任务表与默认规则存在（幂等，可重复执行）
fn open_db(app: &AppHandle) -> Result<Connection, Box<dyn std::error::Error>> {
    let dir = app.path().app_config_dir()?;
    std::fs::create_dir_all(&dir)?;

    let conn = Connection::open(dir.join(DB_FILE))?;
    // 前端 plugin-sql 同时打开同一文件，避免争锁直接报错
    conn.busy_timeout(Duration::from_secs(5))?;

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS jobs (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            task_type TEXT UNIQUE NOT NULL,
            enabled   INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS job_rules (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id    INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
            cron_expr  TEXT,
            label      TEXT,
            enabled    INTEGER NOT NULL DEFAULT 1,
            last_fired TEXT
        );",
    )?;

    conn.execute(
        "INSERT OR IGNORE INTO jobs (task_type, enabled) VALUES ('update_check', 1)",
        [],
    )?;
    // 默认规则：每 8 小时整点检查一次更新（仅在任务还没有任何规则时插入）
    conn.execute(
        "INSERT INTO job_rules (task_id, cron_expr, label)
         SELECT id, '0 */8 * * *', '每8小时检查更新' FROM jobs
         WHERE task_type = 'update_check'
           AND NOT EXISTS (SELECT 1 FROM job_rules WHERE task_id = jobs.id)",
        [],
    )?;

    Ok(conn)
}

/// 启动调度器：每秒检查一次 cron 规则，命中后向前端 emit `job-run` 事件，
/// 具体任务逻辑由前端按 task_type 执行（当前只有 update_check）。
pub fn start_scheduler(app: AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let conn = open_db(&app)?;

    std::thread::spawn(move || {
        // 规则 id -> 上次触发的分钟，避免同一分钟内重复触发
        let mut last_fired: HashMap<i64, String> = HashMap::new();

        loop {
            std::thread::sleep(Duration::from_secs(1));

            let now = Local::now();
            let minute = now.format("%Y-%m-%d %H:%M").to_string();

            let rules = match load_rules(&conn) {
                Ok(rules) => rules,
                // 读锁冲突等偶发错误：跳过本轮，下一轮重试
                Err(_) => continue,
            };

            // 同一分钟内同一任务类型只触发一次
            let mut fired_tasks = HashSet::new();

            for rule in rules {
                if last_fired.get(&rule.id) == Some(&minute) {
                    continue;
                }
                if cron_matches(&rule.cron_expr, now) {
                    last_fired.insert(rule.id, minute.clone());
                    if fired_tasks.insert(rule.task_type.clone()) {
                        let _ = app.emit(
                            "job-run",
                            JobRunEvent {
                                job_type: rule.task_type.clone(),
                            },
                        );
                    }
                }
            }
        }
    });

    Ok(())
}
