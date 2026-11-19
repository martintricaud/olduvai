# oldowan

`oldowan` is a TypeScript library for instrumental interaction: interfaces in which the user picks up instruments and applies them to substrates, following Michel Beaudouin-Lafon's model and Martin Tricaud's extension of it (PhD dissertation, Université Paris-Saclay, 2024). It has no dependency at run time and no user interface.

The library is planned in five layers. Only part of the first exists.

| Layer | Content | State |
|---|---|---|
| 1 | Typed streams of changes with a declared merge | Merges (`src/monoid.ts`), the machine (`src/machine.ts`) and stream combinators (`src/signal.ts`) and run-time types (`src/type.ts`) exist |
| 2 | Routing from input devices to actions, rebindable at run time | The router (`src/routing.ts`) and a Pointer Events adapter (`src/pointer.ts`) exist; no MIDI or HID adapter yet |
| 3 | Composition with feedback | Not started |
| 4 | Constraints and bidirectional bindings | Not started |
| 5 | Instrument lifecycle | Not started |

## Merges

Two inputs can reach the same state with no defined order between them: two hands, two devices, two users. A stream therefore carries changes, and each stream declares how two changes merge. The merge must be a commutative monoid: `concat` is associative and commutative, and `empty` is neutral for it. Every arrival order of the same changes then gives the same state.

"Set the value to v" has no such merge, because the result depends on which change came last. A stream that can receive concurrent inputs carries displacements merged by addition, levels merged by maximum, or sets merged by union.

```ts
import { declared, record, vector, max } from 'oldowan';

// A pen's movement and pressure, merged field by field.
const motion = declared(record({ d: vector(2), p: max }), [
  { d: [1, 2], p: 0.2 },
  { d: [10, 20], p: 0.7 },
]);

motion.concat({ d: [1, 2], p: 0.2 }, { d: [10, 20], p: 0.7 }); // { d: [11, 22], p: 0.7 }
```

The provided monoids are `sum`, `max`, `min`, `or`, `union()`, `vector(n)` and `record(fields)`.

## What the law check does and does not show

`declared(monoid, samples)` applies the three laws to the samples and throws when one fails. `violations(monoid, samples)` returns the failed laws. Both detect a wrong merge such as "keep the last change". Neither proves anything about values that are not among the samples.

Numbers are compared up to rounding, because floating-point addition is associative only up to rounding: `(0.1 + 0.2) + 0.3` and `0.1 + (0.2 + 0.3)` differ in their last digit.

## The machine

The machine follows the reactive semantics of Async RaTT (Bahr and Møgelberg, "Asynchronous Modal FRP", ICFP 2023, https://arxiv.org/abs/2303.03170).

- An input arrives on a **channel**. One step of the machine handles one input on one channel. There is no global clock, and inputs on different channels are never simultaneous: they are handled in their order of arrival. A commutative merge is what makes that order irrelevant.
- A **delayed computation** carries a clock, the set of channels it waits on. It runs only in a step of one of those channels.
- A **stream** yields, each time its clock ticks, at most one value and its own continuation.
- An **output** is recomputed only in the steps of the channels its stream waits on.
- At the end of a step, every delayed computation that could have run in it is deleted, whether it ran or not. A program that only uses the combinators keeps a heap of constant size.

```ts
import { createMachine, from, interleave, scan, sum } from 'oldowan';

const m = createMachine();
const left = m.pushChannel<number>('left');
const right = m.pushChannel<number>('right');

// The total displacement from two hands. Every arrival order of the same inputs gives the same total.
const total = scan(m, (state, change: number) => state + change, 0, interleave(m, sum, from(m, left), from(m, right)));
m.output(total, (value) => console.log(value));

left.push(1); // 1
right.push(20); // 21
```

The combinators are `from`, `never`, `map`, `filter`, `refine`, `scan`, `interleave`, `snapshot`, `zipWith`, `switchTo` and `sampledBy`.

`sampledBy` is where a clock has a use: it merges what a stream produced between two ticks of another stream, for a consumer with its own rate, for example one that draws once per frame. It does not define simultaneity.

### A stream is a value of one step

A stream is a delayed computation, and it is deleted in the first step of its clock. A stream kept in a variable across that step is a past stream: advancing it throws. Build a stream where it is consumed, and keep the function that builds it, not the stream. This is why a source and a port each expose `stream()`, a function.

### Departures from the calculus

- A signal of the calculus has a value at every tick of its clock. A stream here may have none in a step, which is what lets `filter` and `sampledBy` drop steps without emitting a placeholder.
- The calculus lets `interleave` take any merge function. Here it takes a monoid, which must be commutative; `declared` checks that on samples.
- `switchTo` receives functions that build streams, not streams. A stream built in an earlier step may already have been deleted; one built in the step of the switch cannot have been.

### What TypeScript cannot guarantee

The calculus proves causality, productivity and the absence of implicit space leaks for programs that pass its type checker. TypeScript cannot check its typing rules. The machine refuses two violations when the code runs, by throwing: running a delayed computation that was deleted, which is what happens when a reference to a past stream is kept, and running one whose clock has not ticked. A closure that captures a large value and keeps it alive is not detected.

An action that combines two different streams with an operation that is not commutative, such as `snapshot` applying a gain to a displacement, depends on which input arrives first. This is a property of the inputs, not a defect the machine can remove.

## Types

A binding between a source and a port is checked when it is made, so types are values. `scalarType`, `booleanType`, `vectorType(n)`, `setType(of)` and `recordType(fields)` each hold a shape and a test that a value has it. `compatible(source, port)` is structural: kinds must be equal, vectors must have the same length, and a record source must have every field the port expects; it may have more. A refusal gives the path of the first mismatch.

`signature(type, merge, samples)` pairs a type with its merge. It throws when the merge breaks a law on the samples, or when a sample or a merged value does not have the type.

## Routing

A **source** is a named stream of changes with its signature. A **port** is a named input of an action with its signature. A router binds sources to ports.

- `router.open(port)` returns `bind` for that port and `stream()`, which builds the stream the action reads.
- `bind(source)` checks the shapes when it is called. It returns `{ ok: true, unbind }`, or `{ ok: false, reason: 'type-mismatch', at, why }`, or `{ ok: false, reason: 'already-bound' }`.
- Several sources bound to one port are interleaved with the port's merge.
- `bind` and `unbind` can be called while the program runs. A source that is unbound from a port still reaches its other consumers.
- The routing table is data: `router.bindings()` returns the list of `{ source, port }` names, and `router.changes()` builds a stream that produces the table at each change.

`fromPointer(machine, target)` declares the sources a pointer or a pen gives from the Pointer Events of a DOM target: `movement` (vector of 2, summed), `pressure` (scalar, maximum), `tilt` (vector of 2, larger of each component), `buttons` (boolean, or) and `wheel` (scalar, summed). It exposes movement and not position, because two positions have no commutative merge.

## Example: a second stream sets the gain of a movement

One hand moves a value; a continuous stream from the other hand sets the gain of that movement. The gain is a stream bound to a port, so the user can rebind it to another device while the program runs. This is `test/bimanual.test.ts`.

```ts
import { createMachine, createRouter, from, max, port, scalarType, signature, snapshot, source, vector, vectorType } from 'oldowan';

const m = createMachine();
const router = createRouter(m);

const MOVEMENT = signature(vectorType(2), vector(2), [[1, 0], [-2, 3]]);
const LEVEL = signature(scalarType, max, [0, 0.5]);

const pointer = m.pushChannel<readonly number[]>('pointer');
const knob = m.pushChannel<number>('knob');
const pressure = m.pushChannel<number>('pressure');

const delta = router.open(port('delta', MOVEMENT));
const gain = router.open(port('gain', LEVEL));
const scaled = snapshot(m, (d, g) => d.map((x) => x * g), delta.stream(), 1, gain.stream());
m.output(scaled, (move) => console.log(move));

delta.bind(source('pointer', MOVEMENT, () => from(m, pointer)));
const toKnob = gain.bind(source('knob', LEVEL, () => from(m, knob)));

knob.push(0.5);
pointer.push([10, 0]); // [5, 0]

// Rebind the gain to the pen's pressure while the program runs.
if (toKnob.ok) toKnob.unbind();
gain.bind(source('pressure', LEVEL, () => from(m, pressure)));
pressure.push(3);
pointer.push([10, 0]); // [30, 0]

gain.bind(source('pointer', MOVEMENT, () => from(m, pointer)));
// { ok: false, reason: 'type-mismatch', at: '$', why: 'vector of 2 where scalar is expected' }
```

## Commands

| Command | Effect |
|---|---|
| `pnpm install` | Installs the development dependencies. |
| `pnpm check` | Type-checks the sources and the tests. |
| `pnpm test` | Runs the unit tests. |
