// 定时任务：Rust 端调度器（src-tauri/src/scheduler.rs）读取 sys.db 中的 cron 规则，
// 到点向前端 emit "job-run" 事件；这里按 task_type 分发具体逻辑（当前只有 update_check）。
// 任务规则无编辑 UI，使用 scheduler.rs 写入的默认规则（每 8 小时检查一次更新）。
import { listen } from '@tauri-apps/api/event'
import { useUpdaterStore } from './updater'
import { confirm } from '@/composables/confirm'
import { useToast } from '@/composables/toast'

let inited = false
let checking = false

/** 定时更新检查：发现新版本时弹窗询问，确认后才下载安装 */
async function handleUpdateCheck() {
  // 手动点击「检查更新」与定时触发可能重叠，避免重复弹窗
  if (checking) return
  checking = true

  const updater = useUpdaterStore()
  try {
    await updater.loadCurrentVersion()
    const hasUpdate = await updater.checkForUpdate()
    if (!hasUpdate) return

    const version = updater.updateInfo.value?.version ?? updater.androidUpdate.value?.version ?? ''
    const notes = (updater.updateInfo.value?.body ?? updater.androidUpdate.value?.notes ?? '').trim()
    const content = notes
      ? `发现新版本 v${version}（当前 v${updater.currentVersion.value}）\n\n更新内容：\n${notes}\n\n是否立即下载并安装？`
      : `发现新版本 v${version}（当前 v${updater.currentVersion.value}），是否立即下载并安装？`

    const ok = await confirm({
      title: '发现新版本',
      content,
      confirmText: '立即更新',
      cancelText: '稍后',
    })
    if (!ok) return

    await updater.downloadAndInstall()
    if (updater.status.value === 'error') {
      useToast().error(`更新失败：${updater.errorMsg.value}`)
    }
  } catch (e) {
    console.error('[job] 定时检查更新失败:', e)
  } finally {
    checking = false
  }
}

/** 启动时初始化：监听调度事件，并主动补跑一次更新检查 */
export async function initJobScheduler() {
  if (inited) return
  inited = true

  await listen<{ job_type: string }>('job-run', (e) => {
    if (e.payload?.job_type === 'update_check') {
      void handleUpdateCheck()
    }
  })

  // 应用只在两次 cron 命中之间短暂运行时会永远错过检查，启动时补跑一次
  void handleUpdateCheck()
}
