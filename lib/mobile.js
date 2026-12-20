/**
 * Mobile / IM presentation of one HITL request.
 *
 * The host half hands a pending request to DSH's official `userQuestions`
 * service (`user-questions/request`), which every IM adapter — QQ, Lark and
 * others — already answers in the Session's bound chat. This module is the
 * pure half of that bridge: it turns the rich wire proposal into a compact
 * question and maps the answer vocabulary back to a HITL decision.
 *
 * `mobile.format` selects the wire text: `plain` flattens Markdown for
 * platforms that cannot render it, while `markdown` keeps a controlled
 * Markdown rendering (headings, emphasis, code blocks, links) for adapters
 * such as QQ that send the question as a Markdown message.
 */

import { LIMITS } from './protocol.js'

/** Copy and bounds of the mobile question, all overridable through `config.mobile`. */
export const DEFAULT_MOBILE = {
  enabled: true,
  format: 'plain',
  maxChars: 600,
  maxLines: 12,
  expandedMaxChars: 4000,
  expandedMaxLines: 200,
  labels: {
    approve: '同意',
    reject: '拒绝',
    full: '查看全文',
  },
}

/**
 * Validate and complete `config.mobile`.
 * @param raw - the row's raw mobile config.
 * @param report - diagnostics sink (the host half adds its plugin prefix).
 * @returns the normalized mobile options.
 */
export function normalizeMobile(raw, report = () => {}) {
  const options = { ...DEFAULT_MOBILE, labels: { ...DEFAULT_MOBILE.labels } }
  if (raw === undefined || raw === null) return options
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    report('mobile must be an object like { enabled, maxChars, maxLines }')
    return options
  }
  const known = new Set(['enabled', 'format', 'maxChars', 'maxLines', 'expandedMaxChars', 'expandedMaxLines', 'labels'])
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) report(`mobile.${key} is not recognized and was ignored`)
  }
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled === 'boolean') options.enabled = raw.enabled
    else report('mobile.enabled must be a boolean')
  }
  if (raw.format !== undefined) {
    if (raw.format === 'plain' || raw.format === 'markdown') options.format = raw.format
    else report('mobile.format must be "plain" or "markdown"')
  }
  for (const key of ['maxChars', 'maxLines', 'expandedMaxChars', 'expandedMaxLines']) {
    if (raw[key] === undefined) continue
    if (Number.isSafeInteger(raw[key]) && raw[key] > 0) options[key] = raw[key]
    else report(`mobile.${key} must be a positive integer`)
  }
  if (raw.labels !== undefined) {
    if (typeof raw.labels !== 'object' || raw.labels === null || Array.isArray(raw.labels)) {
      report('mobile.labels must be an object like { approve: "同意", reject: "拒绝", full: "查看全文" }')
    } else {
      for (const key of ['approve', 'reject', 'full']) {
        if (raw.labels[key] === undefined) continue
        if (typeof raw.labels[key] === 'string' && raw.labels[key] !== '') options.labels[key] = raw.labels[key]
        else report(`mobile.labels.${key} must be a non-empty string`)
      }
    }
  }
  return options
}

/**
 * Flatten the markdown subset the browser renderer knows into readable plain
 * text. Formatting goes away; the words stay.
 * @param text - markdown source.
 * @returns plain text without markdown syntax.
 */
export function plainText(text) {
  const lines = String(text ?? '').replaceAll('\r\n', '\n').split('\n')
  const out = []
  let fenced = false
  for (let line of lines) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) {
      out.push(line)
      continue
    }
    // Table delimiter rows carry no words.
    if (line.includes('|') && /^[\s|:-]+$/.test(line) && line.includes('-')) continue
    line = line.replace(/^\s{0,3}>\s?/, '')
    line = line.replace(/^\s{0,3}#{1,6}\s+/, '')
    if (/^\s*([-*_])\s*\1\s*\1[\s-*_]*$/.test(line)) {
      out.push('')
      continue
    }
    line = line.replace(/^\s*([-*+])\s+\[[ xX]\]\s+/, '$1 ')
    line = line.replace(/^\s*([-*+])\s+/, '- ')
    line = line.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    line = line.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    line = line.replace(/<((?:https?|mailto):[^>\s]+)>/gi, '$1')
    line = line.replace(/`+([^`]*)`+/g, '$1')
    line = line.replace(/\*\*(.*?)\*\*/g, '$1')
    line = line.replace(/__(.*?)__/g, '$1')
    line = line.replace(/~~(.*?)~~/g, '$1')
    line = line.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    line = line.replace(/(^|[^_])_([^_\n]+)_/g, '$1$2')
    if (line.includes('|')) {
      line = line.replace(/\s*\|\s*/g, ' | ').replace(/^\s*\|\s*/, '').replace(/\s*\|\s*$/, '')
    }
    out.push(line.replace(/\s+$/, ''))
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * Bound plain text by characters and lines, reporting what was omitted.
 * @param text - plain text to bound.
 * @param limits - `{ maxChars, maxLines }`.
 * @returns `{ text, truncated, omittedLines, totalLines }`.
 */
export function truncateText(text, { maxChars, maxLines }) {
  const lines = String(text ?? '').split('\n')
  const out = []
  let chars = 0
  let truncated = false
  for (const line of lines) {
    if (out.length >= maxLines) {
      truncated = true
      break
    }
    const remaining = maxChars - chars
    if (remaining <= 0) {
      truncated = true
      break
    }
    if (line.length > remaining) {
      out.push(line.slice(0, remaining))
      truncated = true
      break
    }
    out.push(line)
    chars += line.length + 1
  }
  const omittedLines = Math.max(0, lines.length - out.length)
  return { text: out.join('\n'), truncated: truncated || omittedLines > 0, omittedLines, totalLines: lines.length }
}

function splitLines(text) {
  const value = String(text ?? '').replaceAll('\r\n', '\n')
  return value === '' ? [] : value.split('\n')
}

/** Changed lines and counts from a line LCS, or undefined past the size cap. */
function diffChanged(oldText, newText) {
  const before = splitLines(oldText)
  const after = splitLines(newText)
  if (before.length > LIMITS.maxDiffLines || after.length > LIMITS.maxDiffLines) return undefined
  const rows = new Map()
  const columns = after.length + 1
  for (let i = 0; i <= before.length; i += 1) {
    for (let j = 0; j <= after.length; j += 1) {
      if (i === 0 || j === 0) rows.set(i * columns + j, 0)
      else if (before[i - 1] === after[j - 1]) rows.set(i * columns + j, (rows.get((i - 1) * columns + (j - 1)) ?? 0) + 1)
      else rows.set(i * columns + j, Math.max(rows.get((i - 1) * columns + j) ?? 0, rows.get(i * columns + (j - 1)) ?? 0))
    }
  }
  const changes = []
  let added = 0
  let removed = 0
  let i = before.length
  let j = after.length
  while (i > 0 && j > 0) {
    if (before[i - 1] === after[j - 1]) {
      i -= 1
      j -= 1
      continue
    }
    const up = rows.get((i - 1) * columns + j) ?? 0
    const left = rows.get(i * columns + (j - 1)) ?? 0
    if (left >= up) {
      changes.push({ type: 'added', text: after[j - 1] })
      added += 1
      j -= 1
    } else {
      changes.push({ type: 'removed', text: before[i - 1] })
      removed += 1
      i -= 1
    }
  }
  while (i > 0) {
    changes.push({ type: 'removed', text: before[i - 1] })
    removed += 1
    i -= 1
  }
  while (j > 0) {
    changes.push({ type: 'added', text: after[j - 1] })
    added += 1
    j -= 1
  }
  changes.reverse()
  return { added, removed, changes }
}

function diffSummary(diff) {
  const computed = diffChanged(diff?.oldText ?? '', diff?.newText ?? '')
  const path = typeof diff?.path === 'string' && diff.path !== '' ? diff.path : undefined
  const head = path === undefined ? 'change' : `change ${path}`
  if (computed === undefined) return `${head} (too large to summarize)`
  const lines = [`${head} (+${computed.added} -${computed.removed})`]
  for (const change of computed.changes) lines.push(`${change.type === 'added' ? '+' : '-'} ${change.text}`)
  return lines.join('\n')
}

/** Plain preview of one wire field, without its title. */
function fieldBody(field) {
  if (field === undefined || field === null || field.render === 'hidden') return undefined
  if (field.render === 'diff') return diffSummary(field.diff)
  const value = String(field.value ?? '')
  if (field.render === 'markdown') return plainText(value)
  return value.trim()
}

function escapeMarkdown(text) {
  return String(text ?? '').replace(/([\\`*_[\]<>])/g, '\\$1')
}

function codeBlock(text, language = '') {
  const value = String(text ?? '').replace(/\n+$/, '')
  let longest = 0
  for (const match of value.matchAll(/`+/g)) longest = Math.max(longest, match[0].length)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${language}\n${value}\n${fence}`
}

function closeMarkdownFences(text) {
  let open
  for (const line of String(text).split('\n')) {
    const match = /^\s*(`{3,}|~{3,})/.exec(line)
    if (match === null) continue
    if (open === undefined) open = match[1][0].repeat(match[1].length)
    else if (match[1][0] === open[0] && match[1].length >= open.length) open = undefined
  }
  return open === undefined ? text : `${text}\n${open}`
}

/** Keep the controlled Markdown subset safe: no HTML tags, no unsafe link targets. */
function sanitizeMarkdown(text) {
  let source = String(text ?? '').replaceAll('\r\n', '\n')
  source = source.replace(/<((?:https?|mailto):[^\s<>]+)>/gi, '[$1]($1)')
  source = source.replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?>/g, '')
  source = source.replace(/!\[([^\]]*)\]\([^)\s]+(?:\s+"[^"]*")?\)/g, '$1')
  source = source.replace(/\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (match, label, target) => {
    return /^(https?:|mailto:|#|\/|\.\/|\.\.\/)/i.test(target) ? `[${label}](${target})` : label
  })
  return source.trim()
}

function diffSummaryMarkdown(diff) {
  const computed = diffChanged(diff?.oldText ?? '', diff?.newText ?? '')
  const path = typeof diff?.path === 'string' && diff.path !== '' ? diff.path : undefined
  const head = path === undefined ? 'change' : `change \`${escapeMarkdown(path)}\``
  if (computed === undefined) return `${head} (too large to summarize)`
  const summary = `${head} (+${computed.added} -${computed.removed})`
  if (computed.changes.length === 0) return summary
  const lines = computed.changes.map(change => `${change.type === 'added' ? '+' : '-'} ${change.text}`)
  return `${summary}\n\n${codeBlock(lines.join('\n'), 'diff')}`
}

function markdownFieldBody(field) {
  if (field === undefined || field === null || field.render === 'hidden') return undefined
  if (field.render === 'diff') return diffSummaryMarkdown(field.diff)
  const value = String(field.value ?? '')
  if (field.render === 'markdown') return sanitizeMarkdown(value) || '(empty)'
  const trimmed = value.trim()
  if (trimmed === '') return '(empty)'
  return codeBlock(trimmed, field.render === 'json' ? 'json' : 'text')
}

/**
 * Build the official user-question one pending HITL request becomes.
 * @param request - the wire request (with its live countdown remainder).
 * @param mobile - normalized mobile options.
 * @param expanded - whether the user already asked to see the full text.
 * @returns `{ header, question, options, labels, allowsFull, truncated }`.
 */
export function buildMobileQuestion(request, mobile, expanded = false) {
  const labels = {
    approve: request.buttons?.approve ?? mobile.labels.approve,
    reject: request.buttons?.reject ?? mobile.labels.reject,
    full: mobile.labels.full,
  }
  const title = typeof request.title === 'string' && request.title.trim() !== '' ? request.title.trim() : undefined
  const header = title ?? request.toolName
  const markdown = mobile.format === 'markdown'
  const sections = []
  if (title !== undefined) sections.push(markdown ? `tool: \`${escapeMarkdown(request.toolName)}\`` : `tool: ${request.toolName}`)
  const countdown = request.countdown
  if (countdown !== null && countdown !== undefined && typeof countdown.remainingMs === 'number') {
    const seconds = Math.max(0, Math.ceil(countdown.remainingMs / 1000))
    sections.push(markdown ? `time: \`${seconds}s\`` : `time: ${seconds}s`)
  }
  for (const field of request.fields ?? []) {
    const body = markdown ? markdownFieldBody(field) : fieldBody(field)
    if (body === undefined) continue
    const heading = String(field.title ?? field.param ?? '').trim()
    sections.push(heading === ''
      ? body
      : (markdown ? `**${escapeMarkdown(heading)}**\n${body}` : `[${heading}]\n${body}`))
  }
  const limits = expanded
    ? { maxChars: mobile.expandedMaxChars, maxLines: mobile.expandedMaxLines }
    : { maxChars: mobile.maxChars, maxLines: mobile.maxLines }
  const bounded = truncateText(sections.join('\n\n'), limits)
  const question = markdown
    ? `${closeMarkdownFences(bounded.text)}${bounded.truncated ? '\n…' : ''}`
    : (bounded.truncated ? `${bounded.text}\n…` : bounded.text)
  const allowsFull = bounded.truncated && !expanded
  const options = [{ label: labels.approve }, { label: labels.reject }]
  if (allowsFull) options.push({ label: labels.full })
  return { header, question, options, labels, allowsFull, truncated: bounded.truncated }
}

/**
 * Map one official user-question answer back to a HITL decision.
 *
 * Buttons carry the decision; free text is the user's rejection reason (or a
 * revision instruction the model can act on in its next turn). Anything
 * unrecognized fails closed as a rejection rather than approving by accident.
 * @param answer - `AskUserQuestionAnswer` returned by `userQuestions.ask`.
 * @param view - the view produced by {@link buildMobileQuestion}.
 * @returns `{ kind: 'decision', decision }`, `{ kind: 'expand' }`, or undefined.
 */
export function decisionFromAnswer(answer, view) {
  const item = Array.isArray(answer?.answers) ? answer.answers[0] : undefined
  if (item === undefined) return undefined
  const selected = Array.isArray(item.selected) ? item.selected.map(value => String(value)) : []
  const custom = typeof item.custom === 'string' ? item.custom.trim() : ''
  const labels = view.labels
  if (view.allowsFull && selected.includes(labels.full)) return { kind: 'expand' }
  if (selected.includes(labels.approve)) return { kind: 'decision', decision: { kind: 'approve' } }
  if (selected.includes(labels.reject)) return { kind: 'decision', decision: { kind: 'reject' } }
  if (custom !== '') {
    if (view.allowsFull && custom === labels.full) return { kind: 'expand' }
    if (custom.toLowerCase() === labels.approve.toLowerCase()) return { kind: 'decision', decision: { kind: 'approve' } }
    if (custom.toLowerCase() === labels.reject.toLowerCase()) return { kind: 'decision', decision: { kind: 'reject' } }
    let feedback = custom
    if (feedback.toLowerCase().startsWith(labels.reject.toLowerCase())) {
      const rest = feedback.slice(labels.reject.length).replace(/^[\s:：,，-]+/, '').trim()
      if (rest !== '') feedback = rest
    }
    return { kind: 'decision', decision: { kind: 'reject', feedback } }
  }
  return { kind: 'decision', decision: { kind: 'reject' } }
}
