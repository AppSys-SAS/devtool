<script setup lang="ts">
defineProps<{
  label: string
  options: readonly { value: unknown, label: string }[]
  hint?: string
}>()

const value = defineModel<unknown>({ required: true })
</script>

<template>
  <label class="select-field">
    <span class="label">{{ label }}</span>
    <span class="select">
      <select v-model="value">
        <option v-for="option in options" :key="option.label" :value="option.value">{{ option.label }}</option>
      </select>
    </span>
    <small v-if="hint" class="hint">{{ hint }}</small>
  </label>
</template>

<style scoped>
.select-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.label {
  font-size: 13px;
  line-height: 20px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.hint {
  font-size: 12px;
  color: var(--vp-c-text-2);
}

.select {
  position: relative;
  display: block;
}

select {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 6px 32px 6px 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 14px;
  appearance: none;
  cursor: pointer;
}

select:focus {
  outline: 2px solid var(--vp-c-brand-soft);
  border-color: var(--vp-c-brand-1);
}

.select::after {
  content: '';
  position: absolute;
  top: 50%;
  right: 13px;
  width: 7px;
  height: 7px;
  border-right: 2px solid var(--vp-c-text-2);
  border-bottom: 2px solid var(--vp-c-text-2);
  transform: translateY(-70%) rotate(45deg);
  pointer-events: none;
}
</style>
