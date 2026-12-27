# Advanced usage and troubleshooting

This is the detailed companion to the [README](../README.md): panel behaviour, subagents, mobile, security, known limitations and troubleshooting.

## 6. Panel behaviour

- **Where it lands**: the composer seat of the Session — the same place DSH's own approval and question panels use, which is where "the agent is stuck waiting for you" already lives.
- **Collapse**: the hide/show control beside the title folds **the whole proposal** away, leaving the title, the countdown, and the decision buttons (the glyph follows the direction it will move: ∨ when expanded, ∧ when collapsed), so the panel never hides the conversation above it. The preference is **remembered**: collapse once and later requests start collapsed. Pressing 【Reject】 while collapsed on a mount with a feedback box expands the panel first and focuses the box, so your words are never lost.
- **Priority**: a HITL decision outranks the approval and question panels; when one Session has several pending decisions, **the earliest is shown**, and the panel notes "N more waiting" in the corner.
- **Countdown**: it sits **at the left of the action row** (the same row as 【Reject】【Approve】, pushed fully left) as a **deliberate chip** rather than faint grey text: solid and bold with tabular figures normally, warning colour with a slight pulse under ten seconds (honouring `prefers-reduced-motion`), muted while paused, error-coloured with "timed out; the host is settling it" past zero. Buttons disable at zero, the panel lingers about five seconds with the "settled by the timeout policy" note, and only then closes.
- **The countdown is always the host's number**: every frame (a new request, a reconnect snapshot, a resend after a client hot-reload) carries the remainder the host computes **at that moment** (the host half's `liveRequest()` projection plus a client that re-bases its clock on every delivery). Refreshing the page, switching tabs, or hot-reloading therefore cannot make the countdown "jump back to full", and "the panel says ten seconds left while the host already timed out" cannot happen.
- **Interacting pauses it**: focusing or editing any input asks the host to **freeze the countdown**, and only shows "paused while you edit" once the host agrees — the label agrees with the host's clock and the remainder really stops. Blurring resumes it, bounded by `holdGraceMs` (5 minutes by default). After a reconnect the host's snapshot carries `countdown.held`, so a refresh cannot leave the panel pretending to be paused.
- **Markdown fields**: they **open on the rendered preview** (a decision panel is read before it is edited; the source is second-class information), with `preview / edit / side by side` views. The renderer is a controlled subset written into this plugin (GFM tables with column alignment, task lists, headings, lists, quotes, fenced code, inline code, bold/italic, strikethrough, links, autolinks, images, rules, paragraphs) and inline code follows the host's markdown tokens (`--dsw-alias-markdown-inline-code`, `--ds-font-family-code`). **Text is escaped before any tag is emitted**, so HTML in the source stays text, and link/image targets such as `javascript:` are dropped.
- **The field header states what the control can do right now**: the small label beside a field title reads "editable / read-only" and comes from **the same predicate the render area uses** (`isFieldEditable`) — a field may claim `editable: true`, but while the panel is submitting, settled, or expired the render area is already a read-only block and the label says "read-only" with it. "Labelled editable but impossible to click" cannot happen.
- **Read-only fields**: a field with `editable: false` **never** renders as an input — `text` becomes a block, and `markdown` keeps `preview / side by side` with **no edit tab**, labelled "read-only". The source pane in side-by-side mode is a **selectable, copyable block**, not a `disabled` input: text inside a disabled field can be neither selected nor copied in a browser, which would display content while refusing to hand it over.
- **Inputs grow with their content**: a single line occupies one line of height, the box grows as you type, and past 320px it scrolls internally instead of filling the panel with blank space. The growth happens **before paint** (a layout effect); doing it after would expose one frame of a one-line box, shrink the proposal area, and let the browser clamp the scroll position back to the top.
- **Switching views keeps your place**: 【Edit】/【Preview】/【Side by side】 share one **source-line anchor** — recorded before the switch and restored before paint in every visible pane, together with the proposal's outer scroll position — so a long proposal does not jump back to the top. **Side by side scrolls together**: scrolling either pane moves the other to the same source line, using each rendered block's `data-line` (and a layout mirror for wrapped source lines).
- **Diff fields**: read-only, two panes, aligned line numbers, with `--dsw-alias-code-diff-added` / `-deleted` colouring. When either side exceeds 2000 lines the panel stops aligning and shows both texts side by side with a note.
- **Several windows**: every open tab receives the same request; **the first decision wins**, and the other tabs drop the panel when the settled frame arrives.
- **Refresh / reconnect**: the host sends one snapshot on reconnect, so pending decisions come back and nothing is lost.
- **Styling**: only DSH theme tokens (`--dsw-alias-*`), so it follows light and dark themes; the panel carries an error boundary and degrades to one line of text instead of blanking the composer.

### 6.1 Where a subagent call lands

A tool called by a subagent **is gated too** (in-process subagents, see the table below), but that call happens inside a **child Session**, and a pending decision in DSH is owned **per Session**: a panel only takes over the composer of the Session you are looking at. The plugin therefore files every request **twice**:

| Filing | What it buys |
|---|---|
| The Session that made the call | Open that subagent's conversation (the subagent card in the transcript → open the child Session) and the panel is there |
| **The Session you are looking at** | Wherever you are, the panel appears in the composer in front of you, labelled 「from subagent Session 4e05464d5b7d」 with an 【Open that Session】 button |

- Both filings are **one request**: deciding in either place settles the one call, first answer wins, and the panel's "N more waiting" counts every pending request.
- Switch Sessions and the follow-along filing moves with you (the client subscribes to the host's main-view binding source); no page refresh needed.
- Why this is necessary: the status dot on a session row only knows the built-in kinds `approval / plan-review / question`, and this plugin's `kind: 'hitl'` is not one of them — so **the child Session's row shows no dot at all**. Without the follow-along filing, a subagent's gated call would silently wait until its countdown ends.

**Does it trigger?** (measured once on a local profile)

| Subagent backend | Gated? | Why |
|---|---|---|
| `spawn` / `fork` (in-process, `subagent-in-process-driver`) | **yes** | The child is another agent in the same process and the tool pipeline is the same one; this plugin's listener carries no agent scope tag, and `scopeTarget` admits untagged listeners for every key |
| `dsh-sdk` / `acp` / `claude-code` / `codex` (out of process) | **no** | Their tool calls happen in **another process** and never pass DSH's `tools/pre-execute`; only the `subagent` **call itself** can be gated |

**What happens after it triggers**: the subagent's call stops at the gate (its turn stalls), the parent's `subagent` call is waiting on the child, and **the whole conversation stalls with it** — what you see on screen may just be "the subagent is still running". You can answer in the panel while you wait; on timeout the mount's `countdown.action` settles it and the child receives a tool error shaped like

```
Error: HITL: no human decision arrived within 75s, so tool "glob" did not run. Tell the user this call timed out and wait for an explicit instruction before running it.
```

(with `error: {name:'HitlTimeout', code:'HITL_TIMEOUT'}` on the event), after which the child decides whether to report or retry. **Give any mount a subagent might call a `countdown`**: without one it waits forever, and nobody is there to click for the child.

### 6.2 Frame-level fallback notice (`shell.overlay`)

The composer seat is not the same thing as "visible": with no Session selected, with another main panel (the plugins page) on screen, with a higher-precedence shipped panel holding the composer, **or covered by a full-viewport modal** (the settings dialog is one — a `body` portal at `z-index:1000` that leaves the conversation and its composer **mounted behind it**) — each of those needs another landing spot. So the plugin registers one more **root-scoped overlay** (`dsh-hitl.notice` in `shell.overlay`, registered additively, replacing nothing):

- It appears when there is a decidable request **and** (there is no composer seat **or** the seat's panel can no longer be reached). "Cannot be reached" is **measured by the panel itself once a second** with a hit test (`document.elementFromPoint` landing outside the panel = covered, clipped, or scrolled out of view) rather than guessed from Session state; the moment the panel is really in front of you, the notice yields — the two never show the same request twice.
- **Visible even when covered**: the notice promotes itself to the browser's **top layer** with `popover="manual"` + `showPopover()`, so even a `z-index:1000` modal cannot hide it (where the API is missing it degrades to fixed positioning inside the shell overlay, and a modal can cover it again).
- It shows the count, the tool name, the source (this Session / a subagent Session) and the host's countdown; at most three rows, the rest folded into "N more".
- It offers the two decisions that need no editing — 【Approve】【Reject】 — plus 【Open that Session】. Modify and reject-with-a-reason stay in the Session panel.
- It wraps itself in an error boundary and **renders null** on failure: a surface painted over the whole frame must be able to disappear, not leave an empty box behind.

### 6.3 Interface language

The panel follows the **application's current language** — not the mounting plugin's, and not a hard-coded Chinese:

- **Where the language comes from**: first the user's choice in Settings → General → Language (persisted in DSH settings, so it survives a different browser); with no choice, the browser decides — the first tag in `navigator.languages` that matches a **registered** language (an exact id first, then the primary subtag, so `zh-CN`, `zh-TW`, and `zh-Hans` all resolve to `zh`); with no match, **English** (DSH's `FALLBACK_LOCALE`, on the grounds that a reader who named no registered language is the least likely to read Chinese). In short: **a Chinese browser gets a Chinese panel; every other language (Japanese, German, French, …) gets English.**
- **Per-key fallback chain**: the active language's dictionary → each language's declared `fallback` (language packs) → `en` → the shared namespace → and only then **the key itself**. This plugin's `zh` and `en` dictionaries carry **identical key sets** (locked by a test), so a key can never leak; even with a third language pack installed (a Japanese UI, say), this plugin's copy lands on **English** rather than printing `label.countdown`.
- **Switching language takes effect immediately**, no page refresh (the slot locale binding and dictionary registration both advance the revision, and rendered seats re-read their copy).
- **The plugin list's name and description** travel a different DSH path: `locale/<language>.json` inside the package, shaped `{"meta":{"title":…,"description":…}}`, with `./locale/*.json` in `exports` and `locale` in `files`. Miss any of those and the card title silently falls back to the package name `dsh-hitl` (a test in this repository watches for exactly that).
- **What is never localized**: `protect()`'s `title`, its `labels`, and every field `title`/`description` (that is the mounting plugin's own copy), the tool name, and the **raw argument values** in a proposal. Bilingual titles would have to be passed as separate strings per language by the mounting plugin.
- **Host-half text aimed at the model is always English** (rejection reasons, timeout notices, revision notes), matching every other DSH pre-execution policy — it enters the model's context, not a human's interface.

### 6.4 Mobile / IM approvals through the official question seam

When DSH's official `userQuestions` service is present, every pending request is also issued as a normal `user-questions/request` question; no platform-specific code lives in this plugin.

- **One compact card**: `mobile.format` selects the wire text. The default `plain` flattens the markdown subset to plain text for platforms that cannot render it; `markdown` keeps a controlled Markdown rendering (headings, emphasis, lists, tables, inline code, fenced code blocks, links) for adapters such as QQ that send the question as a Markdown message. HTML tags are stripped and unsafe link targets are reduced to their label. A diff is summarized as `change path (+N -M)` plus changed lines, and the whole message is bounded (`mobile.maxChars` / `maxLines`, default 600 / 12). A truncated card ends with `…` and adds the 【Show full text】 option (`mobile.labels.full`); choosing it asks the same request again with the expanded budget (`expandedMaxChars` / `expandedMaxLines`). Inline buttons still depend on the adapter/platform (QQ group chats may fall back to numbered replies).
- **Actions**: the options are 【Approve】 and 【Reject】 (mount `buttons` override the labels; adjacent values fall back to `mobile.labels`). Picking one settles the same pending request exactly as the web panel does; a free-text reply becomes rejection feedback for the model. Modify remains a web-panel action.
- **Any adapter answers**: the question carries the requesting Session's agent; whichever adapter owns that Session's bound chat (QQ bot, Lark/Feishu adapter, ...) delivers it with its own inline buttons and returns the official answer. This plugin stores no chat id and no platform name.
- **One per Session**: when several requests wait on one Session, the oldest gets the mobile question first; the next is sent after the first settles. The web panel still shows the queue.
- **Settling across surfaces**: a web answer aborts the official question (the adapter withdraws or ignores its card); a mobile answer settles the HITL request and the web panel closes. Since DSH `0.4.0`, dismissing an official question without a tool-call ID rejects it with `ASK_CANCELLED`; HITL treats that as a normal dismissal rather than an error and keeps its own card waiting for a browser/mobile answer or the countdown. Countdown, hold and timeout policy remain the HITL host's single timer, and the question's `signal` follows request settlement.
- **Fail-closed unchanged**: `whenUnavailable: reject` now rejects only when **no** decision surface can answer (no connected browser and no mobile answerer). If the official question call fails before an answerer accepts it and no browser is connected, the call is rejected as `HITL_UNAVAILABLE`.
- **Subagent requests**: the official `userQuestions.ask` refuses subagent callers, so subagent-origin HITL requests stay on the web panel; without the `userQuestions` service the bridge is simply absent.

---

## 7. Security model and fail-closed

- Panel and host talk over **this plugin's own same-origin HTTP channel**: `GET <endpoint>/events` (SSE downlink, delivering a snapshot on connect) + `POST <endpoint>/decide` (JSON uplink). The plugin settings page also reads `GET <endpoint>/config` for the live protection summary. The default `endpoint` is `/dsh-hitl`.
- The channel is protected by **one random token per process**, delivered through DSH's structured index-injection row (`webserver/index-inject`, `{kind:'global'}`) into the page's `window.__DSH_HITL__`; it is never logged and never written to disk.
- The server also checks that the request comes from a loopback address, that a POST carries `content-type: application/json` and (when present) an `Origin` matching the Host, that the body stays under 256 KiB, and compares tokens with `timingSafeEqual`. Those checks stop *other web pages on the machine* (CSRF / DNS rebinding), not local processes — a local process can read `~/.dsh` anyway.
- **With no decision surface connected the default is fail-closed**: a tool mounted behind HITL is rejected when there is no connected browser **and** no mobile answerer, and the model sees `Error: HITL: no browser or mobile answerer is connected to decide, so tool "x" did not run (fail-closed).` Set `whenUnavailable` to `wait` if it should wait forever in unattended runs instead.
- In a composition with no Web service at all (headless/TUI) the plugin **stays active and keeps gating** — "no UI, therefore no gate" is not this plugin's semantics.

### 7.1 The security boundary: what HITL stops and what it cannot

- **It stops a call from *starting*; it does not stop the world.** If a tool has already produced a side effect inside its own
  execution layer (a concurrent race, an asynchronous write, a request already sent), a rejection prevents "next", never "already" —
  **HITL is neither a transaction nor a sandbox**.
- So how safe you actually are depends on two things: **① how dangerous the operations your matcher covers are; ② whether the tool
  puts its irreversible step last.** Mounting `bash` / `write` / `edit` — tools that are dangerous the moment they start — is the
  right use. If a tool only reveals its risk halfway through, HITL can only help you decide whether to begin.
- **A human's approval is not a privilege escalation**: the sandbox, guards, hooks and approval still run afterwards (§8); and the
  reverse holds too — another pre-execution policy can refuse *before* this plugin is even asked. That was measured once:
  `fs-observation-policy` stopped a call before the human pressed 【Approve】, so no HITL panel ever appeared (§8).
- **`whenUnavailable: wait` is fail-open**: with no decision surface connected the call simply waits, and without a `countdown` it waits until
  its Session ends. Use the fail-closed default (`reject`) when an unattended run must not stall, or pair `wait` with a `countdown`
  (the host warns at mount time when you do not).
- **The local trust boundary**: the decision channel, `/config` and `/status` answer loopback addresses only; `/config` also requires the page token. Any process on this machine can
  read `/status`, which carries the **mount list** and, per pending decision, the **tool name / Session id / remaining milliseconds /
  hold state** — **no tool arguments and no token**. To size that hole precisely: a local process can already read the session logs
  under `~/.dsh/sessions/**`, which do contain every tool argument, so `/status` exposes a strictly smaller subset of what is already
  readable locally. The hole is deliberate: without it, "what is HITL holding right now?" could only be answered by opening the page.

---

## 8. Relationship to other pre-execution policies

- This plugin listens on `tools/pre-execute` with `prepend: true`, i.e. **ask the human first**; once the human agrees, the sandbox, guards, hooks, approval, and every other policy still run afterwards. **A human's approval is not a privilege escalation.**
- So "the human approved but the sandbox or a guard still refused" is by design, not a bug.
- **The reverse holds too**: another pre-execution policy can refuse **before** this plugin is ever asked, in which case no HITL panel
  appears at all — so "it ran (or failed) without asking me" is a question for the other policies first. Measured once:
  `fs-observation-policy` demands a re-read before overwriting a deleted file, and it stopped a call both *after* the human pressed
  【Approve】 (the panel had appeared as usual) and, in another round, *before* this plugin was reached (no panel at all).
- This plugin only asks before execution: it never rewrites a tool's arguments and never rewrites a tool's result.

---

## 9. Known limitations

- **Tool arguments cannot be rewritten** (see §5), so 【Modify】 defaults to "refuse and hand the edit back".
- **HITL is not a side-effect boundary** (see §7.1): it stops a call from starting and cannot roll back a side effect that already happened; how much it protects you depends on the matcher and on the tool's own design.
- **`fileProtect` is not a sandbox either** (see §4): it only knows paths exposed by `presentCall`, path arguments, the shell-command heuristic and fs intents; plugins that bypass those channels, commands that assemble paths from variables, and calls on another execution host are out of scope. It protects mutations, not reads, by default.
- **Mount copy is not localized**: `title` / `labels` / field titles are strings the mounting plugin supplies; this plugin does not translate them and does not accept a `{zh, en}` map (see §6.3).
- **No session audit event**: DSH does not let a plugin append new event types, so the decision trail lives only in the tool result (and, under `allow-and-inform`, in one user message).
- **The rich panel is Web-only**: IM/QQ/Lark adapters receive a compact plain-text question through DSH's official `user-questions/request` seam (approve, reject, full text and free-text rejection reasons); modifying fields and side-by-side markdown editing still need the Web panel. Subagent-origin requests are not pushed to mobile because the official question service refuses subagent callers.
- **Only a same-origin Web deployment** (page and plugin routes on the same `dsh web` address); the Desktop worker form is unverified.
- The user message under `allow-and-inform` is built by hand in the shape of `createUserMessage` (`{id, role:'user', source:{kind:'user'}, content}`), because a plain-JS plugin cannot import host factories.
- The panel registers no global shortcuts (so it never steals the host's Enter/Esc); click the buttons.
- **Out-of-process subagents are outside this plugin's reach** (see §6.1): tool calls inside the `dsh-sdk` / `acp` / `claude-code` / `codex` backends never pass `tools/pre-execute`; only the `subagent` call itself can be gated.
- **The frame-level notice is not the full panel**: it offers 【Approve】/【Reject】 only (without a reason); modify and reject-with-a-reason need the Session panel.
- **A subagent request makes the parent wait too**: nothing this plugin can change — the parent is waiting for the child, and the child is waiting for your decision.

---

## 10. Troubleshooting

| Symptom | Cause / what to do |
|---|---|
| The tool is rejected outright with `no browser ... connected to decide` | The page is not on the decision channel and no mobile adapter answered the official question: **refresh the page once** after installing, or enable the intent/IM adapter for that Session; confirm the browser console shows no 401 |
| The panel never appears and the tool just hangs | The request belongs to a Session you are not looking at. The plugin also files it under the Session you *are* looking at (§6.1), so this should not happen; if it does, look for the frame-level notice (§6.2) or switch to the asking Session |
| A subagent's call is left hanging, or a subagent stalls the whole conversation | Expected: an in-process subagent's call really is gated, and the parent waits with it (§6.1). Give it a `countdown`, or answer in the panel/notice |
| A tool inside an out-of-process subagent is not gated at all | Expected (§6.1): those tools run in another process and never pass `tools/pre-execute` |
| No dot on the child Session's sidebar row | Expected: DSH's row status dot is a compile-time closed set (`approval/plan-review/question`) and this plugin's `kind: 'hitl'` is not in it. Use the composer panel or the frame-level notice |
| `countdown` seems to do nothing | Check that `seconds` is a positive integer and `action` is one of the three values; an invalid config logs a `dsh-hitl:` warning on the host and degrades to "no deadline" |
| A config change does nothing | A patch replaces the **whole config** of the row it overrides; confirm the `id: hitl` row still carries every key |
| The plugin is installed but the host half never starts | Check dsh's stderr: a row that fails to load does not exit dsh, and the log carries `dsh-hitl: ...` or the row id |
| Behaviour does not change after upgrading the plugin | Replacing an installed package needs **a dsh restart** (the plugin manager does not swap a new version in place) |
| Behaviour does not change after editing plugin code | The **browser half** (`client.js`) is picked up by client hot-reload; the **host half** (`index.js`, `lib/`) sits behind Node's ESM module cache, so `disable → enable` on that row does **not** reload the code — **restart dsh** |
| File protection does not fire | Check `fileProtect` in `/status`: is `enabled` on, do `paths` list the rule, and is `source` `config` or `api`? Then confirm the call is a mutation rather than a read; a shell command that assembles paths from variables, a plugin doing direct file I/O without fs intents, or a call on another execution host can be outside the local path match |
| See the host state at a glance | `curl -s http://127.0.0.1:3081/dsh-hitl/status` (loopback only, no token, read-only): connected browsers, tokens issued by this process, mounted tools, `fileProtect` (`enabled`, `bash`, `paths`), the pending list with live remaining milliseconds and hold state, and the mobile bridge state (`enabled`, `service`, `active`, `queued`, `asks`, `lastError`). It carries no token and no tool arguments |

Host-half diagnostics all carry the `dsh-hitl:` prefix (invalid mounts, dropped connections, refused channel requests).

---

