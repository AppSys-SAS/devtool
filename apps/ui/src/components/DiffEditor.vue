<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef, watch } from 'vue'
import type { GitChosenLines } from '@appsys-sas/devtool-shared'
import * as monaco from '@/lib/monaco'

/** An action offered on a changed block, in the bar shown over the margin while the pointer is on the block. */
export interface DiffBlockAction {
  id: string
  /** What the button does, shown on hover and read by screen readers. */
  title: string
  /** The icon, as a codicon name such as `add`. */
  icon: string
}

/**
 * A changed block of the diff: the lines it removes and adds, and the lines of the version after it spans, the lines it
 * removes shown just above the first; a block that only removes lines spans no line, its first being the line after.
 */
interface DiffBlock {
  first: number
  last: number
  lines: GitChosenLines
}

/** How long the bar of a block stays once the pointer left it, in milliseconds. */
const BAR_LINGER_MS = 200
/** The width of the margin of the +/- signs, in pixels, wide enough for the fold icon too. */
const SIGNS_WIDTH = 16

const props = defineProps<{
  /** The path of the file, which gives the language. */
  path: string
  before: string
  after: string
  /** Whether both versions are shown side by side, else in one column. */
  sideBySide?: boolean
  /**
   * Whether only the changes are shown, the unchanged lines between them folded until unfolded, an unfolded region
   * folded again from the icon next to the line number of its first line.
   */
  collapsed?: boolean
  /** Whether the lines enclosing the top of the view stay shown at the top as it scrolls; true by default. */
  sticky?: boolean
  /** The actions offered on each changed block; none by default. */
  blockActions?: DiffBlockAction[]
}>()

const emit = defineEmits<{
  /** Tells the changed lines selected, and those of the change the cursor is in. */
  choose: [selected: GitChosenLines, change: GitChosenLines]
  /** Asks for an action on lines of one changed block. */
  block: [action: string, lines: GitChosenLines]
}>()

const container = useTemplateRef<HTMLDivElement>('container')
const instance = useId()
let editor: monaco.editor.IStandaloneDiffEditor | null = null
const bar = document.createElement('div')
bar.className = 'diff-block-bar'
bar.setAttribute('role', 'toolbar')
bar.setAttribute('aria-label', 'Actions of the changed block')
const barWidget: monaco.editor.IOverlayWidget = {
  getId: () => `diff-block-bar-${instance}`,
  getDomNode: () => bar,
  getPosition: () => (shownBlock ? { preference: barPlace(shownBlock) } : null)
}
let shownBlock: DiffBlock | null = null
let hideTimer: ReturnType<typeof setTimeout> | undefined
/** Whether the content changed since the diff was last computed, its blocks then out of date. */
let diffOutdated = false
/** Shows the fold icons of each version again. */
const refolds: (() => void)[] = []

/**
 * Gives the numbers of the lines an editor has selected, a selection ending at the start of a line leaving it out.
 * @param side The editor.
 * @param rangesOnly Whether a cursor selecting nothing leaves its line out.
 * @returns The lines.
 */
function selectedLines (side: monaco.editor.ICodeEditor, rangesOnly = false): Set<number> {
  const lines = new Set<number>()
  for (const selection of (side.getSelections() ?? []).filter(entry => !rangesOnly || !entry.isEmpty())) {
    const last = selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber ? selection.endLineNumber - 1 : selection.endLineNumber
    for (let line = selection.startLineNumber; line <= last; line++) {
      lines.add(line)
    }
  }
  return lines
}

/**
 * Gives the numbers of the lines from a first to a last, none when the last is 0.
 * @param first The first line.
 * @param last The last line, 0 for none.
 * @returns The lines.
 */
function span (first: number, last: number): number[] {
  return last === 0 ? [] : Array.from({ length: last - first + 1 }, (_, index) => first + index)
}

/**
 * Lists the changed blocks of the current diff, none while the diff of new content is computed.
 * @returns The blocks.
 */
function blocks (): DiffBlock[] {
  if (diffOutdated) {
    return []
  }
  return (editor?.getLineChanges() ?? []).map(change => {
    const added = span(change.modifiedStartLineNumber, change.modifiedEndLineNumber)
    const first = added[0] ?? change.modifiedStartLineNumber + 1
    return { first, last: added.at(-1) ?? first - 1, lines: { before: span(change.originalStartLineNumber, change.originalEndLineNumber), after: added } }
  })
}

/**
 * Tells the changed lines selected in both versions, a change touched in the version after taking its lines removed
 * with it, and the lines of the change the cursor of the version after is in.
 */
function tellChosen (): void {
  if (!editor) {
    return
  }
  const after = selectedLines(editor.getModifiedEditor())
  const before = selectedLines(editor.getOriginalEditor())
  const cursor = editor.getModifiedEditor().getPosition()?.lineNumber ?? 0
  const selected: GitChosenLines = { before: [], after: [] }
  const change: GitChosenLines = { before: [], after: [] }
  for (const line of editor.getLineChanges() ?? []) {
    const added = span(line.modifiedStartLineNumber, line.modifiedEndLineNumber)
    const removed = span(line.originalStartLineNumber, line.originalEndLineNumber)
    const anchor = added.length ? added : [line.modifiedStartLineNumber, line.modifiedStartLineNumber + 1]
    const touched = anchor.some(entry => after.has(entry))
    selected.after.push(...added.filter(entry => after.has(entry)))
    selected.before.push(...removed.filter(entry => touched || before.has(entry)))
    if (anchor.includes(cursor)) {
      change.before.push(...removed)
      change.after.push(...added)
    }
  }
  emit('choose', selected, change)
}

/**
 * Gives where the bar of a block goes: over the margin of the version after, at the top of the block, the lines it
 * removes included.
 * @param block The block.
 * @returns The position in the editor.
 */
function barPlace (block: DiffBlock): monaco.editor.IOverlayWidgetPositionCoordinates {
  const side = editor!.getModifiedEditor()
  const count = side.getModel()?.getLineCount() ?? 1
  const top = (block.first > count ? side.getBottomForLineNumber(count) : side.getTopForLineNumber(block.first, true)) - side.getScrollTop()
  return { top: Math.max(0, top), left: Math.max(0, side.getLayoutInfo().contentLeft - bar.offsetWidth - 4) }
}

/**
 * Shows the bar of a block, or hides it after a moment, the pointer then given time to reach it.
 * @param block The block, null to hide the bar.
 */
function showBar (block: DiffBlock | null): void {
  clearTimeout(hideTimer)
  if (!block) {
    hideTimer = setTimeout(hideBar, BAR_LINGER_MS)
    return
  }
  shownBlock = block
  bar.style.display = 'flex'
  editor?.getModifiedEditor().layoutOverlayWidget(barWidget)
}

/**
 * Hides the bar of a block at once.
 */
function hideBar (): void {
  clearTimeout(hideTimer)
  shownBlock = null
  bar.style.display = 'none'
  editor?.getModifiedEditor().layoutOverlayWidget(barWidget)
}

/**
 * Finds the block the pointer is on in the version after: on one of the lines it adds or their margin, or on the lines
 * it removes, shown just above the first.
 * @param event The move of the pointer.
 * @returns The block, null when on none.
 */
function blockUnder (event: monaco.editor.IEditorMouseEvent): DiffBlock | null {
  const target = event.target
  if (target.type === monaco.editor.MouseTargetType.CONTENT_VIEW_ZONE || target.type === monaco.editor.MouseTargetType.GUTTER_VIEW_ZONE) {
    return blocks().find(block => block.lines.before.length && target.detail.afterLineNumber === block.first - 1) ?? null
  }
  const line = target.position?.lineNumber
  return line === undefined ? null : blocks().find(block => line >= block.first && line <= block.last) ?? null
}

/**
 * Runs an action on the block the bar shows: on the lines of the block selected, a line added selected taking the
 * lines the block removes with it, else on the whole block.
 * @param id The action.
 */
function runBlockAction (id: string): void {
  if (!editor || !shownBlock) {
    return
  }
  const block = shownBlock
  const after = selectedLines(editor.getModifiedEditor(), true)
  const before = selectedLines(editor.getOriginalEditor(), true)
  const touched = block.lines.after.some(line => after.has(line))
  const picked: GitChosenLines = { before: block.lines.before.filter(line => touched || before.has(line)), after: block.lines.after.filter(line => after.has(line)) }
  hideBar()
  emit('block', id, picked.before.length || picked.after.length ? picked : block.lines)
}

/**
 * Fills the bar with a button for each action of a block.
 */
function fillBar (): void {
  bar.replaceChildren(...(props.blockActions ?? []).map(action => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `diff-block-button codicon codicon-${action.icon}`
    button.title = action.title
    button.setAttribute('aria-label', action.title)
    button.addEventListener('mousedown', event => event.preventDefault())
    button.addEventListener('click', () => runBlockAction(action.id))
    return button
  }))
  if (!props.blockActions?.length) {
    hideBar()
  }
}

/**
 * Lines the icon unfolding a folded region up with the margin of the +/- signs, where the icon folding it back goes, in
 * each version.
 */
function alignFoldIcons (): void {
  for (const side of editor ? [editor.getOriginalEditor(), editor.getModifiedEditor()] : []) {
    const layout = side.getLayoutInfo()
    side.getDomNode()?.style.setProperty('--diff-fold-left', `${layout.decorationsLeft}px`)
    side.getDomNode()?.style.setProperty('--diff-fold-width', `${layout.decorationsWidth}px`)
  }
}

/**
 * Shows the icon folding back an unfolded region in the margin of the +/- signs of its first line, on the lines where
 * the diff puts it in the margin of icons, which is not shown; the diff folds the region when it is clicked, by its
 * class. In one column, only the version after shows it.
 * @param side The version.
 * @param refold The icons shown, and the lines they are on.
 * @param refold.icons The icons.
 * @param refold.lines The lines, joined.
 */
function showRefolds (side: monaco.editor.ICodeEditor, refold: { icons: monaco.editor.IEditorDecorationsCollection, lines: string }): void {
  const shown = (props.sideBySide ?? false) || side === editor?.getModifiedEditor()
  const lines = shown
    ? (side.getModel()?.getAllDecorations() ?? [])
        .filter(decoration => decoration.options.glyphMarginClassName?.includes('fold-unchanged'))
        .map(decoration => decoration.range.startLineNumber)
        .sort((a, b) => a - b)
    : []
  if (lines.join(',') === refold.lines) {
    return
  }
  refold.lines = lines.join(',')
  refold.icons.set(lines.map(line => ({
    range: new monaco.Range(line, 1, line, 1),
    options: { description: 'diff-refold', linesDecorationsClassName: 'fold-unchanged diff-refold codicon codicon-fold', linesDecorationsTooltip: 'Fold the unchanged lines' }
  })))
}

/**
 * Shows the two versions of the file: in the models shown when they are of the same file, its view kept, else in new
 * models, those shown before disposed first since a model is unique by path.
 */
function showModels (): void {
  if (!editor) {
    return
  }
  hideBar()
  const before = monaco.Uri.file(`/${instance}/before/${props.path}`)
  const after = monaco.Uri.file(`/${instance}/after/${props.path}`)
  const previous = editor.getModel()
  if (previous && previous.original.uri.toString() === before.toString() && previous.modified.uri.toString() === after.toString()) {
    if (previous.original.getValue() !== props.before) {
      diffOutdated = true
      previous.original.setValue(props.before)
    }
    if (previous.modified.getValue() !== props.after) {
      diffOutdated = true
      previous.modified.setValue(props.after)
    }
    return
  }
  diffOutdated = true
  editor.setModel(null)
  previous?.original.dispose()
  previous?.modified.dispose()
  editor.setModel({
    original: monaco.editor.createModel(props.before, undefined, before),
    modified: monaco.editor.createModel(props.after, undefined, after)
  })
}

onMounted(() => {
  if (!container.value) {
    return
  }
  editor = monaco.editor.createDiffEditor(container.value, {
    readOnly: true,
    automaticLayout: true,
    minimap: { enabled: false },
    renderSideBySide: props.sideBySide ?? false,
    useInlineViewWhenSpaceIsLimited: false,
    scrollBeyondLastLine: false,
    hideUnchangedRegions: { enabled: props.collapsed ?? false },
    glyphMargin: false,
    lineDecorationsWidth: SIGNS_WIDTH,
    stickyScroll: { enabled: props.sticky ?? true }
  })
  for (const side of [editor.getOriginalEditor(), editor.getModifiedEditor()]) {
    const refold = { icons: side.createDecorationsCollection(), lines: '' }
    side.onDidChangeModelDecorations(() => showRefolds(side, refold))
    side.onDidChangeModel(() => {
      refold.lines = ''
    })
    refolds.push(() => showRefolds(side, refold))
  }
  const modified = editor.getModifiedEditor()
  hideBar()
  modified.addOverlayWidget(barWidget)
  fillBar()
  bar.addEventListener('mouseenter', () => clearTimeout(hideTimer))
  bar.addEventListener('mouseleave', () => showBar(null))
  modified.onMouseMove(event => {
    if (props.blockActions?.length && event.target.type !== monaco.editor.MouseTargetType.OVERLAY_WIDGET) {
      showBar(blockUnder(event))
    }
  })
  modified.onMouseLeave(() => showBar(null))
  modified.onDidScrollChange(() => shownBlock && modified.layoutOverlayWidget(barWidget))
  modified.onDidLayoutChange(alignFoldIcons)
  editor.getOriginalEditor().onDidLayoutChange(alignFoldIcons)
  modified.onDidChangeCursorSelection(tellChosen)
  editor.getOriginalEditor().onDidChangeCursorSelection(tellChosen)
  editor.onDidUpdateDiff(() => {
    diffOutdated = false
    hideBar()
    tellChosen()
  })
  showModels()
  alignFoldIcons()
})

watch(() => [props.path, props.before, props.after], showModels)
watch(() => props.sideBySide, sideBySide => {
  editor?.updateOptions({ renderSideBySide: sideBySide ?? false })
  refolds.forEach(refold => refold())
})
watch(() => props.collapsed, collapsed => editor?.updateOptions({ hideUnchangedRegions: { enabled: collapsed ?? false } }))
watch(() => props.sticky, sticky => editor?.updateOptions({ stickyScroll: { enabled: sticky ?? true } }))
watch(() => props.blockActions, fillBar, { deep: true })

onBeforeUnmount(() => {
  clearTimeout(hideTimer)
  const model = editor?.getModel()
  editor?.getModifiedEditor().removeOverlayWidget(barWidget)
  editor?.dispose()
  model?.original.dispose()
  model?.modified.dispose()
  editor = null
})
</script>

<template>
  <div
    ref="container"
    class="diff-editor size-full overflow-hidden"
  />
</template>

<style>
.diff-editor .monaco-editor .diff-hidden-lines .center {
  background: var(--vscode-diffEditor-unchangedRegionBackground, color-mix(in srgb, var(--vscode-editor-foreground) 8%, var(--vscode-editor-background)));
  color: var(--vscode-diffEditor-unchangedRegionForeground, var(--vscode-editorLineNumber-foreground));
}

.diff-editor .monaco-editor .diff-hidden-lines .first {
  justify-content: flex-start !important;
  padding-left: var(--diff-fold-left, 0);
}

.diff-editor .monaco-editor .diff-hidden-lines .first a.default-control {
  display: flex;
  justify-content: center;
  width: var(--diff-fold-width, auto);
}

.diff-editor .monaco-editor .insert-sign,
.diff-editor .monaco-editor .delete-sign {
  justify-content: center;
}

.diff-editor .monaco-editor .diff-refold.codicon {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  color: var(--vscode-editorLineNumber-foreground);
  cursor: pointer;
}

.diff-editor .monaco-editor .diff-refold.codicon:hover {
  color: var(--vscode-editorLineNumber-activeForeground, var(--vscode-editor-foreground));
}

.diff-editor .diff-block-bar {
  display: none;
  gap: 2px;
  padding: 1px;
  border: 1px solid var(--vscode-editorWidget-border, color-mix(in srgb, var(--vscode-editor-foreground) 25%, transparent));
  border-radius: 4px;
  background: var(--vscode-editorWidget-background, var(--vscode-editor-background));
  box-shadow: 0 1px 4px rgb(0 0 0 / 0.25);
}

.diff-editor .diff-block-button {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 16px;
  border-radius: 3px;
  color: var(--vscode-editor-foreground);
  cursor: pointer;
}

.diff-editor .diff-block-button:hover {
  background: color-mix(in srgb, var(--vscode-editor-foreground) 15%, transparent);
}
</style>
