# Protocol, file structure and development

This is the maintainer reference for [README](../README.md).

## Appendix · Protocol (if you want to write your own UI)

Downlink (SSE, `data: <json>`):

```jsonc
{ "type": "snapshot", "version": 1, "requests": [Request, ...] }   // sent on connect
{ "type": "request", "version": 1, "request": Request }            // a new pending decision
{ "type": "settled", "version": 1, "id", "outcome": "user|timeout|abort|host" }
{ "type": "holdAck", "version": 1, "id", "held": true, "expiresAt": 1712 }
```

`Request`:

```jsonc
{ "id", "sessionId", "toolName", "callId?", "title?", "layout", "labels": [],
  "fields": [ { "param", "title", "description?", "render", "editable", "labels": [],
                "value"?, "truncated"?, "diff"? { "path?", "oldText", "newText" } } ],
  "buttons": { "approve"?, "modify"?, "reject"?, "feedback": { "enabled", "prompt"?, "required" } },
  "countdown": { "remainingMs", "action", "freezeOnInteract" } | null,
  "createdAt" }
```

Uplink (`POST <endpoint>/decide`, `Authorization: Bearer <token>`):

```jsonc
{ "type": "decide", "id", "decision": { "kind": "approve" } }
{ "type": "decide", "id", "decision": { "kind": "modify", "fields": [{ "param", "text" }] } }
{ "type": "decide", "id", "decision": { "kind": "reject", "feedback"?, } }
{ "type": "hold",   "id", "held": true }
```

Reply: `{ ok: true, accepted: true, held?, expiresAt? }` or
`{ ok: false, code: "unauthorized|bad-payload|unknown-request|already-settled|host-gone", message }`.

---

## Appendix · File structure

```text
dsh-hitl/
├── index.js               1209   host half: service + gate + file protection + countdown/hold + mobile question bridge + SSE & decision routes + config summary route + token injection
├── client.js              2656   browser half: decision panel + frame-level notice + plugin-settings protection summary (self-contained classic script, no imports)
├── detail/                       in-app Overview documents and screenshots (shipped with the package)
│   ├── OVERVIEW.md
│   └── OVERVIEW.zh.md
├── lib/                          the host half's pure logic: no Cordis, no DOM, testable on its own
│   ├── protocol.js         195   frame and uplink validation, limits, error codes (the single source of the protocol)
│   ├── resolve.js          363   matcher compilation (name/glob/RegExp/predicate), option normalization and diagnostics
│   ├── fields.js           449   default proposal derivation, diff pairing, computed-field resolution, decision → model-visible text
│   ├── files.js            651   protected-path normalization, mutation path extraction, shell scanning, glob/symlink matching, protected-card field policy
│   ├── mobile.js           362   compact mobile view (plain or Markdown), diff digest, config, and answer mapping
│   └── pending.js          217   the pending-decision state machine (injectable clock): countdown, hold, settle-once
├── locale/                       the plugin list's name and description (shape must be {"meta":{...}}, see §6.3)
│   ├── en.json               7
│   └── zh.json               7
├── docs/                         screenshot sources, deliberately NOT shipped: the README links the landing page instead
├── tests/                        zero-dependency Node tests, 236 cases in total
│   ├── client.test.js      963   (77) the browser half's pure helpers + store / connection / seat
│   ├── fields.test.js      387   (37) proposal derivation, computed fields and decision text
│   ├── files.test.js       741   (34) file-protection config, path matching, protected-card fields, host gate and fs-intent fallback
│   ├── mobile.test.js      450   (22) mobile summary + Markdown mode + the official user-questions bridge
│   ├── pending.test.js     240   (18) the state machine (injected clock, no real waiting)
│   ├── resolve.test.js     224   (22) matchers and option normalization
│   ├── protocol.test.js    117   (16) frame and uplink validation
│   ├── docs.test.js         87   (5) the two READMEs, the language switch, the landing-page link and the guide links
│   └── manifest.test.js     87   (5) package metadata, the detail document and the locale resource shape
├── .github/workflows/release.yml     tag-triggered publish via npm trusted publishing (OIDC)
├── package.json             68   manifest: exports / dsh.bundle.patch / dsh.client / icon
├── cordis.patch.yml         18   the bundle's configuration layer (inserts the row with id `hitl`)
├── icon.svg                  6   the plugin list icon
├── LICENSE                       MIT
├── README.md                     this document
└── README.zh.md                  the Chinese twin of this document
```

**Which file to edit, and how a change takes effect** (the same rule as the §10 table):

| File | Half | How a change takes effect |
|---|---|---|
| `index.js`, `lib/*.js` | host half (Node) | **restart dsh**. Node's ESM module cache is not invalidated by "disable → enable on that row" |
| `client.js` | browser half | **client hot-reload** picks it up (the host stats each row's client artefact every 500ms and broadcasts over `/plugins/events`); no page refresh needed |
| `locale/*.json` | plugin-list metadata | when the plugin manager re-reads metadata (opening the plugins page / restarting dsh) |
| `docs/*.png` | screenshot sources | kept in the repository only; the published package excludes them (see the appendix note) |
| `package.json`, `cordis.patch.yml` | manifest and config layer | a restart or a reload of that row; an installed package is not swapped in place |
| `tests/*.js` | development | never runs in production; executed by `npm test` / `node --test` |

**Why it is shaped this way** (three constraints worth reading before changing code):

- `client.js` **must** be a self-contained classic script. DSH serves it verbatim as `/plugins/dsh-hitl/client.js`, its entry point is fixed at `window.__ModuleLoader__.load({ id, factory(require) })`, it may take `react` from the module table, and it **must not** import any `@deepseek-ai/*` client package (no bundling step will resolve them). That is why the markdown renderer, the side-by-side diff, the countdown, and the panel styles all live in that one file, with CSS built from `--dsw-*` theme tokens only.
- `lib/` holds pure modules for the host half alone. The browser half **cannot** require them, and they pull in neither Cordis nor HTTP — which is what lets `node --test` run each of them directly, with protocol and state-machine behaviour that does not depend on the runtime.
- The pure logic in `client.js` reaches the tests through the `__test` key of the factory's return value: `tests/client.test.js` loads the **real** `client.js` behind a stub `window.__ModuleLoader__` and a stub React, so browser-half logic has regression cover too (markdown rendering, diffing, the clock, filing, and seat visibility are all in there).

---

## Development and self-checks

```sh
node --check index.js client.js lib/*.js     # syntax
npm test                                     # 236 zero-dependency cases: pure functions, state machines, the channel, file protection
npm run check                                # both of the above (syntax + the whole suite)
```

What each file does, how long it is, and whether changing it needs a dsh restart live in the
**Appendix · File structure** above (the listing is deliberately not repeated here, so the two descriptions cannot drift apart).

The contract between this plugin's host half and browser half is defined by `lib/protocol.js` + `tests/protocol.test.js`.
