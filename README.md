# oldowan

`oldowan` is a TypeScript library for instrumental interaction: interfaces in which the user picks up instruments and applies them to substrates, following Michel Beaudouin-Lafon's model and Martin Tricaud's extension of it (PhD dissertation, Université Paris-Saclay, 2024). It has no dependency at run time and no user interface.

The library is planned in five layers. Only part of the first exists.

| Layer | Content | State |
|---|---|---|
| 1 | Typed streams of changes with a declared merge | Merges exist (`src/monoid.ts`); the stream machine does not yet |
| 2 | Routing from input devices to actions, rebindable at run time | Not started |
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

## Design reference

The stream machine of layer 1 will follow the reactive semantics of Async RaTT (Bahr and Møgelberg, "Asynchronous Modal FRP", ICFP 2023, https://arxiv.org/abs/2303.03170). That calculus has no global clock: one step handles one input on one channel, and inputs on different channels are ordered by arrival. A commutative merge is what makes that order irrelevant.

## Commands

| Command | Effect |
|---|---|
| `pnpm install` | Installs the development dependencies. |
| `pnpm check` | Type-checks the sources and the tests. |
| `pnpm test` | Runs the unit tests. |
