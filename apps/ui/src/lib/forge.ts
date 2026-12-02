import type { Component } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { CircleCheck, CircleDot, GitMerge, GitPullRequest, GitPullRequestClosed } from '@lucide/vue'
import type { AgentDefinition, ForgeAgentAction, ForgeEntry } from '@appsys-sas/devtool-shared'
import { agentPrompt } from '@appsys-sas/devtool-shared'
import { type AgentPlace, startAgent } from '@/lib/agents'

const OPEN_CLASS = 'text-emerald-600'
const MERGED_CLASS = 'text-violet-600'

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
 * @param place The section or project declaring the integration.
 * @param integration The slug of the integration.
 * @param number The number of the item.
 * @returns The route of its page.
 */
export function forgeItemRoute (place: AgentPlace, integration: string, number: number): RouteLocationRaw {
  const params = { projectSlug: place.projectSlug, integration, number: String(number) }
  return place.directorySlug ? { name: 'directory-integration-item', params: { ...params, directorySlug: place.directorySlug } } : { name: 'project-integration-item', params }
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
