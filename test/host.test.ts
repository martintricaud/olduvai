import { describe, expect, it } from 'vitest';
import { addInstrument, containerCommandType, NO_MARKS } from '../src/container';
import type { ContainerInput, Hit, Marks } from '../src/container';
import { displace } from '../src/displacement';
import type { Pt } from '../src/displacement';
import { createHost } from '../src/host';
import type { Container, Host, Placed } from '../src/host';
import { from } from '../src/signal';
import { gripType, pickUp } from '../src/substrate';
import type { View } from '../src/targeting';
import { typeInstrument } from '../src/type-instrument';
import type { TypeInput } from '../src/type-instrument';

const GRIPS = gripType(containerCommandType);

const hitOn = (container: string, element?: string, kinds: Hit['kinds'] = []): Hit => ({
  container,
  kinds,
  element,
  place: { x: 0, y: 0, index: undefined },
});

/** A view drawn by hand, whose corner is at (20, 30). */
const framed = (name: string): View => ({
  name,
  rect: () => ({ left: 20, top: 30, right: 820, bottom: 630 }),
  graph: () => [],
});

const rows = (): Container & { readonly added: string[]; readonly removed: string[] } => {
  const added: string[] = [];
  const removed: string[] = [];
  return {
    added,
    removed,
    kinds: () => [{ id: 'row', label: 'Row' }],
    add: (kind) => void added.push(kind),
    remove: (ids) => void removed.push(...ids),
  };
};

/** A container of positions that records its moves, with element '7' at (100, 50). */
const recording = (host: Host, name: string, always: boolean) => {
  const places = new Map<string, Pt>([['7', { x: 100, y: 50 }]]);
  const moves: [string, Pt][] = [];
  const container: Placed = {
    position: (id) => places.get(id),
    move: (id, to) => {
      places.set(id, to);
      moves.push([id, to]);
    },
  };
  host.registerPlaced(name, container, always);
  host.registerView(framed(name));
  return { moves };
};

const pointer = (kind: 'down' | 'move' | 'up', x: number, y: number, hit?: Hit): ContainerInput => ({ kind, hit, x, y });

describe('createHost', () => {
  it('gives each host its own machine, router, views, registries and claims', () => {
    const one = createHost();
    const other = createHost();
    one.registerContainer('rows', rows());
    one.registerPlaced('points', { position: () => undefined, move: () => {} });
    one.registerWritten('names', { write: () => true });
    one.registerView(framed('rows'));
    one.claim(['rows']);

    expect([one.machine === other.machine, one.router === other.router, one.views === other.views]).toEqual([
      false,
      false,
      false,
    ]);
    expect(one.targets().map((target) => target.name)).toEqual(['rows', 'points', 'names']);
    expect(other.targets()).toEqual([]);
    expect([other.enrolled('rows'), other.placedIn('points'), other.writtenIn('names'), other.views.get('rows')]).toEqual(
      [undefined, undefined, undefined, undefined],
    );
    expect([other.holds({ container: 'rows' }), other.claimed('rows'), other.writtenNames()]).toEqual([false, false, []]);
    // A channel name is unique within a machine only.
    one.machine.pushChannel('inputs');
    expect(() => other.machine.pushChannel('inputs')).not.toThrow();
  });

  it('keeps an entry that replaced another when the first one is released', () => {
    const host = createHost();
    const first = rows();
    const later = rows();
    const release = host.enrol('rows', first);
    host.enrol('rows', later);
    release();

    expect(host.enrolled('rows')).toBe(later);
  });

  it('records whether a placed container is moved whatever instrument is chosen', () => {
    const host = createHost();
    const always: Placed = { position: () => undefined, move: () => {} };
    const release = host.enrolPlaced('panels', always, true);

    expect(host.placedIn('panels')).toEqual({ placed: always, always: true });
    release();
    expect(host.placedIn('panels')).toBeUndefined();
  });

  it('performs the add and remove commands an instrument sends on the container registered under the name', () => {
    const host = createHost();
    const container = rows();
    host.registerContainer('rows', container);
    const inputs = host.machine.pushChannel<ContainerInput>('add:inputs');
    pickUp(host.machine, 'add', addInstrument, GRIPS, from(host.machine, inputs), host.targets());

    inputs.push(pointer('down', 0, 0, hitOn('rows', undefined, container.kinds())));

    expect(container.added).toEqual(['row']);
  });

  it('performs a write and reports whether the element took the text', () => {
    const accepted: boolean[] = [];
    const host = createHost({ onWrite: (took) => void accepted.push(took) });
    const texts: [string, string][] = [];
    host.registerWritten('names', {
      write: (id, text) => {
        texts.push([id, text]);
        return text !== 'no';
      },
    });
    const inputs = host.machine.pushChannel<TypeInput>('type:inputs');
    pickUp(host.machine, 'type', typeInstrument, GRIPS, from(host.machine, inputs), host.targets());

    inputs.push({ kind: 'character', of: 'a' });
    inputs.push({ kind: 'down', hit: hitOn('names', 'first'), x: 0, y: 0 });
    inputs.push({ kind: 'character', of: 'no' });
    inputs.push({ kind: 'down', hit: hitOn('names', 'second'), x: 0, y: 0 });

    expect(texts).toEqual([
      ['first', 'a'],
      ['second', 'no'],
    ]);
    expect(accepted).toEqual([true, false]);
  });
});

describe('the hosting of a displacement instrument', () => {
  const inHand = () => {
    const host = createHost();
    const panels = recording(host, 'panels', true);
    const points = recording(host, 'points', false);
    const displacing = host.displacement('displace', displace);
    const shown: Marks[] = [];
    const release = displacing.attach(new EventTarget(), (marks) => void shown.push(marks));
    return { host, panels, points, displacing, shown, release };
  };

  it('moves the element pressed by the movement of the pointer, in pixels of the view, on both axes', () => {
    const { panels, displacing } = inHand();

    displacing.input(pointer('down', 125, 85, hitOn('panels', '7')));
    displacing.input(pointer('move', 135, 80, hitOn('panels', '7')));
    displacing.input(pointer('up', 135, 80));
    displacing.input(pointer('move', 300, 400));

    expect(panels.moves).toEqual([['7', { x: 110, y: 45 }]]);
  });

  it('takes a container registered with always at once, and every other one only while selected', () => {
    const { host, displacing } = inHand();

    expect([displacing.takes(hitOn('panels')), displacing.takes(hitOn('points'))]).toEqual([true, false]);
    const deselect = displacing.select();
    expect(displacing.takes(hitOn('points'))).toBe(true);
    host.claim(['points']);
    expect(displacing.takes(hitOn('points'))).toBe(false);
    deselect();
    expect(displacing.takes(hitOn('panels'))).toBe(true);
    expect(displacing.takes(hitOn('nowhere'))).toBe(false);
  });

  it('shows its marks only while selected', () => {
    const { displacing, shown } = inHand();

    displacing.input(pointer('move', 125, 85, hitOn('panels', '7')));
    displacing.select();
    displacing.input(pointer('move', 126, 85, hitOn('panels', '7')));

    expect(shown).toEqual([{ ...NO_MARKS, container: 'panels', hovered: '7' }]);
  });

  it('reaches an element drawn by its view from as far as its radius', () => {
    /** A canvas at (20, 30) that marks no element: the view is asked. */
    const canvas = Object.assign(new EventTarget(), {
      parentElement: null,
      getAttribute: (name: string) => (name === 'data-container' ? 'points' : null),
      getBoundingClientRect: () => ({ left: 20, top: 30, right: 820, bottom: 630 }),
      querySelectorAll: () => [],
    });
    const moved = (radius?: number): [string, Pt][] => {
      const host = createHost();
      const { moves } = recording(host, 'points', true);
      // The view of `recording` is replaced by one that draws element '7' at its position.
      host.registerView({ ...framed('points'), graph: () => [['7', { left: 120, top: 80, right: 120, bottom: 80 }]] });
      host.displacement('displace', displace, { radius }).attach(canvas);
      const at = (type: string, x: number, y: number): Event =>
        Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, pointerId: 1 });
      canvas.dispatchEvent(at('pointerdown', 124, 80));
      canvas.dispatchEvent(at('pointermove', 134, 75));
      canvas.dispatchEvent(at('pointerup', 134, 75));
      return moves;
    };

    expect(moved(6)).toEqual([['7', { x: 110, y: 45 }]]);
    expect(moved()).toEqual([]);
  });

  it('moves nothing once detached', () => {
    const { panels, displacing, release } = inHand();
    release();

    displacing.input(pointer('down', 125, 85, hitOn('panels', '7')));
    displacing.input(pointer('move', 135, 80, hitOn('panels', '7')));

    expect(panels.moves).toEqual([]);
  });
});
