<script setup lang="ts">
import { computed } from 'vue'
import { parse, stringify } from 'yaml'
import { asRecord } from './configFiles'
import { useConfigurator } from './useConfigurator'
import type { FieldDefinition } from './configFields'
import type { ConfigPath } from './useConfigurator'

const props = defineProps<{
  field: FieldDefinition
  path: ConfigPath
}>()

const store = useConfigurator()
const map = computed(() => store.get(props.path))
const yamlValues = computed(() => props.field.yamlValues === true)

const edited = computed(() => Object.entries(asRecord(map.value)).filter(([, value]) => isEdited(value)))

const locked = computed(() => (map.value !== undefined && map.value !== asRecord(map.value))
  || (!yamlValues.value && edited.value.some(([, value]) => String(value).includes('\n'))))

const text = computed({
  get: () => edited.value.map(([key, value]) => `${key}=${format(value)}`).join('\n'),
  set: (next: string) => {
    const typed = new Map(next.split('\n').flatMap(line => {
      const separator = line.indexOf('=')
      const key = (separator < 0 ? line : line.slice(0, separator)).trim()
      return key ? [[key, read(separator < 0 ? '' : line.slice(separator + 1))] as const] : []
    }))
    const current = asRecord(map.value)
    const kept = Object.entries(current).flatMap(([key, value]) => {
      if (!isEdited(value)) return [[key, value]]
      return typed.has(key) ? [[key, typed.get(key)]] : []
    })
    const added = [...typed].filter(([key]) => !Object.hasOwn(current, key))
    const result = Object.fromEntries([...kept, ...added])
    store.set(props.path, Object.keys(result).length > 0 ? result : undefined)
  }
})

/**
 * Tells whether a value of the map is edited in the text, the others being kept as they are.
 * @param value A value of the map.
 * @returns True for texts and numbers, and for any value when values are read as YAML.
 */
function isEdited (value: unknown): boolean {
  return yamlValues.value || typeof value === 'string' || typeof value === 'number'
}

/**
 * Writes a value of the map as text.
 * @param value The value.
 * @returns The text after the = sign.
 */
function format (value: unknown): string {
  return yamlValues.value ? stringify(value, { collectionStyle: 'flow', lineWidth: 0 }).trim() : String(value)
}

/**
 * Reads the text after the = sign as a value of the map.
 * @param raw The text, as typed.
 * @returns A number when the map holds numbers and the text is digits, the YAML value when values are read as
 * YAML and the text parses, else the text as typed.
 */
function read (raw: string): unknown {
  const trimmed = raw.trim()
  if (props.field.numbers === true && /^\d+$/.test(trimmed)) {
    return Number(trimmed)
  }
  if (!yamlValues.value) {
    return raw
  }
  if (trimmed === '') {
    return trimmed
  }
  try {
    return parse(trimmed) as unknown
  } catch {
    return trimmed
  }
}
</script>

<template>
  <label class="map-field">
    <span class="label">{{ field.label }}</span>
    <code v-if="locked" class="locked">Not a simple map: edit it in your YAML file.</code>
    <textarea
      v-else
      v-model.lazy="text"
      :rows="Math.max(2, edited.length + 1)"
      :placeholder="field.placeholder"
      spellcheck="false"
    />
    <small class="hint">{{ field.hint ?? 'One name=value per line.' }}</small>
  </label>
</template>

<style scoped>
.map-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  grid-column: 1 / -1;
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

textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 6px 10px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-family: var(--vp-font-family-mono);
  font-size: 13px;
  resize: vertical;
}

textarea:focus {
  outline: 2px solid var(--vp-c-brand-soft);
  border-color: var(--vp-c-brand-1);
}

.locked {
  font-size: 12px;
}
</style>
