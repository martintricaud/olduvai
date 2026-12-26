import { describe, expect, it } from 'vitest';
import { fromKeyboard } from '../src/keyboard';
import { createMachine } from '../src/machine';
import type { Machine, Stream } from '../src/machine';
import { createRouter, port } from '../src/routing';
import { scan } from '../src/signal';
import { or, sum } from '../src/monoid';
import { booleanType, scalarType, signature } from '../src/type';

const collected = <A>(m: Machine, stream: Stream<A>): A[] => {
  const seen: A[] = [];
  m.output(stream, (value) => seen.push(value));
  return seen;
};

/** Node has no KeyboardEvent: a plain event that carries the fields the adapter reads. */
const dispatch = (target: EventTarget, type: string, fields: object): void => {
  target.dispatchEvent(Object.assign(new Event(type), fields));
};

describe('fromKeyboard', () => {
  it('gives a level that is true after keydown and false after keyup', () => {
    const m = createMachine();
    const target = new EventTarget();
    const keyboard = fromKeyboard(m, target, ['Shift']);
    const level = collected(m, keyboard.keys.Shift.level.stream());

    dispatch(target, 'keydown', { key: 'Shift', repeat: false });
    expect(level).toEqual([true]);
    dispatch(target, 'keyup', { key: 'Shift' });
    expect(level).toEqual([true, false]);
  });

  it('gives as current the last value of the level: false before any event, then after keydown, keyup and blur', () => {
    const m = createMachine();
    const target = new EventTarget();
    const keyboard = fromKeyboard(m, target, ['Shift']);
    const current = (): boolean | undefined => keyboard.keys.Shift.level.current?.();

    expect(current()).toBe(false);
    dispatch(target, 'keydown', { key: 'Shift', repeat: false });
    expect(current()).toBe(true);
    dispatch(target, 'keyup', { key: 'Shift' });
    expect(current()).toBe(false);
    dispatch(target, 'keydown', { key: 'Shift', repeat: false });
    dispatch(target, 'blur', {});
    expect(current()).toBe(false);
  });

  it('counts one press per keydown that is not a repeat', () => {
    const m = createMachine();
    const target = new EventTarget();
    const keyboard = fromKeyboard(m, target, ['q']);
    const presses = keyboard.keys.q.presses;
    const total = collected(m, scan(m, presses.merge.concat, presses.merge.empty, presses.stream()));

    dispatch(target, 'keydown', { key: 'q', repeat: false });
    dispatch(target, 'keydown', { key: 'q', repeat: true });
    dispatch(target, 'keydown', { key: 'q', repeat: true });
    dispatch(target, 'keyup', { key: 'q' });
    dispatch(target, 'keydown', { key: 'q', repeat: false });

    expect(total.at(-1)).toBe(2);
  });

  it('gives the same levels for two keydowns of different keys in either order', () => {
    const levelsAfter = (order: readonly string[]): readonly boolean[] => {
      const m = createMachine();
      const target = new EventTarget();
      const keyboard = fromKeyboard(m, target, ['Shift', 'Alt']);
      const folded = (['Shift', 'Alt'] as const).map((key) => {
        const level = keyboard.keys[key].level;
        return collected(m, scan(m, level.merge.concat, level.merge.empty, level.stream()));
      });
      for (const key of order) dispatch(target, 'keydown', { key, repeat: false });
      return folded.map((seen) => seen.at(-1) ?? false);
    };

    expect(levelsAfter(['Shift', 'Alt'])).toEqual([true, true]);
    expect(levelsAfter(['Alt', 'Shift'])).toEqual(levelsAfter(['Shift', 'Alt']));
  });

  it('releases every key when the target loses focus', () => {
    const m = createMachine();
    const target = new EventTarget();
    const keyboard = fromKeyboard(m, target, ['Shift', 'Alt']);
    const shift = collected(m, keyboard.keys.Shift.level.stream());
    const alt = collected(m, keyboard.keys.Alt.level.stream());

    dispatch(target, 'keydown', { key: 'Shift', repeat: false });
    dispatch(target, 'keydown', { key: 'Alt', repeat: false });
    dispatch(target, 'blur', {});
    expect(shift).toEqual([true, false]);
    expect(alt).toEqual([true, false]);
  });

  it('ignores a key that is not in the list', () => {
    const m = createMachine();
    const target = new EventTarget();
    const keyboard = fromKeyboard(m, target, ['Shift']);
    const level = collected(m, keyboard.keys.Shift.level.stream());
    const presses = collected(m, keyboard.keys.Shift.presses.stream());

    dispatch(target, 'keydown', { key: 'Alt', repeat: false });
    dispatch(target, 'keyup', { key: 'Alt' });

    expect(level).toEqual([]);
    expect(presses).toEqual([]);
  });

  it('binds the level to a boolean port and the presses to a scalar port, and not the other way', () => {
    const m = createMachine();
    const router = createRouter(m);
    const target = new EventTarget();
    const keyboard = fromKeyboard(m, target, ['Alt']);
    const held = router.open(port('held', signature(booleanType, or, [true, false])));
    const count = router.open(port('count', signature(scalarType, sum, [1, 2])));
    const seen = collected(m, held.stream());

    expect(held.bind(keyboard.keys.Alt.level).ok).toBe(true);
    expect(count.bind(keyboard.keys.Alt.presses).ok).toBe(true);
    expect(count.bind(keyboard.keys.Alt.level)).toMatchObject({ ok: false, reason: 'type-mismatch' });
    dispatch(target, 'keydown', { key: 'Alt', repeat: false });

    expect(seen).toEqual([true]);
  });

  it('stops listening once disposed, and lets a second adapter take another name', () => {
    const m = createMachine();
    const target = new EventTarget();
    const keyboard = fromKeyboard(m, target, ['Shift']);
    const level = collected(m, keyboard.keys.Shift.level.stream());

    keyboard.dispose();
    dispatch(target, 'keydown', { key: 'Shift', repeat: false });

    expect(level).toEqual([]);
    expect(() => fromKeyboard(m, target, ['Shift'])).toThrow(/already exists/);
    expect(() => fromKeyboard(m, target, ['Shift'], 'second')).not.toThrow();
  });
});
