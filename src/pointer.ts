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

/** The bit of `PointerEvent.buttons` that each button sets while it is down. */
const BUTTON_BITS = { left: 1, right: 2, middle: 4 } as const;

/**
 * The sources a pointer or a pen gives, fed by the Pointer Events of `target`.
 * They carry changes: a movement, not a position, since two positions have no commutative merge.
 * `left`, `middle` and `right` are the levels of each button, and `buttons` whether any button is down.
 * Each of these four levels gives as `current` the last value it produced.
 */
export const fromPointer = (m: Machine, target: EventTarget, name = 'pointer') => {
  const movement = m.pushChannel<readonly number[]>(`${name}:movement`);
  const pressure = m.pushChannel<number>(`${name}:pressure`);
  const tilt = m.pushChannel<readonly number[]>(`${name}:tilt`);
  const buttons = m.pushChannel<boolean>(`${name}:buttons`);
  const wheel = m.pushChannel<number>(`${name}:wheel`);
  const levels = (['left', 'middle', 'right'] as const).map((button) => ({
    bit: BUTTON_BITS[button],
    channel: m.pushChannel<boolean>(`${name}:${button}`),
    down: false,
  }));

  // The last value pushed on `buttons`, which the `buttons` source gives as `current`.
  let anyDown = false;
  const press = (pressed: number): void => {
    anyDown = pressed !== 0;
    buttons.push(anyDown);
  };

  // A second button pressed while another is down sends a pointermove, not a pointerdown:
  // each level follows its bit of `buttons` on every event that carries it, and produces only its changes.
  const follow = (pressed: number): void => {
    for (const level of levels) {
      const down = (pressed & level.bit) !== 0;
      if (down === level.down) continue;
      level.down = down;
      level.channel.push(down);
    }
  };

  const listeners: ReadonlyArray<readonly [string, (event: Event) => void]> = [
    [
      'pointermove',
      (event) => {
        movement.push([numericField(event, 'movementX'), numericField(event, 'movementY')]);
        pressure.push(numericField(event, 'pressure'));
        tilt.push([Math.abs(numericField(event, 'tiltX')), Math.abs(numericField(event, 'tiltY'))]);
        follow(numericField(event, 'buttons'));
      },
    ],
    [
      'pointerdown',
      (event) => {
        press(numericField(event, 'buttons'));
        follow(numericField(event, 'buttons'));
      },
    ],
    [
      'pointerup',
      (event) => {
        press(numericField(event, 'buttons'));
        follow(numericField(event, 'buttons'));
      },
    ],
    ['wheel', (event) => wheel.push(numericField(event, 'deltaY'))],
    // A button released while the window has no focus sends no pointerup: losing focus releases every button.
    [
      'blur',
      () => {
        follow(0);
        if (anyDown) press(0);
      },
    ],
  ];
  for (const [type, listener] of listeners) target.addEventListener(type, listener);

  const [left, middle, right] = levels.map((level) =>
    source(level.channel.name, PRESSED, () => from(m, level.channel), () => level.down),
  );

  return {
    movement: source(movement.name, MOVEMENT, () => from(m, movement)),
    pressure: source(pressure.name, LEVEL, () => from(m, pressure)),
    tilt: source(tilt.name, TILT, () => from(m, tilt)),
    buttons: source(buttons.name, PRESSED, () => from(m, buttons), () => anyDown),
    wheel: source(wheel.name, SCROLL, () => from(m, wheel)),
    left,
    middle,
    right,
    dispose: (): void => {
      for (const [type, listener] of listeners) target.removeEventListener(type, listener);
    },
  };
};
