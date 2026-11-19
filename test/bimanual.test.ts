import { describe, expect, it } from 'vitest';
import { createMachine } from '../src/machine';
import { max, vector } from '../src/monoid';
import { createRouter, port, source } from '../src/routing';
import { from, snapshot } from '../src/signal';
import { scalarType, signature, vectorType } from '../src/type';

/**
 * Bimanual modulation: one hand moves a value, and a continuous stream from the other hand sets
 * the gain of that movement. The gain is a stream bound to a port, not a modifier key.
 */
const setup = () => {
  const m = createMachine();
  const router = createRouter(m);

  const MOVEMENT = signature(vectorType(2), vector(2), [
    [1, 0],
    [-2, 3],
  ]);
  const LEVEL = signature(scalarType, max, [0, 0.5]);

  // The devices: a pointer in one hand, a knob and a pen's pressure in the other.
  const pointer = m.pushChannel<readonly number[]>('pointer');
  const knob = m.pushChannel<number>('knob');
  const pressure = m.pushChannel<number>('pressure');
  const sources = {
    pointer: source('pointer', MOVEMENT, () => from(m, pointer)),
    knob: source('knob', LEVEL, () => from(m, knob)),
    pressure: source('pressure', LEVEL, () => from(m, pressure)),
  };

  // The action: each displacement, scaled by the gain in force when it arrives.
  const delta = router.open(port('delta', MOVEMENT));
  const gain = router.open(port('gain', LEVEL));
  const scaled = snapshot(m, (d, g) => d.map((x) => x * g), delta.stream(), 1, gain.stream());
  const moves: (readonly number[])[] = [];
  m.output(scaled, (move) => moves.push(move));

  return { router, pointer, knob, pressure, sources, delta, gain, moves };
};

describe('a displacement scaled by a continuous second stream', () => {
  it('applies the gain in force to each displacement', () => {
    const { pointer, knob, sources, delta, gain, moves } = setup();
    delta.bind(sources.pointer);
    gain.bind(sources.knob);

    knob.push(0.5);
    pointer.push([10, 0]);
    knob.push(2);
    pointer.push([10, 0]);

    expect(moves).toEqual([
      [5, 0],
      [20, 0],
    ]);
  });

  it('moves nothing for a change of gain alone', () => {
    const { knob, sources, delta, gain, moves } = setup();
    delta.bind(sources.pointer);
    gain.bind(sources.knob);

    knob.push(0.5);
    knob.push(2);

    expect(moves).toEqual([]);
  });

  it('follows the pressure and no longer the knob once the gain port is rebound while running', () => {
    const { router, pointer, knob, pressure, sources, delta, gain, moves } = setup();
    delta.bind(sources.pointer);
    const toKnob = gain.bind(sources.knob);
    knob.push(0.5);
    pointer.push([10, 0]);

    if (toKnob.ok) toKnob.unbind();
    gain.bind(sources.pressure);
    knob.push(100);
    pointer.push([10, 0]);
    pressure.push(3);
    pointer.push([10, 0]);

    expect(moves).toEqual([
      [5, 0],
      [5, 0],
      [30, 0],
    ]);
    expect(router.bindings()).toEqual([
      { source: 'pointer', port: 'delta' },
      { source: 'pressure', port: 'gain' },
    ]);
  });

  it('refuses to bind the movement to the gain port', () => {
    const { router, sources, gain } = setup();

    expect(gain.bind(sources.pointer)).toEqual({
      ok: false,
      reason: 'type-mismatch',
      at: '$',
      why: 'vector of 2 where scalar is expected',
    });
    expect(router.bindings()).toEqual([]);
  });

  it('depends on which arrives first when a gain and a displacement arrive between two outputs', () => {
    const run = (gainFirst: boolean): readonly number[] | undefined => {
      const { pointer, knob, sources, delta, gain, moves } = setup();
      delta.bind(sources.pointer);
      gain.bind(sources.knob);
      if (gainFirst) knob.push(2);
      pointer.push([10, 0]);
      if (!gainFirst) knob.push(2);
      return moves.at(-1);
    };

    // Scaling is not commutative with a change of scale: the README states this limit.
    expect(run(true)).toEqual([20, 0]);
    expect(run(false)).toEqual([10, 0]);
  });
});
