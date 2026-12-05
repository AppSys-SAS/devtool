import { expect, test } from '@playwright/test'
import { callAsNewAgent } from '../mcp.js'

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
