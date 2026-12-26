<script setup lang="ts">
import { watch } from 'vue'
import { X } from 'lucide-vue-next'
import { usePromptState, resolvePrompt } from '../composables/prompt'
import { getPlatformSync } from '../lib/platform'

const state = usePromptState()
const isMobile = getPlatformSync().kind === 'mobile'

function onConfirm() { resolvePrompt(state.value.value) }
function onCancel() { resolvePrompt(null) }
function onMask() { resolvePrompt(null) }

watch(() => state.value.visible, v => {
  if (!isMobile) return
  document.body.style.overflow = v ? 'hidden' : ''
})
</script>

<template>
  <Teleport to="body">
    <transition name="pf">
      <div v-if="state.visible" class="pf-mask" :class="{ m: isMobile }" @click.self="onMask">
        <!-- 移动端：底部面板 -->
        <div v-if="isMobile" class="pf-sheet">
          <div class="pf-grab" />
          <h3 class="pf-s-title">{{ state.title }}</h3>
          <p v-if="state.content" class="pf-s-content">{{ state.content }}</p>
          <textarea
            v-model="state.value"
            class="pf-input"
            :placeholder="state.placeholder"
            rows="5"
            autocapitalize="off"
            autocomplete="off"
            spellcheck="false"
          />
          <button type="button" class="pf-s-btn" @click="onConfirm">{{ state.confirmText }}</button>
          <button type="button" class="pf-s-cancel" @click="onCancel">{{ state.cancelText }}</button>
        </div>

        <!-- 桌面端：居中卡片 -->
        <div v-else class="pf-card">
          <button class="pf-x" @click="onCancel">
            <X :size="16" style="display: inline-flex; flex-shrink: 0" />
          </button>
          <h3 class="pf-title">{{ state.title }}</h3>
          <p v-if="state.content" class="pf-content">{{ state.content }}</p>
          <textarea
            v-model="state.value"
            class="pf-input"
            :placeholder="state.placeholder"
            rows="5"
            autocapitalize="off"
            autocomplete="off"
            spellcheck="false"
          />
          <div class="pf-actions">
            <button class="btn btn-ghost" @click="onCancel">{{ state.cancelText }}</button>
            <button class="btn btn-primary" @click="onConfirm">{{ state.confirmText }}</button>
          </div>
        </div>
      </div>
    </transition>
  </Teleport>
</template>

<style scoped>
.pf-mask {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  display: grid;
  place-items: center;
  padding: 24px;
}

.pf-mask.m {
  place-items: end center;
  padding: 0;
}

.pf-card {
  position: relative;
  width: min(520px, 92vw);
  background: var(--c-elevated);
  border: 1px solid var(--c-border);
  border-radius: var(--r-2xl);
  box-shadow: var(--shadow-lg);
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pf-x {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 24px;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--c-text-3);
  cursor: pointer;
  border-radius: var(--r-sm);
  display: grid;
  place-items: center;
}

.pf-x:hover {
  background: var(--c-glass);
  color: var(--c-text);
}

.pf-title {
  margin: 0;
  font-size: var(--fs-md);
  font-weight: 600;
  color: var(--c-text);
}

.pf-content {
  margin: 0;
  font-size: var(--fs-sm);
  color: var(--c-text-2);
  line-height: 1.55;
  word-break: break-word;
}

.pf-input {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid var(--c-border);
  border-radius: var(--r-md);
  background: var(--c-bg-2);
  color: var(--c-text);
  font-family: inherit;
  font-size: var(--fs-xs);
  line-height: 1.5;
  resize: vertical;
  word-break: break-all;
}

.pf-input:focus {
  outline: none;
  border-color: var(--c-primary);
}

.pf-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.pf-sheet {
  width: 100%;
  background: var(--c-elevated);
  border-radius: var(--r-2xl) var(--r-2xl) 0 0;
  border-top: 1px solid var(--c-border-hairline);
  padding: 8px 16px calc(16px + env(safe-area-inset-bottom));
  box-shadow: var(--shadow-pop);
  text-align: center;
}

.pf-grab {
  width: 36px;
  height: 4px;
  margin: 4px auto 14px;
  border-radius: 999px;
  background: var(--c-border-strong);
}

.pf-s-title {
  margin: 0;
  font-size: var(--fs-lg);
  font-weight: 700;
  color: var(--c-text);
}

.pf-s-content {
  margin: 6px 0 10px;
  font-size: var(--fs-sm);
  color: var(--c-text-2);
  line-height: 1.6;
  word-break: break-word;
  text-align: left;
}

.pf-sheet .pf-input {
  margin-bottom: 12px;
  text-align: left;
}

.pf-s-btn {
  width: 80%;
  height: 48px;
  border: none;
  border-radius: var(--r-lg);
  background: var(--c-primary);
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: 700;
  color: #fff;
  cursor: pointer;
}

.pf-s-cancel {
  width: 80%;
  height: 48px;
  margin-top: 10px;
  border: none;
  border-radius: var(--r-lg);
  background: var(--c-bg-2);
  color: var(--c-text-2);
  font-family: inherit;
  font-size: var(--fs-md);
  font-weight: 600;
  cursor: pointer;
}

.pf-enter-active,
.pf-leave-active {
  transition: opacity 200ms ease;
}

.pf-enter-from,
.pf-leave-to {
  opacity: 0;
}
</style>
