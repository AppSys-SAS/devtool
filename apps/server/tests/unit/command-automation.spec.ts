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

  it('hides a short value around an escape sequence holding a longer value, keeping the longer one hidden', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }} {{ auth://token }}')
    expect(secrets.scrub('a\u001b]0;token-123456\u0007da!')).toBe('••••\u001b]0;••••\u0007!')
  })

  it('hides a short value followed by the opening of an unfinished window title', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    expect(secrets.scrub('user ada\u001b]0;title')).toBe('user ••••\u001b]0;title')
  })

  it.each([
    ['a window title ended by the escape of a color', 'x \u001b]0;t\u001b[1mada!', 'x \u001b]0;t\u001b[1m••••!'],
    ['a cancelled window title', 'x \u001b]0;\u0018ada\u0007!', 'x \u001b]0;\u0018••••\u0007!'],
    ['an 8-bit color', 'x a\u009b1mda!', 'x ••••\u009b1m!']
  ])('hides a short value shown after %s', async (_label, text, scrubbed) => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    expect(secrets.scrub(text)).toBe(scrubbed)
  })

  it('hides a value ending in an escape sequence with that whole sequence, leaving no part of it behind', async () => {
    const secrets = secretsOf({ runShell: async () => 'a;;1;;b' })
    await secrets.resolve('{{ $(printf x) }}')
    expect(secrets.scrub('x\u001ba;;1;;b y')).toBe('x•••• y')
  })

  it('hides a longer value shown across a color change', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://token }}')
    expect(secrets.scrub('Bearer token\u001b[1m-123456 sent')).toBe('Bearer ••••\u001b[1m sent')
  })

  it.each([
    ['a shown value around a window title holding a shorter one', ['abcdefgh', 'wxyz'], 'wx\u001b]0;abcdefgh\u0007yz!', '••••\u001b]0;••••\u0007!'],
    ['a window title holding a value inside a longer shown one', ['secretvalue', 'tok1'], 'secret\u001b]0;tok1\u0007value!', '••••\u001b]0;••••\u0007!'],
    ['a value in an application program command', ['SECRET'], 'ok \u001b_Gf=100;xxSECRETyy\u001b\\ done', 'ok \u001b_Gf=100;xx****yy\u001b\\ done'],
    ['a value whose escape ends a window title', ['mypassword'], '\u001b]0;title\u001b[1mypassword ok\u0007 rest', '\u001b]0;title\u001b\\•••• ok\u0007 rest'],
    ['a value split by controls a terminal does not show', ['secret'], 'secr\u0000et sec\u0007ret', '•••• ••••'],
    ['a value on several lines written with carriage returns', ['line-one\nline-two'], 'key:\r\nline-one\r\nline-two\r\n', 'key:\r\n••••\r\n']
  ])('hides %s', async (_label, values, text, scrubbed) => {
    const secrets = secretsOf({ runShell: async command => values[Number(command)] })
    await secrets.resolve(values.map((_value, index) => `{{ $(${index}) }}`).join(' '))
    expect(secrets.scrub(text)).toBe(scrubbed)
  })

  it.each([
    ['a value inside long escape sequence parameters with the whole sequence', ['1234'], `ab\u001b[1234;${'1;'.repeat(150)}m ok`, 'ab ok'],
    ['a short value between cursor moves', ['ada'], 'user\u001b[1Cada\u001b[1Cok', 'user\u001b[1C••••\u001b[1Cok'],
    ['a short value before a next line control ending an escape sequence', ['ad'], 'x ad\u001b\u0085yz', 'x ••••\u001b\u0085yz'],
    ['values around a color, keeping the color', ['ab c', ' cd'], 'ab\u001b[31m cd! red', '••••\u001b[31m! red'],
    ['a value starting on the last byte of a long escape sequence with that sequence', ['mypassword'], `\u001b[${'1;'.repeat(150)}mypassword ok`, '•••• ok'],
    ['a value inside a cursor move, keeping the words apart', ['abcd', '1234'], 'ab\u001b[1234Gcd ok', 'ab cd ok'],
    ['a short value after the cursor comes back to a saved place', ['ada'], 'x \u001b7yy\u001b8ada ok', 'x \u001b7yy\u001b8•••• ok']
  ])('hides %s', async (_label, values, text, scrubbed) => {
    const secrets = secretsOf({ runShell: async command => values[Number(command)] })
    await secrets.resolve(values.map((_value, index) => `{{ $(${index}) }}`).join(' '))
    expect(secrets.scrub(text)).toBe(scrubbed)
  })

  it.each([
    ['a line feed', 'x ad\u001b\nyz', 'x ••••\u001b\nyz'],
    ['a tab', 'x ad\u001b[\tyz', 'x ••••\u001b[\tyz']
  ])('hides a short value followed by %s a terminal runs inside an escape sequence', async (_label, text, scrubbed) => {
    const secrets = secretsOf({ runShell: async () => 'ad' })
    await secrets.resolve('{{ $(printf ad) }}')
    expect(secrets.scrub(text)).toBe(scrubbed)
  })

  it('leaves text alone that only starts like a value', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }} {{ auth://token }}')
    expect(secrets.scrub('Tokyo to\u001b[1mken adamant ad')).toBe('Tokyo to\u001b[1mken adamant ad')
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

  it('leaves a short value alone when it ends a word started in a chunk already shown', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    for (const [chunks, shown] of [[['x', 'ada '], 'xada '], [['x\u001b[1m', 'ada\r\n'], 'x\u001b[1mada\r\n'], [['x ', 'ada '], 'x •••• ']] as const) {
      expect(shownOf(secrets, [...chunks])).toBe(shown)
    }
    const scrubber = secrets.scrubber()
    expect(scrubber.feed('x')).toBe('x')
    expect(scrubber.feed('ad')).toBe('ad')
    expect(scrubber.feed('a ada')).toBe('a ')
    expect(scrubber.flush()).toBe('••••')
  })

  it('hides a short value split at any place across two chunks around an escape sequence', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }} {{ auth://token }}')
    for (const [output, shown] of [
      ['user a\u001b[1mda, adam\r\n', 'user ••••\u001b[1m, adam\r\n'],
      ['user a\u001b]0;t\u001b\\da\r\n', 'user ••••\u001b]0;t\u001b\\\r\n'],
      ['a\u001b]0;token-123456\u0007da!\r\n', '••••\u001b]0;••••\u0007!\r\n']
    ]) {
      for (let split = 1; split < output.length; split++) {
        expect(shownOf(secrets, [output.slice(0, split), output.slice(split)])).toBe(shown)
      }
    }
  })

  it('hides the start of a short value instead of showing it once a window title outgrows what is kept', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    const shown = shownOf(secrets, [`user a\u001b]0;${'t'.repeat(300)}`, '\u0007da done'])

    expect(stripAnsi(shown)).not.toMatch(/(^|[^\p{L}])ada([^\p{L}]|$)/u)
    expect(shown).toContain(`\u001b]0;${'t'.repeat(300)}\u0007`)
  })

  it('hides a short value after an escape a terminal reads with the text that follows, however long', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    const start = `\u001b\u0001${'z'.repeat(300)} ad`
    expect(shownOf(secrets, [start, 'a!'])).toBe(`\u001b\u0001${'z'.repeat(300)} ••••!`)
  })

  it('hides the start of a short value around a hidden longer one once a window title outgrows what is kept', async () => {
    const secrets = secretsOf({ runShell: async () => '1111' })
    await secrets.resolve('{{ auth://username }} {{ $(printf 1111) }}')
    const shown = shownOf(secrets, [`x a\u001b]0;1111\u0007d\u001b]0;${'t'.repeat(300)}`, '\u0007a done'])

    expect(stripAnsi(shown)).not.toMatch(/(^|[^\p{L}])ada([^\p{L}]|$)/u)
    expect(shown).not.toContain('1111')
  })

  it.each([
    ['a string terminator', 'x\u001b\\da!', 'x\u001b\\••••!'],
    ['the escape of a color', 'y\u001b[1mda!', 'y\u001b[1m••••!']
  ])('hides a short value after a long window title ended by %s in a later chunk', async (_label, end, shownEnd) => {
    const secrets = secretsOf({ runShell: async () => 'da' })
    await secrets.resolve('{{ $(printf da) }}')
    const title = `\u001b]0;${'t'.repeat(300)}`
    expect(shownOf(secrets, [title, end])).toBe(title + shownEnd)
  })

  it('never cuts an escape sequence that a longer value could follow', async () => {
    const secrets = secretsOf({ runShell: async command => (command === 'one' ? 'bob' : 'mtok-9f2a') })
    await secrets.resolve('{{ $(one) }} {{ $(two) }}')
    expect(shownOf(secrets, ['login \u001b[32m', 'bob ok'])).toBe('login \u001b[32m•••• ok')
    const digits = secretsOf({ runShell: async command => (command === 'one' ? '1d' : '1a  ') })
    await digits.resolve('{{ $(one) }} {{ $(two) }}')
    expect(shownOf(digits, ['1 \u001b1', 'd\u001b[31m;'])).toBe('1 \u001b1d\u001b[31m;')
  })

  it('shows the same output, however it is split, as when it comes whole', async () => {
    const secrets = secretsOf({ runShell: async command => (command === 'one' ? '1' : 'daa1') })
    await secrets.resolve('{{ $(one) }} {{ $(two) }}')
    const output = '1\u001b[1mdaa1 x 1\r\n'
    for (let split = 1; split < output.length; split++) {
      expect(shownOf(secrets, [output.slice(0, split), output.slice(split)])).toBe(secrets.scrub(output))
    }
  })

  it.each([
    ['after a window title holding a value', ['x\u001b]0;tok1\u0007', 'ad!'], 'x\u001b]0;••••\u0007ad!'],
    ['glued to a hidden longer value', ['tok1ad', 'x'], '••••adx']
  ])('leaves a short value alone %s, however the output is split', async (_label, chunks, shown) => {
    const secrets = secretsOf({ runShell: async command => (command === 'one' ? 'ad' : 'tok1') })
    await secrets.resolve('{{ $(one) }} {{ $(two) }}')
    expect(shownOf(secrets, chunks)).toBe(shown)
    expect(secrets.scrub(chunks.join(''))).toBe(shown)
  })

  it('keeps a value inside an unfinished device control string until the string ends, then drops the string', async () => {
    const secrets = secretsOf({ runShell: async command => (command === 'one' ? 'qtok1' : 'ad') })
    await secrets.resolve('{{ $(one) }} {{ $(two) }}')
    const chunks = ['x\u001bP1qtok1', ' more ad\u001b\\ ad']
    expect(shownOf(secrets, chunks)).toBe('x\u001b\\ ••••')
    expect(secrets.scrub(chunks.join(''))).toBe('x\u001b\\ ••••')
  })

  it.each([
    ['in one chunk', [`\u001b[${'1;'.repeat(150)}21ad12`, ' ok'], '•••• ok'],
    ['after the start of its sequence was shown', [`\u001b[${'1;'.repeat(150)}`, '21ad12', ' ok'], `\u001b[${'1;'.repeat(150)}21a•••• ok`]
  ])('hides a value starting inside a long escape sequence and ending with a start of itself, %s', async (_label, chunks, shown) => {
    const secrets = secretsOf({ runShell: async () => '21ad12' })
    await secrets.resolve('{{ $(printf 21ad12) }}')
    expect(shownOf(secrets, chunks)).toBe(shown)
  })

  it('hides a value whose head lies in a long escape sequence and whose tail starts the end kept', async () => {
    const secrets = secretsOf({ runShell: async () => '1a1a' })
    await secrets.resolve('{{ $(printf 1a1a) }}')
    const shown = shownOf(secrets, [`\u001b[${'1;'.repeat(150)}1a`, '1a', ' ok'])

    expect(shown).not.toContain('1a1a')
    expect(stripAnsi(shown)).not.toContain('1a')
  })

  it('hides many values inside one long escape sequence in linear time', async () => {
    const secrets = secretsOf({ runShell: async () => '1234' })
    await secrets.resolve('{{ $(printf 1234) }}')
    const started = Date.now()
    const shown = shownOf(secrets, [`\u001b[${'1234;'.repeat(8000)}m ok`])

    expect(Date.now() - started).toBeLessThan(2000)
    expect(shown).toBe(' ok')
  })

  it('drops a value from the parameters of a long cursor move started in a chunk already shown, keeping the move', async () => {
    const secrets = secretsOf({ runShell: async command => (command === 'one' ? 'abcd' : '1234') })
    await secrets.resolve('{{ $(one) }} {{ $(two) }}')
    expect(shownOf(secrets, [`zz\u001b[${'1;'.repeat(150)}`, '1234Gcd ok'])).toBe(`zz\u001b[${'1;'.repeat(150)}Gcd ok`)
    expect(secrets.scrub(`ab\u001b[${'1;'.repeat(150)}1234Gcd ok`)).toBe('ab cd ok')
  })

  it.each([
    ['hides a short value after a long cursor move split across chunks', '', '1C••••'],
    ['leaves a short value alone after a long sequence with a private prefix split across chunks', '?', '1Cada']
  ])('%s', async (_label, prefix, end) => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    const start = `x\u001b[${prefix}${'1;'.repeat(150)}`
    expect(shownOf(secrets, [start, '1Cada ok'])).toBe(`${start}${end} ok`)
  })

  it('hides a short value after a cursor move ending the chunk before', async () => {
    const secrets = secretsOf()
    await secrets.resolve('{{ auth://username }}')
    expect(shownOf(secrets, ['user\u001b[1C', 'ada ok'])).toBe('user\u001b[1C•••• ok')
  })

  it('keeps little and stays fast on a value inside endless escape sequence parameters', async () => {
    const secrets = secretsOf({ runShell: async () => '1234' })
    await secrets.resolve('{{ $(printf 1234) }}')
    const scrubber = secrets.scrubber()
    const started = Date.now()
    const shown = [scrubber.feed(`\u001b[${'1234;'.repeat(13000)}`), ...Array.from({ length: 64 }, () => scrubber.feed(`${'1234;'.repeat(800)}12`))].join('')
    const kept = scrubber.flush()

    expect(Date.now() - started).toBeLessThan(2000)
    expect(kept.length).toBeLessThan(300)
    expect(shown + kept).not.toContain('1234')
  })

  it('hides many short values around window titles holding longer ones in linear time', async () => {
    const secrets = secretsOf({ runShell: async () => 'tok1' })
    await secrets.resolve('{{ auth://username }} {{ $(printf tok1) }}')
    const started = Date.now()
    const shown = shownOf(secrets, ['a\u001b]0;tok1\u0007da '.repeat(16384)])

    expect(Date.now() - started).toBeLessThan(2000)
    expect(shown).toBe('••••\u001b]0;••••\u0007 '.repeat(16384))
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
