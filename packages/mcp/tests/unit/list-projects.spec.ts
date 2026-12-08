import type { McpRules } from '@appsys-sas/devtool-shared'
import { describe, expect, it } from 'vitest'
import { environmentTools } from '../../src/environment.js'
import type { McpHost } from '../../src/host.js'
import type { McpCall } from '../../src/tool.js'

const READABLE = { read: { level: 'allow', from: 'test' } } as McpRules

/**
 * Lists the URLs of the service of a project, its load balancer on a port and with or without certificates.
 * @param port - The port of the load balancer.
 * @param certificates - The domains of its certificates.
 * @returns The URLs of the service.
 */
async function serviceUrls (port: number, certificates: string[]): Promise<string[]> {
  const host = {
    config: {
      adt: { ports: { server: 6730, loadBalancer: port } },
      loadBalancers: Object.fromEntries(certificates.map(domain => [domain, {}])),
      integrations: [],
      dns: null,
      warnings: [],
      projects: {
        main: {
          slug: 'main',
          name: 'Main',
          path: '/work',
          missing: false,
          restore: null,
          mcp: READABLE,
          directories: {
            web: {
              slug: 'web',
              name: 'Web',
              path: '/work/web',
              missing: false,
              restore: null,
              mcp: READABLE,
              files: {},
              dependencies: [],
              loadBalancer: { web: { slug: 'web', hosts: ['web.example.dev'], targets: [], prefix: '/app' } }
            }
          }
        }
      }
    }
  } as unknown as McpHost
  const tool = environmentTools(host).find(candidate => candidate.name === 'list_projects')
  const result = (await tool?.run({}, {} as McpCall)) as { sections: { projects: { services: { urls: string[] }[] }[] }[] }
  return result.sections[0].projects[0].services[0].urls
}

describe('list_projects', () => {
  it('gives the URLs of the services on the port of the load balancer', async () => {
    expect(await serviceUrls(17731, ['.example.dev'])).toEqual(['https://web.example.dev:17731/app'])
  })

  it('leaves the port out when it is the default of HTTPS', async () => {
    expect(await serviceUrls(443, ['.example.dev'])).toEqual(['https://web.example.dev/app'])
  })

  it('gives plain HTTP URLs when no certificate is declared', async () => {
    expect(await serviceUrls(6731, [])).toEqual(['http://web.example.dev:6731/app'])
  })

  it('lists the dependencies of a project, leaving out those on a project agents may not read', async () => {
    const HIDDEN = { read: { level: 'deny', from: 'test' } } as McpRules
    const dependency = (project: string): Record<string, unknown> => ({ key: `${project}:dir`, project, kind: 'dir', name: null, value: `/work/${project}`, from: null, chosen: false, worktrees: [], unavailable: null })
    const project = (slug: string, mcp: McpRules, dependencies: unknown[] = []): Record<string, unknown> => ({ slug, name: slug, path: `/work/${slug}`, missing: false, restore: null, mcp, files: {}, dependencies, loadBalancer: {} })
    const host = {
      config: {
        adt: { ports: { server: 6730, loadBalancer: 6731 } },
        loadBalancers: {},
        integrations: [],
        dns: null,
        warnings: [],
        projects: {
          main: { slug: 'main', name: 'Main', path: '/work', missing: false, restore: null, worktree: null, mcp: READABLE, directories: { web: project('web', READABLE, [dependency('api'), dependency('vault'), dependency('ops')]), api: project('api', READABLE), vault: project('vault', HIDDEN) } },
          secret: { slug: 'secret', name: 'Secret', path: '/secret', missing: false, restore: null, worktree: null, mcp: HIDDEN, directories: { ops: project('ops', READABLE) } }
        }
      }
    } as unknown as McpHost
    const tool = environmentTools(host).find(candidate => candidate.name === 'list_projects')
    const result = (await tool?.run({}, {} as McpCall)) as { sections: { projects: { project: string, dependencies: { dependency: string }[] }[] }[] }
    expect(result.sections).toHaveLength(1)
    expect(result.sections[0].projects.find(candidate => candidate.project === 'web')?.dependencies.map(entry => entry.dependency)).toEqual(['api:dir'])
  })
})
