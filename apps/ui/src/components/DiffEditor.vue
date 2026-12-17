<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef, watch } from 'vue'
import { applyLineChanges, type GitLineChange, invertLineChange } from '@appsys-sas/devtool-shared'
import * as monaco from '@/lib/monaco'
import { chooseChanges, type DiffChoice, type LineRange, NO_CHOICE } from '@/lib/staging'

/** An action offered on a changed block, in the bar shown over the margin while the pointer is on the block. */
export interface DiffBlockAction {
  id: string
  /** What the button does, shown on hover and read by screen readers. */
  title: string
  /** The icon, as a codicon name such as `add`. */
  icon: string
}

/**
 * A changed block of the diff: its change, and the lines of the version after it spans, the lines it removes shown
 * just above the first; a block that only removes lines spans no line, its first being the line after.
 */
interface DiffBlock {
  first: number
  last: number
  change: GitLineChange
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
  /** Whether the version after can be edited; false by default. */
  editable?: boolean
  /** The fingerprint of the file the version after shows, given back with the edits that start from it. */
  written?: string | null
  /** The edits of the version after not written yet, shown instead of it; none by default. */
  draft?: string | null
  /** The name of those edits, given back when they change; the path by default. */
  draftKey?: string
}>()

const emit = defineEmits<{
  /** Tells what the selections and the cursor of the version after choose of the changes. */
  choose: [choice: DiffChoice]
  /** Asks for an action on one changed block, or the part of it selected. */
  block: [action: string, choice: DiffChoice]
  /** Tells the edits of the version after, null once there are none, with the fingerprint of the file they start from. */
  edit: [key: string, text: string | null, written: string | null]
  /** Asks to write the edits, once told. */
  save: []
  /** Tells whether the file shown is being replaced by the next one, the file shown then read-only. */
  swapping: [swapping: boolean]
}>()

/** How long the edits wait for more typing before they are told. */
const EDIT_DELAY_MS = 300
/** The longest the file shown stays while the diff of the next one is computed, that one then shown as it is. */
const MAX_AHEAD_MS = 10_000
/** The byte order mark of a UTF-8 file, which the models keep apart from their text. */
const BYTE_ORDER_MARK = '﻿'
/** Marks, on the side before then the side after, the lines a change covers whole. */
const plainLines: monaco.editor.IEditorDecorationsCollection[] = []
/** Marks the lines removed the inline view draws apart once they are drawn, null before the editor is made. */
let deletedLinesWatcher: MutationObserver | null = null
/** The version of the model after that shows the file, its edits counted from it. */
let cleanVersion = 0
/** The fingerprint of the file the model after shows. */
let cleanWritten: string | null = null
/** The name of the edits of the models shown. */
let modelKey: string | null = null
/** The edits told last for the models shown, null for none. */
let told: string | null = null
let editTimer: ReturnType<typeof setTimeout> | undefined

/**
 * Tells whether the version after holds edits: its model changed since it showed the file.
 * @returns True when it does.
 */
function edited (): boolean {
  const model = editor?.getModel()?.modified
  return model !== undefined && model.getAlternativeVersionId() !== cleanVersion
}

/**
 * Takes the version after as shown now as the file, without edits, with its fingerprint.
 */
function markClean (): void {
  cleanVersion = editor?.getModel()?.modified.getAlternativeVersionId() ?? 0
  cleanWritten = props.written ?? null
}

/**
 * Tells the edits of the models shown now, unless they are those told last.
 */
function tellEdits (): void {
  clearTimeout(editTimer)
  const model = editor?.getModel()?.modified
  if (!model || modelKey === null) {
    return
  }
  const text = edited() ? model.getValue(undefined, true) : null
  if (text !== told) {
    told = text
    emit('edit', modelKey, text, cleanWritten)
  }
}

/**
 * Asks to write the edits, once told; nothing while the file shown is being replaced.
 */
function save (): void {
  if (pending) {
    return
  }
  tellEdits()
  if (props.editable && told !== null) {
    emit('save')
  }
}

/**
 * Makes the file shown read-only while the next one replaces it, and tells it.
 * @param on Whether the next file is being made ready.
 */
function setSwapping (on: boolean): void {
  editor?.updateOptions({ readOnly: on || !props.editable })
  emit('swapping', on)
}

/**
 * Throws the edits away, the version after shown as the file is now; nothing while the file shown is being replaced.
 */
function discardEdits (): void {
  const model = editor?.getModel()?.modified
  if (model && !pending && (edited() || told !== null)) {
    diffOutdated = true
    model.setValue(props.after)
    markClean()
    tellEdits()
  }
}

/**
 * Gives the version after as edited.
 * @returns The text, null when it holds no edits or while the file shown is being replaced.
 */
function editedText (): string | null {
  const model = editor?.getModel()?.modified
  return model && !pending && edited() ? model.getValue(undefined, true) : null
}

/**
 * Takes changes of the diff back in the version after, as one edit an undo takes back, then asks to write the edits.
 * @param changes The changes, as the diff gives them, in the order of the file.
 * @param from The version after the changes were chosen in.
 * @returns Whether they were taken back: false when the version after changed since, they do not fit it, or the file
 *   shown is being replaced.
 */
function revertLines (changes: GitLineChange[], from: string): boolean {
  const model = editor?.getModel()
  if (!model || pending || model.modified.getValue(undefined, true) !== from) {
    return false
  }
  let undone: string
  try {
    undone = applyLineChanges(model.modified.getValue(), model.original.getValue(), changes.map(invertLineChange))
  } catch {
    return false
  }
  model.modified.pushEditOperations([], [{ range: model.modified.getFullModelRange(), text: undone }], () => null)
  save()
  return true
}

defineExpose({ save, discardEdits, editedText, revertLines, flushEdits: tellEdits })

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
/** Whether the content changed since the diff was last computed, its changes then out of date. */
let diffOutdated = false
/** The number of the last showing of models asked for, a showing of an older one given up. */
let showing = 0
/** The models of another file being made ready, shown once their language is loaded and their diff computed. */
let pending: { original: monaco.editor.ITextModel, modified: monaco.editor.ITextModel } | null = null
/** Computes ahead the diff of the file being made ready, null until the editor is made. */
let ahead: monaco.DiffAhead | null = null
/** Draws the file just shown at once once its diff is set, null when none waits. */
let drawnListener: monaco.IDisposable | null = null
/** Shows the fold icons of each version again. */
const refolds: (() => void)[] = []

/**
 * Gives the changes of the current diff, none while the diff of new content is computed.
 * @returns The changes, in order.
 */
function lineChanges (): GitLineChange[] {
  if (diffOutdated) {
    return []
  }
  return (editor?.getLineChanges() ?? []).map(change => ({
    originalStartLineNumber: change.originalStartLineNumber,
    originalEndLineNumber: change.originalEndLineNumber,
    modifiedStartLineNumber: change.modifiedStartLineNumber,
    modifiedEndLineNumber: change.modifiedEndLineNumber
  }))
}

/**
 * Gives the lines the selections of the version after start and end on.
 * @param rangesOnly Whether a cursor selecting nothing is left out.
 * @returns The lines of each selection.
 */
function selectionLines (rangesOnly: boolean): LineRange[] {
  return (editor?.getModifiedEditor().getSelections() ?? [])
    .filter(selection => !rangesOnly || !selection.isEmpty())
    .map(selection => ({ first: selection.startLineNumber, last: selection.endLineNumber }))
}

/**
 * Gives how many lines the version after has.
 * @returns The count.
 */
function lineCount (): number {
  return editor?.getModifiedEditor().getModel()?.getLineCount() ?? 1
}

/**
 * Lists the changed blocks of the current diff.
 * @returns The blocks.
 */
function blocks (): DiffBlock[] {
  return lineChanges().map(change => {
    const first = change.modifiedEndLineNumber === 0 ? change.modifiedStartLineNumber + 1 : change.modifiedStartLineNumber
    return { first, last: change.modifiedEndLineNumber === 0 ? first - 1 : change.modifiedEndLineNumber, change }
  })
}

/**
 * Tells what the selections of the version after, a cursor counting for its line, choose of the changes, as VS Code
 * chooses the selected ranges; nothing while the diff of new content is computed.
 */
function tellChosen (): void {
  if (editor) {
    emit('choose', diffOutdated ? NO_CHOICE : chooseChanges(lineChanges(), selectionLines(false), lineCount()))
  }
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
    return blocks().find(block => block.change.originalEndLineNumber !== 0 && target.detail.afterLineNumber === block.first - 1) ?? null
  }
  const line = target.position?.lineNumber
  return line === undefined ? null : blocks().find(block => line >= block.first && line <= block.last) ?? null
}

/**
 * Runs an action on the block the bar shows: on the part of the block selected, else on the whole block.
 * @param id The action.
 */
function runBlockAction (id: string): void {
  if (!editor || !shownBlock) {
    return
  }
  const block = shownBlock
  const selected = chooseChanges([block.change], selectionLines(true), lineCount())
  hideBar()
  emit('block', id, selected.partial.length ? selected : { partial: [block.change], whole: [block.change] })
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
 * Shows the two versions of the file: in the models shown when they are of the same file, its view kept and the edits
 * of the version after the file does not have yet kept as they are, else in new models, shown once their language is
 * loaded and their diff computed, the file shown before staying meanwhile, so that a file never shows half drawn.
 */
function showModels (): void {
  if (!editor) {
    return
  }
  showing += 1
  ahead?.stop()
  drawnListener?.dispose()
  drawnListener = null
  const swapped = pending !== null
  pending?.original.dispose()
  pending?.modified.dispose()
  pending = null
  hideBar()
  const key = props.draftKey ?? props.path
  const before = monaco.Uri.file(`/${instance}/${encodeURIComponent(key)}/before/${props.path}`)
  const after = monaco.Uri.file(`/${instance}/${encodeURIComponent(key)}/after/${props.path}`)
  const previous = editor.getModel()
  if (previous && previous.original.uri.toString() === before.toString() && previous.modified.uri.toString() === after.toString()) {
    if (swapped) {
      setSwapping(false)
    }
    if (previous.original.getValue() !== props.before) {
      diffOutdated = true
      previous.original.setValue(props.before)
    }
    const shown = previous.modified.getValue(undefined, true)
    if (!edited()) {
      if ((props.draft != null && props.draft !== told) || (props.draft == null && shown !== props.after)) {
        diffOutdated = true
        showAfter(previous.modified)
      }
    } else if (shown === props.after) {
      markClean()
      tellEdits()
    } else if (props.draft == null && told !== null) {
      if (shown === told) {
        diffOutdated = true
        showAfter(previous.modified)
      } else {
        tellEdits()
      }
    }
    return
  }
  tellEdits()
  const asked = showing
  const models = { original: monaco.editor.createModel(props.before, undefined, before), modified: monaco.editor.createModel(props.after, undefined, after) }
  pending = models
  setSwapping(true)
  void Promise.all([monaco.colorAhead(models.original), monaco.colorAhead(models.modified)])
    .then(async () => (asked === showing ? ahead?.compute(models, MAX_AHEAD_MS) : undefined))
    .catch(() => undefined)
    .then(() => {
      if (asked !== showing || !editor) {
        return
      }
      pending = null
      setSwapping(false)
      diffOutdated = true
      const shown = editor.getModel()
      editor.setModel(null)
      shown?.original.dispose()
      shown?.modified.dispose()
      drawnListener = editor.onDidUpdateDiff(() => {
        drawnListener?.dispose()
        drawnListener = null
        editor?.getOriginalEditor().render(true)
        editor?.getModifiedEditor().render(true)
      })
      editor.updateOptions({ lineNumbersMinChars: monaco.lineNumberDigits(models.original, models.modified) })
      editor.setModel(models)
      modelKey = key
      markClean()
      told = null
      applyDraft(models.modified)
    })
}

/**
 * Shows the file in the model after, then its edits over it when some are kept.
 * @param model The model after.
 */
function showAfter (model: monaco.editor.ITextModel): void {
  model.setValue(props.after)
  markClean()
  told = null
  applyDraft(model)
}

/**
 * Puts the edits kept over the file shown as one edit, which an undo takes back to the file; the byte order mark the
 * model keeps apart from its text, when the file starts with one, is left out of the edit.
 * @param model The model after, showing the file.
 */
function applyDraft (model: monaco.editor.ITextModel): void {
  if (props.draft != null) {
    const text = props.after.startsWith(BYTE_ORDER_MARK) && props.draft.startsWith(BYTE_ORDER_MARK) ? props.draft.slice(BYTE_ORDER_MARK.length) : props.draft
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null)
    told = props.draft
  }
}

/**
 * Lists the lines of one side of a diff shown as lines changed alone, as GitLab and GitHub show them: the words of a
 * line are highlighted only when its change removes as many lines as it adds, each line removed then facing the line
 * added at the same rank.
 * @param changes The changes of the diff.
 * @param side The side the lines are of.
 * @returns Their numbers.
 */
function plainLinesOf (changes: readonly monaco.editor.ILineChange[], side: 'original' | 'modified'): number[] {
  const count = (start: number, end: number): number => (end === 0 ? 0 : end - start + 1)
  return changes.flatMap(change => {
    if (count(change.originalStartLineNumber, change.originalEndLineNumber) === count(change.modifiedStartLineNumber, change.modifiedEndLineNumber)) {
      return []
    }
    const [start, end] = side === 'original' ? [change.originalStartLineNumber, change.originalEndLineNumber] : [change.modifiedStartLineNumber, change.modifiedEndLineNumber]
    return Array.from({ length: count(start, end) }, (_, index) => start + index)
  })
}

/** The lines removed of the changes shown as lines changed alone, as {@link plainLinesOf} gives them. */
let plainRemovedLines = new Set<number>()

/**
 * Marks on both sides the lines shown as lines changed alone, their words then left without a highlight of their own.
 */
function markPlainLines (): void {
  const changes = editor?.getLineChanges() ?? []
  const marks = (lines: number[]): monaco.editor.IModelDeltaDecoration[] => lines.map(line => ({ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'diff-plain-line' } }))
  const removed = plainLinesOf(changes, 'original')
  plainRemovedLines = new Set(removed)
  plainLines[0]?.set(marks(removed))
  plainLines[1]?.set(marks(plainLinesOf(changes, 'modified')))
  markPlainDeletedLines()
}

/**
 * Marks the lines removed that the inline view draws apart from the editor, each zone holding the lines of one change
 * removing lines, in order, as {@link markPlainLines} marks those of the editors; nothing is marked when the zones do
 * not match those changes one for one.
 */
function markPlainDeletedLines (): void {
  const zones = [...container.value?.querySelectorAll('.editor.modified .view-lines.line-delete') ?? []]
  const removed = (editor?.getLineChanges() ?? []).filter(change => change.originalEndLineNumber !== 0)
  const matched = zones.length === removed.length
  zones.forEach((zone, index) => {
    ;[...zone.querySelectorAll(':scope > .view-line')].forEach((line, rank) => {
      line.classList.toggle('diff-plain-line', matched && plainRemovedLines.has(removed[index].originalStartLineNumber + rank))
    })
  })
}

onMounted(() => {
  if (!container.value) {
    return
  }
  ahead = monaco.createDiffAhead()
  editor = monaco.createDiffEditor(container.value, {
    readOnly: !props.editable,
    originalEditable: false,
    automaticLayout: true,
    lineNumbersMinChars: monaco.textLineNumberDigits(props.before, props.after),
    renderMarginRevertIcon: false,
    renderGutterMenu: false,
    experimental: { showEmptyDecorations: false },
    minimap: { enabled: false },
    links: false,
    renderSideBySide: props.sideBySide ?? false,
    useInlineViewWhenSpaceIsLimited: false,
    ignoreTrimWhitespace: false,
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
    plainLines.push(side.createDecorationsCollection())
  }
  deletedLinesWatcher = new MutationObserver(records => {
    if (!props.sideBySide && records.some(record => [...record.addedNodes].some(node => node instanceof HTMLElement && (node.matches('.view-lines.line-delete') || node.querySelector('.view-lines.line-delete') !== null)))) {
      markPlainDeletedLines()
    }
  })
  deletedLinesWatcher.observe(container.value, { childList: true, subtree: true })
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
  modified.onDidChangeModelContent(() => {
    diffOutdated = true
    tellChosen()
    clearTimeout(editTimer)
    editTimer = setTimeout(tellEdits, EDIT_DELAY_MS)
  })
  modified.addAction({
    id: 'devtool.saveFile',
    label: 'Save the file',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
    run: save
  })
  editor.onDidUpdateDiff(() => {
    diffOutdated = false
    hideBar()
    tellChosen()
    markPlainLines()
  })
  showModels()
  alignFoldIcons()
})

watch(() => [props.path, props.before, props.after, props.draft, props.draftKey], showModels)
watch(() => props.sideBySide, sideBySide => {
  editor?.updateOptions({ renderSideBySide: sideBySide ?? false })
  refolds.forEach(refold => refold())
})
watch(() => props.collapsed, collapsed => editor?.updateOptions({ hideUnchangedRegions: { enabled: collapsed ?? false } }))
watch(() => props.sticky, sticky => editor?.updateOptions({ stickyScroll: { enabled: sticky ?? true } }))
watch(() => props.editable, editable => editor?.updateOptions({ readOnly: !editable || pending !== null }))
watch(() => props.blockActions, fillBar, { deep: true })

onBeforeUnmount(() => {
  tellEdits()
  showing += 1
  ahead?.dispose()
  ahead = null
  drawnListener?.dispose()
  drawnListener = null
  if (pending) {
    emit('swapping', false)
  }
  pending?.original.dispose()
  pending?.modified.dispose()
  pending = null
  clearTimeout(hideTimer)
  deletedLinesWatcher?.disconnect()
  deletedLinesWatcher = null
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

/* Monaco draws a whole-line decoration with this exact style, a range of words with its own offsets. */
.diff-editor .monaco-editor .cdr.char-insert[style="left:0;width:100%;"],
.diff-editor .monaco-editor .cdr.char-delete[style="left:0;width:100%;"],
.diff-editor .monaco-editor .line-delete > .view-line.char-delete,
.diff-editor .monaco-editor .view-overlays > div:has(> .diff-plain-line) > .char-insert,
.diff-editor .monaco-editor .view-overlays > div:has(> .diff-plain-line) > .char-delete,
.diff-editor .monaco-editor .line-delete > .view-line.diff-plain-line .char-delete {
  background-color: transparent;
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
