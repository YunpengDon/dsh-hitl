import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { apply } from '../index.js'
import {
  canonicalPath, expandHomePath, extractMutationPaths, isGlobPath, matchFileProtect,
  normalizeFileProtect, normalizePathRule, protectedFieldSpecs,
} from '../lib/files.js'

/** A throwaway directory tree used by path matching tests. */
function tempTree(t) {
  const root = mkdtempSync(join(tmpdir(), 'dsh-hitl-files-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const notes = join(root, 'notes')
  mkdirSync(notes)
  writeFileSync(join(notes, 'a.md'), '# a\n')
  writeFileSync(join(notes, 'b.md'), '# b\n')
  return { root, notes }
}

const notesRule = (root, notes) => normalizeFileProtect({ paths: [{ path: notes, label: '我的笔记' }] }, () => {})

function diffCall(filePath, content = 'new') {
  return {
    name: 'write',
    callId: 'c1',
    arguments: { file_path: filePath, content },
    definition: {
      presentCall: args => ({
        card: 'diff',
        title: `Write ${args.file_path}`,
        diffs: [{ path: args.file_path, oldText: null, newText: args.content }],
        locations: [{ path: args.file_path }],
      }),
    },
  }
}

function readCall(filePath) {
  return {
    name: 'read',
    callId: 'c2',
    arguments: { file_path: filePath },
    definition: {
      presentCall: args => ({
        card: 'generic',
        title: `Read ${args.file_path}`,
        kind: 'read',
        locations: [{ path: args.file_path }],
      }),
    },
  }
}

describe('files: configuration', () => {
  it('fills defaults for an absent or non-object value', () => {
    assert.deepEqual(normalizeFileProtect(undefined), { enabled: false, bash: true, rules: [] })
    const warnings = []
    const bad = normalizeFileProtect('notes', message => warnings.push(message))
    assert.equal(bad.enabled, false)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /fileProtect must be an object/)
  })

  it('enables when paths are present and keeps the mount options', () => {
    const warnings = []
    const config = normalizeFileProtect({
      paths: [
        '~/notes/**',
        {
          path: '/tmp/secret.md',
          label: '秘密',
          title: '确认修改秘密',
          countdown: { seconds: 30 },
          reject: { feedback: true },
        },
      ],
    }, message => warnings.push(message))
    assert.equal(config.enabled, true)
    assert.equal(config.bash, true)
    assert.equal(config.rules.length, 2)
    assert.equal(config.rules[0].path, '~/notes/**')
    assert.equal(config.rules[1].label, '秘密')
    assert.equal(config.rules[1].options.title, '确认修改秘密')
    assert.deepEqual(config.rules[1].options.countdown, { seconds: 30, action: 'reject', freezeOnInteract: true })
    assert.equal(config.rules[1].options.reject.feedback, true)
    assert.equal(warnings.length, 0)
  })

  it('honours explicit switches and reports unknown keys', () => {
    const warnings = []
    const config = normalizeFileProtect({
      enabled: false,
      bash: false,
      paths: ['/tmp/a'],
      typo: true,
    }, message => warnings.push(message))
    assert.equal(config.enabled, false)
    assert.equal(config.bash, false)
    assert.equal(config.rules.length, 1)
    assert.equal(warnings.some(message => message.includes('fileProtect.typo')), true)
  })

  it('drops malformed path entries but keeps the valid ones', () => {
    const warnings = []
    const config = normalizeFileProtect({
      paths: [
        { path: '', label: '坏路径' },
        { path: '/tmp/good' },
        { path: '/tmp/bad', layout: 'sideways' },
        'relative/note.md',
      ],
    }, message => warnings.push(message))
    assert.deepEqual(config.rules.map(rule => rule.path), ['/tmp/good', '/tmp/bad', 'relative/note.md'])
    assert.equal(warnings.some(message => message.includes('fileProtect.paths[0]') && message.includes('path must be')), true)
    assert.equal(warnings.some(message => message.includes('layout must be one of')), true)
  })

  it('rejects a path entry with no usable path outside config normalization', () => {
    const invalid = normalizePathRule({ path: [] }, 'src')
    assert.equal(invalid.ok, false)
    assert.match(invalid.warnings[0], /path must be a non-empty string/)
    const normalized = normalizePathRule('/tmp/a', 'src')
    assert.equal(normalized.ok, true)
    assert.equal(normalized.rule.options.whenUnavailable, 'reject')
  })

  it('warns about another user\'s ~ form instead of silently resolving it', () => {
    const normalized = normalizePathRule('~other/notes', 'src')
    assert.equal(normalized.ok, true)
    assert.equal(normalized.warnings.some(message => message.includes('current user')), true)
  })
})

describe('files: path matching', () => {
  it('matches a protected file exactly and its directory subtree', t => {
    const { root, notes } = tempTree(t)
    const config = notesRule(root, notes)
    const inside = join(notes, 'a.md')
    const nested = join(notes, 'sub', 'c.md')
    const outside = join(root, 'other.md')

    const hit = matchFileProtect(config.rules, [{ raw: inside, absolute: inside }], { cwd: root })
    assert.equal(hit.rule.path, notes)
    assert.deepEqual(hit.matches.map(match => match.absolute), [inside])

    const nestedHit = matchFileProtect(config.rules, [{ raw: nested, absolute: nested }], { cwd: root })
    assert.equal(nestedHit.matches.length, 1)

    assert.equal(matchFileProtect(config.rules, [{ raw: outside, absolute: outside }], { cwd: root }), undefined)
  })

  it('supports *, **, ? and character-class globs', t => {
    const { root, notes } = tempTree(t)
    const rules = normalizeFileProtect({
      paths: [`${notes}/*.md`, `${notes}/**/deep?.txt`, `${notes}/[ab].md`],
    }).rules
    assert.equal(isGlobPath('*.md'), true)
    assert.equal(isGlobPath('plain.md'), false)
    const match = file => matchFileProtect(rules, [{ raw: file, absolute: file }], { cwd: root })
    assert.notEqual(match(join(notes, 'a.md')), undefined)
    assert.notEqual(match(join(notes, 'sub', 'deep1.txt')), undefined)
    assert.notEqual(match(join(notes, 'sub', 'deeper', 'deep2.txt')), undefined)
    assert.equal(match(join(notes, 'sub', 'deep12.txt')), undefined)
    assert.notEqual(match(join(notes, 'b.md')), undefined)
    assert.equal(match(join(notes, 'c.txt')), undefined)
  })

  it('expands ~ and resolves relative rules against the session cwd', t => {
    const { root, notes } = tempTree(t)
    assert.equal(expandHomePath('~/notes/a.md', root), join(root, 'notes/a.md'))
    assert.equal(expandHomePath('~', root), root)
    assert.equal(expandHomePath('~other/a', root), '~other/a')

    const current = join(root, 'project')
    mkdirSync(current)
    const rules = normalizeFileProtect({ paths: ['../notes/a.md'] }).rules
    const candidate = join(notes, 'a.md')
    const hit = matchFileProtect(rules, [{ raw: candidate, absolute: candidate }], { cwd: current })
    assert.equal(hit.matches.length, 1)
    const exported = normalizeFileProtect({ paths: ['~/notes/**'] }).rules
    const homeHit = matchFileProtect(exported, [{ raw: candidate, absolute: candidate }], {
      cwd: current,
      home: root,
    })
    assert.equal(homeHit.matches.length, 1)
  })

  it('canonicalizes a symlinked parent before matching', t => {
    const { root, notes } = tempTree(t)
    const linked = join(root, 'linked-notes')
    symlinkSync(notes, linked)
    const throughLink = join(linked, 'a.md')
    assert.equal(canonicalPath(throughLink), join(notes, 'a.md'))

    const config = notesRule(root, notes)
    const hit = matchFileProtect(config.rules, [{ raw: throughLink, absolute: throughLink }], { cwd: root })
    assert.equal(hit.matches.length, 1)

    const linkConfig = normalizeFileProtect({ paths: [linked] }).rules
    const viaReal = matchFileProtect(linkConfig, [{ raw: join(notes, 'a.md'), absolute: join(notes, 'a.md') }], { cwd: root })
    assert.equal(viaReal.matches.length, 1)
  })

  it('lets the newest matching rule win while keeping every matched path', t => {
    const { root, notes } = tempTree(t)
    const rules = normalizeFileProtect({
      paths: [
        { path: notes, label: '目录' },
        { path: join(notes, 'a.md'), label: '单文件' },
      ],
    }).rules
    const a = join(notes, 'a.md')
    const b = join(notes, 'b.md')
    const hit = matchFileProtect(rules, [
      { raw: a, absolute: a },
      { raw: b, absolute: b },
    ], { cwd: root })
    assert.equal(hit.rule.label, '单文件')
    assert.deepEqual(hit.matches.map(match => match.absolute), [a, b])
  })

  it('detects an absolute protected prefix inside a command string', t => {
    const { root, notes } = tempTree(t)
    const config = notesRule(root, notes)
    const hit = matchFileProtect(config.rules, [], {
      cwd: root,
      command: `python -c "open('${join(notes, 'a.md')}', 'w').write('x')"`,
    })
    assert.equal(hit.matches.length, 1)
    assert.equal(hit.matches[0].literal, true)
  })
})

describe('files: mutation extraction', () => {
  it('takes paths from a diff card and a generic edit card', () => {
    const write = extractMutationPaths(diffCall('/tmp/notes/a.md'), { cwd: '/tmp', home: '/tmp' })
    assert.equal(write.kind, 'diff')
    assert.deepEqual(write.candidates.map(candidate => candidate.absolute), ['/tmp/notes/a.md'])

    const insert = {
      name: 'str_replace_editor',
      arguments: { command: 'insert', path: '/tmp/notes/a.md', new_str: 'x' },
      definition: {
        presentCall: args => ({ card: 'generic', title: `insert ${args.path}`, kind: 'edit', locations: [{ path: args.path }] }),
      },
    }
    const edit = extractMutationPaths(insert, { cwd: '/tmp', home: '/tmp' })
    assert.equal(edit.kind, 'edit')
    assert.deepEqual(edit.candidates.map(candidate => candidate.absolute), ['/tmp/notes/a.md'])
  })

  it('ignores read and search presenters even when a path argument exists', () => {
    const read = extractMutationPaths(readCall('/tmp/notes/a.md'), { cwd: '/tmp', home: '/tmp' })
    assert.equal(read.kind, 'read')
    assert.deepEqual(read.candidates, [])

    const search = {
      name: 'grep',
      arguments: { path: '/tmp/notes' },
      definition: {
        presentCall: () => ({ card: 'generic', kind: 'search', title: 'grep' }),
      },
    }
    assert.deepEqual(extractMutationPaths(search, { cwd: '/tmp', home: '/tmp' }).candidates, [])
  })

  it('falls back to the tool name and path-like arguments for a custom mutation tool', () => {
    const custom = {
      name: 'mcp__files__delete_file',
      arguments: { file_path: '/tmp/notes/a.md', meta: { target: '/tmp/notes/b.md', note: 'x' } },
    }
    const extracted = extractMutationPaths(custom, { cwd: '/tmp', home: '/tmp' })
    assert.equal(extracted.kind, 'args')
    assert.deepEqual(extracted.candidates.map(candidate => candidate.absolute).sort(), ['/tmp/notes/a.md', '/tmp/notes/b.md'])
  })

  it('does not treat a read-only tool name with a path argument as a mutation', () => {
    const read = { name: 'read_file', arguments: { path: '/tmp/notes/a.md' } }
    assert.deepEqual(extractMutationPaths(read, { cwd: '/tmp', home: '/tmp' }).candidates, [])
  })

  it('scans shell commands, expands variables, and follows cd', () => {
    const bash = command => ({
      name: 'bash',
      arguments: { command },
      definition: { presentCall: args => ({ card: 'terminal', title: args.command }) },
    })
    const direct = extractMutationPaths(bash('rm ~/notes/a.md'), { cwd: '/home/u/project', home: '/home/u' })
    assert.equal(direct.kind, 'terminal')
    assert.equal(direct.candidates.some(candidate => candidate.absolute === '/home/u/notes/a.md'), true)

    const changed = extractMutationPaths(bash('cd $HOME/notes && rm a.md'), { cwd: '/home/u/project', home: '/home/u' })
    assert.equal(changed.candidates.some(candidate => candidate.absolute === '/home/u/notes'), true)

    const quoted = extractMutationPaths(
      bash(`python -c "open('$HOME/notes/a.md', 'w').write('x')"`),
      { cwd: '/home/u/project', home: '/home/u' },
    )
    assert.equal(quoted.candidates.some(candidate => candidate.absolute === '/home/u/notes/a.md'), true)
  })

  it('uses a shell workdir and can disable command scanning', () => {
    const bash = {
      name: 'bash',
      arguments: { command: 'rm a.md', workdir: 'notes' },
      definition: { presentCall: () => ({ card: 'terminal', title: 'rm a.md' }) },
    }
    const enabled = extractMutationPaths(bash, { cwd: '/home/u/project', home: '/home/u', bash: true })
    assert.equal(enabled.candidates.some(candidate => candidate.absolute === '/home/u/project/notes'), true)
    const disabled = extractMutationPaths(bash, { cwd: '/home/u/project', home: '/home/u', bash: false })
    assert.deepEqual(disabled.candidates, [])
    assert.equal(disabled.command, undefined)
  })

  it('leaves calls on a remote execution host to that host', () => {
    const remote = { ...diffCall('/remote/notes/a.md'), host: { id: 'remote-1', cwd: '/remote' } }
    const extracted = extractMutationPaths(remote, { cwd: '/tmp', home: '/tmp' })
    assert.equal(extracted.remote, true)
    assert.deepEqual(extracted.candidates, [])
  })
})

describe('files: protected-card fields', () => {
  it('shows command read-only and hides description on a protected shell card', () => {
    const shell = {
      name: 'bash',
      arguments: {
        description: 'remove a temporary file',
        command: 'rm -f /p/a.md',
        workdir: '/p',
        run_in_background: false,
      },
    }
    const specs = protectedFieldSpecs(shell, [{ raw: '/p/a.md', absolute: '/p/a.md' }])
    assert.equal(specs.some(spec => spec.param === 'description'), false)
    const byParam = new Map(specs.map(spec => [spec.param, spec]))
    assert.equal(byParam.get('command').editable, false)
    assert.equal(byParam.get('workdir').editable, false)
    assert.equal(byParam.get('run_in_background').editable, false)
  })

  it('shows write content read-only and hides the matched path', () => {
    const write = { name: 'write', arguments: { file_path: '/p/a.md', content: 'hello' } }
    const specs = protectedFieldSpecs(write, [{ raw: '/p/a.md', absolute: '/p/a.md' }])
    assert.deepEqual(specs.map(spec => spec.param), ['content'])
    assert.equal(specs[0].editable, false)

    const other = protectedFieldSpecs(write, [{ raw: '/p/b.md', absolute: '/p/b.md' }])
    assert.equal(other.some(spec => spec.param === 'file_path' && spec.editable === false), true)
    assert.equal(other.some(spec => spec.param === 'content' && spec.editable === false), true)
  })

  it('shows only a read-only edit diff without duplicate old and new text fields', () => {
    const edit = {
      name: 'edit',
      arguments: { file_path: '/p/a.md', old_string: 'old', new_string: 'new' },
    }
    const specs = protectedFieldSpecs(edit, [{ raw: '/p/a.md', absolute: '/p/a.md' }])
    const diff = specs.find(spec => spec.param === 'diff')
    assert.equal(diff.render, 'diff')
    assert.equal(diff.editable, false)
    assert.deepEqual(diff.diff, { before: 'old_string', after: 'new_string', path: 'file_path' })
    assert.equal(specs.some(spec => spec.param === 'old_string'), false)
    assert.equal(specs.some(spec => spec.param === 'new_string'), false)
    assert.equal(specs.some(spec => spec.param === 'file_path'), false)
    assert.deepEqual(specs.map(spec => spec.param), ['diff'])
  })

  it('keeps str_replace_editor create, replace, and insert fields read-only', () => {
    const matches = [{ raw: '/p/a.md', absolute: '/p/a.md' }]
    const create = protectedFieldSpecs({
      name: 'str_replace_editor',
      arguments: { command: 'create', path: '/p/a.md', file_text: 'x' },
    }, matches)
    assert.equal(create.some(spec => spec.param === 'file_text' && spec.editable === false), true)
    const replace = protectedFieldSpecs({
      name: 'str_replace_editor',
      arguments: { command: 'str_replace', path: '/p/a.md', old_str: 'old', new_str: 'new' },
    }, matches)
    assert.equal(replace.some(spec => spec.param === 'diff' && spec.render === 'diff'), true)
    assert.equal(replace.some(spec => spec.param === 'new_str'), false)
    const insert = protectedFieldSpecs({
      name: 'str_replace_editor',
      arguments: { command: 'insert', path: '/p/a.md', new_str: 'new' },
    }, matches)
    assert.equal(insert.some(spec => spec.param === 'diff'), false)
    assert.equal(insert.some(spec => spec.param === 'new_str' && spec.editable === false), true)
  })

  it('keeps an unknown mutation tool read-only', () => {
    const custom = {
      name: 'mcp__files__mutate',
      arguments: { path: '/p/a.md', content: 'hello', description: 'metadata' },
    }
    const specs = protectedFieldSpecs(custom, [{ raw: '/p/a.md', absolute: '/p/a.md' }])
    assert.equal(specs.some(spec => spec.param === 'path'), false)
    assert.equal(specs.every(spec => spec.editable === false), true)
    assert.equal(specs.some(spec => spec.param === 'content'), true)
  })
})

/** Minimal host context: only the seams the HITL host half touches. */
function startHost(config, { ask, cwd, fsService } = {}) {
  const listeners = new Map()
  const effects = []
  const services = new Map()
  const asked = []
  const ctx = {
    logger: { warn: () => {} },
    on(event, listener, options) {
      const list = listeners.get(event) ?? []
      list.push({ listener, options })
      listeners.set(event, list)
      return () => {}
    },
    inject(deps, callback) {
      if (deps.includes('userQuestions')) {
        callback({
          userQuestions: {
            ask: ask ?? (async options => {
              asked.push(options)
              const question = options.questions[0]
              return { answers: [{ id: question.id, selected: ['同意'] }] }
            }),
          },
          effect: (factory) => {
            const disposer = factory()
            effects.push(disposer)
            return disposer
          },
        })
      }
    },
    effect(factory) {
      const disposer = factory()
      effects.push(disposer)
      return () => {
        if (typeof disposer === 'function') disposer()
      }
    },
    provide(name, value) {
      services.set(name, value)
      return () => { services.delete(name) }
    },
    get(name) {
      if (name === 'fs' && fsService !== undefined) return fsService
      if (name === 'workingDirectory' && cwd !== undefined) {
        return { get: () => cwd }
      }
      return undefined
    },
  }
  apply(ctx, config)
  return {
    asked,
    service: services.get('hitl'),
    gate: listeners.get('tools/pre-execute')?.[0]?.listener,
    fsIntent: event => listeners.get(event)?.[0]?.listener,
    dispose: () => {
      for (const disposer of [...effects].reverse()) {
        if (typeof disposer === 'function') disposer()
      }
    },
  }
}

function hostCall(name, callId, filePath, cwd, extra = {}) {
  const agent = { id: 'session-1', session: { header: { origin: 'user', cwd } } }
  const base = {
    name,
    callId,
    arguments: { file_path: filePath, content: 'new' },
    definition: diffCall(filePath).definition,
    agent,
    signal: new AbortController().signal,
    ...extra,
  }
  return base
}

function shellCall(callId, command, cwd, extra = {}) {
  return {
    name: 'bash',
    callId,
    arguments: { description: 'remove a temporary file', command, workdir: cwd },
    definition: {
      presentCall: args => ({
        card: 'terminal',
        title: args.command,
        description: args.description,
        cwd: args.workdir,
      }),
    },
    agent: { id: 'session-1', session: { header: { origin: 'user', cwd } } },
    signal: new AbortController().signal,
    ...extra,
  }
}

describe('files: host gate', () => {
  it('asks once for a protected write, names the path, then allows downstream policy', async t => {
    const { root, notes } = tempTree(t)
    const target = join(notes, 'a.md')
    const host = startHost({
      protect: [],
      fileProtect: { paths: [{ path: notes, label: '我的笔记' }] },
    }, { cwd: root })
    try {
      let nextCalls = 0
      const exec = hostCall('write', 'c1', target, root)
      const decision = await host.gate(exec, async () => {
        nextCalls += 1
        return { kind: 'allow' }
      })
      assert.deepEqual(decision, { kind: 'allow' })
      assert.equal(nextCalls, 1)
      assert.equal(host.asked.length, 1)
      const question = host.asked[0].questions[0]
      assert.equal(question.header, '修改「我的笔记」前确认')
      assert.equal(question.question.includes('受保护路径'), true)
      assert.equal(question.question.includes(target), true)
      assert.equal(question.question.includes('write'), true)
    } finally {
      host.dispose()
    }
  })

  it('hides description on the default shell card but honors an explicit fields list', async t => {
    const { root, notes } = tempTree(t)
    const target = join(notes, 'a.md')
    const command = `rm -f ${target}`
    const defaultHost = startHost({ fileProtect: { paths: [notes] } }, { cwd: root })
    const explicitHost = startHost({
      fileProtect: {
        paths: [{
          path: notes,
          fields: [
            { param: 'description', title: '说明', editable: true },
            { param: 'command', title: '命令', editable: true },
          ],
        }],
      },
    }, { cwd: root })
    try {
      assert.deepEqual(await defaultHost.gate(shellCall('c1', command, root), async () => ({ kind: 'allow' })), { kind: 'allow' })
      assert.equal(defaultHost.asked.length, 1)
      const defaultQuestion = defaultHost.asked[0].questions[0].question
      assert.equal(defaultQuestion.includes('remove a temporary file'), false)
      assert.equal(defaultQuestion.includes('[command]'), true)

      assert.deepEqual(await explicitHost.gate(shellCall('c2', command, root), async () => ({ kind: 'allow' })), { kind: 'allow' })
      assert.equal(explicitHost.asked.length, 1)
      const explicitQuestion = explicitHost.asked[0].questions[0].question
      assert.equal(explicitQuestion.includes('remove a temporary file'), true)
      assert.equal(explicitQuestion.includes('[说明]'), true)
      assert.equal(explicitQuestion.includes('[命令]'), true)
    } finally {
      defaultHost.dispose()
      explicitHost.dispose()
    }
  })

  it('does not ask for a read or a write outside the protected tree', async t => {
    const { root, notes } = tempTree(t)
    const host = startHost({ fileProtect: { paths: [notes] } }, { cwd: root })
    try {
      let nextCalls = 0
      const allowed = async () => {
        nextCalls += 1
        return { kind: 'allow' }
      }
      const read = { ...hostCall('read', 'c1', join(notes, 'a.md'), root), definition: readCall(join(notes, 'a.md')).definition }
      assert.deepEqual(await host.gate(read, allowed), { kind: 'allow' })
      const outside = hostCall('write', 'c2', join(root, 'outside.md'), root)
      assert.deepEqual(await host.gate(outside, allowed), { kind: 'allow' })
      assert.equal(host.asked.length, 0)
      assert.equal(nextCalls, 2)
    } finally {
      host.dispose()
    }
  })

  it('shows one card when a normal tool mount and a protected path both apply', async t => {
    const { root, notes } = tempTree(t)
    const host = startHost({
      protect: [{ tool: 'write' }],
      fileProtect: { paths: [notes] },
    }, { cwd: root })
    try {
      const exec = hostCall('write', 'c1', join(notes, 'a.md'), root)
      const decision = await host.gate(exec, async () => ({ kind: 'allow' }))
      assert.deepEqual(decision, { kind: 'allow' })
      assert.equal(host.asked.length, 1)
      assert.equal(host.asked[0].questions[0].header, 'write')
    } finally {
      host.dispose()
    }
  })

  it('turns a human rejection into the deny decision and skips downstream policy', async t => {
    const { root, notes } = tempTree(t)
    let calls = 0
    const host = startHost({
      fileProtect: { paths: [notes] },
    }, {
      cwd: root,
      ask: async options => {
        calls += 1
        return { answers: [{ id: options.questions[0].id, selected: ['拒绝'] }] }
      },
    })
    try {
      let nextCalls = 0
      const exec = hostCall('write', 'c1', join(notes, 'a.md'), root)
      const decision = await host.gate(exec, async () => {
        nextCalls += 1
        return { kind: 'allow' }
      })
      assert.equal(decision.kind, 'deny')
      assert.equal(decision.info.code, 'HITL_REJECTED')
      assert.equal(calls, 1)
      assert.equal(nextCalls, 0)
    } finally {
      host.dispose()
    }
  })

  it('passes an approval through a later policy denial', async t => {
    const { root, notes } = tempTree(t)
    const host = startHost({ fileProtect: { paths: [notes] } }, { cwd: root })
    try {
      const exec = hostCall('write', 'c1', join(notes, 'a.md'), root)
      const decision = await host.gate(exec, async () => ({ kind: 'deny', reason: 'blocked later' }))
      assert.deepEqual(decision, { kind: 'deny', reason: 'blocked later' })
      assert.equal(host.asked.length, 1)
    } finally {
      host.dispose()
    }
  })

  it('exposes protectPath, unprotectPath, and listPaths on the service', async t => {
    const { root, notes } = tempTree(t)
    const target = join(notes, 'a.md')
    const host = startHost({ mobile: {} }, { cwd: root })
    try {
      assert.equal(host.service.listPaths().length, 0)
      host.service.protectPath(notes, { label: '笔记' })
      assert.deepEqual(host.service.listPaths().map(rule => rule.path), [notes])
      const first = host.gate(hostCall('write', 'c1', target, root), async () => ({ kind: 'allow' }))
      assert.deepEqual(await first, { kind: 'allow' })
      assert.equal(host.asked.length, 1)

      assert.equal(host.service.unprotectPath(notes), 1)
      assert.equal(host.service.listPaths().length, 0)
      const second = host.gate(hostCall('write', 'c2', target, root), async () => ({ kind: 'allow' }))
      assert.deepEqual(await second, { kind: 'allow' })
      assert.equal(host.asked.length, 1)
    } finally {
      host.dispose()
    }
  })
})

describe('files: filesystem intent fallback', () => {
  it('asks before a protected fs write and skips the second intent for the same call', async t => {
    const { root, notes } = tempTree(t)
    const target = join(notes, 'a.md')
    const host = startHost({
      fileProtect: { paths: [notes] },
    }, {
      cwd: root,
      fsService: { processPath: value => value.absolute },
    })
    try {
      const actor = hostCall('custom_writer', 'c1', target, root)
      const guard = { kind: 'createIfAbsent' }
      let nextCalls = 0
      const next = async () => {
        nextCalls += 1
        return guard
      }
      const writeIntent = host.fsIntent('fs/write-intent')
      assert.equal(typeof writeIntent, 'function')
      const first = await writeIntent({ displayPath: target, absolute: target }, actor, next)
      assert.deepEqual(first, guard)
      assert.equal(host.asked.length, 1)
      assert.equal(nextCalls, 1)
      const second = await writeIntent({ displayPath: target, absolute: target }, actor, next)
      assert.deepEqual(second, guard)
      assert.equal(host.asked.length, 1)
      assert.equal(nextCalls, 2)
    } finally {
      host.dispose()
    }
  })

  it('does not add a second card for a call already gated by pre-execute', async t => {
    const { root, notes } = tempTree(t)
    const target = join(notes, 'a.md')
    const host = startHost({
      fileProtect: { paths: [notes] },
    }, {
      cwd: root,
      fsService: { processPath: value => value.absolute },
    })
    try {
      const exec = hostCall('write', 'c1', target, root)
      assert.deepEqual(await host.gate(exec, async () => ({ kind: 'allow' })), { kind: 'allow' })
      assert.equal(host.asked.length, 1)
      const writeIntent = host.fsIntent('fs/write-intent')
      const result = await writeIntent({ displayPath: target, absolute: target }, exec, async () => ({ kind: 'createIfAbsent' }))
      assert.deepEqual(result, { kind: 'createIfAbsent' })
      assert.equal(host.asked.length, 1)
    } finally {
      host.dispose()
    }
  })

  it('leaves an intent carried by no routable caller alone', async t => {
    const { root, notes } = tempTree(t)
    const target = join(notes, 'a.md')
    const host = startHost({
      fileProtect: { paths: [notes] },
    }, {
      cwd: root,
      fsService: { processPath: value => value.absolute },
    })
    try {
      const writeIntent = host.fsIntent('fs/write-intent')
      const result = await writeIntent({ displayPath: target, absolute: target }, undefined, async () => ({ kind: 'createIfAbsent' }))
      assert.deepEqual(result, { kind: 'createIfAbsent' })
      assert.equal(host.asked.length, 0)
    } finally {
      host.dispose()
    }
  })
})
