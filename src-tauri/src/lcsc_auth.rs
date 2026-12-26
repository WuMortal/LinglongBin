//! 立创商城登录态管理
//!
//! - Cookie 持久化到 sys.db 的 app_settings 表（key = lcsc_cookie），与业务库分离、不同步
//! - 桌面端：提供应用内登录窗口，登录成功后从 WebView Cookie 读取并保存
//! - 移动端：Tauri 的 cookies() 在 Android 不支持，改由用户手动粘贴 Cookie

use std::time::Duration;
use tauri::Manager;

const DB_FILE: &str = "sys.db";
const COOKIE_KEY: &str = "lcsc_cookie";

/// 请求返回该错误前缀时，前端会引导用户登录后重试
pub const AUTH_REQUIRED: &str = "LCSC_AUTH_REQUIRED";

/// 清洗 Cookie：按分号拆分、去空白、过滤非 ASCII 与无等号条目后重新拼接
pub fn normalize_cookie(raw: &str) -> String {
    raw.split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.is_ascii() && s.contains('='))
        .collect::<Vec<_>>()
        .join("; ")
}

/// 是否包含登录态关键字段（匿名会话也可能有 JSESSIONID，故同时要求登录标记）
fn looks_logged_in(cookie: &str) -> bool {
    let has = |name: &str| {
        cookie.split(';').any(|kv| {
            let mut parts = kv.trim().splitn(2, '=');
            parts.next() == Some(name)
                && parts.next().map(|v| !v.trim().is_empty()).unwrap_or(false)
        })
    };
    has("JSESSIONID") && has("isLoginCustomerFlag")
}

/// 读取已保存的立创 Cookie
pub fn load_cookie(app: &tauri::AppHandle) -> Option<String> {
    let path = app.path().app_config_dir().ok()?.join(DB_FILE);
    if !path.exists() {
        return None;
    }
    let conn = rusqlite::Connection::open(path).ok()?;
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            [COOKIE_KEY],
            |row| row.get(0),
        )
        .ok();
    value
        .map(|v| normalize_cookie(&v))
        .filter(|v| !v.is_empty())
}

/// 保存 Cookie 到 sys.db（与前端 appSettings 共用 app_settings 表）
pub fn save_cookie(app: &tauri::AppHandle, cookie: &str) -> Result<(), String> {
    let normalized = normalize_cookie(cookie);
    if normalized.is_empty() {
        return Err("Cookie 格式不正确".into());
    }
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let conn = rusqlite::Connection::open(dir.join(DB_FILE)).map_err(|e| e.to_string())?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS app_settings (
            key        text primary key,
            value      text,
            updated_at text default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );",
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at)
         VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        rusqlite::params![COOKIE_KEY, normalized],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// 临时验证用环境变量（没有已保存 Cookie 时兜底）
fn env_cookie() -> Option<String> {
    std::env::var("LCSC_COOKIE")
        .ok()
        .map(|v| normalize_cookie(&v))
        .filter(|v| !v.is_empty())
}

/// 当前请求使用的 Cookie：优先已保存的登录态，其次环境变量
pub fn current_cookie(app: &tauri::AppHandle) -> Option<String> {
    load_cookie(app).or_else(env_cookie)
}

/// 移动端手动粘贴 Cookie 后保存（桌面端也可作为备用入口）
#[tauri::command]
pub fn lcsc_save_cookie(app: tauri::AppHandle, cookie: String) -> Result<(), String> {
    let normalized = normalize_cookie(&cookie);
    if !looks_logged_in(&normalized) {
        return Err(
            "Cookie 中缺少登录信息（JSESSIONID / isLoginCustomerFlag），请复制完整 Cookie".into(),
        );
    }
    save_cookie(&app, &normalized)
}

/// 读取已保存的立创 Cookie（设置页展示用）
#[tauri::command]
pub fn lcsc_get_cookie(app: tauri::AppHandle) -> Option<String> {
    load_cookie(&app)
}

/// 清空已保存的立创 Cookie
#[tauri::command]
pub fn lcsc_clear_cookie(app: tauri::AppHandle) -> Result<(), String> {
    let path = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?
        .join(DB_FILE);
    if !path.exists() {
        return Ok(());
    }
    let conn = rusqlite::Connection::open(path).map_err(|e| e.to_string())?;
    conn.busy_timeout(Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS app_settings (
            key        text primary key,
            value      text,
            updated_at text default (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );",
    )
    .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM app_settings WHERE key = ?1", [COOKIE_KEY])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 桌面端应用内登录：打开立创登录窗口，轮询读取 Cookie，验证可用后保存并关闭窗口
#[tauri::command]
pub async fn lcsc_login(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Err("当前平台不支持应用内登录，请粘贴 Cookie".into())
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri::{WebviewUrl, WebviewWindowBuilder};

        const LOGIN_LABEL: &str = "lcsc-login";
        const LOGIN_URL: &str = "https://so.szlcsc.com/global.html";

        let window = match app.get_webview_window(LOGIN_LABEL) {
            Some(w) => {
                let _ = w.set_focus();
                w
            }
            None => {
                let url: url::Url = LOGIN_URL
                    .parse()
                    .map_err(|e| format!("无效的登录地址: {}", e))?;
                WebviewWindowBuilder::new(&app, LOGIN_LABEL, WebviewUrl::External(url))
                    .title("登录立创商城")
                    .inner_size(480.0, 760.0)
                    .center()
                    // 登录页是宽屏布局，窄窗口会出现横向滚动条：加载后把横向滚动位置居中，露出中间登录框
                    .initialization_script(
                        r#"
                        (function () {
                          function centerX() {
                            try {
                              var el = document.scrollingElement || document.documentElement;
                              var max = el.scrollWidth - window.innerWidth;
                              if (max > 0) window.scrollTo(Math.round(max / 2), window.scrollY);
                            } catch (e) {}
                          }
                          window.addEventListener('DOMContentLoaded', centerX);
                          window.addEventListener('load', function () {
                            centerX();
                            setTimeout(centerX, 300);
                            setTimeout(centerX, 1200);
                          });
                          window.addEventListener('resize', centerX);
                        })();
                        "#,
                    )
                    .build()
                    .map_err(|e| format!("打开登录窗口失败: {}", e))?
            }
        };

        let deadline = std::time::Instant::now() + Duration::from_secs(300);
        // 已验证失败的 Cookie：等待页面登录后 Cookie 变化再验证，避免频繁请求立创
        let mut last_checked: Option<String> = None;

        loop {
            let app2 = app.clone();
            let w2 = window.clone();
            let skip = last_checked.clone();
            let candidate = tauri::async_runtime::spawn_blocking(move || {
                poll_login_cookie(&app2, &w2, deadline, skip.as_deref())
            })
            .await
            .map_err(|e| format!("登录窗口异常: {}", e))??;

            if verify_cookie(&candidate).await {
                save_cookie(&app, &candidate)?;
                let _ = window.close();
                return Ok(());
            }
            last_checked = Some(candidate);
        }
    }
}

/// 阻塞轮询登录窗口 Cookie，直到检测到登录态、窗口被关闭或超时
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn poll_login_cookie(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    deadline: std::time::Instant,
    skip: Option<&str>,
) -> Result<String, String> {
    loop {
        if std::time::Instant::now() > deadline {
            let _ = window.close();
            return Err("登录超时，请重试".into());
        }
        // 用户关闭登录窗口 = 取消登录
        if app.get_webview_window(window.label()).is_none() {
            return Err("已取消登录".into());
        }
        if let Ok(cookies) = window.cookies() {
            let header = build_cookie_header(&cookies);
            if looks_logged_in(&header) && skip != Some(header.as_str()) {
                return Ok(header);
            }
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// 从 WebView Cookie 中筛出适用于 szlcsc.com 的条目，同名取域更具体的
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn build_cookie_header(cookies: &[tauri::webview::Cookie<'static>]) -> String {
    let mut best: std::collections::HashMap<String, (u8, String)> =
        std::collections::HashMap::new();
    for c in cookies {
        let domain = c
            .domain()
            .unwrap_or("")
            .trim_start_matches('.')
            .to_lowercase();
        if !domain.ends_with("szlcsc.com") {
            continue;
        }
        let score = if domain == "so.szlcsc.com" {
            3
        } else if domain == "szlcsc.com" {
            2
        } else {
            1
        };
        let name = c.name().to_string();
        let value = c.value().to_string();
        let replace = match best.get(&name) {
            Some((s, _)) => score > *s,
            None => true,
        };
        if replace {
            best.insert(name, (score, value));
        }
    }
    let mut pairs: Vec<String> = best
        .into_iter()
        .map(|(k, (_, v))| format!("{}={}", k, v))
        .collect();
    pairs.sort();
    pairs.join("; ")
}

/// 校验当前立创 Cookie 是否仍有效（批量匹配前调用）
#[tauri::command]
pub async fn lcsc_check_cookie(app: tauri::AppHandle) -> bool {
    match current_cookie(&app) {
        Some(cookie) => verify_cookie(&cookie).await,
        None => false,
    }
}

/// 用候选 Cookie 请求一次立创搜索页，确认登录态真正可用
async fn verify_cookie(cookie: &str) -> bool {
    let client = match reqwest::Client::builder()
        .user_agent(crate::lcsc::UA)
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(c) => c,
        Err(_) => return false,
    };
    let resp = match client
        .get("https://so.szlcsc.com/global.html?k=C524714")
        .header("Referer", "https://so.szlcsc.com/")
        .header("Accept-Language", "zh-CN,zh;q=0.9")
        .header("Cookie", cookie)
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => return false,
    };
    if !resp.status().is_success() {
        return false;
    }
    match resp.text().await {
        Ok(html) => html.contains("__NEXT_DATA__") && html.contains("productRecordList"),
        Err(_) => false,
    }
}
