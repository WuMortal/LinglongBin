<template>
  <SubPage :title="mode === 'new' ? '新建 BOM' : '编辑 BOM'">
    <div ref="pageEl" class="mpage">
      <p v-if="error" class="error">{{ error }}</p>

      <div v-if="loading" class="hint">
        <div class="spinner-lg" />
      </div>

      <template v-else>
        <div class="card">
          <label class="f-label">BOM 名称 <i class="req">*</i></label>
          <input v-model="name" class="f-input" maxlength="60" placeholder="如：主控板 V2" />
        </div>

        <div class="sec-head">
          <h3>物料明细（{{ rows.length }}）</h3>
          <button class="add-btn" @click="openPicker(null)">
            <Plus :size="14" style="display: inline-flex; flex-shrink: 0" />添加物料
          </button>
        </div>

        <article v-for="r in rows" :key="r.key" class="icard">
          <div class="i-head">
            <div class="i-name">
              <button v-if="r.material_id" type="button" class="i-title" @click="detailId = r.material_id">
                {{ r.name }}
              </button>
              <h4 v-else>{{ r.raw || '未匹配' }}</h4>
              <p class="i-sub">
                <span v-if="r.category" class="i-cat">{{ r.category }}</span>
                <span class="i-pill" :class="stateClass(r)">{{ stateText(r) }}</span>
              </p>
            </div>
            <button class="i-bind" @click="openPicker(r)">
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
          <p v-else class="i-raw">导入行：{{ r.raw || '—' }}</p>

          <div class="i-qty">
            <div class="i-field">
              <span>数量</span>
              <NumberStepper v-model="r.qty" :min="1" />
            </div>
            <div class="i-field">
              <span>当前库存</span>
              <div class="stock-box" :class="{ bad: isShort(r) }">{{ r.material_id ? r.stock : '—' }}</div>
            </div>
            <button class="i-del" @click="removeRow(r)">
              <Trash2 :size="14" style="display: inline-flex; flex-shrink: 0" />删除
            </button>
          </div>
        </article>

        <div v-if="!rows.length" class="empty">
          <p>还没有物料，点「添加物料」开始挑选</p>
        </div>
      </template>
    </div>

    <div class="footbar">
      <button class="fb-btn ghost" :disabled="saving" @click="router.back()">取消</button>
      <button class="fb-btn primary" :disabled="saving || loading" @click="save">
        <span v-if="saving" class="spinner-sm" />{{ saving ? '保存中…' : '保存' }}
      </button>
    </div>

    <!-- 添加 / 更换物料：移动端专用搜索抽屉，选中即写入当前行 -->
    <MaterialPickerSheet v-model:open="pickerOpen" @select="onPick" />

    <!-- 物料详情：点击物料名称弹出只读抽屉（与扫码入库同款） -->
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
import { ref, computed, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus, Search, Trash2, X } from 'lucide-vue-next'
import SubPage from '../../../components/mobile/SubPage.vue'
import NumberStepper from '../../../components/mobile/NumberStepper.vue'
import MaterialPickerSheet from '../../../components/mobile/MaterialPickerSheet.vue'
import MaterialDetail from '../MaterialDetail.vue'
import {
  listBomProjects, listBomItems, createBomProject, createBomItems,
  updateBomProject, updateBomItem, deleteBomItem,
} from '../../../lib/db'
import { withAuthRetry } from '../../../lib/authRetry'
import { useToast } from '../../../composables/toast'
import type { MaterialRow } from '../../../lib/types'

/**
 * 移动端 BOM 新建 / 编辑（由路由决定）：
 * - /m/bom/new → 新建，保存时才建项目
 * - /m/bom/:id → 编辑已有项目的名称与明细
 * 保存语义：已有的行逐条更新、新增行批量创建、删除的行在保存时才落库删除，
 * 不动没有修改过的行（避免误删）。
 */
const route = useRoute()
const router = useRouter()
const toast = useToast()

const mode = computed<'new' | 'edit'>(() => (route.name === 'm-bom-new' ? 'new' : 'edit'))
const projectId = computed(() => (mode.value === 'edit' ? String(route.params.id || '') : ''))

const loading = ref(false)
const saving = ref(false)
const error = ref('')
const name = ref('')

interface ERow {
  key: string
  /** bom_items.id：有值代表数据库里已存在的行 */
  id?: string
  material_id: string | null
  name: string
  model: string | null
  raw: string | null
  stock: number
  qty: number
  category: string
  pkg: string | null
  brand: string | null
  part_no: string | null
}

const rows = ref<ERow[]>([])
/** 用户点删除的已存在行，保存时才真正删库 */
const removedIds: string[] = []
let seq = 0
const newKey = () => `r${++seq}`

const msg = (e: unknown) => (e as Error).message || String(e)

function blankRow(): ERow {
  return {
    key: newKey(), material_id: null, name: '', model: null, raw: null,
    stock: 0, qty: 1, category: '', pkg: null, brand: null, part_no: null,
  }
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    if (mode.value === 'new') {
      name.value = `BOM ${fmtDate(new Date().toISOString())}`
      rows.value = []
      return
    }
    const id = projectId.value
    const [list, items] = await Promise.all([
      withAuthRetry(() => listBomProjects()),
      withAuthRetry(() => listBomItems(id)),
    ])
    const p = list.find(x => x.id === id)
    if (!p) { error.value = 'BOM 不存在或已删除'; return }
    name.value = p.name
    rows.value = items.map(i => ({
      key: newKey(),
      id: i.id,
      material_id: i.material_id,
      name: i.materials?.name ?? '',
      model: i.materials?.model ?? null,
      raw: i.raw,
      stock: i.materials?.qty ?? 0,
      qty: i.qty,
      category: i.materials?.categories?.name ?? '',
      pkg: i.materials?.package ?? null,
      brand: i.materials?.brand ?? null,
      part_no: i.materials?.part_no ?? null,
    }))
  } catch (e: unknown) {
    error.value = '加载失败：' + msg(e)
  } finally {
    loading.value = false
  }
}

// 新建保存后会 replace 到 /m/bom/:id，两条路由共用同一组件实例，
// 依赖 fullPath 变化重新加载（否则 mode 变了但明细还是没 id 的草稿，二次保存会重复插入）
watch(() => route.fullPath, () => { void load() }, { immediate: true })

// ===== 选物料 =====
const pickerOpen = ref(false)
/** 查看物料详情的物料 id（null = 抽屉关闭） */
const detailId = ref<string | null>(null)
/** null 表示新增一行（选完直接追加） */
const pickTarget = ref<ERow | null>(null)

function openPicker(r: ERow | null) {
  pickTarget.value = r
  pickerOpen.value = true
}

function onPick(m: MaterialRow) {
  if (!m?.id) return
  const target = pickTarget.value
  const fill = (r: ERow) => {
    r.material_id = m.id
    r.name = m.name
    r.model = m.model ?? null
    r.raw = null
    r.stock = m.qty
    r.category = m.categories?.name ?? ''
    r.pkg = m.package ?? null
    r.brand = m.brand ?? null
    r.part_no = m.part_no ?? null
  }
  if (target) fill(target)
  else {
    const r = blankRow()
    fill(r)
    rows.value.push(r)
    // 新增的物料卡在列表末尾：等渲染完成后滚动到底部，方便直接看到刚加的项
    void nextTick(scrollToBottom)
  }
  error.value = ''
}

/** 页面滚动容器是 MobileShell 的 .content */
const pageEl = ref<HTMLElement | null>(null)
function scrollToBottom() {
  const scroller = pageEl.value?.closest('.content') as HTMLElement | null
  if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
  else window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' })
}

function removeRow(r: ERow) {
  if (r.id) removedIds.push(r.id)
  rows.value = rows.value.filter(x => x.key !== r.key)
}

/** 与 PC 明细「状态」列同口径：未匹配 / 缺料 N / 充足 */
function isShort(r: ERow) { return !!r.material_id && r.qty > r.stock }
function stateText(r: ERow) {
  if (!r.material_id) return '未匹配'
  return isShort(r) ? `缺 ${r.qty - r.stock}` : '充足'
}
function stateClass(r: ERow) {
  if (!r.material_id) return 'bad'
  return isShort(r) ? 'warn' : 'ok'
}

async function save() {
  if (saving.value || loading.value) return
  error.value = ''
  const n = name.value.trim()
  if (!n) { error.value = '请填写 BOM 名称'; return }
  const valid = rows.value.filter(r => r.material_id && r.qty > 0)
  if (!valid.length) { error.value = '至少添加一条物料且数量大于 0'; return }

  saving.value = true
  try {
    if (mode.value === 'new') {
      const p = await withAuthRetry(() => createBomProject(n))
      await withAuthRetry(() => createBomItems(p.id, valid.map(r => ({
        material_id: r.material_id, qty: r.qty, raw: null, matched: true,
      }))))
      toast.success('已创建 BOM 项目')
      router.replace(`/m/bom/${p.id}`)
      return
    }

    const id = projectId.value
    await withAuthRetry(() => updateBomProject(id, { name: n }))

    // 已有行逐条更新
    for (const r of valid.filter(x => x.id)) {
      await withAuthRetry(() => updateBomItem(r.id as string, {
        material_id: r.material_id, qty: r.qty, matched: true,
      }))
    }
    // 新增行批量创建
    const fresh = valid.filter(r => !r.id)
    if (fresh.length) {
      await withAuthRetry(() => createBomItems(id, fresh.map(r => ({
        material_id: r.material_id, qty: r.qty, raw: null, matched: true,
      }))))
    }
    // 删除的行此时才落库
    for (const rid of removedIds) {
      await withAuthRetry(() => deleteBomItem(rid))
    }

    toast.success('已保存')
    router.back()
  } catch (e: unknown) {
    error.value = '保存失败：' + msg(e)
  } finally {
    saving.value = false
  }
}

// 用函数声明而不是 const：load() 由 watch immediate 在 setup 阶段同步执行，
// 早于本行求值，const 会触发 TDZ（Cannot access 'pad' before initialization）
function pad(n: number) { return String(n).padStart(2, '0') }
function fmtDate(iso: string) {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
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

.req {
  color: var(--c-danger);
  font-style: normal;
}

.f-input {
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

.f-input:focus {
  outline: none;
  border-color: var(--c-primary);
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

/* 可点击的物料名称：样式与标题一致，点击查看物料详情 */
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
  line-height: inherit;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

/* 名称下方的「小类 + 状态」行，对齐 PC 明细的小类 / 状态列 */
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

.i-pill.bad {
  background: rgba(255, 92, 114, 0.14);
  color: var(--c-danger);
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

/* 物料属性：与 PC 明细列对齐（型号 / 封装 / 商品编号 / 品牌） */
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

.i-raw {
  margin: 10px 0 0;
  padding-top: 10px;
  border-top: 1px dashed var(--c-border-hairline);
  font-size: var(--fs-xs);
  color: var(--c-text-3);
  word-break: break-all;
}

/* 数量 / 库存：标签与控件同行，紧凑排布，删除按钮靠右 */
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

.hint {
  display: grid;
  place-items: center;
  padding: 48px 0;
}

.empty {
  padding: 32px 0;
  text-align: center;
  font-size: var(--fs-sm);
  color: var(--c-text-3);
}

.error {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--r-md);
  background: rgba(255, 92, 114, 0.12);
  color: var(--c-danger);
  font-size: var(--fs-xs);
}

/* ===== 物料详情抽屉（与扫码入库同款视觉） ===== */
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
</style>
