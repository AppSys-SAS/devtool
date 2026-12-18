<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useEventListener, useLocalStorage } from '@vueuse/core'
import { ChevronLeft, ChevronRight, Columns3, FileCheck, RotateCcw, RotateCw, Rows2 } from '@lucide/vue'
import { type GitConflictPayload, type GitDiffSide, type GitOperation, MAX_CHANGE_BYTES } from '@appsys-sas/devtool-shared'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import GitConflictPane from '@/components/git/GitConflictPane.vue'
import { Button } from '@/components/ui/button'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import { type ConflictBlock, type ConflictPick, type ConflictSide, type ConflictSpan, conflictBlocks, isMarker, locateConflictSides, mapLine, pickedLines, togglePick } from '@/lib/git'
import { formatBytes } from '@/lib/format'
import * as monaco from '@/lib/monaco'
import { cn } from '@/lib/utils'

type Pane = 'base' | ConflictSide | 'result'
type Take = 'ours' | 'theirs' | 'both' | 'bothTheirsFirst'

const props = defineProps<{
  conflict: GitConflictPayload
  /** The operation in conflict, null for a stash applied. */
  operation: GitOperation | null
  /** Whether a command runs in the checkout, nothing then resolved. */
  busy: boolean
}>()

const emit = defineEmits<{
  /** Resolves the file: with the content given, one side as it is, or by deleting it; `seen` names the file read. */
  resolve: [take: 'content' | 'ours' | 'theirs' | 'delete', content: string, seen: string | null]
  /** Asks to read the file again. */
  reload: []
  /** Tells whether the result differs from the file read, work then lost by leaving; false once shown and once gone. */
  dirty: [dirty: boolean]
}>()

/** A line looking like a conflict marker, even moved off the start of its line. */
const MARKER_LINE = /^\s*(<{7}|={7}|>{7}|\|{7})(\s|$)/
/** The byte order mark a UTF-8 file may start with. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff)

const NO_PICK: ConflictPick = { ours: null, theirs: null, first: null }
const ACCEPTS: { take: Take, label: string, title: string }[] = [
  { take: 'ours', label: 'Ours', title: 'Keep our lines of this conflict' },
  { take: 'theirs', label: 'Theirs', title: 'Keep their lines of this conflict' },
  { take: 'both', label: 'Both', title: 'Keep our lines, then theirs' },
  { take: 'bothTheirsFirst', label: 'Both, theirs first', title: 'Keep their lines, then ours' }
]
const SIDES: ConflictSide[] = ['ours', 'theirs']

const instance = useId()
/** The element of each editor, made once and moved into its pane whatever the layout. */
const hosts = Object.fromEntries((['base', 'ours', 'result', 'theirs'] as const).map(pane => {
  const host = document.createElement('div')
  host.className = 'size-full'
  return [pane, host]
})) as Record<Pane, HTMLDivElement>
const editors: Partial<Record<Pane, monaco.editor.IStandaloneCodeEditor>> = {}
const sideDecorations: Partial<Record<Pane, monaco.editor.IEditorDecorationsCollection>> = {}
/** The boxes taking a whole side of each block, by side. */
const blockBoxes: Record<ConflictSide, HTMLButtonElement[]> = { ours: [], theirs: [] }
/** The block each zone of a side above a block stands for, by identifier of the zone. */
const zoneBlocks: Record<ConflictSide, Map<string, number>> = { ours: new Map(), theirs: new Map() }
let markerDecorations: monaco.editor.IEditorDecorationsCollection | null = null
/** The decorations following where each block in conflict is in the result, whatever is typed around. */
let regions: string[] = []
let syncing = false
/** Whether the result is being changed by the boxes, not by hand. */
let writing = false

/** The fingerprint of the file the panes are built from, given back with its resolution. */
const seen = props.conflict.seen
/** The file of the checkout as read, with its byte order mark if it has one. */
const raw = textOf(props.conflict.current) ?? ''
/** Whether the file holds carriage returns alone, which the editor would take for line endings. */
const loneReturns = /\r(?!\n)/.test(raw)
/** Whether the file of the checkout is text, merged in the result; else only a whole side can be taken. */
const editable = props.conflict.current.kind === 'text' && !loneReturns
/** The file as read without its byte order mark, which the editor keeps apart and writes back once. */
const read = withoutMark(raw)
/** Whether the file ends its lines both with LF and CRLF, the editor writing them all one way. */
const mixedEndings = /\r\n/.test(read) && /(^|[^\r])\n/.test(read)
/** How the result ends its lines: as most lines of the file do, as the editor keeps them. */
const resultEnding = (read.match(/\r\n/g)?.length ?? 0) > (read.match(/(^|[^\r])\n/g)?.length ?? 0) ? 'CRLF' : 'LF'
const readLines = read.split(/\r?\n/)
/** The blocks in conflict of the file as read, each resolved by the lines picked of its sides. */
const original = conflictBlocks(read)
const spans: Record<'base' | ConflictSide, ConflictSpan[]> = {
  base: locateConflictSides(linesOf(props.conflict.base), readLines, original, 'base'),
  ours: locateConflictSides(linesOf(props.conflict.ours), readLines, original, 'ours'),
  theirs: locateConflictSides(linesOf(props.conflict.theirs), readLines, original, 'theirs')
}
const result = ref(read)
const picks = ref<ConflictPick[]>(original.map(() => NO_PICK))
/** The blocks edited by hand, undo included, which the boxes no longer change until Reset. */
const manual = ref<boolean[]>(original.map(unfound))
/** The blocks the result still holds markers of. */
const left = computed(() => conflictBlocks(result.value).length)
/** The lines of the result still looking like conflict markers once no block is left, written only if confirmed. */
const strayLines = computed(() => (left.value ? [] : result.value.split(/\r?\n/).flatMap((line, index) => (MARKER_LINE.test(line) ? [index + 1] : []))))
const strayOpen = ref(false)
const deleteOpen = ref(false)
/**
 * Names a state of the screen of the file in conflict, kept for the session of the browser tab.
 * @param name The state.
 * @returns The name it is kept under.
 */
function stateName (name: string): string {
  return `git-conflict:${JSON.stringify([props.conflict.repository, props.conflict.checkout, props.conflict.path])}:${name}`
}

/** The block in conflict shown. */
const current = useKeptState(() => stateName('current'), () => 0, (value): value is number => Number.isInteger(value) && Number(value) >= 0)
const baseShown = useKeptState(() => stateName('baseShown'), () => false, isBoolean)
/** Whether the result shows under the sides rather than between them. */
const resultBelow = useLocalStorage('devtool-git-conflict-result-below', false)
/** Whether one side deleted the file, which can then be deleted. */
const deleted = props.conflict.ours.kind === 'absent' || props.conflict.theirs.kind === 'absent'
const titles = computed<Record<Pane, string>>(() => {
  const sides = props.operation === 'rebase'
    ? { ours: 'Ours · the branch rebased onto', theirs: 'Theirs · your commit replayed' }
    : props.operation === null
      ? { ours: 'Ours · the checkout', theirs: 'Theirs · the stash' }
      : { ours: 'Ours · the checkout', theirs: `Theirs · the ${props.operation === 'merge' ? 'branch merged' : `commit to ${props.operation}`}` }
  return { base: 'Base · the common ancestor', result: 'Result', ...sides }
})
/** The panes side by side: every pane, or only the versions when the result shows under them. */
const columns = computed<Pane[]>(() => [...(baseShown.value ? ['base' as const] : []), 'ours', ...(resultBelow.value ? [] : ['result' as const]), 'theirs'])

/**
 * Gives the text of a version of the file.
 * @param side The version.
 * @returns The text, null when the version is not text.
 */
function textOf (side: GitDiffSide): string | null {
  return side.kind === 'text' ? side.text : null
}

/**
 * Gives the lines of a version of the file as the editor shows them, without its byte order mark.
 * @param side The version.
 * @returns The lines, none when the version is not text.
 */
function linesOf (side: GitDiffSide): string[] {
  return withoutMark(textOf(side) ?? '').split(/\r?\n/)
}

/**
 * Tells whether the lines of a side of a block are not found in the file of that side, the block then read wrong
 * and left to be resolved by hand.
 * @param _block The block.
 * @param index The index of the block.
 * @returns True when a side holding lines is not found.
 */
function unfound (_block: ConflictBlock, index: number): boolean {
  return SIDES.some(side => original[index][side].length > 0 && props.conflict[side].kind === 'text' && spans[side][index].count === 0)
}

/**
 * Gives a text without the byte order mark it may start with.
 * @param text The text.
 * @returns The text without it.
 */
function withoutMark (text: string): string {
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(BYTE_ORDER_MARK.length) : text
}

/**
 * Tells why a pane shows no text to merge.
 * @param pane The pane.
 * @returns The reason, null when it shows text.
 */
function paneNote (pane: Pane): string | null {
  return pane === 'result' && loneReturns ? 'This file holds carriage returns alone, which the editor cannot keep: take one side.' : noteOf(sideOf(pane))
}

/**
 * Gives the version of the file a pane shows.
 * @param pane The pane.
 * @returns The version.
 */
function sideOf (pane: Pane): GitDiffSide {
  return pane === 'result' ? props.conflict.current : props.conflict[pane]
}

/**
 * Tells why a version shows no text.
 * @param side The version.
 * @returns The reason, null for a text.
 */
function noteOf (side: GitDiffSide): string | null {
  switch (side.kind) {
    case 'text':
      return null
    case 'absent':
      return 'Deleted on this side.'
    case 'binary':
      return `Binary file (${formatBytes(side.size)}).`
    default:
      return `File too large (${formatBytes(side.size)}), the limit is ${formatBytes(MAX_CHANGE_BYTES)}.`
  }
}

/**
 * Puts the editor of a pane in the element the pane gives, keeping the editor as it is.
 * @param pane The pane.
 * @param element The element.
 */
function place (pane: Pane, element: HTMLDivElement): void {
  if (hosts[pane].parentElement !== element) {
    element.replaceChildren(hosts[pane])
  }
}

/**
 * Creates the editor of a version of the file, its language from the path of the file.
 * @param pane Which version.
 * @param value Its text.
 * @param readOnly Whether it cannot be changed.
 * @returns The editor.
 */
function createEditor (pane: Pane, value: string, readOnly: boolean): monaco.editor.IStandaloneCodeEditor {
  const model = monaco.editor.createModel(value, undefined, monaco.Uri.file(`/${instance}/${pane}/${props.conflict.path}`))
  const editor = monaco.editor.create(hosts[pane], {
    model,
    readOnly,
    automaticLayout: true,
    glyphMargin: pane === 'ours' || pane === 'theirs',
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    tabSize: 2
  })
  editors[pane] = editor
  editor.onDidScrollChange(event => {
    if (event.scrollTopChanged) {
      follow(pane)
    }
  })
  return editor
}

/**
 * Gives where a block in conflict is in the result now.
 * @param index The block.
 * @returns Its range, null when unknown.
 */
function regionOf (index: number): monaco.Range | null {
  return editors.result?.getModel()?.getDecorationRange(regions[index]) ?? null
}

/**
 * Gives the first and last lines of the result a block in conflict covers now.
 * @param index The block.
 * @returns The lines, the last being the first when the block holds none.
 */
function regionLines (index: number): [number, number] {
  const range = regionOf(index)
  if (!range) {
    return [1, 1]
  }
  const last = range.endColumn === 1 && range.endLineNumber > range.startLineNumber ? range.endLineNumber - 1 : range.endLineNumber
  return [range.startLineNumber, last]
}

/**
 * Tells whether a block is the last thing of the file, its lines then not followed by a line ending.
 * @param index The block.
 * @returns True when no line follows it.
 */
function endsFile (index: number): boolean {
  return original[index].end >= readLines.length
}

/**
 * Gives the decoration following a block in the result, showing nothing.
 * @param range Where the block is.
 * @returns The decoration.
 */
function regionDecoration (range: monaco.IRange): monaco.editor.IModelDeltaDecoration {
  return { range, options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } }
}

/**
 * Writes in the result the lines a block resolves to, or its markers back when nothing is picked, unless the block
 * was edited by hand; one change that can be undone, or part of the change of the caller.
 * @param index The block.
 * @param alone Whether the change stands alone in the history of the result.
 */
function write (index: number, alone = true): void {
  const model = editors.result?.getModel()
  const range = regionOf(index)
  if (!model || !range || manual.value[index]) {
    return
  }
  const block = original[index]
  const lines = pickedLines(block, picks.value[index]) ?? readLines.slice(block.start - 1, block.end)
  const eol = model.getEOL()
  const text = endsFile(index) ? lines.join(eol) : lines.map(line => `${line}${eol}`).join('')
  if (alone) {
    model.pushStackElement()
  }
  writing = true
  try {
    model.pushEditOperations([], [{ range, text }], () => null)
  } finally {
    writing = false
  }
  if (alone) {
    model.pushStackElement()
  }
  const start = range.startLineNumber
  const next = !lines.length
    ? new monaco.Range(start, 1, start, 1)
    : endsFile(index)
      ? new monaco.Range(start, 1, start + lines.length - 1, model.getLineMaxColumn(start + lines.length - 1))
      : new monaco.Range(start, 1, start + lines.length, 1)
  regions[index] = model.deltaDecorations([regions[index]], [regionDecoration(next)])[0]
}

/**
 * Highlights the blocks in conflict in every pane: their markers left in the result, the lines of each side, those
 * picked more, with the boxes picking them.
 */
function decorate (): void {
  const resolved = original.flatMap((block, index): monaco.editor.IModelDeltaDecoration[] => {
    const lines = pickedLines(block, picks.value[index])
    const [first, last] = regionLines(index)
    return lines?.length
      ? [{ range: new monaco.Range(first, 1, last, 1), options: { isWholeLine: true, className: index === current.value ? 'git-conflict-resolved-current' : 'git-conflict-resolved' } }]
      : []
  })
  markerDecorations?.set([...resolved, ...conflictBlocks(result.value).map(block => ({
    range: new monaco.Range(block.start, 1, block.end, 1),
    options: {
      isWholeLine: true,
      className: 'git-conflict-block',
      overviewRuler: { color: 'rgb(245 158 11 / 0.8)', position: monaco.editor.OverviewRulerLane.Full }
    }
  }))])
  for (const pane of ['base', ...SIDES] as const) {
    sideDecorations[pane]?.set(spans[pane].flatMap((span, index) => Array.from({ length: span.count }, (_, line) => {
      const picked = pane !== 'base' && picks.value[index][pane]?.[line] === true
      const pickable = pane !== 'base' && !manual.value[index]
      return {
        range: new monaco.Range(span.start + line, 1, span.start + line, 1),
        options: {
          isWholeLine: true,
          className: picked ? 'git-conflict-picked' : index === current.value ? 'git-conflict-current' : 'git-conflict-block',
          glyphMarginClassName: pickable ? cn('git-conflict-pick', picked && 'is-picked') : undefined,
          glyphMarginHoverMessage: pickable ? { value: picked ? 'Leave this line out' : 'Put this line in the result' } : undefined
        }
      }
    })))
  }
  for (const side of SIDES) {
    blockBoxes[side].forEach((box, index) => {
      const lines = picks.value[index][side]
      box.setAttribute('aria-checked', lines === null ? 'false' : lines.every(Boolean) ? 'true' : 'mixed')
      box.disabled = manual.value[index]
      box.title = !manual.value[index] ? '' : unfound(original[index], index) ? 'Its lines could not be found in both sides: resolve it by hand in the result' : 'Edited by hand in the result: Reset to pick lines again'
    })
  }
}

/**
 * Adds above each block of a side the box taking the whole side.
 * @param side The side.
 */
function addBlockBoxes (side: ConflictSide): void {
  editors[side]?.changeViewZones(accessor => {
    blockBoxes[side] = spans[side].map((span, index) => {
      const count = original[index][side].length
      const zone = document.createElement('div')
      zone.className = 'git-conflict-zone'
      const box = document.createElement('button')
      box.type = 'button'
      box.className = 'git-conflict-zone-box'
      box.setAttribute('role', 'checkbox')
      box.setAttribute('aria-checked', 'false')
      box.append(document.createElement('span'), `Conflict ${index + 1} · ${count ? `take all ${count} ${count === 1 ? 'line' : 'lines'}` : 'take nothing from this side'}`)
      box.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          pick(index, side, null)
        }
      })
      zone.append(box)
      zoneBlocks[side].set(accessor.addZone({ afterLineNumber: span.start - 1, heightInLines: 1.2, domNode: zone }), index)
      return box
    })
  })
}

/**
 * Takes or leaves a whole side of a block, or one of its lines, and writes the block in the result.
 * @param index The block.
 * @param side The side.
 * @param line The index of the line among those of the side, null for the whole side.
 */
function pick (index: number, side: ConflictSide, line: number | null): void {
  if (!manual.value[index]) {
    setPick(index, togglePick(original[index], picks.value[index], side, line))
  }
}

/**
 * Sets the lines picked of a block, and writes it in the result.
 * @param index The block.
 * @param value The lines picked.
 */
function setPick (index: number, value: ConflictPick): void {
  picks.value = picks.value.map((entry, position) => (position === index ? value : entry))
  current.value = index
  write(index)
  decorate()
}

/**
 * Resolves blocks taking their sides whole, those edited by hand left as they are, as one change that can be undone.
 * @param indexes The blocks.
 * @param take Which sides, in which order.
 */
function accept (indexes: number[], take: Take): void {
  const model = editors.result?.getModel()
  model?.pushStackElement()
  for (const index of indexes.filter(position => !manual.value[position])) {
    const all = (side: ConflictSide): boolean[] => original[index][side].map(() => true)
    const ours = take === 'theirs' ? null : all('ours')
    const theirs = take === 'ours' ? null : all('theirs')
    picks.value = picks.value.map((entry, position) => (position === index ? { ours, theirs, first: take === 'theirs' || take === 'bothTheirsFirst' ? 'theirs' : 'ours' } : entry))
    write(index, false)
  }
  model?.pushStackElement()
  const next = original.findIndex((_, index) => index > current.value && !isResolved(index))
  go(next >= 0 ? next : current.value)
}

/**
 * Tells whether a block is resolved: some lines picked, or its markers gone from the result.
 * @param index The block.
 * @returns True when resolved.
 */
function isResolved (index: number): boolean {
  if (pickedLines(original[index], picks.value[index]) !== null) {
    return true
  }
  const [first, last] = regionLines(index)
  const model = editors.result?.getModel()
  return !model || !model.getLinesContent().slice(first - 1, last).some(line => isMarker(line, '<'))
}

/**
 * Gives the pairs of lines known to match between the result and a version: the start and end of each block.
 * @param pane The version.
 * @returns The pairs, result line first, in order.
 */
function anchorsOf (pane: 'base' | ConflictSide): [number, number][] {
  const resultCount = editors.result?.getModel()?.getLineCount() ?? readLines.length
  const count = editors[pane]?.getModel()?.getLineCount() ?? 1
  const pairs: [number, number][] = [[1, 1]]
  spans[pane].forEach((span, index) => {
    const [first, last] = regionLines(index)
    pairs.push([first, span.start], [last, span.start + Math.max(span.count - 1, 0)])
  })
  pairs.push([resultCount, count])
  return pairs.filter((pair, index) => index === 0 || (pair[0] >= pairs[index - 1][0] && pair[1] >= pairs[index - 1][1]))
}

/**
 * Scrolls the other panes to the lines matching the top line of a pane.
 * @param from The pane scrolled.
 */
function follow (from: Pane): void {
  const editor = editors[from]
  if (syncing || !editor) {
    return
  }
  syncing = true
  const top = editor.getVisibleRanges()[0]?.startLineNumber ?? 1
  const line = from === 'result' ? top : mapLine(anchorsOf(from).map(([resultLine, own]) => [own, resultLine]), top)
  for (const pane of ['base', 'ours', 'theirs', 'result'] as const) {
    const other = editors[pane]
    if (pane !== from && other) {
      other.setScrollTop(other.getTopForLineNumber(pane === 'result' ? line : mapLine(anchorsOf(pane), line)))
    }
  }
  requestAnimationFrame(() => {
    syncing = false
  })
}

/**
 * Shows a block in conflict in every pane.
 * @param index The block.
 */
function go (index: number): void {
  if (index < 0 || index >= original.length) {
    return
  }
  current.value = index
  syncing = true
  const [first] = regionLines(index)
  editors.result?.revealLineInCenter(first)
  editors.result?.setPosition({ lineNumber: first, column: 1 })
  for (const pane of ['base', ...SIDES] as const) {
    editors[pane]?.revealLineInCenter(spans[pane][index].start)
  }
  requestAnimationFrame(() => {
    syncing = false
  })
  decorate()
}

/**
 * Puts the result back as the file was read, nothing picked and no block edited by hand.
 */
function reset (): void {
  const model = editors.result?.getModel()
  if (!model) {
    return
  }
  model.pushStackElement()
  writing = true
  try {
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text: read }], () => null)
  } finally {
    writing = false
  }
  model.pushStackElement()
  picks.value = original.map(() => NO_PICK)
  manual.value = original.map(unfound)
  regions = model.deltaDecorations(regions, original.map((_, index) => regionDecoration(initialRegion(model, index))))
  go(0)
}

/**
 * Marks as edited by hand the blocks a change of the result not made by the boxes touches, undo and redo included.
 * @param changes The changes, their ranges as before them.
 */
function markManual (changes: readonly monaco.editor.IModelContentChange[]): void {
  const touched = changes.map(change => [change.range.startLineNumber, change.range.startLineNumber + change.text.split(/\r\n|\r|\n/).length - 1] as const)
  const next = manual.value.map((edited, index) => {
    const [first, last] = regionLines(index)
    return edited || touched.some(([from, to]) => from <= last && to >= first)
  })
  if (next.some((edited, index) => edited !== manual.value[index])) {
    manual.value = next
  }
}

/**
 * Gives where a block is in the file as read: its lines and the line ending after them.
 * @param model The result.
 * @param index The block.
 * @returns The range.
 */
function initialRegion (model: monaco.editor.ITextModel, index: number): monaco.Range {
  const block = original[index]
  return endsFile(index) ? new monaco.Range(block.start, 1, block.end, model.getLineMaxColumn(block.end)) : new monaco.Range(block.start, 1, block.end + 1, 1)
}

/**
 * Writes the result, with its line endings and byte order mark as read, and marks the file resolved, once confirmed
 * when lines still look like conflict markers.
 * @param confirmed Whether those lines were confirmed.
 */
function markResolved (confirmed = false): void {
  const model = editors.result?.getModel()
  if (!model) {
    return
  }
  if (strayLines.value.length && !confirmed) {
    strayOpen.value = true
    return
  }
  emit('resolve', 'content', model.getValue(monaco.editor.EndOfLinePreference.TextDefined, true), seen)
}

/**
 * Creates the editor of a side, its blocks highlighted, a line picked by a click in the margin.
 * @param pane The side, or the common ancestor.
 */
function createSide (pane: 'base' | ConflictSide): void {
  const editor = createEditor(pane, textOf(props.conflict[pane]) ?? '', true)
  sideDecorations[pane] = editor.createDecorationsCollection()
  if (pane !== 'base' && editable && props.conflict[pane].kind === 'text') {
    addBlockBoxes(pane)
    editor.onMouseDown(event => {
      if (event.target.type === monaco.editor.MouseTargetType.CONTENT_VIEW_ZONE) {
        const index = zoneBlocks[pane].get(event.target.detail.viewZoneId)
        if (index !== undefined) {
          pick(index, pane, null)
        }
        return
      }
      const line = event.target.position?.lineNumber
      if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || line === undefined) {
        return
      }
      const index = spans[pane].findIndex(span => line >= span.start && line < span.start + span.count)
      if (index >= 0) {
        pick(index, pane, line - spans[pane][index].start)
      }
    })
  }
}

useEventListener(document, 'keydown', (event: KeyboardEvent) => {
  if (event.key === 'F7' && editable) {
    event.preventDefault()
    go(current.value + (event.shiftKey ? -1 : 1))
  }
})

watch([baseShown, resultBelow], async () => {
  await nextTick()
  go(current.value)
})

onMounted(() => {
  emit('dirty', false)
  createSide('base')
  createSide('ours')
  createSide('theirs')
  const editor = editable ? createEditor('result', raw, false) : null
  if (!editor) {
    decorate()
    return
  }
  const model = editor.getModel()!
  const readValue = model.getValue()
  markerDecorations = editor.createDecorationsCollection()
  regions = model.deltaDecorations([], original.map((_, index) => regionDecoration(initialRegion(model, index))))
  editor.onDidChangeModelContent(event => {
    result.value = editor.getValue()
    if (!writing) {
      markManual(event.changes)
    }
    emit('dirty', result.value !== readValue)
    decorate()
  })
  editor.onDidChangeCursorPosition(event => {
    const index = original.findIndex((_, position) => {
      const [first, last] = regionLines(position)
      return event.position.lineNumber >= first && event.position.lineNumber <= last
    })
    if (index >= 0 && index !== current.value) {
      current.value = index
      decorate()
    }
  })
  go(current.value < original.length ? current.value : 0)
})

onBeforeUnmount(() => {
  emit('dirty', false)
  for (const editor of Object.values(editors)) {
    const model = editor.getModel()
    editor.dispose()
    model?.dispose()
  }
})
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col gap-2">
    <div class="flex shrink-0 items-center gap-1.5">
      <Button
        v-if="editable"
        size="sm"
        class="h-7 shrink-0 gap-1 px-2.5 text-xs"
        :disabled="busy || left > 0"
        :title="left ? 'Resolve every conflict first' : mixedEndings ? `Write the result, every line ending with ${resultEnding}, and mark the file resolved` : 'Write the result and mark the file resolved'"
        @click="markResolved()"
      >
        <FileCheck class="size-3.5" />
        Mark resolved
      </Button>
      <div
        v-if="!editable"
        class="flex shrink-0 overflow-hidden rounded-md border"
      >
        <Button
          v-for="take in SIDES"
          :key="take"
          size="sm"
          variant="ghost"
          class="h-7 rounded-none border-r px-2 text-xs last:border-r-0"
          :disabled="busy || conflict[take].kind === 'absent'"
          :title="`Keep the file as ${take === 'ours' ? 'our' : 'their'} side has it`"
          @click="emit('resolve', take, '', seen)"
        >
          Use {{ take === 'ours' ? 'our' : 'their' }} file
        </Button>
      </div>
      <Button
        v-if="deleted"
        size="sm"
        variant="outline"
        class="h-7 shrink-0 px-2 text-xs text-destructive"
        :disabled="busy"
        title="Delete the file, as one side did"
        @click="deleteOpen = true"
      >
        Delete the file
      </Button>
      <span
        class="min-w-0 truncate font-mono text-xs"
        :title="conflict.path"
      >{{ conflict.path }}</span>
      <Button
        size="icon"
        variant="ghost"
        class="size-6 shrink-0"
        title="Read the file again, what was picked dropped"
        @click="emit('reload')"
      >
        <RotateCw class="size-3.5" />
      </Button>
      <span
        v-if="editable && mixedEndings"
        class="shrink-0 text-xs text-amber-600"
        :title="`The file ends its lines both with LF and CRLF: the result writes them all with ${resultEnding}.`"
      >Mixed line endings</span>
    </div>
    <div class="flex shrink-0 flex-wrap items-center gap-1.5">
      <template v-if="editable">
        <span class="text-sm tabular-nums">
          {{ original.length ? `Conflict ${current + 1} / ${original.length}` : 'No conflict' }}
          <span class="text-muted-foreground">· {{ left ? `${left} left` : 'all resolved' }}</span>
        </span>
        <Button
          size="icon"
          variant="ghost"
          class="size-7"
          title="Previous conflict (Shift+F7)"
          :disabled="current <= 0"
          @click="go(current - 1)"
        >
          <ChevronLeft class="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          class="size-7"
          title="Next conflict (F7)"
          :disabled="current >= original.length - 1"
          @click="go(current + 1)"
        >
          <ChevronRight class="size-4" />
        </Button>
        <div class="flex overflow-hidden rounded-md border">
          <Button
            v-for="entry in ACCEPTS"
            :key="entry.take"
            size="sm"
            variant="ghost"
            class="h-7 rounded-none border-r px-2 text-xs last:border-r-0"
            :title="entry.title"
            :disabled="!original.length"
            @click="accept([current], entry.take)"
          >
            {{ entry.label }}
          </Button>
        </div>
        <div class="flex overflow-hidden rounded-md border">
          <Button
            v-for="take in SIDES"
            :key="take"
            size="sm"
            variant="ghost"
            class="h-7 rounded-none border-r px-2 text-xs last:border-r-0"
            :title="`Keep ${take === 'ours' ? 'our' : 'their'} lines in every conflict left, the lines merged without conflict kept`"
            :disabled="!left"
            @click="accept(original.map((_, index) => index).filter(index => !isResolved(index)), take)"
          >
            All {{ take }}
          </Button>
        </div>
        <Button
          size="sm"
          variant="ghost"
          class="h-7 gap-1 px-2 text-xs"
          title="Put the result back as the file was read"
          @click="reset"
        >
          <RotateCcw class="size-3.5" />
          Reset
        </Button>
      </template>
      <Button
        size="sm"
        :variant="baseShown ? 'secondary' : 'ghost'"
        class="h-7 px-2 text-xs"
        :aria-pressed="baseShown"
        title="Show the common ancestor of both sides"
        @click="baseShown = !baseShown"
      >
        Base
      </Button>
      <Button
        size="icon"
        :variant="resultBelow ? 'secondary' : 'ghost'"
        class="size-7"
        :aria-pressed="resultBelow"
        :title="resultBelow ? 'Show the result between the sides' : 'Show the result under the sides'"
        @click="resultBelow = !resultBelow"
      >
        <Rows2
          v-if="!resultBelow"
          class="size-4"
        />
        <Columns3
          v-else
          class="size-4"
        />
      </Button>
    </div>
    <ResizablePanelGroup
      direction="vertical"
      auto-save-id="git-conflict-rows"
      class="min-h-0 flex-1"
    >
      <ResizablePanel
        id="git-conflict-sides"
        :order="0"
        :min-size="15"
        :default-size="resultBelow ? 50 : 100"
      >
        <ResizablePanelGroup
          direction="horizontal"
          auto-save-id="git-conflict-panes"
        >
          <template
            v-for="(pane, position) in columns"
            :key="pane"
          >
            <ResizableHandle v-if="position > 0" />
            <ResizablePanel
              :id="`git-conflict-${pane}`"
              :order="['base', 'ours', 'result', 'theirs'].indexOf(pane)"
              :min-size="10"
              :default-size="100 / columns.length"
            >
              <GitConflictPane
                :title="titles[pane]"
                :note="paneNote(pane)"
                :result="pane === 'result'"
                :data-conflict-pane="pane"
                @host="element => place(pane, element)"
              />
            </ResizablePanel>
          </template>
        </ResizablePanelGroup>
      </ResizablePanel>
      <template v-if="resultBelow">
        <ResizableHandle class="my-1" />
        <ResizablePanel
          id="git-conflict-result-below"
          :order="1"
          :min-size="15"
          :default-size="50"
        >
          <GitConflictPane
            :title="titles.result"
            :note="paneNote('result')"
            result
            data-conflict-pane="result"
            @host="element => place('result', element)"
          />
        </ResizablePanel>
      </template>
    </ResizablePanelGroup>
    <ConfirmDialog
      v-model:open="deleteOpen"
      title="Delete the file"
      confirm-label="Delete"
      @confirm="emit('resolve', 'delete', '', seen)"
    >
      <p>
        <span class="font-mono">{{ conflict.path }}</span> is deleted from the checkout and the deletion staged, as one side did;
        its changes in the checkout are lost.
      </p>
    </ConfirmDialog>
    <ConfirmDialog
      v-model:open="strayOpen"
      title="Lines like conflict markers"
      confirm-label="Mark resolved anyway"
      @confirm="markResolved(true)"
    >
      <p>
        {{ strayLines.length === 1 ? 'Line' : 'Lines' }} {{ strayLines.slice(0, 8).join(', ') }}{{ strayLines.length > 8 ? '…' : '' }}
        of the result still look like conflict markers. Write the file as it is?
      </p>
    </ConfirmDialog>
  </div>
</template>

<style>
.git-conflict-block {
  background: rgb(245 158 11 / 0.1);
}

.git-conflict-current {
  background: rgb(245 158 11 / 0.22);
}

.git-conflict-picked {
  background: rgb(16 185 129 / 0.18);
}

.git-conflict-resolved {
  background: rgb(16 185 129 / 0.08);
}

.git-conflict-resolved-current {
  background: rgb(16 185 129 / 0.18);
}

.git-conflict-pick {
  cursor: pointer;
}

.git-conflict-pick::before {
  content: '';
  display: block;
  width: 11px;
  height: 11px;
  margin: 4px auto 0;
  border: 1px solid currentColor;
  border-radius: 2px;
  opacity: 0.6;
}

.git-conflict-pick.is-picked::before {
  background: rgb(16 185 129);
  border-color: rgb(16 185 129);
  opacity: 1;
}

.git-conflict-zone {
  display: flex;
  align-items: center;
  height: 100%;
  border-top: 1px solid rgb(245 158 11 / 0.35);
  background: rgb(245 158 11 / 0.06);
}

.git-conflict-zone-box {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  font-family: var(--font-sans, system-ui);
  font-size: 11px;
  color: var(--muted-foreground);
  cursor: pointer;
}

.git-conflict-zone-box:hover {
  color: var(--foreground);
}

.git-conflict-zone-box > span {
  width: 11px;
  height: 11px;
  border: 1px solid currentColor;
  border-radius: 2px;
}

.git-conflict-zone-box[aria-checked='true'] > span {
  background: rgb(16 185 129);
  border-color: rgb(16 185 129);
}

.git-conflict-zone-box[aria-checked='mixed'] > span {
  background: linear-gradient(rgb(16 185 129), rgb(16 185 129)) center / 7px 2px no-repeat;
  border-color: rgb(16 185 129);
}
</style>
