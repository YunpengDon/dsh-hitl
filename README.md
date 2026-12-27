# DeepSeek Harness Human Review

[![npm version](https://img.shields.io/npm/v/dsh-hitl)](https://www.npmjs.com/package/dsh-hitl) [![license](https://img.shields.io/npm/l/dsh-hitl)](LICENSE)

English | [中文](README.zh.md) · [Website](https://yunpengdon.github.io/dsh-hitl-landing/) · [Wiki](https://yunpengdon.github.io/dsh-hitl-wiki/)

> Let the AI ask you before it acts.

`dsh-hitl` is a DeepSeek Harness (DSH) plugin. Before the AI edits a file, runs a command or calls another protected tool, it pauses and shows a decision card: see what it is about to do, then approve, edit or reject. You can also answer from QQ, Feishu and other chat windows.

## What it does

- **Confirm before acting**: put any tool call behind a human review card.
- **Three choices**: approve, send an edited proposal back to the AI, or reject with a reason.
- **Tools and files**: protect tool names, files, folders and glob paths.
- **Works on mobile**: approved chat adapters can deliver the same card through DSH's official question channel to QQ / Feishu.
- **Fails closed**: when no decision surface is available, the call is rejected by default.

## In the Plugins page

Open **Plugins → Confirm before acting** in the DSH sidebar:

- **Overview** explains what the plugin does, with a screenshot and usage notes.
- **Settings** shows the protected tools, protected files and mobile / IM status. This is a read-only summary for now; to add or remove protected tools or files, ask the AI in conversation to update the `hitl` entry in your DSH configuration.

## Install

```sh
dsh plugin --profile <your profile> add dsh-hitl
```

**Refresh the Web page once** after installing. You can also install from GitHub (`github:YunpengDon/dsh-hitl`), from a local directory, or through the DSH plugin manager.

## Quick start

### Protect tools and files in the DSH configuration

Configure the `hitl` row in your profile's `cordis.patch.yml`:

```yaml
- id: hitl
  config:
    protect:
      - tool: bash
        title: Confirm before running a command
        reject: { feedback: true }
    fileProtect:
      enabled: true
      paths:
        - path: ~/notes/**
          label: My notes
```

### Mount from your own plugin

```js
export const inject = ['hitl']

export function apply(ctx) {
  ctx.hitl.protect('bash', {
    title: 'Run this command?',
    reject: { feedback: true },
  }, ctx)
}
```

## After you decide

| Your choice | Result |
|---|---|
| Approve | The tool continues |
| Modify | The call does not run; your edited proposal goes back to the AI for resubmission |
| Reject | The tool does not run and your reason reaches the AI |
| Countdown ends | Approve, reject or notify the AI according to the configuration |

## Safety and limits

- The card asks before an action starts; it is **not a backup or undo button**. Sandboxing and other policies still apply after approval.
- File protection relies on path arguments, shell command strings and filesystem intents. It is a pre-execution guard, not a sandbox.
- The settings page is read-only for now; ask the AI in conversation to change the protected scope in your DSH configuration.
- Tool calls inside out-of-process subagents do not pass through this gate.

## More documentation

- [Configuration and API reference](https://github.com/YunpengDon/dsh-hitl/blob/main/docs/config.md)
- [Advanced usage, mobile, security and troubleshooting](https://github.com/YunpengDon/dsh-hitl/blob/main/docs/advanced.md)
- [Protocol, file structure and development](https://github.com/YunpengDon/dsh-hitl/blob/main/docs/development.md)

## Compatibility and development

Verified on DSH `0.4.0-rc.1`. The plugin imports no DSH package and declares no `engines.dsh` or DSH peer.

```sh
npm run check   # syntax check + 236 tests
```
