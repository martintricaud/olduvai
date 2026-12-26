import type { Machine } from './machine';
import { or, sum } from './monoid';
import { source } from './routing';
import type { Source } from './routing';
import { from } from './signal';
import { booleanType, scalarType, signature } from './type';

/** Reads a string field of a DOM event; a missing field gives the empty string. */
const stringField = (event: Event, key: string): string => {
  const value: unknown = Reflect.get(event, key);
  return typeof value === 'string' ? value : '';
};

/** Reads a boolean field of a DOM event; a missing field gives false. */
const booleanField = (event: Event, key: string): boolean => Reflect.get(event, key) === true;

const LEVEL = signature(booleanType, or, [true, false]);
const PRESSES = signature(scalarType, sum, [1, 2]);

/** The two sources of one key: whether it is down, and how many times it was pressed. */
export type KeySources = {
  readonly level: Source<boolean>;
  readonly presses: Source<number>;
};

/**
 * The sources the keys of `keys` give, fed by the Keyboard Events of `target`.
 * A key is named as `KeyboardEvent.key` reports it ('Shift', 'q', 'ArrowUp'); other keys are ignored.
 * The level is true on keydown and false on keyup, and its `current` is the last value it produced;
 * `presses` counts 1 per keydown that is not a repeat.
 */
export const fromKeyboard = <K extends string>(m: Machine, target: EventTarget, keys: readonly K[], name = 'keyboard') => {
  const channels = keys.map((key) => ({
    key,
    level: m.pushChannel<boolean>(`${name}:${key}`),
    presses: m.pushChannel<number>(`${name}:${key}:presses`),
    // The last value pushed on `level`, which the level source gives as `current`.
    down: false,
  }));
  const named = (event: Event) => channels.find((each) => each.key === stringField(event, 'key'));

  const listeners: ReadonlyArray<readonly [string, (event: Event) => void]> = [
    [
      'keydown',
      (event) => {
        const pressed = named(event);
        if (pressed === undefined) return;
        pressed.down = true;
        pressed.level.push(true);
        if (!booleanField(event, 'repeat')) pressed.presses.push(1);
      },
    ],
    [
      'keyup',
      (event) => {
        const released = named(event);
        if (released === undefined) return;
        released.down = false;
        released.level.push(false);
      },
    ],
    // A key released while the window has no focus sends no keyup: losing focus releases every key.
    [
      'blur',
      () => {
        for (const each of channels) {
          each.down = false;
          each.level.push(false);
        }
      },
    ],
  ];
  for (const [type, listener] of listeners) target.addEventListener(type, listener);

  const sources: Partial<Record<K, KeySources>> = {};
  for (const each of channels) {
    const { key, level, presses } = each;
    sources[key] = {
      level: source(level.name, LEVEL, () => from(m, level), () => each.down),
      presses: source(presses.name, PRESSES, () => from(m, presses)),
    };
  }

  return {
    // Every key of `keys` is assigned above, which TypeScript cannot see: the one assertion of this module.
    keys: sources as Readonly<Record<K, KeySources>>,
    dispose: (): void => {
      for (const [type, listener] of listeners) target.removeEventListener(type, listener);
    },
  };
};
