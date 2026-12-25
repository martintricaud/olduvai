# Implementation Plan: oldowan, milestone 1 — a reactive machine after Async RaTT, with declared merges and routing that can be rebound at run time

## Overview

`oldowan` is the library for instrumental interaction that Martin's briefing (`~/phd/instrumental-interaction_agent-briefing.md`) describes. Martin decided on 2026-11-19 that it lives in a new standalone repository, that its first milestone is the stream layer, that the stream layer must follow the state of the art (Async RaTT) where that is ahead of `@thi.ng/rstream`, and that streams carry changes. The briefing orders the kernel in five layers: (1) typed event streams with a declared commutative-monoid merge, (2) routing from device streams to actions that can be re-declared at run time, (3) composition with feedback, (4) constraints and bidirectional bindings, (5) instrument lifecycle. This plan covers layers 1 and 2.

Async RaTT (Bahr and Møgelberg, "Asynchronous Modal FRP", ICFP 2023, arXiv 2303.03170) exists only in Haskell: the libraries AsyncRattus and WidgetRattus, whose typing rules a GHC compiler plugin checks. No TypeScript or JavaScript implementation was found. This plan therefore writes the kernel in TypeScript after the paper's reactive semantics, with no stream dependency. The paper's guarantees (causality, productivity, no implicit space leak) are theorems about programs that pass its type checker; TypeScript cannot check those rules. The kernel keeps the machine's behaviour and replaces the static rules it can by run-time refusals.

After this plan the repository holds a framework-free TypeScript package with no user interface: the machine, combinators over signals, merges checked on samples to be commutative monoids, run-time types, a router whose table is data and can be rebound while the program runs, and a Pointer Events adapter.

Out of scope: constraints, bidirectional bindings, the instrument lifecycle, any Svelte or DOM component, WebMIDI and WebHID adapters, and porting the three existing implementations.

## Unknowns

Resolved during planning by reading the paper's text, the briefing and the white paper, and by a spike (`~/Developer/brushetta/.personal-notes/probe/oldowan-machine.mjs`, Node 24.15).

**What the machine is.** Read from the paper. A program has input channels. A clock is a set of channels. A delayed computation carries a clock and can run only in a step whose input arrived on a channel of that clock. A signal is a current value and a delayed signal. The machine waits for one input on one channel, recomputes only the outputs whose clock holds that channel, and at the end of the step deletes every delayed computation that could have run in it, whether or not it ran. A channel is push-only (its value is deleted after the step), buffered (its last value can be read at any time), or both.

**What "simultaneous" means, and whether a master clock is needed.** In the paper, one step handles one input on one channel. Two delayed computations run together only when the arriving channel belongs to both clocks; `select` then returns its `Both` case, and the paper's `interleave` applies a merge function the programmer supplies. Inputs on two different channels are never simultaneous: the run-time environment orders them. The paper states this dependence. No clock is therefore part of the kernel. The briefing's requirement is met differently: when the merge is a commutative monoid and state is a fold of changes, every arrival order of the same inputs gives the same state, so the order the environment picks does not matter. The spike confirms it: four inputs on two channels gave the same total in all 24 arrival orders, with no clock.

**Where a clock still has a use.** Batching inputs for a consumer with its own rate, such as drawing once per animation frame. This is a combinator at the edge (`sampledBy`), which folds what arrived since the last sample with the declared merge. It is not what defines simultaneity.

**What the declared merge adds to the paper.** The paper lets the merge function be anything; its own example mentions "always use the first value". The briefing requires a commutative monoid. `interleave` therefore takes a declared merge, and a declaration is checked on samples for associativity, neutral element and commutativity.

**Whether the machine can be written in plain TypeScript.** It can. The spike is about 60 lines. Measured: a shared channel triggers the merge (`[11, 22]` for inputs 1 and 2 feeding `x` and `10x`); 1000 inputs on an unrelated channel ran 0 computations; the heap held 4 entries after 11, 1001 and 100000 steps; one step with a merge and a fold cost 0.62 µs.

**What replaces the type checker.** Two refusals at run time, both exercised in the spike: advancing a delayed computation that was collected, and advancing one whose clock did not tick. They catch the two commonest violations (keeping a reference to a past signal; forcing a value too early) when the code runs, not before. A closure that captures a large value and keeps it alive is not detected. The README must state this limit.

**How a merge is checked.** On sample values at declaration. This detects "keep the last" and proves nothing beyond the samples.

**How types are checked at binding.** Types are run-time values (scalar, boolean, vector of n numbers, set, record of typed fields) that carry their TypeScript type as a phantom parameter. Compatibility is structural, as the white paper's section 5.6 requires. `~/Developer/hydra-visual-editor/src/lib/types.ts` (`PortType`, `canConnect`) is the precedent for refusing a connection with a reason; its four string literals are too narrow to reuse.

**What the 2025 paper constrains.** `Written/202502-tricaud_instrumental-interaction-semantics.pdf` is a two-page abstract with references. It adds no constraint beyond the briefing.

**Which algebra convention.** A monoid is a dictionary `{ empty, concat }` passed as a value (Static Land, the dictionary-passing sibling of the FantasyLand specification the dissertation cites), because the values are plain numbers and tuples.

**Residual risks.**
- The signal API mirrors the calculus (`delay`, `adv`, `select`). Most users will only touch the combinators, but a hand-written combinator can break causality in ways only the two run-time refusals catch.
- An action that combines two different streams without a commutative operation (a gain applied to a displacement) still depends on which input the environment delivers first. The result differs only for inputs that arrive between the same two outputs; the README must say so.
- Rebinding changes the dataflow graph while it runs. The paper does this with `switch`; whether routing built on it keeps the heap bounded under repeated rebinding is measured in Checkpoint 4, not proven.

---

### Checkpoint 1: The repository, and merges as checked commutative monoids [x]

Implemented in the repository's first commit. The boolean monoid is named `or`, not `any`: Martin's conventions checker reads `any` as the type.

**Files to create**:
- `package.json`: private package `oldowan`, `"type": "module"`, `exports` pointing at `./src/index.ts`, scripts `check` (`tsc --noEmit`) and `test` (`vitest run`), `packageManager` pnpm.
- `pnpm-lock.yaml` (written by pnpm).
- `tsconfig.json`: the options of `displacement-techniques-sandbox/packages/instrument/tsconfig.json`.
- `.gitignore`: `node_modules`, `dist`.
- `README.md`: what the library is, the five layers and which exist, the source paper, and the limits stated under Unknowns.
- `src/monoid.ts`: the `Monoid<T>` dictionary; the instances `sum`, `max`, `min`, `or` (boolean or), `union` (sets), `vector(n)` (componentwise sum) and `record` (a monoid of records from a record of monoids); `violations(monoid, samples, equals)` returning which of the three laws fail on the samples; `declared(monoid, samples, equals)` returning the monoid or throwing with the failed laws named.
- `src/index.ts`: re-exports.
- `test/monoid.test.ts`.

The repository is initialised with `git init` and the first commit holds this checkpoint.

**Acceptance Criteria**:
- `violations` reports no law for each provided instance on its test samples.
- `violations` reports commutativity for "keep the second argument" and for string concatenation, and the neutral element for a monoid whose `empty` is wrong.
- `declared` throws for a merge that violates a law and names that law in the message.
- The `record` monoid of `{ d: vector(2), p: max }` merges two records componentwise, asserted.
- `pnpm check` passes with 0 errors; `pnpm test` passes.

---

### Checkpoint 2: The machine [x]

Implemented. Deviations: channels are created by `pushChannel`, `bufferedChannel` and `bufferedPushChannel`, and an input is delivered by `channel.push(value)`, which keeps the value typed without an assertion; a stream's step may hold no value, which is what `filter` and `sampledBy` need; `zip` became `zipWith` and `snapshot`; `switchTo` takes functions that build streams, because a stream built in an earlier step may have been collected; the clock union is `joinClocks`.

**Files to create/modify**:
- Create `src/machine.ts`: `createMachine()` with `channel(name, kind)` for the three kinds of channel; `delay(clock, thunk)`, `adv(later)`, `select(a, b)` with its three cases; `read(channel)` for buffered channels; `output(signal, emit)` returning a disposer; `step(channel, value)`; `heapSize()` for tests. `adv` throws on a collected computation and on a clock that did not tick.
- Create `src/signal.ts`: the combinators `from(channel)`, `map`, `scan`, `filter`, `zip`, `interleave(merge, xs, ys)` taking a declared merge, `switchTo`, and `sampledBy(merge, xs, ticks)`.
- Modify `src/index.ts`.
- Create `test/machine.test.ts`, `test/signal.test.ts`.

**Acceptance Criteria**:
- For four inputs on two channels folded by a commutative merge, all 24 arrival orders give the same final state, asserted by enumerating them.
- Inputs on a channel shared by both sides of `interleave` are merged by the declared operation.
- An input on a channel outside an output's clock runs no computation and emits nothing, asserted by a counter.
- The heap holds the same number of entries after 10 and after 100000 steps of a program with a merge and a fold.
- `adv` on a collected computation throws, and `adv` on a computation whose clock did not tick throws.
- A push-only channel's value cannot be read after its step; a buffered channel's last value can.
- `sampledBy` emits, at each tick, the fold of what arrived since the previous tick, and nothing when nothing arrived.
- `pnpm check` and `pnpm test` pass.

---

### Checkpoint 3: Run-time types [x]

Implemented. Deviations: the descriptors are named `scalarType`, `booleanType`, `vectorType`, `setType` and `recordType`, since `vector` and `record` already name monoids; `machine.ts` is unchanged, and a type is paired with its merge in a `Signature` declared by `signature(type, merge, samples)`, which routing will attach to sources and ports.

**Files to create/modify**:
- Create `src/type.ts`: the descriptors `scalar`, `boolean`, `vector(n)`, `setOf`, `record(fields)`, each typed `Type<T>`; `compatible(source, port)` returning `true` or the path of the first mismatch.
- Modify `src/machine.ts`: a channel carries its type and its declared merge.
- Modify `src/index.ts`.
- Create `test/type.test.ts`.

**Acceptance Criteria**:
- `compatible` accepts a record source with an extra field for a port that needs a subset, and refuses a `vector(2)` for a `vector(3)` with the path of the mismatch.
- A channel declared with a merge that fails a law on its samples is refused at declaration.
- `pnpm check` and `pnpm test` pass.

---

### Checkpoint 4: Routing declared as data and rebound at run time [x]

Implemented. Deviations: a port is opened with `router.open(port)`, which returns the `bind` function of that port and a function that builds the port's stream; the stream is a function because a stream kept across a rebinding is a past stream, which the first version of the test hit. A source's stream is a function for the same reason. `output` now refuses at once a stream that was already collected. Two combinators were added: `never` and `refine`. A delayed computation with an empty clock is not stored, since it can never run.

**Files to create/modify**:
- Create `src/routing.ts`: `port(name, type, merge)` declaring a named input of an action; `createRouter(machine)` with `bind(sourceName, source, port)` returning `{ ok: true, unbind }` or `{ ok: false, reason }`, `bindings()` returning the table as a list of `{ source, port }` names, and a signal of the table that updates when it changes. Several sources bound to one port are interleaved by the port's merge. Rebinding is built on `switchTo`.
- Create `src/pointer.ts`: `fromPointer(machine, target)` declaring channels fed by Pointer Events: `movement` (`vector(2)`, sum), `pressure` (`scalar`, max), `tilt` (`vector(2)`, max of absolute values — a planner default), `buttons` (`boolean`, any), `wheel` (`scalar`, sum).
- Modify `src/index.ts`.
- Create `test/routing.test.ts`, `test/pointer.test.ts` (Node's `EventTarget` with plain events carrying assigned fields).

**Acceptance Criteria**:
- `bind` refuses a `scalar` source for a `vector(2)` port with reason `type-mismatch`, and the table is unchanged.
- Two sources bound to one port give the same accumulated value on the port for every arrival order of their inputs.
- After `unbind` of one source and `bind` of another to the same port, the port follows the new source only, and the old source's other consumers still receive it.
- `bindings()` lists exactly the current bindings, and the table's signal updates once per `bind` and per `unbind`.
- The heap holds the same number of entries after 10 and after 10000 rebindings of one port.
- `fromPointer` turns two `pointermove` events into two movements whose fold is their sum.
- `pnpm check` and `pnpm test` pass.

---

### Checkpoint 5: Validation case — a continuous second stream reshapes an action [x]

Implemented. The gain is read with `snapshot`, which holds the latest value of the gain port, not through a buffered channel. A fifth test records the limit stated under Residual risks: a gain and a displacement that arrive between two outputs give a result that depends on which arrives first.

The briefing's case of bimanual modulation, as a test with synthetic inputs and no device.

**Files to create/modify**:
- Create `test/bimanual.test.ts`: an action with a port `delta` (`vector(2)`, sum) and a port `gain` (`scalar`, max, read through a buffered channel); its output is each delta scaled by the current gain. The test routes a pointer-like source to `delta` and a knob-like source to `gain`, then rebinds `gain` from the knob to a pressure-like source while the program runs.
- Modify `README.md`: a usage section built from this test.

**Acceptance Criteria**:
- With the gain at 0.5, a displacement of `[10, 0]` yields `[5, 0]`; after the gain rises to 2, the next equal displacement yields `[20, 0]`.
- After the rebinding, the knob no longer changes the output and the pressure source does.
- An attempt to bind the movement source to `gain` is refused with `type-mismatch`.
- `pnpm check` and `pnpm test` pass.
- `ast-grep` detects no unused imports, no unused exports and no unreachable code.

---

## Dependencies

No run-time dependency. `@thi.ng/rstream` is not used: the kernel follows Async RaTT's machine, which `rstream` does not implement, and the briefing asks that the library not wrap Rx-family idioms.

Dev dependencies in Checkpoint 1: `typescript@~6.0.2`, `vitest@^4.1.10`, the versions the sandbox workspace uses.

No Ramda and no Graphology in this milestone: nothing here holds a graph. They enter with the layer that needs them.

## Assumption Validation

- **A dynamic approximation of a static discipline.** If the two run-time refusals prove too weak in practice, the options are a lint rule over the combinators, or writing the kernel in Haskell with WidgetRattus and compiling to WebAssembly. Both are outside this milestone.
- **Streams carry changes.** A device's absolute value (a fader position) can be routed as such only through a port that declares a commutative merge for it (maximum, for example), or through a buffered channel read by the action.
- **Sources.** The paper: `https://arxiv.org/abs/2303.03170`. The Haskell libraries: `https://hackage.haskell.org/package/AsyncRattus`, `https://hackage.haskell.org/package/WidgetRattus`.

## Decisions still reserved for Martin

- The constraint solver, before layer 4.
- Whether layer 3 or the port of the existing `instrument` contract comes next.
