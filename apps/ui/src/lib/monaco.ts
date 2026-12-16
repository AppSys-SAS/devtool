import * as monaco from 'monaco-editor/editor'
import 'monaco-editor/features/register.all'
import 'monaco-editor/languages/definitions/register.all'
import 'monaco-editor/languages/features/json/register'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/languages/features/json/json.worker?worker'
import { watch } from 'vue'
import { parseDocument } from 'yaml'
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

export * from 'monaco-editor/editor'
