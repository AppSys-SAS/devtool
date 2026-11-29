const NAMES = new Set(['node_modules', 'package-lock.json', 'data', '.DS_Store', '.devtool-locks'])
const RECORDS = ['session.json', 'sync.json']

/**
 * Tells whether a path of an example is something running it creates: installed packages and their lock
 * file, data, locks, and the sign-in and synchronization records with their locks and temporary copies.
 * @param relativePath Path from the folder of the example, with `/` or the separator of the system.
 * @returns True when one of its folders or its name is created by a run.
 */
export function isRuntimeFile (relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some(name => NAMES.has(name) || RECORDS.some(record => name === record || name.startsWith(`${record}.`)))
}
