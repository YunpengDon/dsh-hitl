/**
 * dsh-hitl host half: the human-in-the-loop gate for tool calls.
 *
 * Other tools and plugins mount HITL through the `hitl` service this plugin
 * provides (`ctx.hitl.protect(...)`), or a user mounts them from this row's
 * `config.protect` list. A mounted call is intercepted on `tools/pre-execute`,
 * the proposal is broadcast to every connected browser, and the human's answer
 * becomes the pre-execution decision: allow, deny with the user's own words, or
 * deny with the revised proposal.
 *
 * The browser half is `client.js`; the two halves meet on this plugin's own
 * same-origin HTTP route (a Server-Sent-Events downlink plus one JSON uplink),
 * because a profile-installed bundle can neither add a generated Remote
 * namespace nor extend the shipped forwarded-event allowlist. The route is
 * closed by a per-process token injected into the served index.
 */

import { randomUUID, timingSafeEqual } from 'node:crypto'
import { isAbsolute, resolve as resolvePath } from 'node:path'

import {
  DEFAULT_ENDPOINT, ERROR_CODES, GLOBAL_KEY, LIMITS, OUTCOMES, errorBody, frameHoldAck,
  framePing, frameRequest, frameSettled, frameSnapshot, okBody, parseUplink, sseChunk,
} from './lib/protocol.js'
import {
  buildRequest, capReason, describeDecision, hasComputed, isRevision, resolveFields, revisionContext,
} from './lib/fields.js'
import {
  extractMutationPaths, matchFileProtect, normalizeFileProtect, normalizePathRule, protectedFieldSpecs,
} from './lib/files.js'
import { buildMobileQuestion, decisionFromAnswer, normalizeMobile } from './lib/mobile.js'
import { DEFAULT_HOLD_GRACE_MS, createPendingRegistry } from './lib/pending.js'
import { matchMount, mountApplies, normalizeMount, normalizeProtectList } from './lib/resolve.js'

/** Plugin name, as the row and diagnostics label it. */
export const name = 'hitl'

/** Error identities the model reads alongside a denied call. */
const FAILURES = {
  rejected: { name: 'HitlRejected', code: 'HITL_REJECTED' },
  revised: { name: 'HitlRevised', code: 'HITL_REVISED' },
  timeout: { name: 'HitlTimeout', code: 'HITL_TIMEOUT' },
  unavailable: { name: 'HitlUnavailable', code: 'HITL_UNAVAILABLE' },
}

/** Heartbeat period of one SSE downlink. */
const HEARTBEAT_MS = 15000

/** Loopback forms a decision request may arrive from. */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function normalizeEndpoint(value) {
  if (typeof value !== 'string' || value === '') return DEFAULT_ENDPOINT
  const trimmed = value.startsWith('/') ? value : `/${value}`
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed
}

function positiveInteger(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

/** Process-wide symbol holding the tokens this process has handed to pages. */
const TOKEN_REGISTRY = Symbol.for('dsh-hitl.decision-tokens')

/** How many previously issued tokens stay acceptable, oldest dropped first. */
const TOKEN_MEMORY = 8

/**
 * The decision token for this process.
 *
 * The token is injected into every served page, so rotating it on a plugin
 * reload would strand every open page until it is refreshed: each page keeps
 * presenting the token it booted with, and its event stream would never open
 * again. The first activation in a process therefore mints the token, every
 * later activation reuses it, and every token this process issued stays
 * acceptable until the registry's bound drops it.
 * @returns the token to inject and accept.
 */
function processTokens() {
  const existing = globalThis[TOKEN_REGISTRY]
  if (existing instanceof Set) return existing
  const registry = new Set()
  Object.defineProperty(globalThis, TOKEN_REGISTRY, { value: registry, enumerable: false })
  return registry
}

/**
 * Register the HITL host half.
 * @param ctx - host Cordis context of this plugin row.
 * @param config - `{ protect, endpoint, holdGraceMs, mobile, fileProtect }` from the row.
 */
export function apply(ctx, config = {}) {
  const options = config === null || typeof config !== 'object' ? {} : config
  const warn = message => {
    const line = `dsh-hitl: ${message}`
    try {
      if (ctx.logger !== undefined && typeof ctx.logger.warn === 'function') ctx.logger.warn(line)
      else console.warn(line)
    } catch {
      console.warn(line)
    }
  }

  const tokens = processTokens()
  const token = tokens.size === 0 ? randomUUID() : [...tokens][0]
  tokens.add(token)
  while (tokens.size > TOKEN_MEMORY) {
    const oldest = [...tokens][0]
    if (oldest === token) break
    tokens.delete(oldest)
  }
  const endpoint = normalizeEndpoint(options.endpoint)
  const mounts = []
  const clients = new Set()
  const resolvers = new Map()
  const cleanups = new Map()
  const mobile = normalizeMobile(options.mobile, warn)
  const fileProtect = normalizeFileProtect(options.fileProtect, warn)
  const fileRules = fileProtect.rules
  // Tool calls that already passed through a HITL card. The filesystem intent
  // fallback must not ask a second time for the same call.
  const gatedExecutions = new WeakSet()
  const mobileQueues = new Map()
  const mobileBridges = new Map()
  const mobileRequests = new Map()
  const unavailableReasons = new Map()
  let userQuestionsService
  let mobileAsks = 0
  let mobileLastError
  let mobileLast
  let shuttingDown = false
  // Revision context for `allow-and-inform`, keyed by the execution object the
  // pipeline carries from `tools/pre-execute` through `tools/post-execute`.
  // A WeakMap, not a callId-keyed Map: if a call is allowed and then never
  // reaches post-execute (an aborted turn, a process torn down mid-execution),
  // a Map entry would outlive the call for the rest of the process. Keyed by
  // the execution itself, the entry dies with the call that owns it, so there
  // is nothing to leak and nothing to remember to clean up.
  const revisions = new WeakMap()

  // The official question seam is optional: a profile without the
  // user-questions service keeps the browser panel and simply has no mobile
  // transport. Adapters (QQ, Lark, ...) answer the same official waterfall.
  ctx.inject(['userQuestions'], (scope) => {
    userQuestionsService = scope.userQuestions
    scope.effect(() => () => {
      userQuestionsService = undefined
    }, 'dsh-hitl: mobile question transport')
  })

  const registry = createPendingRegistry({
    holdGraceMs: positiveInteger(options.holdGraceMs, DEFAULT_HOLD_GRACE_MS),
    onSettle: (entry, settlement) => {
      const unavailable = unavailableReasons.get(entry.id)
      if (unavailable !== undefined) {
        unavailableReasons.delete(entry.id)
        settlement = { ...settlement, unavailable }
      }
      stopMobile(entry.id)
      const cleanup = cleanups.get(entry.id)
      if (cleanup !== undefined) {
        cleanups.delete(entry.id)
        try {
          cleanup()
        } catch (error) {
          warn(`abort listener cleanup failed: ${String(error)}`)
        }
      }
      broadcast(frameSettled(entry.id, settlement.source))
      const resolve = resolvers.get(entry.id)
      resolvers.delete(entry.id)
      if (resolve !== undefined) resolve(settlement)
    },
  })

  /**
   * Re-read one request's countdown as it stands right now.
   *
   * The request object is built once, when the call is gated, so its
   * `remainingMs` is the countdown's full length. A browser that receives that
   * object later — on a reconnect snapshot, or after a client-module reload —
   * would restart the visible countdown from the full length while the host
   * clock kept running, and the panel would then claim time the call no longer
   * has. Every frame therefore carries the host's own remainder.
   */
  function liveRequest(request) {
    if (request.countdown === null || request.countdown === undefined) return request
    const remainingMs = registry.remaining(request.id)
    if (remainingMs === null) return request
    return { ...request, countdown: { ...request.countdown, remainingMs, held: registry.held(request.id) } }
  }

  /**
   * The exact live Agent instance for a tool execution. userQuestions.ask
   * rejects a caller whose object is not the registered live Agent, so resolve
   * it from the agent registry rather than trusting a transient carrier.
   */
  function liveAgentFor(exec) {
    const agent = exec?.agent
    if (agent === undefined || agent === null) return undefined
    const registry = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
    const live = registry !== undefined && typeof registry.get === 'function' ? registry.get(agent.id) : undefined
    return live ?? agent
  }

  /** Whether one request can be handed to the official mobile question seam. */
  function mobileEligible(exec) {
    if (shuttingDown || !mobile.enabled || userQuestionsService === undefined) return false
    const agent = liveAgentFor(exec)
    if (agent === undefined) return false
    // userQuestions.ask refuses subagent callers; do not open a doomed bridge.
    if (agent.session?.header?.origin === 'subagent') return false
    return true
  }

  /** Queue one request for its Session's mobile question. */
  function startMobile(id, exec, request, mount) {
    if (!mobileEligible(exec)) return
    mobileRequests.set(id, { agent: liveAgentFor(exec), request, mount })
    mobileLast = { phase: 'queued', id }
    const sessionId = request.sessionId
    let queue = mobileQueues.get(sessionId)
    if (queue === undefined) {
      queue = { active: undefined, ids: [] }
      mobileQueues.set(sessionId, queue)
    }
    if (queue.active === id || queue.ids.includes(id)) return
    queue.ids.push(id)
    pumpMobile(sessionId)
  }

  /** Start the earliest waiting mobile question for one Session. */
  function pumpMobile(sessionId) {
    if (shuttingDown) return
    const queue = mobileQueues.get(sessionId)
    if (queue === undefined || queue.active !== undefined) return
    while (queue.ids.length > 0) {
      const id = queue.ids.shift()
      if (!registry.has(id)) {
        mobileRequests.delete(id)
        continue
      }
      const entry = mobileRequests.get(id)
      if (entry === undefined) continue
      queue.active = id
      mobileLast = { phase: 'started', id }
      void runMobile(id, sessionId, entry).catch((error) => {
        warn(`the mobile question for ${id} failed: ${error instanceof Error ? error.message : String(error)}`)
      })
      return
    }
    mobileQueues.delete(sessionId)
  }

  /** Forget one request's mobile bridge (settled, timed out, or unloaded). */
  function stopMobile(id) {
    const entry = mobileRequests.get(id)
    mobileRequests.delete(id)
    const bridge = mobileBridges.get(id)
    if (bridge !== undefined) {
      mobileBridges.delete(id)
      try {
        bridge.controller.abort()
      } catch {
        /* already aborted */
      }
    }
    const sessionId = entry?.request?.sessionId
    if (sessionId === undefined) return
    const queue = mobileQueues.get(sessionId)
    if (queue === undefined) return
    queue.ids = queue.ids.filter(item => item !== id)
    if (queue.active === id) {
      queue.active = undefined
      pumpMobile(sessionId)
    } else if (queue.active === undefined && queue.ids.length === 0) {
      mobileQueues.delete(sessionId)
    }
  }

  /**
   * Drive one mobile question through the official user-questions waterfall.
   * A second ask carries the full text when the user picked the expand option.
   */
  async function runMobile(id, sessionId, entry) {
    const controller = new AbortController()
    mobileBridges.set(id, { controller, sessionId })
    let expanded = false
    let round = 0
    try {
      for (;;) {
        if (!registry.has(id) || controller.signal.aborted) return
        const service = userQuestionsService
        if (service === undefined || typeof service.ask !== 'function') {
          throw new Error('the user-questions service is unavailable')
        }
        const view = buildMobileQuestion(liveRequest(entry.request), mobile, expanded)
        // A fresh id per round keeps an old card's buttons from answering the
        // expanded question (QQ and Lark correlate clicks by question id).
        const questionId = `${id}:${round}`
        round += 1
        mobileAsks += 1
        mobileLast = { phase: 'asking', id, questionId }
        const answer = await service.ask({
          agent: entry.agent,
          questions: [{
            id: questionId,
            header: view.header,
            question: view.question,
            options: view.options,
          }],
          signal: controller.signal,
        })
        if (!registry.has(id) || controller.signal.aborted) return
        mobileLast = { phase: 'answered', id, questionId }
        const result = decisionFromAnswer(answer, view)
        if (result === undefined) {
          registry.settle(id, { kind: 'reject' })
          return
        }
        if (result.kind === 'expand') {
          if (expanded) {
            registry.settle(id, { kind: 'reject' })
            return
          }
          expanded = true
          continue
        }
        registry.settle(id, result.decision)
        return
      }
    } catch (error) {
      const code = error !== null && typeof error === 'object' ? error.code : undefined
      const message = error instanceof Error ? error.message : String(error)
      mobileLast = {
        phase: controller.signal.aborted ? 'aborted' : 'error',
        id,
        ...(code === undefined ? {} : { code }),
        message: message.slice(0, 300),
      }
      if (controller.signal.aborted || !registry.has(id)) return
      if (clients.size === 0 && entry.mount.options.whenUnavailable === 'reject') {
        mobileLastError = message
        unavailableReasons.set(id, 'no browser or mobile answerer is connected to decide')
        registry.abort(id, OUTCOMES.host)
        return
      }
      if (code !== 'NO_PROVIDER' && code !== 'DELEGATED_CALLER' && code !== 'CALLER_NOT_LIVE'
        && code !== 'ASK_ABORTED' && code !== 'ASK_CANCELLED') {
        mobileLastError = message
        warn(`the mobile question for ${id} failed: ${mobileLastError}`)
      }
    } finally {
      const bridge = mobileBridges.get(id)
      if (bridge !== undefined && bridge.controller === controller) mobileBridges.delete(id)
      mobileRequests.delete(id)
      const queue = mobileQueues.get(sessionId)
      if (queue !== undefined && queue.active === id) {
        queue.active = undefined
        pumpMobile(sessionId)
      }
    }
  }

  /** Push one frame to every connected browser, dropping the ones that fail. */
  function broadcast(frame) {
    const payload = sseChunk(frame)
    for (const client of clients) {
      try {
        client.res.write(payload)
      } catch (error) {
        warn(`dropping a decision client: ${String(error)}`)
        dropClient(client)
      }
    }
  }

  function dropClient(client) {
    if (!clients.delete(client)) return
    try {
      clearInterval(client.heartbeat)
    } catch {
      /* the heartbeat is best-effort cleanup */
    }
  }

  // ── mounting ───────────────────────────────────────────────────────────────

  /**
   * Mount HITL on one tool matcher.
   *
   * Pass the calling plugin's context as `owner` to tie the mount to that
   * plugin's fiber: unloading the plugin then removes the mount even if the
   * returned disposer is never called. Without an owner the mount lives until
   * the disposer runs or this plugin unloads, so keep it in your own effect.
   *
   * @param matcher - tool name, `*` glob, RegExp, array of those, or a predicate over the call.
   * @param mountOptions - title, fields, layout, labels, buttons, countdown, reject, modify, whenUnavailable.
   * @param owner - the calling plugin's Cordis context, for lifetime binding.
   * @returns a disposer removing this exact mount.
   */
  function protect(matcher, mountOptions = {}, owner) {
    const normalized = normalizeMount({ matcher, ...mountOptions }, 'hitl.protect()')
    for (const message of normalized.warnings) warn(message)
    if (!normalized.ok) throw new TypeError(`dsh-hitl: unusable tool matcher ${String(matcher)}`)
    mounts.push(normalized.mount)
    const release = () => {
      const index = mounts.indexOf(normalized.mount)
      if (index !== -1) mounts.splice(index, 1)
    }
    // A mount must not outlive the plugin that asked for it, and returning a
    // disposer from `apply` is not a lifetime: only an effect on the caller's
    // own context is disposed when that plugin unloads.
    if (owner !== undefined && owner !== null && typeof owner.effect === 'function') {
      try {
        owner.effect(() => release, `dsh-hitl: mount ${normalized.mount.describe}`)
      } catch (error) {
        warn(`the mount for ${normalized.mount.describe} could not be tied to its owner: ${String(error)}`)
      }
    }
    return release
  }

  /** Remove every mount whose matcher reads like the given one; returns how many. */
  function unprotect(matcher) {
    const target = normalizeMount({ matcher }, 'hitl.unprotect()')
    if (!target.ok) return 0
    const before = mounts.length
    for (let index = mounts.length - 1; index >= 0; index -= 1) {
      if (mounts[index].describe === target.mount.describe) mounts.splice(index, 1)
    }
    return before - mounts.length
  }

  /**
   * Protect one path or path pattern for every tool that mutates it.
   *
   * Pass the calling plugin's context as `owner` to tie the rule to that
   * plugin's fiber, exactly like {@link protect}. `options` accepts the same
   * card options as a mount (title, countdown, reject, modify, whenUnavailable,
   * ...) plus an optional `label` used in the card's protected-path notice.
   *
   * @param path - a file, directory, `~`-relative path, or glob pattern.
   * @param pathOptions - card and display options.
   * @param owner - the calling plugin's Cordis context, for lifetime binding.
   * @returns a disposer removing this exact rule.
   */
  function protectPath(path, pathOptions = {}, owner) {
    if (pathOptions !== undefined && pathOptions !== null
      && (typeof pathOptions !== 'object' || Array.isArray(pathOptions))) {
      warn('hitl.protectPath(): options must be an object')
    }
    const options = typeof pathOptions === 'object' && pathOptions !== null && !Array.isArray(pathOptions)
      ? pathOptions
      : {}
    const normalized = normalizePathRule({ ...options, path }, 'hitl.protectPath()')
    for (const warning of normalized.warnings) warn(warning)
    if (!normalized.ok) throw new TypeError(`dsh-hitl: unusable protected path ${String(path)}`)
    normalized.rule.source = 'api'
    fileRules.push(normalized.rule)
    const release = () => {
      const index = fileRules.indexOf(normalized.rule)
      if (index !== -1) fileRules.splice(index, 1)
    }
    if (owner !== undefined && owner !== null && typeof owner.effect === 'function') {
      try {
        owner.effect(() => release, `dsh-hitl: protected path ${normalized.rule.describe}`)
      } catch (error) {
        warn(`the protected path ${normalized.rule.describe} could not be tied to its owner: ${String(error)}`)
      }
    }
    return release
  }

  /** Remove every protected path rule carrying this exact path text; returns how many. */
  function unprotectPath(path) {
    if (typeof path !== 'string') return 0
    const target = path.trim()
    if (target === '') return 0
    const before = fileRules.length
    for (let index = fileRules.length - 1; index >= 0; index -= 1) {
      if (fileRules[index].path === target) fileRules.splice(index, 1)
    }
    return before - fileRules.length
  }

  /** Every protected path rule currently registered, oldest first. */
  function listPaths() {
    return fileRules.map(rule => ({
      path: rule.path,
      ...(rule.label === undefined ? {} : { label: rule.label }),
      title: rule.options.title,
      countdown: rule.options.countdown,
      rejectFeedback: rule.options.reject.feedback,
      modify: rule.options.modify.mode,
      whenUnavailable: rule.options.whenUnavailable,
      enabled: rule.options.enabled,
      source: rule.source ?? 'config',
    }))
  }

  const service = {
    protect,
    unprotect,
    protectPath,
    unprotectPath,
    listPaths,
    /** Every mount currently registered, newest last. */
    list: () => mounts.map(mount => ({
      matcher: mount.describe,
      layout: mount.options.layout,
      title: mount.options.title,
      countdown: mount.options.countdown,
      rejectFeedback: mount.options.reject.feedback,
      modify: mount.options.modify.mode,
      whenUnavailable: mount.options.whenUnavailable,
      /** Whether this mount's proposal needs the host to compute a field. */
      computed: hasComputed(mount.options),
    })),
    /** Every decision still waiting for a human, oldest first. */
    pending: () => registry.list().map(request => ({
      id: request.id,
      sessionId: request.sessionId,
      toolName: request.toolName,
      createdAt: request.createdAt,
    })),
  }

  const rowMounts = normalizeProtectList(options.protect, 'config.protect')
  for (const message of rowMounts.warnings) warn(message)
  mounts.push(...rowMounts.mounts)

  // ── the gate ───────────────────────────────────────────────────────────────

  function unavailable(exec, reason) {
    return {
      kind: 'deny',
      reason: capReason(`HITL: ${reason}, so tool ${JSON.stringify(exec.name)} did not run (fail-closed).`),
      info: FAILURES.unavailable,
    }
  }

  /** Wait for one human decision, or for the host to withdraw the request. */
  function waitForDecision(id, request, mount, exec) {
    return new Promise(resolve => {
      const signal = exec.signal
      // DSH 0.4.0 rechecks cancellation after async pre-execute gates and may
      // enter this gate already cancelled. A card or mobile question opened for
      // such a call could only ever settle as withdrawn, so skip both entirely.
      if (signal !== undefined && signal.aborted === true) {
        resolve({ decision: { kind: 'cancel' }, source: OUTCOMES.abort })
        return
      }
      const countdown = mount.options.countdown === null ? null : {
        remainingMs: mount.options.countdown.seconds * 1000,
        action: mount.options.countdown.action,
        freezeOnInteract: mount.options.countdown.freezeOnInteract,
      }
      resolvers.set(id, resolve)
      const opened = registry.open({ id, request, countdown })
      if (!opened.ok) {
        resolvers.delete(id)
        resolve({ decision: { kind: 'cancel' }, source: OUTCOMES.host })
        return
      }
      if (signal !== undefined && typeof signal.addEventListener === 'function') {
        const onAbort = () => { registry.abort(id) }
        signal.addEventListener('abort', onAbort, { once: true })
        cleanups.set(id, () => { signal.removeEventListener('abort', onAbort) })
      }
      // The open may have settled synchronously (a countdown of zero, a
      // listener registered by open). Never publish a request that is gone.
      if (!registry.has(id)) {
        resolve({ decision: { kind: 'cancel' }, source: OUTCOMES.host })
        return
      }
      broadcast(frameRequest(liveRequest(request)))
      startMobile(id, exec, request, mount)
    })
  }

  /**
   * Map one settled decision onto the pre-execution decision vocabulary.
   * @param exec - the pending call, for its name and call id.
   * @param request - the wire request the human decided on.
   * @param mount - the mount that gated the call.
   * @param settlement - `{ decision, source }` from the registry.
   * @returns the decision the tool registry applies.
   */
  function toPreToolDecision(exec, request, mount, settlement) {
    if (settlement.unavailable !== undefined) return unavailable(exec, settlement.unavailable)
    if (settlement.decision.kind === 'approve') return { kind: 'allow' }
    if (settlement.decision.kind === 'cancel') return { kind: 'cancel' }
    const revising = isRevision(settlement.decision)
    if (revising && mount.options.modify.mode === 'allow-and-inform' && settlement.source === OUTCOMES.user) {
      // The call is about to run with its original arguments; the edit rides
      // along as context on the result instead (see the post-execute listener).
      revisions.set(exec, { request, decision: settlement.decision })
      return { kind: 'allow' }
    }
    const info = settlement.source === OUTCOMES.timeout
      ? FAILURES.timeout
      : (revising ? FAILURES.revised : FAILURES.rejected)
    return {
      kind: 'deny',
      reason: capReason(describeDecision(request, settlement.decision, settlement.source)),
      info,
    }
  }

  /**
   * Collect a mount's computed fields for one call.
   *
   * If the resolution itself breaks, the proposal degrades to the call's own
   * arguments: a panel of raw parameters is still a decision the human can make,
   * while a denied call is not. A resolver that fails on its own degrades inside
   * `resolveFields` instead, into one field that says so.
   */
  async function resolutionFor(exec, mount) {
    try {
      return await resolveFields(exec, mount, { timeoutMs: mount.options.resolveTimeoutMs, warn })
    } catch (error) {
      warn(`the computed fields of tool ${JSON.stringify(exec.name)} could not be resolved: ${String(error)}`)
      return undefined
    }
  }

  /** The session working directory relative paths resolve against. */
  function sessionCwd(exec) {
    const agent = liveAgentFor(exec)
    const session = agent?.session
    try {
      const service = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
      if (service !== undefined && service !== null && typeof service.get === 'function' && session !== undefined) {
        const cwd = service.get(session)
        if (typeof cwd === 'string' && cwd !== '') return cwd
      }
    } catch {
      // Fall through to the session header and the process directory.
    }
    const headerCwd = session?.header?.cwd
    if (typeof headerCwd === 'string' && headerCwd !== '') return headerCwd
    if (typeof exec?.host?.cwd === 'string' && exec.host.cwd !== '') return exec.host.cwd
    return process.cwd()
  }

  /** Path rules that are active for this call. API-installed rules always run. */
  function activePathRules(exec) {
    if (fileRules.length === 0) return []
    return fileRules.filter(rule => (rule.source === 'api' || fileProtect.enabled)
      && mountApplies({ options: rule.options }, exec))
  }

  /** Inline-code rendering that survives a backtick in a path name. */
  function inlineCode(text) {
    return `\`${String(text).replaceAll('`', '\\`')}\``
  }

  /**
   * Build a synthetic mount for one protected-path hit. The notice field names
   * every matched target and its rule; the tool's own arguments (or the rule's
   * explicit field list) follow it, and a rule-level diff is kept as well.
   */
  function protectedMount(rule, exec, matches) {
    const notice = matches.map(match => {
      const label = match.rule.label === undefined ? '' : `**${match.rule.label}** `
      const shown = match.raw === match.absolute
        ? inlineCode(match.absolute)
        : `${inlineCode(match.raw)} → ${inlineCode(match.absolute)}`
      return `- ${label}（${inlineCode(match.rule.path)}）：${shown}`
    }).join('\n')
    const base = rule.options
    const paired = new Set()
    if (base.fields === undefined && base.diff !== undefined) {
      if (typeof base.diff.before === 'string') paired.add(base.diff.before)
      if (typeof base.diff.after === 'string') paired.add(base.diff.after)
    }
    const argSpecs = base.fields === undefined
      ? protectedFieldSpecs(exec, matches, { autoDiff: base.diff === undefined })
      : base.fields
    const specs = [
      {
        param: '(protected)',
        title: '受保护路径',
        render: 'markdown',
        editable: false,
        value: notice,
      },
      ...argSpecs.filter(spec => !paired.has(spec.param)),
    ]
    if (base.diff !== undefined) {
      specs.push({ param: 'diff', title: base.diff.title ?? 'diff', render: 'diff' })
    }
    const title = base.title
      ?? (rule.label === undefined ? '修改受保护文件前确认' : `修改「${rule.label}」前确认`)
    return {
      describe: `protected path ${rule.path}`,
      test: () => true,
      options: { ...base, title, fields: specs },
    }
  }

  /** Put one already-selected mount to a human and map the answer back. */
  async function gateWithMount(exec, mount) {
    const sessionId = exec.agent === undefined || exec.agent === null ? undefined : exec.agent.id
    if (typeof sessionId !== 'string' || sessionId === '') {
      warn(`tool ${JSON.stringify(exec.name)} is mounted on HITL but its call carries no agent to route a decision through`)
      return unavailable(exec, 'the call has no agent to route a decision through')
    }
    if (exec.signal?.aborted === true) return { kind: 'cancel' }
    if (clients.size === 0 && mount.options.whenUnavailable === 'reject' && !mobileEligible(exec)) {
      warn(`tool ${JSON.stringify(exec.name)} needs a human decision but no browser is connected`)
      return unavailable(exec, 'no browser is connected to decide')
    }
    const id = `hitl:${String(exec.callId ?? randomUUID())}`
    try {
      const request = buildRequest({
        execution: exec,
        mount,
        sessionId,
        id,
        resolution: await resolutionFor(exec, mount),
      })
      // The resolution may be async, and DSH 0.4.0 can cancel the call while it
      // runs. Do not open a card for a call that is already being withdrawn.
      if (exec.signal?.aborted === true) return { kind: 'cancel' }
      // Mark only once the panel is about to open: the fs intent fallback must
      // not add a second card for a call a human is already deciding.
      gatedExecutions.add(exec)
      const settlement = await waitForDecision(id, request, mount, exec)
      return toPreToolDecision(exec, request, mount, settlement)
    } catch (error) {
      warn(`tool ${JSON.stringify(exec.name)} could not be put to a human: ${String(error)}`)
      registry.abort(id)
      return unavailable(exec, 'the HITL panel failed to open')
    }
  }

  /** Ask about every protected path one call can mutate, if any. */
  async function gateForFileProtect(exec) {
    if (fileRules.length === 0) return undefined
    try {
      const cwd = sessionCwd(exec)
      const extracted = extractMutationPaths(exec, { cwd, bash: fileProtect.bash })
      if (extracted.remote) return undefined
      const activeRules = activePathRules(exec)
      if (activeRules.length === 0) return undefined
      const matched = matchFileProtect(activeRules, extracted.candidates, {
        cwd,
        ...(extracted.command === undefined ? {} : { command: extracted.command }),
      })
      if (matched === undefined) return undefined
      return await gateWithMount(exec, protectedMount(matched.rule, exec, matched.matches))
    } catch (error) {
      // This is a guard, not a sandbox. A failure in extraction or matching is
      // reported and leaves the normal call path unchanged rather than breaking
      // tools that never touched a protected path.
      warn(`file protection for tool ${JSON.stringify(exec.name)} could not be evaluated: ${String(error)}`)
      return undefined
    }
  }

  async function gate(exec, next) {
    let mount
    try {
      mount = matchMount(mounts, exec)
    } catch (error) {
      warn(`a mount matcher failed: ${String(error)}`)
      mount = undefined
    }
    if (mount !== undefined && mountApplies(mount, exec)) {
      const decision = await gateWithMount(exec, mount)
      // An approval is not a bypass: downstream pre-execute policy, guards and
      // approval still run. A human refusal short-circuits the whole chain.
      return decision.kind === 'allow' ? next() : decision
    }
    const pathDecision = await gateForFileProtect(exec)
    if (pathDecision === undefined) return next()
    return pathDecision.kind === 'allow' ? next() : pathDecision
  }

  ctx.on('tools/pre-execute', (exec, next) => gate(exec, next), { prepend: true })

  // ── filesystem-intent fallback ─────────────────────────────────────────────
  //
  // A tool with no useful pending presentation (or a plugin that drives
  // filesystem mutations through the fs intent waterfalls) still exposes the
  // resolved target before writing. The intent waterfalls are single-slot, so
  // this listener is prepended and calls next() first to keep the deployment's
  // own policy (for example the read-before-write guard) in the chain; it only
  // wraps that decision with a HITL card.

  function asFsExecution(actor, kind, absolute) {
    if (actor === null || typeof actor !== 'object') return undefined
    if (actor.agent === undefined || actor.agent === null) return undefined
    if (typeof actor.name === 'string' && actor.callId !== undefined) return actor
    return {
      name: `fs/${kind}`,
      callId: `fs:${kind}:${randomUUID()}`,
      arguments: { path: absolute },
      agent: actor.agent,
      ...(actor.signal === undefined ? {} : { signal: actor.signal }),
    }
  }

  function fsFailure(decision, kind, path) {
    if (decision.kind === 'deny') {
      const error = new Error(decision.reason)
      error.name = decision.info?.name ?? 'HitlDenied'
      if (decision.info?.code !== undefined) error.code = decision.info.code
      return error
    }
    const error = new Error(`HITL: the decision for the ${kind} of ${JSON.stringify(path)} was withdrawn before the user answered, so it did not run.`)
    error.name = 'HitlCancelled'
    error.code = 'HITL_CANCELLED'
    return error
  }

  function fileIntentGuard(kind) {
    return async (target, actor, next) => {
      const result = typeof next === 'function' ? await next() : undefined
      if (fileRules.length === 0 || shuttingDown) return result
      if (actor === null || actor === undefined || typeof actor !== 'object') return result
      if (actor.host !== undefined) return result
      if (gatedExecutions.has(actor)) return result
      const cwd = sessionCwd(actor)
      const displayPath = typeof target?.displayPath === 'string' && target.displayPath !== ''
        ? target.displayPath
        : undefined
      let absolute
      try {
        const service = typeof ctx.get === 'function' ? ctx.get('fs') : undefined
        if (service !== undefined && service !== null && typeof service.processPath === 'function') {
          absolute = service.processPath(target)
        }
      } catch {
        // Fall back to the display path below.
      }
      if (typeof absolute !== 'string' || absolute === '') absolute = displayPath
      if (typeof absolute !== 'string' || absolute === '') return result
      if (!isAbsolute(absolute)) absolute = resolvePath(cwd, absolute)
      const activeRules = activePathRules(actor)
      if (activeRules.length === 0) return result
      const matched = matchFileProtect(activeRules, [{ raw: displayPath ?? absolute, absolute }], { cwd })
      if (matched === undefined) return result
      const execution = asFsExecution(actor, kind, absolute)
      if (execution === undefined) {
        // Without an Agent/Session there is no channel to route a decision to.
        // The path guard reports only resolvable calls; it is not a sandbox.
        return result
      }
      gatedExecutions.add(actor)
      const decision = await gateWithMount(execution, protectedMount(matched.rule, execution, matched.matches))
      if (decision.kind === 'allow') return result
      throw fsFailure(decision, kind, displayPath ?? absolute)
    }
  }

  ctx.on('fs/write-intent', fileIntentGuard('write'), { prepend: true })
  ctx.on('fs/edit-intent', fileIntentGuard('edit'), { prepend: true })
  ctx.on('fs/delete-intent', fileIntentGuard('delete'), { prepend: true })

  // ── approved-with-edits context ────────────────────────────────────────────

  /**
   * Hand the user's revision to the model next to the result it approved, in
   * the `allow-and-inform` modify mode. Lookup is by the execution object, so a
   * call that never reaches this stage costs nothing but its own lifetime; the
   * delete keeps a second post-execute for the same execution from attaching
   * the same context twice.
   */
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    const revision = revisions.get(exec)
    if (revision === undefined) return decision
    revisions.delete(exec)
    const label = exec.callId === undefined ? String(exec.name) : String(exec.callId)
    try {
      const message = {
        id: randomUUID(),
        role: 'user',
        source: { kind: 'user' },
        content: [{ type: 'text', text: capReason(revisionContext(revision.request, revision.decision)) }],
      }
      return { ...decision, additionalContexts: [...(decision.additionalContexts ?? []), message] }
    } catch (error) {
      warn(`the revision context for ${label} was dropped: ${String(error)}`)
      return decision
    }
  })

  // ── transport ──────────────────────────────────────────────────────────────

  function authorized(req, queryToken) {
    const header = req.headers.authorization
    const bearer = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : undefined
    const presented = typeof queryToken === 'string' && queryToken !== '' ? queryToken : bearer
    if (typeof presented !== 'string' || presented === '') return false
    const candidate = Buffer.from(presented)
    let accepted = false
    for (const known of tokens) {
      const expected = Buffer.from(known)
      // Every candidate is compared, so timing does not reveal which token matched.
      if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) accepted = true
    }
    return accepted
  }

  function loopback(req) {
    const address = req.socket?.remoteAddress
    return typeof address === 'string' && LOOPBACK.has(address)
  }

  function sameOrigin(req) {
    const origin = req.headers.origin
    if (typeof origin !== 'string' || origin === '') return true
    const host = req.headers.host
    if (typeof host !== 'string' || host === '') return false
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }

  function sendJson(res, status, body) {
    const text = JSON.stringify(body)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
    })
    res.end(text)
  }

  function refuse(res, status, code, message) {
    sendJson(res, status, errorBody(code, message))
  }

  function openEvents(req, res, url) {
    if (!loopback(req) || !authorized(req, url.searchParams.get('token'))) {
      refuse(res, 401, ERROR_CODES.unauthorized, 'a valid decision token is required')
      return
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const client = { res, heartbeat: undefined }
    // A real frame, not an SSE comment: only a frame proves to the browser half
    // that this stream is still the live one, so its watchdog can tell a silent
    // orphaned stream from a healthy one.
    client.heartbeat = setInterval(() => {
      try {
        res.write(sseChunk(framePing()))
      } catch {
        dropClient(client)
      }
    }, HEARTBEAT_MS)
    if (typeof client.heartbeat?.unref === 'function') client.heartbeat.unref()
    clients.add(client)
    try {
      res.write(sseChunk(frameSnapshot(registry.list().map(liveRequest))))
    } catch (error) {
      warn(`the pending snapshot could not be written: ${String(error)}`)
      dropClient(client)
      return
    }
    req.on('close', () => { dropClient(client) })
    req.on('error', () => { dropClient(client) })
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      req.on('data', chunk => {
        size += chunk.length
        if (size > LIMITS.maxBodyBytes) {
          reject(new Error('payload too large'))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => { resolve(Buffer.concat(chunks).toString('utf8')) })
      req.on('error', reject)
    })
  }

  async function decide(req, res, url) {
    if (!loopback(req) || !authorized(req, url.searchParams.get('token')) || !sameOrigin(req)) {
      refuse(res, 401, ERROR_CODES.unauthorized, 'a valid decision token is required')
      return
    }
    const contentType = req.headers['content-type']
    if (typeof contentType !== 'string' || !contentType.includes('application/json')) {
      refuse(res, 400, ERROR_CODES.badPayload, 'content-type must be application/json')
      return
    }
    let raw
    try {
      raw = await readBody(req)
    } catch (error) {
      refuse(res, 413, ERROR_CODES.badPayload, error instanceof Error ? error.message : String(error))
      return
    }
    let payload
    try {
      payload = JSON.parse(raw === '' ? 'null' : raw)
    } catch {
      refuse(res, 400, ERROR_CODES.badPayload, 'the body must be JSON')
      return
    }
    const parsed = parseUplink(payload)
    if (!parsed.ok) {
      refuse(res, 400, parsed.code, parsed.message)
      return
    }
    const uplink = parsed.value
    if (uplink.type === 'hold') {
      const held = registry.hold(uplink.id, uplink.held)
      if (!held.ok) {
        refuse(res, held.code === ERROR_CODES.unknownRequest ? 404 : 409, held.code, 'that decision is no longer open')
        return
      }
      broadcast(frameHoldAck(uplink.id, held.held, held.expiresAt, registry.remaining(uplink.id)))
      sendJson(res, 200, {
        ...okBody(true),
        held: held.held,
        ...(held.expiresAt === undefined ? {} : { expiresAt: held.expiresAt }),
      })
      return
    }
    const settled = registry.settle(uplink.id, uplink.decision)
    if (!settled.accepted) {
      refuse(res, settled.code === ERROR_CODES.unknownRequest ? 404 : 409, settled.code, 'that decision is no longer open')
      return
    }
    sendJson(res, 200, okBody(true))
  }

  function handler(req, res) {
    let url
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
    } catch {
      refuse(res, 400, ERROR_CODES.badPayload, 'unreadable request target')
      return
    }
    if (url.pathname === `${endpoint}/events`) {
      if (req.method !== 'GET') {
        refuse(res, 405, ERROR_CODES.badPayload, 'the event stream is a GET route')
        return
      }
      openEvents(req, res, url)
      return
    }
    if (url.pathname === `${endpoint}/config`) {
      if (req.method !== 'GET' || !loopback(req) || !authorized(req, url.searchParams.get('token'))) {
        refuse(res, 401, ERROR_CODES.unauthorized, 'a valid decision token is required')
        return
      }
      // The plugin manager's configuration page reads this summary. It carries
      // the same effective protection data as /status, but unlike /status it is
      // authenticated with the per-process token so a remote browser page can
      // use it through the same transport as the decision panel.
      sendJson(res, 200, {
        ok: true,
        protecting: service.list(),
        fileProtect: {
          enabled: fileProtect.enabled,
          bash: fileProtect.bash,
          paths: service.listPaths(),
        },
        mobile: {
          enabled: mobile.enabled,
          format: mobile.format,
          service: userQuestionsService !== undefined,
        },
      })
      return
    }
    if (url.pathname === `${endpoint}/status`) {
      // Read-only troubleshooting surface: no token, no payload, loopback only.
      // It exists so a developer can answer "is a browser attached, what is
      // gated right now, and how many tokens did this process issue" without
      // reading logs or guessing.
      if (req.method !== 'GET' || !loopback(req)) {
        refuse(res, 401, ERROR_CODES.unauthorized, 'the status route is a loopback GET')
        return
      }
      sendJson(res, 200, {
        ok: true,
        clients: clients.size,
        tokens: tokens.size,
        protecting: service.list(),
        pending: service.pending().map(request => ({
          ...request,
          remainingMs: registry.remaining(request.id),
          held: registry.held(request.id),
        })),
        fileProtect: {
          enabled: fileProtect.enabled,
          bash: fileProtect.bash,
          paths: service.listPaths(),
        },
        mobile: {
          enabled: mobile.enabled,
          service: userQuestionsService !== undefined,
          active: [...mobileBridges.keys()],
          queued: [...mobileQueues.values()].reduce((count, queue) => count + queue.ids.length, 0),
          asks: mobileAsks,
          lastError: mobileLastError,
          ...(mobileLast === undefined ? {} : { last: mobileLast }),
        },
      })
      return
    }
    if (url.pathname === `${endpoint}/decide`) {
      if (req.method !== 'POST') {
        refuse(res, 405, ERROR_CODES.badPayload, 'decisions arrive on POST')
        return
      }
      void decide(req, res, url).catch((error) => {
        warn(`the decision route failed: ${String(error)}`)
        try {
          refuse(res, 500, ERROR_CODES.hostGone, 'the host could not accept that decision')
        } catch {
          /* the response is already gone */
        }
      })
      return
    }
    refuse(res, 404, ERROR_CODES.badPayload, 'unknown HITL route')
  }

  ctx.inject(['webServer'], webCtx => {
    webCtx.effect(
      // `auth: 'anonymous'` is deliberate. DSH 0.2.2-rc.2 made WebServer routes
      // require a browser session by default; this channel authenticates itself
      // instead (a random per-process decision token on /events and /decide, and
      // loopback-only on every route — see README §7), so it must not be gated on
      // an auth provider that a deployment may not have mounted.
      () => webCtx.webServer.register({ kind: 'prefix', path: endpoint, handler, auth: 'anonymous' }),
      'dsh-hitl: decision transport',
    )
  })

  ctx.on('webserver/index-inject', table => {
    table.push({ kind: 'global', name: GLOBAL_KEY, value: { token, endpoint } })
  })

  // ── lifetime ───────────────────────────────────────────────────────────────

  ctx.effect(() => {
    const disposers = [ctx.provide('hitl', service)]
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose()
        } catch (error) {
          warn(`service disposal failed: ${String(error)}`)
        }
      }
    }
  }, 'dsh-hitl: hitl service')

  ctx.effect(() => () => {
    shuttingDown = true
    for (const bridge of [...mobileBridges.values()]) {
      try {
        bridge.controller.abort()
      } catch {
        /* already aborted */
      }
    }
    mobileBridges.clear()
    mobileRequests.clear()
    mobileQueues.clear()
    unavailableReasons.clear()
    registry.drain(OUTCOMES.host)
    // End, do not merely forget: a reload leaves each open socket owned by a
    // dead closure, and a browser cannot see that. Closing it makes the browser
    // reconnect to the next instance instead of waiting on a silent stream.
    for (const client of [...clients]) {
      dropClient(client)
      try {
        client.res.end()
      } catch {
        /* the socket is already gone */
      }
    }
    for (const cleanup of cleanups.values()) {
      try {
        cleanup()
      } catch {
        /* listeners are already being removed with the fiber */
      }
    }
    mounts.length = 0
    fileRules.length = 0
    // `revisions` is a WeakMap: shutdown has nothing to clear, and a call that
    // never came back takes its own entry with it.
    resolvers.clear()
    cleanups.clear()
  }, 'dsh-hitl: shutdown')
}
