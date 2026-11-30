<template>
  <div class="ss">
    <button type="button" class="ss-trigger" @click="openSheet">
      <span class="ss-text">{{ selectedLabel || placeholder }}</span>
      <ChevronDown :size="14" class="ss-arrow" />
    </button>

    <BottomSheet :open="open" top tall closable :title="title" @close="open = false">
      <div class="ss-search">
        <Search :size="15" style="display: inline-flex; flex-shrink: 0" />
        <input v-model="kw" type="search" :placeholder="searchPlaceholder" />
      </div>

      <ul class="ss-list">
        <li v-if="allLabel && !kw.trim()" class="ss-item" :class="{ on: modelValue === '' }" @click="choose('')">
          <span class="ss-name">{{ allLabel }}</span>
          <Check v-if="modelValue === ''" :size="15" class="ss-check" />
        </li>
        <template v-for="g in filteredGroups" :key="g.label">
          <li class="ss-group">{{ g.label }}</li>
          <li v-for="o in g.options" :key="o.value" class="ss-item" :class="{ on: modelValue === o.value }"
            @click="choose(o.value)">
            <span class="ss-name">{{ o.label }}</span>
            <Check v-if="modelValue === o.value" :size="15" class="ss-check" />
          </li>
        </template>
        <li v-if="!filteredGroups.length" class="ss-tip">没有匹配的选项</li>
      </ul>
    </BottomSheet>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { ChevronDown, Search, Check } from 'lucide-vue-next'
import BottomSheet from './BottomSheet.vue'

/**
 * 移动端可搜索下拉框：
 * 触发器只占一行高度，点击弹出底部弹层（top 层级，可叠在其他弹层之上），
 * 弹层内按分组展示选项并支持关键词过滤；空值项由 allLabel 提供（如「全部类型」）。
 */
interface SelectOption { value: string; label: string }
interface SelectGroup { label: string; options: SelectOption[] }

const props = withDefaults(defineProps<{
  modelValue: string
  groups: SelectGroup[]
  /** 空值选项文案（如「全部类型」），同时作为空值时的触发器文案 */
  allLabel?: string
  placeholder?: string
  title?: string
  searchPlaceholder?: string
}>(), {
  allLabel: '',
  placeholder: '请选择',
  title: '请选择',
  searchPlaceholder: '搜索…',
})

const emit = defineEmits<{ (e: 'update:modelValue', v: string): void }>()

const open = ref(false)
const kw = ref('')

const allOptions = computed(() => props.groups.flatMap(g => g.options))
const selectedLabel = computed(() => {
  if (!props.modelValue) return props.allLabel
  return allOptions.value.find(o => o.value === props.modelValue)?.label ?? ''
})

function openSheet() {
  kw.value = ''
  open.value = true
}

/** 分组名命中时保留整组，否则只保留命中的选项 */
const filteredGroups = computed<SelectGroup[]>(() => {
  const k = kw.value.trim().toLowerCase()
  if (!k) return props.groups
  return props.groups
    .map(g => ({
      label: g.label,
      options: g.label.toLowerCase().includes(k)
        ? g.options
        : g.options.filter(o => o.label.toLowerCase().includes(k)),
    }))
    .filter(g => g.options.length)
})

function choose(v: string) {
  emit('update:modelValue', v)
  open.value = false
}
</script>

<style scoped>
.ss {
  display: inline-flex;
  min-width: 0;
}

.ss-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-surface);
  color: var(--c-text-2);
  font-family: inherit;
  font-size: var(--fs-sm);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.ss-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ss-arrow {
  flex-shrink: 0;
  color: var(--c-text-3);
}

.ss-search {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 38px;
  padding: 0 12px;
  margin-bottom: 8px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-surface);
  color: var(--c-text-3);
}

.ss-search input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--c-text);
  font-family: inherit;
  font-size: var(--fs-sm);
  outline: none;
}

.ss-search input::-webkit-search-cancel-button { display: none; }

.ss-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.ss-group {
  padding: 10px 2px 4px;
  font-size: var(--fs-xs);
  font-weight: 600;
  color: var(--c-text-3);
}

.ss-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 4px;
  border-bottom: 1px solid var(--c-border-hairline);
  font-size: var(--fs-sm);
  color: var(--c-text);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.ss-item:active { background: var(--c-surface-hover); }

.ss-item.on {
  color: var(--c-primary);
  font-weight: 600;
}

.ss-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ss-check {
  flex-shrink: 0;
  color: var(--c-primary);
}

.ss-tip {
  padding: 24px 0;
  text-align: center;
  font-size: var(--fs-xs);
  color: var(--c-text-3);
}
</style>
