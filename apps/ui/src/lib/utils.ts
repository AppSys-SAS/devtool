import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn (...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/**
 * Gives the classes of the buttons of a row, shown for the pointer on demand and while one of them holds the focus:
 * when they push, they take no room until shown and push aside the marks following them on the row, two buttons at
 * most, their focus ring drawn inside them; otherwise they fade in at their place.
 * @param shown Whether the buttons show for the pointer.
 * @param pushes Whether marks follow the buttons on the row.
 * @returns The classes of the group of buttons.
 */
export function hoverButtonsClass (shown: boolean, pushes = false): string {
  if (pushes) {
    return `-my-1 flex items-center gap-0.5 overflow-hidden transition-[max-width,margin,opacity] duration-100 motion-reduce:transition-none *:focus-visible:ring-inset ${shown ? 'ml-0 max-w-14 opacity-100' : '-ml-2 max-w-0 opacity-0 focus-within:ml-0 focus-within:max-w-14 focus-within:opacity-100'}`
  }
  return `-my-1 flex items-center gap-0.5 transition-opacity duration-100 motion-reduce:transition-none ${shown ? 'opacity-100' : 'opacity-0 focus-within:opacity-100'}`
}
