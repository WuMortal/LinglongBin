import { ref } from 'vue'

export interface PromptOptions {
  title?: string
  content?: string
  placeholder?: string
  defaultValue?: string
  confirmText?: string
  cancelText?: string
}

interface PromptState extends Required<Omit<PromptOptions, 'defaultValue'>> {
  visible: boolean
  value: string
  resolve?: (v: string | null) => void
}

const state = ref<PromptState>({
  visible: false,
  title: '请输入',
  content: '',
  placeholder: '',
  value: '',
  confirmText: '确定',
  cancelText: '取消',
})

/**
 * 弹出输入框，返回 Promise<string | null>，确认返回输入内容，取消返回 null
 */
export function prompt(options: PromptOptions | string): Promise<string | null> {
  const opts: PromptOptions = typeof options === 'string' ? { title: options } : options
  state.value = {
    visible: true,
    title: opts.title ?? '请输入',
    content: opts.content ?? '',
    placeholder: opts.placeholder ?? '',
    value: opts.defaultValue ?? '',
    confirmText: opts.confirmText ?? '确定',
    cancelText: opts.cancelText ?? '取消',
  }
  return new Promise<string | null>(resolve => {
    state.value.resolve = resolve
  })
}

/** 内部用：组件调用，resolve 并关闭 */
export function resolvePrompt(value: string | null) {
  const s = state.value
  s.visible = false
  s.resolve?.(value)
  s.resolve = undefined
}

export function usePromptState() {
  return state
}
