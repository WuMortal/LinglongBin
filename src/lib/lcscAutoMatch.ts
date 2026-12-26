// 一键匹配立创：批量为「未绑定」行查立创、自动挑最佳命中并生成待创建草稿。
// 串行执行（避免短时间大量请求被限流），逐条回调进度供 ProgressOverlay 展示。
import {
  ensureLcscReady,
  lcscBatchLookup,
  lcscCachedByCode,
  isLcscCode,
  lcscLookup,
  lcscSearch,
  type LcscComponent,
  type LcscHit,
} from './lcscApi'
import { buildDraftFromLcsc } from './lcscDraft'
import type { Category, MaterialDraft } from './types'

export interface LcscMatchInput {
  /** 搜索关键词（型号优先，其次是名称/参数值） */
  keyword: string
  /** 商品编码：为立创编号时参与精确比对 */
  partNo?: string | null
}

export type LcscMatchStatus = 'ok' | 'no-keyword' | 'no-hit' | 'error'

export interface LcscMatchOutcome {
  status: LcscMatchStatus
  /** 待创建草稿（status === 'ok' 时有值） */
  draft?: MaterialDraft
  /** 立创详情：存到行上，供后续「编辑」直接回填表单，无需重新查 */
  lcsc?: LcscComponent
  hit?: LcscHit
  price?: number | null
  message?: string
}

export interface LcscMatchProgress {
  done: number
  total: number
  /** 当前正在处理的关键词 */
  keyword: string
}

/** 归一化：去空白 + 大写，便于型号/编号比对 */
function norm(s: string | null | undefined): string {
  return (s || '').replace(/\s+/g, '').toUpperCase()
}

/**
 * 从搜索结果里挑最佳命中。
 * 优先级：型号精确 > 编码精确 > 型号/名称包含 > 有现货的首个 > 首个。
 */
export function pickBestHit(
  hits: LcscHit[],
  keyword: string,
  partNo?: string | null,
): LcscHit | null {
  if (!hits.length) return null
  const kw = norm(keyword)
  const pn = partNo ? norm(partNo) : ''

  const exactModel = hits.find(h => norm(h.model) === kw)
  if (exactModel) return exactModel

  if (pn) {
    const exactPn = hits.find(h => norm(h.part_no) === pn)
    if (exactPn) return exactPn
  }

  const contains = hits.find(h => norm(h.model).includes(kw) || norm(h.name).includes(kw))
  if (contains) return contains

  return hits.find(h => (h.stock ?? 0) > 0) ?? hits[0]
}

export interface LcscMatchOptions {
  /** 按行上的立创编号批量查询（每批 4 个），命中直接用批量结果，未命中的再单查 */
  batchByCode?: boolean
}

/**
 * 批量匹配立创。单项失败不影响其余行，失败原因写在 outcome 里由调用方汇总提示。
 */
export async function matchLcscBatch(
  inputs: LcscMatchInput[],
  categories: Category[],
  onProgress?: (p: LcscMatchProgress) => void,
  options: LcscMatchOptions = {},
): Promise<LcscMatchOutcome[]> {
  const total = inputs.length
  const out: LcscMatchOutcome[] = []

  // 进度按「已完成行数」推进：批量阶段查回的行与单行阶段处理完的行都计入，保证只增不减
  const finished = new Array<boolean>(total).fill(false)
  let doneCount = 0
  const markDone = (idx: number) => {
    if (idx >= 0 && idx < total && !finished[idx]) {
      finished[idx] = true
      doneCount++
    }
  }
  const report = (keyword: string) => onProgress?.({ done: doneCount, total, keyword })

  // 批量匹配前先确认立创登录态有效；无效则先引导登录，避免匹配到一半被 302 中断
  if (total > 0) {
    report('检查立创登录状态…')
    const ready = await ensureLcscReady()
    if (!ready) {
      const message = '需要登录立创商城后才能查询'
      onProgress?.({ done: total, total, keyword: '' })
      return inputs.map(() => ({ status: 'error' as const, message }))
    }
  }

  // 按编号批量查（订单导入）：把未缓存的 C 编号按 4 个一批查回，结果按单个编号写入本地缓存
  if (options.batchByCode && total > 0) {
    const codes = Array.from(new Set(
      inputs
        .map(x => (x.partNo || '').trim().toUpperCase())
        .filter(isLcscCode),
    ))
    // 每个编号对应的行下标，批量查回后据此推进进度
    const rowsByCode = new Map<string, number[]>()
    inputs.forEach((x, idx) => {
      const c = (x.partNo || '').trim().toUpperCase()
      if (!isLcscCode(c)) return
      const list = rowsByCode.get(c)
      if (list) list.push(idx)
      else rowsByCode.set(c, [idx])
    })
    const pending: string[] = []
    for (const c of codes) {
      if (!(await lcscCachedByCode(c))) pending.push(c)
    }
    for (let i = 0; i < pending.length; i += 4) {
      const chunk = pending.slice(i, i + 4)
      report(`批量查询 ${chunk.join(' / ')}`)
      try {
        const got = await lcscBatchLookup(chunk, { throttle: true })
        // 本批已查回的编号：对应行直接计入进度（后续单行循环命中缓存，不再联网）
        for (const c of chunk) {
          if (!got.has(c)) continue
          for (const idx of rowsByCode.get(c) || []) markDone(idx)
        }
      } catch (e: unknown) {
        const message = (e as Error).message || String(e)
        if (message.includes('需要登录立创') || message.includes('立创登录未生效')) {
          onProgress?.({ done: total, total, keyword: '' })
          return inputs.map(() => ({ status: 'error' as const, message }))
        }
        // 其它批量失败（个别编号无效 / 网络异常等）：不阻塞，未命中的行走单查兜底
        console.warn('[lcsc] 批量查询失败:', e)
      }
    }
    if (pending.length) report('')
  }

  for (let i = 0; i < inputs.length; i++) {
    const kw = (inputs[i].keyword || '').trim()
    report(kw || '—')

    try {
      // 批量查已命中（或本地缓存已有）：直接生成草稿，不再单查
      if (options.batchByCode) {
        const code = (inputs[i].partNo || '').trim().toUpperCase()
        if (isLcscCode(code)) {
          const cached = await lcscCachedByCode(code)
          if (cached) {
            try {
              const draft = await buildDraftFromLcsc(cached.component, categories, {
                price: cached.hit.price,
              })
              out.push({
                status: 'ok',
                draft,
                lcsc: cached.component,
                hit: cached.hit,
                price: cached.hit.price,
              })
              continue
            } catch (e: unknown) {
              console.warn('[lcsc] 批量结果生成草稿失败，改用单查:', e)
            }
          }
        }
      }

      if (!kw) { out.push({ status: 'no-keyword' }); continue }

      try {
        const hits = await lcscSearch(kw, 20, { throttle: true })
        const hit = pickBestHit(hits, kw, inputs[i].partNo)
        if (!hit) { out.push({ status: 'no-hit' }); continue }

        const lcsc = await lcscLookup(hit.part_no, { throttle: true })
        const draft = await buildDraftFromLcsc(lcsc, categories, { price: hit.price })
        out.push({ status: 'ok', draft, lcsc, hit, price: hit.price })
      } catch (e: unknown) {
        const message = (e as Error).message || String(e)
        out.push({ status: 'error', message })
        // 未登录/登录失效：后续行必然同样失败，直接中止避免连续弹框
        if (message.includes('需要登录立创') || message.includes('立创登录未生效')) {
          for (let j = i + 1; j < total; j++) out.push({ status: 'error', message })
          break
        }
      }
    } finally {
      markDone(i)
    }
  }

  onProgress?.({ done: total, total, keyword: '' })
  return out
}
