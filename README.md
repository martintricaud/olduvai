# olduvai

`olduvai` is a TypeScript library for instrumental interaction: interfaces in which the user picks up instruments and applies them to substrates, following Michel Beaudouin-Lafon's model and Martin Tricaud's extension of it (PhD dissertation, Université Paris-Saclay, 2024). It has no user interface.

It is published on npm under the MIT license: `pnpm add olduvai`. The package holds the built `dist/` only.

It currently depends on no other package at run time. A package it depends on must be bundled into its build at build time, so that an application that installs `olduvai` installs no other package with it. Its exported functions and types must use only plain functions and plain data, never a value or a type from a bundled library. The reason is that an application can hold its own copy of the same library, and a value that a library checks with `instanceof` fails that check when it comes from the other copy.

The library is planned in five layers.

| Layer | Content | State |
|---|---|---|
| 1 | Typed streams of changes with a declared merge | Built: merges (`src/monoid.ts`), the machine (`src/machine.ts`), stream combinators (`src/signal.ts`), run-time types (`src/type.ts`) |
| 2 | Routing from input devices to actions, rebindable at run time | Built: the router with rules that change bindings while a level is on (`src/routing.ts`), and Pointer Events and Keyboard Events adapters (`src/pointer.ts`, `src/keyboard.ts`); no MIDI or HID adapter yet |
| 3 | Composition with feedback | Not built as a general construct; a substrate's state is a fold, which is one feedback loop |
| 4 | Constraints and bidirectional bindings | Built: settling (`src/constraint.ts`), and a substrate whose values are related by rules and links (`src/constrained.ts`) |
| 5 | Instrument lifecycle | Built ahead of layers 3 and 4, to validate the stream layer on existing instruments: the instrument contract (`src/instrument.ts`), substrates and pick-up (`src/substrate.ts`), the Add and Delete instruments over containers (`src/container.ts`), and the hosting of instruments in an application (`src/host.ts`) |

`docs/formalism.md` states the library's streams, substrates, instruments, routing, lifecycle contract and compositions in mathematical terms. Each statement is followed by the functions and source files that realize it, and carries one of three statuses: realized, checked on samples, or open. The document's figures use the notation of wiring diagrams that its Notation section defines.

## Merges

Two inputs can reach the same state with no defined order between them: two hands, two devices, two users. A stream therefore carries changes, and each stream declares how two changes merge. The merge must be a commutative monoid: `concat` is associative and commutative, and `empty` is neutral for it. Every arrival order of the same changes then gives the same state.

"Set the value to v" has no such merge, because the result depends on which change came last. A stream that can receive concurrent inputs carries displacements merged by addition, levels merged by maximum, or sets merged by union.

```ts
import { declared, record, vector, max } from 'olduvai';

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
import { createMachine, from, interleave, scan, sum } from 'olduvai';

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

- `router.open(port)` returns the port's `name` and `type`, `bind` for that port, `stream()`, which builds the stream the action reads, and `close()`.
- `bind(source)` checks the shapes when it is called. It returns `{ ok: true, unbind }`, or `{ ok: false, reason: 'type-mismatch', at, why }`, or `{ ok: false, reason: 'already-bound' }`.
- Several sources bound to one port made by `port` are interleaved with the port's merge: the port receives their changes, not their states. A state port, described below, receives the join of their states.
- `bind` and `unbind` can be called while the program runs. A source that is unbound from a port still reaches its other consumers.
- The routing table is data: `router.bindings()` returns the list of `{ source, port }` names, and `router.changes()` builds a stream that produces the table at each change.

`fromPointer(machine, target)` declares the sources a pointer or a pen gives from the Pointer Events of a DOM target: `movement` (vector of 2, summed), `pressure` (scalar, maximum), `tilt` (vector of 2, larger of each component), `buttons` (boolean, or) and `wheel` (scalar, summed). It exposes movement and not position, because two positions have no commutative merge. It also gives one level per button, `left`, `middle` and `right` (boolean, or), named for example `pointer:right`, as the keyboard adapter gives one level per key. Each level follows its bit of the event's `buttons` field on pointerdown, pointermove and pointerup, and produces a value only when that bit changes. Pointermove is included because a browser reports a second button pressed during a drag as a pointermove, not as a pointerdown. Every level turns off when the target loses focus. The primary button begins and ends a hold, so the buttons that can act as levels during a drag are the middle and right ones.

`fromKeyboard(machine, target, keys)` declares two sources for each key in `keys`, fed by the Keyboard Events of a DOM target. A key is named as `KeyboardEvent.key` reports it, for example `'Shift'`, `'q'` or `'ArrowUp'`. The source `keyboard:Shift` is the level of the key (boolean, or): it produces true on keydown, and false on keyup or when the target loses focus, since a key released while the window has no focus sends no keyup. The source `keyboard:Shift:presses` counts presses (scalar, summed): it produces 1 for each keydown that is not a repeat, so a held key counts once. The adapter ignores keys that are not in the list. It returns the sources under `keys`, indexed by key name, and `dispose`, which removes the listeners.

A level source may expose `current()`, which returns the last value the source produced. `source(name, signature, stream, current)` takes it as an optional fourth argument. The keyboard adapter gives `current` to each key's level, and the pointer adapter gives it to `left`, `middle`, `right` and `buttons`. A rule declared on a level that has `current` starts in the level's current state. A level without `current` counts as off until it produces a value.

`statePort(name, signature)` declares a **state port**: a port whose stream is the join, under the commutative monoid of its signature, of the last value of each source that feeds it, and the monoid's neutral element when no source feeds it. The signature is built with `signature`, so the monoid's laws are checked on its samples. `levelPort(name)` declares a **level port**, the state port of booleans under `or`: it is on while one of the sources that feed it is on. The port keeps the last value of each source that feeds it, and produces the join of those values each time one of them produces a value. A source that stops feeding the port, because it is unbound or because a rule moves it elsewhere, changes the join in the next step: a level port turns off if no other source is on, and a scalar state port under `min` gives `Infinity` if no other source feeds it. A source that begins to feed the port with a `current()` changes the join in the next step, as a level whose `current()` returns true turns a level port on; a source without `current` counts as the neutral element until it produces a value. The stream may produce the same value twice in a row, so a consumer that needs changes only compares each value with the previous one. A state port refuses a source whose type is not the port's, and the routing table lists its bindings like any other.

`axis(machine, source, i)` is the scalar source of the `i`-th component of a vector source. It is named after the vector source and its index, for example `pointer:movement[0]`, and it is merged by `sum`. A rule routes one axis of a device to one degree of freedom of an instrument, so the x and y of a pointer's movement can feed two different ports. The type check of `bind` refuses an axis on a vector port. `axis` throws when the source is not a vector or has no component `i`.

A **rule** changes a binding while a level is on. A level is a boolean source: a key's level, a pointer button's level, or any other boolean stream. `router.rule({ while: level, source, port, insteadOf })` declares that while `level` is on, `source` feeds `port`, and, if `insteadOf` is given, no longer feeds `insteadOf`. Without `insteadOf`, the source feeds both ports while the rule holds, so one device axis can drive two degrees of freedom at once. `port` and `insteadOf` are values returned by `router.open`. `rule` checks the source against both ports before it changes any binding, and returns `{ ok: true, revoke }`, or the refusal `bind` would give: `type-mismatch`, or `closed` for a port this router has not opened or has closed.

- The router keeps the last value of each level that a rule watches, because a stream carries changes and a rule needs a state. A level that no rule watched before starts in the state its `current()` returns: a rule declared while its key is already down applies at once. A level without `current` is taken as off until it produces a value. A rule declared on a level that another rule already watches starts in that level's current state.
- The router counts the rules that keep each binding on. A binding that two rules add stays until both levels are off, and a binding that two rules suspend comes back only when both levels are off. When one rule adds a binding and another suspends the same binding, the binding stays on.
- A rule suspends only a binding that `bind` made. The binding comes back when the level turns off, unless its `unbind` was called in the meantime.
- `revoke` removes the rule and, when its level was on, gives back the bindings it changed. Rules are not saved in this version: an application declares them at the pick-up of an instrument, since they name its ports, and revokes them at its drop. A rule may also be declared when a hold begins and revoked when it ends, when it only makes sense during the hold; the ports it names must be open at the time.
- The rule table is data: `router.rules()` returns the list of `{ while, source, port, insteadOf }` names, and `router.ruleChanges()` builds a stream that produces the list at each change. The routing table shows the bindings the rules currently produce.
- A rule applies in the step of its level's channel, and the port's stream changes in the step after. When one input changes both the level and a movement in the same step, that movement still goes to the old port. Two inputs on different channels are never in the same step, so this happens only when the level and the movement are computed from one channel.

## Example: a second stream sets the gain of a movement

One hand moves a value; a continuous stream from the other hand sets the gain of that movement. The gain is a stream bound to a port, so the user can rebind it to another device while the program runs. This is `test/bimanual.test.ts`.

```ts
import { createMachine, createRouter, from, max, port, scalarType, signature, snapshot, source, vector, vectorType } from 'olduvai';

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

## Instruments and substrates

An **instrument** is a state of its own and a pure transfer function. For each input, `transfer(input, attrs)` returns the next state and at most one effect for a target. It changes nothing itself. `run` folds it over a stream of inputs and gives two streams from that one run: the effects, and the successive states, which are what a representation of the instrument draws.

A **substrate** accepts effects through a port of one of two kinds.

| | Merged | Held |
|---|---|---|
| What it takes | Changes with a commutative merge | Commands of any type, including a function from state to state |
| Who may act | Several instruments at once | One instrument at a time, between its `begin` and its `end` |
| What makes the result defined | Every arrival order gives the same state | The hold excludes a second instrument |
| Built with | `mergedSubstrate` | `heldSubstrate`, `heldPerformer` or `heldFold` (see Holding) |

### The action law, and where a constraint goes

On a merged substrate a commutative merge is not enough. The fold that applies changes must be an action of the merge: applying `a` then `b` must equal applying their merge. A fold that clamps breaks this. From 9 in [0, 10], +5 then −5 gives 5, and their merge, 0, gives 9. `mergedSubstrate` checks the law on samples and refuses such a fold. A constraint on a merged substrate must therefore be a projection of its state, which is the subject of layer 4. A held substrate may clamp what it obeys, since one instrument acts at a time.

### Holding

An instrument sends a held substrate one of four grips: `begin`, `apply` with a command, `end`, or `once` with a command.

- `begin` takes the hold when it is free.
- `apply` is obeyed from the holder only. An instrument whose `begin` was refused does not take over when the holder ends.
- `end` from the holder frees the hold. Unbinding the holder also frees it: an instrument that is dropped, or that leaves the substrate, does not keep it.
- `once` is a single command with no gesture around it. It is obeyed while nobody else holds.

A held target comes in three forms, which all follow this protocol:

- `heldSubstrate` keeps the state in the machine, as the fold of the commands it obeyed.
- `heldPerformer` is for a state owned elsewhere and mutated in place, such as an application's document. It calls a function exactly once for each command it obeys. A fold with a side effect would run that effect once per consumer of the substrate's states.
- `heldFold` is for a state owned elsewhere whose fold the hold keeps between `begin` and `end`.

`heldFold(machine, router, name, commandType, { read, write, act })` should be used when the owner projects what it stores, for example an angle that wraps into one turn or a number rounded to its step. Commands must then act on the value the gesture has reached, not on what the owner stored: on a number stepped by 0.5, five commands of +0.1 from 5 must reach 5.5, while each +0.1 added to the stored 5 would be rounded back to 5. At `begin`, the hold's value is set to `read()`. At each `apply`, the value becomes `act(value, command)`, and `write(value)` is called once, in the same step; the owner projects the value it receives, and the hold keeps the unprojected one. A `once` with nobody holding acts on `read()` at that moment, and the result is written and not kept. At `end`, or when the holder is unbound, the value is forgotten, and the next `begin` reads the owner again. `current()` gives the hold's value during a hold and `read()` otherwise. `changes()` builds a stream that gives `{ from, to }` for each step that obeys a command, in the hold's terms, so that an application can sum the changes of a gesture, for example to draw the turns of a dial, without keeping a copy of the value. The owner is read and written once per step, whatever the number of consumers of `changes()`.

A refused `begin` produces nothing on the port. An instrument learns of it only if its environment feeds the substrate's `holder()` back to it as an input. An instrument sends at most one grip per step, or one list of grips per step, whose type is `gripListType(command)`. The grips of a list are obeyed in their order: this is how an instrument applies a last command and ends its hold in the same step.

### Picking up and putting down

`pickUp(machine, name, instrument, effectType, inputs, targets)` runs the instrument once and binds its effects to every target whose type is compatible with `effectType`. Each effect names the target it is for. It returns the targets that were bound, those that refused with the reason, the instrument's state, and `drop`. `drop` unbinds every target and stops the run; a later pick-up starts from the instrument's initial state.

An instrument does not find its target itself: its input carries what is under the pointer. The Targeting section below describes how an application resolves that from its interface.

```ts
import { clamp, createMachine, createRouter, endoType, from, gripType, heldSubstrate, linearChart, pickUp, scalarType } from 'olduvai';
import { displaceHeld } from './examples/displace';
import type { DisplaceInput } from './examples/displace';

const m = createMachine();
const ENDO = endoType(scalarType);

// A slider from 0 to 1000, at 200, that one instrument at a time may move.
const slider = heldSubstrate(m, createRouter(m), 'slider', ENDO, 200, (value: number, f: (v: number) => number) =>
  clamp(0, 1000, f(value)),
);

const inputs = m.pushChannel<DisplaceInput>('hand');
const hand = pickUp(m, 'hand', displaceHeld, gripType(ENDO), from(m, inputs), [slider]);
hand.bound; // ['slider']

const chart = linearChart([0, 1000], [0, 100]); // 10 values per pixel
inputs.push({ kind: 'move', p: { x: 25, y: 0 } });
inputs.push({ kind: 'press', target: { name: 'slider', chart, value: slider.current() } });
inputs.push({ kind: 'move', p: { x: 35, y: 0 } });
slider.current(); // 300
slider.holder(); // 'hand'

inputs.push({ kind: 'release' });
hand.drop();
```

### Composing instruments in series

`series(first, second)` is an instrument made of two instruments whose effects are lists. For each input it runs `first`, then runs `second` once per effect in the list `first` gave, in order, with the state of `second` carried from one run to the next. It gives the lists of `second` joined in order, and no effect when `first` gives none or when the joined list is empty. Its state is the pair of the two states. `single(instrument)` gives the same instrument with each effect as a list of one, so that an instrument with single effects can be a stage. `gatherGrips(instrument)` ends a composite whose last stage is a displacement instrument: it joins the grip lists of one step into one list for their target, and it throws an error when one step addresses two targets.

The effects are lists because a stage may have to say two things in one step. Grip lists already solve the same problem at the output end, where an instrument applies a last command and ends its hold in one step. `pickUp` pushes one addressed effect per step, so a composite that ends in a displacement instrument must give one addressed list per step, which is what `gatherGrips` does.

In the reading of white paper §7.3, series composition is Kleisli composition for lists, and the bare pointer, a stage that passes each input on unchanged, is its unit; the tests check associativity and the unit on samples only.

### Targets that come and go

An interface mounts and removes widgets while instruments are in hand. `pickUp` returns `reach(target)`, which binds the instrument to a target that appeared after the pick-up, and `leave(name)`. A substrate returns `dispose`, which stops it and frees its name, so that a target created later under the same name is reachable. A port of a router can be closed for the same reason.

A channel's name is free again once the channel is closed. Computations wait on a channel by an identifier that no other channel ever has, so a channel that takes a freed name wakes nothing that waited on the closed one.

### Displacement instruments

`src/displacement.ts` holds the contract of the instruments that move a numeric value while the user drags, carried over from `displacement-techniques-sandbox`: a transfer function gives the next state and a function from the target's value to its next value. `Displacement<A>` adds what an environment needs to host such an instrument: its gain, its point of action, and the conversion of its points from one frame to another.

`displacementInstrument(definition)` runs any such instrument against held targets, with no change to its transfer function. A press on a target begins the hold, each later input applies the function the transfer returned, and the release ends the hold. The target of a press may carry `snap`, the multiple the target offers to an instrument that snaps. Its input carries the name of the target the instrument holds, which the environment knows; a second kind of input converts the points of the state to another frame. It sends each step's grips as one list, of type `displacementGrip`.

Four more kinds of input modulate and cancel a drag:

- `{ kind: 'gain', value }` sets a gain, 1 until the first one arrives. During a hold, each movement of the pointer along the axis is multiplied by this gain before the instrument's transfer function receives it, so no instrument needs to change; movement across the axis, which an instrument may read for a purpose of its own such as changing its own speed, is not multiplied. The fed gain multiplies the instrument's own gain, `Displacement.gain`; `displacementGain(definition, state)` gives the product. A gain acts on the movements that follow it and not on earlier ones: on a slider at 100 with one value per pixel, a gain of 2 fed before a move of 10 pixels gives 120, and fed after it gives 110. A router can bind any level source to this input, such as a modifier key from `fromKeyboard`.
- `{ kind: 'abort' }` cancels the drag. The instrument keeps the target's value at the press, and on an abort during a hold it sends two grips in one step: an `apply` of the constant function that gives that value, then an `end`. The instrument is then released, as after a release.
- `{ kind: 'level', name, on }` is a named boolean input of the instrument's definition, such as `snap`. The host feeds it inside a `feed`, like a move, from a router level port (`levelPort`, see Routing), so that any boolean sources, such as keys, buttons or a level the host computes, can modulate the definition. The definition receives it in and outside a hold, and during a hold the function it returns is applied to the target. A definition ignores the names it does not read.
- `{ kind: 'quantity', name, value }` is a named numeric input of the instrument's definition, such as the step to snap to. The host feeds it inside a `feed`, like a level, from a router state port (`statePort`, see Routing), so that the join of several numeric sources, such as the smallest of several steps under `min`, can modulate the definition. The definition receives it in and outside a hold, and during a hold the function it returns is applied to the target. A definition ignores the names it does not read.

`displacementOnPlane(definition)` runs the same instruments against the elements of a container whose elements have a position, such as the vertices of a drawing or the panels of an interface. A position has one number per screen axis. The instrument runs once per axis, with no change to its transfer function: each run receives the pointer with its own axis first and the element's number along that axis. The two functions the runs return make one function on the position, which the container receives as a `move` command. An element that moves along one axis only gives the other run no target. The container is held from the press to the release. `marksOfDisplacement` gives the mark of the element held, or of the element under the pointer.

### Several values moved through ports

`displacementInstrument` reads one stream of pointer positions, so a router has nothing to rebind inside it once a drag has begun. `displaceValues(names, domains)` is an instrument whose degrees of freedom are ports instead: it holds a group of named numbers, and it has one movement port per number. Which source feeds which port is the router's business, so a rule can change it during a drag without interrupting the hold.

- `openValuePorts(router, instrument, names)` opens one port per name, named `${instrument}:${name}`, where `instrument` is the name the instrument is picked up under. Each port carries a scalar movement in pixels, merged by `sum`. It returns the ports under `ports`, indexed by name, and `close`, which closes them at the drop. The instrument itself does not open them: it stays a state and a pure step, which tests and `lifecycleViolations` run without a machine or a router.
- `inputsOf(machine, ports, controls)` builds the instrument's input stream: the stream of each port, tagged with its name, interleaved with a stream of controls. A `press` names the group target to hold and carries the group's values at the press; a `release` ends the hold; an `abort` cancels it. Several ports can receive a movement in one step, since one pointer event moves both axes, so the input of a step is a list of these inputs. The list is ordered: the press first, then the movements by name, then the release, then the abort.
- During a hold, the pixels received on the port of `k` become a change of `k` through the chart of `domains[k]`. The change is relative: it moves `k` from its current value. A number whose port stops receiving movement therefore stays where it is, while the others continue from where they are.
- Each step sends at most one list of grips, of type `valuesGrip(names)`: `begin` at a press, one `apply` whose `Changes` command has a function for each number that moved in the step, and `end` at a release. On an abort during a hold, it sends an `apply` of the constant functions that give the values at the press, then an `end`. A press during a hold is ignored, and so are movements outside a hold and movements of 0 pixels.
- `marksOfValues(state)` gives what a representation draws: the group held, and the numbers the last step moved. Which sources are bound to which ports is in the router's table, `router.bindings()`.

The target is a group of a constrained substrate (see Constraints), whose command type `changesType(ids)` matches `valuesGrip(names)` when the group and the instrument name the same numbers. A colour swatch that moves saturation and value, and hue while Shift is down, is a table of two bindings and one rule:

```ts
import { axis, constrainedSubstrate, createMachine, createRouter, displaceValues, fromKeyboard, fromPointer,
  from, inputsOf, interval, cyclicReals, Cyclic, openValuePorts, pickUp, Range, valuesGrip } from 'olduvai';
import type { ValuesControl } from 'olduvai';

declare const swatch: HTMLElement; // the element the user drags on

const m = createMachine();
const router = createRouter(m);
const names = ['h', 's', 'v'] as const;
const colour = constrainedSubstrate(m, router, 'colour', { h: 120, s: 0.5, v: 0.5 }, {
  allowed: { h: new Cyclic(360), s: new Range(0, 1), v: new Range(0, 1) },
  rules: [],
  groups: { hsv: names },
});
const pointer = fromPointer(m, swatch);
const keyboard = fromKeyboard(m, swatch, ['Shift']);
const x = axis(m, pointer.movement, 0);
const y = axis(m, pointer.movement, 1);

const { ports, close } = openValuePorts(router, 'pad', names);
ports.s.bind(x); // x → s
ports.v.bind(y); // y → v
router.rule({ while: keyboard.keys.Shift.level, source: x, port: ports.h, insteadOf: ports.s }); // while Shift: x → h insteadOf s

const controls = m.pushChannel<ValuesControl>('pad:controls');
const pad = pickUp(m, 'pad', displaceValues(names, { h: cyclicReals(360), s: interval(0, 1), v: interval(0, 1) }),
  valuesGrip(names), inputsOf(m, ports, from(m, controls)), Object.values(colour.targets));
controls.push({ kind: 'press', to: 'colour.hsv', values: colour.current() });
```

The hold is on the group from the press to the release. When Shift goes down during the drag, the rule moves x from the port of `s` to the port of `h`, and the next pixels change the hue; `s` stays at its last value. A rule without `insteadOf` makes x feed both ports, so one axis moves two numbers at once. The instrument applies only the chart of each domain, as every displacement instrument does; the target is responsible for `into`. The constrained substrate keeps each value in its allowed set and does not apply `into`. The allowed set `Cyclic(360)` does for the hue what `cyclicReals(360)` does for a single target: a hue moved past 360 continues from 0.

### Domains

A numeric target declares a `Domain`: the set of numbers its value belongs to, and how a drag moves through that set. A domain has a name, a function `into` that gives the member that stands for any number, and a chart that says how far a value moves per pixel of drag. A displacement instrument reads the chart and computes a number; the target applies `into` to that number, because the instrument does not know the set.

| Constructor | Set | A drag of equal length |
|---|---|---|
| `reals(step)` | every real number | adds an equal amount |
| `atLeast(min, step)` | the reals from `min` up | adds an equal amount, and stops at `min` |
| `interval(min, max)` | the reals from `min` to `max` | adds an equal amount; 200 pixels cover the interval |
| `ratio(min, max)` | the same set, for a quantity compared by ratio | multiplies by an equal factor; 200 pixels cover the interval |
| `whole(domain)` | the integers of another domain | as that domain, then rounded |
| `cyclic(n)` | the integers modulo `n` | adds an equal amount and continues from 0 past `n - 1`; 200 pixels make one turn |
| `cyclicReals(period)` | the reals modulo `period`, from 0 up to `period` excluded | adds an equal amount and continues from 0 past `period`; 200 pixels make one turn |
| `turns(period)` | every real number, for an angle that keeps its count of turns | adds an equal amount; 200 pixels add `period` |
| `oneOf(n)` | the integers from 0 to `n - 1`, the indices of `n` options; `oneOf(2)` is the boolean domain | adds an equal amount, then rounded, and stops at 0 and `n - 1`; 200 pixels go from the first index to the last |

A domain is not yet a run-time type: a binding still checks only that a value is a scalar.

### Type

`typeInstrument` holds a text. Its inputs add a character, remove the last one, or remove them all. A press on an element sends the text to the element's container in a `write` command, the fourth command a container obeys; the element decides what the text means to it. After a press that sent the text, the text stays, so that it can be sent to another element, and the next character replaces it. `marksOfType` names the element a press would write to.

### Selection

`createSelection(machine, router, name, initial)` is a held substrate whose state is a set of names, such as the names of the targets that one drag should move together. `chosen()` gives the set it holds now. It obeys three commands: `add` merges names into the set by union, `remove` takes names out of it, and `replace` makes them the whole set.

`select(name)` is the instrument that writes to the selection called `name`. Each of its inputs is one of the three commands, which it sends as a `once` grip; it never holds the selection. Two `add` of different names give the same set in either order, because union is commutative. The selection is held and not merged because `remove` and `replace` do not commute with `add`, so no commutative merge of the three commands exists.

### Checking the lifecycle

`lifecycleViolations(instrument, { inputs, engaged, depth })` explores the states the instrument reaches within `depth` of the sample inputs. It returns the states from which no engaged state can be reached, and those from which no state that is not engaged can be. Picking up and putting down are bind and unbind, which always succeed. The check explores samples and proves nothing about other inputs.

### Validation cases

The instruments that existed before the library are re-expressed against it, with the cases of their original tests carried over. Displace is in `examples/`; Add and Delete are in the library.

| Case | Source | What it shows |
|---|---|---|
| `displaceHeld` on a held slider | `displacement-techniques-sandbox/packages/instrument` | The sandbox's behaviour, bounds included; a second instrument is refused while the first holds |
| `displaceMerged` on a merged slider | the same gesture, sending differences | Two instruments move one substrate at once, with the same result for every interleaving of their moves |
| `addInstrument` and `removeInstrument` on containers (`src/container.ts`, part of the library) | `brushetta/src/lib/add.ts`, `delete.ts` | The same two instruments act on a container of layers and on a container of vertices; their marks (ghost, hovered, pending) are a function of their state |

These cases do not cover the DOM or a real device: every test uses synthetic inputs. The sandbox and brushetta still use their own contracts.

## Constraints

`constrainedSubstrate(machine, router, name, initial, relations)` holds several values related by rules. Each value is a held target, so a displacement instrument acts on a number with no change, and several instruments may hold different values at once. `groups` declares held targets over several values, for an instrument that moves them together, such as the two numbers of a position.

```ts
import { above, constrainedSubstrate, createMachine, createRouter, equal, Range } from 'olduvai';

const m = createMachine();
const boxes = constrainedSubstrate(m, createRouter(m), 'boxes', { a: 0, b: 60, c: 130 }, {
  allowed: { a: new Range(0, 400), b: new Range(0, 400), c: new Range(0, 400) },
  rules: [above('a before b', 'a', 'b', 50), above('b before c', 'b', 'c', 50)],
});

// While the program runs: tie two boxes. The tie breaks when the hand is more than 40 away from what it holds.
boxes.link({ id: 'tie', strength: 40, rules: [equal('tie', 'a', 'b', 60)] });
boxes.unlink('tie');
```

### Settling

- A rule **narrows** what is still allowed for each value it relates. It has no direction, so a ring of rules needs no special case.
- A hand is a **wish**: it asks its value to be as near as possible to where the hand is. Only input moves a hand.
- Every value also wishes to stay where it was, at a lower rank. `stay` lowers that rank further for a value that is computed from the others.
- Wishes are granted by rank, from the highest. Wishes of equal rank give way together, by the same amount. Two hands that disagree therefore meet halfway, in either order of arrival.

This is a constraint hierarchy (Borning, Freeman-Benson and Wilson 1992) whose ranks are ordered and not weighted. Which constraint computes which value, for a given gesture, is a method graph (Sannella, "SkyBlue", UIST 1994).

Moves settle from the values at the moment a hold last began or ended. A hand that goes back undoes what it pushed. Values that no rule relates to a hand are not touched.

A value is a number with a `Range` or a `Cyclic` set, or anything for which an `Allowed` set is written: how two sets meet, which member is nearest, and how far apart two values are. `new Cyclic(period)` holds the reals modulo `period`, such as hues: the nearest member of any number is that number wrapped into [0, period), as `cyclicReals` wraps it. Its `distance` is the shorter way round the circle, so 350 and 10 are 20 apart, and its `meet` with a `Range` shorter than the period is that range wrapped onto the circle. `examples/histomages/field.ts` writes an `Allowed` set for a property of 12,288 pixels.

### Links

A link is a set of rules that can be added and removed while the program runs, and that can break. `strength` is the distance between a hand and what it holds beyond which the link gives way. The weakest link that causes the distance breaks; between equal ones, the furthest from the hand. `grip` gives the same limit to the hold itself: whether a hand loses the value or a link breaks depends only on which is weaker. A hold on a group is measured over all its numbers, so for a position it is a distance on screen. A grip that can break holds numbers only.

### Holds

A value is in one hold at most. A hold on a group has the values of the group that no other hold had when it began, and keeps exactly those until it ends: a value that another hand releases in the meantime does not join it. A `begin` that finds every value held elsewhere takes nothing. Without this, a value held alone could still be moved through a group that contains it.

This is what makes one instrument on a group the same thing as one instrument per value. `test/hold.test.ts` checks it as a law: n `displaceValues` on n values and one `displaceValues` on their group, fed by the same pointer, give every value the same number after every move, under rules and limits, with aborts, and while another hand holds one of the values. The group settles the rules once per move, the n instruments n times.

`slack` says how far what a hand asks may get from what it holds. It is a function of the name held, read at each move, so a program can change it while it runs.

| `slack` | At a limit | On the way back |
| --- | --- | --- |
| Infinity (when absent) | What the hand asks keeps growing; `gap()` gives the distance | Nothing moves until the hand is back where the value stopped. The same position of the hand always gives the same value, so going back to the start undoes the move |
| 0 | What the hand asks stays on the value | The value moves at once. The hand has slid on what it holds |
| d | What the hand asks stops d beyond the value | The value moves after d |

The limit can be a value's own allowed set or the effect of a rule on another value, which a chart that clamps cannot express. Each value follows on its own: a group that followed as a whole would break the law above.

Beginning and ending a hold never call the solver. Relations without a solution can refuse a movement, and `refused()` says why, but they cannot keep a value in the hand.

`put(values)` asks for values from outside, as a hand that lets go at once: the rules hold afterwards.

### Limits

- A `Range` has no holes. "Beside or below" is a choice between two ranges and cannot be a rule, so boxes that avoid each other in two dimensions are not covered.
- A `Cyclic` set is the whole circle or one arc of it. Two arcs whose common part is in two pieces meet as an empty set, so settling refuses or gives way further than needed. This needs two arcs that are together longer than the circle; one hand on a value and the value's wish to stay never make them. The rules `equal`, `above` and `bijection` read their sets as ranges, so they must not relate a value whose set is `Cyclic`.
- `bijection` relates two sides by any pair of inverse functions. It concludes only when one side is known. A movement it cannot satisfy is refused; it does not stop at the nearest possible value.
- A `Domain` of integers has no `Allowed` set yet.
- Parts of one value that share a wish, such as the pixels of a field, all give way by the same amount.
- Lengths and angles between points, as in a pinch on a lattice, are not covered.

### Checking the contract

`traps(contract, goals)` visits every state that the given events can reach and reports those from which a goal is out of reach, with a shortest list of events that leads there. A goal is `possible` (some events lead there) or `forced` (the user gets there whatever the world does after each action). `lifecycleViolations` checks an instrument alone; this checks it together with what it acts on.

| Case | Source |
|---|---|
| Rubber bands tied and untied at run time | dissertation, figure 9.8 |
| Two swatches that keep a distance in brightness | dissertation, section 9.2.3 |
| Five boxes that push each other and never overlap | brushetta's requirement that two boxes of one interface layer never overlap |
| The macro-slider of Muesli with a band between two sliders | dissertation, chapter 6 |
| Histomages: views of one image, edited in any of them, under a held average brightness | dissertation, figure 9.9 |

`examples/histomages/` is a complete page. Select, Move and Paint are instruments, the selection is a held substrate and the image is a constrained one. `node examples/histomages/build.mjs` writes it to one file, `index.html`. On 12,288 pixels a move took about 2 ms, and 15 ms under a held average, measured in Node.

## Targeting

An instrument acts on what is under it, and shows marks where the data it holds is displayed. Both come from one relation that a widget declares through a **view**: its `graph()`, a list of pairs of an element and a rectangle that draws it. An element drawn in several places has a pair for each. A view lists only the elements it draws.

The graph denotes a correspondence F from the elements a view draws to the points of the plane: F(i) is the union of the rectangles paired with i. Its converse F˘ goes from the plane to the elements: F˘(p) is the set of elements with a rectangle that holds the point p. The library derives four operators from the graph: the image and the upper inverse of each of the two correspondences. A view never supplies them.

| Operator | Meaning, for a set of elements J and a region A | Gives | Used for |
|---|---|---|---|
| `correspondence(view).image(ids)` | F[J], the union of F(i) for i in J | The rectangles of the elements named | Drawing marks |
| `correspondence(view).upperInverse(region)` | F⁺(A) = { i : F(i) ⊆ A } | The elements whose every rectangle lies in the region | Selection by enclosing |
| `converse(view).image(region)` | F˘[A] = { i : F(i) meets A } | The elements with a rectangle that meets the region | Finding the target; selection by touching |
| `converse(view).upperInverse(ids)` | F˘⁺(J) = { p : F˘(p) ⊆ J } | A test on a point: every element drawn there is among those named | Limiting where an instrument may act |

The image of each correspondence is left adjoint to its upper inverse. For every set J of elements the view draws, and every region A:

- F[J] ⊆ A exactly when J ⊆ F⁺(A);
- F˘[A] ⊆ J exactly when A ⊆ F˘⁺(J).

Both hold for every view, because the four operators read the same graph. The tests check them on samples.

A region is a rectangle or a disc, and a point is a disc of radius 0. A point belongs to a rectangle on its left and top edges and not on its right and bottom ones, so that two adjacent rows never both hold it. A rectangle of zero size therefore holds no point: only a disc of positive radius, or a rectangle around it, meets it.

`nearest(view, region)` gives the element, among those the region meets, whose rectangle is closest to the centre of the region. A rectangle that holds the centre is at distance 0. On a tie it gives the first element in the order of the graph. It gives `undefined` when the region meets nothing.

The tolerance for picking belongs to the instrument, not to the view. A view draws each element where it is, as a rectangle of zero size if the element is a point, and each instrument states how far from the pointer it reaches.

A view may also state whether the order of its elements on screen is their order in the data (`ordered`, false when absent), and the axis along which they follow one another (`axis`, `y` when absent). Where the order is not that of the data, a hit carries no rank, and Add adds at the end.

### In a DOM

`src/dom.ts` is the only module that knows the DOM. A widget marks the element that shows a container with `data-container`, and each element it shows with `data-element`.

- `domView(root)` builds the view of such a widget. Its graph pairs each node marked with `data-element` with the node's box. It is ordered along `y` unless the options say otherwise.
- `hitAt(views, target, x, y, kindsOf, radius)` gives what is under a point, starting from the node the browser found there, so the widget in front answers. The element is that of the nearest ancestor marked with `data-element`. A widget that draws its elements itself, such as a canvas, has no such node: it registers a view written by hand, and the element is `nearest(view, disc)` for the disc of `radius` around the point.
- `takePointer(target, views, kindsOf, onInput, options)` turns pointer events into the inputs of the container instruments. While attached, it takes the events aimed at a container's widget, so the widget's own controls do not act. The option `accepts` limits what it takes: an event whose hit `accepts` refuses is left alone. The option `capture` keeps the pointer on the node pressed until the release. The option `radius`, 0 by default, is the radius of the instrument's footprint, a disc around the pointer; `listen` and `displacement` of a host take the same option.
- `nestingViolations(root)` reports the marks for which walking up from the pointer would give a wrong target.

Measured in Chromium on rows 18 pixels high: finding what is under a point costs about 1 µs whatever the number of rows; scanning a rectangle costs 0.6 ms for 1000 rows and 2.7 ms for 5000.

A data part is a container or one of its elements. A field of an element is not addressable yet.

## Hosting

`createHost(options)` in `src/host.ts` gathers what an application needs to host instruments over containers whose state it owns. Each call returns a new host, and two hosts share no state.

| Member | What it holds or does |
|---|---|
| `machine`, `router`, `views` | One machine, its router, and the views of the interface |
| `registerContainer`, `registerPlaced`, `registerWritten` | Register a container under a name by what it can do: create and remove elements, move an element that has a position, or write a text to an element. The host creates the held target of that name, which performs each command it obeys on the container registered under the name at that moment |
| `enrol`, `enrolPlaced`, `enrolWritten`, and the lookups `enrolled`, `holds`, `placedIn`, `writtenIn`, `writtenNames` | The registries alone, with no target. Each registration returns its disposer, which removes the entry unless a later one has replaced it |
| `claim`, `claimed` | The containers that the instrument in hand acts on itself, and that a default instrument therefore leaves |
| `targets()` | The held targets created so far, for `pickUp` |
| `registerView`, `listen` | Declare a view, and feed an instrument the pointer inputs of `takePointer` over those views |
| `displacement(name, definition, options)` | Hosts a displacement instrument over the containers whose elements have a position (see below) |

The option `onWrite` receives, after each `write` command, whether the element took the text.

`displacement(name, definition, options)` runs `displacementOnPlane(definition)` and returns four functions. The option `radius` is the radius of the instrument's footprint, as for `takePointer`.

- `attach(target, show)` picks the instrument up onto `targets()` and listens to the pointer on `target`. `show` receives the instrument's marks while it is selected. It returns the function that puts the instrument down.
- `select()` makes the instrument take every container whose elements have a position, and returns the function that deselects it. Before that, it takes only the containers registered with `always`. It never takes a claimed container.
- `takes(hit)` says whether the instrument takes a hit.
- `input(input)` feeds the instrument one pointer input directly, as `listen` does.

At a press, an element whose container gives no chart moves one pixel of its view per pixel of the pointer.

## Commands

| Command | Effect |
|---|---|
| `pnpm install` | Installs the development dependencies, then builds the package through the `prepare` script. |
| `pnpm build` | Writes the package to `dist/`: the bundled code in `dist/index.js`, its source map, and one declaration file per module of `src/`. |
| `pnpm dev` | Rebuilds `dist/index.js` on every save. It does not rewrite the declaration files, so a change to an exported type needs `pnpm build`. |
| `pnpm check` | Type-checks the sources and the tests. |
| `pnpm test` | Runs the unit tests. |
