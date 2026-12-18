import { computed, shallowRef, type ShallowRef, type WritableComputedRef } from 'vue'

/** What a confirmation asks. */
export interface Confirmation {
  title: string
  /** What happens, told under the title. */
  body: string
  /** The words of the button confirming. */
  confirmLabel: string
  /** Whether the action loses nothing, its button then not drawn as destructive. */
  safe?: boolean
  /** The words of the button not confirming, Cancel by default. */
  cancelLabel?: string
}

/** A confirmation asked through one dialog, and its answer. */
export interface ConfirmState {
  /** The confirmation asked, null when none is. */
  asked: Readonly<ShallowRef<Confirmation | null>>
  /** Whether the dialog shows; closing it without confirming answers no. */
  open: WritableComputedRef<boolean>
  /**
   * Asks the person to confirm an action.
   * @param confirmation What is asked.
   * @returns Whether the person confirmed.
   */
  confirm: (confirmation: Confirmation) => Promise<boolean>
  /** Answers yes, from the button confirming. */
  accept: () => void
}

/**
 * Asks the person to confirm actions through one dialog: a new question answers no to the one it replaces, and closing
 * the dialog answers no once the click that closes it has had the chance to confirm.
 * @returns The confirmation asked and its answers.
 */
export function useConfirm (): ConfirmState {
  const asked = shallowRef<Confirmation | null>(null)
  let answer: ((confirmed: boolean) => void) | null = null

  /**
   * Gives the answer to the confirmation waiting, once.
   * @param confirmed Whether the person confirmed.
   */
  function settle (confirmed: boolean): void {
    const waiting = answer
    answer = null
    asked.value = null
    waiting?.(confirmed)
  }

  return {
    asked,
    open: computed({
      get: () => asked.value !== null,
      set: value => {
        if (!value && answer) {
          const waiting = answer
          setTimeout(() => {
            if (answer === waiting) {
              settle(false)
            }
          })
        }
      }
    }),
    confirm: confirmation => {
      settle(false)
      asked.value = confirmation
      return new Promise(resolve => {
        answer = resolve
      })
    },
    accept: () => settle(true)
  }
}
