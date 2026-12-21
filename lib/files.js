/**
 * File-protection policy: normalizing protected path entries, extracting the
 * paths a tool call can mutate, and matching those paths against protected
 * patterns.
 *
 * This module is the pure half of the path guard. It knows nothing about HITL
 * cards or transports: the host half calls `extractMutationPaths` before a tool
 * runs, matches the result with `matchFileProtect`, and reuses its normal
 * approve / modify / reject pipeline when a protected path is involved.
 *
 * A protected path entry matches the path itself and, when it names a
 * directory (or a non-glob path), everything under it. Globs follow the usual
 * `*`, `**`, `?`, and character-class vocabulary of `path.posix.matchesGlob`.
 * `~` and `~/...` expand to the current home directory; relative entries
 * resolve against the session working directory at call time.
 */

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, posix, resolve as resolvePath } from 'node:path'

import { defaultFieldSpecs } from './fields.js'
import { normalizeMount } from './resolve.js'

/** Defaults a missing `config.fileProtect` starts from. */
export const DEFAULT_FILE_PROTECT = { enabled: false, bash: true }

/** Mount options a protected path entry may carry alongside its own `path`. */
const MOUNT_OPTION_KEYS = [
  'title', 'layout', 'labels', 'buttons', 'fields', 'diff', 'countdown', 'reject', 'modify',
  'whenUnavailable', 'enabled', 'maxFieldChars', 'resolveTimeoutMs',
]

/** Argument keys that almost always carry a file or directory path. */
const PATH_KEYS = new Set([
  'path', 'paths', 'file', 'files', 'file_path', 'filePath', 'filepath', 'file_name', 'fileName',
  'filename', 'file_names', 'fileNames', 'target', 'targets', 'target_path', 'targetPath',
  'destination', 'destination_path', 'destinationPath', 'dest', 'dest_path', 'destPath',
  'source', 'source_path', 'sourcePath', 'src', 'src_path', 'srcPath', 'output', 'output_path',
  'outputPath', 'new_path', 'newPath', 'old_path', 'oldPath', 'from_path', 'fromPath',
  'to_path', 'toPath', 'dir', 'dirs', 'directory', 'directories', 'folder', 'workdir',
  'working_dir', 'workingDirectory', 'cwd',
])

/** Tool-name fragments that imply a mutation rather than a read. */
const MUTATION_NAME = /(?:^|[^a-z])(?:write|edit|create|delete|remove|destroy|move|rename|copy|patch|replace|save|append|update|truncate|chmod|chown|mkdir|rmdir|insert|upload|extract|unzip|archive|put)(?:$|[^a-z])/i

/** Tool names that run a shell command (or a close relative). */
const SHELL_NAME = /(?:^|[^a-z])(?:bash|sh|zsh|shell|pwsh|powershell|cmd|terminal|exec)(?:$|[^a-z])/i

/** Path-like substring inside a larger shell word, such as `open('~/notes/x')`. */
const PATHISH_SUBSTRING = /(?:~|\.{1,2})?\/?[A-Za-z0-9_.@%+-]+(?:\/[A-Za-z0-9_.@%*+-]+)+/g

const READ_ONLY_KINDS = new Set(['read', 'search'])
const MUTATION_KINDS = new Set(['edit', 'delete', 'move'])

/** Argument names that carry the old and new sides of a literal text edit. */
const EDIT_OLD_KEYS = ['old_string', 'old_str', 'oldText', 'old_text']
const EDIT_NEW_KEYS = ['new_string', 'new_str', 'newText', 'new_text']
const FILE_PATH_KEYS = ['file_path', 'filePath', 'filepath', 'path']

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Forward-slash form used for glob matching and cross-platform display. */
function toPosixPath(value) {
  return String(value).replaceAll('\\', '/')
}

/** Expand the leading `~` / `~/` form; other `~user` forms stay literal. */
export function expandHomePath(value, home = homedir()) {
  if (value === '~') return home
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(home, value.slice(2))
  return value
}

/** Whether one path expression contains glob syntax. */
export function isGlobPath(value) {
  return /[*?\[]/.test(value)
}

/** Normalize one absolute path without touching the filesystem. */
function normalizeAbsolutePath(value) {
  return resolvePath(value)
}

/**
 * Resolve symlinks in the existing part of a path and keep the missing tail
 * lexical, so a file created through a symlinked directory still lands in the
 * protected tree. Never throws: an unreadable path keeps its absolute form.
 * @param value - absolute path to canonicalize.
 * @returns the canonical absolute path.
 */
export function canonicalPath(value) {
  const absolute = normalizeAbsolutePath(value)
  try {
    return normalizeAbsolutePath(realpathSync.native(absolute))
  } catch {
    // Walk up to the nearest existing ancestor. The remaining segments are
    // lexical; a create through a symlinked parent canonicalizes the parent.
  }
  const missing = []
  let current = absolute
  for (;;) {
    const parent = dirname(current)
    if (parent === current) return absolute
    missing.unshift(basename(current))
    current = parent
    try {
      const real = realpathSync.native(current)
      return normalizeAbsolutePath(join(real, ...missing))
    } catch {
      // Continue upward.
    }
  }
}

/** Resolve one candidate path against a target directory. */
function resolveCandidate(raw, baseCwd, home = homedir()) {
  const expanded = expandHomePath(String(raw).trim(), home)
  return normalizeAbsolutePath(isAbsolute(expanded) ? expanded : resolvePath(baseCwd, expanded))
}

/**
 * Normalize one protected path entry.
 * @param input - a path string or `{ path, label, ...mountOptions }`.
 * @param source - stable label for diagnostics.
 * @returns `{ ok, rule?, warnings }`.
 */
export function normalizePathRule(input, source = 'fileProtect.paths') {
  const warnings = []
  const report = message => { warnings.push(`${source}: ${message}`) }
  const entry = typeof input === 'string' ? { path: input } : input
  if (!isRecord(entry)) {
    report('a protected path entry must be a string or an object like { path, label }')
    return { ok: false, warnings }
  }
  const rawPath = typeof entry.path === 'string' ? entry.path.trim() : ''
  if (rawPath === '') {
    report('path must be a non-empty string')
    return { ok: false, warnings }
  }
  if (rawPath.startsWith('~') && rawPath !== '~' && !rawPath.startsWith('~/') && !rawPath.startsWith('~\\')) {
    report('only the current user\'s ~ and ~/ are expanded; use an absolute path for another user\'s home')
  }
  for (const key of Object.keys(entry)) {
    if (key === 'path' || key === 'label') continue
    if (!MOUNT_OPTION_KEYS.includes(key)) report(`${key} is not recognized and was ignored`)
  }
  let label
  if (entry.label !== undefined) {
    if (typeof entry.label === 'string' && entry.label.trim() !== '') label = entry.label.trim()
    else report('label must be a non-empty string')
  }
  const mountInput = { matcher: '*' }
  for (const key of MOUNT_OPTION_KEYS) {
    if (entry[key] !== undefined) mountInput[key] = entry[key]
  }
  const normalized = normalizeMount(mountInput, source)
  warnings.push(...normalized.warnings)
  if (!normalized.ok) return { ok: false, warnings }
  return {
    ok: true,
    rule: {
      path: rawPath,
      ...(label === undefined ? {} : { label }),
      describe: rawPath,
      options: normalized.mount.options,
    },
    warnings,
  }
}

/**
 * Validate and complete `config.fileProtect`.
 * @param raw - the row's raw fileProtect value.
 * @param report - diagnostics sink (the host half prefixes it).
 * @returns `{ enabled, bash, rules }`.
 */
export function normalizeFileProtect(raw, report = () => {}) {
  const result = { ...DEFAULT_FILE_PROTECT, rules: [] }
  if (raw === undefined || raw === null) return result
  if (!isRecord(raw)) {
    report('fileProtect must be an object like { enabled: true, paths: [...] }')
    return result
  }
  for (const key of Object.keys(raw)) {
    if (!['enabled', 'bash', 'paths'].includes(key)) {
      report(`fileProtect.${key} is not recognized and was ignored`)
    }
  }
  if (raw.enabled === undefined) result.enabled = true
  else if (typeof raw.enabled === 'boolean') result.enabled = raw.enabled
  else report('fileProtect.enabled must be a boolean')
  if (raw.bash === undefined) result.bash = true
  else if (typeof raw.bash === 'boolean') result.bash = raw.bash
  else report('fileProtect.bash must be a boolean')
  if (raw.paths === undefined) return result
  if (!Array.isArray(raw.paths)) {
    report('fileProtect.paths must be an array of paths or { path, ... } entries')
    return result
  }
  for (const [index, entry] of raw.paths.entries()) {
    const normalized = normalizePathRule(entry, `fileProtect.paths[${index}]`)
    for (const warning of normalized.warnings) report(warning)
    if (normalized.ok) result.rules.push({ ...normalized.rule, source: 'config' })
  }
  return result
}

// ── path matching ────────────────────────────────────────────────────────────

/** Canonicalize the static prefix of a glob pattern, keeping its glob tail. */
function canonicalPattern(absolutePattern) {
  const posixPattern = toPosixPath(absolutePattern)
  const segments = posixPattern.split('/')
  let index = 0
  while (index < segments.length && !isGlobPath(segments[index])) index += 1
  if (index === segments.length) return toPosixPath(canonicalPath(absolutePattern))
  const staticPart = segments.slice(0, index).join('/')
  const rest = segments.slice(index).join('/')
  const prefix = staticPart === '' ? (posixPattern.startsWith('/') ? '/' : '.') : staticPart
  const canonicalPrefix = toPosixPath(canonicalPath(prefix))
  if (rest === '') return canonicalPrefix
  return canonicalPrefix === '/' ? `/${rest}` : `${canonicalPrefix.replace(/\/+$/, '')}/${rest}`
}

/** Whether one canonical candidate is a protected non-glob path or below it. */
function withinPath(candidate, base) {
  const child = toPosixPath(canonicalPath(candidate))
  const parent = toPosixPath(base)
  if (parent === '/') return child.startsWith('/')
  return child === parent || child.startsWith(`${parent}/`)
}

/** Compile one rule's pattern for a session directory and home. */
function compileRule(rule, context) {
  const expanded = expandHomePath(rule.path, context.home)
  const absolute = normalizeAbsolutePath(
    isAbsolute(expanded) ? expanded : resolvePath(context.cwd, expanded),
  )
  if (!isGlobPath(absolute)) {
    const base = canonicalPath(absolute)
    return { absolute: base, test: candidate => withinPath(candidate, base) }
  }
  const pattern = canonicalPattern(absolute)
  const patterns = pattern.endsWith('/**') ? [pattern, pattern.slice(0, -3)] : [pattern]
  return {
    absolute: pattern,
    test: candidate => patterns.some(item => posix.matchesGlob(toPosixPath(canonicalPath(candidate)), item)),
  }
}

/** The literal absolute part a glob rule starts with, for command-string scans. */
function literalPrefix(rule, context) {
  const expanded = expandHomePath(rule.path, context.home)
  const absolute = normalizeAbsolutePath(
    isAbsolute(expanded) ? expanded : resolvePath(context.cwd, expanded),
  )
  if (!isGlobPath(absolute)) return canonicalPath(absolute)
  const pattern = canonicalPattern(absolute)
  const segments = pattern.split('/')
  const staticSegments = []
  for (const segment of segments) {
    if (isGlobPath(segment)) break
    staticSegments.push(segment)
  }
  const prefix = staticSegments.join('/')
  return prefix === '' && pattern.startsWith('/') ? '/' : prefix
}

/**
 * Match extracted candidates against the active protected path rules.
 *
 * Every match is collected, so one card can name every protected target a call
 * touches. The newest rule that matched any candidate wins the card's options;
 * the others still contribute their matched paths to the notice.
 *
 * @param rules - active protected path rules.
 * @param candidates - `{ raw, absolute }` paths extracted from the call.
 * @param options - `{ cwd, home, command }`; `command` enables the conservative shell literal scan.
 * @returns `{ rule, matches }` or undefined.
 */
export function matchFileProtect(rules, candidates, options = {}) {
  if (!Array.isArray(rules) || rules.length === 0) return undefined
  const context = {
    cwd: options.cwd ?? process.cwd(),
    home: options.home ?? homedir(),
  }
  const command = typeof options.command === 'string' ? options.command : undefined
  const matches = []
  const seen = new Map()
  const record = (rule, raw, absolute, literal = false) => {
    const index = seen.get(absolute)
    if (index !== undefined) {
      // The same target matched by several rules appears once, carrying the
      // newest matching rule's label.
      matches[index].rule = rule
      if (literal) matches[index].literal = true
      return
    }
    seen.set(absolute, matches.length)
    matches.push({ rule, raw, absolute, ...(literal ? { literal: true } : {}) })
  }
  let winner
  for (const rule of rules) {
    const compiled = compileRule(rule, context)
    let matched = false
    for (const candidate of candidates) {
      const absolute = candidate.absolute ?? resolveCandidate(candidate.raw, context.cwd, context.home)
      if (!compiled.test(absolute)) continue
      record(rule, candidate.raw ?? absolute, absolute)
      matched = true
    }
    if (command !== undefined) {
      const prefix = literalPrefix(rule, context)
      if (prefix.length > 1 && command.includes(prefix)) {
        record(rule, prefix, prefix, true)
        matched = true
      }
    }
    if (matched) winner = rule
  }
  return winner === undefined ? undefined : { rule: winner, matches }
}

// ── mutation extraction ─────────────────────────────────────────────────────

function argsOf(execution) {
  const args = execution?.arguments
  return isRecord(args) ? args : undefined
}

/** Call a tool's pure presenter without letting a broken presenter break the gate. */
function presentCall(execution) {
  const definition = execution?.definition
  if (definition === undefined || definition === null || typeof definition.presentCall !== 'function') {
    return undefined
  }
  try {
    const view = definition.presentCall(execution.arguments)
    return isRecord(view) ? view : undefined
  } catch {
    return undefined
  }
}

function pathsFromView(view) {
  const paths = []
  if (!isRecord(view)) return paths
  if (Array.isArray(view.diffs)) {
    for (const diff of view.diffs) {
      if (isRecord(diff) && typeof diff.path === 'string' && diff.path !== '') paths.push(diff.path)
    }
  }
  if (Array.isArray(view.locations)) {
    for (const location of view.locations) {
      if (isRecord(location) && typeof location.path === 'string' && location.path !== '') paths.push(location.path)
    }
  }
  return paths
}

function looksLikeUrl(value) {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)
}

function collectPathStrings(value, out) {
  if (typeof value === 'string') {
    const text = value.trim()
    if (text !== '' && !looksLikeUrl(text)) out.push(text)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectPathStrings(item, out)
    return
  }
  if (isRecord(value)) {
    for (const item of Object.values(value)) collectPathStrings(item, out)
  }
}

/** Walk an argument tree for values under path-like keys. */
function pathsFromArgs(args) {
  const paths = []
  const visit = (value, depth) => {
    if (depth > 8) return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    if (!isRecord(value)) return
    for (const [key, item] of Object.entries(value)) {
      if (PATH_KEYS.has(key)) collectPathStrings(item, paths)
      else if (Array.isArray(item) || isRecord(item)) visit(item, depth + 1)
    }
  }
  if (args !== undefined) visit(args, 0)
  return paths
}

/** Split a shell command into segments of words, respecting quotes and escapes. */
function shellSegments(command) {
  const segments = []
  let words = []
  let word = ''
  let quote
  let escaped = false
  const pushWord = () => {
    if (word !== '') {
      words.push(word)
      word = ''
    }
  }
  const pushSegment = () => {
    pushWord()
    if (words.length > 0) segments.push(words)
    words = []
  }
  for (const character of command) {
    if (escaped) {
      word += character
      escaped = false
      continue
    }
    if (quote === "'") {
      if (character === "'") quote = undefined
      else word += character
      continue
    }
    if (quote === '"') {
      if (character === '"') quote = undefined
      else if (character === '\\') escaped = true
      else word += character
      continue
    }
    if (character === '\\') {
      escaped = true
      continue
    }
    if (character === "'" || character === '"') {
      quote = character
      continue
    }
    if (/\s/.test(character)) {
      pushWord()
      continue
    }
    if (';|&<>()\n'.includes(character)) {
      pushWord()
      pushSegment()
      continue
    }
    word += character
  }
  pushWord()
  if (words.length > 0) segments.push(words)
  return segments
}

/** Expand the two shell variables that identify home and the current directory. */
function expandShellVars(value, cwd, home) {
  return value
    .replace(/\$\{(HOME|PWD)\}/g, (_match, name) => (name === 'HOME' ? home : cwd))
    .replace(/\$(HOME|PWD)(?![A-Za-z0-9_])/g, (_match, name) => (name === 'HOME' ? home : cwd))
}

function isPathLikeToken(token) {
  return token.startsWith('~') || token.startsWith('.') || token.startsWith('/') || token.includes('/')
}

function shellPathCandidates(command, baseCwd, home) {
  const candidates = []
  const stack = []
  let current = baseCwd
  const add = (raw, base) => {
    if (raw === '' || raw.includes('://') || raw.includes('$')) return
    candidates.push({ raw, absolute: resolveCandidate(raw, base, home) })
  }
  for (const words of shellSegments(command)) {
    if (words.length === 0) continue
    const first = expandShellVars(words[0], current, home)
    if (first === 'cd' || first === 'pushd') {
      const target = words[1] === undefined ? '' : expandShellVars(words[1], current, home)
      if (target !== '' && target !== '-' && !target.startsWith('$')) {
        if (first === 'pushd') stack.push(current)
        current = resolveCandidate(target, current, home)
      }
      continue
    }
    if (first === 'popd') {
      current = stack.pop() ?? current
      continue
    }
    // A command run inside a protected directory can mutate relative paths the
    // shell command itself never spells out. Treat the directory as a candidate.
    add('.', current)
    for (const word of words) {
      let token = expandShellVars(word, current, home)
      if (token.startsWith('-')) {
        const equals = token.indexOf('=')
        if (equals === -1) continue
        token = token.slice(equals + 1)
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
        token = token.slice(token.indexOf('=') + 1)
      }
      if (token === '' || token.includes('://') || token.includes('$')) continue
      if (isPathLikeToken(token) && !/[\s()'",;|&<>]/.test(token)) {
        add(token, current)
        continue
      }
      for (const match of token.matchAll(PATHISH_SUBSTRING)) {
        add(match[0], current)
      }
    }
  }
  return candidates
}

function isShellCall(name, view, args) {
  if (view?.card === 'terminal') return true
  return typeof args?.command === 'string' && SHELL_NAME.test(String(name))
}

/** Payload arguments that stay editable on a protected-path card. */
function payloadKeysFor(name, args) {
  const lower = String(name).toLowerCase()
  if (lower === 'str_replace_editor') {
    if (args?.command === 'create') return new Set(['file_text'])
    if (args?.command === 'str_replace' || args?.command === 'insert') return new Set(['new_str'])
    return new Set()
  }
  if (lower === 'write' || lower === 'write_file') return new Set(['content'])
  if (lower === 'create_file') return new Set(['content', 'file_text'])
  if (lower === 'edit' || lower === 'edit_file' || lower === 'multiedit' || lower === 'multi_edit') {
    return new Set(['new_string', 'newText', 'new_text'])
  }
  if (lower === 'apply_patch') return new Set(['input', 'patch'])
  return new Set()
}

function matchesNotice(value, matches) {
  return Array.isArray(matches) && matches.some(match => match.raw === value || match.absolute === value)
}

function editDiffSpec(args) {
  const oldKey = EDIT_OLD_KEYS.find(key => typeof args?.[key] === 'string')
  const newKey = EDIT_NEW_KEYS.find(key => typeof args?.[key] === 'string')
  const pathKey = FILE_PATH_KEYS.find(key => typeof args?.[key] === 'string')
  if (oldKey === undefined || newKey === undefined || pathKey === undefined) return undefined
  return {
    param: 'diff',
    title: '变更预览',
    render: 'diff',
    editable: false,
    diff: { before: oldKey, after: newKey, path: pathKey },
  }
}

/**
 * Default field specs of a protected-path card when the rule supplies no
 * explicit `fields`.
 *
 * A protected card is not a general proposal editor: only the argument that
 * actually carries the payload stays editable. `description`, paths and
 * metadata are read-only or hidden; a literal edit gets a read-only old→new
 * diff, and an unknown tool keeps every argument read-only until the path rule
 * opts into specific fields itself.
 *
 * @param execution - the pending call.
 * @param matches - matched paths from `matchFileProtect`, used to hide path
 *   fields already named in the protected-paths notice.
 * @param options - `{ autoDiff: false }` when the rule supplies its own `diff`.
 * @returns field specs for `protectedMount`.
 */
export function protectedFieldSpecs(execution, matches, options = {}) {
  const args = argsOf(execution)
  const name = typeof execution?.name === 'string' ? execution.name : ''
  const view = presentCall(execution)
  const shell = isShellCall(name, view, args)
  const payloadKeys = shell ? new Set(['command']) : payloadKeysFor(name, args)
  const hiddenKeys = shell ? new Set(['description']) : new Set()
  const diff = options.autoDiff !== false && args !== undefined ? editDiffSpec(args) : undefined
  const specs = []
  if (diff !== undefined) specs.push(diff)
  for (const spec of defaultFieldSpecs(execution)) {
    if (hiddenKeys.has(spec.param)) continue
    if (diff !== undefined && spec.param === diff.diff.before) continue
    if (args !== undefined && PATH_KEYS.has(spec.param) && matchesNotice(args[spec.param], matches)) continue
    specs.push({ ...spec, editable: payloadKeys.has(spec.param) })
  }
  return specs
}

/**
 * Extract the paths one pending tool call can mutate.
 *
 * Presentation metadata is authoritative when a tool provides it: a diff card
 * or an `edit` / `delete` / `move` generic card is a mutation, while a `read`
 * or `search` card is a read and is never path-guarded. For tools without a
 * usable presenter, the tool name and path-like arguments are the fallback.
 * Shell calls additionally scan their command string conservatively.
 *
 * @param execution - the pending tool execution.
 * @param options - `{ cwd, home, bash }`.
 * @returns `{ kind, remote, candidates, command? }`.
 */
export function extractMutationPaths(execution, options = {}) {
  const cwd = options.cwd ?? process.cwd()
  const home = options.home ?? homedir()
  const bash = options.bash !== false
  if (execution?.host !== undefined) {
    return { kind: 'remote', remote: true, candidates: [] }
  }
  const name = typeof execution?.name === 'string' ? execution.name : ''
  const args = argsOf(execution)
  const view = presentCall(execution)
  const add = (out, raw, base = cwd) => {
    if (typeof raw !== 'string') return
    const text = raw.trim()
    if (text === '' || looksLikeUrl(text)) return
    out.push({ raw: text, absolute: resolveCandidate(text, base, home) })
  }
  const finish = (kind, rawCandidates, command) => {
    const seen = new Set()
    const candidates = []
    for (const candidate of rawCandidates) {
      const key = `${candidate.raw}\0${candidate.absolute}`
      if (seen.has(key)) continue
      seen.add(key)
      candidates.push(candidate)
    }
    return {
      kind,
      remote: false,
      candidates,
      ...(command === undefined ? {} : { command }),
    }
  }

  if (isShellCall(name, view, args)) {
    const command = typeof args?.command === 'string' ? args.command : view?.title
    if (typeof command !== 'string' || command === '') return finish('terminal', [])
    if (!bash) return finish('terminal', [])
    const workdir = typeof args?.workdir === 'string' ? args.workdir : undefined
    const baseCwd = workdir === undefined ? cwd : resolveCandidate(workdir, cwd, home)
    return finish('terminal', shellPathCandidates(command, baseCwd, home), command)
  }

  const raw = []
  const viewKind = view?.card === 'generic' && typeof view.kind === 'string' ? view.kind : undefined
  if (view?.card === 'diff') {
    for (const path of pathsFromView(view)) add(raw, path)
    if (args !== undefined) for (const path of pathsFromArgs(args)) add(raw, path)
    return finish('diff', raw)
  }
  if (viewKind !== undefined && READ_ONLY_KINDS.has(viewKind)) return finish('read', [])
  if (MUTATION_KINDS.has(viewKind)) {
    for (const path of pathsFromView(view)) add(raw, path)
    if (args !== undefined) for (const path of pathsFromArgs(args)) add(raw, path)
    return finish(viewKind, raw)
  }
  if (!MUTATION_NAME.test(name)) return finish('none', [])
  for (const path of pathsFromView(view)) add(raw, path)
  if (args !== undefined) for (const path of pathsFromArgs(args)) add(raw, path)
  return finish('args', raw)
}
