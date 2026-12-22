/**
 * Gives the focus to a dialog that opens rather than to its first field or button, for one opening on its own: a text
 * or an Enter typed for what was in front until then does nothing in it.
 * @param event The `openAutoFocus` event of the content of the dialog.
 */
export function focusContent (event: Event): void {
  event.preventDefault()
  if (event.currentTarget instanceof HTMLElement) {
    event.currentTarget.focus()
  }
}
