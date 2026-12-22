<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { LoaderCircle } from '@lucide/vue'
import type { ForgePipelineStart, ForgeWorkflowInput, ForgeWorkflowsPayload } from '@appsys-sas/devtool-shared'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import LoadingRows from '@/components/LoadingRows.vue'
import ForgeFilterMenu from '@/components/forge/ForgeFilterMenu.vue'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogPortal } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import forgeListsStore from '@/stores/forge-lists'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The integration listing the pull requests of the repository, `<section>[/<project>]/<slug>`. */
  integration: string
  /** The branch chosen first, null for none. */
  branch: string | null
  /** Whether the forge is starting the pipeline. */
  busy: boolean
  /** Why the forge refused the last try, null when it did not. */
  error: string | null
}>()

const emit = defineEmits<{
  /** Asks for the pipeline to be started as chosen. */
  start: [action: ForgePipelineStart]
}>()

/** Whether the dialog shows. */
const open = defineModel<boolean>('open', { required: true })

/** The branch chosen, as the list of branches reads and writes it. */
const chosenBranch = ref<string[]>([])
/** The branch the pipeline runs on, empty until one is chosen. */
const chosen = computed(() => chosenBranch.value[0] ?? '')

/** What may be started on the branch chosen, null until it is read. */
const read = ref<ForgeWorkflowsPayload | null>(null)
const workflowId = ref<string>()
const workflow = computed(() => read.value?.workflows?.find(entry => entry.id === workflowId.value) ?? null)
/** The value of each input of the workflow chosen, by name. */
const values = ref<Record<string, string>>({})

/** Whether everything the forge needs is chosen. */
const complete = computed(() => {
  if (!chosen.value || !read.value || read.value.error !== null) {
    return false
  }
  return read.value.workflows === null || (workflow.value?.inputs.every(input => !input.required || values.value[input.name]?.trim()) ?? false)
})

/**
 * Reads what may be started on the branch chosen, the workflow chosen kept when that branch has it too.
 */
async function readWorkflows (): Promise<void> {
  read.value = null
  const asked = chosen.value
  if (!open.value || !asked || !wsStore.ready.value) {
    return
  }
  const answer = await forgeListsStore.readWorkflows(props.integration, asked)
  if (chosen.value !== asked || !open.value) {
    return
  }
  const found = answer.workflows ?? []
  if (!found.some(entry => entry.id === workflowId.value)) {
    workflowId.value = found.length === 1 ? found[0].id : undefined
  }
  read.value = answer
}

/**
 * Gives the choices of an input that takes one of a list.
 * @param input The input.
 * @returns The choices.
 */
function optionsOf (input: ForgeWorkflowInput): { label: string, value: string }[] {
  return input.options.map(value => ({ label: value, value }))
}

/**
 * Asks for the pipeline to be started as the dialog shows it, the inputs left empty that have no default left out.
 */
function start (): void {
  if (!complete.value || props.busy) {
    return
  }
  const inputs = (workflow.value?.inputs ?? []).map(input => [input.name, values.value[input.name] ?? '', input.default] as const)
  emit('start', {
    type: 'startPipeline',
    branch: chosen.value,
    workflow: workflow.value?.id ?? null,
    inputs: Object.fromEntries(inputs.filter(([, value, byDefault]) => value !== '' || byDefault !== '').map(([name, value]) => [name, value]))
  })
}

watch(open, shown => {
  if (shown) {
    chosenBranch.value = props.branch === null ? [] : [props.branch]
    workflowId.value = undefined
  }
}, { immediate: true })
watch([open, chosen, wsStore.ready], () => void readWorkflows(), { immediate: true })
watch(workflow, entry => {
  values.value = Object.fromEntries((entry?.inputs ?? []).map(input => [input.name, input.default]))
}, { flush: 'sync' })
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border p-6 shadow-lg sm:max-w-lg"
      >
        <DialogTitle class="text-lg font-semibold">
          Run a pipeline
        </DialogTitle>
        <DialogDescription class="text-sm text-muted-foreground">
          Runs the jobs of the last commit of the branch on the forge.
        </DialogDescription>
        <div class="-m-1 min-h-0 space-y-4 overflow-y-auto p-1 text-sm">
          <div class="space-y-1.5">
            <p class="font-medium">
              Branch
            </p>
            <ForgeFilterMenu
              v-model="chosenBranch"
              block
              :integration="integration"
              field="branches"
              name="Branches"
              :label="chosen || 'Choose a branch'"
            />
          </div>
          <LoadingRows
            v-if="chosen && !read"
            label="Reading what may run"
            :rows="1"
          />
          <p
            v-else-if="read?.error"
            class="text-destructive"
          >
            {{ read.error }}
          </p>
          <p
            v-else-if="read?.workflows && !read.workflows.length"
            class="text-muted-foreground"
          >
            No workflow of this branch can be started by hand: none has the <code>workflow_dispatch</code> event.
          </p>
          <template v-else-if="read?.workflows">
            <div class="space-y-1.5">
              <p class="font-medium">
                Workflow
              </p>
              <Select
                v-model="workflowId"
                :options="read.workflows.map(entry => ({ label: entry.name, value: entry.id }))"
                placeholder="Choose a workflow"
                aria-label="Workflow"
              />
            </div>
            <div
              v-for="input in workflow?.inputs ?? []"
              :key="`${workflowId}:${input.name}`"
              class="space-y-1.5"
            >
              <label
                v-if="input.type === 'boolean'"
                class="flex items-center gap-2"
              >
                <Checkbox
                  :model-value="values[input.name] === 'true'"
                  @update:model-value="checked => values[input.name] = String(checked === true)"
                />
                {{ input.description ?? input.name }}
              </label>
              <template v-else>
                <p class="font-medium">
                  {{ input.description ?? input.name }}
                  <span
                    v-if="input.required"
                    class="text-destructive"
                    title="Required"
                  >*</span>
                </p>
                <Select
                  v-if="input.type === 'choice'"
                  :model-value="values[input.name]"
                  :options="optionsOf(input)"
                  :aria-label="input.name"
                  @update:model-value="value => values[input.name] = value ?? ''"
                />
                <Input
                  v-else
                  class="h-8 text-xs md:text-xs"
                  :type="input.type === 'number' ? 'number' : 'text'"
                  :model-value="values[input.name]"
                  :aria-label="input.name"
                  @update:model-value="value => values[input.name] = String(value)"
                />
              </template>
            </div>
          </template>
        </div>
        <p
          v-if="error"
          class="text-sm text-destructive"
        >
          {{ error }}
        </p>
        <div class="flex justify-end gap-2">
          <DialogClose
            type="button"
            :class="buttonVariants({ variant: 'outline' })"
          >
            Cancel
          </DialogClose>
          <Button
            type="button"
            class="gap-1.5"
            :disabled="busy || !complete"
            @click="start"
          >
            <LoaderCircle
              v-if="busy"
              class="size-4 animate-spin"
            />
            Run pipeline
          </Button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
