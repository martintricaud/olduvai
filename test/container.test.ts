import { describe, expect, it } from 'vitest';
import {
  containerCommandType,
  NO_MARKS,
  addEngaged,
  addInstrument,
  containerSubstrate,
  deleteEngaged,
  marksOfAdd,
  marksOfDelete,
  removeInstrument,
} from '../src/container';
import type { ContainerInput, Hit, Kind, Place } from '../src/container';
import { lifecycleViolations } from '../src/instrument';
import { createMachine } from '../src/machine';
import type { Channel } from '../src/machine';
import { createRouter } from '../src/routing';
import { from } from '../src/signal';
import { gripType, pickUp } from '../src/substrate';

type Layer = { readonly id: string; readonly kind: string };
type Vertex = { readonly id: string; readonly x: number; readonly y: number };

const LAYER_KINDS: readonly Kind[] = [
  { id: 'raster', label: 'Raster' },
  { id: 'vector', label: 'Vector' },
];
const VERTEX_KINDS: readonly Kind[] = [{ id: 'vertex', label: 'Vertex' }];
const GRIPS = gripType(containerCommandType);

const at = (index: number, x = 0, y = 0): Place => ({ x, y, index });

/** Two containers of unlike items, and the two instruments in two hands. */
const setup = () => {
  const m = createMachine();
  const router = createRouter(m);
  const layers = containerSubstrate<Layer>(
    m,
    router,
    'layers',
    [{ id: 'base', kind: 'raster' }],
    (kind, _place, id) => ({ id, kind }),
    (layer) => layer.id,
  );
  const vertices = containerSubstrate<Vertex>(
    m,
    router,
    'vertices',
    [],
    (_kind, place, id) => ({ id, x: place.x, y: place.y }),
    (vertex) => vertex.id,
  );
  const adding = m.pushChannel<ContainerInput>('adding');
  const deleting = m.pushChannel<ContainerInput>('deleting');
  const adder = pickUp(m, 'add', addInstrument, GRIPS, from(m, adding), [layers, vertices]);
  const deleter = pickUp(m, 'delete', removeInstrument, GRIPS, from(m, deleting), [layers, vertices]);
  return { m, layers, vertices, adding, deleting, adder, deleter };
};

const onLayers = (index: number, element?: string): Hit => ({
  container: 'layers',
  kinds: LAYER_KINDS,
  element,
  place: at(index),
});
const onVertices = (x: number, y: number, element?: string): Hit => ({
  container: 'vertices',
  kinds: VERTEX_KINDS,
  element,
  place: at(0, x, y),
});

const pointer = (kind: 'down' | 'move' | 'up', hit?: Hit): ContainerInput => ({ kind, hit, x: 500, y: 300 });

const feed = (inputs: Channel<ContainerInput>, sequence: readonly ContainerInput[]): void => {
  for (const input of sequence) inputs.push(input);
};

const kindsOf = (layers: readonly Layer[]): string[] => layers.map((layer) => layer.kind);

describe('Add', () => {
  it('adds at once, at the place of the press, to a container that declares one kind', () => {
    const { vertices, adding } = setup();

    feed(adding, [pointer('down', onVertices(40, 30))]);

    expect(vertices.items()).toEqual([{ id: 'vertices-1', x: 40, y: 30 }]);
  });

  it('waits for a choice on a container that declares several kinds, then adds the chosen one at the index', () => {
    const { layers, adding, adder } = setup();

    feed(adding, [pointer('down', onLayers(0))]);
    expect(layers.items().length).toBe(1);
    expect(adder.attrs()).toMatchObject({ phase: 'choosing', x: 500, y: 300 });

    feed(adding, [{ kind: 'choose', of: 'vector' }]);

    expect(kindsOf(layers.items())).toEqual(['vector', 'raster']);
    expect(adder.attrs()).toEqual({ phase: 'idle', over: undefined });
  });

  it('adds nothing on Cancel, nor for a choice made after it', () => {
    const { layers, adding } = setup();

    feed(adding, [pointer('down', onLayers(1)), { kind: 'cancel' }, { kind: 'choose', of: 'vector' }]);

    expect(kindsOf(layers.items())).toEqual(['raster']);
  });

  it('does nothing on a container that declares no kind now, nor outside every container', () => {
    const { layers, vertices, adding } = setup();

    feed(adding, [pointer('down', { ...onVertices(1, 1), kinds: [] }), pointer('down')]);

    expect(vertices.items()).toEqual([]);
    expect(layers.items().length).toBe(1);
  });

  it('keeps a pending choice through a press outside every container, and replaces it by a press on another', () => {
    const { layers, vertices, adding, adder } = setup();
    feed(adding, [pointer('down', onLayers(1))]);

    feed(adding, [pointer('down'), pointer('move', onLayers(0)), pointer('up')]);
    expect(adder.attrs()).toMatchObject({ phase: 'choosing', hit: { place: { index: 1 } } });

    feed(adding, [pointer('down', onVertices(5, 6))]);
    expect(vertices.items().length).toBe(1);
    expect(layers.items().length).toBe(1);
  });

  it('adds at the end where the view gave no rank', () => {
    const { layers, adding } = setup();

    feed(adding, [pointer('down', { ...onLayers(0), place: { x: 0, y: 0, index: undefined } }), { kind: 'choose', of: 'vector' }]);

    expect(kindsOf(layers.items())).toEqual(['raster', 'vector']);
  });

  it('inserts at the end for an index past the last element', () => {
    const { layers, adding } = setup();

    feed(adding, [pointer('down', onLayers(99)), { kind: 'choose', of: 'vector' }]);

    expect(kindsOf(layers.items())).toEqual(['raster', 'vector']);
  });
});

describe("Add's ghost", () => {
  it('sits where the element would go while the instrument is over a container that can create', () => {
    const { adding, adder } = setup();

    feed(adding, [pointer('move', onLayers(1))]);

    expect(marksOfAdd(adder.attrs())).toEqual({ ...NO_MARKS, container: 'layers', insertion: at(1) });
  });

  it('is absent outside every container and over one that declares no kind now', () => {
    const { adding, adder } = setup();
    feed(adding, [pointer('move', onLayers(1))]);

    feed(adding, [pointer('move')]);
    expect(marksOfAdd(adder.attrs())).toEqual(NO_MARKS);

    feed(adding, [pointer('move', { ...onVertices(1, 1), kinds: [] })]);
    expect(marksOfAdd(adder.attrs())).toEqual(NO_MARKS);
  });

  it('stays in place while a kind is chosen, and goes once it is', () => {
    const { adding, adder } = setup();

    feed(adding, [pointer('down', onLayers(1)), pointer('move', onLayers(0))]);
    expect(marksOfAdd(adder.attrs()).insertion).toEqual(at(1));

    feed(adding, [{ kind: 'choose', of: 'raster' }]);
    expect(marksOfAdd(adder.attrs())).toEqual(NO_MARKS);
  });
});

describe('Delete', () => {
  /** Three layers named base, layers-1 and layers-2. */
  const three = () => {
    const made = setup();
    feed(made.adding, [
      pointer('down', onLayers(1)),
      { kind: 'choose', of: 'vector' },
      pointer('down', onLayers(2)),
      { kind: 'choose', of: 'raster' },
    ]);
    return made;
  };

  it('marks the element under the pointer, and none once the pointer leaves it', () => {
    const { deleting, deleter } = three();

    feed(deleting, [pointer('move', onLayers(0, 'base'))]);
    expect(marksOfDelete(deleter.attrs())).toEqual({ ...NO_MARKS, container: 'layers', hovered: 'base' });

    feed(deleting, [pointer('move', onLayers(0))]);
    expect(marksOfDelete(deleter.attrs())).toEqual(NO_MARKS);
  });

  it('collects each element swept while pressed once, in the order met, ignoring another container', () => {
    const { deleting, deleter } = three();

    feed(deleting, [
      pointer('down', onLayers(0, 'base')),
      pointer('move', onLayers(1, 'layers-1')),
      pointer('move', onVertices(1, 1, 'vertices-9')),
      pointer('move', onLayers(0, 'base')),
      pointer('move', onLayers(2, 'layers-2')),
    ]);

    expect(marksOfDelete(deleter.attrs())).toEqual({
      ...NO_MARKS,
      container: 'layers',
      pending: ['base', 'layers-1', 'layers-2'],
    });
  });

  it('asks for confirmation at the release, and removes exactly the collected elements on Confirm', () => {
    const { layers, deleting, deleter } = three();
    feed(deleting, [pointer('down', onLayers(0, 'base')), pointer('move', onLayers(1, 'layers-1')), pointer('up')]);
    expect(deleter.attrs()).toMatchObject({ phase: 'confirming', ids: ['base', 'layers-1'], x: 500, y: 300 });
    expect(layers.items().length).toBe(3);

    feed(deleting, [{ kind: 'confirm' }]);

    expect(layers.items().map((layer) => layer.id)).toEqual(['layers-2']);
    expect(marksOfDelete(deleter.attrs())).toEqual(NO_MARKS);
  });

  it('removes nothing on Cancel, nor for a confirmation sent after it', () => {
    const { layers, deleting } = three();

    feed(deleting, [pointer('down', onLayers(0, 'base')), pointer('up'), { kind: 'cancel' }, { kind: 'confirm' }]);

    expect(layers.items().length).toBe(3);
  });

  it('returns to idle when a press and release collected nothing', () => {
    const { deleting, deleter } = three();

    feed(deleting, [pointer('down', onLayers(0)), pointer('up')]);

    expect(deleter.attrs()).toEqual({ phase: 'idle', hovered: undefined });
  });

  it('keeps a pending confirmation through a move, and replaces it by a new press', () => {
    const { deleting, deleter } = three();
    feed(deleting, [pointer('down', onLayers(0, 'base')), pointer('up')]);

    feed(deleting, [pointer('move', onLayers(1, 'layers-1'))]);
    expect(marksOfDelete(deleter.attrs()).pending).toEqual(['base']);

    feed(deleting, [pointer('down', onLayers(1, 'layers-1'))]);
    expect(marksOfDelete(deleter.attrs()).pending).toEqual(['layers-1']);
  });
});

describe('polymorphism', () => {
  it('lets the same two instruments act on two containers of unlike items', () => {
    const { layers, vertices, adding, deleting, adder, deleter } = setup();
    expect(adder.bound).toEqual(['layers', 'vertices']);
    expect(deleter.bound).toEqual(['layers', 'vertices']);

    feed(adding, [pointer('down', onVertices(40, 30)), pointer('down', onVertices(80, 30))]);
    feed(adding, [pointer('down', onLayers(1)), { kind: 'choose', of: 'vector' }]);
    feed(deleting, [pointer('down', onVertices(40, 30, 'vertices-1')), pointer('up'), { kind: 'confirm' }]);
    feed(deleting, [pointer('down', onLayers(0, 'base')), pointer('up'), { kind: 'confirm' }]);

    expect(vertices.items()).toEqual([{ id: 'vertices-2', x: 80, y: 30 }]);
    expect(layers.items()).toEqual([{ id: 'layers-1', kind: 'vector' }]);
  });
});

describe('putting the instrument down', () => {
  it('leaves the container unchanged when dropped during a pending choice, and starts anew at the next pick-up', () => {
    const { m, layers, vertices, adding, adder } = setup();
    feed(adding, [pointer('down', onLayers(1))]);

    adder.drop();
    feed(adding, [{ kind: 'choose', of: 'vector' }]);
    expect(layers.items().length).toBe(1);

    const again = pickUp(m, 'add', addInstrument, GRIPS, from(m, adding), [layers, vertices]);
    expect(again.attrs()).toEqual({ phase: 'idle', over: undefined });
    feed(adding, [{ kind: 'choose', of: 'vector' }]);
    expect(layers.items().length).toBe(1);
  });

  it('leaves the container unchanged when dropped during a pending confirmation', () => {
    const { layers, deleting, deleter } = setup();
    feed(deleting, [pointer('down', onLayers(0, 'base')), pointer('up')]);

    deleter.drop();
    feed(deleting, [{ kind: 'confirm' }]);

    expect(layers.items().length).toBe(1);
  });
});

describe('lifecycle', () => {
  const inputs: readonly ContainerInput[] = [
    pointer('down', onLayers(1, 'base')),
    pointer('down', onVertices(1, 1)),
    pointer('down'),
    pointer('move', onLayers(0, 'base')),
    pointer('move'),
    pointer('up'),
    { kind: 'choose', of: 'vector' },
    { kind: 'confirm' },
    { kind: 'cancel' },
  ];

  it('lets Add and Delete always begin and always end', () => {
    expect(lifecycleViolations(addInstrument, { inputs, engaged: addEngaged, depth: 4 })).toEqual({
      cannotEngage: [],
      cannotRelease: [],
    });
    expect(lifecycleViolations(removeInstrument, { inputs, engaged: deleteEngaged, depth: 4 })).toEqual({
      cannotEngage: [],
      cannotRelease: [],
    });
  });
});

describe('a move command', () => {
  const setupPlaced = (moved?: (vertex: Vertex, to: (at: { x: number; y: number }) => { x: number; y: number }) => Vertex) => {
    const m = createMachine();
    const vertices = containerSubstrate<Vertex>(
      m,
      createRouter(m),
      'vertices',
      [
        { id: 'p', x: 1, y: 2 },
        { id: 'q', x: 5, y: 5 },
      ],
      (_kind, place, id) => ({ id, x: place.x, y: place.y }),
      (vertex) => vertex.id,
      moved,
    );
    const commands = m.pushChannel<unknown>('commands');
    vertices.accept({ name: 'hand', type: GRIPS, stream: () => from(m, commands) });
    return { vertices, commands };
  };
  const shift = { kind: 'once', command: { kind: 'move', id: 'p', to: (at: { x: number; y: number }) => ({ x: at.x + 10, y: at.y - 1 }) } };

  it('gives the element named its next position, and leaves the others', () => {
    const { vertices, commands } = setupPlaced((vertex, to) => ({ ...vertex, ...to(vertex) }));

    commands.push(shift);

    expect(vertices.items()).toEqual([
      { id: 'p', x: 11, y: 1 },
      { id: 'q', x: 5, y: 5 },
    ]);
  });

  it('is ignored by a container whose elements have no position', () => {
    const { vertices, commands } = setupPlaced();

    commands.push(shift);

    expect(vertices.items()).toEqual([
      { id: 'p', x: 1, y: 2 },
      { id: 'q', x: 5, y: 5 },
    ]);
  });
});
