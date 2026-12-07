<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import ConfigField from './ConfigField.vue'
import SelectField from './SelectField.vue'
import { MCP_ACTIONS } from './configFields'
import { useConfigurator } from './useConfigurator'
import type { FieldDefinition } from './configFields'
import type { ConfigPath } from './useConfigurator'

const props = defineProps<{
  field: FieldDefinition
  path: ConfigPath
}>()

const BY_ACTION = 'byAction'
const LEVELS = ['allow', 'ask', 'deny']
const KEY_ACTIONS = new Set<string>(['read', 'write'])

const store = useConfigurator()
const byAction = shallowRef(false)
const levels = computed(() => {
  const offered = props.field.keys === true ? [...LEVELS, 'keys'] : LEVELS
  const current = store.get(props.path)
  return typeof current === 'string' && !offered.includes(current) ? [...offered, current] : offered
})

const options = computed(() => [
  { value: undefined, label: '-' },
  ...levels.value.map(level => ({ value: level, label: level })),
  { value: BY_ACTION, label: 'by action' }
])

const level = computed<unknown>({
  get: () => {
    const value = store.get(props.path)
    return (typeof value === 'object' && value !== null) || (value === undefined && byAction.value) ? BY_ACTION : value
  },
  set: next => {
    byAction.value = next === BY_ACTION
    store.set(props.path, byAction.value ? undefined : next)
  }
})

const actionFields = computed(() => MCP_ACTIONS.map((action): FieldDefinition => ({
  path: [action],
  label: `${props.field.label}: ${action}`,
  type: 'select',
  options: props.field.keys === true && KEY_ACTIONS.has(action) ? [...LEVELS, 'keys'] : LEVELS
})))
</script>

<template>
  <SelectField
    v-model="level"
    :label="field.label"
    :options="options"
    :hint="field.hint ?? 'Agent permission.'"
  />
  <template v-if="level === BY_ACTION">
    <ConfigField
      v-for="action in actionFields"
      :key="action.label"
      :field="action"
      :path="[...path, ...action.path]"
    />
  </template>
</template>
