import DOMPurify from 'dompurify'
import type { ForgeSuggestion } from '@appsys-sas/devtool-shared'

/** A link to a file uploaded to a project of a forge: the secret of its folder, then its name. */
const UPLOAD_LINK = /\/uploads\/([\da-f]{32})\/([^/?#]+)/

/**
 * Sanitizes HTML shown in the interface, its links opened in a new tab without access to the interface, and without the
 * `data-forge-*` attributes, which only the interface itself writes to tell what its hover card shows.
 */
export const purify = DOMPurify(window)
purify.addHook('uponSanitizeAttribute', (_node, attribute) => {
  if (attribute.attrName.startsWith('data-forge-')) {
    attribute.keepAttr = false
  }
})
purify.addHook('afterSanitizeAttributes', node => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
})

/**
 * Makes the HTML of a forge show from the devtool: images loaded lazily by the forge given their address, every address
 * served by the devtool for a file uploaded to the forge, or made absolute from the address of the forge.
 * @param root The HTML.
 * @param baseUrl The address the links and images of the HTML are relative to, undefined to keep them as written.
 * @param media The address of the devtool serving each file uploaded to the forge, by its path among the uploads.
 */
export function adoptForgeHtml (root: DocumentFragment, baseUrl: string | undefined, media: Record<string, string> | undefined): void {
  for (const image of root.querySelectorAll('img[data-src]')) {
    image.setAttribute('src', image.getAttribute('data-src') ?? '')
  }
  for (const element of root.querySelectorAll('[src], [href]')) {
    for (const name of ['src', 'href']) {
      const value = element.getAttribute(name)
      if (value) {
        element.setAttribute(name, forgeAddress(value, baseUrl, media))
      }
    }
  }
}

/**
 * Shows each code suggestion a forge rendered as its new lines alone as the lines it replaces and the lines it adds,
 * drawn as GitHub draws its own suggestions.
 * @param root The HTML of the forge, changed in place.
 * @param suggestions The changes the suggestions make, in the order of the text.
 */
export function showSuggestions (root: DocumentFragment, suggestions: readonly Pick<ForgeSuggestion, 'from' | 'to'>[]): void {
  const blocks = root.querySelectorAll('pre[data-canonical-lang="suggestion"]')
  blocks.forEach((block, index) => {
    const suggestion = suggestions[index]
    if (!suggestion) {
      return
    }
    const shown = document.createElement('div')
    shown.className = 'js-suggested-changes-blob'
    const title = document.createElement('div')
    title.className = 'border-bottom'
    title.textContent = 'Suggested change'
    const table = document.createElement('table')
    const body = table.createTBody()
    for (const [text, kind] of [[suggestion.from, 'deletion'], [suggestion.to, 'addition']] as const) {
      for (const line of text.replace(/\n$/, '').split('\n')) {
        const cell = body.insertRow().insertCell()
        cell.className = `blob-code-inner blob-code-${kind}`
        cell.textContent = line
      }
    }
    shown.append(title, table)
    const wrapper = block.parentElement?.classList.contains('markdown-code-block') ? block.parentElement : block
    wrapper.replaceWith(shown)
  })
}

/**
 * Gives the address a link or an image of a text of a forge is shown from: the devtool for a file uploaded to the
 * forge, else the address made absolute from the address of the forge.
 * @param value The address as written.
 * @param baseUrl The address it is relative to, undefined to keep it as written.
 * @param media The address of the devtool serving each file uploaded to the forge, by its path among the uploads.
 * @returns The address shown.
 */
export function forgeAddress (value: string, baseUrl: string | undefined, media: Record<string, string> | undefined): string {
  const upload = UPLOAD_LINK.exec(value)
  const served = upload ? media?.[`${upload[1]}/${upload[2]}`] : undefined
  try {
    return served ?? (baseUrl ? new URL(value, baseUrl).href : value)
  } catch {
    return value
  }
}

/**
 * Tells the paths among the uploads of a forge of the files a text links, as the devtool serves them.
 * @param text The text, in Markdown.
 * @returns The paths, `<secret>/<name>`.
 */
export function forgeUploads (text: string): string[] {
  return [...text.matchAll(new RegExp(UPLOAD_LINK.source, 'g'))].map(found => `${found[1]}/${found[2]}`)
}

/**
 * Sanitizes a piece of the HTML of a forge, shown in a line of text.
 * @param html The HTML.
 * @param baseUrl The address its links are relative to.
 * @param media The address of the devtool serving each file uploaded to the forge, by its path among the uploads.
 * @returns The sanitized HTML.
 */
export function forgeHtml (html: string, baseUrl: string | undefined, media?: Record<string, string>): string {
  const template = document.createElement('template')
  template.innerHTML = html
  adoptForgeHtml(template.content, baseUrl, media)
  return purify.sanitize(template.innerHTML)
}
