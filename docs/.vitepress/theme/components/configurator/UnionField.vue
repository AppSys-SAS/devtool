<script setup lang="ts">
import { computed } from 'vue'
import ConfigField from './ConfigField.vue'
import FieldList from './FieldList.vue'
import SelectField from './SelectField.vue'
import { useConfigurator } from './useConfigurator'
import type { FieldDefinition, UnionForms } from './configFields'
import type { ConfigPath } from './useConfigurator'

type Form = keyof UnionForms

const props = defineProps<{
  field: FieldDefinition
  path: ConfigPath
}>()

const FORM_ORDER: readonly Form[] = ['off', 'on', 'list', 'fields']
const FORM_VALUES: Readonly<Record<Form, () => unknown>> = { off: () => false, on: () => true, list: () => [], fields: () => ({}) }

const store = useConfigurator()

const options = computed(() => [
  ...props.field.defaultValue === undefined ? [{ value: undefined, label: '-' }] : [],
  ...FORM_ORDER.flatMap(form => {
    const label = props.field.forms?.[form]
    return label === undefined ? [] : [{ value: form, label }]
  })
])

const form = computed<Form | undefined>({
  get: () => {
    const value = store.get(props.path) ?? props.field.defaultValue
    if (value === undefined) {
      return undefined
    }
    if (typeof value === 'boolean') {
      return value ? 'on' : 'off'
    }
    return Array.isArray(value) ? 'list' : 'fields'
  },
  set: next => {
    const value = next === undefined ? undefined : FORM_VALUES[next]()
    store.set(props.path, value === props.field.defaultValue ? undefined : value, true)
  }
})

const listField = computed<FieldDefinition>(() => ({ path: [], label: props.field.forms?.list ?? props.field.label, type: 'list', placeholder: props.field.placeholder, keepEmptyList: true }))
</script>

<template>
  <SelectField
    v-model="form"
    :label="field.label"
    :options="options"
    :hint="field.hint"
  />
  <ConfigField v-if="form === 'list'" :field="listField" :path="path" />
  <FieldList v-else-if="form === 'fields'" :fields="field.fields ?? []" :base="path" />
</template>
