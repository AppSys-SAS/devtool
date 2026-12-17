import { shallowRef, watch } from 'vue'
import { createGlobalState, useEventListener } from '@vueuse/core'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

/** The edits of a file of a checkout not written yet: its text, and the fingerprint of the file they started from. */
export interface GitDraft {
  text: string
  written: string
}

/**
 * Names the draft of a file of a checkout.
 * @param repository The identifier of the repository.
 * @param checkout The folder of the checkout.
 * @param file The path of the file.
 * @returns The key of its draft.
 */
export function draftKey (repository: string, checkout: string, file: string): string {
  return JSON.stringify([repository, checkout, file])
}

/**
 * Keeps the edits of files not written yet for the whole page, as VS Code keeps the buffers it has not saved: a file
 * left and shown again keeps them, closing the page while some are kept asks first, and a write of edits takes the
 * fingerprint of the file written as the one they start from, whatever the page shows meanwhile.
 * @returns The drafts by key, the writes in flight by key, and how to change them.
 */
export const useGitDrafts = createGlobalState(() => {
  const drafts = shallowRef<Record<string, GitDraft>>({})
  /** The text of each write in flight, by key. */
  const saving = shallowRef<Record<string, string>>({})
  /** The text of the last write of each file that succeeded, by key. */
  const savedText = new Map<string, string>()
  /** The text of each write whose answer the connection lost, by key, until the file is read again. */
  const uncertain = new Map<string, string>()
  useEventListener(globalThis.window, 'beforeunload', event => {
    if (Object.keys(drafts.value).length) {
      event.preventDefault()
    }
  })
  watch(gitStore.saved, () => {
    for (const answer of gitStore.takeSaved()) {
      const key = draftKey(answer.repository, answer.checkout, answer.path)
      const text = saving.value[key]
      const { [key]: _done, ...left } = saving.value
      saving.value = left
      if (answer.written !== null && text !== undefined) {
        savedText.set(key, text)
        rebase(key, answer.written)
      }
    }
  })
  watch(wsStore.ready, ready => {
    if (!ready) {
      Object.entries(saving.value).forEach(([key, text]) => uncertain.set(key, text))
      saving.value = {}
    }
  })

  /**
   * Settles a write whose answer was lost once the file is read again: the edits then start from the file read when it
   * holds the text written.
   * @param key The key of the draft.
   * @param text The text of the file read.
   * @param written The fingerprint of the file read.
   */
  function settle (key: string, text: string, written: string): void {
    const sent = uncertain.get(key)
    uncertain.delete(key)
    if (sent !== undefined && sent === text) {
      savedText.set(key, sent)
      rebase(key, written)
    }
  }

  /**
   * Notes a write of edits sent, until its answer.
   * @param key The key of the draft.
   * @param text The text written.
   */
  function startSaving (key: string, text: string): void {
    saving.value = { ...saving.value, [key]: text }
  }

  /**
   * Tells whether the edits of a file are the text its last write gave it.
   * @param key The key of the draft.
   * @returns True when the file holds them.
   */
  function isWritten (key: string): boolean {
    const draft = drafts.value[key]
    return draft !== undefined && savedText.get(key) === draft.text
  }

  /**
   * Keeps the edits of a file, the fingerprint they started from kept once taken.
   * @param key The key of the draft.
   * @param text The text edited.
   * @param written The fingerprint of the file the edits start from, taken only for a new draft.
   */
  function keep (key: string, text: string, written: string): void {
    if (!(key in drafts.value)) {
      savedText.delete(key)
    }
    drafts.value = { ...drafts.value, [key]: { text, written: drafts.value[key]?.written ?? written } }
  }

  /**
   * Takes another file as the one the edits start from, once the file was written.
   * @param key The key of the draft.
   * @param written The fingerprint of the file now.
   */
  function rebase (key: string, written: string): void {
    const draft = drafts.value[key]
    if (draft) {
      drafts.value = { ...drafts.value, [key]: { ...draft, written } }
    }
  }

  /**
   * Throws the edits of a file away.
   * @param key The key of the draft.
   */
  function drop (key: string): void {
    savedText.delete(key)
    uncertain.delete(key)
    if (key in drafts.value) {
      const { [key]: _dropped, ...kept } = drafts.value
      drafts.value = kept
    }
  }

  return { drafts, saving, keep, rebase, drop, startSaving, isWritten, settle }
})
