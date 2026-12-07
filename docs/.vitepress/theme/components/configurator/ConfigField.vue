<script setup lang="ts">
import { computed } from 'vue'
import SelectField from './SelectField.vue'
import { useConfigurator } from './useConfigurator'
import type { FieldDefinition, OptionValue } from './configFields'
import type { ConfigPath } from './useConfigurator'

const props = defineProps<{
  field: FieldDefinition
  path: ConfigPath
}>()

const store = useConfigurator()
const type = computed(() => props.field.type ?? 'text')

const fallback = computed(() => type.value === 'checkbox' ? props.field.defaultValue ?? false : props.field.defaultValue)

const value = computed({
  get: () => store.get(props.path) ?? fallback.value,
  set: (next: unknown) => {
    store.set(props.path, next === fallback.value ? undefined : next)
  }
})

const options = computed(() => {
  const source = props.field.options ?? []
  const listed: readonly OptionValue[] = typeof source === 'function' ? source(store.get, props.path) : source
  const current = value.value
  const isOption = typeof current === 'string' || typeof current === 'number' || typeof current === 'boolean'
  const values = isOption && !listed.includes(current) ? [...listed, current] : listed
  return [{ value: undefined, label: '-' }, ...values.map(option => ({ value: option, label: String(option) }))]
})

const listText = computed({
  get: () => {
    const current = value.value
    if (Array.isArray(current)) return current.join(', ')
    return typeof current === 'string' || typeof current === 'number' ? String(current) : ''
  },
  set: (text: string) => {
    const items = text.split(',').map(item => item.trim()).filter(Boolean).map(item => props.field.numbers === true && /^\d+$/.test(item) ? Number(item) : item)
    value.value = props.field.single === true && items.length === 1 ? items[0] : items
  }
})

const numberValue = computed({
  get: () => typeof value.value === 'number' ? value.value : '',
  set: (next: number | string) => {
    value.value = next === '' ? undefined : Number(next)
  }
})
</script>

<template>
  <SelectField
    v-if="type === 'select'"
    v-model="value"
    :label="field.label"
    :options="options"
    :hint="field.hint"
  />
  <label v-else class="config-field" :class="{ inline: type === 'checkbox' }">
    <input v-if="type === 'checkbox'" v-model="value" type="checkbox">
    <span class="label">{{ field.label }}</span>
    <input
      v-if="type === 'number'"
      v-model="numberValue"
      type="number"
      :placeholder="field.placeholder"
    >
    <input
      v-else-if="type === 'list'"
      v-model.lazy="listText"
      type="text"
      :placeholder="field.placeholder"
    >
    <input
      v-else-if="type !== 'checkbox'"
      v-model.lazy="value"
      type="text"
      :placeholder="field.placeholder"
    >
    <small v-if="field.hint" class="hint">{{ field.hint }}</small>
  </label>
</template>

<style scoped>
.config-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.config-field.inline {
  flex-direction: row;
  align-self: start;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  height: 58px;
  padding-top: 24px;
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

input[type='text'],
input[type='number'] {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  padding: 6px 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 14px;
}

input[type='text']:focus,
input[type='number']:focus {
  outline: 2px solid var(--vp-c-brand-soft);
  border-color: var(--vp-c-brand-1);
}

input[type='checkbox'] {
  accent-color: var(--vp-c-brand-1);
}
</style>
