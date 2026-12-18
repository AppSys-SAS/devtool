/** A diagram written in HTML rendered from Markdown: the element showing its source, and the source. */
export interface MermaidBlock {
  element: Element
  source: string
}

/** How many diagrams were drawn, naming each one apart. */
let drawn = 0

/** The most diagrams kept drawn. */
const KEPT_DIAGRAMS = 50

/** The diagrams drawn last, by their theme and source, null for a source that cannot be drawn. */
const kept = new Map<string, string | null>()

/** The drawing going on, the next one waiting for it since the theme of Mermaid is set for all its diagrams. */
let drawing: Promise<unknown> = Promise.resolve()

/**
 * Finds the Mermaid diagrams of HTML rendered from Markdown, as Markdown, GitLab and GitHub write them.
 * @param root The HTML.
 * @returns The diagrams, each with the element showing its source.
 */
export function mermaidBlocks (root: ParentNode): MermaidBlock[] {
  const github = [...root.querySelectorAll('section[data-type="mermaid"]')].map(section => ({
    element: section,
    source: section.querySelector('[data-plain]')?.getAttribute('data-plain') ?? section.querySelector('pre')?.textContent ?? ''
  }))
  const gitlab = [...root.querySelectorAll('code.js-render-mermaid')].map(code => ({
    element: code.closest('.markdown-code-block') ?? code.closest('pre') ?? code,
    source: code.textContent
  }))
  const markdown = [...root.querySelectorAll('pre > code.language-mermaid:not(.js-render-mermaid)')].map(code => ({
    element: code.parentElement ?? code,
    source: code.textContent
  }))
  return [...github, ...gitlab, ...markdown].filter(block => block.source.trim())
}

/**
 * Draws the Mermaid diagrams of HTML rendered from Markdown in place of their source, without scripts nor HTML labels,
 * a diagram that cannot be drawn left as its source; the diagrams drawn last are kept to show again at once.
 * @param root The HTML.
 * @param dark Whether the diagrams are drawn for a dark page.
 */
export async function drawMermaid (root: ParentNode, dark: boolean): Promise<void> {
  if (!mermaidBlocks(root).length) {
    return
  }
  const turn = drawing.then(() => drawBlocks(root, dark ? 'dark' : 'default'))
  drawing = turn.catch(() => undefined)
  await turn
}

/**
 * Draws the Mermaid diagrams of HTML in place of their source, with a theme, alone while it draws.
 * @param root The HTML.
 * @param theme The theme of Mermaid.
 */
async function drawBlocks (root: ParentNode, theme: 'dark' | 'default'): Promise<void> {
  const blocks = mermaidBlocks(root)
  const { default: mermaid } = await import('mermaid')
  for (const block of blocks) {
    const key = `${theme}\n${block.source}`
    let svg = kept.get(key)
    if (svg === undefined) {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, suppressErrorRendering: true, theme })
      drawn += 1
      svg = await mermaid.render(`forge-mermaid-${drawn}`, block.source).then(result => result.svg, () => null)
      kept.delete(key)
      kept.set(key, svg)
      if (kept.size > KEPT_DIAGRAMS) {
        kept.delete(kept.keys().next().value ?? '')
      }
    }
    if (svg) {
      const figure = document.createElement('div')
      figure.className = 'markdown-mermaid'
      figure.innerHTML = svg
      block.element.replaceWith(figure)
    }
  }
}
