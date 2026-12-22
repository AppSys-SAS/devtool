import { expect, test } from '@playwright/test'
import { TASK_BOXES, toggleTask } from '../../apps/ui/src/lib/markdown-tasks.js'

const BODY = '<table><tr><td>\n\n- [ ] In a cell\n\n</td></tr></table>\n\n| Done |\n| --- |\n| [ ] |\n\n- [ ] Tight\n\n1. [ ] Loose\n\n   More\n\n- [~] Inapplicable\n'
const BOX = '<input type="checkbox" class="task-list-item-checkbox">'
const RENDERED = `
  <table><tr><td><ul><li class="task-list-item">${BOX} In a cell</li></ul></td></tr></table>
  <table><tr><th>Done</th></tr><tr><td>${BOX}</td></tr></table>
  <ul><li class="task-list-item">${BOX} Tight</li></ul>
  <ol><li class="task-list-item"><p>${BOX} Loose</p><p>More</p></li></ol>
  <ul><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" data-inapplicable> Inapplicable</li></ul>`

test('the boxes that can be checked are the tasks found in the text, those of a list inside a table included', async ({ page }) => {
  await page.setContent(RENDERED)
  const boxes = await page.locator(TASK_BOXES).evaluateAll(found => found.map(box => box.closest('li')?.textContent?.trim().split('\n')[0] ?? 'cell'))

  expect(boxes).toEqual(['In a cell', 'Tight', 'LooseMore'])
  expect(toggleTask(BODY, 0, true, boxes.length)).toBe(BODY.replace('[ ] In a cell', '[x] In a cell'))
  expect(toggleTask(BODY, 2, true, boxes.length)).toBe(BODY.replace('[ ] Loose', '[x] Loose'))
})
