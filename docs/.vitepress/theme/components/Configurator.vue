<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import ConfigGroup from './configurator/ConfigGroup.vue'
import ConfigPreview from './configurator/ConfigPreview.vue'
import FieldList from './configurator/FieldList.vue'
import { CONFIG_GROUPS, keptObjectPaths } from './configurator/configFields'
import { buildFiles } from './configurator/configFiles'
import { validateConfig } from './configurator/configValidation'
import { provideConfigurator } from './configurator/useConfigurator'
import type { SplitMode } from './configurator/configFiles'

const EXAMPLE: Record<string, unknown> = {
  workspace: '~/Workspace',
  adt: { displayName: 'Acme Devtool' },
  sections: { acme: { name: 'Acme', path: 'acme' } },
  projects: {
    api: {
      section: 'acme',
      name: 'API',
      default: { action: 'command:dev' },
      commands: {
        dev: { name: 'Dev server', args: ['pnpm', 'dev'], startWithSection: true },
        test: { name: 'Tests', args: ['pnpm', 'test'] }
      },
      services: { api: { host: 'api.example.dev', target: 3000, tls: true } }
    },
    web: {
      section: 'acme',
      name: 'Web',
      default: { action: 'command:dev' },
      commands: { dev: { name: 'Vite', args: ['pnpm', 'dev'], startWithSection: true } },
      services: { web: { host: 'web.example.dev', target: 5173, tls: true } }
    }
  }
}

const store = provideConfigurator(EXAMPLE, keptObjectPaths())
const mode = shallowRef<SplitMode>('single')
const files = computed(() => buildFiles(store.config.value, mode.value))
const problems = computed(() => validateConfig(store.config.value))

/**
 * Starts over from the example configuration.
 */
function startFromExample (): void {
  store.replace(structuredClone(EXAMPLE))
}
</script>

<template>
  <div class="configurator">
    <div class="forms">
      <div class="start">
        <span>Start from</span>
        <button type="button" @click="startFromExample">
          the example
        </button>
        <button type="button" @click="store.replace({})">
          an empty file
        </button>
      </div>

      <ConfigGroup
        v-for="group in CONFIG_GROUPS"
        :key="group.title"
        :title="group.title"
        :description="group.description"
        :open="group.open"
      >
        <FieldList :fields="group.fields" :base="[]" />
      </ConfigGroup>
    </div>

    <ConfigPreview
      v-model:mode="mode"
      class="preview"
      :files="files"
      :problems="problems"
      @import="store.replace"
    />
  </div>
</template>

<style scoped>
.configurator {
  display: grid;
  gap: 24px;
  margin-top: 24px;
}

@media (min-width: 1100px) {
  .configurator {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: start;
  }

  .preview {
    position: sticky;
    top: calc(var(--vp-nav-height) + 16px);
  }
}

.forms {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.start {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: var(--vp-c-text-2);
}

.start button {
  padding: 4px 12px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.start button:hover {
  border-color: var(--vp-c-brand-1);
}
</style>
