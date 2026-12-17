import { describe, expect, it } from 'vitest'
import { authorHue, authorInitials } from '@/lib/git'

describe('the pictures drawn for authors without one', () => {
  it('takes the first letters of the first two words of the name, else of the email', () => {
    expect(authorInitials('Ada Lovelace', 'ada@example.dev')).toBe('AL')
    expect(authorInitials('jean-pierre martin', 'jp@example.dev')).toBe('JP')
    expect(authorInitials('ada', 'ada@example.dev')).toBe('A')
    expect(authorInitials('  ', 'bob@example.dev')).toBe('B')
    expect(authorInitials('', '')).toBe('?')
  })

  it('gives an email the same hue every time, whatever its case', () => {
    expect(authorHue('Ada@Example.dev')).toBe(authorHue('ada@example.dev'))
    expect(authorHue('ada@example.dev')).toBeGreaterThanOrEqual(0)
    expect(authorHue('ada@example.dev')).toBeLessThan(360)
    expect(authorHue('ada@example.dev')).not.toBe(authorHue('bob@example.dev'))
  })
})
