/** How often a list of pull requests or issues shown is read again, as the person can choose it, in seconds; 0 for never. */
export const LIST_REFRESHES: { value: string, label: string, seconds: number }[] = [
  { value: 'off', label: 'Off', seconds: 0 },
  { value: '5s', label: '5s', seconds: 5 },
  { value: '10s', label: '10s', seconds: 10 },
  { value: '30s', label: '30s', seconds: 30 },
  { value: '1m', label: '1m', seconds: 60 },
  { value: '5m', label: '5m', seconds: 300 },
  { value: '15m', label: '15m', seconds: 900 },
  { value: '30m', label: '30m', seconds: 1800 },
  { value: '1h', label: '1h', seconds: 3600 },
  { value: '2h', label: '2h', seconds: 7200 },
  { value: '1d', label: '1d', seconds: 86_400 }
]

/** How often a list is read again until the person chooses. */
export const DEFAULT_LIST_REFRESH = '1m'

/**
 * Gives a list read again: its first page as read now, then, when the list goes on after that page, the entries read
 * before beyond it, those the first page now holds left out.
 * @param fresh The first page, as read now.
 * @param more Whether the list goes on after the first page.
 * @param known The entries read before, every page read included.
 * @param numberOf Gives the number of an entry.
 * @returns The entries.
 */
export function refreshedEntries<T> (fresh: T[], more: boolean, known: T[], numberOf: (entry: T) => number): T[] {
  if (!more) {
    return fresh
  }
  const numbers = new Set(fresh.map(numberOf))
  return [...fresh, ...known.slice(fresh.length).filter(entry => !numbers.has(numberOf(entry)))]
}
