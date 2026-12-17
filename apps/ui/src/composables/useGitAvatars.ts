import { computed, type ComputedRef, type MaybeRefOrGetter, toValue, watch } from 'vue'
import { createGlobalState, useLocalStorage } from '@vueuse/core'
import type { GitAvatarAuthor } from '@appsys-sas/devtool-shared'
import { AVATARS_PER_REQUEST } from '@appsys-sas/devtool-shared'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

/** The pictures of authors of a repository, and how to ask for those not read yet. */
export interface GitAvatars {
  /** The address of the picture of each author read, by email in lower case, null for none. */
  avatars: ComputedRef<Record<string, string | null>>
  /** Asks for the pictures of authors not read yet, an author asked for already asked again only after a while. */
  want: (authors: readonly GitAvatarAuthor[]) => void
}

/** A picture of an author kept in the browser, with when it was read; an author without one is never kept. */
interface KeptAvatar {
  url: string
  at: number
}

/** How long the authors wanted are gathered before they are asked for, in milliseconds. */
const GATHER_MS = 50
/** How long an author asked for and not answered waits before being asked again, in milliseconds. */
const ASK_AGAIN_MS = 60_000
/** How long a picture read is kept in the browser before it is asked for again, in milliseconds. */
const KEEP_MS = 24 * 60 * 60 * 1000

/** When each author was last asked for, by repository then email in lower case. */
const asked = new Map<string, Map<string, number>>()
/** The authors waiting to be asked for, by repository then email in lower case. */
const waiting = new Map<string, Map<string, string>>()
let timer: ReturnType<typeof setTimeout> | null = null

/**
 * Gives the pictures read, kept in the browser by repository then email, each picture the server sends added to them.
 * @returns The pictures kept.
 */
const useKept = createGlobalState(() => {
  const kept = useLocalStorage<Record<string, Record<string, KeptAvatar>>>('devtool-git-avatars', {})
  watch(() => gitStore.avatars.value, read => {
    const now = Date.now()
    const next = Object.fromEntries(Object.entries(readKept(kept.value)).map(([repository, avatars]) => [
      repository,
      Object.fromEntries(Object.entries(avatars).filter(([, avatar]) => now - avatar.at < KEEP_MS))
    ]))
    for (const [repository, avatars] of Object.entries(read)) {
      const newer = Object.entries(avatars).filter((entry): entry is [string, KeptAvatar] => entry[1].url !== null && now - entry[1].at < KEEP_MS && (next[repository]?.[entry[0]]?.at ?? -Infinity) < entry[1].at)
      next[repository] = { ...next[repository], ...Object.fromEntries(newer.map(([email, avatar]) => [email, { url: avatar.url, at: avatar.at }])) }
    }
    kept.value = Object.fromEntries(Object.entries(next).filter(([, avatars]) => Object.keys(avatars).length))
  })
  return kept
})

/**
 * Gives the answers of a repository read within {@link KEEP_MS}: those kept in the browser, then those of the server
 * read since, the newest answer of an author kept.
 * @param kept What the browser keeps.
 * @param repository The identifier of the repository.
 * @param now The time now.
 * @returns The address of the picture of each author, null for none, by email in lower case.
 */
function freshAnswers (kept: unknown, repository: string, now: number): Record<string, string | null> {
  const answers = new Map<string, { url: string | null, at: number }>()
  for (const [email, answer] of [...Object.entries(readKept(kept)[repository] ?? {}), ...Object.entries(gitStore.avatars.value[repository] ?? {})]) {
    if (now - answer.at < KEEP_MS && (answers.get(email)?.at ?? -Infinity) <= answer.at) {
      answers.set(email, answer)
    }
  }
  return Object.fromEntries([...answers].map(([email, answer]) => [email, answer.url]))
}

/**
 * Gives the pictures kept in the browser, any malformed part read as none.
 * @param value What the browser keeps.
 * @returns The pictures, by repository then email.
 */
function readKept (value: unknown): Record<string, Record<string, KeptAvatar>> {
  const isObject = (entry: unknown): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null && !Array.isArray(entry)
  if (!isObject(value)) {
    return {}
  }
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, Record<string, unknown>] => isObject(entry[1])).map(([repository, avatars]) => [
    repository,
    Object.fromEntries(Object.entries(avatars).filter((entry): entry is [string, KeptAvatar] => {
      const avatar = entry[1] as Partial<KeptAvatar> | null
      return isObject(avatar) && typeof avatar.at === 'number' && typeof avatar.url === 'string' && avatar.url.startsWith('https://')
    }))
  ]))
}

/**
 * Asks for the authors waiting, a request per repository and per {@link AVATARS_PER_REQUEST} authors.
 */
function flush (): void {
  timer = null
  for (const [repository, authors] of waiting) {
    const list = [...authors].map(([email, name]) => ({ email, name }))
    for (let start = 0; start < list.length; start += AVATARS_PER_REQUEST) {
      wsStore.gitAvatarsRead(repository, list.slice(start, start + AVATARS_PER_REQUEST))
    }
  }
  waiting.clear()
}

/**
 * Gives the pictures the forge of a repository shows for its authors: those read within a day, kept in the browser,
 * the others asked for as they are wanted.
 * @param repository The identifier of the repository.
 * @returns The pictures and how to ask for more.
 */
export function useGitAvatars (repository: MaybeRefOrGetter<string>): GitAvatars {
  const kept = useKept()
  const avatars = computed(() => freshAnswers(kept.value, toValue(repository), Date.now()))
  return {
    avatars,
    want: authors => {
      const id = toValue(repository)
      const times = asked.get(id) ?? new Map<string, number>()
      asked.set(id, times)
      const now = Date.now()
      const answered = freshAnswers(kept.value, id, now)
      for (const author of authors) {
        const email = author.email.toLowerCase()
        if (email === '' || Object.hasOwn(answered, email) || now - (times.get(email) ?? -Infinity) < ASK_AGAIN_MS) {
          continue
        }
        times.set(email, now)
        waiting.set(id, (waiting.get(id) ?? new Map<string, string>()).set(email, author.name))
      }
      if (waiting.size && !timer) {
        timer = setTimeout(flush, GATHER_MS)
      }
    }
  }
}
