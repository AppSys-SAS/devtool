import type { ForgeCustomFieldValue, ForgeIssueInput, ForgeLinkType } from '@appsys-sas/devtool-shared'

/** The longest title of an issue the forges take. */
const TITLE_LENGTH = 255
/** The longest description of an issue the forges take. */
const BODY_LENGTH = 1_048_576
/** The most values a list of an issue takes: people, labels, linked issues, contacts, projects. */
const LIST_LENGTH = 100
/** An ISO date, `YYYY-MM-DD`. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const HEALTH_STATUSES = new Set(['onTrack', 'needsAttention', 'atRisk'])
const LINK_TYPES = new Set<ForgeLinkType>(['related', 'blocks', 'blockedBy'])

/**
 * Reads what an issue is opened with, as the interface sent it, refusing any value of a wrong kind or size.
 * @param value What the interface sent.
 * @returns What the issue is opened with, or why it is refused.
 */
export function issueInputOf (value: unknown): ForgeIssueInput | string {
  if (!isRecord(value)) {
    return 'No issue to open'
  }
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  if (!title) {
    return 'An issue needs a title'
  }
  if (title.length > TITLE_LENGTH) {
    return `The title of an issue holds at most ${TITLE_LENGTH} characters`
  }
  if (typeof value.body !== 'string' || value.body.length > BODY_LENGTH) {
    return `The description of an issue is a text of at most ${BODY_LENGTH} characters`
  }
  const strings = (entry: unknown): string[] | null => (Array.isArray(entry) && entry.length <= LIST_LENGTH && entry.every(item => typeof item === 'string' && item.length > 0) ? entry as string[] : null)
  const text = (entry: unknown): string | null | undefined => (entry === null ? null : typeof entry === 'string' && entry.length > 0 ? entry : undefined)
  const date = (entry: unknown): string | null | undefined => (entry === null ? null : typeof entry === 'string' && ISO_DATE.test(entry) ? entry : undefined)
  const linked = isRecord(value.linkedItems) ? value.linkedItems : null
  const linkedIds = linked ? strings(linked.ids) : null
  const linkType = linked && typeof linked.type === 'string' && LINK_TYPES.has(linked.type as ForgeLinkType) ? linked.type as ForgeLinkType : null
  const customFields = Array.isArray(value.customFields) && value.customFields.length <= LIST_LENGTH ? value.customFields.map(customFieldOf) : null
  const lists = { assignees: strings(value.assignees), labels: strings(value.labels), contacts: strings(value.contacts), projects: strings(value.projects) }
  const single = {
    milestone: text(value.milestone),
    startDate: date(value.startDate),
    dueDate: date(value.dueDate),
    status: text(value.status),
    iteration: text(value.iteration),
    parent: text(value.parent),
    template: text(value.template)
  }
  if (typeof value.type !== 'string' || value.type.length > TITLE_LENGTH) {
    return 'The type of the issue cannot be read'
  }
  const wrong = [...Object.entries(lists).filter(([, entry]) => entry === null), ...Object.entries(single).filter(([, entry]) => entry === undefined)][0]?.[0]
  if (wrong) {
    return `The ${wrong} of the issue cannot be read`
  }
  if (typeof value.confidential !== 'boolean') {
    return 'Whether the issue is confidential cannot be read'
  }
  if (value.weight !== null && !(Number.isInteger(value.weight) && (value.weight as number) >= 0)) {
    return 'The weight of an issue is a whole number from 0'
  }
  if (value.healthStatus !== null && !HEALTH_STATUSES.has(value.healthStatus as string)) {
    return 'The health status of the issue cannot be read'
  }
  if (!linkedIds || !linkType) {
    return 'The issues linked to the issue cannot be read'
  }
  if (!customFields || customFields.some(field => field === null)) {
    return 'The custom fields of the issue cannot be read'
  }
  return {
    title,
    body: value.body,
    type: value.type,
    confidential: value.confidential,
    assignees: lists.assignees ?? [],
    labels: lists.labels ?? [],
    milestone: single.milestone ?? null,
    startDate: single.startDate ?? null,
    dueDate: single.dueDate ?? null,
    weight: value.weight as number | null,
    healthStatus: value.healthStatus as ForgeIssueInput['healthStatus'],
    status: single.status ?? null,
    iteration: single.iteration ?? null,
    parent: single.parent ?? null,
    linkedItems: { ids: linkedIds, type: linkType },
    contacts: lists.contacts ?? [],
    projects: lists.projects ?? [],
    customFields: customFields as ForgeCustomFieldValue[],
    template: single.template ?? null
  }
}

/**
 * Reads the value of a custom field, as the interface sent it.
 * @param value What the interface sent.
 * @returns The value, null when it is of no kind a custom field takes.
 */
function customFieldOf (value: unknown): ForgeCustomFieldValue | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) {
    return null
  }
  const { id } = value
  switch (value.type) {
    case 'singleSelect':
    case 'multiSelect':
      return Array.isArray(value.options) && value.options.length <= LIST_LENGTH && value.options.every(option => typeof option === 'string') && (value.type === 'multiSelect' || value.options.length === 1)
        ? { id, type: value.type, options: value.options }
        : null
    case 'number':
      return typeof value.value === 'number' && Number.isFinite(value.value) ? { id, type: 'number', value: value.value } : null
    case 'date':
      return typeof value.value === 'string' && ISO_DATE.test(value.value) ? { id, type: 'date', value: value.value } : null
    case 'text':
      return typeof value.value === 'string' && value.value.length <= BODY_LENGTH ? { id, type: 'text', value: value.value } : null
    default:
      return null
  }
}

/**
 * Tells whether a value the interface sent is an object.
 * @param value The value.
 * @returns Whether it is an object, not an array.
 */
export function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
