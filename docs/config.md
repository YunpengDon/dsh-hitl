# Configuration and API reference

This is the detailed companion to the [README](../README.md): post-install configuration, the service API, every mount option and decision semantics.

## 2. Thirty-second start

### 2.1 Option 1: through configuration (the target tool keeps its code)

`cordis.patch.yml`:

```yaml
- id: hitl
  name: 'dsh-hitl'
  config:
    protect:
      - tool: bash                      # tool name; patterns like 'mcp__*' work too
        title: Confirm before running    # panel title (bold, wraps)
        countdown: { seconds: 30, action: reject }
        reject: { feedback: true }      # show the feedback box on reject
    mobile:                              # optional: mobile / IM question bridge
      enabled: true
      format: markdown                   # plain (default) | markdown; QQ renders rich Markdown
      maxChars: 600                      # compact plain-text budget
      maxLines: 12
      expandedMaxChars: 4000             # budget after 【Show full text】
      expandedMaxLines: 200
      labels: { approve: Approve, reject: Reject, full: Show full text }
    fileProtect:                         # optional: protect files/directories/globs (mutations only)
      enabled: true
      bash: true                         # false = do not scan shell commands
      paths:
        - path: ~/notes/**               # file, directory, or glob; a directory covers its whole subtree
          label: My notes                # name shown in the card's protected-path notice
          title: Confirm before editing notes
          countdown: { seconds: 120, action: reject }
          reject: { feedback: true }
```

> A patch that overrides a row replaces its **whole config**: restate every key you still want.

### 2.2 Option 2: mount HITL from the target plugin's own code

```js
export const name = 'my-plugin'
export const inject = ['hitl']            // wait for the hitl service before applying

export function apply(ctx) {
  // Passing your own ctx as the third argument binds the mount to this plugin's lifetime
  ctx.hitl.protect('bash', {
    title: 'Run this command?',
    countdown: { seconds: 30, action: 'reject' },
    reject: { feedback: true },
  }, ctx)

  ctx.hitl.protect(['write', 'edit'], {   // arrays, globs, RegExp, and predicates all work
    title: 'Confirm before editing',
    diff: { path: 'file_path', before: 'old_string', after: 'new_string' },  // folded into a side-by-side diff
    countdown: null,                     // no countdown = wait forever (still cancellable)
  }, ctx)
}
```

> **`owner` decides whose account this mount's revocation is filed under.** It is the calling plugin's Cordis context — normally the `ctx` your `apply` received: pass it and `hitl` files the mount's release on the calling plugin's fiber, so the mount is removed automatically when that plugin is unloaded, disabled, or reloaded. The mount itself is state owned by the `hitl` plugin, not by yours — so without an owner the disposer `protect()` returns is the only way to unbind, and "return a function from `apply`" is **not** a lifetime: it was measured that the mount outlives the unloaded plugin row, leaving that tool blocked forever. The equivalent explicit form is to wrap it in your own effect: `ctx.effect(() => ctx.hitl.protect('bash', {...}), 'my-plugin: hitl mount')`. If a mount does linger, look at `ctx.hitl.list()` and clear it with `ctx.hitl.unprotect('bash')`, or toggle the `hitl` row off and on in the plugins page (which rebuilds the plugin's state).

### 2.3 Service API

| Member | Purpose |
|---|---|
| `protect(matcher, options?, owner?)` | Mount one tool; returns a disposer. Pass the caller's own ctx as `owner` to file this mount's unbinding under that plugin's lifetime: the mount is removed automatically when the caller is unloaded, disabled, or reloaded. Omit it and the mount outlives its caller |
| `unprotect(matcher)` | Remove the mounts a matcher describes; returns how many were removed |
| `protectPath(path, options?, owner?)` | Protect one file, directory, or glob; `options` accepts the mount options plus `label`. Returns a disposer; `owner` has the same lifetime meaning as in `protect()` |
| `unprotectPath(path)` | Remove protected-path rules carrying this exact path text; returns how many were removed |
| `listPaths()` | Every current protected-path rule (diagnostics) |
| `list()` | Every current mount (diagnostics) |
| `pending()` | Every request currently waiting for a human (diagnostics) |

> `owner` is optional in the signature because there is a second entry point: the rows in `config.protect` belong to the `hitl` plugin itself (they are cleared when that row unloads) and need no owner. On the `ctx.hitl.protect()` API, however, it is required in practice — omitting it is not a legal simplification but a trap.

`matcher`: a tool name / a glob string containing `*` / a `RegExp` / an array of those / `(exec) => boolean`.
When one tool is mounted several times, **the most recent mount wins** (the config row registers first and plugins later — so a plugin can override the config).

---

## 3. Default proposal rules

Without `fields`, the proposal is **every parameter of this call**:

- field title = the parameter key (or the schema's `title` when the tool schema provides one);
- field value = the parameter value, **rendered as a markdown input in every case** (non-string values arrive as pretty-printed JSON text);
- editability: `markdown` / `text` are editable by default; `diff` / `json` / `hidden` are always read-only;
- when the arguments are an empty or non-object value (a single scalar parameter, say), the panel shows one read-only `(arguments)` field;
- the panel title defaults to `Confirm how <toolName> runs` (and follows the interface language).

---

## 4. Mount options (`protect()`'s second argument / each entry of the config row)

| Key | Type | Default | Purpose |
|---|---|---|---|
| `tool` / `matcher` | string \| RegExp \| array \| function | required | The tools to protect |
| `title` | string | see §3 | Panel title (bold, wraps) |
| `layout` | `stacked` \| `split` | `stacked` | Proposal layout: stacked vertically / side by side |
| `labels` | string[] | `[]` | Panel-level labels (zero or more) |
| `buttons` | `{approve?, modify?, reject?}` | follows the language | Button copy overrides |
| `fields` | `FieldSpec[]` | all parameters | Which parameters to show, and how |
| `diff` | `{path?, before, after}` | none | Fold two parameters into one read-only side-by-side diff |
| `countdown` | `{seconds, action, freezeOnInteract?}` \| `null` \| `false` | `null` | Countdown and timeout behaviour; `null`/`false` = no deadline |
| `reject.feedback` | boolean | `false` | Whether to show the rejection feedback box |
| `reject.feedbackPrompt` | string | built-in copy | Feedback box placeholder |
| `reject.requireFeedback` | boolean | `false` | Feedback is required (an empty box is refused with a hint) |
| `modify.mode` | `revise-request` \| `allow-and-inform` | `revise-request` | What 【Modify】 means after an edit; see §5 |
| `whenUnavailable` | `reject` \| `wait` | `reject` | Behaviour with no decision surface (no connected browser and no mobile answerer): `reject` = fail-closed; `wait` = wait indefinitely, so **pair it with a `countdown`** or that call hangs until its Session ends (the host warns at mount time); see §7.1 |
| `enabled` | boolean \| `(exec) => boolean` | `true` | Turn a mount off temporarily / make it conditional |
| `maxFieldChars` | number | `20000` | Per-field render cap; longer values are truncated with a note |
| `resolveTimeoutMs` | number | `5000` | Bound on resolving one **computed** field; a timeout or a throw fails that field alone, never the call |

### File protection (`fileProtect`)

`protect` gates **tool names**; `fileProtect` gates **paths**. Both share the same pending panel, countdown, reject feedback, modify semantics, mobile bridge and fail-closed policy: whenever a call would mutate a file under a protected path, a decision card appears.

```yaml
- id: hitl
  config:
    fileProtect:
      enabled: true                    # omitted: on whenever a fileProtect object is present
      bash: true                       # false = skip shell command scanning
      paths:
        - path: /home/me/notes         # a directory protects its whole subtree
          label: My notes
          title: Confirm before editing notes
          countdown: { seconds: 120, action: reject }
          reject: { feedback: true }
        - path: ~/secrets/*.env        # ~ / ~/, paths relative to the Session cwd, and globs work
          whenUnavailable: wait
          countdown: { seconds: 300, action: reject }
```

Each `paths` entry is either a path string or an object: `path` is required, `label` names the protection in the card's notice, and every other key (`title` / `layout` / `labels` / `buttons` / `fields` / `diff` / `countdown` / `reject` / `modify` / `whenUnavailable` / `enabled` / `maxFieldChars` / `resolveTimeoutMs`) means exactly what it means in §4. The default title is `Confirm before modifying a protected file`; with a `label` it is `Confirm before editing「<label>」`. The card starts with one read-only **protected paths** notice naming every matched rule and path.

By default the card is a **read-only confirmation card**: every field is read-only and it offers approve / reject (plus reject feedback). File changes are usually large edits, so editing one field inside the card is of limited value; rejecting and continuing the conversation with the Agent is the more natural way to revise.

- **shell (`bash` / `pwsh` / ...)**: `command` is shown read-only; `description` is explanatory metadata and is hidden by default; `workdir`, `run_in_background` and other metadata are read-only.
- **Known file tools (`write` / `edit` / `apply_patch` / `str_replace_editor`)**: a path field already named in the protected-paths notice is hidden, and an unmatched path stays read-only; a literal edit (`edit` / `str_replace_editor`) shows only a read-only **change preview** diff (old → new), without separate old/new text fields; `write`'s `content` and `apply_patch`'s patch text are read-only previews.
- **Unknown tools**: every argument is read-only by default.

If a path rule really wants fields editable in the card, it can supply an explicit `fields` list; an explicit `fields` list overrides the defaults above while the protected-paths notice is still shown. Even then, the default `modify.mode: revise-request` does not run the tool on 【Modify】: it hands the revision back to the Agent to re-issue the call (see §5).

What is matched and gated:

- **Mutations only, not reads**: a `presentCall` result counts as a mutation when its `card` is `diff`, or its `generic` `kind` is `edit` / `delete` / `move`; `read` and `search` cards are ignored. For a custom tool with no usable presenter, the fallback is a mutation verb in the tool name (`write` / `edit` / `delete` / `move` / `patch` / `replace` / `create` / ...) plus path-like arguments (`path` / `file_path` / `target` / `source` / `destination` / ...).
- **Path rules**: a file path matches exactly; a directory or non-glob path matches itself and its whole subtree; globs support `*`, `**`, `?` and character classes. `~` / `~/` expand the current user's home; relative rules resolve against the **Session's current working directory**. Existing paths are canonicalized with `realpath`, so a write through a symlink into a protected tree still matches (and a protected path that is itself a symlink protects its target).
- **Shell commands**: terminal cards and shell tools with a `command` argument also scan the command string. The scan understands `~/...`, absolute and relative paths, `$HOME` / `${HOME}` / `$PWD` / `${PWD}`, common redirections, and `cd` / `pushd` / `popd`; it also checks whether the command contains a protected path's absolute prefix. This is deliberately **conservative**: mentioning a protected path is enough to ask, even for a read like `cat`, and any shell command whose working directory is inside a protected tree asks too. Set `bash: false` when that is too noisy.
- **Filesystem-intent fallback**: besides `tools/pre-execute`, the plugin wraps `fs/write-intent` / `fs/edit-intent` / `fs/delete-intent`. A tool with no useful presenter — or a plugin writing through `ctx.fs` intents — still gets a card before the mutation when its call carries an Agent/Session to route the decision to. A call already gated at `tools/pre-execute` is not asked a second time in the intent layer.
- **One card per call**: when a normal `protect` tool mount and `fileProtect` both apply, the normal mount wins; the path card is not stacked on top. When one call hits several path rules, the card uses the **most recently registered** rule's options, while the protected-paths notice lists every matched path.
- **Relationship to other policy**: after HITL approval the downstream `tools/pre-execute` policies, guards and approval still run; if a later policy refuses, the tool does not execute. The `fs/*-intent` listeners call `next()` first so the deployment's own policy (such as the read-before-write guard) stays in the chain, then wrap its result with the HITL decision.

**Boundary**: `fileProtect` is a "ask before acting" guard, not a sandbox. It sees only what `presentCall`, arguments, shell command strings, and fs intents expose. A third-party plugin that performs file I/O directly without those channels, a command that assembles the path from variables in a way the heuristic cannot resolve, or a call on another execution host (`exec.host` is set) is outside this local path match. Not gating reads is a deliberate choice, not an omission.

### FieldSpec

```js
{ param: 'content', title: 'New content', description: 'Text that will be written to the file',
  render: 'markdown',        // markdown | text | diff | json | hidden
  editable: true,            // overrides the default editability
  labels: ['irreversible'],  // field-level labels
  value: 'fixed copy',       // this field's text: a literal, or (exec) => string | Promise<string>
  diff: { before: 'old_string', after: 'new_string', path: 'file_path' } }   // used when render: 'diff'
```

- With no `render`, a field renders as a diff when one can be configured, and as a markdown input otherwise.
- When `fields` is given, **only** the listed fields are shown (parameters you leave out never reach the panel).
- Config rows may shorten a spec to a bare string: `fields: ['command', { param: 'cwd', title: 'Working directory' }]`.

### Computed fields: putting what the arguments do not carry on the card

`diff.before` / `diff.after` / `diff.path` normally name a **parameter** (the host reads `args[name]`). Like a field's `value`, any of them may instead be a **function**: the host calls it with the pending `exec` before the card opens and uses what it returns as the text.

```js
ctx.hitl.protect('update_index', {
  title: 'Update the knowledge-tree index',
  fields: [
    { param: 'content', title: 'New index text', render: 'markdown' },
    { param: 'index', title: 'What changes in the index file', render: 'diff', editable: false,
      // `before` reads the old index from disk, `after` derives the new file text —
      // neither of them is one of the call's parameters
      diff: { path: 'index.md',
              before: async exec => readIndexFile(exec),
              after: exec => `# Knowledge tree index\n\n${exec.arguments.content}` } },
  ],
})
```

- A string `diff.path` that is **not** a parameter name is used as a literal path: the file a call is about to change is often not one of its arguments.
- Resolvers may be async; one field's resolution is bounded by `resolveTimeoutMs` (5s by default).
- **A failed resolution never blocks the decision**: a throw or a timeout turns *that field* into one `⚠️ …could not be resolved…` line, the card still opens, and the human still decides. If the resolution machinery itself breaks, the proposal degrades to the raw arguments instead of denying the call.
- The wire format and the browser half are unchanged: both sides of a diff always travelled in the frame; the panel just renders them.
- Each side of a diff is cut past `maxDiffLines` (2000 lines) with a note, so a whole-file diff cannot become an unbounded frame.

### The three endings of a countdown

`countdown.action` decides what the host does when the countdown reaches zero:

| action | Does the tool run? | What the agent sees |
|---|---|---|
| `approve` | yes | nothing extra (the tool returns normally) |
| `reject` | no | `Error: HITL: no human decision arrived within Ns, so tool "x" did not run (timeout policy: reject).` |
| `notify` | no | `Error: HITL: no human decision arrived within Ns, so tool "x" did not run. Tell the user this call timed out and wait for an explicit instruction before running it.` |

`freezeOnInteract` (default `true`): as soon as the human focuses or edits any input, the client asks the host to **pause the countdown**; blurring resumes it. A pause has a ceiling (the plugin's `holdGraceMs`, 5 minutes by default) so that closing the page cannot block a tool forever.

A timeout is not a decision the human made, so the panel **does not vanish the instant it fires**: it stays for about five seconds with the countdown chip switched to "timed out; the host is settling it", the buttons and inputs greyed out, and a "settled by the timeout policy" note — then it closes. (Otherwise the card would simply disappear mid-read.) The three buttons the human presses himself close it immediately.

---

## 5. Decision semantics (what you press, what the agent receives)

| Human action | Does the tool run? | What the agent receives |
|---|---|---|
| 【Approve】 | yes | the tool's normal result |
| 【Modify】 after an edit (default `modify.mode: revise-request`) | **no** | `Error: HITL: the user revised the proposal, so tool "x" did not run. Re-issue the call with these changes:` + `- param: new text` for every changed field |
| 【Modify】 after an edit (`allow-and-inform`) | yes | the tool's normal result + one user message right after it carrying the edited text |
| 【Reject】 | no | `Error: HITL: the user rejected tool "x" and it did not run.`; with feedback filled in, `… User feedback: <verbatim>` |
| timeout / no decision surface / request withdrawn | see §4 and §7 | the matching copy above; a withdrawal returns DSH's canonical cancellation result |

> **Why doesn't 【Modify】 run the tool by default?** DSH does not allow rewriting a tool's arguments before execution
> (`PreToolDecision` only has `allow` / `deny` / `cancel` / `ask`; argument rewriting is still a proposed design).
> So "modify" hands the edited text **back to the agent**, which re-issues the call with the new arguments — the most
> honest semantics, and the session log stays consistent. If your tool can accept "run now, be told about the edit later"
> (a recorder or a display, say), set `modify.mode` to `allow-and-inform`.

Every rejection/revision message carries the `HITL:` prefix so it is easy to find in a session log; the error codes are
`HITL_REJECTED` / `HITL_REVISED` / `HITL_TIMEOUT` / `HITL_UNAVAILABLE`.

---

