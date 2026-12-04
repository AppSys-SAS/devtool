import { describe, expect, it } from 'vitest'
import { certificateDomainOf, loadBalancerAddress, serviceUrl } from '../../src/network.js'
import type { AdtDefinition, LoadBalancerCertificate } from '../../src/types.js'

/**
 * Builds the part of a configuration telling how its load balancer is reached.
 * @param port - The port of the load balancer.
 * @param certificates - The domains of its certificates.
 * @param publicPort - The port browsers reach it on, null for its own port.
 * @returns The configuration.
 */
function configOf (port: number, certificates: string[], publicPort: number | null = null): { adt: AdtDefinition, loadBalancers: Record<string, LoadBalancerCertificate> } {
  return {
    adt: { ports: { server: 6730, loadBalancer: port, public: publicPort } } as AdtDefinition,
    loadBalancers: Object.fromEntries(certificates.map(domain => [domain, {} as LoadBalancerCertificate]))
  }
}

describe('loadBalancerAddress', () => {
  it('serves HTTPS once a certificate is declared', () => {
    expect(loadBalancerAddress(configOf(6731, ['.example.dev']))).toEqual({ port: 6731, secure: true })
  })

  it('serves plain HTTP without certificate', () => {
    expect(loadBalancerAddress(configOf(6731, []))).toEqual({ port: 6731, secure: false })
  })

  it('gives the public port browsers reach it on, when set', () => {
    expect(loadBalancerAddress(configOf(6731, ['.example.dev'], 443))).toEqual({ port: 443, secure: true })
  })
})

describe('certificateDomainOf', () => {
  it('gives the first domain of a certificate the host belongs to', () => {
    expect(certificateDomainOf('adt.example.dev', ['.other.dev', '.example.dev', '.dev'])).toBe('.example.dev')
    expect(certificateDomainOf('example.dev', ['.example.dev'])).toBe('.example.dev')
  })

  it('finds no certificate for a host outside every domain', () => {
    expect(certificateDomainOf('adt.example.dev', ['.other.dev'])).toBeNull()
    expect(certificateDomainOf('badexample.dev', ['.example.dev'])).toBeNull()
    expect(certificateDomainOf('adt.example.dev', [])).toBeNull()
  })
})

describe('serviceUrl', () => {
  it.each([
    ['HTTPS on its default port', 443, true, 'https://web.example.dev'],
    ['HTTPS on another port', 17731, true, 'https://web.example.dev:17731'],
    ['plain HTTP on its default port', 80, false, 'http://web.example.dev'],
    ['plain HTTP on another port', 6731, false, 'http://web.example.dev:6731'],
    ['plain HTTP on the default port of HTTPS', 443, false, 'http://web.example.dev:443'],
    ['HTTPS on the default port of plain HTTP', 80, true, 'https://web.example.dev:80']
  ])('gives the URL of a host for %s', (_label, port, secure, url) => {
    expect(serviceUrl('web.example.dev', { port, secure })).toBe(url)
  })
})
