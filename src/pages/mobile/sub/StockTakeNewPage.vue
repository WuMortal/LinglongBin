<template>
  <SubPage title="新建盘点">
    <div class="mpage">
      <!-- 名称 -->
      <div class="field-card">
        <label class="f-label">盘点单名称</label>
        <input v-model="name" class="f-input" placeholder="如：2026-10 全库盘点" />
      </div>

      <div class="sec-head">
        <h3>盘点明细（{{ picked.length }}）</h3>
        <button class="add-btn" @click="openPicker">
          <Plus :size="14" style="display: inline-flex; flex-shrink: 0" />添加物料
        </button>
      </div>

      <p v-if="err" class="error">{{ err }}</p>

      <article v-for="m in picked" :key="m.id" class="icard" :class="{ changed: diffOf(m) !== 0 }">
        <div class="i-head">
          <div class="i-name">
            <button type="button" class="i-title" @click="detailId = m.id">{{ m.name }}</button>
            <p class="i-sub">
              <span v-if="m.categories?.name" class="i-cat">{{ m.categories.name }}</span>
              <span class="i-pill" :class="diffCls(m)">{{ diffText(m) }}</span>
            </p>
          </div>
          <button class="i-del" @click="removeRow(m)">
            <Trash2 :size="14" style="display: inline-flex; flex-shrink: 0" />删除
          </button>
        </div>

        <dl class="i-attrs">
          <div><dt>型号</dt><dd>{{ m.model || '—' }}</dd></div>
          <div><dt>封装</dt><dd>{{ m.package || '—' }}</dd></div>
          <div><dt>品牌</dt><dd>{{ m.brand || '—' }}</dd></div>
          <div><dt>商品编号</dt><dd class="mono">{{ m.part_no || '—' }}</dd></div>
        </dl>

        <div class="i-qty">
          <div class="i-field">
            <span>实盘</span>
            <NumberStepper v-model="actualMap[m.id]" :min="0" />
          </div>
          <div class="i-field">
            <span>账面</span>
            <div class="stock-box">{{ m.qty }}</div>
          </div>
        </div>
      </article>

      <div v-if="!picked.length" class="empty">
        <div class="empty-ico"><ClipboardCheck :size="40" style="display: inline-flex; flex-shrink: 0" /></div>
        <h3>还没有物料</h3>
        <p>点「添加物料」从物料库挑选要盘点的项</p>
      </div>
    </div>

    <!-- 底部固定提交栏：与新建 BOM / 待采单一致（取消 + 主色提交） -->
    <div class="footbar">
      <div class="sum">
        <span>已选 <b>{{ picked.length }}</b> 项</span>
        <span class="diff-sum">差异 <b :class="{ plus: diffCount > 0, minus: diffCount < 0 }">{{ diffCount }}</b> 项</span>
      </div>
      <button class="fb-btn ghost" @click="router.back()">取消</button>
      <button class="fb-btn primary" :disabled="submitting" @click="submit">
        <span v-if="submitting" class="spinner-sm" />{{ submitting ? '提交中…' : '提交盘点' }}
      </button>
    </div>

    <!-- 添加物料：与 BOM / 待采单同款移动端搜索抽屉 -->
    <MaterialPickerSheet v-model:open="pickerOpen" @select="onPick" />

    <!-- 物料详情：点击物料名称弹出只读抽屉 -->
    <Teleport to="body">
      <Transition name="detail">
        <div v-if="detailId" class="detail-mask" @click="detailId = null">
          <div class="detail-sheet" @click.stop>
            <div class="sheet-head">
              <span class="grab" />
              <button class="sheet-x" type="button" @click="detailId = null">
                <X :size="18" style="display: inline-flex; flex-shrink: 0" />
              </button>
            </div>
            <MaterialDetail :id="detailId" readonly @close="detailId = null" />
          </div>
        </div>
      </Transition>
    </Teleport>
  </SubPage>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRouter } from 'vue-router'
import { ClipboardCheck, Plus, Trash2, X } from 'lucide-vue-next'
import SubPage from '../../../components/mobile/SubPage.vue'
import NumberStepper from '../../../components/mobile/NumberStepper.vue'
import MaterialPickerSheet from '../../../components/mobile/MaterialPickerSheet.vue'
import MaterialDetail from '../MaterialDetail.vue'
import { createStocktake, getOwnerId } from '../../../lib/db'
import { withAuthRetry } from '../../../lib/authRetry'
import { useToast } from '../../../composables/toast'
import { useStockData } from '../../../composables/useStockData'
import type { MaterialRow, StockTakeItem } from '../../../lib/types'

/**
 * 移动端新建盘点：与新建 BOM 同款交互 —— 默认空列表，点「添加物料」从物料抽屉挑选项，
 * 逐项录入实盘数量后提交（差异在 db 层自动入账为盘盈/盘亏单）。
 * 与桌面 StockTake 的差异（见 demo/MOBILE_STOCK_PLAN.md）：
 * - 桌面 640px 居中弹窗 → 独立路由页 + 底部固定提交栏
 * - 桌面默认列出全部物料 → 移动端主动挑选，避免一次渲染全库
 * - 提交后补 refreshList/refreshSummary/refreshLogs（桌面没做，KPI 会滞后）
 */
const router = useRouter()
const toast = useToast()
const { refreshList, refreshSummary, refreshLogs } = useStockData()

const pad = (n: number) => String(n).padStart(2, '0')
const today = new Date()
const name = ref(`盘点 ${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`)

/** 已挑选的物料（实盘数量默认回填账面数） */
const picked = ref<MaterialRow[]>([])
const actualMap = ref<Record<string, number>>({})
const submitting = ref(false)
const err = ref('')
const pickerOpen = ref(false)
/** 查看物料详情的物料 id（null = 抽屉关闭） */
const detailId = ref<string | null>(null)

function openPicker() { pickerOpen.value = true }

function onPick(m: MaterialRow) {
  if (!m?.id) return
  if (picked.value.some(x => x.id === m.id)) {
    toast.error('该物料已在盘点清单中')
    return
  }
  picked.value.push(m)
  actualMap.value[m.id] = m.qty
  err.value = ''
}

function removeRow(m: MaterialRow) {
  picked.value = picked.value.filter(x => x.id !== m.id)
}

function diffOf(m: MaterialRow) {
  const actual = actualMap.value[m.id] ?? m.qty
  return actual - m.qty
}
const diffCount = computed(() => picked.value.filter(m => diffOf(m) !== 0).length)

/** 与 BOM 明细卡同款状态胶囊：盘盈 / 盘亏 / 无差异 */
function diffText(m: MaterialRow) {
  const d = diffOf(m)
  if (!d) return '无差异'
  return d > 0 ? `盘盈 +${d}` : `盘亏 ${d}`
}
function diffCls(m: MaterialRow) {
  const d = diffOf(m)
  return d > 0 ? 'ok' : d < 0 ? 'bad' : ''
}

async function submit() {
  if (!name.value.trim()) { err.value = '请填写盘点单名称'; return }
  if (!picked.value.length) { err.value = '请先添加要盘点的物料'; return }
  submitting.value = true
  err.value = ''
  try {
    const owner = await getOwnerId()
    const now = new Date().toISOString()
    const takeId = crypto.randomUUID()
    const items: StockTakeItem[] = picked.value.map(m => {
      const raw = actualMap.value[m.id]
      const actual = raw == null || Number.isNaN(raw) ? m.qty : Number(raw)
      return {
        id: crypto.randomUUID(),
        take_id: takeId,
        material_id: m.id,
        material_name: m.name,
        book_qty: m.qty,
        actual_qty: actual,
        diff: actual - m.qty,
        created_at: now,
      }
    })
    await withAuthRetry(() => createStocktake({
      id: takeId, owner, name: name.value.trim(), note: null, status: 'done', created_at: now,
    }, items))
    // db 层已把差异拆成盘盈/盘亏两张单，这里必须刷共享数据，否则首页 KPI 是旧值
    await Promise.all([refreshList(), refreshSummary(), refreshLogs()])
    toast.success(`盘点已提交，差异 ${diffCount.value} 项`)
    router.back()
  } catch (e: unknown) {
    err.value = '提交失败：' + ((e as Error).message || e)
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.mpage {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 100%;
  padding-bottom: calc(84px + env(safe-area-inset-bottom));
}

/* ===== 名称 ===== */
.field-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--r-xl);
}

.f-label {
  font-size: var(--fs-xs);
  color: var(--c-text-2);
  font-weight: 500;
}

.f-input {
  height: 38px;
  padding: 0 10px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-glass);
  color: var(--c-text);
  font-family: inherit;
  font-size: var(--fs-sm);
}

.f-input:focus {
  outline: none;
  border-color: var(--c-primary);
}

/* ===== 吸顶筛选 ===== */
/* ===== 明细区标题（与 BOM 一致） ===== */
.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.sec-head h3 {
  margin: 0;
  font-size: var(--fs-md);
  font-weight: 600;
}

.add-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-surface);
  color: var(--c-primary);
  font-family: inherit;
  font-size: var(--fs-xs);
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

/* ===== 物料卡（与 BOM 明细卡同款） ===== */
.icard {
  padding: 12px 14px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--r-xl);
  transition: border-color var(--motion-fast);
}

.icard.changed {
  border-color: var(--c-primary);
}

.i-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.i-name {
  flex: 1;
  min-width: 0;
}

.i-title {
  display: block;
  max-width: 100%;
  margin: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--c-text);
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.i-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 3px 0 0;
  min-width: 0;
  font-size: var(--fs-xs);
  color: var(--c-text-3);
}

.i-cat {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.i-pill {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.5;
}

.i-pill.ok {
  background: rgba(52, 218, 191, 0.12);
  color: var(--c-accent);
}

.i-pill.bad {
  background: rgba(255, 92, 114, 0.14);
  color: var(--c-danger);
}

.i-attrs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 10px;
  margin: 10px 0 0;
  padding: 10px 0 0;
  border-top: 1px dashed var(--c-border-hairline);
}

.i-attrs > div {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.i-attrs dt {
  flex-shrink: 0;
  font-size: var(--fs-xs);
  color: var(--c-text-3);
}

.i-attrs dd {
  margin: 0;
  min-width: 0;
  font-size: var(--fs-xs);
  color: var(--c-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 实盘 / 账面：标签与控件同行 */
.i-qty {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
}

.i-field {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.i-field > span {
  flex-shrink: 0;
  font-size: var(--fs-xs);
  line-height: 1.2;
  color: var(--c-text-3);
  white-space: nowrap;
}

.stock-box {
  height: 28px;
  display: flex;
  align-items: center;
  padding: 0 10px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-bg-2);
  color: var(--c-text-2);
  font-size: var(--fs-sm);
  font-variant-numeric: tabular-nums;
}

.i-del {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-surface);
  color: var(--c-danger);
  font-family: inherit;
  font-size: var(--fs-xs);
  font-weight: 500;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

/* ===== 底部提交栏 ===== */
.footbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
  background: var(--c-glass-strong);
  backdrop-filter: blur(24px) saturate(160%);
  -webkit-backdrop-filter: blur(24px) saturate(160%);
  border-top: 1px solid var(--c-border-hairline);
}

.sum {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--fs-xs);
  color: var(--c-text-2);
}

.sum b {
  color: var(--c-text);
  font-variant-numeric: tabular-nums;
}

.sum .diff-sum b.plus {
  color: var(--c-accent);
}

.sum .diff-sum b.minus {
  color: var(--c-danger);
}

.fb-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 44px;
  padding: 0 18px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-surface);
  color: var(--c-text-2);
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.fb-btn.primary {
  border-color: transparent;
  background: var(--c-primary);
  color: #fff;
  font-weight: 700;
}

.fb-btn:active:not(:disabled) {
  transform: scale(0.98);
}

.fb-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* ===== 状态 ===== */
.empty {
  flex: 1;
  min-height: 46vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 0;
  text-align: center;
}

.empty-ico {
  color: var(--c-text-3);
}

.empty h3 {
  margin: 6px 0 0;
  font-size: var(--fs-md);
  font-weight: 600;
}

.empty p {
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--c-text-3);
}

.error {
  margin: 0;
  padding: 4px 2px;
  font-size: var(--fs-sm);
  color: var(--c-danger);
}

.spinner-sm {
  width: 16px;
  height: 16px;
  border: 2px solid var(--c-border);
  border-top-color: var(--c-primary);
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

/* ===== 物料详情抽屉（与 BOM 编辑页同款） ===== */
.detail-mask {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.detail-sheet {
  width: 100%;
  max-width: 560px;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  background: var(--c-elevated);
  border-radius: var(--r-2xl) var(--r-2xl) 0 0;
  border-top: 1px solid var(--c-border-hairline);
  box-shadow: var(--shadow-pop);
  overflow: hidden;
  padding: 0px 6px;
}

.sheet-head {
  position: relative;
  flex-shrink: 0;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.grab {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: var(--c-border-strong);
}

.sheet-x {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--c-text-3);
  border-radius: var(--r-sm);
  display: grid;
  place-items: center;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.sheet-x:active {
  background: var(--c-glass);
  color: var(--c-text);
}

.detail-sheet :deep(.mpage) {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.detail-enter-active,
.detail-leave-active {
  transition: opacity 200ms ease;
}

.detail-enter-active .detail-sheet,
.detail-leave-active .detail-sheet {
  transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.detail-enter-from,
.detail-leave-to {
  opacity: 0;
}

.detail-enter-from .detail-sheet,
.detail-leave-to .detail-sheet {
  transform: translateY(100%);
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
