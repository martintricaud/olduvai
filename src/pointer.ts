import type { Machine } from './machine';
import { max, or, sum, vector } from './monoid';
import type { Monoid } from './monoid';
import { source } from './routing';
import { from } from './signal';
import { booleanType, scalarType, signature, vectorType } from './type';

/** Reads a numeric field of a DOM event; a missing field gives 0. */
export const numericField = (event: Event, key: string): number => {
  const value: unknown = Reflect.get(event, key);
  return typeof value === 'number' ? value : 0;
};

/** The larger of each component: for tilt and similar readings, which are levels and not displacements. */
const largest: Monoid<readonly number[]> = {
  empty: [0, 0],
  concat: (a, b) => a.map((x, i) => Math.max(x, b[i])),
};

const MOVEMENT = signature(vectorType(2), vector(2), [
  [1, 0],
  [-2, 3],
]);
const LEVEL = signature(scalarType, max, [0, 0.5]);
const TILT = signature(vectorType(2), largest, [
  [10, 0],
  [5, 40],
]);
const PRESSED = signature(booleanType, or, [true, false]);
const SCROLL = signature(scalarType, sum, [100, -50]);

/**
 * The sources a pointer or a pen gives, fed by the Pointer Events of `target`.
 * They carry changes: a movement, not a position, since two positions have no commutative merge.
 */
export const fromPointer = (m: Machine, target: EventTarget, name = 'pointer') => {
  const movement = m.pushChannel<readonly number[]>(`${name}:movement`);
  const pressure = m.pushChannel<number>(`${name}:pressure`);
  const tilt = m.pushChannel<readonly number[]>(`${name}:tilt`);
  const buttons = m.pushChannel<boolean>(`${name}:buttons`);
  const wheel = m.pushChannel<number>(`${name}:wheel`);

  const listeners: ReadonlyArray<readonly [string, (event: Event) => void]> = [
    [
      'pointermove',
      (event) => {
        movement.push([numericField(event, 'movementX'), numericField(event, 'movementY')]);
        pressure.push(numericField(event, 'pressure'));
        tilt.push([Math.abs(numericField(event, 'tiltX')), Math.abs(numericField(event, 'tiltY'))]);
      },
    ],
    ['pointerdown', (event) => buttons.push(numericField(event, 'buttons') !== 0)],
    ['pointerup', (event) => buttons.push(numericField(event, 'buttons') !== 0)],
    ['wheel', (event) => wheel.push(numericField(event, 'deltaY'))],
  ];
  for (const [type, listener] of listeners) target.addEventListener(type, listener);

  return {
    movement: source(movement.name, MOVEMENT, () => from(m, movement)),
    pressure: source(pressure.name, LEVEL, () => from(m, pressure)),
    tilt: source(tilt.name, TILT, () => from(m, tilt)),
    buttons: source(buttons.name, PRESSED, () => from(m, buttons)),
    wheel: source(wheel.name, SCROLL, () => from(m, wheel)),
    dispose: (): void => {
      for (const [type, listener] of listeners) target.removeEventListener(type, listener);
    },
  };
};
