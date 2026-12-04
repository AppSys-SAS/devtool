import net, { type AddressInfo } from 'node:net'

/**
 * Finds ports free on this machine.
 * @param count How many ports.
 * @returns Distinct free ports.
 */
export async function freePorts (count: number): Promise<number[]> {
  const probes = Array.from({ length: count }, () => net.createServer())
  await Promise.all(probes.map(async probe => new Promise<void>(resolve => {
    probe.listen(0, '127.0.0.1', resolve)
  })))
  const ports = probes.map(probe => (probe.address() as AddressInfo).port)
  await Promise.all(probes.map(async probe => new Promise(resolve => {
    probe.close(resolve)
  })))
  return ports
}

/**
 * Tells whether a TCP connection to a port of this machine opens.
 * @param port The port.
 * @returns True when it opens.
 */
export async function connects (port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}
