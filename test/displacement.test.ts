import { describe, expect, it } from 'vitest';
import { clamp, linearChart } from '../src/chart';
import {
  clampEndo,
  compose,
  displace,
  displacementGain,
  displacementGrip,
  displacementInstrument,
  identity,
} from '../src/displacement';
import type { Displacement, DisplacementFeed, DisplacementInput, Endo, EndoInstrument } from '../src/displacement';
import { createMachine } from '../src/machine';
import { createRouter } from '../src/routing';
import { from } from '../src/signal';
import { heldSubstrate, pickUp } from '../src/substrate';
import { endoType, scalarType } from '../src/type';

/** 10 values per pixel, pixel 0 at value 0: the chart of the sandbox's tests. */
const chart = linearChart([0, 1000], [0, 100]);

describe('an endo instrument, used directly', () => {
  /** Its state counts its inputs and its endo adds the input to the target: the sandbox's contract test. */
  const counter: EndoInstrument<number, number, number> = {
    attrs: 0,
    transfer: (input, attrs) => [attrs + 1, (s) => s + input],
  };

  it('threads the state from one input to the next, and leaves the definition unchanged', () => {
    const [once, add2] = counter.transfer(2, counter.attrs);
    const [twice, add5] = counter.transfer(5, once);

    expect([counter.attrs, once, twice]).toEqual([0, 1, 2]);
    expect([add2(10), add5(10)]).toEqual([12, 15]);
  });
});

describe('compose and clampEndo', () => {
  const double: Endo<number> = (s) => s * 2;
  const inc: Endo<number> = (s) => s + 1;

  it('applies the endos from left to right, and is the identity for none', () => {
    expect(compose([double, inc])(3)).toBe(7);
    expect(compose([inc, double])(3)).toBe(8);
    expect(compose<number>([])(3)).toBe(3);
  });

  it('keeps a value inside the bounds', () => {
    expect([-5, 3, 50].map(clampEndo(0, 10))).toEqual([0, 3, 10]);
  });
});

/** One displacement instrument in hand over a slider from 0 to 1000 that starts at `initial`, 200 by default. */
const inHand = <A>(definition: Displacement<A>, initial = 200) => {
  const m = createMachine();
  const slider = heldSubstrate(m, createRouter(m), 'slider', endoType(scalarType), initial, (value: number, f: Endo<number>) =>
    clamp(0, 1000, f(value)),
  );
  const inputs = m.pushChannel<DisplacementFeed>('inputs');
  const hand = pickUp(m, 'hand', displacementInstrument(definition), displacementGrip, from(m, inputs), [slider]);
  const feed = (to: string | null, ...sequence: DisplacementInput[]): void => {
    for (const input of sequence) inputs.push({ kind: 'feed', input, to });
  };
  return { slider, inputs, hand, feed };
};

const move = (x: number, y = 0): DisplacementInput => ({ kind: 'move', p: { x, y } });
const pressOn = (value: number): DisplacementInput => ({ kind: 'press', target: { chart, value } });
const PRESS_NOTHING: DisplacementInput = { kind: 'press', target: null };
const RELEASE: DisplacementInput = { kind: 'release' };

describe('displace run on a held target: the cases of the sandbox', () => {
  it('changes nothing before a press', () => {
    const { slider, feed } = inHand(displace);

    feed(null, move(30, 5), move(45, 5));

    expect(slider.current()).toBe(200);
  });

  it('after a press on a target, makes the value follow the pointer with the offset of the press', () => {
    // The value 200 is at pixel 20; the press is at pixel 25, 5 pixels past it.
    const { slider, hand, feed } = inHand(displace);

    feed(null, move(25));
    feed('slider', pressOn(200));
    expect(slider.current()).toBe(200);
    expect(slider.holder()).toBe('hand');

    feed('slider', move(35, 8));
    expect(slider.current()).toBe(300);
    expect(displace.gain(hand.attrs().attrs)).toBe(1);
  });

  it('changes nothing after the release, and frees the hold', () => {
    const { slider, feed } = inHand(displace);
    feed(null, move(25));
    feed('slider', pressOn(200), RELEASE);

    feed(null, move(60));

    expect(slider.current()).toBe(200);
    expect(slider.holder()).toBeUndefined();
  });

  it('holds nothing after a press with no target', () => {
    const { slider, hand, feed } = inHand(displace);

    feed(null, move(25), PRESS_NOTHING, move(60));

    expect(slider.current()).toBe(200);
    expect(hand.attrs().attrs.held).toBeNull();
    expect(slider.holder()).toBeUndefined();
  });

  it('picks under the pointer and has gain 1', () => {
    const { hand } = inHand(displace);

    expect(displace.pick(hand.attrs().attrs, { x: 4, y: 9 })).toEqual({ x: 4, y: 9 });
    expect(displace.gain(hand.attrs().attrs)).toBe(1);
  });
});

describe('displacementInstrument', () => {
  it('converts the points of the state on a reframe, and produces no effect', () => {
    const { slider, inputs, hand, feed } = inHand(displace);
    feed(null, move(25, 7));

    inputs.push({ kind: 'reframe', f: (p) => ({ x: p.y, y: p.x }) });

    expect(hand.attrs().attrs.p).toEqual({ x: 7, y: 25 });
    expect(slider.current()).toBe(200);
  });

  it('gives the state after an input at once, when the push returns', () => {
    const { hand, feed } = inHand(displace);

    feed(null, move(41, 3));

    expect(hand.attrs().attrs.p).toEqual({ x: 41, y: 3 });
  });

  it('sends no command for an input whose endo is the identity', () => {
    const calls: number[] = [];
    const m = createMachine();
    const slider = heldSubstrate(m, createRouter(m), 'slider', endoType(scalarType), 200, (value: number, f: Endo<number>) => {
      calls.push(value);
      return f(value);
    });
    const inputs = m.pushChannel<DisplacementFeed>('inputs');
    pickUp(m, 'hand', displacementInstrument(displace), displacementGrip, from(m, inputs), [slider]);
    const feed = (input: DisplacementInput): void => inputs.push({ kind: 'feed', input, to: 'slider' });

    feed(move(25));
    feed(pressOn(200));
    feed({ kind: 'frame', dt: 16 });
    feed({ kind: 'modifier', shift: true });
    expect(calls).toEqual([]);

    feed(move(35));
    expect(calls).toEqual([200]);
  });
});

/** One value per pixel, pixel 0 at value 0. */
const unit = linearChart([0, 1000], [0, 1000]);
const pressAt = (value: number): DisplacementInput => ({ kind: 'press', target: { chart: unit, value } });

describe('displacementInstrument with a fed gain', () => {
  it('multiplies the movements that follow the gain, so the order of the gain and the move matters', () => {
    const before = inHand(displace, 100);
    before.feed('slider', move(100), pressAt(100));
    before.inputs.push({ kind: 'gain', value: 2 });
    before.feed('slider', move(110));
    expect(before.slider.current()).toBe(120);

    const after = inHand(displace, 100);
    after.feed('slider', move(100), pressAt(100), move(110));
    after.inputs.push({ kind: 'gain', value: 2 });
    expect(after.slider.current()).toBe(110);
    after.feed('slider', move(115));
    expect(after.slider.current()).toBe(120);
  });

  it('leaves the movement across the axis unmultiplied', () => {
    const { inputs, hand, feed } = inHand(displace, 100);
    feed('slider', move(100), pressAt(100));
    inputs.push({ kind: 'gain', value: 2 });

    feed('slider', move(110, 7));

    expect(hand.attrs().attrs.p).toEqual({ x: 120, y: 7 });
  });

  it("multiplies the definition's own gain", () => {
    const { inputs, hand } = inHand(displace);
    inputs.push({ kind: 'gain', value: 2 });

    expect(displacementGain(displace, hand.attrs())).toBe(2);
  });

  it('gives the definition the pointer unchanged outside a hold', () => {
    const { inputs, hand, feed } = inHand(displace);
    inputs.push({ kind: 'gain', value: 3 });

    feed(null, move(10), move(20, 4));

    expect(hand.attrs().attrs.p).toEqual({ x: 20, y: 4 });
  });

  it('converts the points it keeps on a reframe, so a later movement is scaled in the new frame', () => {
    const { inputs, hand, feed } = inHand(displace, 100);
    feed('slider', move(100), pressAt(100));
    inputs.push({ kind: 'gain', value: 2 });
    inputs.push({ kind: 'reframe', f: (p) => ({ x: p.x + 50, y: p.y }) });

    // The pointer was at 150 in the new frame; it moves 10 pixels, and the definition receives 20.
    feed('slider', move(160));

    expect(hand.attrs().pointer).toEqual({ received: { x: 160, y: 0 }, given: { x: 170, y: 0 } });
    expect(hand.attrs().attrs.p).toEqual({ x: 170, y: 0 });
  });
});

describe('displacementInstrument on abort', () => {
  it('puts the target back at its value at the press and frees the hold', () => {
    const { slider, inputs, hand, feed } = inHand(displace, 100);
    feed('slider', move(100), pressAt(100), move(130));
    expect(slider.current()).toBe(130);

    inputs.push({ kind: 'abort' });

    expect(slider.current()).toBe(100);
    expect(slider.holder()).toBeUndefined();
    expect(hand.attrs().held).toBeNull();
    expect(hand.attrs().attrs.held).toBeNull();
  });

  it('leaves the instrument released: a later move changes nothing, and a later press holds again', () => {
    const { slider, inputs, feed } = inHand(displace, 100);
    feed('slider', move(100), pressAt(100), move(130));
    inputs.push({ kind: 'abort' });

    feed(null, move(160));
    expect(slider.current()).toBe(100);

    feed('slider', pressAt(100), move(170));
    expect(slider.current()).toBe(110);
    expect(slider.holder()).toBe('hand');
  });

  it('does nothing outside a hold', () => {
    const { slider, inputs, hand, feed } = inHand(displace);
    feed(null, move(25));
    const state = hand.attrs();

    inputs.push({ kind: 'abort' });

    expect(hand.attrs()).toBe(state);
    expect(slider.current()).toBe(200);
  });
});

/**
 * The state of `doubler`: whether it holds a target, the last level named `double`, the last quantity named `add`,
 * and the target's snap at the press.
 */
type DoublerAttrs = {
  readonly held: boolean;
  readonly level: { readonly name: string; readonly on: boolean } | null;
  readonly quantity: { readonly name: string; readonly value: number } | null;
  readonly snap: number | undefined;
};

/**
 * A definition that reads the level `double` and the quantity `add`. During a hold, its endo doubles the target's
 * value when `double` turns on, and adds the value of `add` when one arrives.
 */
const doubler: Displacement<DoublerAttrs> = {
  name: 'doubler',
  label: 'Doubler',
  instrument: {
    attrs: { held: false, level: null, quantity: null, snap: undefined },
    transfer: (input, attrs) => {
      switch (input.kind) {
        case 'press':
          return [{ ...attrs, held: input.target !== null, snap: input.target?.snap }, identity];
        case 'release':
          return [{ ...attrs, held: false }, identity];
        case 'level': {
          if (input.name !== 'double') return [attrs, identity];
          const next = { ...attrs, level: { name: input.name, on: input.on } };
          return [next, attrs.held && input.on ? (v: number) => v * 2 : identity];
        }
        case 'quantity': {
          if (input.name !== 'add') return [attrs, identity];
          const next = { ...attrs, quantity: { name: input.name, value: input.value } };
          return [next, attrs.held ? (v: number) => v + input.value : identity];
        }
        case 'move':
        case 'modifier':
        case 'frame':
          return [attrs, identity];
      }
    },
  },
  gain: () => 1,
  pick: (_attrs, pointer) => pointer,
  mapPoints: (attrs) => attrs,
};

const level = (name: string, on: boolean): DisplacementInput => ({ kind: 'level', name, on });

describe('displacementInstrument with level inputs', () => {
  it('gives a level fed during a hold to the definition, and sends its endo as an apply to the held target', () => {
    const { slider, hand, feed } = inHand(doubler);
    feed('slider', pressOn(200));

    feed('slider', level('double', true));

    expect(hand.attrs().attrs.level).toEqual({ name: 'double', on: true });
    expect(slider.current()).toBe(400);
    expect(slider.holder()).toBe('hand');
  });

  it('gives a level fed outside a hold to the definition, and sends nothing', () => {
    const { slider, hand, feed } = inHand(doubler);

    feed(null, level('double', true));

    expect(hand.attrs().attrs.level).toEqual({ name: 'double', on: true });
    expect(slider.current()).toBe(200);
    expect(slider.holder()).toBeUndefined();
  });

  it('sends nothing for a level whose name the definition does not read', () => {
    const { slider, hand, feed } = inHand(doubler);
    feed('slider', pressOn(200));

    feed('slider', level('other', true));

    expect(hand.attrs().attrs.level).toBeNull();
    expect(slider.current()).toBe(200);
  });

  it("leaves the target's snap readable by the definition at a press", () => {
    const { hand, feed } = inHand(doubler);

    feed('slider', { kind: 'press', target: { chart, value: 200, snap: 45 } });

    expect(hand.attrs().attrs.snap).toBe(45);
  });
});

describe('displacementInstrument with quantity inputs', () => {
  const quantity = (name: string, value: number): DisplacementInput => ({ kind: 'quantity', name, value });

  it('gives a quantity fed during a hold to the definition, and sends its endo as an apply to the held target', () => {
    const { slider, hand, feed } = inHand(doubler);
    feed('slider', pressOn(200));

    feed('slider', quantity('add', 5));

    expect(hand.attrs().attrs.quantity).toEqual({ name: 'add', value: 5 });
    expect(slider.current()).toBe(205);
    expect(slider.holder()).toBe('hand');
  });

  it('gives a quantity fed outside a hold to the definition, and sends nothing', () => {
    const { slider, hand, feed } = inHand(doubler);

    feed(null, quantity('add', 5));

    expect(hand.attrs().attrs.quantity).toEqual({ name: 'add', value: 5 });
    expect(slider.current()).toBe(200);
    expect(slider.holder()).toBeUndefined();
  });

  it('sends nothing for a quantity whose name the definition does not read', () => {
    const { slider, hand, feed } = inHand(doubler);
    feed('slider', pressOn(200));

    feed('slider', quantity('other', 5));

    expect(hand.attrs().attrs.quantity).toBeNull();
    expect(slider.current()).toBe(200);
  });
});
