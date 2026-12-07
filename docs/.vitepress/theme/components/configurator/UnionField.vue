<script setup lang="ts">
import { computed, shallowRef } from 'vue'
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

const store = useConfigurator()
const chosen = shallowRef<Form | undefined>()

const options = computed(() => [
  ...props.field.defaultValue === undefined ? [{ value: undefined, label: '-' }] : [],
  ...FORM_ORDER.flatMap(form => {
    const label = props.field.forms?.[form]
    return label === undefined ? [] : [{ value: form, label }]
  })
])

const form = computed<Form | undefined>({
  get: () => {
    const stored = store.get(props.path)
    const value = stored === undefined && chosen.value !== undefined ? undefined : stored ?? props.field.defaultValue
    if (value === undefined) {
      return chosen.value
    }
    if (typeof value === 'boolean') {
      return value ? 'on' : 'off'
    }
    return Array.isArray(value) ? 'list' : 'fields'
  },
  set: next => {
    chosen.value = next
    const value = next === 'off' ? false : next === 'on' ? true : next === 'fields' ? {} : undefined
    store.set(props.path, value === props.field.defaultValue ? undefined : value)
  }
})

const listField = computed<FieldDefinition>(() => ({ path: [], label: props.field.forms?.list ?? props.field.label, type: 'list', placeholder: props.field.placeholder }))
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
