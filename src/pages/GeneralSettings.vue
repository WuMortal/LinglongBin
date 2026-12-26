<template>
  <div class="pane-general">
    <!-- 移动端把账户区提到设置首页（ProfileCard），这里隐藏避免重复 -->
    <div v-if="showProfile" class="profile">
      <div class="avatar">
        <span>{{ email.charAt(0).toUpperCase() || 'U' }}</span>
      </div>
      <div class="prof-info">
        <div class="prof-row">
          <span class="prof-label">邮箱</span>
          <b>{{ email }}</b>
        </div>
        <div class="prof-row">
          <span class="prof-label">存储</span>
          <b v-if="activeMode === 'sqlite'" class="off">
            <HardDrive :size="12" style="display: inline-flex; flex-shrink: 0" />本地 SQLite
          </b>
          <b v-else class="sync">
            <Cloud :size="12" style="display: inline-flex; flex-shrink: 0" />云端同步
          </b>
        </div>
        <div class="prof-row">
          <span class="prof-label">状态</span>
          <b class="ok"><span class="dot" />{{ activeMode === 'sqlite' ? '已就绪' : '在线' }}</b>
        </div>
      </div>
      <button v-if="needLogin" class="btn btn-danger prof-logout" @click="logout">
        <LogOut :size="14" style="display: inline-flex; flex-shrink: 0" />退出
      </button>
      <button v-else class="btn prof-logout" disabled style="opacity: 0.6; cursor: not-allowed;">
        <HardDrive :size="14" style="display: inline-flex; flex-shrink: 0" />离线模式
      </button>
    </div>

    <div class="setting-card theme-section">
      <div class="card-head">
        <span class="card-ico ico-theme">
          <Palette :size="14" style="display: inline-flex; flex-shrink: 0" />
        </span>
        <span class="card-title">外观主题</span>
      </div>
      <div class="theme-opts-compact">
        <button class="theme-opt-c" :class="{ on: theme === 'light' }" @click="setTheme('light')">
          <Sun :size="13" style="display: inline-flex; flex-shrink: 0" /><span>浅色</span>
        </button>
        <button class="theme-opt-c" :class="{ on: theme === 'dark' }" @click="setTheme('dark')">
          <Moon :size="13" style="display: inline-flex; flex-shrink: 0" /><span>深色</span>
        </button>
        <button class="theme-opt-c" :class="{ on: theme === 'auto' }" @click="setTheme('auto')">
          <Palette :size="13" style="display: inline-flex; flex-shrink: 0" /><span>自动</span>
        </button>
      </div>
    </div>

    <div class="setting-card cache-section">
      <div class="card-head">
        <span class="card-ico ico-cache">
          <Database :size="14" style="display: inline-flex; flex-shrink: 0" />
        </span>
        <span class="card-title">立创数据缓存</span>
      </div>
      <div class="cache-row">
        <span class="cache-meta">本地已缓存立创查询与图片共 {{ cacheCount === null ? '—' : cacheCount + ' 条' }}</span>
        <button class="btn btn-ghost cache-btn" :disabled="clearingCache" @click="clearLcscCache">
          <Trash2 :size="14" style="display: inline-flex; flex-shrink: 0" />
          {{ clearingCache ? '清理中…' : '清空' }}
        </button>
      </div>
    </div>

    <div class="setting-card interval-section">
      <div class="card-head">
        <span class="card-ico ico-interval">
          <Timer :size="14" style="display: inline-flex; flex-shrink: 0" />
        </span>
        <span class="card-title">立创查询频率限制
          <span class="lcsc-interval-hint">(作用于导入入库「一键匹配」和 BOM 导入入库)</span>
        </span>
      </div>
      <div class="lcsc-interval-row">
        <span class="cache-meta">每次请求立创的间隔，默认 {{ DEFAULT_LCSC_INTERVAL_SEC }} 秒</span>
        <div class="lcsc-interval-ctl">
          <input v-model.number="lcscInterval" type="number" class="lcsc-interval-input" :min="LCSC_INTERVAL_MIN"
            :max="LCSC_INTERVAL_MAX" step="1" @change="saveLcscInterval" />
          <span class="cache-meta">秒 / 次</span>
        </div>
      </div>
    </div>

    <div class="setting-card lcsc-section">
      <div class="card-head">
        <span class="card-ico ico-cookie">
          <KeyRound :size="14" style="display: inline-flex; flex-shrink: 0" />
        </span>
        <span class="card-title">立创商城 Cookie</span>
      </div>
      <div class="cache-row lcsc-row">
        <span class="cache-meta">{{ lcscCookie ? '已配置，立创查询使用此登录态' : '未配置，查询立创时会被要求登录' }}</span>
        <div class="lcsc-actions">
          <button class="btn btn-ghost cache-btn" :disabled="lcscBusy" @click="loginLcsc">
            {{ lcscBusy ? '等待登录…' : (isMobile ? '粘贴 Cookie' : '登录获取') }}
          </button>
          <button v-if="lcscCookie" class="btn btn-ghost cache-btn" :disabled="lcscBusy"
            @click="editLcscCookie">编辑</button>
          <button v-if="lcscCookie" class="btn btn-ghost cache-btn" :disabled="lcscBusy"
            @click="clearLcscCookie">清空</button>
        </div>
      </div>
      <pre v-if="lcscCookie" class="lcsc-cookie-box">{{ lcscCookie }}</pre>
    </div>

  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { Cloud, LogOut, Palette, Sun, Moon, HardDrive, Trash2, Database, KeyRound, Timer } from 'lucide-vue-next'
import { signOut, getSession } from '../lib/auth'
import {
  isAuthRequired,
  getLcscIntervalSec,
  setLcscIntervalSec,
  DEFAULT_LCSC_INTERVAL_SEC,
  LCSC_INTERVAL_MIN,
  LCSC_INTERVAL_MAX,
} from '../lib/appSettings'
import { activeMode as getActiveMode } from '../lib/storage'
import { useTheme } from '../composables/useTheme'
import { lcscCacheClear, lcscCacheCount } from '../lib/lcscCache'
import { confirm } from '../composables/confirm'
import { prompt } from '../composables/prompt'
import { useToast } from '../composables/toast'
import { getPlatformSync } from '../lib/platform'
import {
  lcscGetSavedCookie,
  lcscSaveCookie,
  lcscClearCookie,
  lcscLoginInteractive,
} from '../lib/lcscApi'

/** embedded：作为 Settings 的子面板嵌入；showProfile：是否渲染账户区（移动端设为 false） */
withDefaults(defineProps<{ embedded?: boolean; showProfile?: boolean }>(), { showProfile: true })

const { theme, setTheme } = useTheme()
const email = ref('—')
const activeMode = ref(getActiveMode())
const needLogin = computed(() => isAuthRequired())

async function refreshData() {
  const { data } = await getSession()
  const u = (data as { session?: { user?: { email?: string } } | null })?.session?.user
  email.value = u?.email || (needLogin.value ? '—' : '本地用户')
}

async function logout() {
  await signOut()
  location.reload()
}

const toast = useToast()
const cacheCount = ref<number | null>(null)
const clearingCache = ref(false)

const isMobile = getPlatformSync().kind === 'mobile'
const lcscCookie = ref('')
const lcscBusy = ref(false)
const lcscInterval = ref(getLcscIntervalSec())

async function saveLcscInterval() {
  try {
    const saved = await setLcscIntervalSec(Number(lcscInterval.value))
    lcscInterval.value = saved
    toast.success(`查询间隔已保存：${saved} 秒/次`)
  } catch (e: unknown) {
    toast.error('保存失败：' + ((e as Error).message || e))
    lcscInterval.value = getLcscIntervalSec()
  }
}

async function refreshLcscCookie() {
  try {
    lcscCookie.value = await lcscGetSavedCookie()
  } catch (e) {
    console.error('读取立创 Cookie 失败:', e)
  }
}

/** 登录获取：桌面打开应用内登录窗口（支持扫码/账号登录），移动端弹框粘贴 */
async function loginLcsc() {
  if (lcscBusy.value) return
  lcscBusy.value = true
  try {
    const ok = await lcscLoginInteractive()
    if (ok) await refreshLcscCookie()
  } finally {
    lcscBusy.value = false
  }
}

async function editLcscCookie() {
  const raw = await prompt({
    title: '编辑立创 Cookie',
    content: '粘贴浏览器请求头中的完整 Cookie（需包含 JSESSIONID 与 isLoginCustomerFlag）',
    placeholder: 'JSESSIONID=...; isLoginCustomerFlag=...; ...',
    defaultValue: lcscCookie.value,
    confirmText: '保存',
  })
  if (raw === null) return
  try {
    await lcscSaveCookie(raw.trim())
    await refreshLcscCookie()
    toast.success('立创 Cookie 已保存')
  } catch (e: unknown) {
    toast.error('保存失败：' + ((e as Error).message || e))
  }
}

async function clearLcscCookie() {
  const ok = await confirm({
    title: '清空立创 Cookie？',
    content: '清空后立创查询需要重新登录。',
    confirmText: '清空',
    cancelText: '取消',
  })
  if (!ok) return
  try {
    await lcscClearCookie()
    lcscCookie.value = ''
    toast.success('已清空立创 Cookie')
  } catch (e: unknown) {
    toast.error('清空失败：' + ((e as Error).message || e))
  }
}

onMounted(() => {
  void refreshData()
  void (async () => { cacheCount.value = await lcscCacheCount() })()
  void refreshLcscCookie()
})

/** 清空立创查询缓存（跨重启的本地缓存，删除后下次查询重新联网） */
async function clearLcscCache() {
  const ok = await confirm({
    title: '清空立创缓存？',
    content: '将删除本地保存的立创物料查询、搜索结果与图片映射记录。清空后再次查询会重新联网获取，不影响已入库的物料数据。',
    confirmText: '清空',
    cancelText: '取消',
  })
  if (!ok) return
  clearingCache.value = true
  try {
    await lcscCacheClear()
    cacheCount.value = 0
    toast.success('已清空立创缓存')
  } catch (e: unknown) {
    toast.error('清空失败：' + ((e as Error).message || e))
  } finally {
    clearingCache.value = false
  }
}
</script>

<style scoped>
.pane-general {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* 账户 */
.profile {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--c-border-hairline);
}

.avatar {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--grad-brand);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 22px;
  font-weight: 700;
  flex-shrink: 0;
}

.prof-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.prof-row {
  display: flex;
  align-items: center;
  gap: 18px;
  font-size: var(--fs-sm);
  flex-wrap: wrap;
}

.prof-label {
  color: var(--c-text-2);
  font-size: var(--fs-xs);
  line-height: var(--fs-xs);
  min-width: 32px;
}

.prof-row b {
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  word-break: break-all;
}

.prof-row .sync {
  color: var(--c-primary);
}

.prof-row .ok {
  color: var(--c-accent);
}

.prof-row .ok .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--c-accent);
  box-shadow: 0 0 6px var(--c-accent);
}

.prof-logout {
  height: 28px;
  padding: 0 12px;
  font-size: var(--fs-xs);
  align-self: flex-start;
  flex-shrink: 0;
}

/* 设置卡片：每个配置项独立成卡，带图标色块标题，便于区分 */
.setting-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--c-border-hairline);
  border-radius: var(--r-lg);
  background: var(--c-glass);
}

.card-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.card-ico {
  width: 26px;
  height: 26px;
  border-radius: var(--r-sm);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ico-theme {
  color: var(--c-primary);
  background: rgba(79, 140, 255, 0.12);
}

.ico-cache {
  color: #f59e0b;
  background: rgba(245, 158, 11, 0.12);
}

.ico-interval {
  color: var(--c-accent);
  background: rgba(52, 211, 153, 0.12);
}

.ico-cookie {
  color: #a78bfa;
  background: rgba(167, 139, 250, 0.12);
}

.card-title {
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--c-text);
}

/* 主题 */
.theme-opts-compact {
  display: flex;
  gap: 6px;
}

.theme-opt-c {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 12px;
  height: 30px;
  border-radius: var(--r-sm);
  border: 1px solid var(--c-border);
  background: var(--c-surface);
  color: var(--c-text-2);
  font-size: var(--fs-xs);
  font-weight: 500;
  cursor: pointer;
  transition: all var(--motion-fast);
}

.theme-opt-c:hover {
  background: var(--c-surface-hover);
  border-color: var(--c-border-strong);
}

.theme-opt-c.on {
  border-color: var(--c-primary);
  background: rgba(79, 140, 255, 0.1);
  color: var(--c-primary);
}

/* 立创数据缓存 */
.cache-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.cache-meta {
  font-size: var(--fs-xs);
  color: var(--c-text-2);
}

.cache-btn {
  height: 28px;
  padding: 0 12px;
  font-size: var(--fs-xs);
  flex-shrink: 0;
}

/* 立创商城 Cookie */
.lcsc-row {
  flex-wrap: wrap;
}

.lcsc-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.lcsc-cookie-box {
  margin: 0;
  max-height: 96px;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-sm);
  background: var(--c-bg-2);
  color: var(--c-text-2);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}

/* 立创查询频率限制 */
.lcsc-interval-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.lcsc-interval-ctl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lcsc-interval-input {
  width: 68px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-sm);
  background: var(--c-bg-2);
  color: var(--c-text);
  font-family: inherit;
  font-size: var(--fs-xs);
  text-align: center;
}

.lcsc-interval-input:focus {
  outline: none;
  border-color: var(--c-primary);
}

.lcsc-interval-hint {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--c-text-3);
  line-height: 1.5;
}
</style>
