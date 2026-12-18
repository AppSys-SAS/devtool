import type { ForgeIssueFormElement } from '@appsys-sas/devtool-shared'

/** The answer given to an element of an issue form: a text, the options chosen, or the boxes checked. */
export type IssueFormAnswer = string | string[] | boolean[]

/**
 * Gives the answers an issue form starts with: the default value of its texts, the default option of its dropdowns,
 * no box checked.
 * @param form The elements of the form.
 * @returns The answer of each element, by its rank; none for Markdown.
 */
export function issueFormDefaults (form: readonly ForgeIssueFormElement[]): Record<number, IssueFormAnswer> {
  return Object.fromEntries(form.flatMap((element, index): [number, IssueFormAnswer][] => {
    switch (element.type) {
      case 'markdown':
        return []
      case 'input':
      case 'textarea':
        return [[index, element.value ?? '']]
      case 'dropdown':
        return [[index, element.default !== null && element.options[element.default] !== undefined ? [element.options[element.default]] : []]]
      case 'checkboxes':
        return [[index, element.options.map(() => false)]]
    }
  }))
}

/**
 * Names the elements of an issue form required and left empty: a text or a dropdown without answer, a required box not
 * checked.
 * @param form The elements of the form.
 * @param answers The answer of each element, by its rank.
 * @returns The labels of the elements missing.
 */
export function issueFormMissing (form: readonly ForgeIssueFormElement[], answers: Record<number, IssueFormAnswer>): string[] {
  return form.flatMap((element, index) => {
    const answer = answers[index]
    switch (element.type) {
      case 'input':
      case 'textarea':
        return element.required && !(typeof answer === 'string' && answer.trim()) ? [element.label] : []
      case 'dropdown':
        return element.required && !(Array.isArray(answer) && answer.length) ? [element.label] : []
      case 'checkboxes':
        return element.options.some((option, rank) => option.required && !(Array.isArray(answer) && answer[rank] === true)) ? [element.label] : []
      default:
        return []
    }
  })
}

/**
 * Writes the description of an issue from the answers to its form, as GitHub writes it: a heading per element, its
 * answer below, `_No response_` for none, a text rendered as code in a fence, the boxes as a task list.
 * @param form The elements of the form.
 * @param answers The answer of each element, by its rank.
 * @returns The description, in Markdown.
 */
export function issueFormBody (form: readonly ForgeIssueFormElement[], answers: Record<number, IssueFormAnswer>): string {
  return form.flatMap((element, index) => {
    const answer = answers[index]
    switch (element.type) {
      case 'markdown':
        return []
      case 'input':
      case 'textarea': {
        const text = typeof answer === 'string' ? answer.trim() : ''
        const shown = !text ? '_No response_' : element.type === 'textarea' && element.render ? `\`\`\`${element.render}\n${text}\n\`\`\`` : text
        return [`### ${element.label}\n\n${shown}`]
      }
      case 'dropdown': {
        const chosen = Array.isArray(answer) ? answer.filter((entry): entry is string => typeof entry === 'string') : []
        return [`### ${element.label}\n\n${chosen.length ? chosen.join(', ') : '_No response_'}`]
      }
      case 'checkboxes':
        return [`### ${element.label}\n\n${element.options.map((option, rank) => `- [${Array.isArray(answer) && answer[rank] === true ? 'X' : ' '}] ${option.label}`).join('\n')}`]
    }
  }).join('\n\n')
}
