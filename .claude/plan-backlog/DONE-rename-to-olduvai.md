# Implementation Plan: Rename oldowan to olduvai

## Overview

The library in `~/Developer/oldowan` is renamed `olduvai`: the package, its folder, its GitHub repository, and every mention in the code and notes that describe its current state. Martin chose the name because the library is the place where instruments are made, not the set of instruments. The npm name `olduvai` is free (checked on 2026-12-25); `oldowan` belongs to an unrelated package.

The library is first renamed in its own repository. The three code consumers (brushetta, rover, displacement-techniques-sandbox) are then relinked, because each depends on the library through a `link:` path to its folder. The notes, the skill and two minor repositories come last, since nothing compiles against them.

Records of past work keep the old name: the `DONE-*.md` plans, commit messages, and the sandbox branch `run-on-oldowan`. They describe what was done when the library was called oldowan.

## Unknowns

**What the consumers depend on.** Each consumer links the folder, so renaming the folder breaks all three until their `package.json` and lockfile are changed:
- brushetta: `"oldowan": "link:../oldowan"`, 21 source and test files import from `'oldowan'`;
- rover: `"oldowan": "link:../oldowan"`, 3 source files;
- displacement-techniques-sandbox: `"oldowan": "link:../../../oldowan"` in `packages/instrument` and `packages/environment`, 5 source files.

Each consumer reads the library's built `dist/` (gitignored), so the library must be rebuilt after its `package.json` changes and before the consumers' checks run.

**Baseline.** Before any change, `pnpm check` and `pnpm test` pass in oldowan (268 tests), brushetta (367), rover (20) and the sandbox (every package).

**Other sessions.** Three Claude processes currently have brushetta as their working directory. Brushetta's tree is clean, on branch `fludge-interaction`. No process has oldowan, rover or the sandbox as its working directory.

**Uncommitted work.** substrate-sandbox has uncommitted changes to `DOC.md` and `README.md`, the only two files there that mention oldowan. spaziergang mentions oldowan in one `DONE` plan only and has staged files; it is left alone. window-manager is not a git repository.

**GitHub.** `martintricaud/oldowan` is private. `gh repo rename olduvai` renames it; GitHub redirects the old URL, and the local `origin` must point at the new one.

---

### Checkpoint 1: Rename the library

**Files to create/modify**:
- Modify `oldowan/package.json` (`name`)
- Modify `oldowan/README.md`
- Modify `oldowan/examples/histomages/page.html`
- Modify `oldowan/.claude/plan-backlog/TODO-view-graph.md`, `TODO-package-and-refactor.md`
- Rename the folder `~/Developer/oldowan` to `~/Developer/olduvai`
- Rename the GitHub repository to `martintricaud/olduvai`; set `origin` to its URL

**Acceptance Criteria**:
- `grep -rIi oldowan` over the library, excluding `node_modules`, `.git`, `dist` and `DONE-*.md`, finds nothing except this plan
- `pnpm build`, `pnpm check` and `pnpm test` (268 tests) pass in `~/Developer/olduvai`
- `git remote get-url origin` gives `https://github.com/martintricaud/olduvai.git`, and `git push` succeeds

### Checkpoint 2: Relink the consumers

One commit in each repository.

**Files to create/modify**:
- brushetta: `package.json`, `pnpm-lock.yaml`, `README.md`, the 21 files under `src/` that import from `'oldowan'`, `.claude/plan-backlog/TODO-rover-sepia-shared-package.md`
- rover: `package.json`, `pnpm-lock.yaml`, `README.md`, `src/App.svelte`, `src/lib/bezier.ts`, `src/lib/scanner.ts`
- displacement-techniques-sandbox: `packages/instrument/package.json`, `packages/environment/package.json`, `pnpm-lock.yaml`, `README.md`, `packages/instrument/src/contract.ts`, `chart.ts`, `displace.ts`, `packages/environment/src/machine.ts`

**Acceptance Criteria**:
- In each of the three repositories, `grep -rIi oldowan` excluding `node_modules`, `.git` and `DONE-*.md` finds nothing
- `node_modules/olduvai` in each consumer (and in each sandbox package) is a link to `~/Developer/olduvai`
- `pnpm check` and `pnpm test` pass with the baseline counts: brushetta 367, rover 20, the sandbox's packages unchanged
- `pnpm build` passes in brushetta and rover
- Runtime, checked by the reviewer: brushetta's dev server starts, and Add, Delete, Displace and Type still act on the page

### Checkpoint 3: Rename in notes and the skill

**Files to create/modify**:
- `~/.claude/skills/instrumental-interaction/SKILL.md` (5 mentions)
- `~/phd/instrumental-interaction_agent-briefing.md`, `instrumental-interaction_white-paper.md`, `Literature/Concepts/instrumental interaction.md`, `Projects/reactive-architecture/reactive-architecture.md`, `Projects/reactive-architecture/Struts.md`, `Projects/archie/archie.md`, `Projects/hydra visual editor.md`, `@master/_CLAUDE_instrumental-interaction-map.md`
- `~/Developer/window-manager/PLAN.md`
- `~/Developer/substrate-sandbox/DOC.md`, `README.md`, only once Martin has said what to do with their uncommitted changes

**Acceptance Criteria**:
- `grep -rIi oldowan` over `~/phd` excluding `Written/` and `.trash/` finds nothing
- No file under `~/phd/Written/` is modified
- The skill's table of code to read names `~/Developer/olduvai`
- The briefing no longer lists the npm name as an open decision, and records `olduvai` as the name

---

## Dependencies

No new dependencies. The change replaces the linked package `oldowan` with the same package named `olduvai`.

## Assumption Validation

No static unknown remains. The residual risk is runtime: a consumer whose dev server cached the old link may need a restart, which the reviewer's check in Checkpoint 2 will reveal.

## Decisions for Martin

- Brushetta: three Claude processes have it as their working directory. Checkpoint 2 edits 25 of its files on branch `fludge-interaction`. This must not start while another session is working there.
- substrate-sandbox: the uncommitted changes to `DOC.md` and `README.md` belong to someone; Checkpoint 3 edits those files only without committing, or waits.
