import { shallowReactive, type InjectionKey } from 'vue'

/** The dialogs from the last to the first: one never opens while another before it is open, but waits for it to close. */
export const DIALOG_PRIORITY = { ordinary: 0, form: 1, secret: 2, agent: 3 } as const

/** The dialogs open or waiting to open, with their priority. */
export const openDialogs = shallowReactive(new Map<symbol, number>())

/** The class of the level a dialog shows at, for the lists opened from it to show over it. */
export const DIALOG_LEVEL: InjectionKey<string> = Symbol('dialog-level')
