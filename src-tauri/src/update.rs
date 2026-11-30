//! 安卓端 APK 自更新：拉取清单、下载安装包。
//! 安装动作由 Android 侧的 Kotlin 插件 InstallerPlugin 完成（见 gen/android）。

use std::io::Write;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

/// 远端更新清单（android.json）
#[derive(Debug, Deserialize)]
struct UpdateManifest {
    version: String,
    #[serde(default)]
    notes: String,
    url: String,
}

/// 返回给前端的可用更新信息
#[derive(Debug, Serialize)]
pub struct AndroidUpdate {
    pub version: String,
    pub notes: String,
    pub url: String,
}

#[derive(Clone, Serialize)]
struct DownloadProgress {
    downloaded: u64,
    total: u64,
}

/// 拉取更新清单，远端版本高于当前版本时返回更新信息，否则返回 None。
#[tauri::command]
pub async fn check_android_update(
    manifest_url: String,
    app: AppHandle,
) -> Result<Option<AndroidUpdate>, String> {
    let current = app.package_info().version.clone();
    let resp = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))?
        .get(&manifest_url)
        .header("User-Agent", format!("LinglongBin/{current}"))
        .send()
        .await
        .map_err(|e| format!("请求更新清单失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("请求更新清单失败: HTTP {}", resp.status()));
    }
    let manifest: UpdateManifest = resp
        .json()
        .await
        .map_err(|e| format!("解析更新清单失败: {e}"))?;
    let latest =
        semver::Version::parse(&manifest.version).map_err(|e| format!("清单版本号无效: {e}"))?;

    if latest > current {
        Ok(Some(AndroidUpdate {
            version: manifest.version,
            notes: manifest.notes,
            url: manifest.url,
        }))
    } else {
        Ok(None)
    }
}

/// 下载 APK 到应用缓存目录并返回本地路径；下载过程中通过
/// `android-update-progress` 事件推送进度（{ downloaded, total }）。
#[tauri::command]
pub async fn download_android_update(url: String, app: AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("无法获取缓存目录: {e}"))?
        .join("updates");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建缓存目录失败: {e}"))?;
    let path = dir.join("update.apk");

    let mut resp = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("初始化网络客户端失败: {e}"))?
        .get(&url)
        .header("User-Agent", "LinglongBin")
        .send()
        .await
        .map_err(|e| format!("下载 APK 失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载 APK 失败: HTTP {}", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut file = std::fs::File::create(&path).map_err(|e| format!("创建 APK 文件失败: {e}"))?;
    let mut writer = std::io::BufWriter::new(&mut file);
    let mut downloaded: u64 = 0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("下载 APK 失败: {e}"))?
    {
        writer
            .write_all(&chunk)
            .map_err(|e| format!("写入 APK 失败: {e}"))?;
        downloaded += chunk.len() as u64;
        // 没有界面监听时发送失败也无所谓，不能中断下载
        let _ = app.emit(
            "android-update-progress",
            DownloadProgress { downloaded, total },
        );
    }
    writer.flush().map_err(|e| format!("写入 APK 失败: {e}"))?;

    if total > 0 && downloaded != total {
        return Err("下载不完整，请重试".into());
    }
    Ok(path.to_string_lossy().into_owned())
}
