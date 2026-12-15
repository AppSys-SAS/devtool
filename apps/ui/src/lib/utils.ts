import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn (...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/**
 * Gives the classes of the buttons of a row shown on demand: with a width to open to, they take no room until shown
 * and push aside the marks following them on the row; without one, they fade in at their place.
 * @param shown Whether the buttons show.
 * @param open The class of their width once shown, such as `max-w-14`, when marks follow them on the row; null when
 * nothing follows them.
 * @returns The classes of the group of buttons.
 */
export function hoverButtonsClass (shown: boolean, open: string | null = null): string {
  if (open) {
    return `-my-1 flex items-center gap-0.5 overflow-hidden transition-[max-width,margin,opacity] duration-100 motion-reduce:transition-none ${shown ? `ml-0 opacity-100 ${open}` : '-ml-2 max-w-0 opacity-0'}`
  }
  return `-my-1 flex items-center gap-0.5 transition-opacity duration-100 motion-reduce:transition-none ${shown ? 'opacity-100' : 'opacity-0'}`
}
