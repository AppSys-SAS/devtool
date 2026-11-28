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
