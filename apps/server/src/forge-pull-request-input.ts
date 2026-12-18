import type { ForgePullRequestInput } from '@appsys-sas/devtool-shared'
import { isRecord } from './forge-issue-input.js'

/** The longest title of a pull request the forges take. */
const TITLE_LENGTH = 255
/** The longest description of a pull request the forges take. */
const BODY_LENGTH = 1_048_576
/** The most people or labels a pull request is opened with. */
const LIST_LENGTH = 100
/** The longest name of a branch read. */
const BRANCH_LENGTH = 255
/** An ISO date and time, `YYYY-MM-DDTHH:MM`, with seconds and a time zone or not. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/

/**
 * Reads the name of a branch the interface sent.
 * @param value What the interface sent.
 * @returns The name, null when it is not one: empty, too long, or holding a space or a control character.
 */
export function branchOf (value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= BRANCH_LENGTH && !/[\s\p{Cc}]/u.test(value) ? value : null
}

/**
 * Reads what a pull request is opened with, as the interface sent it, refusing any value of a wrong kind or size.
 * @param value What the interface sent.
 * @returns What the pull request is opened with, or why it is refused.
 */
export function pullRequestInputOf (value: unknown): ForgePullRequestInput | string {
  if (!isRecord(value)) {
    return 'No pull request to open'
  }
  const source = branchOf(value.source)
  const target = branchOf(value.target)
  if (!source || !target) {
    return 'The branches of the pull request cannot be read'
  }
  if (source === target) {
    return 'The source and target branches are the same'
  }
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  if (!title) {
    return 'A pull request needs a title'
  }
  if (title.length > TITLE_LENGTH) {
    return `The title of a pull request holds at most ${TITLE_LENGTH} characters`
  }
  if (typeof value.body !== 'string' || value.body.length > BODY_LENGTH) {
    return `The description of a pull request is a text of at most ${BODY_LENGTH} characters`
  }
  const strings = (entry: unknown): string[] | null => (Array.isArray(entry) && entry.length <= LIST_LENGTH && entry.every(item => typeof item === 'string' && item.length > 0) ? entry as string[] : null)
  const lists = { assignees: strings(value.assignees), reviewers: strings(value.reviewers), labels: strings(value.labels) }
  const wrong = Object.entries(lists).find(([, entry]) => entry === null)?.[0]
  if (wrong) {
    return `The ${wrong} of the pull request cannot be read`
  }
  if (value.milestone !== null && !(typeof value.milestone === 'string' && value.milestone.length > 0)) {
    return 'The milestone of the pull request cannot be read'
  }
  if (value.template !== null && !(typeof value.template === 'string' && value.template.length > 0)) {
    return 'The template of the pull request cannot be read'
  }
  if (typeof value.draft !== 'boolean' || typeof value.removeSourceBranch !== 'boolean' || typeof value.squash !== 'boolean') {
    return 'The options of the pull request cannot be read'
  }
  if (value.mergeAfter !== null && !(typeof value.mergeAfter === 'string' && ISO_TIME.test(value.mergeAfter) && Number.isFinite(Date.parse(value.mergeAfter)))) {
    return 'The time before which the pull request is not merged cannot be read'
  }
  return {
    source,
    target,
    title,
    body: value.body,
    draft: value.draft,
    assignees: lists.assignees ?? [],
    reviewers: lists.reviewers ?? [],
    labels: lists.labels ?? [],
    milestone: value.milestone,
    removeSourceBranch: value.removeSourceBranch,
    squash: value.squash,
    mergeAfter: value.mergeAfter,
    template: value.template
  }
}
