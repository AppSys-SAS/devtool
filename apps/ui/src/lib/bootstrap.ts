import type { BootstrapTaskPayload } from '@appsys-sas/devtool-shared'

/**
 * Tells where an entry of the bootstrap stands, and why.
 * @param task The entry.
 * @returns The text shown.
 */
function statusText (task: BootstrapTaskPayload): string {
  switch (task.status) {
    case 'unchecked': return task.checking ? 'Checking…' : 'Not checked yet'
    case 'done': return 'Nothing to do'
    case 'unknown': return `Could not be checked: ${task.failure}`
    case 'todo': return task.failure === null ? task.reason : `${task.reason} (could not be checked: ${task.failure})`
    case 'running': return 'Running…'
  }
}

/**
 * Tells where an entry of the bootstrap stands, with when it was checked.
 * @param task The entry.
 * @returns The text shown, the date in the format of the browser.
 */
export function bootstrapText (task: BootstrapTaskPayload): string {
  if (!task.checkedAt || task.status === 'running') {
    return statusText(task)
  }
  return `${statusText(task)} · checked ${new Date(task.checkedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}`
}
