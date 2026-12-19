import type { InjectionKey } from 'vue'
import type { Confirmation } from '@/composables/useConfirm'
import type { ForgeAction, ForgeKind, ForgePendingComment, ForgePermissions } from '@appsys-sas/devtool-shared'

/** What the parts of the page of an item of a forge need to act on it. */
export interface ForgeItemContext {
  /**
   * Does something to the item, or to one of its comments, discussions or checks.
   * @param action What is done.
   * @returns Why the forge refused it or could not be reached, null once done.
   */
  act: (action: ForgeAction) => Promise<string | null>
  /**
   * Opens a link of the forge: in the devtool when it shows what it leads to, else in a new window.
   * @param href The address of the link.
   */
  openLink: (href: string) => void
  /** The name of the forge, telling what it allows, such as internal notes on GitLab. */
  provider: string | null
  /** The integration the item belongs to, `<section>[/<project>]/<slug>`. */
  forgeKey: string
  /** What the item is. */
  kind: ForgeKind
  /** The address of the repository on the forge, which the links of its texts are relative to. */
  baseUrl: string
  /** What the person may do with the item, null before it is read. */
  permissions: ForgePermissions | null
  /** Whether a review of the person waits to be submitted, holding comments or not yet. */
  reviewing: boolean
  /** The comments waiting in the review of the person that the discussions read from the forge do not hold. */
  pending: ForgePendingComment[]
  /** The username of the author of the item, null when unknown. */
  author: string | null
  /**
   * Adds a quote to the comment of the item being written, and moves to it.
   * @param block The Markdown of the quote.
   */
  quote: (block: string) => Promise<void>
  /**
   * Gives the text the devtool keeps as being written in a place about the item.
   * @param slot The place, such as `comment` or `reply:<discussion>`.
   * @returns The text, null for none or until the devtool tells it.
   */
  draftOf: (slot: string) => string | null
  /**
   * Keeps the text being written in a place about the item, or forgets it.
   * @param slot The place.
   * @param text The text, null or blank to forget it.
   */
  keepDraft: (slot: string, text: string | null) => void
  /**
   * Asks the person to confirm an action before it reaches the forge.
   * @param confirmation What is asked.
   * @returns Whether the person confirmed.
   */
  confirm: (confirmation: Confirmation) => Promise<boolean>
  /** The identifiers of the code suggestions put aside to be applied together. */
  suggestionBatch: string[]
  /**
   * Puts a code suggestion aside to be applied with the others, or takes it back.
   * @param id The identifier of the suggestion.
   */
  toggleSuggestion: (id: string) => void
}

/** The context the page of an item of a forge gives its parts. */
export const FORGE_ITEM_CONTEXT: InjectionKey<ForgeItemContext> = Symbol('forge item')
