# Implementation Plan: Build olduvai as a package, then refactor to a fixed point

## Overview

Olduvai's `exports` currently points at `src/index.ts`, so brushetta compiles olduvai's source itself. After Checkpoint 1, olduvai must build a bundled `dist/`, and brushetta and rover must read only that build. The dependencies olduvai uses are bundled into `dist/` at build time, so an app that installs olduvai installs no other package with it. Brushetta and rover keep `link:../olduvai`: the dependencies are bundled, so no import of olduvai resolves into a `node_modules` folder at run time.

The checkpoints after the first refactor both repositories by repeated passes. A pass audits the code with the `type-driven-development-audit` skill, applies its fixes, rewrites loops and step-by-step code as point-free compositions, and deletes what the changes made useless. The passes repeat until a pass changes nothing. Each pass must strictly decrease the tuple below in lexicographic order:

(number of type gaps, number of structural tests, number of nodes in the syntax tree)

- A **type gap**, in this plan, names a place where a type is weaker than what the code means, as the audit skill defines it.
- A **structural test** names a test that checks something a stronger type would make impossible.
- The **number of nodes** is counted by `scripts/ast-size.mjs` over the `.ts` files of `src/`. The TypeScript compiler cannot parse `.svelte` files, so they are not counted.

A pass may therefore add nodes when it removes a type gap. The lexicographic order on tuples of natural numbers has no infinite decreasing sequence, so the passes must stop.

Point-free code uses two libraries, each in its own domain:
- `remeda` serves records, and arrays that never meet a stream, in both repositories. Olduvai has no `rstream` stream, so `remeda` is its only library for this.
- `@thi.ng/transducers` serves every transformation in brushetta that also runs on an `rstream` stream, through `.transform(...)`.

Olduvai's own streams stay on its machine. Their combinators are made to take the stream last, so that they chain in a `pipe`.

## Unknowns

**Whether a bundled library build works.** A spike ran on a copy of olduvai at commit `2abac00`, in the scratchpad, with Vite 8 and TypeScript 6:
- Vite's library mode (`build.lib` with entry `src/index.ts` and format `es`) wrote `dist/index.js`, 49.8 kB.
- `tsc -p tsconfig.build.json` wrote the declarations, one `.d.ts` per module. Its options were `extends ./tsconfig.json`, `noEmit: false`, `declaration`, `emitDeclarationOnly`, `outDir: dist` and `rootDir: src`, over `src/**/*.ts`.
- A function using `remeda`'s `pipe` and `sumBy` was added. `dist/index.js` then contained no `import` from `remeda`, so Vite bundled it by default.
- The declarations contained no import of `remeda`, because the function's signature used only `number`.
- A consumer whose `node_modules/olduvai` was a symlink to the copy, with `exports` set to `{ ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } }`, type-checked under `moduleResolution: bundler` with `skipLibCheck: false`. It also ran under Node and returned the right value.

**The rule at olduvai's boundary.** Two copies of a library can coexist in an app: the one bundled in olduvai and the app's own. Values that a library checks with `instanceof`, such as `@thi.ng/transducers`' `Reduced`, fail that check across copies. Olduvai's exported functions and types must therefore use only plain functions and plain data, never a value or a type from a bundled library. The check is mechanical: no file in `dist/` may contain an import of a package.

**When brushetta sees a change in olduvai.** Brushetta's `pnpm check`, `pnpm test` and dev server read `dist/`, so olduvai must be built first. `pnpm dev` in olduvai rebuilds `dist/` on every save. Olduvai's `prepare` script builds `dist/` when `pnpm install` runs in olduvai, so a fresh clone has a build. `dist` is already listed in olduvai's `.gitignore`.

**Other consumers of olduvai.** `grep` over `~/Developer` finds one more consumer besides brushetta and rover: `displacement-techniques-sandbox`, whose packages `instrument` and `environment` declare `"olduvai": "link:../../../olduvai"`. Four of its source files import olduvai (`environment/src/machine.ts`, `instrument/src/contract.ts`, `instrument/src/displace.ts`, `instrument/src/chart.ts`). Its README states that olduvai has no run-time dependency. `spaziergang` does not depend on olduvai. The sandbox must pass its checks after Checkpoint 1 and after every refactoring pass over olduvai.

**How much code a pass touches.** `grep` currently finds 43 `for`, `.forEach` and `.reduce` constructions in olduvai's `src/`, and 71 in brushetta's `src/lib/` outside the tests. Brushetta imports `@thi.ng/rstream` in 22 files and `@thi.ng/transducers` in 1. A pass over a whole repository may not fit one session. A pass may therefore cover a part of a repository, as long as each pass names the files it covered. The fixed point is reached when a pass over every file of both repositories changes nothing.

---

### Checkpoint 1: Build olduvai as a bundled package

**Files to create/modify**:
- Create `olduvai/vite.config.ts` and `olduvai/tsconfig.build.json`
- Modify `olduvai/package.json`: `exports` gains the `types` and `import` conditions pointing into `dist/`; scripts `build`, `dev` and `prepare` are added; `vite` is added to `devDependencies`
- Modify `olduvai/README.md` (the sentence on dependencies, and the commands table)
- Modify `brushetta/README.md` (the paragraph on olduvai) and `brushetta/.claude/plan-backlog/TODO-rover-sepia-shared-package.md` (rover's dependency on olduvai)

**Acceptance Criteria**:
- `pnpm build` in olduvai writes `dist/index.js`, its source map and one `.d.ts` file per module of `src/`
- `pnpm dev` in olduvai runs `vite build --watch`
- `pnpm install` in olduvai runs the build through `prepare`
- No file in `olduvai/dist/` contains an import of a package
- `pnpm check` and `pnpm test` pass in olduvai
- After `pnpm build` in olduvai, `pnpm check`, `pnpm test` (367 tests) and `pnpm build` pass in brushetta
- Brushetta's README states that olduvai must be built before brushetta's checks, and that `pnpm dev` in olduvai rebuilds it on every save
- Olduvai's README states that dependencies are bundled at build time, and that exported functions and types use only plain functions and plain data
- One commit exists in each repository
- Runtime, to be checked in brushetta's dev server: the app starts, and a save in olduvai during `pnpm dev` reaches the running app
- After `pnpm build` in olduvai, the checks of `displacement-techniques-sandbox` pass, and its README states that olduvai must be built first and bundles its dependencies

### Checkpoint 2: Create the measure

**Files to create/modify**:
- Create `olduvai/scripts/ast-size.mjs`
- Modify `olduvai/package.json` (script `size`)

**Acceptance Criteria**:
- `node scripts/ast-size.mjs <folder>` prints the number of nodes in the syntax trees of the `.ts` files under the folder, excluding `.test.ts` files, using the TypeScript compiler's `createSourceFile` and `forEachChild`
- Run on olduvai's `src/` and on brushetta's `src/`, it prints one number each. The commit message records both numbers
- `pnpm check` and `pnpm test` pass in olduvai

### Checkpoint 3 and later: Refactoring passes

Each pass is one checkpoint, over olduvai or brushetta, and alternates between the two repositories. Before handing a pass to an implementer, the planner must state the pass's files and the measure before the pass.

**Files to create/modify**:
- Modify the files of `src/` and `test/` (olduvai) or `src/` (brushetta) that the pass names
- Create `.personal-notes/type-audit-<pass>.md` in the repository of the pass. It holds the audit report and is not committed
- Add `remeda@^2.39.0` to olduvai's `devDependencies`, in the first pass over olduvai that uses it

**Acceptance Criteria**:
- The commit message gives the tuple before and after the pass, and the tuple after is strictly smaller in lexicographic order
- Every test deleted by the pass is a structural test made impossible by a type the pass strengthened, and the commit message lists each one with that type
- No exported function or type of olduvai uses a value or a type from `remeda`
- No file in `olduvai/dist/` contains an import of a package
- In brushetta, every transformation that runs on an `rstream` stream uses `@thi.ng/transducers`, and `remeda` serves only records and arrays that never meet a stream
- `pnpm check` and `pnpm test` pass in olduvai, and `pnpm check` (including the comment budget), `pnpm test` and `pnpm build` pass in brushetta
- After a pass over olduvai, the checks of `displacement-techniques-sandbox` and of rover pass
- The process stops when a pass over every file of both repositories leaves the tuple unchanged. The last checkpoint records that pass, and makes no commit

---

## Dependencies

- Add `vite@^8.2.0` to olduvai's `devDependencies`. Brushetta already uses Vite `^8.2.0`. The spike confirmed `build.lib` with `entry`, `formats` and `fileName`, and that dependencies are bundled by default.
- Add `remeda@^2.39.0` to olduvai's `devDependencies` in its first refactoring pass. Brushetta already depends on `remeda` `^2.39.0`. The spike confirmed that `pipe` and `sumBy` bundle into `dist/`, and that remeda's functions are data-last inside `pipe`.
- Brushetta adds no dependency. It already has `@thi.ng/transducers` `^9.6.42`. `@thi.ng/rstream`'s `ISubscription.transform` accepts one to several `Transducer` arguments (`@thi.ng/rstream/api.d.ts:159`).
- `olduvai/scripts/ast-size.mjs` uses the `typescript` package already in olduvai's `devDependencies`.

## Assumption Validation

- Checkpoint 1 assumes that brushetta's dev server reloads when olduvai's `dist/` changes behind the symlink. If it does not, the reviewer will see stale behaviour after a save in olduvai, and the plan must add a way to restart or watch.
- The count of type gaps and structural tests comes from the audit, which is a judgment, not a computation. Two audits of the same code can give different counts. A pass whose only decrease is in these two counts must name each gap it removed, so that the decrease can be checked.
