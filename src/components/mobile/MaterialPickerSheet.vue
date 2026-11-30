<template>
  <BottomSheet :open="open" tall title="选择物料" @close="close">
    <div class="pk-head">
      <div class="pk-bar">
        <div class="pk-search">
          <Search :size="15" style="display: inline-flex; flex-shrink: 0" />
          <input v-model="kw" type="search" placeholder="搜索名称 / 型号 / 编号…" @input="onInput" />
        </div>

        <!-- 类型（分类）：可搜索下拉，按大类分组、小类可选 -->
        <SearchSelect v-if="catGroups.length" class="pk-type" :model-value="catId" :groups="catGroups"
          all-label="全部类型" title="选择类型" search-placeholder="搜索类型…"
          @update:model-value="onCatChange" />
      </div>
    </div>

    <ul ref="listEl" class="pk-list">
      <li v-for="m in rows" :key="m.id" @click="pick(m)">
        <span class="pk-main">
          <strong>{{ m.name }}</strong>
          <small>
            {{ m.model || '—' }}<template v-if="m.package"> · {{ m.package }}</template><template v-if="m.brand"> · {{ m.brand }}</template>
          </small>
          <small v-if="m.part_no || m.categories?.name" class="pk-sub">
            {{ m.categories?.name || '未分类' }}<template v-if="m.part_no"> · {{ m.part_no }}</template>
          </small>
        </span>
        <span class="pk-stock" :class="{ low: m.qty <= (m.categories?.threshold ?? 5) }">库存 {{ m.qty }}</span>
      </li>
      <li v-if="loading" class="pk-tip">加载中…</li>
      <li v-else-if="!rows.length" class="pk-tip">没有匹配的物料</li>
    </ul>
  </BottomSheet>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onBeforeUnmount } from 'vue'
import { Search } from 'lucide-vue-next'
import BottomSheet from './BottomSheet.vue'
import SearchSelect from './SearchSelect.vue'
import { listMaterials, listCategories } from '../../lib/db'
import { withAuthRetry } from '../../lib/authRetry'
import type { MaterialRow, Category } from '../../lib/types'

/**
 * 移动端物料选择抽屉：搜索防抖 + 类型（分类）筛选 + 滚动加载（每页 20 条）。
 * 用于 BOM 新建/编辑的「添加物料」「更换」等场景。
 */
const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'select', m: MaterialRow): void
}>()

const PAGE_SIZE = 20
const kw = ref('')
const rows = ref<MaterialRow[]>([])
const loading = ref(false)
const hasMore = ref(true)
const listEl = ref<HTMLElement | null>(null)
/** 实际滚动容器是 BottomSheet 的 .bs-body（列表在它里面） */
let scrollEl: HTMLElement | null = null

// ===== 类型筛选 =====
const allCats = ref<Category[]>([])
const catId = ref('')
/** 大类 → 小类，供可搜索下拉分组展示 */
const catGroups = computed(() =>
  allCats.value.filter(c => !c.parent).map(m => ({
    label: m.name,
    options: [
      { value: m.id, label: `${m.name}（全部）` },
      ...allCats.value.filter(c => c.parent === m.id).map(c => ({ value: c.id, label: c.name })),
    ],
  })),
)
let catsLoaded = false

/** 选中大类时连同其下小类一起过滤 */
function catIdsOf(id: string): string[] {
  return [id, ...allCats.value.filter(c => c.parent === id).map(c => c.id)]
}

async function loadCats() {
  if (catsLoaded) return
  try {
    allCats.value = await withAuthRetry(() => listCategories())
    catsLoaded = true
  } catch { /* 分类加载失败不阻塞物料搜索 */ }
}

function onCatChange(v: string) {
  catId.value = v
  hasMore.value = true
  void fetchPage(true)
}

function bindScroll() {
  unbindScroll()
  scrollEl = (listEl.value?.closest('.bs-body') as HTMLElement | null) ?? null
  scrollEl?.addEventListener('scroll', onScroll, { passive: true })
}

function unbindScroll() {
  scrollEl?.removeEventListener('scroll', onScroll)
  scrollEl = null
}

let searchKw = ''
let reqSeq = 0
let timer: ReturnType<typeof setTimeout> | null = null

function close() { emit('update:open', false) }

async function fetchPage(reset: boolean) {
  if (!reset && (loading.value || !hasMore.value)) return
  const my = ++reqSeq
  loading.value = true
  const offset = reset ? 0 : rows.value.length
  try {
    const opts: { search: string; limit: number; offset: number; categoryIds?: string[] } = {
      search: searchKw, limit: PAGE_SIZE, offset,
    }
    if (catId.value) opts.categoryIds = catIdsOf(catId.value)
    const list = await withAuthRetry(() => listMaterials(opts))
    if (my !== reqSeq) return
    rows.value = reset ? list : rows.value.concat(list)
    hasMore.value = list.length >= PAGE_SIZE
    if (reset) {
      requestAnimationFrame(() => {
        const el = scrollEl ?? (listEl.value?.closest('.bs-body') as HTMLElement | null)
        if (el) el.scrollTop = 0
      })
    }
    if (!list.length) hasMore.value = false
  } catch {
    if (my === reqSeq && reset) { rows.value = []; hasMore.value = false }
  } finally {
    if (my === reqSeq) loading.value = false
  }
}

function onInput() {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    searchKw = kw.value.trim()
    hasMore.value = true
    void fetchPage(true)
  }, 300)
}

function onScroll() {
  const el = scrollEl
  if (!el || loading.value || !hasMore.value) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - 60) void fetchPage(false)
}

function pick(m: MaterialRow) {
  emit('select', m)
  close()
}

// 打开时重置并加载首页；关闭时取消未完成的搜索
watch(() => props.open, v => {
  if (v) {
    kw.value = ''
    searchKw = ''
    catId.value = ''
    rows.value = []
    hasMore.value = true
    void loadCats()
    nextTick(bindScroll)
    void fetchPage(true)
  } else {
    if (timer) clearTimeout(timer)
    timer = null
    reqSeq++ // 让在途请求失效
    unbindScroll()
  }
})

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
  unbindScroll()
})
</script>

<style scoped>
/* 搜索 + 类型筛选同一行，整体吸顶，列表在下方滚动 */
.pk-head {
  position: sticky;
  top: 0;
  z-index: 2;
  padding-bottom: 8px;
  background: var(--c-elevated);
}

.pk-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pk-search {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-surface);
  color: var(--c-text-3);
}

.pk-search input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--c-text);
  font-family: inherit;
  font-size: var(--fs-sm);
  outline: none;
}

.pk-search input::-webkit-search-cancel-button { display: none; }

/* 类型下拉：宽度按内容但限宽，超出省略 */
.pk-type {
  flex-shrink: 0;
  max-width: 132px;
}

.pk-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.pk-list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 2px;
  border-bottom: 1px solid var(--c-border-hairline);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.pk-list li:active { background: var(--c-surface-hover); }

.pk-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pk-main strong {
  font-size: var(--fs-sm);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pk-main small {
  font-size: var(--fs-xs);
  color: var(--c-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pk-main .pk-sub { color: var(--c-text-3); }

.pk-stock {
  flex-shrink: 0;
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--c-accent);
}

.pk-stock.low { color: var(--c-danger); }

.pk-tip {
  justify-content: center;
  font-size: var(--fs-xs);
  color: var(--c-text-3);
  cursor: default;
  padding: 18px 0;
}

.pk-tip:active { background: transparent; }
</style>
