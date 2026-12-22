import { describe, expect, it } from 'vitest'
import MarkdownIt from 'markdown-it'
import { markdownTasks, toggleTask } from '@/lib/markdown-tasks'

describe('the tasks of a Markdown text', () => {
  it('writes the box of a task as the forges render it, any other item kept as written', () => {
    const markdown = new MarkdownIt()
    markdown.core.ruler.after('inline', 'task-lists', markdownTasks)
    expect(markdown.render('- [ ] Open\n- [x] Done\n- [~] Other')).toBe('<ul>\n<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> Open</li>\n<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled checked> Done</li>\n<li>[~] Other</li>\n</ul>\n')
  })
})

describe('toggleTask', () => {
  it('checks and unchecks the task of a box, the rest of the text kept', () => {
    expect(toggleTask('Intro\n\n- [ ] One\n- [X] Two\n', 0, true, 2)).toBe('Intro\n\n- [x] One\n- [X] Two\n')
    expect(toggleTask('Intro\n\n- [ ] One\n- [X] Two\n', 1, false, 2)).toBe('Intro\n\n- [ ] One\n- [ ] Two\n')
    expect(toggleTask('- [ ] One\r\n- [ ] Two\r\n', 1, true, 2)).toBe('- [ ] One\r\n- [x] Two\r\n')
  })

  it('finds the tasks of ordered, nested and quoted lists', () => {
    const body = '1. [ ] One\n   - [ ] Inside\n\n> - [ ] Quoted\n\n- - [ ] Twice'
    expect(toggleTask(body, 1, true, 4)).toBe(body.replace('[ ] Inside', '[x] Inside'))
    expect(toggleTask(body, 2, true, 4)).toBe(body.replace('[ ] Quoted', '[x] Quoted'))
    expect(toggleTask(body, 3, true, 4)).toBe(body.replace('[ ] Twice', '[x] Twice'))
  })

  it('leaves out what only looks like a task: a comment, a block of code, an inapplicable or an escaped one', () => {
    const body = '<!--\n- [ ] Hidden\n-->\n\n```\n- [ ] Fenced\n```\n\n    - [ ] Indented\n\n- [~] Inapplicable\n- \\[ ] Escaped\n- [ ] Real'
    expect(toggleTask(body, 0, true, 1)).toBe(body.replace('[ ] Real', '[x] Real'))
  })

  it('changes nothing when the tasks are not those shown, or the task is so already', () => {
    expect(toggleTask('- [ ] One', 0, true, 2)).toBeNull()
    expect(toggleTask('- [ ] One', 1, true, 1)).toBeNull()
    expect(toggleTask('- [x] One', 0, true, 1)).toBeNull()
  })
})
