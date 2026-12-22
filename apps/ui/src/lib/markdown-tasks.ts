import MarkdownIt, { type StateCore } from 'markdown-it'

/**
 * The boxes of the tasks of a rendered text that can be checked: those of the items of its lists, wherever the lists
 * are, without those a forge marks as inapplicable nor those a cell of a table holds outside any list.
 */
export const TASK_BOXES = 'input.task-list-item-checkbox:not([data-inapplicable], :is(td, th) > input)'

/** Why a task is not saved when its line cannot be told from the text. */
export const TASK_NOT_FOUND = 'This task was not found in the text: edit the text to change it'

/** The start of the text of a task. */
const TASK = /^\[([ xX])\] /

/** The line of a task in Markdown: the markers of its lists and quotes, then the mark of its box. */
const TASK_LINE = /^((?:[\s>]|[-*+]\s|\d+[.)]\s)*\[)([ xX])(?=\]\s)/

/**
 * Finds the texts of the items of the lists of a document that are tasks.
 * @param tokens The parsed document.
 * @returns The place of the text of each task among the tokens, in the order of the document.
 */
function taskTexts (tokens: StateCore['tokens']): number[] {
  return tokens.flatMap((token, index) => {
    const first = token.type === 'inline' ? token.children?.[0] : undefined
    return first?.type === 'text' && TASK.test(first.content) && tokens[index - 2]?.type === 'list_item_open' ? [index] : []
  })
}

/**
 * Turns the items of a list starting with `[ ]` or `[x]` into read-only checkboxes, written as the forges render them.
 * @param state The parsed document.
 */
export function markdownTasks (state: StateCore): void {
  for (const index of taskTexts(state.tokens)) {
    const children = state.tokens[index].children ?? []
    const checked = !children[0].content.startsWith('[ ]')
    children[0].content = children[0].content.replace(TASK, '')
    const checkbox = new state.Token('html_inline', '', 0)
    checkbox.content = `<input type="checkbox" class="task-list-item-checkbox" disabled${checked ? ' checked' : ''}> `
    children.unshift(checkbox)
    state.tokens[index - 2].attrJoin('class', 'task-list-item')
  }
}

const parser = new MarkdownIt({ html: true })

/**
 * Checks or unchecks a task of a Markdown text, from the place of its box among those of the rendered text.
 * @param body The text.
 * @param index The place of the task among the tasks.
 * @param checked Whether the task is done.
 * @param total How many tasks the rendered text shows.
 * @returns The text with the task changed, null when its tasks are not those shown or the task is so already.
 */
export function toggleTask (body: string, index: number, checked: boolean, total: number): string | null {
  const lines = body.split('\n')
  const tokens = parser.parse(body, {})
  const places = taskTexts(tokens).map(place => tokens[place].map?.[0] ?? -1).filter(place => TASK_LINE.test(lines[place] ?? ''))
  const place = places[index]
  const task = place === undefined ? null : TASK_LINE.exec(lines[place])
  if (!task || places.length !== total || (task[2] !== ' ') === checked) {
    return null
  }
  lines[place] = `${task[1]}${checked ? 'x' : ' '}${lines[place].slice(task[0].length)}`
  return lines.join('\n')
}
