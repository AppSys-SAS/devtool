import xtermHeadless from '@xterm/headless'
import { describe, expect, it } from 'vitest'
import { infoContent } from '../../src/command-stream.js'

/**
 * Writes text in a terminal and waits for it to be parsed.
 * @param terminal The terminal.
 * @param text The text.
 * @returns Once written.
 */
async function write (terminal: InstanceType<typeof xtermHeadless.Terminal>, text: string): Promise<void> {
  await new Promise<void>(resolve => {
    terminal.write(text, resolve)
  })
}

describe('infoContent', () => {
  it('leaves the line a scrolling terminal opens after an information without its background', async () => {
    const terminal = new xtermHeadless.Terminal({ cols: 30, rows: 3, allowProposedApi: true })
    await write(terminal, 'one\r\ntwo\r\nthree')
    await write(terminal, `\r\n${infoContent('Execute Command: yarn start\n')}\r\n`)

    const buffer = terminal.buffer.active
    const rows = Array.from({ length: terminal.rows }, (_, row) => buffer.getLine(buffer.viewportY + row)!)
    const command = rows.findIndex(line => line.translateToString(true).startsWith('Execute Command'))
    expect(command).toBeGreaterThanOrEqual(0)
    expect(rows[command].getCell(0)!.isBgDefault()).toBe(false)
    for (const line of rows.slice(command + 1)) {
      expect(Array.from({ length: terminal.cols }, (_, column) => line.getCell(column)!.isBgDefault())).toEqual(Array.from({ length: terminal.cols }, () => true))
    }
    terminal.dispose()
  })

  it('colors every line of an information, never its line breaks', () => {
    expect(infoContent('first\r\nsecond\n')).toBe('\u001b[38;5;195m\u001b[48;5;27mfirst\u001b[0m\r\n\u001b[38;5;195m\u001b[48;5;27msecond\u001b[0m\n')
  })
})
