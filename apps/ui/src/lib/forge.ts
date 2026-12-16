import type { Component } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { CircleCheck, CircleDot, CircleX, GitMerge, GitPullRequest, GitPullRequestClosed, LoaderCircle } from '@lucide/vue'
import type { AgentDefinition, ForgeAgentAction, ForgeEntry } from '@appsys-sas/devtool-shared'
import { agentPrompt } from '@appsys-sas/devtool-shared'
import { type AgentPlace, startAgent } from '@/lib/agents'

const OPEN_CLASS = 'text-emerald-600'
const MERGED_CLASS = 'text-violet-600'

/** The icon, color and title of each state of the checks of a pull request. */
export const PULL_REQUEST_CHECKS = {
  success: { icon: CircleCheck, class: 'text-emerald-600', title: 'Checks passed' },
  pending: { icon: LoaderCircle, class: 'text-amber-500', title: 'Checks running' },
  failure: { icon: CircleX, class: 'text-destructive', title: 'Checks failed' }
} as const

/** The label and badge class of each state of the reviews of a pull request. */
export const PULL_REQUEST_REVIEWS = {
  approved: { label: 'Approved', class: 'border-transparent bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
  changesRequested: { label: 'Changes requested', class: 'border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-400' },
  required: { label: 'Review required', class: '' }
} as const

/**
 * Gives the icon of an item, telling its kind and state, and the class of its color.
 * @param entry The item.
 * @returns The icon and its class.
 */
export function forgeItemIcon (entry: ForgeEntry): { icon: Component, class: string } {
  if (entry.kind === 'issues') {
    return entry.item.state === 'open' ? { icon: CircleDot, class: OPEN_CLASS } : { icon: CircleCheck, class: MERGED_CLASS }
  }
  if (entry.item.state === 'merged') {
    return { icon: GitMerge, class: MERGED_CLASS }
  }
  if (entry.item.state === 'closed') {
    return { icon: GitPullRequestClosed, class: 'text-destructive' }
  }
  return { icon: GitPullRequest, class: entry.item.draft ? 'text-muted-foreground' : OPEN_CLASS }
}

/**
 * Gives the page of an item of an integration.
 * @param projectSlug The section declaring the integration, or holding the project declaring it.
 * @param directorySlug The project declaring it, null for the section.
 * @param integration The slug of the integration.
 * @param number The number of the item.
 * @returns The route of its page.
 */
export function forgeItemRoute (projectSlug: string, directorySlug: string | null, integration: string, number: number): RouteLocationRaw {
  const params = { projectSlug, integration, number: String(number) }
  return directorySlug ? { name: 'directory-integration-item', params: { ...params, directorySlug } } : { name: 'project-integration-item', params }
}

/**
 * Starts an action of an agent on an item of an integration, with the prompt of the action.
 * @param place Where the agent works.
 * @param entry The item.
 * @param action What the agent does.
 * @param agent The agent.
 */
export function startForgeAction (place: AgentPlace, entry: ForgeEntry, action: ForgeAgentAction, agent: AgentDefinition): void {
  startAgent(agent, place, agentPrompt(action.prompt, entry), `${action.name} #${entry.item.number}`)
}
