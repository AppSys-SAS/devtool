<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { applyLineChanges, type ForgeCommentLines, type GitLineChange, invertLineChange } from '@appsys-sas/devtool-shared'
import type { DiffWordHighlight } from '@/composables/useDiffPreferences'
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

/** A place of the diff, under one line of one version, where the page shows its own content. */
export interface DiffAnchor {
  /** Names it, its content kept while it stays. */
  key: string
  /** The version the line belongs to: before or after. */
  side: 'old' | 'new'
  line: number
}

/** A line of one version, with where it stands in the other version. */
export interface DiffCodeLine {
  line: number
  /** The line of the other version at the same place: the same line when unchanged, else as a unified diff counts it. */
  other: number
  /** Whether the line is the same in both versions. */
  unchanged: boolean
}

/** The lines of one version the person asks to comment on. */
export interface DiffCommentTarget {
  side: 'old' | 'new'
  /** The last line. */
  end: DiffCodeLine
  /** The first line of several lines, null for one line. */
  start: DiffCodeLine | null
  /** The code of the lines. */
  code: string
}

/** A place of the diff the page shows content under: the space kept under the line, and the layer holding the content. */
interface DiffZone {
  anchor: DiffAnchor
  /** The element the page puts its content in. */
  content: HTMLDivElement
  /** The layer over the space, holding the content, out of the reach of the editor's own handling of the pointer. */
  layer: HTMLDivElement
  widget: monaco.editor.IOverlayWidget
  /** The editor the space is in, and the space, once placed. */
  placed: { side: monaco.editor.ICodeEditor, id: string, zone: monaco.editor.IViewZone } | null
  observer: ResizeObserver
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
  /** Whether changes of the spaces at the start and the end of lines are left out of the diff. */
  ignoreWhitespace?: boolean
  /** Which words changed inside changed lines are highlighted, those of aligned lines by default. */
  wordHighlight?: DiffWordHighlight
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
  /** The places the page shows its own content under; none by default. */
  anchors?: DiffAnchor[]
  /** Whether a button next to each line asks to comment on it, or on the lines selected around it. */
  commentable?: boolean
  /** The lines of each version that may be commented on, as ranges of a first and a last line; any line when null. */
  commentLines?: ForgeCommentLines | null
}>()

/** The key of the place to bring into view once it is placed, set back to null when it is shown. */
const revealed = defineModel<string | null>('revealed', { default: null })
/** Whether one side of the file shown holds no text. */
const oneSided = ref(false)
/** Whether the two sides are shown side by side, never for a file with one side holding no text. */
const sideBySideShown = computed(() => (props.sideBySide ?? false) && !oneSided.value)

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
  /** Gives the element of each place the page shows its content under, by the key of the place. */
  zones: [elements: Record<string, HTMLElement>]
  /** Asks to comment on lines. */
  comment: [target: DiffCommentTarget]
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
/** The path of the file the models shown hold. */
let modelPath: string | null = null
/** How many pairs of models were made, each pair named apart from the others in the URIs of its models. */
let modelsMade = 0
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
 * Shows, when one side holds no text, the file in one column, without the line numbers of that side nor the number of
 * the empty last line of the other, which matches the single empty line of the empty side and is no line of the file.
 */
function numberEmptySides (): void {
  const model = editor?.getModel()
  if (!editor || !model) {
    return
  }
  const oneEmpty = (model.original.getValueLength() === 0) !== (model.modified.getValueLength() === 0)
  oneSided.value = oneEmpty
  for (const side of [editor.getOriginalEditor(), editor.getModifiedEditor()]) {
    const empty = side.getModel()?.getValueLength() === 0
    side.updateOptions({
      lineNumbers: !oneEmpty
        ? 'on'
        : empty
          ? 'off'
          : (line: number) => {
              const text = side.getModel()
              return text && line === text.getLineCount() && text.getLineLength(line) === 0 ? '' : String(line)
            }
    })
  }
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

/** Whether the lines too long to draw are drawn whole, on both sides, for the models shown. */
let longLinesShown = false

/**
 * Draws the lines too long to draw whole on both sides, the lines removed that the inline view draws apart included:
 * a view zone added then removed has the diff editor draw them again, with the new limit.
 */
function showLongLines (): void {
  if (!editor || longLinesShown) {
    return
  }
  longLinesShown = true
  editor.updateOptions({ stopRenderingLineAfter: -1 })
  editor.getModifiedEditor().changeViewZones(accessor => {
    accessor.removeZone(accessor.addZone({ afterLineNumber: 0, heightInPx: 0, domNode: document.createElement('div') }))
  })
}

/**
 * Draws the lines too long to draw whole once the mark ending one of them is pressed with the main button.
 * @param event The press.
 */
function pressLongLineMark (event: MouseEvent): void {
  if (event.button === 0 && event.target instanceof Element && event.target.closest('.mtkoverflow')) {
    event.preventDefault()
    event.stopPropagation()
    showLongLines()
  }
}

useEventListener(container, 'mousedown', pressLongLineMark, { capture: true })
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
/** The places the page shows its content under, by their key. */
const zones = new Map<string, DiffZone>()
/** The space kept between the content of a place and the lines around it, in pixels. */
const ZONE_GAP = 8
/** How long a place brought into view is kept there while the places take their heights, in milliseconds. */
const REVEAL_SETTLE_MS = 1000
/** The place kept in view and until when, null when none is. */
let revealing: { key: string, until: number } | null = null

/**
 * Gives the line of the version after shown where a line of the version before stands when only the version after is
 * shown: the last line a change gives in place of the lines it removes, else the line moved by the changes above.
 * @param line The line of the version before.
 * @returns The line of the version after.
 */
function shownLineOf (line: number): number {
  let shift = 0
  for (const change of editor?.getLineChanges() ?? []) {
    const removed = change.originalEndLineNumber === 0 ? 0 : change.originalEndLineNumber - change.originalStartLineNumber + 1
    const added = change.modifiedEndLineNumber === 0 ? 0 : change.modifiedEndLineNumber - change.modifiedStartLineNumber + 1
    if (removed && line >= change.originalStartLineNumber && line <= change.originalEndLineNumber) {
      return added ? change.modifiedEndLineNumber : change.modifiedStartLineNumber
    }
    if ((removed ? change.originalEndLineNumber : change.originalStartLineNumber) < line) {
      shift += added - removed
    }
  }
  return Math.max(1, line + shift)
}

/**
 * Tells where a line of one version stands in the other: the same line moved by the changes above when unchanged,
 * else the line the other version is at there, as a unified diff counts the lines, the lines removed coming first.
 * @param version The version of the line.
 * @param line The line.
 * @returns The line with where it stands in the other version.
 */
function codeLineOf (version: 'old' | 'new', line: number): DiffCodeLine {
  let shift = 0
  for (const change of editor?.getLineChanges() ?? []) {
    const [fromStart, fromEnd, toStart, toEnd] = version === 'new'
      ? [change.modifiedStartLineNumber, change.modifiedEndLineNumber, change.originalStartLineNumber, change.originalEndLineNumber]
      : [change.originalStartLineNumber, change.originalEndLineNumber, change.modifiedStartLineNumber, change.modifiedEndLineNumber]
    const fromCount = fromEnd === 0 ? 0 : fromEnd - fromStart + 1
    const toCount = toEnd === 0 ? 0 : toEnd - toStart + 1
    if (fromCount && line >= fromStart && line <= fromEnd) {
      const other = version === 'new' ? (toCount ? toEnd + 1 : toStart + 1) : (toCount ? toStart : toStart + 1)
      return { line, other, unchanged: false }
    }
    if ((fromCount ? fromEnd : fromStart) < line) {
      shift += toCount - fromCount
    }
  }
  return { line, other: line + shift, unchanged: true }
}

/**
 * Lays the layer of a place over the space kept for it, across the width of the code.
 * @param zone The place.
 * @param top Where the space starts in the view, null to keep where it was.
 */
function layoutZone (zone: DiffZone, top: number | null): void {
  const side = zone.placed?.side
  if (!side) {
    return
  }
  const info = side.getLayoutInfo()
  zone.layer.style.left = `${info.contentLeft}px`
  zone.layer.style.width = `${Math.max(0, info.width - info.contentLeft - info.verticalScrollbarWidth - ZONE_GAP)}px`
  if (top !== null) {
    zone.layer.style.top = `${top + ZONE_GAP / 2}px`
    zone.layer.style.visibility = ''
  }
}

/**
 * Takes a place out of the editor, its content kept for when it is placed again.
 * @param zone The place.
 */
function unplaceZone (zone: DiffZone): void {
  const placed = zone.placed
  if (!placed) {
    return
  }
  placed.side.changeViewZones(accessor => accessor.removeZone(placed.id))
  placed.side.removeOverlayWidget(zone.widget)
  zone.placed = null
}

/**
 * Tells whether the content of a place is drawn, the editor hiding the places out of view.
 * @param zone The place.
 * @returns Whether its content has a box to measure.
 */
function shown (zone: DiffZone): boolean {
  return zone.content.getClientRects().length > 0
}

/**
 * Keeps under the line of a place the room its content takes while it is drawn.
 * @param zone The place.
 */
function resizeZone (zone: DiffZone): void {
  const placed = zone.placed
  if (!placed || !shown(zone)) {
    return
  }
  placed.zone.heightInPx = zone.content.offsetHeight + ZONE_GAP
  placed.side.changeViewZones(accessor => accessor.layoutZone(placed.id))
  placed.side.render(true)
  keepRevealed()
}

/**
 * Places a place under its line: in the version it belongs to when both are shown side by side, else under the line of
 * the version after where its line stands.
 * @param zone The place.
 * @param room The room kept for it until its content is measured, that of its content by default.
 */
function placeZone (zone: DiffZone, room?: number): void {
  const kept = zone.placed?.zone.heightInPx
  const measured = shown(zone) ? zone.content.offsetHeight + ZONE_GAP : kept ?? ZONE_GAP
  unplaceZone(zone)
  if (!editor) {
    return
  }
  const sideBySide = sideBySideShown.value
  const old = zone.anchor.side === 'old'
  const side = old && sideBySide ? editor.getOriginalEditor() : editor.getModifiedEditor()
  const space = document.createElement('div')
  new MutationObserver(() => {
    if (space.style.display === 'none') {
      zone.layer.style.visibility = 'hidden'
    }
  }).observe(space, { attributes: true, attributeFilter: ['style'] })
  const view: monaco.editor.IViewZone = {
    afterLineNumber: old && !sideBySide ? shownLineOf(zone.anchor.line) : zone.anchor.line,
    heightInPx: room ?? measured,
    domNode: space,
    onDomNodeTop: top => layoutZone(zone, top)
  }
  zone.layer.style.visibility = 'hidden'
  side.addOverlayWidget(zone.widget)
  side.changeViewZones(accessor => {
    zone.placed = { side, id: accessor.addZone(view), zone: view }
  })
  layoutZone(zone, null)
}

/**
 * Tells whether a wheel turned over the content of a place scrolls an element of that content, which the editor then
 * leaves to it rather than scrolling the diff.
 * @param event The wheel turned.
 * @param layer The element of the place.
 * @returns Whether an element between the target of the wheel and the place can scroll in the direction turned.
 */
function scrollsWithin (event: WheelEvent, layer: HTMLElement): boolean {
  for (let element = event.target instanceof HTMLElement ? event.target : null; element && element !== layer; element = element.parentElement) {
    const style = getComputedStyle(element)
    if (event.deltaX !== 0 && /auto|scroll/.test(style.overflowX) && element.scrollWidth > element.clientWidth) {
      return true
    }
    if (event.deltaY !== 0 && /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight) {
      return true
    }
  }
  return false
}

/**
 * Places the places the page asked for, makes the element of each new one and drops those no longer asked for, then
 * gives the page the elements; the places already under their line stay there unless all are placed again, as after a
 * new diff, so that the others do not move.
 * @param all Whether every place is placed again, else only those new or moved to another line.
 */
function placeZones (all = true): void {
  const wanted = new Map((props.anchors ?? []).map(anchor => [anchor.key, anchor]))
  /** The room the places taken away kept under each line, which a place new there takes until it is measured. */
  const freed = new Map<string, number>()
  for (const [key, zone] of zones) {
    if (!wanted.has(key)) {
      if (zone.placed) {
        freed.set(`${zone.anchor.side}:${zone.anchor.line}`, zone.placed.zone.heightInPx ?? 0)
      }
      unplaceZone(zone)
      zone.observer.disconnect()
      zones.delete(key)
    }
  }
  for (const [key, anchor] of wanted) {
    let zone = zones.get(key)
    if (!zone) {
      const layer = document.createElement('div')
      layer.className = 'diff-zone'
      layer.style.position = 'absolute'
      layer.addEventListener('wheel', event => {
        if (scrollsWithin(event, layer)) {
          event.stopPropagation()
        }
      }, { passive: true })
      const content = document.createElement('div')
      layer.append(content)
      const made: DiffZone = {
        anchor,
        content,
        layer,
        widget: { getId: () => `diff-zone-${instance}-${key}`, getDomNode: () => layer, getPosition: () => null },
        placed: null,
        observer: new ResizeObserver(() => resizeZone(made))
      }
      made.observer.observe(content)
      zone = made
      zones.set(key, zone)
    }
    const moved = zone.placed === null || zone.anchor.side !== anchor.side || zone.anchor.line !== anchor.line
    zone.anchor = anchor
    if (all || moved) {
      placeZone(zone, zone.content.offsetHeight ? undefined : freed.get(`${anchor.side}:${anchor.line}`))
    }
  }
  emit('zones', Object.fromEntries([...zones].map(([key, zone]) => [key, zone.content])))
  revealZone()
}

/**
 * Brings the place asked for into view once it is placed in the diff of the file shown, then keeps it there while the
 * places take their heights.
 */
function revealZone (): void {
  const key = revealed.value
  if (key === null || pending !== null || diffOutdated || !zones.get(key)?.placed) {
    return
  }
  revealed.value = null
  revealing = { key, until: performance.now() + REVEAL_SETTLE_MS }
  keepRevealed()
}

/**
 * Scrolls to the place kept in view, centred or its top at the top when it is taller than the view, until its time is
 * over. The places under one line follow the lines the diff shows there and stand in the order they were placed.
 */
function keepRevealed (): void {
  if (revealing && performance.now() > revealing.until) {
    revealing = null
  }
  const key = revealing?.key
  const placed = key === undefined ? null : zones.get(key)?.placed
  if (!key || !placed) {
    return
  }
  const { side, zone } = placed
  const line = zone.afterLineNumber
  if (line >= (side.getModel()?.getLineCount() ?? 0)) {
    side.revealLineInCenter(line, monaco.editor.ScrollType.Immediate)
    return
  }
  const keys = (props.anchors ?? []).map(anchor => anchor.key)
  const below = keys.slice(keys.indexOf(key) + 1)
    .map(other => zones.get(other)?.placed)
    .reduce((sum, other) => sum + (other && other.side === side && other.zone.afterLineNumber === line ? other.zone.heightInPx ?? 0 : 0), 0)
  const height = zone.heightInPx ?? 0
  const top = side.getTopForLineNumber(line + 1) - below - height
  side.setScrollTop(Math.max(0, top - Math.max(0, (side.getLayoutInfo().height - height) / 2)), monaco.editor.ScrollType.Immediate)
}

/**
 * Stops keeping a place in view, the person scrolling or acting in the diff.
 */
function stopRevealing (): void {
  revealing = null
}

/** The button asking to comment on a line, one in each version, null on its line until the pointer is on a line. */
const commentButtons = new Map<monaco.editor.ICodeEditor, { node: HTMLButtonElement, widget: monaco.editor.IOverlayWidget, line: number | null }>()

/**
 * Gives the range of lines of a version a line may be commented in.
 * @param version The version.
 * @param line The line.
 * @returns Its first and last line, null when the line may not be commented on.
 */
function commentRangeOf (version: 'old' | 'new', line: number): [number, number] | null {
  if (!props.commentLines) {
    return [1, Number.MAX_SAFE_INTEGER]
  }
  return props.commentLines[version].find(([first, last]) => line >= first && line <= last) ?? null
}

/**
 * Makes the button asking to comment on the lines of one version.
 * @param side The editor of the version.
 * @param version The version.
 */
function addCommentButton (side: monaco.editor.ICodeEditor, version: 'old' | 'new'): void {
  const node = document.createElement('button')
  node.type = 'button'
  node.className = 'diff-comment-button codicon codicon-add'
  node.title = 'Comment on this line, or on the lines selected'
  node.setAttribute('aria-label', 'Comment on this line')
  node.style.display = 'none'
  const button = { node, widget: { getId: () => `diff-comment-${instance}-${version}`, getDomNode: () => node, getPosition: () => null }, line: null as number | null }
  node.addEventListener('mousedown', event => event.preventDefault())
  node.addEventListener('click', () => {
    const line = button.line
    const range = line === null ? null : commentRangeOf(version, line)
    if (line === null || !range) {
      return
    }
    const selection = side.getSelection()
    const last = selection && selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber ? selection.endLineNumber - 1 : selection?.endLineNumber
    const spans = selection && last !== undefined && last > selection.startLineNumber && line >= selection.startLineNumber && line <= last && selection.startLineNumber >= range[0] && last <= range[1]
    const first = spans ? selection.startLineNumber : line
    const end = spans ? last : line
    const model = side.getModel()
    const code = model ? model.getValueInRange({ startLineNumber: first, startColumn: 1, endLineNumber: end, endColumn: model.getLineMaxColumn(end) }) : ''
    emit('comment', { side: version, end: codeLineOf(version, end), start: spans ? codeLineOf(version, first) : null, code })
  })
  side.addOverlayWidget(button.widget)
  commentButtons.set(side, button)
  side.onMouseMove(event => {
    const line = event.target.position?.lineNumber
    const onLine = [monaco.editor.MouseTargetType.CONTENT_TEXT, monaco.editor.MouseTargetType.CONTENT_EMPTY, monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS, monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS].includes(event.target.type)
    if (!props.commentable || event.target.type === monaco.editor.MouseTargetType.OVERLAY_WIDGET) {
      node.style.display = props.commentable ? node.style.display : 'none'
      return
    }
    if (!onLine || line === undefined) {
      return
    }
    if (!commentRangeOf(version, line)) {
      node.style.display = 'none'
      return
    }
    button.line = line
    node.style.top = `${side.getTopForLineNumber(line) - side.getScrollTop()}px`
    node.style.left = `${side.getLayoutInfo().lineNumbersLeft}px`
    node.style.height = `${side.getOption(monaco.editor.EditorOption.lineHeight)}px`
    node.style.display = ''
  })
  side.onMouseLeave(() => {
    node.style.display = 'none'
  })
  side.onDidScrollChange(() => {
    node.style.display = 'none'
  })
}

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
  const shown = sideBySideShown.value || side === editor?.getModifiedEditor()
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
  const previous = editor.getModel()
  if (previous && modelKey === key && modelPath === props.path && (previous.original.getValue() === props.before || edited())) {
    if (swapped) {
      setSwapping(false)
    }
    if (previous.original.getValue() !== props.before) {
      diffOutdated = true
      previous.original.setValue(props.before)
      numberEmptySides()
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
  modelsMade += 1
  const folder = `/${instance}/${modelsMade}/${encodeURIComponent(key)}`
  const models = {
    original: monaco.editor.createModel(props.before, undefined, monaco.Uri.file(`${folder}/before/${props.path}`)),
    modified: monaco.editor.createModel(props.after, undefined, monaco.Uri.file(`${folder}/after/${props.path}`))
  }
  pending = models
  setSwapping(true)
  void Promise.all([monaco.colorAhead(models.original), monaco.colorAhead(models.modified)])
    .then(async () => (asked === showing ? ahead?.compute(models, MAX_AHEAD_MS, props.ignoreWhitespace ?? false) : undefined))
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
      longLinesShown = false
      editor.updateOptions({ lineNumbersMinChars: monaco.lineNumberDigits(models.original, models.modified), stopRenderingLineAfter: monaco.editor.EditorOptions.stopRenderingLineAfter.defaultValue })
      editor.setModel(models)
      numberEmptySides()
      modelKey = key
      modelPath = props.path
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

/**
 * Lists the lines of one side of the changes whose words changed are the whole of their lines on both sides, such as a
 * line of encoded data written anew, where a highlight of the words would only cover the highlight of the lines.
 * @param changes The changes of the diff.
 * @param side The side the lines are of.
 * @returns Their numbers.
 */
function wholeLinesOf (changes: readonly monaco.editor.ILineChange[], side: 'original' | 'modified'): number[] {
  const models = editor?.getModel()
  if (!models) {
    return []
  }
  /**
   * Tells whether a range of words covers the lines of a side whole.
   * @param model The text of the side.
   * @param first The first line.
   * @param last The last line, 0 when the side has none.
   * @param start The line and column the words start at.
   * @param end The line and column the words end at.
   * @returns Whether they do.
   */
  const covers = (model: monaco.editor.ITextModel, first: number, last: number, start: [number, number], end: [number, number]): boolean => last !== 0
    && start[0] === first && start[1] === 1 && (end[0] > last || (end[0] === last && end[1] >= model.getLineMaxColumn(last)))
  return changes.flatMap(change => {
    const words = change.charChanges
    if (words?.length !== 1) {
      return []
    }
    const [only] = words
    const whole = covers(models.original, change.originalStartLineNumber, change.originalEndLineNumber, [only.originalStartLineNumber, only.originalStartColumn], [only.originalEndLineNumber, only.originalEndColumn])
      && covers(models.modified, change.modifiedStartLineNumber, change.modifiedEndLineNumber, [only.modifiedStartLineNumber, only.modifiedStartColumn], [only.modifiedEndLineNumber, only.modifiedEndColumn])
    const [start, end] = side === 'original' ? [change.originalStartLineNumber, change.originalEndLineNumber] : [change.modifiedStartLineNumber, change.modifiedEndLineNumber]
    return whole ? Array.from({ length: end - start + 1 }, (_, index) => start + index) : []
  })
}

/** The lines removed of the changes shown as lines changed alone, as {@link plainLinesOf} gives them. */
let plainRemovedLines = new Set<number>()
/** The lines removed of the changes whose words changed are their lines whole, as {@link wholeLinesOf} gives them. */
let wholeRemovedLines = new Set<number>()

/**
 * Marks on both sides the lines shown as lines changed alone, and those whose words changed are the lines whole, their
 * words then left without a highlight of their own.
 */
function markPlainLines (): void {
  const changes = editor?.getLineChanges() ?? []
  const marks = (lines: number[], className: string): monaco.editor.IModelDeltaDecoration[] => lines.map(line => ({ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className } }))
  const removed = plainLinesOf(changes, 'original')
  plainRemovedLines = new Set(removed)
  wholeRemovedLines = new Set(wholeLinesOf(changes, 'original'))
  plainLines[0]?.set([...marks(removed, 'diff-plain-line'), ...marks([...wholeRemovedLines], 'diff-whole-change')])
  plainLines[1]?.set([...marks(plainLinesOf(changes, 'modified'), 'diff-plain-line'), ...marks(wholeLinesOf(changes, 'modified'), 'diff-whole-change')])
  markPlainDeletedLines()
}

/**
 * Marks the lines removed that the inline view draws apart from the editor, each zone holding the lines of one change
 * removing lines, in order, as {@link markPlainLines} marks those of the editors, lines changed alone and lines changed
 * whole; nothing is marked when the zones do not match those changes one for one.
 */
function markPlainDeletedLines (): void {
  const zones = [...container.value?.querySelectorAll('.editor.modified .view-lines.line-delete') ?? []]
  const removed = (editor?.getLineChanges() ?? []).filter(change => change.originalEndLineNumber !== 0)
  const matched = zones.length === removed.length
  zones.forEach((zone, index) => {
    ;[...zone.querySelectorAll(':scope > .view-line')].forEach((line, rank) => {
      line.classList.toggle('diff-plain-line', matched && plainRemovedLines.has(removed[index].originalStartLineNumber + rank))
      line.classList.toggle('diff-whole-change', matched && wholeRemovedLines.has(removed[index].originalStartLineNumber + rank))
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
    renderSideBySide: sideBySideShown.value,
    useInlineViewWhenSpaceIsLimited: false,
    ignoreTrimWhitespace: props.ignoreWhitespace ?? false,
    scrollBeyondLastLine: false,
    hideUnchangedRegions: { enabled: props.collapsed ?? false },
    glyphMargin: false,
    lineDecorationsWidth: SIGNS_WIDTH,
    stickyScroll: { enabled: props.sticky ?? true }
  })
  addCommentButton(editor.getOriginalEditor(), 'old')
  addCommentButton(editor.getModifiedEditor(), 'new')
  const modifiedSide = editor.getModifiedEditor()
  const keepContentWidth = (): void => container.value?.style.setProperty('--diff-content-width', `${modifiedSide.getContentWidth()}px`)
  modifiedSide.onDidContentSizeChange(keepContentWidth)
  keepContentWidth()
  for (const side of [editor.getOriginalEditor(), editor.getModifiedEditor()]) {
    side.onDidLayoutChange(() => zones.forEach(zone => zone.placed?.side === side && layoutZone(zone, null)))
    const refold = { icons: side.createDecorationsCollection(), lines: '' }
    side.onDidChangeModelDecorations(() => showRefolds(side, refold))
    side.onDidChangeModel(() => {
      refold.lines = ''
    })
    refolds.push(() => showRefolds(side, refold))
    plainLines.push(side.createDecorationsCollection())
  }
  deletedLinesWatcher = new MutationObserver(records => {
    if (!sideBySideShown.value && records.some(record => [...record.addedNodes].some(node => node instanceof HTMLElement && (node.matches('.view-lines.line-delete') || node.querySelector('.view-lines.line-delete') !== null)))) {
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
    numberEmptySides()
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
    placeZones()
  })
  showModels()
  alignFoldIcons()
})

watch(() => [props.path, props.before, props.after, props.draft, props.draftKey], showModels)
watch(sideBySideShown, sideBySide => {
  editor?.updateOptions({ renderSideBySide: sideBySide })
  refolds.forEach(refold => refold())
  void nextTick(placeZones)
})
watch(() => JSON.stringify(props.anchors ?? []), () => placeZones(false))
watch(revealed, revealZone)
watch(() => props.commentable, commentable => {
  if (!commentable) {
    commentButtons.forEach(button => {
      button.node.style.display = 'none'
    })
  }
})
watch(() => props.collapsed, collapsed => editor?.updateOptions({ hideUnchangedRegions: { enabled: collapsed ?? false } }))
watch(() => props.ignoreWhitespace, ignore => editor?.updateOptions({ ignoreTrimWhitespace: ignore ?? false }))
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
  zones.forEach(zone => {
    unplaceZone(zone)
    zone.observer.disconnect()
  })
  zones.clear()
  commentButtons.forEach((button, side) => side.removeOverlayWidget(button.widget))
  commentButtons.clear()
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
    :class="`diff-words-${wordHighlight ?? 'aligned'}`"
    @wheel.capture.passive="stopRevealing"
    @pointerdown.capture="stopRevealing"
    @keydown.capture="stopRevealing"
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

.diff-editor .monaco-editor .diff-comment-button {
  position: absolute;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  border-radius: 4px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 12px;
  cursor: pointer;
}

.diff-editor .monaco-editor .diff-zone {
  z-index: 4;
  font-family: var(--font-sans, system-ui, sans-serif);
  white-space: normal;
}

.diff-editor .monaco-editor .insert-sign,
.diff-editor .monaco-editor .delete-sign {
  justify-content: center;
}

/* The color of removed lines the inline view draws apart runs to the end of the content, as that of the other lines. */
.diff-editor .monaco-editor .view-lines.line-delete {
  min-width: var(--diff-content-width, 100%);
}

/* The mark ending a line too long to draw keeps within the line, the removed lines having no clip, above their color. */
.diff-editor .monaco-editor .mtkoverflow {
  position: relative;
  z-index: 1;
  margin-inline-start: 1ch;
  padding: 0 0.5em;
  border-width: 0;
  border-radius: 4px;
  font-size: 0.85em;
  line-height: 1.4;
  vertical-align: 0.1em;
}

/* Monaco draws a whole-line decoration with this exact style, a range of words with its own offsets. */
.diff-editor .monaco-editor .cdr.char-insert[style="left:0;width:100%;"],
.diff-editor .monaco-editor .cdr.char-delete[style="left:0;width:100%;"],
.diff-editor .monaco-editor .line-delete > .view-line.char-delete,
.diff-editor.diff-words-aligned .monaco-editor .view-overlays > div:has(> .diff-plain-line) > .char-insert,
.diff-editor.diff-words-aligned .monaco-editor .view-overlays > div:has(> .diff-plain-line) > .char-delete,
.diff-editor.diff-words-aligned .monaco-editor .line-delete > .view-line.diff-plain-line .char-delete,
.diff-editor .monaco-editor .view-overlays > div:has(> .diff-whole-change) > .char-insert,
.diff-editor .monaco-editor .view-overlays > div:has(> .diff-whole-change) > .char-delete,
.diff-editor .monaco-editor .line-delete > .view-line.diff-whole-change .char-delete,
.diff-editor.diff-words-none .monaco-editor .char-insert,
.diff-editor.diff-words-none .monaco-editor .char-delete {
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
