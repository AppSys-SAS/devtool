import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn (...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/** The classes of the framed lists of the panel describing a project, their rows separated by a line. */
export const GROUPED_LIST = 'divide-y divide-foreground/10 overflow-hidden rounded-md border border-foreground/15 bg-muted/70 [&_.text-muted-foreground]:text-foreground/70'

/**
 * Gives the classes of the buttons of a row, shown while the row is hovered or one of them holds the focus: when they
 * push, they take no room until shown and push aside the marks following them on the row, two buttons at most, their
 * focus ring drawn inside them; otherwise they show at their place.
 * @param pushes Whether marks follow the buttons on the row.
 * @returns The classes of the group of buttons.
 */
export function hoverButtonsClass (pushes = false): string {
  if (pushes) {
    return '-my-1 -ml-2 flex max-w-0 items-center gap-0.5 overflow-hidden opacity-0 *:focus-visible:ring-inset group-hover:ml-0 group-hover:max-w-14 group-hover:opacity-100 focus-within:ml-0 focus-within:max-w-14 focus-within:opacity-100'
  }
  return '-my-1 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100'
}
