<script setup lang="ts">
// 自身库选择面板（MaterialBindDialog 的「自身库」tab 内容）。
// 内部再左右分：
//   左：分类树（大类 → 小类，顶部搜索框过滤节点，大类可展开/折叠）
//   右：上部 = 该分类的参数筛选器；下部 = 物料结果列表
import { ref, reactive, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { Search, Inbox, Folder, FolderOpen, Tag, ChevronRight } from 'lucide-vue-next'
import {
  listMaterials, listMaterialsPage, countMaterials, countMaterialsByCategory,
  listCategories, getCategoryParams, buildCategoryTree,
} from '../../lib/db'
import type { CategoryNode } from '../../lib/db'
import type { MaterialRow, Category, CategoryParam } from '../../lib/types'
import ParamFilterBar from '../form/ParamFilterBar.vue'

const props = defineProps<{ keyword?: string }>()
const emit = defineEmits<{ pick: [m: MaterialRow] }>()

/** 每页条数：默认只查 20 条，翻页再取 */
const PAGE_SIZE = 20

const kw = ref('')
/** 防抖后的关键词（真正传给后端） */
const searchKw = ref('')
const allCats = ref<Category[]>([])
/** 全库物料总数（分类树「全部物料」徽标） */
const totalAll = ref(0)
/** 各分类物料数量（服务端聚合，避免为了计数把全库拉下来） */
const catCounts = ref<Record<string, number>>({})

// 结果分页（滚动加载：每页 20，累积追加）
const rows = ref<MaterialRow[]>([])
const total = ref(0)
const loading = ref(false)
/** 列表容器，用于监听滚动触底 */
const listEl = ref<HTMLElement | null>(null)
/** 选中分类下用于生成参数可选项的样本（仅按需拉取） */
const catSamples = ref<MaterialRow[]>([])

// 分类树
const tree = computed<CategoryNode[]>(() => buildCategoryTree(allCats.value))
const treeKw = ref('')
/** 展开的大类 id 集合（搜索时自动展开命中项） */
const expanded = ref<Set<string>>(new Set())
/** 选中的分类节点：'' = 全部 */
const selectedCatId = ref('')

// 参数筛选
const activeCatParams = ref<CategoryParam[]>([])
const paramSel = reactive<Record<string, string>>({})

function clearParams() {
  for (const k of Object.keys(paramSel)) delete paramSel[k]
}

/** 分类树计数 + 全库总数（只查聚合，不拉明细） */
async function loadMeta() {
  try {
    const [cats, counts, all] = await Promise.all([
      listCategories(), countMaterialsByCategory(), countMaterials(),
    ])
    allCats.value = cats
    catCounts.value = counts
    totalAll.value = all
  } catch { /* 静默 */ }
}
loadMeta()

// 关键词防抖 300ms：避免每敲一个字都请求后端
let kwTimer: ReturnType<typeof setTimeout> | null = null
watch(kw, v => {
  if (kwTimer) clearTimeout(kwTimer)
  kwTimer = setTimeout(() => {
    const next = v.trim()
    if (next === searchKw.value) return
    searchKw.value = next
  }, 300)
})
onBeforeUnmount(() => { if (kwTimer) clearTimeout(kwTimer) })

watch(() => props.keyword, v => {
  const s = v || ''
  kw.value = s
  searchKw.value = s.trim()
}, { immediate: true })

/** 选中的分类（大类时代表含其下所有小类） */
const selectedCat = computed(() => allCats.value.find(c => c.id === selectedCatId.value) || null)
const selectedIsMajor = computed(() => !!selectedCat.value && !selectedCat.value.parent)

/** 结果集用到的分类 id 集合：小类=自身；大类=自身+所有子小类 */
const filterCatIds = computed<Set<string> | null>(() => {
  if (!selectedCatId.value) return null
  const ids = new Set<string>([selectedCatId.value])
  if (selectedIsMajor.value) {
    for (const c of allCats.value) if (c.parent === selectedCatId.value) ids.add(c.id)
  }
  return ids
})

// ===== 服务端查询：关键词 / 分类 / 参数全部下推，分页取数 =====
const queryOpts = computed(() => {
  const opts: { search?: string; categoryId?: string; categoryIds?: string[]; params?: Record<string, string> } = {}
  if (searchKw.value) opts.search = searchKw.value
  const ids = filterCatIds.value
  if (ids) {
    if (selectedIsMajor.value) opts.categoryIds = [...ids]
    else opts.categoryId = selectedCatId.value
  }
  const p: Record<string, string> = {}
  for (const k of Object.keys(paramSel)) if (paramSel[k]) p[k] = paramSel[k]
  if (Object.keys(p).length) opts.params = p
  return opts
})

// 请求序号：快速切换筛选时只认最后一次响应，避免旧结果覆盖新结果
let reqSeq = 0

/** 是否还有下一页 */
const hasMore = computed(() => rows.value.length < total.value)

/**
 * 取一页：reset=true 时从第一页重新查询（筛选变化），否则按已加载条数追加下一页。
 * 页码由 rows.length / PAGE_SIZE 推出，避免单独维护 page 与追加逻辑不一致。
 */
async function fetchPage(reset: boolean) {
  if (!reset && (loading.value || !hasMore.value)) return
  const my = ++reqSeq
  loading.value = true
  const nextPage = reset ? 0 : Math.floor(rows.value.length / PAGE_SIZE)
  try {
    const res = await listMaterialsPage({ ...queryOpts.value, page: nextPage, pageSize: PAGE_SIZE })
    if (my !== reqSeq) return
    rows.value = reset ? res.rows : rows.value.concat(res.rows)
    total.value = res.total
    // 兜底：后端返回空页但总数还没到头时停止继续加载，避免死循环
    if (!res.rows.length) total.value = rows.value.length
    if (reset) nextTick(() => { if (listEl.value) listEl.value.scrollTop = 0 })
    // 列表还没撑满可视区时（如大屏 / 少量结果），自动再补一页，保证「滚动加载」有内容可滚
    nextTick(fillViewport)
  } catch {
    if (my === reqSeq && reset) { rows.value = []; total.value = 0 }
  } finally {
    if (my === reqSeq) loading.value = false
  }
}

/** 内容不足一屏时继续加载下一页 */
function fillViewport() {
  const el = listEl.value
  if (!el || loading.value || !hasMore.value) return
  if (el.scrollHeight <= el.clientHeight + 1) void fetchPage(false)
}

/** 滚动到底部附近自动加载下一页 */
function onListScroll() {
  const el = listEl.value
  if (!el || loading.value || !hasMore.value) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 80) void fetchPage(false)
}

// 关键词 / 分类 / 参数变化 → 重新从第一页查
watch(queryOpts, () => { void fetchPage(true) }, { immediate: true, deep: true })

// ===== 分类树过滤 =====
/** 树节点 + 过滤后的子节点（搜索时按名称匹配，命中则保留并自动展开） */
interface TreeNode {
  id: string
  name: string
  children: TreeNode[]
  /** 该大类（含小类）下的物料数 */
  count: number
}

/** 分类计数（服务端聚合；大类 = 自身 + 所有子小类） */
const catCountOf = (id: string) => catCounts.value[id] || 0
const majorCountOf = (node: CategoryNode) =>
  catCountOf(node.cat.id) + node.children.reduce((sum, ch) => sum + catCountOf(ch.cat.id), 0)

const filteredTree = computed<TreeNode[]>(() => {
  const k = treeKw.value.trim().toLowerCase()
  const out: TreeNode[] = []
  for (const node of tree.value) {
    const majorName = node.cat.name
    const minors = node.children.map(ch => ({
      id: ch.cat.id,
      name: ch.cat.name,
      children: [] as TreeNode[],
      count: catCountOf(ch.cat.id),
    }))
    const majorHit = !k || majorName.toLowerCase().includes(k)
    const hitMinors = k ? minors.filter(m => m.name.toLowerCase().includes(k)) : minors
    // 大类命中 → 保留全部小类；否则只保留命中的小类
    if (!majorHit && !hitMinors.length) continue
    out.push({
      id: node.cat.id,
      name: majorName,
      children: majorHit ? minors : hitMinors,
      count: majorCountOf(node),
    })
  }
  return out
  })

  // 搜索时自动展开命中的大类分支
  watch([treeKw, tree], () => {
    const k = treeKw.value.trim().toLowerCase()
    if (!k) return
    const s = new Set(expanded.value)
    for (const node of tree.value) {
      const majorHit = node.cat.name.toLowerCase().includes(k)
      const minorHit = node.children.some(ch => ch.cat.name.toLowerCase().includes(k))
      if (majorHit || minorHit) s.add(node.cat.id)
    }
    expanded.value = s
  })

function toggleExpand(id: string) {
  const s = new Set(expanded.value)
  if (s.has(id)) s.delete(id)
  else s.add(id)
  expanded.value = s
}

async function selectCat(id: string) {
  selectedCatId.value = selectedCatId.value === id ? '' : id
  clearParams()
  activeCatParams.value = []
  catSamples.value = []
  const catId = selectedCatId.value
  if (!catId) return
  // 分类参数模板 + 该分类样本（用于生成参数可选值，最多 1000 条）
  const ids = filterCatIds.value
  try {
    const [cps, samples] = await Promise.all([
      getCategoryParams(catId),
      ids ? listMaterials({ categoryIds: [...ids], limit: 1000 }) : Promise.resolve([] as MaterialRow[]),
    ])
    if (selectedCatId.value !== catId) return
    activeCatParams.value = cps
    catSamples.value = samples
  } catch { /* 静默 */ }
}

// ===== 参数筛选 =====
/** 筛选条返回新的选中集合，同步回响应式 paramSel（保持引用不变） */
function onParamsChange(v: Record<string, string>) {
  for (const k of Object.keys(paramSel)) delete paramSel[k]
  Object.assign(paramSel, v)
}

/** 某参数的可选值：模板预设 ∪ 该分类样本里实际出现的值 */
function paramOptions(p: CategoryParam): string[] {
  const set = new Set<string>()
  for (const v of p.values || []) if (v != null && String(v) !== '') set.add(String(v))
  for (const m of catSamples.value) {
    const v = m.params?.[p.key]
    if (v != null && String(v) !== '') set.add(String(v))
  }
  return [...set]
}

function choose(c: MaterialRow) { emit('pick', c) }
</script>

<template>
  <div class="picker-split">
    <!-- 左：分类树 -->
    <div class="cat-pane">
      <div class="pane-head">
        <span class="pane-title"><Folder :size="13" />分类</span>
        <span class="pane-count">{{ totalAll }} 项</span>
      </div>
      <div class="tree-search">
        <Search :size="13" class="s-ico" />
        <input v-model="treeKw" placeholder="搜索大类 / 小类…" />
      </div>
      <div class="tree-list">
        <button class="tree-node all" :class="{ on: !selectedCatId }" @click="selectCat('')">
          <span class="node-name">全部物料</span>
          <span class="node-count">{{ totalAll }}</span>
        </button>

        <template v-for="major in filteredTree" :key="major.id">
          <div class="tree-major">
            <button class="tree-node major" :class="{ on: selectedCatId === major.id }"
              @click="selectCat(major.id)">
              <span class="node-arrow" @click.stop="toggleExpand(major.id)">
                <ChevronRight :size="12" :class="{ open: expanded.has(major.id) }" />
              </span>
              <component :is="expanded.has(major.id) ? FolderOpen : Folder" :size="13"
                class="node-ico" />
              <span class="node-name">{{ major.name }}</span>
              <span class="node-count">{{ major.count }}</span>
            </button>

            <template v-if="expanded.has(major.id)">
              <button v-for="mi in major.children" :key="mi.id" class="tree-node minor"
                :class="{ on: selectedCatId === mi.id }" @click="selectCat(mi.id)">
                <Tag :size="12" class="node-ico" />
                <span class="node-name">{{ mi.name }}</span>
                <span class="node-count">{{ mi.count }}</span>
              </button>
            </template>
          </div>
        </template>

        <div v-if="!filteredTree.length" class="tree-empty">无匹配分类</div>
      </div>
    </div>

    <!-- 右：上部参数筛选 + 下部结果 -->
    <div class="result-pane">
      <div class="result-top">
        <div class="m-search">
          <Search :size="14" class="s-ico" />
          <input v-model="kw" placeholder="搜索名称 / 型号…" />
        </div>
        <!-- 参数筛选条：默认一行，其余折叠（被折叠项若有选中值，按钮会高亮提示） -->
        <ParamFilterBar
          v-if="activeCatParams.length"
          :key="selectedCatId"
          :params="activeCatParams"
          :model-value="paramSel"
          :options-of="paramOptions"
          @update:model-value="onParamsChange"
          @clear="clearParams"
        />
        <p v-else class="params-hint">
          <template v-if="selectedCat">「{{ selectedCat.name }}」无参数模板，直接用关键词筛选</template>
          <template v-else>从左侧选择分类可展开参数筛选</template>
        </p>
      </div>

      <ul ref="listEl" class="cand" @scroll.passive="onListScroll">
        <li v-for="c in rows" :key="c.id" @click="choose(c)">
          <div class="cand-info">
            <strong>{{ c.name }}</strong>
            <small>{{ c.model || '—' }} · {{ c.package || '—' }}<template v-if="c.categories?.name"> · {{ c.categories.name }}</template></small>
          </div>
          <span class="mq" :class="{ low: c.qty <= (c.categories?.threshold ?? 5) }">库存 {{ c.qty }}</span>
        </li>
        <li v-if="loading" class="no">加载中…</li>
        <li v-else-if="!rows.length" class="no">
          <Inbox :size="20" />无匹配候选
        </li>
      </ul>

      <!-- 滚动加载：每页 20 条，筛选条件全部在服务端完成 -->
      <div v-if="total > 0" class="list-foot">
        <template v-if="rows.length >= total">已全部加载（共 {{ total }} 项）</template>
        <template v-else>已显示 {{ rows.length }} / {{ total }} 项，继续滚动加载更多…</template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.picker-split {
  display: grid;
  grid-template-columns: 178px 1fr;
  gap: 14px;
  height: 100%;
  min-height: 470px;
}

/* ===== 左：分类树 ===== */
.cat-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--c-border-hairline);
  padding-right: 12px;
}

.pane-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}

.pane-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--c-text-2);
}

.pane-count {
  font-size: var(--fs-xs);
  color: var(--c-text-3);
}

.tree-search,
.m-search {
  position: relative;
  display: flex;
  align-items: center;
  margin-bottom: 8px;
}

.s-ico {
  position: absolute;
  left: 10px;
  color: var(--c-text-3);
}

.tree-search input,
.m-search input {
  width: 100%;
  height: 32px;
  padding: 0 10px 0 30px;
  font-size: var(--fs-sm);
  background: var(--c-glass);
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  color: var(--c-text);
  font-family: inherit;
  transition: all var(--motion);
}

.tree-search input:focus,
.m-search input:focus {
  border-color: var(--c-primary);
  background: var(--c-surface);
  box-shadow: 0 0 0 3px var(--c-primary-glow);
  outline: none;
}

.tree-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.tree-major {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.tree-node {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 6px 8px;
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--c-text-2);
  font-size: var(--fs-sm);
  font-family: inherit;
  cursor: pointer;
  text-align: left;
  transition: background-color var(--motion-fast), color var(--motion-fast);
}

.tree-node:hover {
  background: var(--c-surface-hover);
  color: var(--c-text);
}

.tree-node.on {
  background: var(--c-primary-soft);
  border-color: rgba(79, 140, 255, 0.25);
  color: var(--c-primary);
  font-weight: 600;
}

.tree-node.minor {
  padding-left: 26px;
  font-size: var(--fs-xs);
}

.node-arrow {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  flex-shrink: 0;
  color: var(--c-text-3);
}

.node-arrow :deep(svg) {
  transition: transform var(--motion-fast);
}

.node-arrow :deep(.open) {
  transform: rotate(90deg);
}

.node-ico {
  flex-shrink: 0;
}

.node-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.node-count {
  font-size: var(--fs-xs);
  color: var(--c-text-3);
  flex-shrink: 0;
}

.tree-empty {
  padding: 16px 8px;
  text-align: center;
  font-size: var(--fs-xs);
  color: var(--c-text-3);
}

/* ===== 右：参数 + 结果 ===== */
.result-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 10px;
}

.result-top {
  flex-shrink: 0;
}

.m-search {
  margin-bottom: 8px;
}

.params-hint {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--c-text-3);
}

.cand {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.cand li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--r-md);
  background: var(--c-glass);
  cursor: pointer;
  transition: all var(--motion);
  border: 1px solid transparent;
}

.cand li:hover {
  background: var(--c-surface-active);
  border-color: var(--c-primary);
}

.cand li.no {
  justify-content: center;
  cursor: default;
  color: var(--c-text-2);
  gap: 8px;
}

.cand li.no:hover {
  background: var(--c-glass);
  border-color: transparent;
}

.cand-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cand-info strong {
  font-size: var(--fs-sm);
  font-weight: 600;
}

.cand-info small {
  color: var(--c-text-2);
  font-size: var(--fs-xs);
}



.mq {
  font-weight: 700;
  font-size: var(--fs-sm);
  color: var(--c-accent);
  flex-shrink: 0;
}

.mq.low { color: var(--c-danger); }

/* ===== 滚动加载提示 ===== */
.list-foot {
  flex-shrink: 0;
  padding-top: 8px;
  border-top: 1px solid var(--c-border-hairline);
  font-size: var(--fs-xs);
  color: var(--c-text-3);
  text-align: center;
}
</style>