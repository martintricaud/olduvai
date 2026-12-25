# Implementation Plan: oldowan, milestone 2 — instruments and substrates on the machine, validated on displace and on Add and Delete

## Overview

Milestone 1 built the stream layer. Martin chose on 2026-11-19 to validate it next by porting the instruments that already exist, before layer 3. Two decisions he took the same day fix the design.

A substrate accepts effects through ports of two kinds. A **merged** port takes changes with a commutative merge; several instruments may act on it at once, and every arrival order gives the same state. A **held** port takes commands from one instrument at a time, between the moment that instrument begins affecting the substrate and the moment it ends; the command may be anything, including a function from state to state, and a second instrument is refused while the first holds. The briefing's requirement 2 asks for a declared merge on every stream "that can receive concurrent inputs"; a held port cannot receive concurrent inputs, by construction.

The ports of existing instruments live inside `oldowan`, as validation cases with the test cases of the originals carried over. `displacement-techniques-sandbox` and `brushetta` are not modified.

After this plan `oldowan` has an instrument contract (state plus a pure transfer function, run on the machine), merged and held substrates, a pick-up that binds an instrument to every substrate it is compatible with, a check of the instrument lifecycle on samples, and three validation cases: displace on a held numeric substrate (the sandbox's behaviour), displace on a merged numeric substrate (two instruments at once), and Add and Delete on container substrates (brushetta's behaviour).

Out of scope: composition with feedback as a general construct (layer 3), constraints and bidirectional bindings (layer 4), context acquisition from the DOM (the environment still supplies the target in the input, as the sandbox does), any user interface, and adoption of `oldowan` by the sandbox or brushetta.

## Unknowns

Resolved during planning by reading the three existing implementations and by arithmetic on the stream layer's own rules.

**How the existing contract maps onto the machine.** The sandbox's `Instrument<I, A, S>` is `{ attrs, transfer: (input, attrs) => [attrs, Endo<S>] }`. On the machine this is a fold with an output: a stream of inputs goes in, the state `attrs` is carried from step to step, and each step may produce an effect. The combinators of milestone 1 share a delayed stream between two consumers within a step (a delayed computation runs once per step), so one run feeds both the stream of effects and the stream of `attrs`, which is what a representation draws.

**Why the effect cannot stay an `Endo<S>` everywhere.** Displace's endo is "set the value to v". Two such effects do not commute, so no commutative merge exists for them. They are legitimate on a held port and only there.

**Why a commutative merge is not enough for a merged port.** The fold that applies changes to the state must also be an action of the monoid: applying `a` then `b` must equal applying their merge. Clamping inside the fold breaks this. From 9 in [0, 10], +5 then −5 gives 5, and −5 then +5 gives 9. A merged substrate therefore checks, on samples, both the monoid laws and the action law, and a constraint such as clamping must be a projection of the state, which is layer 4's subject. The check refuses a clamping fold; a test records it.

**How a held port fits the router of milestone 1.** It needs no new kind of port. A held port is a merged port whose changes are bags of messages (`begin`, `apply` with a command, `end`, each signed by its instrument), merged by union of bags ordered by instrument name. Union of bags is a commutative monoid, so `signature` accepts it. The substrate folds the messages of a step in that order: `begin` takes the hold if it is free, `apply` is obeyed from the holder or when nobody holds, `end` from the holder frees it. One instrument sends at most one message per step, so the order within a step never has to decide between two messages of the same instrument.

**How targeting works without the DOM.** As in the sandbox: the environment resolves what is under the instrument's point of action and puts it in the input (`press` with a target or none). The instrument copies the target's name into its effect. Pick-up binds the instrument's effects to every substrate whose port type is compatible with the instrument's effect type, each binding filtered by the target name. Type compatibility is thus checked at pick-up, and a numeric instrument is refused by a container substrate.

**How commands are typed at run time.** Shapes describe data. A command that holds a function, or a union of commands, is declared as an opaque type: a name and a test. Two opaque types are compatible when their names are equal. This is nominal typing, used only where structure cannot be compared.

**What "checkable lifecycle" means here.** The briefing's requirement 6: it must always be possible to pick up and to drop, and while holding, to begin and to end affecting a target. Pick-up and drop are bind and unbind, which always succeed. The rest is checked on samples by exploring the instrument's states: from every state reachable within a bounded number of sample inputs, a state that is not engaged must be reachable, and an engaged state must be reachable from the initial one. Like the law checks, this explores samples and proves nothing beyond them.

**What the ports must reproduce.** The five cases of `displacement-techniques-sandbox/packages/instrument/test/displace.test.ts`, and the cases of `brushetta/src/lib/add.test.ts` and `delete.test.ts`. Brushetta's module-level `chooseKind`, `cancelAdd`, `confirmDelete` and `cancelDelete` become inputs of the instruments, since an instrument's state changes only through its transfer function.

**Residual risks.**
- The message protocol of a held port costs one array per effect. Measured cost of a step in milestone 1 was 0.62 µs; the validation cases will report theirs.
- A refused `begin` is silent on the port. The instrument learns it only by reading the substrate's holder, which the environment must feed back as an input. Whether that reads well in a real interface is not testable here.
- Opaque types push part of the compatibility check from structure to names.

---

### Checkpoint 1: The instrument contract on the machine [x]

Implemented. `run` returns the two streams themselves, not functions that build them: they must share one run, so they are built together and consumed where `run` is called. `lifecycleViolations` returns two lists, the states that cannot reach an engaged state and those that cannot reach a state that is not engaged. The combinator `filterMap` was added.

**Files to create/modify**:
- Create `src/instrument.ts`: `Instrument<I, A, E>` (`initial`, and `transfer: (input, attrs) => [attrs, effect or none]`); `run(m, instrument, inputs)` returning functions that build the stream of effects and the stream of `attrs`; `mealy`, the combinator under it; `lifecycleViolations(instrument, { inputs, engaged, depth, key })`.
- Modify `src/index.ts`.
- Create `test/instrument.test.ts`.

**Acceptance Criteria**:
- The sandbox's contract test carries over: an instrument that counts its inputs threads its state from one input to the next and leaves its definition unchanged.
- One run feeds two consumers, of effects and of `attrs`, and the transfer function runs once per input, asserted by a counter.
- The heap has the same size after 10 and after 100000 inputs.
- `lifecycleViolations` reports nothing for an instrument that can always release, reports the stuck states of one that cannot, and reports an instrument that can never engage.
- `pnpm check` and `pnpm test` pass.

---

### Checkpoint 2: Substrates with merged and held ports, and pick-up [x]

Implemented. Deviations: `pickUp` takes the machine, the instrument and its inputs, and runs the instrument once: its effects and its state go through two channels of its own, so that a rebinding of a port does not restart the instrument in the middle of a gesture. Channels gained `close`, which `drop` uses so the same instrument can be picked up again. An instrument sends a `Grip` (`begin`, `apply`, `end`) and the held substrate signs it with the instrument's name. A substrate exposes `accept`, `current`, `states()` and, when held, `holder()`.

**Files to create/modify**:
- Modify `src/type.ts`: `stringType`; `opaqueType(name, is)`; compatibility of two opaque shapes by name.
- Modify `src/monoid.ts`: `bag(order)`, the bags of values kept in a given order, merged by union.
- Create `src/substrate.ts`: `actionViolations(act, merge, states, changes)` for the two laws of a monoid action; `mergedSubstrate(m, router, name, signature, initial, act, samples)`, which refuses an `act` that breaks them; the messages of a held port; `heldSubstrate(m, router, name, type, initial, act)`; both return the port's `bind`, a function building the stream of states, `current()`, and for a held substrate `holder()`; `pickUp(instrument name, effects, effect type, substrates)` returning which substrates were bound, which refused and why, and `drop`.
- Modify `src/index.ts`.
- Create `test/substrate.test.ts`; modify `test/type.test.ts` and `test/monoid.test.ts`.

**Acceptance Criteria**:
- `actionViolations` reports the action law for a clamping fold with the samples 9, +5, −5, and nothing for a plain sum.
- `mergedSubstrate` throws at declaration for that clamping fold.
- Two sources bound to a merged substrate give the same state for all 24 arrival orders of four changes.
- A held substrate obeys the commands of the instrument that began, refuses the `begin` and ignores the `apply` of a second instrument until the first sends `end`, and then accepts the second.
- An `apply` with no hold in force is obeyed.
- Two messages of two instruments that arrive in one step are applied in the order of the instruments' names, for both arrival orders.
- `pickUp` binds an instrument to the substrates of a compatible type and reports the others as refused with `type-mismatch`; after `drop`, no effect reaches any substrate.
- `pnpm check` and `pnpm test` pass.

---

### Checkpoint 3: Validation — displace, held and merged [x]

Implemented. One change to Checkpoint 2 came out of it: a command sent with `apply` is now obeyed from the holder only, and a single command outside a gesture is sent with a new grip, `once`. With the earlier rule, an instrument whose `begin` had been refused took over the substrate in the middle of its drag as soon as the holder released; a test records the case. `endoType` was added to the types. The container substrate of the last criterion is a stand-in until Checkpoint 4.

**Files to create/modify**:
- Create `src/chart.ts`: `Chart<V>`, `linearChart`, `offsetChart`, `clamp`, carried over from the sandbox's `chart.ts`.
- Create `examples/displace.ts`: `displaceHeld`, the sandbox's displace with its effects as messages for a held numeric substrate (`begin` at a press on a target, `apply` of "the value under the pointer minus the offset of the press" at each move, `end` at the release); `displaceMerged`, the same gesture emitting the difference of the chart's value between two pointer positions, for a merged numeric substrate.
- Modify `tsconfig.json`: include `examples`.
- Create `test/displace.test.ts`.

**Acceptance Criteria**:
- The five cases of the sandbox's `displace.test.ts` hold for `displaceHeld` on a held substrate: no change before a press; after a press on a target at value 200 with the pointer 5 pixels past it, a move of 10 pixels gives 300; no change after the release; a press with no target holds nothing; the instrument's state is unchanged by a move with nothing held except for the pointer position.
- A held numeric substrate whose `act` clamps to [0, 1000] stays at 1000 while the pointer is past the end and leaves 1000 only when the pointer comes back past the point where it reached it.
- A second `displaceHeld` that presses on the same substrate while the first holds changes nothing, and works once the first has released.
- Two `displaceMerged` instruments acting on one merged substrate move it by the sum of their displacements, for every arrival order of their moves.
- `lifecycleViolations` reports nothing for either instrument.
- `pickUp` refuses to bind `displaceHeld` to a container substrate.
- `pnpm check` and `pnpm test` pass.

---

### Checkpoint 4: Validation — Add and Delete on containers [x]

Implemented. Add and Delete send their command with `once`: neither holds the container over time, since Delete removes only at the confirmation.

**Files to create/modify**:
- Create `examples/container.ts`: the container commands (`add` of a kind at a place, `remove` of ids) as an opaque type; `containerSubstrate`, a held substrate over a list of items with ids; `add` and `remove`, the two instruments, whose inputs are `down`, `move`, `up` with the resolved hit (container name, kinds it can create, element under the pointer, place), plus `choose`, `confirm` and `cancel`; `marksOf(attrs)` for each, the representation: the ghost's place for Add, the hovered and pending elements for Delete.
- Create `test/container.test.ts`.

**Acceptance Criteria**:
- Add on a hit that offers one kind inserts at once at the hit's index; on a hit that offers several, it waits, and `choose` inserts the chosen kind at the place of the press; `cancel` inserts nothing; a hit that offers none does nothing.
- Add's marks hold the place it would insert at while it is over a container that offers a kind, keep it while a kind is being chosen, and are empty otherwise.
- Delete marks the element under the pointer; a sweep collects each element once, in the order met, and ignores the elements of another container; a release asks for confirmation; `confirm` removes exactly the collected elements; `cancel` removes nothing.
- The same two instruments act on two container substrates of different item types, with no change to their code.
- `drop` during a pending choice or confirmation leaves the container unchanged, and a new pick-up starts from the initial state.
- `lifecycleViolations` reports nothing for either instrument.
- `pnpm check` and `pnpm test` pass.
- `ast-grep` detects no unused imports and no unreachable code.

---

### Checkpoint 5: README and the state of the layers [x]

Implemented. The new example was compiled and run as written.

**Files to modify**:
- `README.md`: the instrument contract, the two kinds of port and when each applies, the action law and why clamping belongs to a projection, pick-up and drop, the lifecycle check and its limit, the three validation cases, and the table of layers.

**Acceptance Criteria**:
- Every code example of the README compiles and gives the values the README states, checked by compiling and running it as written.
- The README names what the validation cases do not cover: the DOM, a real device, and the sandbox and brushetta still using their own contracts.

---

## Dependencies

No new dependency.

## Assumption Validation

- **One message per instrument per step.** If an instrument must begin and apply in one step, the bag's order must also rank message kinds. The lever of Archie does not need it; a later instrument may.
- **The environment supplies the target.** Context acquisition from the interface (the white paper's section 5.8) is not built here. The ports take the hit as input, as the sandbox's `press` and brushetta's `PointerInput` already do.
- **Held ports and requirement 2.** A held port is order-dependent across steps by design and safe only because the hold excludes a second instrument. If Martin's model needs two instruments on one non-commutative substrate at once, the substrate's commands must be redesigned as commutative changes, which is the option he declined on 2026-11-19 for now.

## Decisions still reserved for Martin

- The constraint solver, before layer 4.
- When the sandbox and brushetta switch to `oldowan`.
