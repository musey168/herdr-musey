---
name: scope-guard
description: Enforce an explicit task boundary before editing and verify the real diff against it at the end. Use when a task may touch multiple repos, branches, or files, when the user says "只改 X" or "不要动别的", or before handing back a multi-file change.
---

# Scope Guard

## Before starting
1. Write one line to the user: `边界：<仓库/分支/文件>｜<交付物>`.
2. List the exact paths you expect to touch. If you do not know them yet, inspect read-only first, then write the line.
3. When a repo, branch, or server is involved, run `envcheck` and put the identity output (hostname, remote, branch, latest commit) into the reply.

## While working
- Edit only paths inside the boundary. Problems spotted outside it get reported, not fixed.
- If the task truly needs work outside the boundary, say so with the expanded boundary and why, then wait for the user before editing.
- Do not create extra docs, reports, or helper files the user did not ask for.

## Before finishing
- Run `git status --short` and `git diff --stat` (or list the changed files) and compare against the boundary.
- Report: changed files, any deviation from the boundary, and anything left undone.
- Run `check-delivery` on every path or command that the reply claims succeeded.
