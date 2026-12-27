import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildMobileQuestion, decisionFromAnswer, normalizeMobile, plainText, truncateText,
} from '../lib/mobile.js'
import { apply } from '../index.js'

const request = {
  id: 'hitl:1',
  sessionId: 'session-1',
  toolName: 'organize_tree',
  title: '整理知识树',
  fields: [
    { param: 'content', title: '正文', render: 'markdown', value: '# 标题\n\n**加粗** 和 [链接](https://example.com)' },
    { param: 'diff', title: '变更', render: 'diff', diff: { path: 'a.md', oldText: 'a\nb', newText: 'a\nc' } },
  ],
  buttons: {},
  countdown: null,
}

describe('mobile: configuration', () => {
  it('fills defaults and applies valid overrides', () => {
    const empty = normalizeMobile(undefined)
    assert.equal(empty.enabled, true)
    assert.equal(empty.format, 'plain')
    assert.equal(empty.maxChars, 600)
    assert.equal(empty.maxLines, 12)
    assert.deepEqual(empty.labels, { approve: '同意', reject: '拒绝', full: '查看全文' })
    const custom = normalizeMobile({
      enabled: false,
      format: 'markdown',
      maxChars: 300,
      maxLines: 8,
      expandedMaxChars: 2000,
      expandedMaxLines: 80,
      labels: { approve: 'Approve', reject: 'Reject' },
    })
    assert.equal(custom.enabled, false)
    assert.equal(custom.format, 'markdown')
    assert.equal(custom.maxChars, 300)
    assert.equal(custom.expandedMaxLines, 80)
    assert.deepEqual(custom.labels, { approve: 'Approve', reject: 'Reject', full: '查看全文' })
  })

  it('reports malformed values and keeps the defaults', () => {
    const warnings = []
    const options = normalizeMobile({ enabled: 'yes', format: 'html', maxChars: 0, maxLines: -1, labels: { approve: '' } }, message => warnings.push(message))
    assert.equal(options.enabled, true)
    assert.equal(options.maxChars, 600)
    assert.equal(options.maxLines, 12)
    assert.equal(options.format, 'plain')
    assert.equal(options.labels.approve, '同意')
    assert.equal(warnings.length, 5)
  })
})

describe('mobile: plain text', () => {
  it('flattens markdown formatting while keeping the words', () => {
    const text = plainText([
      '# 标题',
      '',
      '- **加粗** 和 [链接](https://example.com)',
      '',
      '| a | b |',
      '| --- | --- |',
      '| c | d |',
      '',
      '```js',
      'const x = 1',
      '```',
    ].join('\n'))
    assert.equal(text, '标题\n\n- 加粗 和 链接\n\na | b\nc | d\n\nconst x = 1')
  })

  it('bounds text by lines and characters and reports what was omitted', () => {
    const byLines = truncateText('a\nb\nc', { maxLines: 2, maxChars: 100 })
    assert.equal(byLines.text, 'a\nb')
    assert.equal(byLines.truncated, true)
    assert.equal(byLines.omittedLines, 1)
    const byChars = truncateText('abcdef', { maxLines: 10, maxChars: 3 })
    assert.equal(byChars.text, 'abc')
    assert.equal(byChars.truncated, true)
    const whole = truncateText('abc', { maxLines: 2, maxChars: 10 })
    assert.equal(whole.text, 'abc')
    assert.equal(whole.truncated, false)
  })
})

describe('mobile: the official question view', () => {
  it('builds a compact plain-text question with approve and reject options', () => {
    const view = buildMobileQuestion(request, normalizeMobile({ maxChars: 500, maxLines: 20 }))
    assert.equal(view.header, '整理知识树')
    assert.equal(view.question.includes('[正文]\n标题\n\n加粗 和 链接'), true)
    assert.equal(view.question.includes('change a.md (+1 -1)'), true)
    assert.equal(view.question.includes('- b'), true)
    assert.equal(view.question.includes('+ c'), true)
    assert.deepEqual(view.options, [{ label: '同意' }, { label: '拒绝' }])
    assert.equal(view.allowsFull, false)
    assert.equal(view.truncated, false)
  })

  it('offers the full-text option only when the compact view was truncated', () => {
    const mobile = normalizeMobile({ maxChars: 40, maxLines: 3, expandedMaxChars: 500, expandedMaxLines: 50 })
    const compact = buildMobileQuestion(request, mobile)
    assert.equal(compact.truncated, true)
    assert.equal(compact.allowsFull, true)
    assert.deepEqual(compact.options.map(option => option.label), ['同意', '拒绝', '查看全文'])
    assert.equal(compact.question.endsWith('…'), true)
    const expanded = buildMobileQuestion(request, mobile, true)
    assert.equal(expanded.allowsFull, false)
    assert.deepEqual(expanded.options, [{ label: '同意' }, { label: '拒绝' }])
    assert.equal(expanded.question.includes('change a.md (+1 -1)'), true)
  })

  it('prefers the mount button labels over the mobile defaults', () => {
    const view = buildMobileQuestion({
      ...request,
      buttons: { approve: '执行', reject: '算了' },
    }, normalizeMobile({ labels: { approve: 'A', reject: 'R' } }))
    assert.deepEqual(view.options.map(option => option.label), ['执行', '算了'])
    assert.equal(view.labels.approve, '执行')
  })

  it('keeps controlled Markdown formatting when mobile.format is markdown', () => {
    const view = buildMobileQuestion(request, normalizeMobile({ format: 'markdown', maxChars: 1000, maxLines: 40 }))
    assert.equal(view.question.includes('**正文**'), true)
    assert.equal(view.question.includes('# 标题'), true)
    assert.equal(view.question.includes('**加粗**'), true)
    assert.equal(view.question.includes('[链接](https://example.com)'), true)
    assert.equal(view.question.includes('change `a.md` (+1 -1)'), true)
    assert.equal(view.question.includes('```diff'), true)
    assert.equal(view.question.includes('- b'), true)
  })

  it('sanitizes Markdown HTML and unsafe link targets', () => {
    const rich = {
      ...request,
      fields: [{
        param: 'content',
        title: '正文',
        render: 'markdown',
        value: '<script>alert(1)</script> [x](javascript:bad) <https://ok.example> ![img](https://example.com/a.png)',
      }],
    }
    const view = buildMobileQuestion(rich, normalizeMobile({ format: 'markdown' }))
    assert.equal(view.question.includes('<script>'), false)
    assert.equal(view.question.includes('javascript:'), false)
    assert.equal(view.question.includes('[https://ok.example](https://ok.example)'), true)
    assert.equal(view.question.includes('![img]'), false)
    assert.equal(view.question.includes('img'), true)
  })

  it('keeps the live countdown remainder in the question', () => {
    const view = buildMobileQuestion({
      ...request,
      countdown: { remainingMs: 25_000, action: 'reject' },
    }, normalizeMobile(undefined))
    assert.equal(view.question.includes('time: 25s'), true)
  })
})

describe('mobile: answers map back to HITL decisions', () => {
  const view = (allowsFull = false) => ({
    allowsFull,
    labels: { approve: '同意', reject: '拒绝', full: '查看全文' },
  })

  it('maps buttons to approve, reject and expand', () => {
    assert.deepEqual(
      decisionFromAnswer({ answers: [{ id: 'q', selected: ['同意'] }] }, view()),
      { kind: 'decision', decision: { kind: 'approve' } },
    )
    assert.deepEqual(
      decisionFromAnswer({ answers: [{ id: 'q', selected: ['拒绝'] }] }, view()),
      { kind: 'decision', decision: { kind: 'reject' } },
    )
    assert.deepEqual(
      decisionFromAnswer({ answers: [{ id: 'q', selected: ['查看全文'] }] }, view(true)),
      { kind: 'expand' },
    )
  })

  it('treats free text as rejection feedback and strips a leading reject label', () => {
    assert.deepEqual(
      decisionFromAnswer({ answers: [{ id: 'q', selected: [], custom: '拒绝 太危险' }] }, view()),
      { kind: 'decision', decision: { kind: 'reject', feedback: '太危险' } },
    )
    assert.deepEqual(
      decisionFromAnswer({ answers: [{ id: 'q', selected: [], custom: '先别动这个文件' }] }, view()),
      { kind: 'decision', decision: { kind: 'reject', feedback: '先别动这个文件' } },
    )
    assert.deepEqual(
      decisionFromAnswer({ answers: [{ id: 'q', selected: [], custom: '同意' }] }, view()),
      { kind: 'decision', decision: { kind: 'approve' } },
    )
  })

  it('fails closed on an empty or unrecognized answer', () => {
    assert.deepEqual(
      decisionFromAnswer({ answers: [{ id: 'q', selected: [] }] }, view()),
      { kind: 'decision', decision: { kind: 'reject' } },
    )
    assert.equal(decisionFromAnswer({ answers: [] }, view()), undefined)
    assert.equal(decisionFromAnswer(undefined, view()), undefined)
  })
})

/** Minimal host context: only the seams the HITL host half touches. */
function startHost(ask, mobile, agents, mountOptions = {}) {
  const listeners = new Map()
  const effects = []
  const warnings = []
  const ctx = {
    logger: { warn: message => warnings.push(String(message)) },
    on(event, listener) {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return () => {}
    },
    inject(deps, callback) {
      if (deps.includes('userQuestions')) {
        callback({
          userQuestions: { ask },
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
    provide() {
      return () => {}
    },
    get(name) {
      if (name === 'agents' && agents !== undefined) return { get: id => agents.get(id) }
      return undefined
    },
  }
  apply(ctx, { protect: [{ tool: 'demo', ...mountOptions }], ...(mobile === undefined ? {} : { mobile }) })
  return {
    gate: listeners.get('tools/pre-execute')[0],
    warnings,
    dispose: () => {
      for (const disposer of [...effects].reverse()) {
        if (typeof disposer === 'function') disposer()
      }
    },
  }
}

function callOf(callId, sessionId, message = 'hello') {
  return {
    name: 'demo',
    callId,
    arguments: { message },
    schema: { parameters: {} },
    agent: { id: sessionId, session: { header: { origin: 'user' } } },
    signal: new AbortController().signal,
  }
}

describe('mobile: host bridge over official user-questions', () => {
  it('settles a blocked call from the official answer chain', async () => {
    let resolveAsk
    let asked
    const askedReady = new Promise(resolve => { asked = resolve })
    const host = startHost(options => {
      asked(options)
      return new Promise(resolve => { resolveAsk = resolve })
    })
    try {
      const decision = host.gate(callOf('c1', 's1'), async () => ({ kind: 'allow' }))
      const options = await askedReady
      assert.equal(options.questions[0].header, 'demo')
      assert.deepEqual(options.questions[0].options.map(option => option.label), ['同意', '拒绝'])
      resolveAsk({ answers: [{ id: options.questions[0].id, selected: ['同意'] }] })
      assert.deepEqual(await decision, { kind: 'allow' })
    } finally {
      host.dispose()
    }
  })

  it('maps free text to rejection feedback', async () => {
    let resolveAsk
    let asked
    const askedReady = new Promise(resolve => { asked = resolve })
    const host = startHost(options => {
      asked(options)
      return new Promise(resolve => { resolveAsk = resolve })
    })
    try {
      const decision = host.gate(callOf('c2', 's1'), async () => ({ kind: 'allow' }))
      const options = await askedReady
      resolveAsk({ answers: [{ id: options.questions[0].id, selected: [], custom: '太危险' }] })
      const result = await decision
      assert.equal(result.kind, 'deny')
      assert.equal(result.info.code, 'HITL_REJECTED')
      assert.equal(result.reason.includes('太危险'), true)
    } finally {
      host.dispose()
    }
  })

  it('expands to the full text before settling', async () => {
    const calls = []
    let resolveAsk
    const host = startHost(options => {
      calls.push(options)
      return new Promise(resolve => { resolveAsk = resolve })
    }, { maxChars: 60, maxLines: 4, expandedMaxChars: 1000, expandedMaxLines: 100 })
    try {
      const decision = host.gate(callOf('c3', 's1', 'x'.repeat(300)), async () => ({ kind: 'allow' }))
      while (calls.length < 1) await new Promise(resolve => setImmediate(resolve))
      assert.equal(calls[0].questions[0].options.length, 3)
      resolveAsk({ answers: [{ id: calls[0].questions[0].id, selected: ['查看全文'] }] })
      while (calls.length < 2) await new Promise(resolve => setImmediate(resolve))
      assert.equal(calls[1].questions[0].options.length, 2)
      assert.equal(calls[1].questions[0].question.length > calls[0].questions[0].question.length, true)
      assert.notEqual(calls[1].questions[0].id, calls[0].questions[0].id)
      resolveAsk({ answers: [{ id: calls[1].questions[0].id, selected: ['同意'] }] })
      assert.deepEqual(await decision, { kind: 'allow' })
    } finally {
      host.dispose()
    }
  })

  it('fails closed without a browser or a mobile answerer', async () => {
    const host = startHost(() => Promise.reject(Object.assign(new Error('no answerer'), { code: 'NO_PROVIDER' })))
    try {
      const result = await host.gate(callOf('c4', 's1'), async () => ({ kind: 'allow' }))
      assert.equal(result.kind, 'deny')
      assert.equal(result.info.code, 'HITL_UNAVAILABLE')
      assert.equal(result.reason.includes('no browser or mobile answerer'), true)
    } finally {
      host.dispose()
    }
  })

  it('pushes one mobile question at a time per Session', async () => {
    const pending = []
    const host = startHost(options => {
      return new Promise(resolve => { pending.push({ options, resolve }) })
    })
    try {
      const first = host.gate(callOf('c5', 's1'), async () => ({ kind: 'allow' }))
      const second = host.gate(callOf('c6', 's1'), async () => ({ kind: 'allow' }))
      while (pending.length < 1) await new Promise(resolve => setImmediate(resolve))
      assert.equal(pending.length, 1)
      pending[0].resolve({ answers: [{ id: pending[0].options.questions[0].id, selected: ['同意'] }] })
      assert.deepEqual(await first, { kind: 'allow' })
      while (pending.length < 2) await new Promise(resolve => setImmediate(resolve))
      pending[1].resolve({ answers: [{ id: pending[1].options.questions[0].id, selected: ['拒绝'] }] })
      assert.equal((await second).kind, 'deny')
    } finally {
      host.dispose()
    }
  })

  it('hands the registered live Agent instance to the official question service', async () => {
    const execution = callOf('c7', 's1')
    const live = { ...execution.agent, live: true }
    const agents = new Map([[live.id, live]])
    let asked
    const askedReady = new Promise(resolve => { asked = resolve })
    const host = startHost(options => {
      asked(options)
      return new Promise(() => {})
    }, undefined, agents)
    try {
      void host.gate(execution, async () => ({ kind: 'allow' }))
      const options = await askedReady
      assert.equal(options.agent, live)
    } finally {
      host.dispose()
    }
  })

  it('cancels without a card or mobile question when the call signal is already aborted', async () => {
    let asks = 0
    const host = startHost(() => {
      asks += 1
      return new Promise(() => {})
    })
    try {
      const execution = { ...callOf('c8', 's1'), signal: AbortSignal.abort() }
      assert.deepEqual(await host.gate(execution, async () => ({ kind: 'allow' })), { kind: 'cancel' })
      assert.equal(asks, 0)
    } finally {
      host.dispose()
    }
  })

  it('cancels without opening a card when the signal aborts during async field resolution', async () => {
    let release
    let asks = 0
    const host = startHost(() => {
      asks += 1
      return new Promise(() => {})
    }, undefined, undefined, {
      fields: [{
        param: 'message',
        render: 'text',
        value: () => new Promise(resolve => { release = resolve }),
      }],
    })
    try {
      const controller = new AbortController()
      const execution = { ...callOf('c9', 's1'), signal: controller.signal }
      const decision = host.gate(execution, async () => ({ kind: 'allow' }))
      while (release === undefined) await new Promise(resolve => setImmediate(resolve))
      controller.abort()
      release('late')
      assert.deepEqual(await decision, { kind: 'cancel' })
      assert.equal(asks, 0)
    } finally {
      host.dispose()
    }
  })

  it('treats ASK_CANCELLED as an expected dismissal instead of a mobile failure', async () => {
    let asked
    const askedReady = new Promise(resolve => { asked = resolve })
    const host = startHost(() => {
      asked()
      return Promise.reject(Object.assign(new Error('the user cancelled ask_user_question'), { code: 'ASK_CANCELLED' }))
    }, undefined, undefined, { whenUnavailable: 'wait' })
    try {
      const controller = new AbortController()
      const execution = { ...callOf('c10', 's1'), signal: controller.signal }
      const decision = host.gate(execution, async () => ({ kind: 'allow' }))
      await askedReady
      await new Promise(resolve => setImmediate(resolve))
      controller.abort()
      assert.deepEqual(await decision, { kind: 'cancel' })
      assert.equal(host.warnings.some(line => line.includes('the mobile question for')), false)
    } finally {
      host.dispose()
    }
  })
})
