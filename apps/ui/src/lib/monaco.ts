import * as monaco from 'monaco-editor/editor'
import 'monaco-editor/features/register.all'
import 'monaco-editor/languages/definitions/register.all'
import 'monaco-editor/languages/features/json/register'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/languages/features/json/json.worker?worker'
import { watch } from 'vue'
import { parseDocument } from 'yaml'
import '@/lib/monaco-diff'
import type { EditorTheme } from '@/lib/palettes'
import appearanceStore from '@/stores/appearance'

globalThis.MonacoEnvironment = {
  /**
   * Starts the worker of a language service, or of the editor services for the other languages.
   * @param _workerId The identifier of the worker.
   * @param label The language the worker serves.
   * @returns The worker.
   */
  getWorker (_workerId: string, label: string): Worker {
    return label === 'json' ? new JsonWorker() : new EditorWorker()
  }
}

/** The file names, extensions and name patterns Monaco does not associate with their language out of the box. */
const FILE_LANGUAGES: monaco.languages.ILanguageExtensionPoint[] = [
  { id: 'ini', extensions: ['.env', '.toml', '.conf'], filenames: ['.npmrc'], filenamePatterns: ['.env.*'] },
  { id: 'shell', extensions: ['.zsh'], filenames: ['Makefile', '.zshrc', '.bashrc', '.profile'] },
  { id: 'json', extensions: ['.jsonc', '.json5'] },
  { id: 'dockerfile', filenamePatterns: ['Dockerfile.*'] }
]
FILE_LANGUAGES.forEach(language => monaco.languages.register(language))

/**
 * Highlights a Vue single-file component block by block, each as the language its `lang` attribute names, else HTML
 * for its template, TypeScript for its script and CSS for its style; a block ends at its closing tag at the start of
 * a line.
 */
const VUE_LANGUAGE: monaco.languages.IMonarchLanguage = {
  defaultToken: '',
  tokenPostfix: '.vue',
  tokenizer: {
    root: [
      [/<!--/, 'comment', '@comment'],
      [/^(<)(template)\b/, ['delimiter', { token: 'tag', next: '@block.template.html' }]],
      [/^(<)(script)\b/, ['delimiter', { token: 'tag', next: '@block.script.typescript' }]],
      [/^(<)(style)\b/, ['delimiter', { token: 'tag', next: '@block.style.css' }]],
      [/^(<)([\w-]+)\b/, ['delimiter', { token: 'tag', next: '@block.$2.plaintext' }]],
      [/[^<]+/, ''],
      [/</, '']
    ],
    comment: [
      [/-->/, 'comment', '@pop'],
      [/[^-]+/, 'comment'],
      [/./, 'comment']
    ],
    block: [
      [/(lang)(\s*=\s*)(["']?)([\w-]+)(["']?)/, ['attribute.name', 'delimiter', 'attribute.value', { token: 'attribute.value', switchTo: '@block.$S2.$4' }, 'attribute.value']],
      [/\/>/, 'delimiter', '@pop'],
      [/>/, { token: 'delimiter', next: '@body.$S2.$S3', nextEmbedded: '$S3' }],
      [/(<\/)([\w-]+)(\s*>)/, ['delimiter', 'tag', { token: 'delimiter', next: '@pop' }]],
      [/[\w\-:@#.]+/, 'attribute.name'],
      [/=/, 'delimiter'],
      [/"[^"]*"|'[^']*'/, 'attribute.value'],
      [/\s+/, '']
    ],
    body: [
      [/^<\/$S2\s*>/, { token: '@rematch', next: '@pop', nextEmbedded: '@pop' }]
    ]
  }
}
monaco.languages.register({ id: 'vue', extensions: ['.vue'], aliases: ['Vue', 'vue'] })
monaco.languages.setMonarchTokensProvider('vue', VUE_LANGUAGE)
monaco.languages.setLanguageConfiguration('vue', { comments: { blockComment: ['<!--', '-->'] } })

/**
 * Finds the language matching a name such as the tag of a Markdown code fence, by its identifier, alias or extension.
 * @param name The name, such as `ts`, `bash` or `json`.
 * @returns The identifier of the language, if any.
 */
export function languageNamed (name: string): string | undefined {
  const key = name.toLowerCase()
  return monaco.languages.getLanguages().find(({ id, aliases = [], extensions = [] }) =>
    [id, ...aliases].some(alias => alias.toLowerCase() === key) || extensions.includes(`.${key}`)
  )?.id
}

/**
 * Marks the YAML syntax errors and warnings of a model.
 * @param model The model.
 */
function markYamlProblems (model: monaco.editor.ITextModel): void {
  const document = parseDocument(model.getValue(), { prettyErrors: false })
  const problems = [
    ...document.errors.map(problem => ({ problem, severity: monaco.MarkerSeverity.Error })),
    ...document.warnings.map(problem => ({ problem, severity: monaco.MarkerSeverity.Warning }))
  ]
  monaco.editor.setModelMarkers(
    model,
    'yaml',
    problems.map(({ problem, severity }) => {
      const start = model.getPositionAt(problem.pos[0])
      const end = model.getPositionAt(Math.max(problem.pos[1], problem.pos[0] + 1))
      return { severity, message: problem.message, startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column }
    })
  )
}

monaco.editor.onDidCreateModel(model => {
  if (model.getLanguageId() !== 'yaml') {
    return
  }

  markYamlProblems(model)
  model.onDidChangeContent(() => markYamlProblems(model))
})

/** The theme shown in the editors last. */
let appliedTheme: EditorTheme | null = null

/**
 * Shows a theme in every editor, defining it first when it is built from a palette, unless it is shown already or
 * no longer the theme of the editors.
 * @param theme The theme.
 */
export function applyEditorTheme (theme: EditorTheme): void {
  if (theme === appliedTheme || theme !== appearanceStore.editorTheme.value) {
    return
  }
  appliedTheme = theme
  if (theme.data) {
    monaco.editor.defineTheme(theme.name, theme.data)
  }
  monaco.editor.setTheme(theme.name)
}

// Monaco adds the text color of a theme built on vs-dark to the rules of vs-dark itself until vs-dark is first shown.
monaco.editor.setTheme('vs-dark')
watch(() => appearanceStore.editorTheme.value, applyEditorTheme, { immediate: true })

/** How many lines from the top of a file are colored before it is shown, enough to fill a view. */
const COLORED_AHEAD_LINES = 300

/**
 * Colors the top of a model before it is shown, its language loaded, so that its first lines are drawn with their
 * colors rather than colored a moment later; done through the tokenization of the model, which Monaco does not
 * publish, nothing done when it lacks it.
 * @param model The model.
 * @returns Once its language is loaded and its top colored.
 */
export async function colorAhead (model: monaco.editor.ITextModel): Promise<void> {
  await monaco.editor.colorize('', model.getLanguageId(), {}).catch(() => '')
  if (model.isDisposed()) {
    return
  }
  const tokenization = (model as unknown as { tokenization?: { forceTokenization?: (lineNumber: number) => void } }).tokenization
  tokenization?.forceTokenization?.(Math.min(model.getLineCount(), COLORED_AHEAD_LINES))
}

/**
 * Gives how many characters the line numbers of models take: the digits of the last one and one more, which keeps the
 * numbers apart from what comes next, so that their margin is as wide as they need from the first time they are drawn.
 * @param models The models shown together.
 * @returns The number of characters.
 */
export function lineNumberDigits (...models: monaco.editor.ITextModel[]): number {
  return String(Math.max(1, ...models.map(model => model.getLineCount()))).length + 1
}

/**
 * Gives how many characters the line numbers of texts take once shown, as {@link lineNumberDigits} does for their
 * models.
 * @param texts The texts shown together.
 * @returns The number of characters.
 */
export function textLineNumberDigits (...texts: string[]): number {
  return String(Math.max(1, ...texts.map(text => (text.match(/\r\n|\r|\n/g)?.length ?? 0) + 1))).length + 1
}

/**
 * Creates a diff editor whose action bars, like those of every other editor, keep working once it is disposed: Monaco
 * makes their hovers from the services of the editor created last, which die with a diff editor, so a plain editor,
 * whose services live as long as the page, is created right after it.
 * @param host The element the editor is drawn in.
 * @param options The options of the editor.
 * @returns The editor.
 */
export function createDiffEditor (host: HTMLElement, options: monaco.editor.IStandaloneDiffEditorConstructionOptions): monaco.editor.IStandaloneDiffEditor {
  const editor = monaco.editor.createDiffEditor(host, options)
  monaco.editor.create(document.createElement('div')).dispose()
  return editor
}

/** Computes diffs ahead in a diff editor no one sees, one at a time. */
export interface DiffAhead {
  /**
   * Computes the diff of models, which the diff editors shown then take at once, their changes drawn with their text;
   * a new one stops the one before.
   * @param models The models.
   * @param maxMs The longest time the diff is waited for.
   * @param ignoreTrimWhitespace Whether changes of spaces at the start and the end of lines are left out, as the diff
   * editors shown leave them.
   * @returns Once the diff is computed, the time is up or it is stopped, the models then free.
   */
  compute: (models: monaco.editor.IDiffEditorModel, maxMs: number, ignoreTrimWhitespace: boolean) => Promise<void>
  /** Stops the diff being computed, the models then free. */
  stop: () => void
  /** Stops the diff being computed and disposes of the editor. */
  dispose: () => void
}

/**
 * Creates a diff editor no one sees that computes diffs ahead.
 * @returns What computes diffs with it.
 */
export function createDiffAhead (): DiffAhead {
  const editor = createDiffEditor(document.createElement('div'), { ignoreTrimWhitespace: false, automaticLayout: false })
  let finishCurrent: (() => void) | null = null
  const stop = (): void => finishCurrent?.()
  const compute = async (models: monaco.editor.IDiffEditorModel, maxMs: number, ignoreTrimWhitespace: boolean): Promise<void> => {
    stop()
    editor.updateOptions({ ignoreTrimWhitespace })
    await new Promise<void>(resolve => {
      const finish = (): void => {
        clearTimeout(timer)
        listener.dispose()
        if (finishCurrent === finish) {
          finishCurrent = null
          editor.setModel(null)
        }
        resolve()
      }
      const timer = setTimeout(finish, maxMs)
      const listener = editor.onDidUpdateDiff(() => {
        if (editor.getLineChanges()) {
          finish()
        }
      })
      finishCurrent = finish
      editor.setModel(models)
    })
  }
  return {
    compute,
    stop,
    dispose: () => {
      stop()
      editor.dispose()
    }
  }
}

let warmed = false

/**
 * Starts the worker computing diffs ahead of the first diff shown, through a diff of two lines no one sees, so that the
 * first file opened shows at once; done once.
 */
export function warmDiffWorker (): void {
  if (warmed) {
    return
  }
  warmed = true
  const ahead = createDiffAhead()
  const models = { original: monaco.editor.createModel('a\n'), modified: monaco.editor.createModel('b\n') }
  void ahead.compute(models, 10_000, false).then(() => {
    ahead.dispose()
    models.original.dispose()
    models.modified.dispose()
  })
}

export * from 'monaco-editor/editor'
