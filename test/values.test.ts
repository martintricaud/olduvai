import { describe, expect, it } from 'vitest';
import { constrainedSubstrate } from '../src/constrained';
import { Cyclic, Range } from '../src/constraint';
import type { Allowed } from '../src/constraint';
import { interval, ratio } from '../src/domain';
import { lifecycleViolations } from '../src/instrument';
import { createMachine } from '../src/machine';
import { or, vector, violations } from '../src/monoid';
import { axis, createRouter, source } from '../src/routing';
import { from } from '../src/signal';
import { pickUp } from '../src/substrate';
import { booleanType, signature, vectorType } from '../src/type';
import {
  displaceValues,
  inputsOf,
  marksOfValues,
  openValuePorts,
  valuesEngaged,
  valuesGrip,
  valuesInputMerge,
} from '../src/values';
import type { ValuesControl, ValuesEvent, ValuesInput } from '../src/values';

const NAMES = ['h', 's', 'v', 'a'] as const;
/** 360 degrees over 200 pixels, and each of s, v and a from 0 to 1 over 200 pixels. */
const DOMAINS = { h: interval(0, 360), s: interval(0, 1), v: interval(0, 1), a: interval(0, 1) };
const INITIAL = { h: 120, s: 0.5, v: 0.5, a: 1 };
const LEVEL = signature(booleanType, or, [true, false]);
const MOVEMENT = signature(vectorType(2), vector(2), [
  [1, 0],
  [-2, 3],
]);

/**
 * A colour as a constrained substrate `picker` with values h, s, v, a and group `color`; a pointer
 * whose x is bound to `s` and y to `v`; a Shift level; and `displaceValues` picked up as `pad`.
 * `initial` and `hues`, the allowed set of h, replace those of the colour.
 */
const setup = (initial: Readonly<Record<string, number>> = INITIAL, hues: Allowed<number> = new Range(0, 360)) => {
  const m = createMachine();
  const router = createRouter(m);
  const picker = constrainedSubstrate(m, router, 'picker', initial, {
    allowed: { h: hues, s: new Range(0, 1), v: new Range(0, 1), a: new Range(0, 1) },
    rules: [],
    groups: { color: NAMES },
  });
  const pointer = m.pushChannel<readonly number[]>('pointer');
  const movement = source('pointer', MOVEMENT, () => from(m, pointer));
  const x = axis(m, movement, 0);
  const y = axis(m, movement, 1);
  const shiftChannel = m.pushChannel<boolean>('shift');
  const shift = source('shift', LEVEL, () => from(m, shiftChannel));

  const { ports, close } = openValuePorts(router, 'pad', NAMES);
  ports.s.bind(x);
  ports.v.bind(y);
  const controls = m.pushChannel<ValuesControl>('controls');
  const hand = pickUp(
    m,
    'pad',
    displaceValues(NAMES, DOMAINS),
    valuesGrip(NAMES),
    inputsOf(m, ports, from(m, controls)),
    Object.values(picker.targets),
  );
  return {
    m,
    router,
    picker,
    ports,
    close,
    hand,
    x,
    shift,
    press: () => controls.push({ kind: 'press', to: 'picker.color', values: picker.current() }),
    release: () => controls.push({ kind: 'release' }),
    abort: () => controls.push({ kind: 'abort' }),
    move: (dx: number, dy = 0) => pointer.push([dx, dy]),
    setShift: (on: boolean) => shiftChannel.push(on),
  };
};

const rounded = (values: Readonly<Record<string, number>>): Readonly<Record<string, number>> =>
  Object.fromEntries(Object.entries(values).map(([id, v]) => [id, Math.round(v * 1e6) / 1e6]));

describe('displaceValues on a constrained colour', () => {
  it('binds only to the group, whose command type names the same four values', () => {
    const { hand } = setup();

    expect(hand.bound).toEqual(['picker.color']);
  });

  it('moves s by what its chart says for 48 pixels on its port, and leaves h, v and a', () => {
    const { picker, press, move } = setup();

    press();
    move(48);

    // 48 pixels of a 200-pixel track over [0, 1] add 0.24.
    expect(rounded(picker.current())).toEqual({ h: 120, s: 0.74, v: 0.5, a: 1 });
    expect(picker.holder('color')).toBe('pad');
  });

  it('turns each movement into a change relative to the value it finds, so movements add up', () => {
    const { picker, press, move } = setup();

    press();
    move(20);
    move(-10, 40);

    expect(rounded(picker.current())).toEqual({ h: 120, s: 0.55, v: 0.7, a: 1 });
  });

  it('sends the second movement to h when Shift turns on between two movements, and keeps the hold on color', () => {
    const { picker, press, move, setShift, release, router, x, ports, shift } = setup();
    expect(router.rule({ while: shift, source: x, port: ports.h, insteadOf: ports.s }).ok).toBe(true);
    const holders: (string | undefined)[] = [];

    press();
    holders.push(picker.holder('color'));
    move(48);
    holders.push(picker.holder('color'));
    setShift(true);
    holders.push(picker.holder('color'));
    move(20);
    holders.push(picker.holder('color'));

    // 20 pixels of a 200-pixel track over [0, 360] add 36; s stays where the first movement left it.
    expect(rounded(picker.current())).toEqual({ h: 156, s: 0.74, v: 0.5, a: 1 });
    expect(holders).toEqual(['pad', 'pad', 'pad', 'pad']);

    setShift(false);
    move(-8);
    holders.push(picker.holder('color'));

    expect(rounded(picker.current())).toEqual({ h: 156, s: 0.7, v: 0.5, a: 1 });
    expect(holders.at(-1)).toBe('pad');

    release();

    expect(picker.holder('color')).toBeUndefined();
  });

  it('moves both s and h when a rule without insteadOf routes x to h as well', () => {
    const { picker, press, move, setShift, router, x, ports, shift } = setup();
    router.rule({ while: shift, source: x, port: ports.h });

    press();
    setShift(true);
    move(10);

    expect(rounded(picker.current())).toEqual({ h: 138, s: 0.55, v: 0.5, a: 1 });
  });

  it('restores all four values and frees the hold on an abort after movements on two ports', () => {
    const { picker, press, move, abort, setShift, router, x, ports, shift } = setup();
    router.rule({ while: shift, source: x, port: ports.h, insteadOf: ports.s });

    press();
    move(48, 30);
    setShift(true);
    move(20);

    expect(rounded(picker.current())).toEqual({ h: 156, s: 0.74, v: 0.65, a: 1 });

    abort();

    expect(rounded(picker.current())).toEqual(INITIAL);
    expect(picker.holder('color')).toBeUndefined();
  });

  it('turns h past 360 to 0 when its allowed set is Cyclic, and the abort still restores it', () => {
    const start = { ...INITIAL, h: 350 };
    const { picker, press, move, abort, setShift, router, x, ports, shift } = setup(start, new Cyclic(360));
    router.rule({ while: shift, source: x, port: ports.h, insteadOf: ports.s });

    press();
    setShift(true);
    move(DOMAINS.h.chart.toPixel(20));

    expect(rounded(picker.current())).toEqual({ ...start, h: 10 });
    expect(picker.holder('color')).toBe('pad');

    abort();

    expect(rounded(picker.current())).toEqual(start);
    expect(picker.holder('color')).toBeUndefined();
  });

  it('exposes the group held and the numbers the last step moved, for an overlay', () => {
    const { hand, press, move, setShift, release, router, x, ports, shift } = setup();
    router.rule({ while: shift, source: x, port: ports.h, insteadOf: ports.s });

    press();
    expect(marksOfValues(hand.attrs())).toEqual({ held: 'picker.color', moved: [] });
    move(5, 5);
    expect(marksOfValues(hand.attrs())).toEqual({ held: 'picker.color', moved: ['s', 'v'] });
    setShift(true);
    move(5);
    expect(marksOfValues(hand.attrs())).toEqual({ held: 'picker.color', moved: ['h'] });
    release();
    expect(marksOfValues(hand.attrs())).toEqual({ held: undefined, moved: [] });
  });

  it('leaves the values alone when the pointer moves outside a hold', () => {
    const { picker, move } = setup();

    move(48, 30);

    expect(picker.current()).toEqual(INITIAL);
  });

  it('leaves no binding once the instrument is dropped during a hold and its ports are closed', () => {
    const { router, picker, hand, close, press, move } = setup();
    press();
    move(10);

    hand.drop();
    close();

    expect(router.bindings()).toEqual([]);
    expect(picker.holder('color')).toBeUndefined();
  });
});

describe('the step of displaceValues, without a machine', () => {
  const instrument = displaceValues(['s', 'k'], { s: interval(0, 1), k: ratio(1, 100) });
  const pressed: ValuesInput = [{ kind: 'press', to: 'g', values: { s: 0.5, k: 10, other: 3 } }];
  const [held] = instrument.transfer(pressed, instrument.initial);

  it('sends one apply for the numbers that moved in a step, and a ratio chart multiplies', () => {
    const [next, effect] = instrument.transfer(
      [
        { kind: 'move', name: 'k', by: 100 },
        { kind: 'move', name: 's', by: 40 },
      ],
      held,
    );

    expect(next.moved).toEqual(['k', 's']);
    if (!effect.present) throw new Error('expected an effect');
    expect(effect.value.to).toBe('g');
    const [grip] = effect.value.effect;
    if (grip.kind !== 'apply') throw new Error('expected an apply');
    expect(Object.keys(grip.command).sort()).toEqual(['k', 's']);
    // 100 pixels are half the track of [1, 100]: a factor of 10.
    expect(grip.command.k(10)).toBeCloseTo(100);
    expect(grip.command.s(0.5)).toBeCloseTo(0.7);
  });

  it('sends nothing for a movement of 0 pixels, or for a name it has no port for', () => {
    const [next, effect] = instrument.transfer(
      [
        { kind: 'move', name: 's', by: 0 },
        { kind: 'move', name: 'z', by: 9 },
      ],
      held,
    );

    expect(effect.present).toBe(false);
    expect(next.moved).toEqual([]);
  });

  it('ignores a press during a hold, and keeps the values of the first press', () => {
    const [next, effect] = instrument.transfer([{ kind: 'press', to: 'other', values: { s: 0, k: 1 } }], held);

    expect(effect.present).toBe(false);
    expect(next.held).toEqual({ to: 'g', values: { s: 0.5, k: 10 } });
  });

  it('applies a movement in the step of a press during the hold, and one in the step of a release before its end', () => {
    const move: ValuesEvent = { kind: 'move', name: 's', by: 20 };
    const [, began] = instrument.transfer([move, ...pressed], instrument.initial);
    const [, ended] = instrument.transfer([{ kind: 'release' }, move], held);

    expect(began.present && began.value.effect.map((grip) => grip.kind)).toEqual(['begin', 'apply']);
    expect(ended.present && ended.value.effect.map((grip) => grip.kind)).toEqual(['apply', 'end']);
  });

  it('sends the constant changes back to the values at the press, then an end, on an abort', () => {
    const [moved] = instrument.transfer([{ kind: 'move', name: 's', by: 40 }], held);
    const [next, effect] = instrument.transfer([{ kind: 'abort' }], moved);

    expect(next.held).toBeNull();
    if (!effect.present) throw new Error('expected an effect');
    const [back, end] = effect.value.effect;
    if (back.kind !== 'apply') throw new Error('expected an apply');
    expect([back.command.s(0.9), back.command.k(50), end.kind]).toEqual([0.5, 10, 'end']);
  });

  it('merges the inputs of one step in an order independent of arrival', () => {
    const samples: readonly ValuesInput[] = [
      [{ kind: 'move', name: 's', by: 1 }],
      [{ kind: 'move', name: 'k', by: -2 }],
      [{ kind: 'release' }],
      pressed,
    ];

    expect(violations(valuesInputMerge, samples)).toEqual([]);
  });

  it('can always begin and always end a hold', () => {
    const inputs: readonly ValuesInput[] = [
      pressed,
      [{ kind: 'move', name: 's', by: 10 }],
      [{ kind: 'release' }],
      [{ kind: 'abort' }],
      [...pressed, { kind: 'move', name: 'k', by: 5 }],
    ];

    expect(lifecycleViolations(instrument, { inputs, engaged: valuesEngaged, depth: 4 })).toEqual({
      cannotEngage: [],
      cannotRelease: [],
    });
  });
});
