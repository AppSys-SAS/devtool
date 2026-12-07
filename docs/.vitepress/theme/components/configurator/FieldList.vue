<script setup lang="ts">
import { computed } from 'vue'
import ArgsField from './ArgsField.vue'
import ConfigField from './ConfigField.vue'
import EntryList from './EntryList.vue'
import ItemList from './ItemList.vue'
import MapField from './MapField.vue'
import McpField from './McpField.vue'
import UnionField from './UnionField.vue'
import { useConfigurator } from './useConfigurator'
import type { FieldDefinition, FieldVariants } from './configFields'
import type { ConfigPath } from './useConfigurator'

const props = defineProps<{
  fields: readonly FieldDefinition[]
  base: ConfigPath
  variants?: FieldVariants
  all?: boolean
}>()

const MORE = 'more' as const

const store = useConfigurator()

const fieldsShown = computed(() => {
  const picked = props.variants ? store.get([...props.base, props.variants.by]) : undefined
  const variant = typeof picked === 'string' ? props.variants?.fields[picked] ?? [] : []
  return [...props.fields, ...variant]
})

const advanced = computed(() => props.all ? [] : fieldsShown.value.filter(field => field.advanced === true))

const rows = computed<(FieldDefinition | typeof MORE)[]>(() => {
  const common = fieldsShown.value.filter(field => !advanced.value.includes(field))
  const isGroup = (field: FieldDefinition): boolean => field.type === 'entries' || field.type === 'items'
  return [...common.filter(field => !isGroup(field)), ...advanced.value.length > 0 ? [MORE] : [], ...common.filter(isGroup)]
})

/**
 * Gives the path of a field from the root of the configuration.
 * @param field The field.
 * @returns The keys of the object holding the fields, then those of the field.
 */
function pathOf (field: FieldDefinition): ConfigPath {
  return [...props.base, ...field.path]
}

/**
 * Creates the value of a new entry or item of a field.
 * @param field The entries or items field.
 * @returns Its new value, an empty object by default.
 */
function newValueOf (field: FieldDefinition): unknown {
  return field.newValue?.(store.get) ?? {}
}
</script>

<template>
  <template v-for="field in rows" :key="field === MORE ? MORE : field.path.join('.')">
    <details v-if="field === MORE" class="more">
      <summary>More settings</summary>
      <div class="more-body">
        <FieldList :fields="advanced" :base="base" all />
      </div>
    </details>
    <template v-else-if="field.type === 'entries' || field.type === 'items'">
      <h4 v-if="field.label || field.hint" class="heading">
        {{ field.label }}
        <small v-if="field.hint">{{ field.hint }}</small>
      </h4>
      <EntryList
        v-if="field.type === 'entries'"
        :path="pathOf(field)"
        :base="field.base ?? 'entry'"
        :add-label="field.addLabel ?? 'Add'"
        :new-entry="() => newValueOf(field)"
      >
        <template #default="{ path: entryPath }">
          <FieldList :fields="field.fields ?? []" :variants="field.variants" :base="entryPath" />
        </template>
      </EntryList>
      <ItemList
        v-else
        :path="pathOf(field)"
        :add-label="field.addLabel ?? 'Add'"
        :new-item="() => newValueOf(field)"
      >
        <template #default="{ path: itemPath }">
          <FieldList :fields="field.fields ?? []" :variants="field.variants" :base="itemPath" />
        </template>
      </ItemList>
    </template>
    <MapField v-else-if="field.type === 'map'" :field="field" :path="pathOf(field)" />
    <UnionField v-else-if="field.type === 'union'" :field="field" :path="pathOf(field)" />
    <McpField v-else-if="field.type === 'mcp'" :field="field" :path="pathOf(field)" />
    <ArgsField
      v-else-if="field.type === 'args'"
      :path="pathOf(field)"
      :label="field.label"
      :placeholder="field.placeholder"
      :hint="field.hint"
    />
    <ConfigField v-else :field="field" :path="pathOf(field)" />
  </template>
</template>

<style scoped>
.heading {
  grid-column: 1 / -1;
  margin: 8px 0 0;
  font-family: var(--vp-font-family-heading);
  font-size: 14px;
}

.heading small {
  margin-left: 8px;
  font-family: var(--vp-font-family-base);
  font-size: 12px;
  font-weight: 400;
  color: var(--vp-c-text-2);
}

.more {
  grid-column: 1 / -1;
  border-top: 1px dashed var(--vp-c-divider);
}

.more summary {
  padding-top: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-brand-1);
  cursor: pointer;
}

.more-body {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 12px;
  padding-top: 12px;
}
</style>
