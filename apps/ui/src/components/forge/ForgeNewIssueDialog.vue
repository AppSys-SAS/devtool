<script setup lang="ts">
import { computed, nextTick, provide, ref, useTemplateRef, watch } from 'vue'
import { ExternalLink, LoaderCircle } from '@lucide/vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import type { ForgeChoiceField, ForgeCustomField, ForgeCustomFieldValue, ForgeIssueInput, ForgeIssueTemplate, ForgeLinkType } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useConfirm } from '@/composables/useConfirm'
import MarkdownPreview from '@/components/files/MarkdownPreview.vue'
import ForgeComposer from '@/components/forge/ForgeComposer.vue'
import ForgeFilterMenu from '@/components/forge/ForgeFilterMenu.vue'
import ForgeStatusMenu from '@/components/forge/ForgeStatusMenu.vue'
import { GIT_EXPANDABLE_LAYER } from '@/components/git/GitExpandable.vue'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogPortal } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { forgeItemReference } from '@/lib/forge'
import { type IssueFormAnswer, issueFormBody, issueFormDefaults, issueFormMissing } from '@/lib/forge-issue-form'
import forgeListsStore from '@/stores/forge-lists'

const props = defineProps<{
  /** The integration listing the issues of the repository. */
  issuesKey: string
  /** The name of the forge. */
  provider: string | null
  /** The address of the repository on the forge, which the links of the templates are relative to. */
  baseUrl: string
  /** The title the issue starts with, empty for the one of its template. */
  initialTitle?: string
  /** The description the issue starts with, in place of a template; empty for the default template. */
  initialBody?: string
}>()

const emit = defineEmits<{
  /** Asks to open the issue opened, by its number and its address on the forge. */
  open: [issue: { number: number, url: string }]
}>()

const open = defineModel<boolean>('open', { required: true })

provide(GIT_EXPANDABLE_LAYER, useTemplateRef<HTMLElement>('layer'))

/** The value of the template menu standing for no template. */
const NO_TEMPLATE = '\u0000none'
/** The value of the health menu standing for no health status. */
const NO_HEALTH = 'none'
/** The words of each health status. */
const HEALTH = [{ value: NO_HEALTH, label: 'None' }, { value: 'onTrack', label: 'On track' }, { value: 'needsAttention', label: 'Needs attention' }, { value: 'atRisk', label: 'At risk' }]
/** The words of each reason to link issues. */
const LINKS: { value: ForgeLinkType, label: string }[] = [{ value: 'related', label: 'Relates to' }, { value: 'blocks', label: 'Blocks' }, { value: 'blockedBy', label: 'Is blocked by' }]

const form = computed(() => forgeListsStore.issueForms.value[props.issuesKey] ?? null)
const template = ref(NO_TEMPLATE)
const typeId = ref('')
const title = ref('')
const body = ref('')
const answers = ref<Record<number, IssueFormAnswer>>({})
const confidential = ref(false)
const assignees = ref<string[]>([])
const labels = ref<string[]>([])
const milestone = ref<string[]>([])
const iteration = ref<string[]>([])
const parent = ref<string[]>([])
const contacts = ref<string[]>([])
const projects = ref<string[]>([])
const status = ref('')
const health = ref('')
const startDate = ref('')
const dueDate = ref('')
const weight = ref('')
const linked = ref<string[]>([])
const linkType = ref<ForgeLinkType>('related')
const custom = ref<Record<string, string | string[]>>({})
const creating = ref(false)
const error = ref<string | null>(null)
const created = ref<{ number: number, url: string } | null>(null)
/** What the issue was to be opened with once the form was read, null before; the person changed it when it differs. */
const pristine = ref<string | null>(null)
const { asked: confirmAsked, open: confirmOpen, confirm, accept: confirmAccept } = useConfirm()
/** Whether the form read is being applied, the issue then starting from its template. */
let applying = false

const chosenTemplate = computed(() => form.value?.templates.find(entry => entry.name === template.value) ?? null)
const type = computed(() => form.value?.types.find(entry => entry.id === typeId.value) ?? form.value?.types[0] ?? null)
const fields = computed(() => type.value?.fields ?? null)
const templateOptions = computed(() => [
  ...(form.value?.blank !== false || props.initialBody ? [{ value: NO_TEMPLATE, label: 'No template' }] : []),
  ...(form.value?.templates ?? []).map(entry => ({ value: entry.name, label: entry.section ? `${entry.section} · ${entry.name}` : entry.name }))
])
const missing = computed(() => (chosenTemplate.value?.form ? issueFormMissing(chosenTemplate.value.form, answers.value) : []))
/** Why the issue cannot be opened yet, null when it can. */
const blocked = computed(() => {
  if (!title.value.trim()) {
    return 'The issue needs a title'
  }
  if (form.value?.blank === false && !props.initialBody && !chosenTemplate.value) {
    return 'Choose a template'
  }
  if (fields.value?.weight && String(weight.value).trim() && !/^\d+$/.test(String(weight.value).trim())) {
    return 'The weight is a whole number from 0'
  }
  const wrongNumber = type.value?.customFields.find(field => field.type === 'number' && String(custom.value[field.id] ?? '').trim() && !Number.isFinite(Number(custom.value[field.id])))
  if (wrongNumber) {
    return `${wrongNumber.name} is a number`
  }
  return missing.value.length ? `Fill in ${missing.value.join(', ')}` : null
})

watch(open, shown => {
  if (shown) {
    error.value = null
    created.value = null
    pristine.value = null
    confidential.value = false
    for (const list of [milestone, iteration, parent, contacts, projects]) {
      list.value = []
    }
    status.value = ''
    health.value = NO_HEALTH
    startDate.value = ''
    dueDate.value = ''
    weight.value = ''
    linked.value = []
    linkType.value = 'related'
    custom.value = {}
    forgeListsStore.readIssueForm(props.issuesKey)
  }
}, { immediate: true })

watch(type, chosen => {
  status.value = chosen?.defaultStatus ?? ''
})

watch(form, async read => {
  if (!read || read.error || !open.value || pristine.value !== null || applying) {
    return
  }
  applying = true
  typeId.value = read.types[0]?.id ?? ''
  applyTemplate(props.initialBody ? NO_TEMPLATE : read.defaultTemplate ?? (read.blank ? NO_TEMPLATE : read.templates[0]?.name ?? NO_TEMPLATE))
  title.value = props.initialTitle || title.value
  await nextTick()
  pristine.value = JSON.stringify(input())
  applying = false
})

/**
 * Closes the window, asking first when the person changed what the issue was to be opened with.
 */
async function cancel (): Promise<void> {
  const changed = pristine.value !== null && JSON.stringify(input()) !== pristine.value
  if (changed && !await confirm({ title: 'Discard this issue?', body: 'What was written and chosen for the issue is lost.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })) {
    return
  }
  open.value = false
}

/**
 * Starts the issue from a template, or from none: its title, description or form, labels, assignees and type.
 * @param name The name of the template, {@link NO_TEMPLATE} for none.
 */
function applyTemplate (name: string): void {
  template.value = name
  const chosen: ForgeIssueTemplate | undefined = form.value?.templates.find(entry => entry.name === name)
  title.value = chosen?.title ?? ''
  body.value = chosen ? chosen.body ?? '' : props.initialBody || form.value?.defaultBody || ''
  answers.value = chosen?.form ? issueFormDefaults(chosen.form) : {}
  labels.value = chosen?.labels ?? []
  assignees.value = chosen?.assignees ?? []
  const typed = chosen?.type ? form.value?.types.find(entry => entry.label.toLowerCase() === chosen.type?.toLowerCase()) : undefined
  if (typed) {
    typeId.value = typed.id
  }
}

/**
 * Writes the value of a custom field as the issue takes it.
 * @param field The field.
 * @returns The value, null when none was given.
 */
function customValue (field: ForgeCustomField): ForgeCustomFieldValue | null {
  const value = custom.value[field.id]
  if (field.type === 'singleSelect' || field.type === 'multiSelect') {
    const options = Array.isArray(value) ? value : value ? [value] : []
    return options.length ? { id: field.id, type: field.type, options } : null
  }
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) {
    return null
  }
  return field.type === 'number' ? { id: field.id, type: 'number', value: Number(text) } : { id: field.id, type: field.type, value: text }
}

/**
 * Gives the value of a custom field holding one text or one option.
 * @param id The identifier of the field.
 * @returns The value, undefined for none.
 */
function singleCustom (id: string): string | undefined {
  const value = custom.value[id]
  return typeof value === 'string' && value ? value : undefined
}

/**
 * Writes what the issue is opened with, each field taken only when its type offers it.
 * @returns What the issue is opened with.
 */
function input (): ForgeIssueInput {
  const offered = fields.value
  const chosenForm = chosenTemplate.value?.form
  const number = Number(weight.value)
  return {
    title: title.value.trim(),
    body: chosenForm ? issueFormBody(chosenForm, answers.value) : body.value,
    type: type.value?.id ?? '',
    confidential: offered?.confidential === true && confidential.value,
    assignees: offered?.assignees ? assignees.value : [],
    labels: offered?.labels ? labels.value : [],
    milestone: offered?.milestone ? milestone.value[0] ?? null : null,
    startDate: offered?.dates && startDate.value ? startDate.value : null,
    dueDate: offered?.dates && dueDate.value ? dueDate.value : null,
    weight: offered?.weight && weight.value.trim() && Number.isInteger(number) && number >= 0 ? number : null,
    healthStatus: offered?.healthStatus && health.value !== NO_HEALTH ? health.value as ForgeIssueInput['healthStatus'] : null,
    status: type.value?.statuses.some(entry => entry.id === status.value) ? status.value : null,
    iteration: offered?.iteration ? iteration.value[0] ?? null : null,
    parent: offered?.parent ? parent.value[0] ?? null : null,
    linkedItems: { ids: offered?.linkedItems ? linked.value : [], type: linkType.value },
    contacts: offered?.contacts ? contacts.value : [],
    projects: offered?.projects ? projects.value : [],
    customFields: (type.value?.customFields ?? []).flatMap(field => customValue(field) ?? []),
    template: chosenTemplate.value?.name ?? null
  }
}

/**
 * Opens the issue on the forge, telling why when the forge refuses it.
 */
async function create (): Promise<void> {
  if (creating.value || blocked.value) {
    return
  }
  if (!await confirm({ title: 'Open this issue?', body: `“${title.value.trim()}” is opened on the forge.`, confirmLabel: 'Open the issue', safe: true })) {
    return
  }
  if (creating.value || blocked.value) {
    return
  }
  creating.value = true
  const answer = await forgeListsStore.createIssue(props.issuesKey, input())
  creating.value = false
  error.value = answer.error
  created.value = answer.issue
}

/**
 * Opens the issue opened, the window then closed.
 */
function show (): void {
  if (created.value) {
    emit('open', created.value)
    open.value = false
  }
}

/**
 * Tells what a choice menu shows: the label of its choice when the forge listed it, else how many are chosen.
 * @param field What the choices are.
 * @param chosen The identifiers chosen.
 * @param none What it shows when nothing is chosen.
 * @returns The words.
 */
function choiceLabel (field: ForgeChoiceField, chosen: string[], none: string): string {
  if (!chosen.length) {
    return none
  }
  const listed = forgeListsStore.optionsOf(props.issuesKey, field)
  const found = listed && listed.field === field ? listed.options.find(option => option.id === chosen[0]) : undefined
  return chosen.length === 1 && found ? found.label : `${chosen.length} chosen`
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] flex-col gap-4 overflow-hidden rounded-lg border p-6 shadow-lg sm:max-w-5xl"
        :class="form && !form.error && !created && 'sm:h-[calc(100dvh-2rem)]'"
        @escape-key-down="event => { const handled = event.defaultPrevented; event.preventDefault(); if (!handled && !creating) cancel() }"
        @interact-outside.prevent
      >
        <div
          ref="layer"
          class="contents"
        />
        <DialogTitle class="text-lg font-semibold">
          {{ created ? `Issue ${forgeItemReference(provider, "issues", created.number)} opened` : "New issue" }}
        </DialogTitle>
        <DialogDescription class="sr-only">
          Opens an issue in the repository on the forge.
        </DialogDescription>
        <div
          v-if="created"
          class="flex justify-end gap-2"
        >
          <DialogClose as-child>
            <Button variant="ghost">
              Close
            </Button>
          </DialogClose>
          <Button @click="show">
            Show the issue
          </Button>
        </div>
        <p
          v-else-if="!form"
          class="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <LoaderCircle class="size-4 animate-spin" />
          Reading what the forge asks for a new issue
        </p>
        <p
          v-else-if="form.error"
          class="text-sm text-destructive"
        >
          {{ form.error }}
        </p>
        <div
          v-else
          class="-mx-1 grid min-h-0 flex-1 gap-x-6 gap-y-4 overflow-y-auto px-1 text-sm sm:grid-cols-[minmax(0,1fr)_16rem] sm:grid-rows-[minmax(0,1fr)_auto] sm:overflow-hidden"
        >
          <div class="-m-1 flex min-h-0 min-w-0 flex-col gap-4 p-1 sm:overflow-y-auto">
            <ul
              v-if="form.contactLinks.length"
              class="space-y-1 rounded-md border p-2"
            >
              <li
                v-for="link in form.contactLinks"
                :key="link.url"
              >
                <a
                  :href="link.url"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex items-center gap-1.5 font-medium hover:underline"
                >
                  {{ link.name }}
                  <ExternalLink class="size-3.5 text-muted-foreground" />
                </a>
                <span
                  v-if="link.about"
                  class="text-xs text-muted-foreground"
                >{{ link.about }}</span>
              </li>
            </ul>
            <div class="flex flex-wrap items-end gap-3">
              <label
                v-if="templateOptions.length"
                class="flex min-w-48 flex-1 flex-col gap-1.5"
              >
                <span class="text-xs text-muted-foreground">Template</span>
                <Select
                  :model-value="template"
                  :options="templateOptions"
                  @update:model-value="value => applyTemplate(value ?? NO_TEMPLATE)"
                />
              </label>
              <Button
                v-if="chosenTemplate"
                type="button"
                variant="ghost"
                size="sm"
                class="h-8"
                @click="applyTemplate(template)"
              >
                Reset template
              </Button>
              <label
                v-if="form.types.length > 1"
                class="flex w-40 flex-col gap-1.5"
              >
                <span class="text-xs text-muted-foreground">Type</span>
                <Select
                  v-model="typeId"
                  :options="form.types.map(entry => ({ value: entry.id, label: entry.label }))"
                />
              </label>
            </div>
            <p
              v-if="chosenTemplate?.about"
              class="text-xs text-muted-foreground"
            >
              {{ chosenTemplate.about }}
            </p>
            <label class="flex flex-col gap-1.5">
              <span class="text-xs text-muted-foreground">Title</span>
              <Input
                v-model="title"
                class="h-8"
              />
            </label>
            <div
              v-if="chosenTemplate?.form"
              class="shrink-0 space-y-3"
            >
              <template
                v-for="(element, index) in chosenTemplate.form"
                :key="index"
              >
                <MarkdownPreview
                  v-if="element.type === 'markdown'"
                  compact
                  :source="element.value"
                  :base-url="baseUrl"
                  :media="{}"
                />
                <label
                  v-else-if="element.type === 'input' || element.type === 'textarea'"
                  class="flex flex-col gap-1.5"
                >
                  <span class="text-xs font-medium">{{ element.label }}<span
                    v-if="element.required"
                    class="text-destructive"
                  > *</span></span>
                  <span
                    v-if="element.description"
                    class="text-xs text-muted-foreground"
                  >{{ element.description }}</span>
                  <Input
                    v-if="element.type === 'input'"
                    v-model="answers[index] as string"
                    class="h-8"
                    :placeholder="element.placeholder ?? undefined"
                  />
                  <textarea
                    v-else
                    v-model="answers[index] as string"
                    rows="5"
                    :placeholder="element.placeholder ?? undefined"
                    class="min-h-24 w-full resize-y rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    :class="element.render && 'font-mono text-xs'"
                  />
                </label>
                <label
                  v-else-if="element.type === 'dropdown'"
                  class="flex flex-col gap-1.5"
                >
                  <span class="text-xs font-medium">{{ element.label }}<span
                    v-if="element.required"
                    class="text-destructive"
                  > *</span></span>
                  <span
                    v-if="element.description"
                    class="text-xs text-muted-foreground"
                  >{{ element.description }}</span>
                  <select
                    :multiple="element.multiple"
                    class="rounded-md border bg-card px-2 py-1.5 text-sm"
                    @change="event => (answers[index] = [...(event.target as HTMLSelectElement).selectedOptions].map(option => option.value).filter(Boolean))"
                  >
                    <option
                      v-if="!element.multiple"
                      value=""
                    >
                      Choose
                    </option>
                    <option
                      v-for="option in element.options"
                      :key="option"
                      :value="option"
                      :selected="(answers[index] as string[]).includes(option)"
                    >
                      {{ option }}
                    </option>
                  </select>
                </label>
                <fieldset
                  v-else-if="element.type === 'checkboxes'"
                  class="space-y-1.5"
                >
                  <legend class="text-xs font-medium">
                    {{ element.label }}
                  </legend>
                  <label
                    v-for="(option, rank) in element.options"
                    :key="rank"
                    class="flex items-start gap-2"
                  >
                    <Checkbox
                      :model-value="(answers[index] as boolean[])[rank]"
                      class="mt-0.5"
                      @update:model-value="checked => ((answers[index] as boolean[])[rank] = checked === true)"
                    />
                    <span>{{ option.label }}<span
                      v-if="option.required"
                      class="text-destructive"
                    > *</span></span>
                  </label>
                </fieldset>
              </template>
            </div>
            <div
              v-else
              class="flex min-h-64 flex-1 flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Description</span>
              <ForgeComposer
                v-model="body"
                class="min-h-0 flex-1"
                fill
                placeholder="Describe the issue"
                :repository="{ forgeKey: issuesKey, provider, kind: 'issues', baseUrl }"
              />
            </div>
            <label
              v-if="fields?.confidential"
              class="flex items-center gap-2"
            >
              <Checkbox v-model="confidential" />
              Confidential: only the members of the project who may see confidential issues see it
            </label>
          </div>
          <div
            v-if="fields && type"
            class="-m-1 flex min-w-0 flex-col gap-3 p-1 sm:overflow-y-auto"
          >
            <div
              v-if="fields.assignees"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Assignees</span>
              <ForgeFilterMenu
                v-model="assignees"
                block
                :integration="issuesKey"
                field="users"
                name="Assignees"
                :label="assignees.length ? assignees.map(name => `@${name}`).join(', ') : 'None'"
                :multiple="fields.multipleAssignees"
              />
            </div>
            <div
              v-if="fields.labels"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Labels</span>
              <ForgeFilterMenu
                v-model="labels"
                block
                :integration="issuesKey"
                field="labels"
                name="Labels"
                :label="labels.length ? labels.join(', ') : 'None'"
                multiple
              />
            </div>
            <div
              v-if="fields.milestone"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Milestone</span>
              <ForgeFilterMenu
                v-model="milestone"
                block
                :integration="issuesKey"
                field="milestones"
                name="Milestones"
                :label="milestone[0] ?? 'None'"
              />
            </div>
            <div
              v-if="type.statuses.length"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Status</span>
              <ForgeStatusMenu
                v-model="status"
                :statuses="type.statuses"
              />
            </div>
            <div
              v-if="fields.iteration"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Iteration</span>
              <ForgeFilterMenu
                v-model="iteration"
                block
                :integration="issuesKey"
                field="iterations"
                name="Iterations"
                :label="choiceLabel('iterations', iteration, 'None')"
              />
            </div>
            <div
              v-if="fields.parent && type.parents"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Parent</span>
              <ForgeFilterMenu
                v-model="parent"
                block
                :integration="issuesKey"
                :field="type.parents"
                :name="type.parents === 'epics' ? 'Epics' : 'Issues'"
                :label="choiceLabel(type.parents, parent, 'None')"
              />
            </div>
            <div
              v-if="fields.contacts"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Contacts</span>
              <ForgeFilterMenu
                v-model="contacts"
                block
                :integration="issuesKey"
                field="contacts"
                name="Contacts"
                :label="choiceLabel('contacts', contacts, 'None')"
                multiple
              />
            </div>
            <div
              v-if="fields.projects"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Projects</span>
              <ForgeFilterMenu
                v-model="projects"
                block
                :integration="issuesKey"
                field="projects"
                name="Projects"
                :label="choiceLabel('projects', projects, 'None')"
                multiple
              />
            </div>
            <template v-if="fields.dates">
              <label class="flex flex-col gap-1.5">
                <span class="text-xs text-muted-foreground">Start date</span>
                <Input
                  v-model="startDate"
                  type="date"
                  class="h-8 text-xs"
                />
              </label>
              <label class="flex flex-col gap-1.5">
                <span class="text-xs text-muted-foreground">Due date</span>
                <Input
                  v-model="dueDate"
                  type="date"
                  class="h-8 text-xs"
                />
              </label>
            </template>
            <label
              v-if="fields.weight"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Weight</span>
              <Input
                v-model="weight"
                type="number"
                min="0"
                step="1"
                class="h-8"
              />
            </label>
            <label
              v-if="fields.healthStatus"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Health status</span>
              <Select
                v-model="health"
                :options="HEALTH"
              />
            </label>
            <div
              v-if="fields.linkedItems"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">Linked issues</span>
              <Select
                v-model="linkType"
                :options="LINKS"
              />
              <ForgeFilterMenu
                v-model="linked"
                block
                :integration="issuesKey"
                field="issues"
                name="Issues"
                :label="choiceLabel('issues', linked, 'None')"
                multiple
              />
            </div>
            <label
              v-for="field in type.customFields"
              :key="field.id"
              class="flex flex-col gap-1.5"
            >
              <span class="text-xs text-muted-foreground">{{ field.name }}</span>
              <Select
                v-if="field.type === 'singleSelect'"
                :model-value="singleCustom(field.id)"
                :options="field.options.map(option => ({ value: option.id, label: option.name }))"
                placeholder="None"
                @update:model-value="value => (custom[field.id] = value ?? '')"
              />
              <select
                v-else-if="field.type === 'multiSelect'"
                v-model="custom[field.id]"
                multiple
                class="rounded-md border bg-card px-2 py-1.5 text-sm"
              >
                <option
                  v-for="option in field.options"
                  :key="option.id"
                  :value="option.id"
                >
                  {{ option.name }}
                </option>
              </select>
              <Input
                v-else
                v-model="custom[field.id] as string"
                :type="field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'"
                class="h-8"
              />
            </label>
          </div>
          <div class="space-y-2 sm:col-span-2">
            <p
              v-if="error"
              class="text-sm text-destructive"
            >
              {{ error }}
            </p>
            <div class="flex items-center justify-end gap-2">
              <span
                v-if="blocked"
                class="mr-auto text-xs text-muted-foreground"
              >{{ blocked }}</span>
              <Button
                type="button"
                variant="ghost"
                :disabled="creating"
                @click="cancel"
              >
                Cancel
              </Button>
              <Button
                type="button"
                class="gap-1.5"
                :disabled="creating || blocked !== null"
                @click="create"
              >
                <LoaderCircle
                  v-if="creating"
                  class="size-4 animate-spin"
                />
                Open the issue
              </Button>
            </div>
          </div>
        </div>
        <div
          v-if="!created && (!form || form.error)"
          class="flex justify-end"
        >
          <DialogClose as-child>
            <Button variant="ghost">
              Close
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </DialogPortal>
    <ConfirmDialog
      v-model:open="confirmOpen"
      :title="confirmAsked?.title ?? ''"
      :confirm-label="confirmAsked?.confirmLabel ?? ''"
      :cancel-label="confirmAsked?.cancelLabel"
      :safe="confirmAsked?.safe"
      @confirm="confirmAccept"
    >
      {{ confirmAsked?.body }}
    </ConfirmDialog>
  </DialogRoot>
</template>
