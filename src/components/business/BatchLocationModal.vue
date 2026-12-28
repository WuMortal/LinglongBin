<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { X } from 'lucide-vue-next'
import AppSelect from '../form/AppSelect.vue'
import { listDictItems, createDictItem, updateMaterial } from '../../lib/db'
import { useToast } from '../../composables/toast'

/**
 * 一键库位（批量模式）弹窗：为选中的物料统一设置库位（可多选）。
 * 库位主用字典下拉（带搜索），搜索无结果时可「新增」——新值在保存时自动写入「库位」字典。
 * 多选用于同一种物料分放在多个地方的情况，多个库位用「、」连接后写入 location。
 */
const props = defineProps<{ ids: string[] }>()
const emit = defineEmits<{
  /** 应用成功：父页面退出多选并刷新 */
  applied: [loc: string]
  close: []
}>()

const toast = useToast()

/** 多选库位；保存时用「、」连接成 location 字符串 */
const locs = ref<string[]>([])
const busy = ref(false)

/** 库位字典（设置 → 基础数据维护），首次打开时加载 */
const locations = ref<string[]>([])
let locationsLoaded = false

const locOptions = computed(() => locations.value.map(l => ({ value: l, label: l })))

/** 本次搜索新造、尚未写入字典的库位（保存时统一入字典） */
const pendingNew = new Set<string>()

watch(() => props.ids, (ids) => {
  locs.value = []
  pendingNew.clear()
  if (ids.length && !locationsLoaded) {
    locationsLoaded = true
    listDictItems('location')
      .then(items => { locations.value = items.map(i => i.label) })
      .catch(() => { locations.value = [] })
  }
}, { immediate: true })

/** 下拉里选择了「新增」项：先补进选项保证回显，写字典推迟到保存 */
function onCreateLoc(val: string) {
  if (!locations.value.some(l => l === val)) locations.value.push(val)
  pendingNew.add(val)
}

function removeLoc(v: string) {
  locs.value = locs.value.filter(x => x !== v)
}

async function apply() {
  const picked = Array.from(new Set(locs.value.map(s => s.trim()).filter(Boolean)))
  if (!picked.length) { toast.error('请选择或新增库位'); return }
  const v = picked.join('、')
  const ids = props.ids
  busy.value = true
  try {
    await Promise.all(ids.map(id => updateMaterial(id, { location: v })))
    // 新造的库位写入「库位」字典，后续表单 / 弹窗可直接选用
    for (const p of picked) {
      if (!pendingNew.has(p)) continue
      try { await createDictItem({ dict_key: 'location', label: p }) } catch { /* 静默 */ }
      pendingNew.delete(p)
    }
    toast.success(`已为 ${ids.length} 个物料设置库位「${v}」`)
    emit('applied', v)
    emit('close')
  } catch (e: unknown) {
    toast.error('批量设置库位失败：' + ((e as Error).message || e))
  } finally { busy.value = false }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="ids.length" class="modal-mask" @click.self="emit('close')">
      <div class="modal" style="max-width: 440px">
        <div class="modal-head">
          <h3>批量设置库位</h3>
          <p class="bl-sub">将为已选的 {{ ids.length }} 个物料统一设置库位（可多选）</p>
        </div>
        <div class="modal-body">
          <!-- AppSelect 不用 label 包裹（避免二次点击触发下拉反复弹出） -->
          <div class="bl-field">
            <label>库位</label>
            <AppSelect v-model="locs" :options="locOptions" multiple searchable creatable :min-width="0"
              search-placeholder="搜索库位，无结果可新增" placeholder="选择库位（可多选）" @create="onCreateLoc" />
            <div v-if="locs.length" class="bl-picked">
              <span v-for="l in locs" :key="l" class="bl-tag">
                {{ l }}
                <button type="button" title="移除" @click="removeLoc(l)">
                  <X :size="10" style="display: inline-flex; flex-shrink: 0" />
                </button>
              </span>
            </div>
          </div>
          <p class="bl-hint">可多选：同一种物料数量多时可能存放在多个地方，多个库位会用「、」连接；
            搜索无结果时可新增，保存后自动加入「库位」字典</p>
        </div>
        <div class="modal-foot">
          <button class="btn btn-ghost" @click="emit('close')">取消</button>
          <button class="btn btn-primary" :disabled="busy" @click="apply">
            <span v-if="busy" class="spinner-sm" />{{ busy ? '处理中…' : '保存' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.bl-sub {
  margin: 4px 0 0;
  font-size: var(--fs-sm);
  color: var(--c-text-2);
}

.bl-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 10px;
}

.bl-field > label {
  font-size: var(--fs-xs);
  color: var(--c-text-2);
  font-weight: 500;
}

.bl-picked {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.bl-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px 2px 8px;
  border-radius: var(--r-pill);
  background: var(--c-primary-soft);
  color: var(--c-primary);
  font-size: var(--fs-xs);
}

.bl-tag button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.bl-tag button:hover {
  background: var(--c-primary);
  color: #fff;
}

.bl-hint {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--c-text-3);
  line-height: 1.6;
}
</style>
