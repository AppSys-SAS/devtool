import { expect, type Page } from '@playwright/test'

const MCP_URL = 'http://127.0.0.1:16730/mcp'
const PROTOCOL_VERSION = '2025-11-25'

/**
 * Sends a JSON-RPC message to the MCP server of the devtool.
 * @param body - The message.
 * @param session - The session of the agent, null before it is opened.
 * @returns The response of the server.
 */
function postMcp (body: object, session: string | null): Promise<Response> {
  return fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'accept': 'application/json, text/event-stream',
      ...(session ? { 'mcp-session-id': session, 'mcp-protocol-version': PROTOCOL_VERSION } : {})
    },
    body: JSON.stringify(body)
  })
}

/**
 * Denies the requests of agents still waiting, none left for the next test.
 * @param page - A page of the devtool, its connections not replaced by the test.
 */
export async function denyRequests (page: Page): Promise<void> {
  await page.evaluate(async () => new Promise<void>(resolve => {
    const socket = new WebSocket(`ws://${window.location.host}/ws/`)
    let pending: { id: string }[] = []
    let ready = false
    socket.onmessage = event => {
      const { type, data } = JSON.parse(event.data as string) as { type: string, data: { pending: { id: string }[] } }
      if (type === 'mcpState') {
        pending = data.pending
      } else if (type === 'ready') {
        ready = true
      } else {
        return
      }
      if (ready && !pending.length) {
        socket.close()
        resolve()
      } else if (ready) {
        socket.send(JSON.stringify({ type: 'mcpAnswer', data: { id: pending[0].id, answer: 'deny', inputs: null } }))
      }
    }
  }))
}

/**
 * Opens the session of an agent the devtool does not know yet and calls one of its tools, the call waiting for
 * someone to accept the agent in the interface.
 * @param name - The name the agent gives.
 * @param tool - The tool called.
 * @param args - The arguments of the tool.
 * @returns The text of the answer to the call, once someone answered.
 */
export async function callAsNewAgent (name: string, tool = 'list_projects', args: Record<string, unknown> = {}): Promise<string> {
  const initialize = await postMcp({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name, version: '1.0.0' } }
  }, null)
  const session = initialize.headers.get('mcp-session-id')
  await initialize.text()
  expect(session).toBeTruthy()
  await (await postMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, session)).text()
  const call = await postMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }, session)
  return call.text()
}
