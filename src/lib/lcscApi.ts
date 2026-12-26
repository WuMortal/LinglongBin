import { invoke } from '@tauri-apps/api/core'
import { lcscCacheGet, lcscCacheSet } from './lcscCache'
import { getPlatformSync } from './platform'
import { getLcscIntervalSec } from './appSettings'
import { confirm } from '@/composables/confirm'
import { prompt } from '@/composables/prompt'
import { useToast } from '@/composables/toast'

/** 立创物料附件（数据手册 / 认证资料 / 行业资讯），一个物料可有多个 */
export interface LcscFile {
  /** 展示名，可能为空（如 wj221811），前端按类型兜底 */
  name: string
  /** 绝对地址（外链或 atta.szlcsc.com 绝对路径） */
  url: string
  /** pdf_property 数据手册 / certification_data_property 认证资料 / industry_information 行业资讯 */
  file_type: string
}

/** 立创商城物料详情（Rust 侧 lcsc.rs 返回结构） */
export interface LcscComponent {
  /** 立创编号，如 C17710 */
  part_no: string
  name: string
  model: string | null
  brand: string | null
  package: string | null
  category: string | null
  /** 分类编码（productTypeCode，如 "439"），精确对应本地分类表的 lcsc_id */
  category_code: string | null
  description: string | null
  /** 商品详情页 */
  source_url: string | null
  /** 远程缩略图地址（下载落本地后存入 materials.image_path） */
  image_url: string | null
  /** 规格参数 [键, 值] */
  params: [string, string][]
  /** 附件列表（数据手册排最前），随补建写入物料 */
  files: LcscFile[]
}

/** 立创搜索结果条目（精简，选中后再按编号查详情） */
export interface LcscHit {
  /** 立创编号，如 C8734 */
  part_no: string
  name: string
  model: string | null
  brand: string | null
  package: string | null
  category: string | null
  /** 分类编码（productTypeCode，如 "439"），精确对应本地分类表的 lcsc_id */
  category_code: string | null
  image_url: string | null
  /** 立创现货库存 */
  stock: number | null
  /** 最低阶梯单价（元） */
  price: number | null
  source_url: string | null
  /** 附件列表（数据手册排最前） */
  files: LcscFile[]
}

/** 批量按编号查询返回项：编号对应的搜索命中 + 物料详情 */
export interface LcscBatchItem {
  part_no: string
  hit: LcscHit
  component: LcscComponent
}

/** 查询类缓存有效期：7 天 */
const TTL_QUERY = 30 * 24 * 60 * 60 * 1000
/** 图片映射缓存有效期：90 天（图片内容稳定） */
const TTL_IMAGE = 90 * 24 * 60 * 60 * 1000

/** 进程内缓存：同一次会话内不重复请求 */
const lookupCache = new Map<string, LcscComponent>()
const searchCache = new Map<string, LcscHit[]>()

const isMobile = getPlatformSync().kind === 'mobile'
/** Rust 侧检测到 302 到立创登录页时返回的错误标记 */
const AUTH_REQUIRED_MARK = 'LCSC_AUTH_REQUIRED'

let loginTask: Promise<boolean> | null = null

function errText(e: unknown): string {
  return (e as { message?: string })?.message ?? String(e)
}

/** 执行一次立创登录（桌面端应用内登录窗口，移动端弹框粘贴 Cookie），成功后返回 true */
async function doLcscLogin(): Promise<boolean> {
  const toast = useToast()

  if (isMobile) {
    const cookie = await prompt({
      title: '粘贴立创 Cookie',
      content: '在浏览器登录立创商城后，打开开发者工具，从任意 szlcsc.com 请求的请求头中复制 Cookie 完整内容',
      placeholder: 'JSESSIONID=...; isLoginCustomerFlag=...; ...',
      confirmText: '保存',
    })
    if (!cookie || !cookie.trim()) return false
    try {
      await invoke('lcsc_save_cookie', { cookie: cookie.trim() })
      toast.success('立创登录信息已保存')
      return true
    } catch (e) {
      toast.error(`保存失败：${errText(e)}`)
      return false
    }
  }

  try {
    await invoke('lcsc_login')
    toast.success('立创登录成功')
    return true
  } catch (e) {
    const msg = errText(e)
    if (!msg.includes('已取消登录')) toast.error(`登录失败：${msg}`)
    return false
  }
}

/** 引导用户登录立创并保存 Cookie（带确认弹框，供查询遇到 302 时使用） */
async function ensureLcscLogin(): Promise<boolean> {
  if (loginTask) return loginTask

  loginTask = (async () => {
    const ok = await confirm({
      title: '需要登录立创商城',
      content: isMobile
        ? '立创商城查询需要登录后才能使用。请先在浏览器登录立创，再复制请求头中的 Cookie 完整内容粘贴到此处。'
        : '立创商城查询需要登录后才能使用。将打开立创登录窗口，登录成功后自动保存登录状态。',
      confirmText: isMobile ? '粘贴 Cookie' : '去登录',
      cancelText: '取消',
    })
    if (!ok) return false
    return doLcscLogin()
  })().finally(() => {
    loginTask = null
  })

  return loginTask
}

/** 设置页主动登录（无确认弹框） */
export function lcscLoginInteractive(): Promise<boolean> {
  if (loginTask) return loginTask
  loginTask = doLcscLogin().finally(() => {
    loginTask = null
  })
  return loginTask
}

/** 读取已保存的立创 Cookie（未配置返回空字符串） */
export async function lcscGetSavedCookie(): Promise<string> {
  return (await invoke<string | null>('lcsc_get_cookie')) ?? ''
}

/** 保存手动粘贴的 Cookie（校验登录字段） */
export async function lcscSaveCookie(cookie: string): Promise<void> {
  await invoke('lcsc_save_cookie', { cookie })
}

/** 清空已保存的立创 Cookie */
export async function lcscClearCookie(): Promise<void> {
  await invoke('lcsc_clear_cookie')
}

/** 批量匹配前检查立创登录态：Cookie 缺失或失效时先引导登录，登录成功返回 true */
export async function ensureLcscReady(): Promise<boolean> {
  let valid = false
  try {
    valid = await invoke<boolean>('lcsc_check_cookie')
  } catch {
    valid = false
  }
  lastLcscRequestAt = Date.now()
  if (valid) return true

  const ok = await ensureLcscLogin()
  if (!ok) return false
  try {
    return await invoke<boolean>('lcsc_check_cookie')
  } catch {
    return false
  } finally {
    lastLcscRequestAt = Date.now()
  }
}

/** 立创查询节流：距上一次联网请求不足间隔时等待，避免批量匹配触发立创限流（302） */
let lastLcscRequestAt = 0
async function throttleLcscRequest() {
  const intervalMs = getLcscIntervalSec() * 1000
  const wait = lastLcscRequestAt + intervalMs - Date.now()
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
  lastLcscRequestAt = Date.now()
}

/** 调用立创查询命令；遇到未登录/登录失效时引导登录并自动重试一次 */
async function invokeLcsc<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args)
  } catch (e) {
    if (!errText(e).includes(AUTH_REQUIRED_MARK)) throw e
  }

  const loggedIn = await ensureLcscLogin()
  if (!loggedIn) throw new Error('需要登录立创商城后才能查询')

  try {
    return await invoke<T>(cmd, args)
  } catch (e) {
    if (errText(e).includes(AUTH_REQUIRED_MARK)) {
      throw new Error('立创登录未生效或已失效，请重新登录')
    }
    throw e
  }
}

/**
 * 按立创编号查询物料详情。
 * 读取顺序：内存缓存 → 本地 SQLite 缓存（未过期）→ 联网请求立创。
 * 失败时抛出异常，调用方需降级处理（回退手动补建），不要阻塞主流程。
 */
export interface LcscRequestOptions {
  /** 是否按设置里的频率限制节流（批量匹配等连续请求场景开启） */
  throttle?: boolean
}

export async function lcscLookup(
  partNo: string,
  options: LcscRequestOptions = {},
): Promise<LcscComponent> {
  const key = partNo.trim().toUpperCase()
  if (!key) throw new Error('立创编号为空')

  const mem = lookupCache.get(key)
  if (mem) return ensureFiles(mem)

  const cached = await lcscCacheGet<LcscComponent>('lookup', key, TTL_QUERY)
  if (cached) {
    lookupCache.set(key, cached)
    return ensureFiles(cached)
  }

  if (options.throttle) await throttleLcscRequest()
  const d = await invokeLcsc<LcscComponent>('lcsc_lookup', { partNo: key })
  lookupCache.set(key, d)
  void lcscCacheSet('lookup', key, d)
  return ensureFiles(d)
}

/**
 * 按型号/关键词搜索立创商城，返回候选列表（编号或型号精确匹配者排前）。
 * 读取顺序同 lcscLookup；失败时抛异常。
 */
export async function lcscSearch(
  keyword: string,
  limit = 20,
  options: LcscRequestOptions = {},
): Promise<LcscHit[]> {
  const key = keyword.trim().toUpperCase()
  if (!key) return []
  // 条数影响结果集，与关键词一起作为缓存键
  const ck = `${key}|${limit}`

  const mem = searchCache.get(ck)
  if (mem) return mem.map(ensureFiles)

  const cached = await lcscCacheGet<LcscHit[]>('search', ck, TTL_QUERY)
  if (cached) {
    searchCache.set(ck, cached)
    return cached.map(ensureFiles)
  }

  if (options.throttle) await throttleLcscRequest()
  const r = await invokeLcsc<LcscHit[]>('lcsc_search', { keyword: key, limit })
  searchCache.set(ck, r)
  void lcscCacheSet('search', ck, r)
  return r.map(ensureFiles)
}

/**
 * 批量按立创编号查询（每批最多 4 个，编号用空格拼在 k 参数里一次查回）。
 * 返回 编号→结果 映射，并把每个编号的命中与详情分别写入本地缓存，后续单查可直接命中。
 */
export async function lcscBatchLookup(
  codes: string[],
  options: LcscRequestOptions = {},
): Promise<Map<string, LcscBatchItem>> {
  const keys = Array.from(new Set(
    codes.map(c => (c || '').trim().toUpperCase()).filter(isLcscCode),
  ))
  const result = new Map<string, LcscBatchItem>()
  if (!keys.length) return result

  if (options.throttle) await throttleLcscRequest()
  const items = await invokeLcsc<LcscBatchItem[]>('lcsc_batch_lookup', { codes: keys })
  for (const raw of items) {
    const code = (raw.part_no || '').trim().toUpperCase()
    if (!code) continue
    const item: LcscBatchItem = {
      part_no: code,
      hit: ensureFiles(raw.hit),
      component: ensureFiles(raw.component),
    }
    result.set(code, item)
    // 按单个编号落缓存：详情 + 该编号的搜索命中
    lookupCache.set(code, item.component)
    void lcscCacheSet('lookup', code, item.component)
    const searchKey = `${code}|20`
    const hits = [item.hit]
    searchCache.set(searchKey, hits)
    void lcscCacheSet('search', searchKey, hits)
  }
  return result
}

/** 仅查缓存（不联网）：按编号取已缓存的搜索命中与物料详情，未缓存返回 null */
export async function lcscCachedByCode(
  partNo: string,
): Promise<{ hit: LcscHit; component: LcscComponent } | null> {
  const key = (partNo || '').trim().toUpperCase()
  if (!key) return null

  const searchKey = `${key}|20`
  let hits = searchCache.get(searchKey)
  if (!hits) {
    const cachedHits = await lcscCacheGet<LcscHit[]>('search', searchKey, TTL_QUERY)
    if (cachedHits?.length) {
      searchCache.set(searchKey, cachedHits)
      hits = cachedHits
    }
  }
  if (!hits?.length) return null
  // 只认编号精确命中的那条，避免把别的商品当成该编号结果
  const hit = hits.find(h => (h.part_no || '').trim().toUpperCase() === key)
  if (!hit) return null

  let component = lookupCache.get(key)
  if (!component) {
    const cached = await lcscCacheGet<LcscComponent>('lookup', key, TTL_QUERY)
    if (cached) {
      lookupCache.set(key, cached)
      component = cached
    }
  }
  if (!component) return null
  return { hit: ensureFiles(hit), component: ensureFiles(component) }
}

/** 兼容旧缓存：早期抓取的数据没有 files 字段，补齐为空数组 */
function ensureFiles<T extends { files?: LcscFile[] }>(d: T): T {
  if (!Array.isArray(d.files)) (d as T & { files: LcscFile[] }).files = []
  return d
}

/** 附件类型的中文名（展示与名称兜底用） */
export function lcscFileTypeLabel(t: string | null | undefined): string {
  switch (t) {
    case 'pdf_property': return '数据手册'
    case 'certification_data_property': return '认证资料'
    case 'industry_information': return '行业资讯'
    default: return '附件'
  }
}

/** 附件展示名：优先文件名，空名（如 wj221811）按类型兜底 */
export function lcscFileDisplayName(f: Pick<LcscFile, 'name' | 'file_type'>): string {
  const n = (f.name || '').trim()
  return n || lcscFileTypeLabel(f.file_type)
}

/**
 * 附件展示名（含类型前缀）：「(数据手册)xxx.pdf」。
 * 类型并入名称后，任何只展示文件名的位置（如物料详情附件列表）也能看出附件类型。
 * 幂等：已带该前缀、或名称本身即类型名（立创空名兜底）时不重复添加。
 * 手工新增（file_type 为 manual / 空）不加前缀，保持原名。
 */
export function lcscFileTaggedName(name: string, fileType: string | null | undefined): string {
  if (!fileType || fileType === 'manual') return (name || '').trim()
  const tag = lcscFileTypeLabel(fileType)
  const n = (name || '').trim()
  if (!n) return `(${tag})`
  if (n.startsWith(`(${tag})`)) return n
  if (n === tag) return `(${tag})`
  return `(${tag})${n}`
}

/** 主手册：数据手册优先，无则取第一个文件 */
export function lcscMainFile(files: LcscFile[] | null | undefined): LcscFile | null {
  return files?.find(f => f.file_type === 'pdf_property') ?? files?.[0] ?? null
}

/** 附件行载荷：写入物料后逐条入库 material_files */
export function lcscFileSeeds(files: LcscFile[] | null | undefined, offset = 0) {
  return (files || []).map((f, i) => ({
    name: lcscFileDisplayName(f),
    url: f.url,
    file_type: f.file_type,
    source: 'lcsc',
    sort_order: offset + i,
  }))
}

/** 是否为合法立创编号（C + 数字），用于决定是否显示「查立创」入口 */
export function isLcscCode(partNo: string): boolean {
  const s = (partNo || '').trim().toUpperCase()
  return s.length >= 2 && s.startsWith('C') && /^\d+$/.test(s.slice(1))
}

/**
 * 下载立创图片到本地 resource 目录，返回相对路径（如 images/lcsc/xxx.png）。
 * 同一图片 URL 已下载过则直接复用本地路径，不重复下载。
 * 失败抛异常，调用方降级（图片缺失不影响物料保存）。
 */
export async function lcscFetchImage(url: string): Promise<string> {
  const cached = await lcscCacheGet<string>('image', url, TTL_IMAGE)
  if (cached) return cached
  const rel = await invoke<string>('lcsc_fetch_image', { url })
  void lcscCacheSet('image', url, rel)
  return rel
}
