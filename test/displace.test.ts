import { describe, expect, it } from 'vitest';
import { displaceHeld, displaceMerged, engaged } from '../examples/displace';
import type { DisplaceAttrs, DisplaceInput, NumericTarget } from '../examples/displace';
import { clamp, linearChart, offsetChart } from '../src/chart';
import { lifecycleViolations } from '../src/instrument';
import { createMachine } from '../src/machine';
import type { Channel, Machine } from '../src/machine';
import { sum } from '../src/monoid';
import { createRouter } from '../src/routing';
import { from } from '../src/signal';
import { gripType, heldSubstrate, mergedSubstrate, pickUp } from '../src/substrate';
import { endoType, opaqueType, scalarType, signature } from '../src/type';

/** 10 values per pixel, pixel 0 at value 0: the chart of the sandbox's tests. */
const chart = linearChart([0, 1000], [0, 100]);
const ENDO = endoType(scalarType);

const move = (x: number, y = 0): DisplaceInput => ({ kind: 'move', p: { x, y } });
const press = (target: NumericTarget | null): DisplaceInput => ({ kind: 'press', target });
const RELEASE: DisplaceInput = { kind: 'release' };

/** A slider from 0 to 1000 that clamps the commands it obeys, starting at 200. */
const heldSlider = (m: Machine, router = createRouter(m), name = 'slider') =>
  heldSubstrate(m, router, name, ENDO, 200, (state: number, f: (value: number) => number) => clamp(0, 1000, f(state)));

const feed = (inputs: Channel<DisplaceInput>, sequence: readonly DisplaceInput[]): void => {
  for (const input of sequence) inputs.push(input);
};

/** One displaceHeld in hand over one held slider; the target of a press is read from the slider. */
const oneHand = () => {
  const m = createMachine();
  const slider = heldSlider(m);
  const inputs = m.pushChannel<DisplaceInput>('hand');
  const hand = pickUp(m, 'hand', displaceHeld, gripType(ENDO), from(m, inputs), [slider]);
  const onSlider = (): NumericTarget => ({ name: slider.name, chart, value: slider.current() });
  return { m, slider, inputs, hand, onSlider };
};

describe('chart', () => {
  it('maps values to pixels and back', () => {
    expect(chart.toPixel(200)).toBe(20);
    expect(chart.fromPixel(35)).toBe(350);
    expect(offsetChart(chart, 8).toPixel(200)).toBe(28);
    expect(offsetChart(chart, 8).fromPixel(28)).toBe(200);
  });
});

describe('displaceHeld on a held substrate: the cases of the sandbox', () => {
  it('changes nothing before a press', () => {
    const { slider, inputs } = oneHand();

    feed(inputs, [move(30, 5), move(45, 5)]);

    expect(slider.current()).toBe(200);
  });

  it('after a press on a target, makes the value follow the pointer with the offset of the press', () => {
    // The value 200 is at pixel 20; the press is at pixel 25, 5 pixels past it.
    const { slider, inputs, hand, onSlider } = oneHand();

    feed(inputs, [move(25), press(onSlider())]);
    expect(slider.current()).toBe(200);
    expect(slider.holder()).toBe('hand');

    feed(inputs, [move(35, 8)]);
    expect(slider.current()).toBe(300);
    expect(hand.attrs().held?.offset).toBe(5);
  });

  it('changes nothing after the release, and frees the hold', () => {
    const { slider, inputs, onSlider } = oneHand();

    feed(inputs, [move(25), press(onSlider()), RELEASE, move(60)]);

    expect(slider.current()).toBe(200);
    expect(slider.holder()).toBeUndefined();
  });

  it('holds nothing after a press with no target', () => {
    const { slider, inputs, hand } = oneHand();

    feed(inputs, [move(25), press(null), move(60)]);

    expect(slider.current()).toBe(200);
    expect(hand.attrs().held).toBeNull();
    expect(slider.holder()).toBeUndefined();
  });

  it('records the pointer and nothing else while nothing is held', () => {
    const { inputs, hand } = oneHand();

    feed(inputs, [move(4, 9)]);

    expect(hand.attrs()).toEqual({ p: { x: 4, y: 9 }, held: null });
  });
});

describe('displaceHeld and the constraints of its substrate', () => {
  it('stays at the bound while the pointer is past it, and leaves it where the pointer reached it', () => {
    // With the offset of 5, the value reaches 1000 when the pointer is at pixel 105.
    const { slider, inputs, onSlider } = oneHand();
    feed(inputs, [move(25), press(onSlider())]);

    feed(inputs, [move(200)]);
    expect(slider.current()).toBe(1000);
    feed(inputs, [move(150)]);
    expect(slider.current()).toBe(1000);
    feed(inputs, [move(106)]);
    expect(slider.current()).toBe(1000);
    feed(inputs, [move(100)]);
    expect(slider.current()).toBe(950);
  });
});

describe('two displaceHeld on one held substrate', () => {
  const twoHands = () => {
    const m = createMachine();
    const slider = heldSlider(m);
    const left = m.pushChannel<DisplaceInput>('left');
    const right = m.pushChannel<DisplaceInput>('right');
    pickUp(m, 'left', displaceHeld, gripType(ENDO), from(m, left), [slider]);
    pickUp(m, 'right', displaceHeld, gripType(ENDO), from(m, right), [slider]);
    const onSlider = (): NumericTarget => ({ name: slider.name, chart, value: slider.current() });
    return { slider, left, right, onSlider };
  };

  it('obeys the first to press and ignores the second while the first holds', () => {
    const { slider, left, right, onSlider } = twoHands();
    feed(left, [move(20), press(onSlider())]);

    feed(right, [move(20), press(onSlider()), move(90)]);
    feed(left, [move(30)]);

    expect(slider.current()).toBe(300);
    expect(slider.holder()).toBe('left');
  });

  it('does not hand the substrate to the refused instrument when the holder releases', () => {
    const { slider, left, right, onSlider } = twoHands();
    feed(left, [move(20), press(onSlider())]);
    feed(right, [move(20), press(onSlider())]);

    feed(left, [RELEASE]);
    feed(right, [move(90)]);

    expect(slider.current()).toBe(200);
  });

  it('obeys the second once the first has released and the second presses again', () => {
    const { slider, left, right, onSlider } = twoHands();
    feed(left, [move(20), press(onSlider()), RELEASE]);

    feed(right, [move(20), press(onSlider()), move(50)]);

    expect(slider.current()).toBe(500);
    expect(slider.holder()).toBe('right');
  });
});

describe('displaceMerged on a merged substrate', () => {
  const AMOUNT = signature(scalarType, sum, [10, -25]);
  const mergedSlider = (m: Machine) =>
    mergedSubstrate(m, createRouter(m), 'slider', AMOUNT, 200, (state: number, change: number) => state + change, {
      states: [0, 200],
      changes: [10, -25, 300],
    });

  it('moves the value by the displacement of the pointer', () => {
    const m = createMachine();
    const slider = mergedSlider(m);
    const inputs = m.pushChannel<DisplaceInput>('hand');
    pickUp(m, 'hand', displaceMerged, scalarType, from(m, inputs), [slider]);

    feed(inputs, [move(25), press({ name: 'slider', chart, value: 200 }), move(35, 8), RELEASE, move(60)]);

    expect(slider.current()).toBe(300);
  });

  it('moves the value by the sum of two instruments acting at once, for every arrival order of their moves', () => {
    const moves: readonly (readonly ['left' | 'right', number])[] = [
      ['left', 30],
      ['right', 15],
      ['left', 45],
      ['right', 5],
    ];
    const orders = [
      [0, 1, 2, 3],
      [1, 0, 3, 2],
      [0, 2, 1, 3],
      [1, 3, 0, 2],
      [1, 0, 2, 3],
      [0, 1, 3, 2],
    ];

    const finals = orders.map((order) => {
      const m = createMachine();
      const slider = mergedSlider(m);
      const hands = { left: m.pushChannel<DisplaceInput>('left'), right: m.pushChannel<DisplaceInput>('right') };
      pickUp(m, 'left', displaceMerged, scalarType, from(m, hands.left), [slider]);
      pickUp(m, 'right', displaceMerged, scalarType, from(m, hands.right), [slider]);
      const target = { name: 'slider', chart, value: 200 };
      feed(hands.left, [move(20), press(target)]);
      feed(hands.right, [move(20), press(target)]);
      // Each order keeps the moves of one hand in their own sequence.
      for (const index of order) hands[moves[index][0]].push(move(moves[index][1]));
      return slider.current();
    });

    // The left hand ends 25 pixels from its press and the right hand 15 pixels before its own: +250 and -150.
    expect(new Set(finals)).toEqual(new Set([300]));
  });
});

describe('displace and the lifecycle', () => {
  const options = {
    inputs: [move(10), move(40), press({ name: 'slider', chart, value: 200 }), press(null), RELEASE],
    engaged,
    depth: 4,
    key: (attrs: DisplaceAttrs) => JSON.stringify([attrs.p, attrs.held?.name, attrs.held?.offset]),
  };

  it('can always begin and always end, in both forms', () => {
    expect(lifecycleViolations(displaceHeld, options)).toEqual({ cannotEngage: [], cannotRelease: [] });
    expect(lifecycleViolations(displaceMerged, options)).toEqual({ cannotEngage: [], cannotRelease: [] });
  });
});

describe('displace and types', () => {
  it('is refused at pick-up by a substrate whose commands have another type', () => {
    const m = createMachine();
    const router = createRouter(m);
    const slider = heldSlider(m, router);
    const COMMAND = opaqueType('container command', (value): value is string => typeof value === 'string');
    const none: readonly string[] = [];
    const list = heldSubstrate(m, router, 'list', COMMAND, none, (state, item: string) => [...state, item]);
    const inputs = m.pushChannel<DisplaceInput>('hand');

    const hand = pickUp(m, 'hand', displaceHeld, gripType(ENDO), from(m, inputs), [slider, list]);

    expect(hand.bound).toEqual(['slider']);
    expect(hand.refused).toMatchObject([{ target: 'list', verdict: { ok: false, reason: 'type-mismatch' } }]);
  });
});
