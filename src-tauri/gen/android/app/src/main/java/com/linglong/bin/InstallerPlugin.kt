package com.linglong.bin

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class InstallApkArgs {
  lateinit var path: String
}

/**
 * 应用内更新：把已下载的 APK 交给系统安装器。
 * JS 调用：invoke('plugin:android-installer|install', { path })
 * 返回 { status: "started" } 或 { status: "permission_required" }。
 */
@TauriPlugin
class InstallerPlugin(private val activity: Activity) : Plugin(activity) {

  @Command
  fun install(invoke: Invoke) {
    try {
      val apk = File(invoke.parseArgs(InstallApkArgs::class.java).path)
      if (!apk.exists()) {
        invoke.reject("安装包不存在，请重新下载")
        return
      }

      // Android 8.0+ 需要用户为本应用开启「安装未知应用」
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        !activity.packageManager.canRequestPackageInstalls()
      ) {
        openUnknownSourcesSettings()
        invoke.resolveObject(mapOf("status" to "permission_required"))
        return
      }

      val uri = FileProvider.getUriForFile(
        activity,
        "${activity.packageName}.fileprovider",
        apk
      )
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      activity.startActivity(intent)
      invoke.resolveObject(mapOf("status" to "started"))
    } catch (e: Exception) {
      invoke.reject(e.message ?: "调起安装器失败")
    }
  }

  private fun openUnknownSourcesSettings() {
    val packageUri = Uri.parse("package:${activity.packageName}")
    try {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri)
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
      }
      activity.startActivity(intent)
    } catch (_: Exception) {
      // 部分定制系统没有该入口，退回应用详情页
      activity.startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
      )
    }
  }
}
