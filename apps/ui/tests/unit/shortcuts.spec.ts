import type { IntegrationDefinition } from '@appsys-sas/devtool-shared'
import { describe, expect, it, vi } from 'vitest'
import { integrationShortcuts } from '@/lib/shortcuts'

vi.mock('@/router', () => ({ default: { push: vi.fn() } }))

/**
 * Builds a web integration.
 * @param slug The slug of the integration.
 * @param embed Whether it is shown in a page of the devtool.
 * @returns The integration.
 */
function integration (slug: string, embed: boolean): IntegrationDefinition {
  return { slug, name: slug.toUpperCase(), type: 'web', icon: 'lucide:app-window', url: `https://${slug}.example.dev`, embed, provider: null, agentActions: [], agentPrompts: {}, badge: false, refresh: 0, mcp: null, mcpTarget: null }
}

describe('integration shortcuts', () => {
  const integrations = [integration('mail', false), integration('docs', true)]

  it('gives the integrations of the configuration listed, in order, their pages under no section', () => {
    const shortcuts = integrationShortcuts(integrations, [
      { type: 'integration', slug: 'docs', index: 0 },
      { type: 'integration', slug: 'ghost', index: 0 },
      { type: 'command', slug: 'mail', index: 0 },
      { type: 'integration', slug: 'mail', index: 0 }
    ])
    expect(shortcuts.map(({ key, name, icon, route }) => ({ key, name, icon, route }))).toEqual([
      { key: 'integration:docs', name: 'DOCS', icon: 'lucide:app-window', route: { name: 'integration', params: { integration: 'docs' } } },
      { key: 'integration:mail', name: 'MAIL', icon: 'lucide:app-window', route: null }
    ])
  })

  it('gives the integrations of a section their pages under the section', () => {
    const [shortcut] = integrationShortcuts(integrations, [{ type: 'integration', slug: 'docs', index: 0 }], 'web')
    expect(shortcut.route).toEqual({ name: 'project-integration', params: { projectSlug: 'web', integration: 'docs' } })
  })
})
