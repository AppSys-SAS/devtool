import { expect, test } from '@playwright/test'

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
 * Opens the session of an agent the devtool does not know yet and calls one of its tools, the call waiting for
 * someone to accept the agent in the interface.
 * @param name - The name the agent gives.
 * @returns The text of the answer to the call, once someone answered.
 */
async function callAsNewAgent (name: string): Promise<string> {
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
  const call = await postMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }, session)
  return call.text()
}

test.describe('dialogs', () => {
  test('puts the request of an agent over a command waiting for an answer, then gives the command back', async ({ page }) => {
    await page.goto('/p/demo/d/app')
    await page.getByRole('button', { name: /^Ask/ }).locator('..').getByRole('button', { name: 'Start' }).click()
    const command = page.getByRole('dialog', { name: 'Ask' })
    await expect(command).toContainText('Name?')

    const answer = callAsNewAgent('e2e-agent')
    const request = page.getByRole('dialog', { name: /^New client: e2e-agent/ })
    await request.getByRole('button', { name: 'Deny' }).click()
    await expect(request).toBeHidden()
    expect(await answer).toContain('did not accept the client e2e-agent')

    await command.getByRole('textbox').fill('ada')
    await command.getByRole('button', { name: 'Send' }).click()
    await expect(command).toContainText('hi-ada')
    await command.getByRole('button', { name: 'Close' }).click()
    await expect(command).toBeHidden()
  })
})
