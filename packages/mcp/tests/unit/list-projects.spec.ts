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
})
