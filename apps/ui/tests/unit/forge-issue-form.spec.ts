import { describe, expect, it } from 'vitest'
import type { ForgeIssueFormElement } from '@appsys-sas/devtool-shared'
import { issueFormBody, issueFormDefaults, issueFormMissing } from '@/lib/forge-issue-form'

const FORM: ForgeIssueFormElement[] = [
  { type: 'markdown', value: 'Thanks' },
  { type: 'input', id: 'version', label: 'Version', description: null, placeholder: null, value: '1.0', render: null, required: true },
  { type: 'textarea', id: null, label: 'Logs', description: null, placeholder: null, value: null, render: 'shell', required: false },
  { type: 'dropdown', id: null, label: 'Browser', description: null, options: ['Firefox', 'Chrome'], multiple: true, default: 1, required: true },
  { type: 'checkboxes', id: null, label: 'Terms', description: null, options: [{ label: 'I agree', required: true }, { label: 'Later', required: false }] }
]

describe('an issue form', () => {
  it('starts with the default text and option of each element, no box checked and nothing for Markdown', () => {
    expect(issueFormDefaults(FORM)).toEqual({ 1: '1.0', 2: '', 3: ['Chrome'], 4: [false, false] })
    expect(issueFormDefaults([{ ...FORM[3], default: 5 } as ForgeIssueFormElement])).toEqual({ 0: [] })
  })

  it('names the required elements left empty, a required box not checked among them', () => {
    expect(issueFormMissing(FORM, { 1: '  ', 2: '', 3: [], 4: [false, true] })).toEqual(['Version', 'Browser', 'Terms'])
    expect(issueFormMissing(FORM, { 1: '2.0', 2: '', 3: ['Firefox'], 4: [true, false] })).toEqual([])
  })

  it('writes the description as GitHub does: a heading per element, a fence for rendered text, a task list for the boxes', () => {
    expect(issueFormBody(FORM, { 1: ' 2.0 ', 2: 'npm ERR!', 3: ['Firefox', 'Chrome'], 4: [true, false] })).toBe([
      '### Version\n\n2.0',
      '### Logs\n\n```shell\nnpm ERR!\n```',
      '### Browser\n\nFirefox, Chrome',
      '### Terms\n\n- [X] I agree\n- [ ] Later'
    ].join('\n\n'))
    expect(issueFormBody(FORM, { 1: '', 2: '', 3: [], 4: [false, false] })).toBe([
      '### Version\n\n_No response_',
      '### Logs\n\n_No response_',
      '### Browser\n\n_No response_',
      '### Terms\n\n- [ ] I agree\n- [ ] Later'
    ].join('\n\n'))
  })
})
