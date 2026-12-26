import { describe, expect, it } from 'vitest';
import { createMachine } from '../src/machine';
import type { Machine, Stream } from '../src/machine';
import { fromPointer } from '../src/pointer';
import { createRouter, port } from '../src/routing';
import { scan } from '../src/signal';
import { or, vector } from '../src/monoid';
import { scalarType, signature, vectorType } from '../src/type';
import { sum } from '../src/monoid';

const collected = <A>(m: Machine, stream: Stream<A>): A[] => {
  const seen: A[] = [];
  m.output(stream, (value) => seen.push(value));
  return seen;
};

/** Node has no PointerEvent: a plain event that carries the fields the adapter reads. */
const dispatch = (target: EventTarget, type: string, fields: object): void => {
  target.dispatchEvent(Object.assign(new Event(type), fields));
};

describe('fromPointer', () => {
  it('turns each pointermove into one movement, and their fold is the total displacement', () => {
    const m = createMachine();
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const moves = collected(m, pointer.movement.stream());
    const total = collected(
      m,
      scan(m, pointer.movement.merge.concat, pointer.movement.merge.empty, pointer.movement.stream()),
    );

    dispatch(target, 'pointermove', { movementX: 3, movementY: -1, pressure: 0.5 });
    dispatch(target, 'pointermove', { movementX: 2, movementY: 4, pressure: 0.5 });

    expect(moves).toEqual([
      [3, -1],
      [2, 4],
    ]);
    expect(total.at(-1)).toEqual([5, 3]);
  });

  it('gives pressure, tilt, buttons and wheel each a source of its own', () => {
    const m = createMachine();
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const pressure = collected(m, pointer.pressure.stream());
    const tilt = collected(m, pointer.tilt.stream());
    const buttons = collected(m, pointer.buttons.stream());
    const wheel = collected(m, pointer.wheel.stream());

    dispatch(target, 'pointerdown', { buttons: 1 });
    dispatch(target, 'pointermove', { movementX: 0, movementY: 0, pressure: 0.7, tiltX: -30, tiltY: 10 });
    dispatch(target, 'pointerup', { buttons: 0 });
    dispatch(target, 'wheel', { deltaY: 120 });

    expect(pressure).toEqual([0.7]);
    expect(tilt).toEqual([[30, 10]]);
    expect(buttons).toEqual([true, false]);
    expect(wheel).toEqual([120]);
  });

  it('turns the right level on for a pointerdown of button 2, leaves left off, and turns it off on pointerup', () => {
    const m = createMachine();
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const left = collected(m, pointer.left.stream());
    const middle = collected(m, pointer.middle.stream());
    const right = collected(m, pointer.right.stream());

    dispatch(target, 'pointerdown', { button: 2, buttons: 2 });

    expect(right).toEqual([true]);
    expect(left).toEqual([]);

    dispatch(target, 'pointerup', { button: 2, buttons: 0 });

    expect(right).toEqual([true, false]);
    expect(left).toEqual([]);
    expect(middle).toEqual([]);
    expect(pointer.right.name).toBe('pointer:right');
    expect(pointer.right.merge).toBe(or);
  });

  it('gives as current of right and of buttons whether they are down, following button 2', () => {
    const m = createMachine();
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const right = (): boolean | undefined => pointer.right.current?.();
    const buttons = (): boolean | undefined => pointer.buttons.current?.();

    expect([right(), buttons()]).toEqual([false, false]);
    dispatch(target, 'pointerdown', { button: 2, buttons: 2 });
    expect([right(), buttons()]).toEqual([true, true]);
    expect(pointer.left.current?.()).toBe(false);
    dispatch(target, 'pointerup', { button: 2, buttons: 0 });
    expect([right(), buttons()]).toEqual([false, false]);
  });

  it('follows a second button pressed and released during a drag, which arrives as a pointermove', () => {
    const m = createMachine();
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const left = collected(m, pointer.left.stream());
    const middle = collected(m, pointer.middle.stream());

    dispatch(target, 'pointerdown', { button: 0, buttons: 1 });
    dispatch(target, 'pointermove', { movementX: 1, movementY: 0, button: -1, buttons: 1 });
    dispatch(target, 'pointermove', { movementX: 0, movementY: 0, button: 1, buttons: 5 });
    dispatch(target, 'pointermove', { movementX: 1, movementY: 0, button: -1, buttons: 5 });
    dispatch(target, 'pointermove', { movementX: 0, movementY: 0, button: 1, buttons: 1 });
    dispatch(target, 'pointerup', { button: 0, buttons: 0 });

    expect(left).toEqual([true, false]);
    expect(middle).toEqual([true, false]);
  });

  it('turns every button level off when the target loses focus', () => {
    const m = createMachine();
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const left = collected(m, pointer.left.stream());
    const right = collected(m, pointer.right.stream());
    const buttons = collected(m, pointer.buttons.stream());

    dispatch(target, 'pointerdown', { button: 0, buttons: 1 });
    dispatch(target, 'pointermove', { movementX: 0, movementY: 0, button: 2, buttons: 3 });
    dispatch(target, 'blur', {});
    dispatch(target, 'blur', {});

    expect(left).toEqual([true, false]);
    expect(right).toEqual([true, false]);
    expect(buttons).toEqual([true, false]);
    expect(pointer.buttons.current?.()).toBe(false);
  });

  it('binds to the ports of matching shape, and is refused by the others', () => {
    const m = createMachine();
    const router = createRouter(m);
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const delta = router.open(port('delta', signature(vectorType(2), vector(2), [[1, 0], [0, 1]])));
    const gain = router.open(port('gain', signature(scalarType, sum, [1, 2])));
    const seen = collected(m, delta.stream());

    expect(delta.bind(pointer.movement).ok).toBe(true);
    expect(gain.bind(pointer.pressure).ok).toBe(true);
    expect(gain.bind(pointer.movement)).toMatchObject({ ok: false, reason: 'type-mismatch' });
    dispatch(target, 'pointermove', { movementX: 3, movementY: -1 });

    expect(seen).toEqual([[3, -1]]);
  });

  it('stops listening once disposed, and lets a second adapter take another name', () => {
    const m = createMachine();
    const target = new EventTarget();
    const pointer = fromPointer(m, target);
    const moves = collected(m, pointer.movement.stream());

    pointer.dispose();
    dispatch(target, 'pointermove', { movementX: 3, movementY: -1 });

    expect(moves).toEqual([]);
    expect(() => fromPointer(m, target)).toThrow(/already exists/);
    expect(() => fromPointer(m, target, 'pen')).not.toThrow();
  });
});
