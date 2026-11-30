import { ref, shallowRef } from 'vue'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { relaunch } from '@tauri-apps/plugin-process'
import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getPlatformSync } from '@/lib/platform'

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'error'

export interface UpdateProgress {
  downloaded: number
  contentLength: number
  percent: number
}

/** 安卓更新清单（发布时上传到固定 tag 下的 android.json） */
export interface AndroidUpdateInfo {
  version: string
  notes: string
  url: string
}

const isMobile = getPlatformSync().kind === 'mobile'
const ANDROID_MANIFEST_URL =
  'https://gh-proxy.com/https://github.com/WuMortal/LinglongBin/releases/download/v0.0.0/android.json'

// 模块级单例状态（项目未引入 Pinia，直接用模块级 ref 实现全局共享）
const status = ref<UpdateStatus>('idle')
const errorMsg = ref('')
const currentVersion = ref('')
// 注意：Update 是带私有字段（#rid）的类实例，必须用 shallowRef ——
// ref 的深度响应式会把它包进 Proxy，downloadAndInstall 内部访问 #rid 时
// 会因 Proxy 未注册私有字段 WeakMap 而抛「Cannot read private member」
const updateInfo = shallowRef<Update | null>(null)
// 安卓端没有 Update 类实例，单独保存清单信息
const androidUpdate = ref<AndroidUpdateInfo | null>(null)
const progress = ref<UpdateProgress>({ downloaded: 0, contentLength: 0, percent: 0 })

// 安卓端已下载的 APK 路径：授予「未知应用」权限后重试时避免重复下载
let downloadedApkPath = ''

/** 加载当前版本号 */
async function loadCurrentVersion() {
  try {
    currentVersion.value = await getVersion()
  } catch (e) {
    console.error('获取当前版本失败:', e)
  }
}

/** 检查是否有可用更新（不自动下载） */
async function checkForUpdate(): Promise<boolean> {
  status.value = 'checking'
  errorMsg.value = ''
  updateInfo.value = null
  androidUpdate.value = null
  downloadedApkPath = ''
  progress.value = { downloaded: 0, contentLength: 0, percent: 0 }

  if (isMobile) {
    try {
      const update = await invoke<AndroidUpdateInfo | null>('check_android_update', {
        manifestUrl: ANDROID_MANIFEST_URL,
      })
      if (update) {
        androidUpdate.value = update
        status.value = 'available'
        return true
      }
      status.value = 'up-to-date'
      return false
    } catch (e: any) {
      console.error('检查更新失败:', e)
      errorMsg.value = e?.message || String(e)
      status.value = 'error'
      return false
    }
  }

  try {
    const update = await check()
    if (update) {
      updateInfo.value = update
      status.value = 'available'
      return true
    }
    status.value = 'up-to-date'
    return false
  } catch (e: any) {
    console.error('检查更新失败:', e)
    errorMsg.value = e?.message || String(e)
    status.value = 'error'
    return false
  }
}

/** 下载并安装更新，安装完成后自动重启以应用新版本 */
async function downloadAndInstall() {
  if (isMobile) {
    await downloadAndInstallAndroid()
    return
  }

  if (!updateInfo.value) {
    errorMsg.value = '没有可用的更新'
    status.value = 'error'
    return
  }

  status.value = 'downloading'
  errorMsg.value = ''

  try {
    let downloaded = 0
    let contentLength = 0

    await updateInfo.value.downloadAndInstall((event) => {
      switch (event.event) {
        case 'Started':
          contentLength = event.data.contentLength ?? 0
          progress.value = { downloaded: 0, contentLength, percent: 0 }
          break
        case 'Progress':
          downloaded += event.data.chunkLength
          progress.value = {
            downloaded,
            contentLength,
            percent: contentLength > 0 ? Math.round((downloaded / contentLength) * 100) : 0,
          }
          break
        case 'Finished':
          progress.value = { downloaded: contentLength, contentLength, percent: 100 }
          status.value = 'installing'
          break
      }
    })

    // 安装完成，重启应用以切换到新版本
    await relaunch()
  } catch (e: any) {
    console.error('下载安装更新失败:', e)
    errorMsg.value = e?.message || String(e)
    status.value = 'error'
  }
}

/** 安卓端：应用内下载 APK，再交给系统安装器 */
async function downloadAndInstallAndroid() {
  const info = androidUpdate.value
  if (!info) {
    errorMsg.value = '没有可用的更新'
    status.value = 'error'
    return
  }

  errorMsg.value = ''

  // 已下载过就直接安装（例如刚授予「安装未知应用」权限后重试）
  if (!downloadedApkPath) {
    status.value = 'downloading'
    const unlisten = await listen<{ downloaded: number; total: number }>(
      'android-update-progress',
      (event) => {
        const { downloaded, total } = event.payload
        progress.value = {
          downloaded,
          contentLength: total,
          percent: total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0,
        }
      },
    )
    try {
      downloadedApkPath = await invoke<string>('download_android_update', { url: info.url })
    } catch (e: any) {
      unlisten()
      console.error('下载更新失败:', e)
      errorMsg.value = e?.message || String(e)
      status.value = 'error'
      return
    }
    unlisten()
  }

  progress.value = { ...progress.value, percent: 100 }
  status.value = 'installing'

  try {
    const result = await invoke<{ status: string }>('plugin:android-installer|install', {
      path: downloadedApkPath,
    })
    if (result?.status === 'permission_required') {
      errorMsg.value = '请在系统设置中允许本应用安装应用，然后重新点击安装'
    }
    // 系统安装器已弹出：安装成功会替换本应用，用户取消时留在本页可再次点击
    status.value = 'available'
  } catch (e: any) {
    downloadedApkPath = ''
    console.error('调起安装器失败:', e)
    errorMsg.value = e?.message || String(e)
    status.value = 'error'
  }
}

/** 重置状态 */
function reset() {
  status.value = 'idle'
  errorMsg.value = ''
  updateInfo.value = null
  androidUpdate.value = null
  downloadedApkPath = ''
  progress.value = { downloaded: 0, contentLength: 0, percent: 0 }
}

export function useUpdaterStore() {
  return {
    status,
    errorMsg,
    currentVersion,
    updateInfo,
    androidUpdate,
    progress,
    loadCurrentVersion,
    checkForUpdate,
    downloadAndInstall,
    reset,
  }
}
