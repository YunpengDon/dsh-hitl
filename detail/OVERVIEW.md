# Confirm before acting

Before the AI edits a file, runs a command, or calls another tool you have protected, dsh-hitl pauses and shows you **what it is about to do**. It only continues after you confirm.

![Example decision card](overview-en.png)

## What you will see

- **A decision card** with the tool, proposed content, and any file changes.
- **Approve, modify, or reject**: you can add a rejection reason, and an edited proposal goes back to the AI for resubmission.
- **An optional countdown** that can approve or reject automatically when time runs out.

## Where it works

- **Web app**: the card appears in the message composer. If you are on another page or Session, a notice at the top of the page keeps the request reachable.
- **QQ / Feishu**: when a chat bot that supports DSH's official question channel is installed, the same request is also delivered to the bound chat so you can answer from your phone.

## What it protects

Open **Plugins → Confirm before acting (dsh-hitl) → Settings** to see the protected tools, protected files, and whether Mobile / IM is enabled.

> This card asks before an action starts; it is not a backup or undo button. The protected scope comes from the `hitl` entry in your DSH configuration; to change it, ask the AI in conversation to update it for you.
