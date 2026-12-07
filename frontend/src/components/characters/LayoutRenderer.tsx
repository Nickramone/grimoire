import { createElement, Fragment, useContext, useEffect, useMemo } from 'react'
import type { ReactNode } from 'react'
import FieldRenderer from './FieldRenderer'
import DerivedCell from './DerivedCell'
import EntryMarkdown from './EntryMarkdown'
import type { FieldDefinition } from './FieldRenderer'
import { evaluate, isVisible, computedOverrides } from './expressions'
import { entryRow, perEntryState } from './entryRows'
import type { EntryListDefinition } from './entryRows'
import OverridableValue from './OverridableValue'
import LayoutTabs from './LayoutTabs'
import TierSelect from './TierSelect'
import Pips from './Pips'
import { fieldState } from './onPick'
import SheetPortrait from './SheetPortrait'
import { useCharacterMedia } from './characterMedia'
import { actionPrompts, findAction, planAction } from './sheetActions'
import { findPrompt, PromptLauncher } from './sheetPrompts'
import type { PromptRequest } from './sheetPrompts'
import { disabledBtn, ghostBtn } from './characterStyles'
import SheetOrder from './SheetOrder'
import type { OrderItem } from './SheetOrder'
import { isPartyValue } from './party'

/**
 * Renders a schema's `layout_ast` — the parsed, allowlisted form of its
 * `layout_html` — as React elements.
 *
 * The security property this file exists to preserve: **nothing a schema wrote
 * is ever inserted as HTML**. The server parses `layout_html` into a plain-JSON
 * AST (backend/services/characters/layout_html.py), and this walks that AST
 * calling `createElement` with an allowlisted tag name. There is no
 * `dangerouslySetInnerHTML` anywhere in the character system, so a hostile
 * schema has no markup-injection surface to aim at — by the time a layout
 * renders, it is data, not markup.
 *
 * The allowlist is re-applied here rather than trusted from the server: the
 * same defence-in-depth rule the theme system follows for colour tokens, which
 * matters more here because a layout carries structure.
 *
 * Interactive widgets are always real components. `<g-field>` renders a
 * FieldRenderer; a schema cannot write an `<input>` of its own, so it cannot
 * forge a control that looks like part of the app.
 */

/** One node of a parsed layout: an element, or a text node. */
export interface LayoutNode {
  tag?: string
  text?: string
  attrs?: Record<string, string>
  children?: LayoutNode[]
}

type Values = Record<string, unknown>

interface ComputedDefinition {
  label?: string
  formula?: string
}

/** The parts of a schema document the layout reads. */
export interface SheetDocument {
  id?: string
  name?: string
  fields?: Record<string, FieldDefinition>
  computed?: Record<string, ComputedDefinition | string>
  content_types?: Record<string, unknown>
  styles_css?: string
  [key: string]: unknown
}

type OnChange = (name: string, value: unknown, meta?: unknown) => void | Promise<void>

// Inside a <g-repeat>, the row being drawn: its values, its columns, and how
// to write a cell back.
interface RowScope {
  row: Values
  // The row as the sheet reads it, its `default_from` cells worked out.
  derivedRow: Values
  columns: Record<string, FieldDefinition>
  edit: (key: string, value: unknown) => void
  // A content_list's row as `row` reads it, for its per-entry fields'
  // `visible_if` and `disabled_if`.
  entry?: Values
}

// What every node is drawn with, handed down the tree.
interface RenderContext {
  key: string
  schemaDocument?: SheetDocument
  data?: Values
  context: Values
  onChange?: OnChange
  onReset?: (name: string) => void
  onOverride?: (name: string, value: unknown) => void
  overrides: Values
  readOnly: boolean
  entries: Record<string, unknown>
  schemaId?: string
  rowScope?: RowScope
  // Opens one of the sheet's prompts, when the page showing the sheet can.
  openPrompt?: (request: PromptRequest) => void
  // The character's campaign, named beside a field the campaign sets.
  campaignName?: string | null
}

interface Props {
  ast?: LayoutNode[] | null
  document?: SheetDocument
  data?: Values
  computed?: Values
  context?: Values
  onChange?: OnChange
  onReset?: (name: string) => void
  onOverride?: (name: string, value: unknown) => void
  readOnly?: boolean
  scope?: string
  entries?: Record<string, unknown>
  schemaId?: string
}

// Structural tags a layout may draw with, mirroring ALLOWED_TAGS on the server.
const ALLOWED_TAGS = new Set([
  'div',
  'span',
  'section',
  'article',
  'header',
  'footer',
  'aside',
  'main',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'small',
  'strong',
  'em',
  'b',
  'i',
  'u',
  's',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
  'caption',
  'figure',
  'figcaption',
  'img',
  'fieldset',
  'legend',
  'label',
  // Collapsible sections. The server allowed these long before this list did,
  // so a sheet's "Other details" was flattened open - its contents drawn with
  // no box and no way to fold them away.
  'details',
  'summary',
])

const DIRECTIVES = new Set([
  'g-field',
  'g-computed',
  'g-label',
  'g-value',
  'g-repeat',
  'g-if',
  'g-section',
  'g-tabs',
  'g-tab',
  'g-option',
  'g-tier',
  'g-pips',
  'g-check',
  'g-portrait',
  'g-action',
  'g-order',
  'g-order-item',
])

// HTML attribute → React prop, for the few that differ.
const PROP_NAMES: Record<string, string> = {
  class: 'className',
  for: 'htmlFor',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
}

const VOID_TAGS = new Set(['br', 'hr', 'img'])

// Attributes a structural tag may carry, mirroring _GLOBAL_ATTRS and _TAG_ATTRS
// on the server. Anything else - `style`, an `on*` handler, a React-only prop
// such as `dangerouslySetInnerHTML` - is dropped.
const GLOBAL_ATTRS = new Set(['class', 'id', 'title', 'role'])
const TAG_ATTRS: Record<string, Set<string>> = {
  img: new Set(['src', 'alt', 'width', 'height', 'loading']),
  td: new Set(['colspan', 'rowspan']),
  th: new Set(['colspan', 'rowspan', 'scope']),
  label: new Set(['for']),
  details: new Set(['open']),
}

// Relative or https, as the server's _check_url allows.
function inertUrl(value: string): boolean {
  const candidate = value.trim().toLowerCase()
  if (!candidate || candidate.startsWith('https://') || candidate.startsWith('/')) return true
  const colon = candidate.indexOf(':')
  return colon === -1 || /[/?#]/.test(candidate.slice(0, colon))
}

function toProps(tag: string, attrs: Record<string, unknown> = {}, key: string) {
  const props: Record<string, unknown> = { key }
  const allowed = TAG_ATTRS[tag]
  for (const [name, value] of Object.entries(attrs)) {
    // Belt and braces: the server parses layouts down to string attributes
    // from a closed list, and so do we.
    if (typeof value !== 'string') continue
    if (name.startsWith('on')) continue
    if (name === 'src' && !inertUrl(value)) continue
    if (name.startsWith('data-') || name.startsWith('aria-')) {
      props[name] = value
      continue
    }
    if (!GLOBAL_ATTRS.has(name) && !allowed?.has(name)) continue
    // A boolean attribute: present means open, whatever its value. React would
    // read `open=""` as false and draw the section closed.
    if (name === 'open') {
      props.open = true
      continue
    }
    props[PROP_NAMES[name] || name] = value
  }
  return props
}

export default function LayoutRenderer({
  ast,
  document: schemaDocument,
  data,
  computed,
  // The sheet's evaluation context: field values with their `default_from`
  // defaults applied, computed values, and the resolved entries. Built from
  // raw data alone, a layout condition would never see a derived value - a
  // Spellcasting panel gated on a class-derived `is_caster` would stay hidden
  // for every wizard.
  context: sheetContext,
  onChange,
  onReset,
  // Overrules a computed value, or with `undefined` hands it back to its
  // formula. The player can override any value on the sheet.
  onOverride,
  readOnly = false,
  scope = 'gc-sheet',
  entries = {},
  schemaId,
}: Props) {
  const css = schemaDocument?.styles_css

  // A schema's stylesheet arrives already scoped to the sheet's class by the
  // server (the CSP allows inline styles, so that scoping is what confines it).
  // Removed on unmount so leaving one sheet cannot restyle the next.
  useEffect(() => {
    if (!css) return undefined
    const element = window.document.createElement('style')
    element.setAttribute('data-character-sheet', scope)
    element.textContent = css
    window.document.head.appendChild(element)
    return () => element.remove()
  }, [css, scope])

  const context = useMemo<Values>(
    () => sheetContext || { ...(data || {}), ...(computed || {}) },
    [sheetContext, data, computed]
  )
  const openPrompt = useContext(PromptLauncher) || undefined
  const campaignName = useCharacterMedia()?.character.campaign_name

  if (!Array.isArray(ast)) return null

  return (
    <div className={scope}>
      {ast.map((node, index) =>
        renderNode(node, {
          key: `n${index}`,
          schemaDocument,
          data,
          context,
          onChange,
          onReset,
          onOverride,
          overrides: computedOverrides(schemaDocument, data),
          readOnly,
          entries,
          schemaId,
          openPrompt,
          campaignName,
        })
      )}
    </div>
  )
}

function renderChildren(children: LayoutNode[] | undefined, ctx: RenderContext): ReactNode {
  if (!Array.isArray(children)) return null
  return children.map((child, index) => renderNode(child, { ...ctx, key: `${ctx.key}-${index}` }))
}

function renderNode(node: LayoutNode, ctx: RenderContext): ReactNode {
  if (!node || typeof node !== 'object') return null

  // A text node.
  if (typeof node.text === 'string') return node.text

  const tag = node.tag
  if (!tag) return null

  if (DIRECTIVES.has(tag)) return renderDirective(node, ctx)

  if (!ALLOWED_TAGS.has(tag)) {
    // Unknown tag: render its children rather than dropping the subtree, so a
    // layout written against a newer schema version degrades to something
    // readable instead of a hole.
    return <Fragment key={ctx.key}>{renderChildren(node.children, ctx)}</Fragment>
  }

  const props = toProps(tag, node.attrs, ctx.key)
  if (VOID_TAGS.has(tag)) return createElement(tag, props)
  return createElement(tag, props, renderChildren(node.children, ctx))
}

function renderDirective(node: LayoutNode, ctx: RenderContext): ReactNode {
  const {
    schemaDocument,
    data,
    context,
    onChange,
    onReset,
    onOverride,
    overrides = {},
    readOnly,
    key,
    entries,
    schemaId,
  } = ctx
  const attrs: Record<string, string> = node.attrs || {}
  const fields: Record<string, FieldDefinition> = schemaDocument?.fields || {}
  const name = attrs.name

  // `visible_if` hides one directive without wrapping it in a <g-if>, which
  // reads better for a single field. A broken condition shows the element
  // rather than hiding it: losing access to your own data is the worse failure.
  if (!isVisible(attrs.visible_if, context)) return null

  switch (node.tag) {
    case 'g-field': {
      // Inside a <g-repeat>, a name that matches one of the list's columns
      // addresses this row's cell rather than a field on the character.
      const rowScope = ctx.rowScope
      const scoped = rowScope?.columns?.[name]
      if (rowScope && scoped) {
        // A per-entry field draws only on the rows its `visible_if` holds for,
        // and is read-only where its `disabled_if` does.
        const entryState = rowScope.entry
          ? perEntryState(scoped, rowScope.entry, context)
          : { shown: true, locked: false }
        if (!entryState.shown) return null
        const locked = readOnly || scoped.readonly === true || entryState.locked
        return (
          <DerivedCell
            key={key}
            name={name}
            definition={{ ...scoped, ...(attrs.label ? { label: attrs.label } : {}) }}
            stored={rowScope.row?.[name]}
            worked={rowScope.derivedRow?.[name]}
            onChange={locked ? undefined : (value) => rowScope.edit(name, value)}
            readOnly={locked || attrs.readonly !== undefined}
            hideLabel={attrs.label === ''}
          />
        )
      }

      const definition = fields[name]
      // A layout naming a field the schema does not declare renders nothing
      // rather than an error box: the schema validator already rejects this at
      // install, so reaching here means a stored document drifted.
      if (!definition) return null
      // A field declaring its own condition honours it wherever it is drawn, so
      // a schema does not have to repeat the condition in every layout.
      if (!isVisible(definition.visible_if, context)) return null
      const state = fieldState(name, definition, data, context)
      // The campaign sets a `from_campaign` field (its house rules): shown,
      // never edited, with the campaign that decides it. A value the party
      // shares (`party:<key>`) is the exception: anyone at the table edits it,
      // and the edit is written to the campaign (Nickramone fork).
      const source = (definition as { from_campaign?: string }).from_campaign
      const shared = isPartyValue(source)
      const fromCampaign = Boolean(source) && !shared
      const editable = !readOnly && !fromCampaign && attrs.readonly === undefined
      const label = attrs.label ?? definition.label
      return (
        <FieldRenderer
          key={key}
          name={name}
          definition={{
            ...definition,
            ...(attrs.label ? { label: attrs.label } : {}),
            ...(source === 'house_rules' && label
              ? { label: `${label} (${ctx.campaignName || 'no campaign'})` }
              : {}),
          }}
          value={state.value}
          derivedValue={context?.[name]}
          derived={editable && state.derived}
          onReset={editable && state.overridden && onReset ? () => onReset(name) : undefined}
          onChange={
            readOnly || fromCampaign
              ? undefined
              : (...args: [unknown, unknown?]) => void onChange?.(name, ...args)
          }
          readOnly={readOnly || fromCampaign || attrs.readonly !== undefined}
          hideLabel={attrs.label === ''}
          variant={attrs.variant}
          entries={entries}
          schemaId={schemaId || schemaDocument?.id}
          contentTypes={schemaDocument?.content_types || {}}
          context={context}
        />
      )
    }

    case 'g-computed': {
      const definition = computedDefinition(schemaDocument, name)
      return (
        <FieldRenderer
          key={key}
          name={name}
          definition={{
            type: 'text',
            label: attrs.label ?? definition?.label ?? name,
          }}
          value={context?.[name]}
          readOnly
          hideLabel={attrs.label === ''}
          overridden={name in overrides}
          onOverride={
            !readOnly && attrs.readonly === undefined && onOverride && definition
              ? (value) => onOverride(name, value)
              : undefined
          }
        />
      )
    }

    case 'g-label': {
      const text = attrs.text || fields[name]?.label || name || ''
      return <span key={key}>{text}</span>
    }

    case 'g-value': {
      // `formula` shows a worked-out expression instead of a named value: a
      // row's own attack bonus inside a <g-repeat>, where no computed value
      // could name it. It is a display, never edited or overridden; one that
      // does not parse shows nothing.
      // `markdown` draws the value as rich text, as the catalog draws an
      // entry's description: a spell's text inside a <details> of its row.
      if (attrs.markdown !== undefined) {
        const raw =
          attrs.formula !== undefined ? evaluate(attrs.formula, context, null) : context?.[name]
        // Only text is drawn: a property the entry lacks works out to 0.
        return typeof raw === 'string' && raw.trim() ? <EntryMarkdown key={key} body={raw} /> : null
      }
      if (attrs.formula !== undefined) {
        return <span key={key}>{formatValue(evaluate(attrs.formula, context, null))}</span>
      }
      const value = context?.[name]
      const editable = !readOnly && attrs.readonly === undefined
      const computedField = computedDefinition(schemaDocument, name)
      // A computed value is overridden; a plain text or number field is simply
      // edited in place. Anything else - a list, a reference - stays a display.
      if (editable && computedField && onOverride) {
        return (
          <OverridableValue
            key={key}
            label={computedField.label || name}
            display={formatValue(value)}
            raw={value}
            overridden={name in overrides}
            onOverride={(next: unknown) => onOverride(name, next)}
          />
        )
      }
      const field = fields[name]
      if (editable && field && ['text', 'number'].includes(field.type || 'text') && onChange) {
        const state = fieldState(name, field, data, context)
        return (
          <OverridableValue
            key={key}
            label={field.label || name}
            display={formatValue(value)}
            raw={value}
            overridden={state.overridden}
            onOverride={(next: unknown) => {
              // Clearing a derived field hands it back to its default; clearing
              // a plain one empties it.
              if (next === undefined && state.overridden && onReset) onReset(name)
              else void onChange(name, next === undefined ? null : next)
            }}
          />
        )
      }
      return <span key={key}>{formatValue(value)}</span>
    }

    case 'g-if':
      return evaluate(attrs.test, context) ? (
        <Fragment key={key}>{renderChildren(node.children, ctx)}</Fragment>
      ) : null

    case 'g-tabs': {
      // Each child <g-tab> is a page; anything else inside is ignored, as a
      // stray node between pages has nowhere sensible to go.
      const tabs = (node.children || [])
        .filter((child) => child?.tag === 'g-tab')
        .filter((child) => isVisible(child.attrs?.visible_if, context))
        .map((child, index) => ({
          title:
            titleFrom(child.attrs?.title_from, context) || child.attrs?.title || String(index + 1),
          content: renderChildren(child.children, { ...ctx, key: `${key}-p${index}` }),
        }))
      return <LayoutTabs key={key} tabs={tabs} scope={key} />
    }

    case 'g-tab':
      // Outside a <g-tabs> a page is just its contents.
      return <Fragment key={key}>{renderChildren(node.children, ctx)}</Fragment>

    case 'g-option': {
      // One option of a multiselect as its own checkbox, so a skill's box can
      // sit beside that skill. The field is still one list.
      const field = fields[attrs.field]
      if (!field || field.type !== 'multiselect' || attrs.value === undefined) return null
      const state = fieldState(attrs.field, field, data, context)
      const list: unknown[] = Array.isArray(state.value) ? state.value : []
      const checked = list.includes(attrs.value)
      const editable = !readOnly && onChange
      const order = optionValues(field)
      const toggle = () => {
        const next = checked ? list.filter((v) => v !== attrs.value) : [...list, attrs.value]
        // Kept in the field's own option order, as the multiselect would.
        void onChange?.(
          attrs.field,
          order.filter((option) => next.includes(option))
        )
      }
      return (
        <input
          key={key}
          type="checkbox"
          // The author's class rides along, so a sheet can tell a proficiency box
          // from an expertise box in its stylesheet.
          className={['gc-option', attrs.class].filter(Boolean).join(' ')}
          title={attrs.label || attrs.value}
          // Matched to the app's other checkboxes; without it an option box
          // was the browser's default blue among gold ones.
          style={{ width: 14, height: 14, margin: 0, accentColor: 'var(--gold)' }}
          checked={checked}
          disabled={!editable}
          onChange={editable ? toggle : undefined}
          aria-label={attrs.label || attrs.value}
        />
      )
    }

    case 'g-tier': {
      const ladder = String(attrs.fields || '')
        .split(/\s+/)
        .filter((name) => fields[name]?.type === 'multiselect')
      if (!ladder.length || attrs.value === undefined) return null
      const lists = ladder.map((name): unknown[] => {
        const current = fieldState(name, fields[name], data, context).value
        return Array.isArray(current) ? current : []
      })
      // The highest rung holding the value; expertise alone still reads as
      // expertise, whatever the proficiency list says.
      let level = 0
      lists.forEach((list, index) => {
        if (list.includes(attrs.value)) level = index + 1
      })
      const labels = String(attrs.labels || '').split('|')
      const titles = String(attrs.titles || '').split('|')
      while (labels.length < ladder.length + 1) labels.push(String(labels.length))
      const editable = !readOnly && onChange
      const choose = (next: number) => {
        ladder.forEach((name, index) => {
          const order = optionValues(fields[name])
          const has = lists[index].includes(attrs.value)
          const want = index < next
          if (has === want) return
          const updated = want
            ? [...lists[index], attrs.value]
            : lists[index].filter((v) => v !== attrs.value)
          void onChange?.(
            name,
            order.filter((option) => updated.includes(option))
          )
        })
      }
      return (
        <TierSelect
          key={key}
          level={level}
          labels={labels}
          titles={titles}
          label={attrs.label || attrs.value}
          disabled={!editable}
          onChange={editable ? choose : undefined}
        />
      )
    }

    case 'g-pips': {
      // `count` is a number, or a field or computed value holding one;
      // `formula` works the count out instead, so inside a <g-repeat> each row
      // can draw as many boxes as its own `row.uses` says. A formula that does
      // not parse draws no boxes.
      const count = attrs.formula
        ? Math.floor(Number(evaluate(attrs.formula, context, 0)) || 0)
        : /^\d+$/.test(String(attrs.count || ''))
          ? Number(attrs.count)
          : Number(context?.[attrs.count]) || 0
      // Inside a <g-repeat>, `per` names the row's own column holding how many
      // are used - a feature's uses ticked off on its own line - and an edit is
      // written back into that row. Outside one, or naming no column, `value`
      // is the character's field as before.
      const rowScope = ctx.rowScope
      if (attrs.per && rowScope?.columns?.[attrs.per]) {
        const per = attrs.per
        const editable = Boolean(!readOnly && onChange && rowScope.columns[per].readonly !== true)
        return (
          <Pips
            key={key}
            count={count}
            used={Number(rowScope.row?.[per]) || 0}
            label={attrs.label || per}
            disabled={!editable}
            onChange={editable ? (next: number) => rowScope.edit(per, next) : undefined}
          />
        )
      }
      const usedField = fields[attrs.value]
      const used = usedField
        ? Number(fieldState(attrs.value, usedField, data, context).value) || 0
        : 0
      const editable = Boolean(!readOnly && onChange && usedField)
      return (
        <Pips
          key={key}
          count={count}
          used={used}
          label={attrs.label || attrs.value || ''}
          disabled={!editable}
          onChange={editable ? (next: number) => void onChange?.(attrs.value, next) : undefined}
        />
      )
    }

    case 'g-check': {
      // A checkbox column of a list, or a checkbox per-entry field of a
      // content_list, ticked from wherever the sheet puts the box: a shield's
      // "equipped" beside the armour class, though the shield is a row of the
      // equipment. `where` picks the rows the box speaks for.
      const field = fields[attrs.field]
      const per = attrs.per
      if (!field || !per || !checkboxProperty(field, per)) return null
      const stored: unknown = data?.[attrs.field]
      const rows: unknown[] = Array.isArray(stored) ? stored : []
      const matching = matchingRows(field, rows, attrs.where, context, entries)
      const value = (index: number) => {
        const row = rows[index] as Values
        return field.type === 'list' ? row[per] : (row._per as Values | undefined)?.[per]
      }
      const checked = matching.some((index) => Boolean(value(index)))
      // Nothing to tick until a matching row exists: a box for a shield the
      // character does not own would have nowhere to write.
      const editable = Boolean(!readOnly && onChange && matching.length)
      const toggle = () => {
        // Ticking marks the first matching row - one shield in hand, not every
        // shield in the pack; clearing it clears every matching row, so the box
        // reads unticked afterwards.
        const targets = new Set(checked ? matching : matching.slice(0, 1))
        const next = rows.map((existing, index) => {
          if (!targets.has(index)) return existing
          const row = existing as Values
          if (field.type === 'list') return { ...row, [per]: !checked }
          return { ...row, _per: { ...((row._per as Values | undefined) || {}), [per]: !checked } }
        })
        void onChange?.(attrs.field, next)
      }
      return (
        <input
          key={key}
          type="checkbox"
          className={['gc-check', attrs.class].filter(Boolean).join(' ')}
          title={attrs.label || per}
          style={{ width: 14, height: 14, margin: 0, accentColor: 'var(--gold)' }}
          checked={checked}
          disabled={!editable}
          onChange={editable ? toggle : undefined}
          aria-label={attrs.label || per}
        />
      )
    }

    case 'g-action': {
      // A button for one of the sheet's `actions`: a rest, a level gained.
      // Pressing it works out every step against the sheet as it stands and
      // writes the result through the same path as an edit by hand, so a
      // content list's picks and losses are followed up as usual; the prompts
      // the action names open after. With `prompt` instead of `name`, the
      // button opens that prompt alone - to make a choice again.
      const action = findAction(schemaDocument, name)
      const prompt = attrs.prompt ? findPrompt(schemaDocument, attrs.prompt) : undefined
      if (!action && !prompt) return null
      const opens = action ? actionPrompts(action) : [attrs.prompt!]
      const editable = Boolean(
        !readOnly && (action ? onChange : true) && (!opens.length || ctx.openPrompt)
      )
      const run = async () => {
        if (action) {
          if (action.confirm && !window.confirm(action.confirm)) return
          const patch = planAction(action, { document: schemaDocument, data, context, entries })
          // The bookkeeping first - what each pick granted, the records - so a
          // list's own follow-up reads it as the action left it; each change
          // in turn, so one follow-up does not write over the next.
          const order = Object.entries(patch).sort(
            ([a], [b]) => Number(!a.startsWith('_')) - Number(!b.startsWith('_'))
          )
          // The view's onChange is async; the type here says only that it is called.
          // Marked `written`: the sheet's own writes set off no `on_change`.
          for (const [field, value] of order) {
            await Promise.resolve(onChange?.(field, value, { written: true }))
          }
        }
        for (const promptName of opens) ctx.openPrompt?.({ prompt: promptName })
      }
      return (
        <button
          key={key}
          type="button"
          className={['gc-action', attrs.class].filter(Boolean).join(' ')}
          style={editable ? ghostBtn : { ...ghostBtn, ...disabledBtn }}
          disabled={!editable}
          onClick={editable ? () => void run() : undefined}
        >
          {attrs.label || action?.label || prompt?.label}
        </button>
      )
    }

    case 'g-portrait':
      // The character's own art, not a field's: the sheet only says where.
      return <SheetPortrait key={key} className={attrs.class} />

    case 'g-section':
      return (
        <section key={key} className="gc-section" data-section={attrs.name || undefined}>
          {attrs.title ? <h3>{attrs.title}</h3> : null}
          {renderChildren(node.children, ctx)}
        </section>
      )

    case 'g-repeat':
      // Iterates a `list` field's rows, or the entries of a `content_list`. A
      // repeat over anything else renders nothing rather than erroring — the
      // schema validator has already checked the field exists.
      return (
        <Fragment key={key}>
          {repeatItems(node, ctx).map((item) => (
            <Fragment key={item.key}>{item.content}</Fragment>
          ))}
        </Fragment>
      )

    case 'g-order': {
      // The blocks inside, in the order the player dragged them into, stored
      // as their keys, one per line, in the text field `field`.
      const field = attrs.field
      const editable = !readOnly && !!onChange && !!field && !!fields[field]
      return (
        <SheetOrder
          key={key}
          items={orderItems(node.children, ctx)}
          stored={field ? data?.[field] : undefined}
          readOnly={!editable}
          onReorder={(keys) => void onChange?.(field, keys.join('\n'))}
        />
      )
    }

    case 'g-order-item':
      // Outside a <g-order> it is only its contents.
      return <Fragment key={key}>{renderChildren(node.children, ctx)}</Fragment>

    default:
      return null
  }
}

// The longest a tab's title may be once it comes from a field, so a long name
// can't stretch the tab bar.
const MAX_TAB_TITLE = 40

// A tab's title worked out from its `title_from` expression, or '' when there
// is none or it comes out empty - `title`, then the page number, take over.
function titleFrom(source: unknown, context: Values): string {
  if (!source) return ''
  const value = evaluate(source, context, null)
  if (value === null || value === undefined || value === false || typeof value === 'object') {
    return ''
  }
  const text = String(value).trim()
  return text.length > MAX_TAB_TITLE ? `${text.slice(0, MAX_TAB_TITLE - 1)}…` : text
}

// A <g-repeat> over a content_list: one pass per entry, the entry read as
// `row` - the catalog entry with the character's per-entry values on top, or a
// freeform entry as written, its `_inline` flag included so a sheet can leave
// it out. Unlike a list row, the entry's properties are not laid over the
// character's own names: an item's `name` would hide the hero's. A <g-field>
// naming one of the per-entry fields edits that entry's value.
function entryRepeatItems(
  node: LayoutNode,
  ctx: RenderContext,
  listName: string,
  rows: unknown[]
): OrderItem[] {
  const { key, schemaDocument, context, onChange, entries } = ctx
  const attrs = node.attrs || {}
  const definition = (schemaDocument?.fields?.[listName] || {}) as FieldDefinition
  const declared = (definition.per_entry_fields || {}) as Record<string, FieldDefinition>
  const columns: Record<string, FieldDefinition> = Object.fromEntries(
    Object.entries(declared).map(([name, field]) => [name, { ...field, key: name }])
  )
  const table = (context?._entries || entries || {}) as Record<string, unknown>
  const keys = rowKeys(listName, rows, undefined)

  const items: OrderItem[] = []
  rows.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
    const item = raw as Values
    const per = (item._per || {}) as Values
    // The entry with the character's per-entry values on top, its id as
    // `_ref` (`has_ref(masteries, row._ref)`), and the list's `row_computed`.
    // A reference whose entry is not to hand reads as its own values alone.
    const row = entryRow(definition as EntryListDefinition, item, context, table) || {}
    if (attrs.where && !evaluate(attrs.where, { ...context, row }, false)) return
    const edit = (name: string, value: unknown) => {
      const next = rows.map((existing, i) =>
        i === index
          ? {
              ...(existing as Values),
              _per: {
                ...(((existing as Values)._per as Values | undefined) || {}),
                [name]: value,
              },
            }
          : existing
      )
      void onChange?.(listName, next)
    }
    items.push({
      key: keys[index],
      content: renderChildren(node.children, {
        ...ctx,
        key: `${key}-${index}`,
        context: { ...context, row, _index: index },
        rowScope: { row: per, derivedRow: per, columns, edit, entry: row },
      }),
    })
  })
  return items
}

// The blocks a <g-order> moves, in the layout's order. Each row a <g-repeat>
// draws is one block, keyed by its list and the row (see rowKeys); a
// <g-order-item key> is one block; a <g-if> that holds lends its children, as
// if they stood in the <g-order> itself; anything else is a block keyed by its
// place. Whitespace between them is no block.
function orderItems(children: LayoutNode[] | undefined, ctx: RenderContext): OrderItem[] {
  if (!Array.isArray(children)) return []
  const items: OrderItem[] = []
  children.forEach((child, index) => {
    if (!child || typeof child !== 'object') return
    const childCtx = { ...ctx, key: `${ctx.key}-${index}` }
    if (typeof child.text === 'string') {
      if (child.text.trim()) items.push({ key: `@${childCtx.key}`, content: child.text })
      return
    }
    const attrs = child.attrs || {}
    if (!isVisible(attrs.visible_if, ctx.context)) return
    if (child.tag === 'g-repeat') {
      items.push(...repeatItems(child, childCtx))
    } else if (child.tag === 'g-if') {
      if (evaluate(attrs.test, ctx.context)) items.push(...orderItems(child.children, childCtx))
    } else if (child.tag === 'g-order-item') {
      items.push({
        key: attrs.key || `@${childCtx.key}`,
        content: renderChildren(child.children, childCtx),
      })
    } else {
      items.push({ key: `@${childCtx.key}`, content: renderNode(child, childCtx) })
    }
  })
  return items
}

// A stable key for each row of a list: the list's name, what the row is - a
// catalog entry's reference, a freeform entry's name, or a list row's first
// column - and `#2` on the second row that is the same thing. Keys stay put
// when other rows come and go; renaming a list row makes it a new one.
function rowKeys(listName: string, rows: unknown[], firstColumn: string | undefined): string[] {
  const seen = new Map<string, number>()
  return rows.map((raw, index) => {
    let base = `#${index}`
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const item = raw as Values
      if (item._ref !== undefined && item._ref !== null && item._ref !== '') {
        base = `ref:${String(item._ref)}`
      } else if (item._inline) {
        base = `inline:${String(item.name ?? '')}`
      } else if (firstColumn && item[firstColumn] !== undefined && item[firstColumn] !== null) {
        base = `row:${String(item[firstColumn])}`
      }
    }
    const count = (seen.get(base) || 0) + 1
    seen.set(base, count)
    return `${listName}:${base}${count > 1 ? `#${count}` : ''}`
  })
}

// The rows a <g-repeat> draws, each with its key.
function repeatItems(node: LayoutNode, ctx: RenderContext): OrderItem[] {
  const { schemaDocument, data, context, onChange } = ctx
  const attrs = node.attrs || {}
  const fields: Record<string, FieldDefinition> = schemaDocument?.fields || {}
  const listName = attrs.over
  const rows: unknown = data?.[listName]
  if (!Array.isArray(rows)) return []
  if (fields[listName]?.type === 'content_list') {
    return entryRepeatItems(node, ctx, listName, rows)
  }
  // The context's copy of the rows has the `default_from` cells worked out.
  // Conditions inside the repeat read that, so a <g-if test> on `age` sees the
  // number the cell shows; edits go to the stored rows.
  const derivedRows: unknown = context?.[listName]

  const listDefinition = fields[listName] || {}
  const columns = (listDefinition.columns || []) as FieldDefinition[]
  // Inside a repeat, a <g-field name="qty"/> means *this row's* qty. The row's
  // columns therefore shadow the character's own fields, and an edit is
  // written back into the row rather than to a top-level field.
  const columnsByKey: Record<string, FieldDefinition> = Object.fromEntries(
    columns.map((column) => [column.key, column])
  )
  const firstColumn = columns[0]?.key
  const keys = rowKeys(listName, rows, typeof firstColumn === 'string' ? firstColumn : undefined)

  const items: OrderItem[] = []
  rows.forEach((row: Values | null, index: number) => {
    const derivedRow = (
      Array.isArray(derivedRows) && derivedRows[index] && typeof derivedRows[index] === 'object'
        ? derivedRows[index]
        : row || {}
    ) as Values
    // `where` picks the rows drawn, reading the row as `row`, as a per-row form
    // does; one that does not parse draws no row.
    if (attrs.where && !evaluate(attrs.where, { ...context, row: derivedRow }, false)) return
    const editRow = (columnKey: string, cellValue: unknown) => {
      const next = rows.map((existing: Values, i: number) =>
        i === index ? { ...existing, [columnKey]: cellValue } : existing
      )
      void onChange?.(listName, next)
    }
    items.push({
      key: keys[index],
      content: renderChildren(node.children, {
        ...ctx,
        key: `${ctx.key}-${index}`,
        // The row's columns read by bare name, and the row itself as `row`, as
        // a per-row form names it.
        // `row` first, so a column called `row` keeps reading its own cell.
        context: { ...context, row: derivedRow, ...derivedRow, _index: index },
        rowScope: { row: row || {}, derivedRow, columns: columnsByKey, edit: editRow },
      }),
    })
  })
  return items
}

function computedDefinition(
  schemaDocument: SheetDocument | undefined,
  name: string
): ComputedDefinition | undefined {
  const definition = schemaDocument?.computed?.[name]
  if (definition === undefined) return undefined
  // A computed value may be written as its bare formula.
  return typeof definition === 'string' ? { formula: definition } : definition
}

// Whether `per` is a checkbox the rows of `field` carry: a column of a list, or
// a per-entry field of a content_list. A <g-check> over anything else draws
// nothing, as a <g-option> over a field that is not a multiselect does.
function checkboxProperty(field: FieldDefinition, per: string): boolean {
  if (field.type === 'list') {
    const columns = (Array.isArray(field.columns) ? field.columns : []) as FieldDefinition[]
    return columns.some((column) => column?.key === per && column.type === 'checkbox')
  }
  if (field.type === 'content_list') {
    const declared = (field.per_entry_fields || {}) as Record<string, FieldDefinition | undefined>
    return declared[per]?.type === 'checkbox'
  }
  return false
}

// The indexes of the rows a <g-check> speaks for. `where` is read once per row
// with `row` naming it - a list row as it is stored, a picked entry with the
// character's per-entry values on top - and no `where` means every row. A
// condition that does not parse matches nothing, so a typo leaves the box
// disabled rather than ticking rows nobody chose.
function matchingRows(
  field: FieldDefinition,
  rows: unknown[],
  where: string | undefined,
  context: Values,
  entries: Record<string, unknown>
): number[] {
  const table = (context?._entries || entries || {}) as Record<string, unknown>
  const matching: number[] = []
  rows.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
    const item = raw as Values
    let row: Values = item
    if (field.type === 'content_list') {
      const per = (item._per || {}) as Values
      const entry = item._inline ? item : table[String(item._ref)]
      row = { ...(entry && typeof entry === 'object' ? (entry as Values) : {}), ...per }
    }
    if (!where || evaluate(where, { ...context, row }, false)) matching.push(index)
  })
  return matching
}

function optionValues(field: FieldDefinition) {
  return (field.options || []).map((option) =>
    option && typeof option === 'object' ? option.value : option
  )
}

function formatValue(value: unknown) {
  if (value === null || value === undefined || value === '') return '—'
  if (value === true) return '✓'
  if (value === false) return '—'
  return String(value)
}
