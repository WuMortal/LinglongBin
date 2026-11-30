<template>
  <SubPage :title="mode === 'new' ? '新建待采单' : (readonly ? '待采单详情' : '编辑待采单')">
    <div ref="pageEl" class="mpage">
      <p v-if="error" class="error">{{ error }}</p>

      <!-- 基本信息 -->
      <div class="card">
        <label class="f-label">名称 <i class="req">*</i></label>
        <input v-model="name" class="f-input" :readonly="readonly" placeholder="如：10 月补货" />
        <label class="f-label mt">采购原因</label>
        <textarea v-model="note" class="f-area" rows="2" :readonly="readonly"
          placeholder="备注这批采购的用途 / 来源" />
      </div>

      <!-- 明细 -->
      <div class="sec-head">
        <h3>采购明细（{{ rows.length }}）</h3>
        <button v-if="!readonly" class="add-btn" @click="openPicker(null)">
          <Plus :size="14" style="display: inline-flex; flex-shrink: 0" />添加物料
        </button>
      </div>

      <div v-if="loading" class="hint"><div class="spinner-lg" /></div>

      <template v-else>
        <article v-for="r in rows" :key="r.key" class="icard">
          <div class="i-head">
            <div class="i-name">
              <button v-if="r.material_id" type="button" class="i-title" @click="detailId = r.material_id">
                {{ r.name }}
              </button>
              <h4 v-else>{{ r.name || '未选择物料' }}</h4>
              <p class="i-sub">
                <span v-if="r.category" class="i-cat">{{ r.category }}</span>
                <span v-if="r.material_id" class="i-pill" :class="lackOf(r) > 0 ? 'warn' : 'ok'">
                  {{ lackOf(r) > 0 ? `缺 ${lackOf(r)}` : '库存充足' }}
                </span>
              </p>
            </div>
            <button v-if="!readonly" class="i-bind" @click="openPicker(r.key)">
              <Search :size="13" style="display: inline-flex; flex-shrink: 0" />
              {{ r.material_id ? '更换' : '匹配物料' }}
            </button>
          </div>

          <dl v-if="r.material_id" class="i-attrs">
            <div><dt>型号</dt><dd>{{ r.model || '—' }}</dd></div>
            <div><dt>封装</dt><dd>{{ r.pkg || '—' }}</dd></div>
            <div><dt>品牌</dt><dd>{{ r.brand || '—' }}</dd></div>
            <div><dt>商品编号</dt><dd class="mono">{{ r.part_no || '—' }}</dd></div>
          </dl>

          <div class="i-qty">
            <div class="i-field">
              <span>数量</span>
              <NumberStepper v-model="r.qty" :min="1" />
            </div>
            <div class="i-field">
              <span>当前库存</span>
              <div class="stock-box" :class="{ bad: lackOf(r) > 0 }">
                {{ r.material_id ? (r.stock_qty ?? 0) : '—' }}
              </div>
            </div>
            <button v-if="!readonly" class="i-del" @click="removeRow(r)">
              <Trash2 :size="14" style="display: inline-flex; flex-shrink: 0" />删除
            </button>
          </div>

          <div class="i-note">
            <input v-model="r.note" :readonly="readonly" placeholder="备注：位号 / 来源" />
            <button class="i-done" :class="{ on: r.done }" :disabled="readonly" @click="toggleDone(r)">
              {{ r.done ? '已采购' : '待采购' }}
            </button>
          </div>
        </article>

        <div v-if="!rows.length" class="empty">
          <p>还没有明细，点「添加物料」开始</p>
        </div>
      </template>
    </div>

    <!-- 底部操作栏（新建态与 BOM 一致：取消 + 主色保存） -->
    <div class="footbar">
      <button v-if="!readonly" class="fb-btn ghost" @click="router.back()">取消</button>
      <button v-if="!readonly" class="fb-btn" :class="mode === 'new' ? 'primary' : 'ghost'" :disabled="saving"
        @click="save">
        <span v-if="saving" class="spinner-sm" />{{ saving ? '保存中…' : '保存' }}
      </button>
      <button v-if="mode !== 'new' && !readonly" class="fb-btn primary" :disabled="completing" @click="complete">
        <span v-if="completing" class="spinner-sm" />{{ completing ? '入库中…' : '完成采购' }}
      </button>
      <button v-if="mode !== 'new' && !readonly" class="fb-btn danger" @click="askDelete">删除</button>
    </div>

    <!-- 选择物料：与 BOM 同款移动端搜索抽屉 -->
    <MaterialPickerSheet v-model:open="pickerOpen" @select="onPick" />

    <!-- 物料详情：点击物料名称弹出只读抽屉（与 BOM / 扫码入库同款） -->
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
import { ref, computed, nextTick, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus, Search, Trash2, X } from 'lucide-vue-next'
import SubPage from '../../../components/mobile/SubPage.vue'
import NumberStepper from '../../../components/mobile/NumberStepper.vue'
import MaterialPickerSheet from '../../../components/mobile/MaterialPickerSheet.vue'
import MaterialDetail from '../MaterialDetail.vue'
import {
  createPurchaseOrder, updatePurchaseOrder, deletePurchaseOrder,
  createPurchaseItems, listPurchaseItems, updatePurchaseItem, deletePurchaseItem,
  getOwnerId, stockInOrder,
} from '../../../lib/db'
import { withAuthRetry } from '../../../lib/authRetry'
import { confirm } from '../../../composables/confirm'
import { useToast } from '../../../composables/toast'
import { useStockData } from '../../../composables/useStockData'
import type { MaterialRow, PurchaseItem } from '../../../lib/types'

/**
 * 移动端待采单详情 / 新建 / 查看（三态由路由决定）：
 * - /m/stock/purchase/new → 新建草稿，保存时才建单
 * - /m/stock/purchase/:id → 编辑（pending）/ 只读（done）
 * 与桌面 StockPurchase 的差异（见 demo/MOBILE_STOCK_PLAN.md）：
 * - 三态抽屉 + 6 列明细表 → 独立路由页 + 明细卡片流
 * - 状态 pill 点击即落库（桌面同款 toggleRowDone 语义）
 */
const route = useRoute()
const router = useRouter()
const toast = useToast()
const { comps, summaryMap, sumOf, refreshList, refreshSummary, refreshLogs } = useStockData()

/** 明细草稿行 */
interface DraftRow {
  key: string
  id?: string
  material_id: string | null
  name: string
  model: string | null
  category: string
  pkg: string | null
  brand: string | null
  part_no: string | null
  qty: number
  note: string
  done: boolean
  stock_qty: number | null
}

const orderId = computed(() => (route.params.id === 'new' ? null : String(route.params.id || '')))
const mode = computed<'new' | 'edit'>(() => (orderId.value ? 'edit' : 'new'))
const readonly = ref(false)

const name = ref('')
const note = ref('')
const rows = ref<DraftRow[]>([])
const loading = ref(false)
const saving = ref(false)
const completing = ref(false)
const error = ref('')

const pickerOpen = ref(false)
const pickKey = ref<string | null>(null)
/** 查看物料详情的物料 id（null = 抽屉关闭） */
const detailId = ref<string | null>(null)

let seed = 0
function newRow(): DraftRow {
  return {
    key: `r${Date.now()}_${seed++}`,
    material_id: null, name: '', model: null, category: '', pkg: null, brand: null, part_no: null,
    qty: 1, note: '', done: false, stock_qty: null,
  }
}

/** 选物料：null = 新增一行（选完直接追加），否则替换该行物料（与 BOM 编辑同款交互） */
function openPicker(key: string | null) {
  pickKey.value = key
  pickerOpen.value = true
}

function onPick(m: MaterialRow) {
  if (!m?.id) return
  const fill = (r: DraftRow) => {
    r.material_id = m.id
    r.name = m.name
    r.model = m.model ?? null
    r.stock_qty = m.qty
    r.category = m.categories?.name ?? ''
    r.pkg = m.package ?? null
    r.brand = m.brand ?? null
    r.part_no = m.part_no ?? null
  }
  const target = rows.value.find(x => x.key === pickKey.value)
  if (target) fill(target)
  else {
    const r = newRow()
    fill(r)
    rows.value.push(r)
    // 新增卡在列表末尾，等渲染完成后滚到底部，直接看到刚加的项
    void nextTick(scrollToBottom)
  }
  pickerOpen.value = false
  pickKey.value = null
}

/** 页面滚动容器是 MobileShell 的 .content */
const pageEl = ref<HTMLElement | null>(null)
function scrollToBottom() {
  const scroller = pageEl.value?.closest('.content') as HTMLElement | null
  if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
  else window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })
}

function lackOf(r: DraftRow) {
  const stock = r.stock_qty ?? 0
  return Math.max(0, (Number(r.qty) || 0) - stock)
}

function fromItem(it: PurchaseItem): DraftRow {
  return {
    key: it.id,
    id: it.id,
    material_id: it.material_id,
    name: it.name,
    model: it.model,
    category: '',
    pkg: null,
    brand: null,
    part_no: null,
    qty: it.qty,
    note: it.note || '',
    done: !!it.done,
    stock_qty: it.stock_qty,
  }
}

async function load() {
  const id = orderId.value
  if (!id) { rows.value = []; return }
  loading.value = true
  error.value = ''
  try {
    const items = await withAuthRetry(() => listPurchaseItems(id))
    rows.value = items.map(fromItem)
  } catch (e: unknown) {
    error.value = '加载失败：' + ((e as Error).message || e)
  } finally {
    loading.value = false
  }
}

/**
 * 单据本体：db 层没有「按 id 取单张待采单」的接口，名称/原因/状态由列表页通过 query 带入
 * （列表已经拉过整页数据，不必为此再加一个后端查询）。
 */
function loadOrder() {
  if (!orderId.value) return
  const qName = route.query.name
  const qNote = route.query.note
  const qStatus = route.query.status
  if (typeof qName === 'string') name.value = qName
  if (typeof qNote === 'string') note.value = qNote
  readonly.value = qStatus === 'done'
}

async function toggleDone(r: DraftRow) {
  if (readonly.value) return
  r.done = !r.done
  if (r.id && orderId.value) {
    try { await withAuthRetry(() => updatePurchaseItem(r.id as string, { done: r.done })) }
    catch (e: unknown) { toast.error('更新失败：' + ((e as Error).message || e)); r.done = !r.done }
  }
}

async function removeRow(r: DraftRow) {
  if (r.id) {
    const ok = await confirm({ content: `删除明细「${r.name || '未命名'}」？`, confirmText: '删除', danger: true })
    if (!ok) return
    try { await withAuthRetry(() => deletePurchaseItem(r.id as string)) }
    catch (e: unknown) { toast.error('删除失败：' + ((e as Error).message || e)); return }
  }
  rows.value = rows.value.filter(x => x.key !== r.key)
}

async function save() {
  if (!name.value.trim()) { error.value = '请填写名称'; return }
  const filled = rows.value.filter(r => r.material_id || r.name.trim())
  if (!filled.length) { error.value = '至少填写一条明细'; return }
  saving.value = true
  error.value = ''
  try {
    if (mode.value === 'new') {
      const owner = await getOwnerId()
      const id = crypto.randomUUID()
      const created = await withAuthRetry(() => createPurchaseOrder({
        id, owner, name: name.value.trim(), note: note.value.trim() || null,
        source: 'manual', source_id: null, status: 'pending', created_at: new Date().toISOString(),
      }))
      await withAuthRetry(() => createPurchaseItems(created.id, filled.map(r => ({
        material_id: r.material_id, name: r.name, model: r.model,
        qty: Number(r.qty) || 0, stock_qty: r.stock_qty, lack_qty: lackOf(r),
        note: r.note || null, done: r.done,
      }))))
      toast.success('已创建待采单')
      router.replace(`/m/stock/purchase/${created.id}`)
      return
    }
    const id = orderId.value as string
    await withAuthRetry(() => updatePurchaseOrder(id, {
      name: name.value.trim(), note: note.value.trim() || null,
    }))
    // 已存在的行逐条更新；新增行批量创建
    const exist = filled.filter(r => r.id)
    for (const r of exist) {
      await withAuthRetry(() => updatePurchaseItem(r.id as string, {
        material_id: r.material_id, name: r.name, model: r.model,
        qty: Number(r.qty) || 0, lack_qty: lackOf(r), note: r.note || null, done: r.done,
      }))
    }
    const fresh = filled.filter(r => !r.id)
    if (fresh.length) {
      await withAuthRetry(() => createPurchaseItems(id, fresh.map(r => ({
        material_id: r.material_id, name: r.name, model: r.model,
        qty: Number(r.qty) || 0, stock_qty: r.stock_qty, lack_qty: lackOf(r),
        note: r.note || null, done: r.done,
      }))))
    }
    toast.success('已保存')
    await load()
  } catch (e: unknown) {
    error.value = '保存失败：' + ((e as Error).message || e)
  } finally {
    saving.value = false
  }
}

/** 完成采购：一张入库单（source=purchase）+ 明细置为已采 + 单据转已完成 */
async function complete() {
  const id = orderId.value
  if (!id) return
  const ok = await confirm({
    content: `完成「${name.value}」的采购？将按明细缺料数量入库，完成后本单不可再编辑。`,
    confirmText: '完成采购',
  })
  if (!ok) return
  completing.value = true
  try {
    const stockable = rows.value.filter(r => r.material_id && !r.done)
    const rowsIn = stockable
      .map(r => ({ r, qty: lackOf(r) > 0 ? lackOf(r) : (Number(r.qty) || 0) }))
      .filter(x => x.qty > 0)
    const poNote = `待采入库（${name.value}）`
    if (rowsIn.length) {
      const { finals } = await withAuthRetry(() => stockInOrder({
        type: 'in', source: 'purchase', source_id: id,
        title: `待采入库：${name.value}`, note: poNote,
        items: rowsIn.map(x => ({ material_id: x.r.material_id as string, qty: x.qty, note: poNote })),
      }))
      for (const x of rowsIn) {
        const mid = x.r.material_id as string
        const fresh = finals.get(mid) ?? 0
        const idx = comps.value.findIndex(c => c.id === mid)
        if (idx >= 0) comps.value[idx] = { ...comps.value[idx], qty: fresh }
        const s = sumOf(mid)
        s.total_in += x.qty
        s.last30_in += x.qty
        summaryMap.value.set(mid, s)
        if (x.r.id) {
          await withAuthRetry(() => updatePurchaseItem(x.r.id as string, {
            done: true, stock_qty: fresh, lack_qty: 0,
          }))
        }
      }
    }
    await withAuthRetry(() => updatePurchaseOrder(id, { status: 'done' }))
    await Promise.all([refreshList(), refreshSummary(), refreshLogs()])
    toast.success('已完成采购，库存已更新')
    router.back()
  } catch (e: unknown) {
    error.value = '完成采购失败：' + ((e as Error).message || e)
  } finally {
    completing.value = false
  }
}

async function askDelete() {
  const id = orderId.value
  if (!id) return
  const ok = await confirm({
    content: `删除待采单「${name.value}」及其全部明细？`, confirmText: '删除', danger: true,
  })
  if (!ok) return
  try {
    await withAuthRetry(() => deletePurchaseOrder(id))
    toast.success('已删除')
    router.back()
  } catch (e: unknown) {
    toast.error('删除失败：' + ((e as Error).message || e))
  }
}

onMounted(async () => {
  loadOrder()
  await load()
})
</script>

<style scoped>
.mpage {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 100%;
  padding-bottom: calc(84px + env(safe-area-inset-bottom));
}

.card {
  padding: 12px 14px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--r-xl);
}

.f-label {
  display: block;
  font-size: var(--fs-xs);
  color: var(--c-text-2);
  font-weight: 500;
}

.f-label.mt {
  margin-top: 12px;
}

.req {
  color: var(--c-danger);
  font-style: normal;
}

.f-input,
.f-area {
  width: 100%;
  margin-top: 6px;
  padding: 9px 10px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-glass);
  color: var(--c-text);
  font-family: inherit;
  font-size: var(--fs-sm);
}

.f-input:focus,
.f-area:focus {
  outline: none;
  border-color: var(--c-primary);
}

.f-area {
  resize: none;
}

.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sec-head h3 {
  margin: 0;
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--c-text-2);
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

/* 明细卡 */
.icard {
  padding: 12px 14px;
  background: var(--c-surface);
  border: 1px solid var(--c-border);
  border-radius: var(--r-xl);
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

.i-name h4 {
  margin: 0;
  font-size: var(--fs-md);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 已选物料名可点击查看详情 */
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

/* 名称下方的「小类 + 状态」行，对齐 BOM 明细卡 */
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

.i-pill.warn {
  background: rgba(255, 176, 32, 0.14);
  color: var(--c-warn, #ffb020);
}

.i-bind {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--c-border);
  border-radius: 999px;
  background: transparent;
  color: var(--c-primary);
  font-family: inherit;
  font-size: var(--fs-xs);
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

/* 物料属性：与 PC / BOM 明细列对齐 */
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

/* 数量 / 库存：标签与控件同行，删除按钮靠右 */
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

.stock-box.bad {
  border-color: rgba(255, 92, 114, 0.5);
  color: var(--c-danger);
}

/* 备注 + 采购状态 */
.i-note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.i-note input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-glass);
  color: var(--c-text);
  font-family: inherit;
  font-size: var(--fs-xs);
}

.i-note input:focus {
  outline: none;
  border-color: var(--c-primary);
}

.i-done {
  flex-shrink: 0;
  height: 30px;
  padding: 0 12px;
  border: 1px solid var(--c-border);
  border-radius: 999px;
  background: transparent;
  color: var(--c-text-3);
  font-family: inherit;
  font-size: var(--fs-xs);
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.i-done.on {
  border-color: var(--c-accent);
  background: rgba(52, 218, 191, 0.12);
  color: var(--c-accent);
}

.i-del {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  margin-left: auto;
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

/* 底部操作栏 */
.footbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px calc(10px + env(safe-area-inset-bottom));
  background: var(--c-glass-strong);
  backdrop-filter: blur(24px) saturate(160%);
  -webkit-backdrop-filter: blur(24px) saturate(160%);
  border-top: 1px solid var(--c-border-hairline);
}

.fb-btn {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 44px;
  border-radius: var(--r-md);
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: 600;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.fb-btn.primary {
  border: none;
  background: var(--c-primary);
  color: #fff;
}

.fb-btn.ghost {
  border: 1px solid var(--c-border);
  background: var(--c-surface);
  color: var(--c-text);
}

.fb-btn.danger {
  flex: 0 0 auto;
  padding: 0 16px;
  border: 1px solid var(--c-danger);
  background: transparent;
  color: var(--c-danger);
}

/* 物料详情抽屉（与 BOM 编辑页同款） */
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
  padding: 0;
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
  transition: background-color var(--motion-fast), color var(--motion-fast);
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

.fb-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* 状态 */
.hint {
  display: flex;
  justify-content: center;
  padding: 24px 0;
}

.empty {
  padding: 24px 0;
  text-align: center;
  color: var(--c-text-3);
  font-size: var(--fs-sm);
}

.error {
  margin: 0;
  padding: 4px 2px;
  font-size: var(--fs-sm);
  color: var(--c-danger);
}

.spinner-lg {
  width: 26px;
  height: 26px;
  border: 3px solid var(--c-border);
  border-top-color: var(--c-primary);
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

.spinner-sm {
  width: 16px;
  height: 16px;
  border: 2px solid var(--c-border);
  border-top-color: var(--c-primary);
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
