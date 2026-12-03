import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const folder = process.env.E2E_FOLDER ?? ''
const configPath = path.join(folder, 'devtool', 'config.yml')
const instancesFolder = path.join(folder, 'state', 'appsys', 'devtool', 'instances')

/**
 * Reads the devtools listed for the desktop applications.
 * @returns The content of each file of the instances folder.
 */
async function listed (): Promise<Record<string, unknown>[]> {
  const names = (await readdir(instancesFolder).catch(() => [])).filter(name => /^\d+\.json$/.test(name))
  return Promise.all(names.map(async name => JSON.parse(await readFile(path.join(instancesFolder, name), 'utf8')) as Record<string, unknown>))
}

test.describe('listing for desktop applications', () => {
  let original: string

  test.beforeEach(async () => {
    original = await readFile(configPath, 'utf8')
  })

  test.afterEach(async ({ page }) => {
    await writeFile(configPath, original)
    await page.goto('/')
    await page.getByRole('button', { name: 'Rescan Config Paths' }).click()
    await expect.poll(async () => (await listed()).length).toBe(1)
  })

  test('lists the running devtool, answers its identity and stops listing and answering when exposeToDesktop turns off', async ({ page, request }) => {
    await expect.poll(async () => (await listed()).length).toBe(1)
    const [instance] = await listed()
    const identity = await (await request.get('/devtool.json')).json() as Record<string, unknown>
    expect(identity).toEqual({ format: 1, pid: instance.pid, name: instance.name, displayName: instance.displayName, version: instance.version, startedAt: instance.startedAt })
    expect(instance).toMatchObject({ serverPort: 16730, uiUrl: 'http://127.0.0.1:16730' })

    await writeFile(configPath, original.replace(/^adt:\n/m, 'adt:\n  exposeToDesktop: false\n'))
    await page.goto('/')
    await page.getByRole('button', { name: 'Rescan Config Paths' }).click()

    await expect.poll(listed).toEqual([])
    expect((await request.get('/devtool.json')).status()).toBe(404)
  })
})
