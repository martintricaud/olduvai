import { describe, expect, it } from 'vitest';
import { fromKeyboard } from '../src/keyboard';
import { createMachine } from '../src/machine';
import type { Machine, Stream } from '../src/machine';
import { min, or, sum, vector } from '../src/monoid';
import { fromPointer } from '../src/pointer';
import { axis, createRouter, levelPort, port, source, statePort } from '../src/routing';
import type { RuleLine } from '../src/routing';
import { from, map } from '../src/signal';
import { booleanType, scalarType, signature, vectorType } from '../src/type';

const collected = <A>(m: Machine, stream: Stream<A>): A[] => {
  const seen: A[] = [];
  m.output(stream, (value) => seen.push(value));
  return seen;
};

/** Node has no KeyboardEvent or PointerEvent: a plain event that carries the fields the adapters read. */
const dispatch = (target: EventTarget, type: string, fields: object = {}): void => {
  target.dispatchEvent(Object.assign(new Event(type), fields));
};

const AMOUNT = signature(scalarType, sum, [1, -2]);
const LEVEL = signature(booleanType, or, [true, false]);
const MOVEMENT = signature(vectorType(2), vector(2), [
  [1, 0],
  [-2, 3],
]);

/**
 * A router with three scalar ports `s`, `h` and `a`, the x axis of a movement bound to `s` by default,
 * and the Shift and Alt keys of a keyboard.
 */
const setup = () => {
  const m = createMachine();
  const router = createRouter(m);
  const keys = new EventTarget();
  const keyboard = fromKeyboard(m, keys, ['Shift', 'Alt']);
  const pointer = m.pushChannel<readonly number[]>('pointer');
  const x = axis(m, source('pointer', MOVEMENT, () => from(m, pointer)), 0);
  const s = router.open(port('s', AMOUNT));
  const h = router.open(port('h', AMOUNT));
  const a = router.open(port('a', AMOUNT));
  const unbindDefault = s.bind(x);
  return {
    m,
    router,
    x,
    s,
    h,
    a,
    unbindDefault,
    shift: keyboard.keys.Shift.level,
    alt: keyboard.keys.Alt.level,
    press: (key: string, repeat = false) => dispatch(keys, 'keydown', { key, repeat }),
    release: (key: string) => dispatch(keys, 'keyup', { key }),
    move: (dx: number) => pointer.push([dx, 0]),
    seen: { s: collected(m, s.stream()), h: collected(m, h.stream()), a: collected(m, a.stream()) },
  };
};

const X_TO = (name: string) => ({ source: 'pointer[0]', port: name });

describe('a rule with insteadOf', () => {
  it('sends a movement to s before Shift, to h and not s while Shift is down, and to s again after', () => {
    const { router, x, s, h, shift, press, release, move, seen } = setup();

    expect(router.rule({ while: shift, source: x, port: h, insteadOf: s }).ok).toBe(true);
    move(1);
    press('Shift');
    move(2);

    expect(router.bindings()).toEqual([X_TO('h')]);

    release('Shift');
    move(3);

    expect(seen.s).toEqual([1, 3]);
    expect(seen.h).toEqual([2]);
    expect(router.bindings()).toEqual([X_TO('s')]);
  });

  it('takes the repeated keydowns of a held key as one level: one keyup turns the rule off', () => {
    const { router, x, s, h, shift, press, release, move, seen } = setup();
    router.rule({ while: shift, source: x, port: h, insteadOf: s });

    press('Shift');
    press('Shift', true);
    press('Shift', true);
    move(1);
    release('Shift');
    move(2);

    expect(seen.h).toEqual([1]);
    expect(seen.s).toEqual([2]);
  });

  it('streams the routing table at each change, and its last value is the table after the flip', () => {
    const { m, router, x, s, h, shift, press } = setup();
    const tables = collected(m, router.changes());
    router.rule({ while: shift, source: x, port: h, insteadOf: s });

    press('Shift');

    expect(tables.at(-1)).toEqual([X_TO('h')]);
  });
});

describe('a rule without insteadOf', () => {
  it('lets one source feed two ports while its level is on', () => {
    const { router, x, h, shift, press, release, move, seen } = setup();
    router.rule({ while: shift, source: x, port: h });

    press('Shift');
    move(2);
    release('Shift');
    move(3);

    expect(seen.s).toEqual([2, 3]);
    expect(seen.h).toEqual([2]);
    expect(router.bindings()).toEqual([X_TO('s')]);
  });
});

describe('two rules on the same binding', () => {
  it('keep x bound to h, and away from s, until both levels are off', () => {
    const { router, x, s, h, shift, alt, press, release, move, seen } = setup();
    router.rule({ while: shift, source: x, port: h, insteadOf: s });
    router.rule({ while: alt, source: x, port: h, insteadOf: s });

    press('Shift');
    press('Alt');
    release('Shift');
    move(1);

    expect(router.bindings()).toEqual([X_TO('h')]);

    release('Alt');
    move(2);

    expect(seen.h).toEqual([1]);
    expect(seen.s).toEqual([2]);
    expect(router.bindings()).toEqual([X_TO('s')]);
  });

  it('send x to both h and a when two exclusive rules on different ports hold at once', () => {
    const { router, x, s, h, a, shift, alt, press, move, seen } = setup();
    router.rule({ while: shift, source: x, port: h, insteadOf: s });
    router.rule({ while: alt, source: x, port: a, insteadOf: s });

    press('Shift');
    press('Alt');
    move(1);

    expect(seen).toEqual({ s: [], h: [1], a: [1] });
  });

  it('let a rule that routes x to s outrank a rule that takes x from s', () => {
    const { router, x, s, h, shift, alt, press, move, seen } = setup();
    router.rule({ while: shift, source: x, port: h, insteadOf: s });
    router.rule({ while: alt, source: x, port: s });

    press('Shift');
    press('Alt');
    move(1);

    expect(seen).toEqual({ s: [1], h: [1], a: [] });
  });
});

describe('declaring a rule', () => {
  it('refuses a source that does not fit the port, and leaves both tables unchanged', () => {
    const { m, router, s, shift } = setup();
    const pen = m.pushChannel<readonly number[]>('pen');

    const verdict = router.rule({ while: shift, source: source('pen', MOVEMENT, () => from(m, pen)), port: s });

    expect(verdict).toEqual({ ok: false, reason: 'type-mismatch', at: '$', why: 'vector of 2 where scalar is expected' });
    expect(router.bindings()).toEqual([X_TO('s')]);
    expect(router.rules()).toEqual([]);
  });

  it('refuses a rule whose insteadOf port does not fit, before it binds the other port', () => {
    const { router, x, h, shift, press, move, seen } = setup();
    const pad = router.open(port('pad', MOVEMENT));

    expect(router.rule({ while: shift, source: x, port: h, insteadOf: pad })).toMatchObject({
      ok: false,
      reason: 'type-mismatch',
    });
    press('Shift');
    move(1);

    expect(seen.h).toEqual([]);
    expect(router.bindings()).toEqual([X_TO('s')]);
    expect(router.rules()).toEqual([]);
  });

  it('refuses a port that is closed', () => {
    const { router, x, h, shift } = setup();
    h.close();

    expect(router.rule({ while: shift, source: x, port: h })).toEqual({ ok: false, reason: 'closed' });
    expect(router.rules()).toEqual([]);
  });

  it('applies at once when declared while its key is already down, since the keyboard level has current', () => {
    const { router, x, s, h, shift, press, move, seen } = setup();
    press('Shift');

    router.rule({ while: shift, source: x, port: h, insteadOf: s });
    move(1);

    expect(seen).toEqual({ s: [], h: [1], a: [] });
  });

  it('takes a level without current as off until it produces a value', () => {
    const { m, router, x, s, h, move, seen } = setup();
    const held = m.pushChannel<boolean>('held');
    const level = source('held', LEVEL, () => from(m, held));
    held.push(true);

    router.rule({ while: level, source: x, port: h, insteadOf: s });
    move(1);

    expect(level.current).toBeUndefined();
    expect(seen).toEqual({ s: [1], h: [], a: [] });

    held.push(true);
    move(2);

    expect(seen).toEqual({ s: [1], h: [2], a: [] });
  });

  it('applies at once when its level is watched by another rule and is on', () => {
    const { router, x, s, h, a, shift, press, move, seen } = setup();
    router.rule({ while: shift, source: x, port: h, insteadOf: s });
    press('Shift');

    router.rule({ while: shift, source: x, port: a });
    move(1);

    expect(seen).toEqual({ s: [], h: [1], a: [1] });
  });
});

describe('the rule table', () => {
  it('lists the rules as data, and streams the list at each change', () => {
    const { m, router, x, s, h, a, shift, alt } = setup();
    const lists: (readonly RuleLine[])[] = collected(m, router.ruleChanges());

    router.rule({ while: shift, source: x, port: h, insteadOf: s });
    const second = router.rule({ while: alt, source: x, port: a });

    expect(router.rules()).toEqual([
      { while: 'keyboard:Shift', source: 'pointer[0]', port: 'h', insteadOf: 's' },
      { while: 'keyboard:Alt', source: 'pointer[0]', port: 'a' },
    ]);

    if (second.ok) second.revoke();

    expect(router.rules()).toEqual([{ while: 'keyboard:Shift', source: 'pointer[0]', port: 'h', insteadOf: 's' }]);
    expect(lists.map((list) => list.length)).toEqual([1, 2, 1]);
  });

  it('revoke removes the rule and restores the default binding when its level was on', () => {
    const { router, x, s, h, shift, press, release, move, seen } = setup();
    const declared = router.rule({ while: shift, source: x, port: h, insteadOf: s });
    press('Shift');
    move(1);

    if (declared.ok) {
      declared.revoke();
      declared.revoke();
    }
    move(2);
    release('Shift');
    press('Shift');
    move(3);

    expect(seen.h).toEqual([1]);
    expect(seen.s).toEqual([2, 3]);
    expect(router.bindings()).toEqual([X_TO('s')]);
    expect(router.rules()).toEqual([]);
  });

  it('does not restore a default binding that was unbound while the rule held', () => {
    const { router, x, s, h, shift, press, release, move, seen, unbindDefault } = setup();
    router.rule({ while: shift, source: x, port: h, insteadOf: s });
    press('Shift');

    if (unbindDefault.ok) unbindDefault.unbind();
    release('Shift');
    move(1);

    expect(seen).toEqual({ s: [], h: [], a: [] });
    expect(router.bindings()).toEqual([]);
  });

  it('keeps the heap at the same size after 10 and after 1000 flips of a rule', () => {
    const { m, router, x, s, h, shift, press, release, move } = setup();
    router.rule({ while: shift, source: x, port: h, insteadOf: s });
    const flip = (i: number): void => {
      press('Shift');
      move(i);
      release('Shift');
      move(i);
    };

    for (let i = 0; i < 10; i++) flip(i);
    const early = m.heapSize();
    for (let i = 0; i < 1000; i++) flip(i);

    expect(m.heapSize()).toBe(early);
  });
});

describe('a flip and a movement in the same machine step', () => {
  // One channel carries both the level and the movement, so one input changes both in one step.
  // The current choice: the rule applies in that step, the port's stream changes in the next one,
  // so the movement of the step of the flip still goes to the old port.
  it('sends the movement of the step of the flip to the old port, and the next one to the new port', () => {
    const m = createMachine();
    const router = createRouter(m);
    type Input = { readonly shift: boolean; readonly dx: number };
    const input = m.pushChannel<Input>('input');
    const level = source('input:shift', LEVEL, () => map(m, (each: Input) => each.shift, from(m, input)));
    const dx = source('input:dx', AMOUNT, () => map(m, (each: Input) => each.dx, from(m, input)));
    const s = router.open(port('s', AMOUNT));
    const h = router.open(port('h', AMOUNT));
    const seen = { s: collected(m, s.stream()), h: collected(m, h.stream()) };
    s.bind(dx);
    router.rule({ while: level, source: dx, port: h, insteadOf: s });

    input.push({ shift: true, dx: 5 });
    input.push({ shift: true, dx: 2 });

    expect(seen).toEqual({ s: [5], h: [2] });
  });
});

describe('a pointer button as a level', () => {
  it('sends x to h while the right button is down during a drag with the left one', () => {
    const m = createMachine();
    const router = createRouter(m);
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const x = axis(m, pointer.movement, 0);
    const s = router.open(port('s', AMOUNT));
    const h = router.open(port('h', AMOUNT));
    const seen = { s: collected(m, s.stream()), h: collected(m, h.stream()) };
    s.bind(x);
    router.rule({ while: pointer.right, source: x, port: h, insteadOf: s });

    dispatch(target, 'pointerdown', { button: 0, buttons: 1 });
    dispatch(target, 'pointermove', { movementX: 1, movementY: 0, button: -1, buttons: 1 });
    // A second button pressed during a drag arrives as a pointermove whose `buttons` has its bit.
    dispatch(target, 'pointermove', { movementX: 0, movementY: 0, button: 2, buttons: 3 });
    dispatch(target, 'pointermove', { movementX: 2, movementY: 0, button: -1, buttons: 3 });
    dispatch(target, 'pointermove', { movementX: 0, movementY: 0, button: 2, buttons: 1 });
    dispatch(target, 'pointermove', { movementX: 3, movementY: 0, button: -1, buttons: 1 });

    // The movement of the event that presses or releases the button precedes the level's change.
    expect(seen).toEqual({ s: [1, 0, 3], h: [2, 0] });
  });
});

describe('a rule over level ports', () => {
  it('moves Shift from level port a to level port b while Alt is down, without a Shift event', () => {
    const m = createMachine();
    const router = createRouter(m);
    const keys = new EventTarget();
    const keyboard = fromKeyboard(m, keys, ['Shift', 'Alt']);
    const shift = keyboard.keys.Shift.level;
    const a = router.open(levelPort('a'));
    const b = router.open(levelPort('b'));
    const seen = { a: collected(m, a.stream()), b: collected(m, b.stream()) };
    a.bind(shift);
    router.rule({ while: keyboard.keys.Alt.level, source: shift, port: b, insteadOf: a });

    dispatch(keys, 'keydown', { key: 'Shift', repeat: false });
    expect(seen).toEqual({ a: [true], b: [] });

    dispatch(keys, 'keydown', { key: 'Alt', repeat: false });
    expect(seen).toEqual({ a: [true, false], b: [true] });

    dispatch(keys, 'keyup', { key: 'Alt' });
    expect(seen).toEqual({ a: [true, false, true], b: [true, false] });
  });
});

describe('a rule into a state port', () => {
  it('moves a scalar source into a state port under min while a level is on, and revoking it gives Infinity back', () => {
    const m = createMachine();
    const router = createRouter(m);
    const shift = m.pushChannel<boolean>('shift');
    const step = m.pushChannel<number>('step');
    const grid = router.open(statePort('grid', signature(scalarType, min, [0, 5, Infinity])));
    const seen = collected(m, grid.stream());
    const verdict = router.rule({
      while: source('shift', LEVEL, () => from(m, shift)),
      source: source('step', AMOUNT, () => from(m, step), () => 15),
      port: grid,
    });

    shift.push(true);
    step.push(5);
    expect(seen).toEqual([15, 5]);

    if (verdict.ok) verdict.revoke();
    expect(seen).toEqual([15, 5, Infinity]);
  });
});
