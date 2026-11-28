import { stripAnsi } from '@appsys-sas/devtool-shared'
import { describe, expect, it } from 'vitest'
import { CommandSecrets, findInvalidValueBlocks } from '../../src/command-automation.js'
import type { CommandSecretsOptions } from '../../src/command-automation.js'

const USER: Record<string, string> = { token: 'token-123456', username: 'ada', groups: 'dev,ops' }

/**
 * Builds the reader of value blocks of a command, the signed-in developer being Ada.
 * @param options - Options overriding the defaults.
 * @returns The reader.
 */
function secretsOf (options: Partial<CommandSecretsOptions> = {}): CommandSecrets {
  return new CommandSecrets({
    account: null,
    folder: '/tmp',
    runShell: async command => `${command}\n`,
    readAuth: async value => {
      if (!(value in USER)) {
        throw new Error(`auth://${value}: no ${value}`)
      }
      return USER[value]
    },
    ...options
  })
}

describe('findInvalidValueBlocks', () => {
  it('accepts every value source', () => {
    expect(findInvalidValueBlocks('{{ op://vault/item/field }} {{ file://.env#/KEY }} {{ $(whoami) }} {{ auth://token }} {{ auth://groups }}')).toEqual([])
  })

  it('reports unknown sources and unknown values of the signed-in developer', () => {
    expect(findInvalidValueBlocks('{{ vault }} {{ auth://password }} {{ auth:// }}')).toEqual(['{{ vault }}', '{{ auth://password }}', '{{ auth:// }}'])
  })
})

describe('CommandSecrets', () => {
  it('reads the values of the signed-in developer and hides them from the output', async () => {
    const secrets = secretsOf()
    expect(await secrets.resolve('Bearer {{ auth://token }} for {{ auth://username }} in {{ auth://groups }}')).toBe('Bearer token-123456 for ada in dev,ops')
    expect(secrets.scrub('sent token-123456, groups dev,ops')).toBe('sent ••••, groups ••••')
  })

  it('hides a value shorter than four characters as a whole word only', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    expect(secrets.scrub('Signed in as ada (ada@example.dev), from Canada, adam and _ada')).toBe('Signed in as •••• (••••@example.dev), from Canada, adam and _ada')
  })

  it('hides a short value after a terminal color, not in the escape sequence', async () => {
    const secrets = secretsOf({ runShell: async () => 'm' })
    await secrets.resolve('{{ auth://username }} {{ $(printf m) }}')
    expect(secrets.scrub('\u001b[1mada\u001b[0m m')).toBe('\u001b[1m••••\u001b[0m ••••')
  })

  it('counts a combining mark as part of a word', async () => {
    const secrets = secretsOf({ runShell: async () => 'ab' })
    await secrets.resolve('{{ $(printf ab) }}')
    const accented = `x${String.fromCharCode(0x301)}ab`
    expect(secrets.scrub(`${accented} ab`)).toBe(`${accented} ••••`)
  })

  it('hides a value inside a window title or the address of a link, keeping no part of it', async () => {
    const secrets = secretsOf({ runShell: async () => 's3cr3t' })
    await secrets.resolve('{{ $(printf s3cr3t) }}')
    expect(secrets.scrub('\u001b]0;user s3cr3t\u0007ok')).toBe('\u001b]0;user ••••\u0007ok')
    expect(secrets.scrub('\u001b]8;;https://h/?t=s3cr3t\u001b\\link\u001b]8;;\u001b\\')).toBe('\u001b]8;;https://h/?t=••••\u001b\\link\u001b]8;;\u001b\\')
  })

  it('keeps the escape sequences inside a hidden value after its mask', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    expect(secrets.scrub('user a\u001b[1mda\u001b[0m!')).toBe('user ••••\u001b[1m\u001b[0m!')
  })

  it('leaves a short value alone when it is part of a word split by a terminal escape sequence', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    expect(secrets.scrub('ada\u001b[0mm, \u001b[1mada\u001b[0m')).toBe('ada\u001b[0mm, \u001b[1m••••\u001b[0m')
  })

  it('leaves the parameters of terminal escape sequences alone', async () => {
    const secrets = secretsOf({ runShell: async () => '1' })
    await secrets.resolve('{{ $(printf 1) }}')
    expect(secrets.scrub('\u001b[1;32mok 1\u001b[0m \u001b(B1')).toBe('\u001b[1;32mok ••••\u001b[0m \u001b(B••••')
  })

  it('hides a longer value whole although it holds a shorter one', async () => {
    const secrets = secretsOf({ runShell: async () => 'ada-2024!' })
    await secrets.resolve('{{ auth://username }} {{ $(printf pw) }}')
    expect(secrets.scrub('pw ada-2024! for ada')).toBe('pw •••• for ••••')
  })

  it('hides a short value made of pattern characters literally', async () => {
    const secrets = secretsOf({ runShell: async () => 'a.b' })
    await secrets.resolve('{{ $(printf a.b) }}')
    expect(secrets.scrub('a.b axb (a.b)')).toBe('•••• axb (••••)')
  })

  it('checks the boundary only on the sides of a short value that are word characters', async () => {
    for (const [value, text, scrubbed] of [['ab ', 'login ab c', 'login ••••c'], ['.b', 'a.b', 'a••••']]) {
      const secrets = secretsOf({ runShell: async () => value })
      await secrets.resolve('{{ $(printf x) }}')
      expect(secrets.scrub(text)).toBe(scrubbed)
    }
  })

  it('leaves the output alone for a short value without letter nor digit', async () => {
    for (const value of ['', ' ', '-']) {
      const secrets = secretsOf({ runShell: async () => value })
      await secrets.resolve('{{ $(printf x) }}')
      expect(secrets.scrub('a - b')).toBe('a - b')
    }
  })

  it('reads the other sources as before', async () => {
    expect(await secretsOf().resolve('{{ $(echo hi) }}!')).toBe('echo hi!')
  })

  it('fails when the identity provider gives no such value', async () => {
    await expect(secretsOf().resolve('{{ auth://email }}')).rejects.toThrow('auth://email: no email')
  })
})

describe('OutputScrubber', () => {
  /**
   * Gives what a scrubber shows of an output delivered in chunks, the output kept at the end included.
   * @param secrets - The values to hide.
   * @param chunks - The chunks of the output.
   * @returns The output shown, joined.
   */
  function shownOf (secrets: CommandSecrets, chunks: string[]): string {
    const scrubber = secrets.scrubber()
    return chunks.map(chunk => scrubber.feed(chunk)).join('') + scrubber.flush()
  }

  it('hides a long value split at any place across two chunks', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://token }}')
    const output = 'Bearer token-123456 sent\r\n'
    for (let split = 1; split < output.length; split++) {
      expect(shownOf(secrets, [output.slice(0, split), output.slice(split)])).toBe('Bearer •••• sent\r\n')
    }
  })

  it('hides a short value split at any place across two chunks, and leaves a longer word alone', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    for (const [output, shown] of [['user ada, adam\r\n', 'user ••••, adam\r\n'], ['\u001b[1mada\u001b[0m\r\n', '\u001b[1m••••\u001b[0m\r\n']]) {
      for (let split = 1; split < output.length; split++) {
        expect(shownOf(secrets, [output.slice(0, split), output.slice(split)])).toBe(shown)
      }
    }
  })

  it('never cuts through a value already in the output', async () => {
    const secrets = secretsOf({ runShell: async () => 'abab' })
    await secrets.resolve('{{ $(printf abab) }}')
    expect(shownOf(secrets, ['x abab', 'ab y'])).toBe('x ••••ab y')
  })

  it('keeps the end that could become a value until what follows tells, and shows it on flush', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    const scrubber = secrets.scrubber()
    expect(scrubber.feed('Name: ad')).toBe('Name: ')
    expect(scrubber.pending).toBe(true)
    expect(scrubber.flush()).toBe('ad')
    expect(scrubber.feed('done\r\n')).toBe('done\r\n')
    expect(scrubber.pending).toBe(false)
  })

  it('shows a long run of a value overlapping itself as it comes, without keeping it all', async () => {
    const secrets = secretsOf({ runShell: async () => '8080' })
    await secrets.resolve('{{ $(printf 8080) }}')
    const scrubber = secrets.scrubber()
    const started = Date.now()
    const shown = Array.from({ length: 16 }, () => scrubber.feed('80'.repeat(500))).join('')
    const kept = scrubber.flush()

    expect(Date.now() - started).toBeLessThan(2000)
    expect(kept.length).toBeLessThan(8)
    expect(shown + kept).toBe('••••'.repeat(4000))
  })

  it('shows a long run of two values overlapping each other as it comes, without keeping it all', async () => {
    const secrets = secretsOf({ runShell: async command => (command === 'first' ? 'abcd' : 'cdab') })
    await secrets.resolve('{{ $(first) }} {{ $(second) }}')
    const scrubber = secrets.scrubber()
    const started = Date.now()
    const shown = Array.from({ length: 16 }, () => scrubber.feed('abcd'.repeat(250))).join('')
    const kept = scrubber.flush()

    expect(Date.now() - started).toBeLessThan(2000)
    expect(kept.length).toBeLessThan(8)
    expect(shown + kept).toBe('••••'.repeat(4000))
  })

  it('hides the start of a short value instead of showing it once escape sequences outgrow what is kept', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    const shown = shownOf(secrets, [`user ad${'\u001b[1m'.repeat(80)}`, 'a done'])

    expect(stripAnsi(shown)).not.toMatch(/(^|[^\p{L}])ada([^\p{L}]|$)/u)
    expect(stripAnsi(shown)).toContain('a done')
  })

  it('keeps no more than the longest value and an escape sequence behind a short value followed by escape sequences only', async () => {
    const secrets = secretsOf({ runShell: async () => 'ok1' })
    await secrets.resolve('{{ $(printf ok1) }}')
    const scrubber = secrets.scrubber()
    const escapes = '\u001b[?25l\u001b[?25h'.repeat(80)
    const shown = [scrubber.feed('x ok1'), ...Array.from({ length: 300 }, () => scrubber.feed(escapes))].join('')
    const kept = scrubber.flush()

    expect(kept.length).toBeLessThan(300)
    expect(shown + kept).toBe(`x ••••${escapes.repeat(300)}`)
  })

  it('keeps an unfinished escape sequence for the next chunk', async () => {
    const secrets = secretsOf({ runShell: async () => '1' })
    await secrets.resolve('{{ $(printf 1) }}')
    const scrubber = secrets.scrubber()
    expect(scrubber.feed('ok \u001b[1')).toBe('ok ')
    expect(scrubber.feed(';32m1 \u001b[0m\r\n')).toBe('\u001b[1;32m•••• \u001b[0m\r\n')
  })
})
