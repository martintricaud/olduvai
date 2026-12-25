# Implementation Plan: targeting — the relation between the screen and the data, in both directions

## Overview

An instrument acts on what is under it, and shows marks where the data it holds is displayed. `oldowan` does neither yet: its instruments receive the target in their input, and brushetta keeps its own code to find it (`resolveHit`, `takePointer` in `brushetta/src/lib/container.ts`). Muesli and alliage-features would each have to write theirs. Martin set targeting as the priority on 2026-11-19.

The design follows a restatement Martin accepted the same day. A widget declares one relation, "this place on the screen shows this part of the data". Two maps come from it: `under(region)`, the data shown somewhere in a region, which is targeting; and `whereShown(data)`, the places that show some of the data, which is where marks are drawn. Each has an adjoint, derived by the library: `within(region)`, the data shown only inside the region, and `only(data)`, the test that a place shows nothing outside the data. The two given maps must agree, and the library checks that on samples, as it checks merges.

After this plan `oldowan` has a targeting module with no dependency on the DOM, a DOM adapter that builds a widget's declaration from `data-container` and `data-element` attributes, and the function that turns pointer events into the inputs of the container instruments. Brushetta uses them in place of its own code, and draws the marks of an instrument through `whereShown`, in one overlay, for the layer list and the canvas alike.

Out of scope: the sandbox's `use:target` registry and its numeric targets; data parts deeper than a container and one element; bidirectional bindings between changes, which Martin and I identified as a separate claim for layer 4; keyboard targeting.

## Unknowns

Resolved during planning by reading both code bases and by one measurement in Chromium.

**What a widget declares.** A named view with two functions: `under(region)` returns the ids of the elements shown in the region, and `whereShown(ids)` returns the rectangles where they are shown. A region is a rectangle or a disc; a point is a disc of radius 0. A view also states its own rectangle, whether the order of its elements on screen is their order in the data, and along which axis they are laid out.

**Which law is checkable.** The two functions are images of one relation, so for a region U and an element d: d is in `under(U)` exactly when a rectangle of `whereShown([d])` meets U. `viewViolations` checks this on sample regions and elements. The adjunctions then hold by construction, because `within` and `only` are derived from the two functions and not supplied.

**What the nesting condition is.** Walking up from the pointer is correct only if a marked element lies inside the widget that shows its container. `nestingViolations` reports a `data-element` with no enclosing `data-container`, and a `data-container` nested in another: this plan has no data part deeper than two levels, so the second case is an error by definition.

**What order means.** Brushetta computes an insertion rank as the number of rows whose centre is above the pointer. That is valid only where screen order is data order. A view that declares it is not ordered gives no rank, and Add then shows no ghost and adds at the end. Both of brushetta's views of a list are ordered today.

**What the DOM costs.** Measured in Chromium on rows 18 pixels high. `under` of a point, through the browser's hit test and the walk up: about 1 µs, whatever the number of rows. `under` of a rectangle, by testing every marked element's box: 0.016 ms for 10 rows, 0.6 ms for 1000, 2.7 ms for 5000. `whereShown` of one element: 5 µs among 1000. A point is therefore the footprint to use on every pointer move, and a rectangle scan stays under a frame up to several thousand elements.

**Where the kinds come from.** A hit for the container instruments carries the kinds the container can create. Those belong to the substrate, not to the view. The function that builds a hit takes a lookup from container name to kinds, which the application supplies.

**Which marks move to the overlay.** Marks on data that exists (the element under the instrument, the elements pending) are drawn from `whereShown`, in one overlay, with no code in the widget. The ghost of an element that does not exist yet stays with the widget: the layer list makes room for it between two rows, which only the widget can do.

**Residual runtime risks.**
- An overlay rectangle is drawn from a box read at one moment. If the widget moves in the same frame (a box being dragged), the mark may trail by a frame.
- `within` and `only` have no consumer in brushetta after this plan. They are tested in `oldowan` and wait for an instrument that selects by enclosure.

---

### Checkpoint 1 (oldowan): the targeting module [x]

Implemented. `only` takes the point as two numbers and returns the answer; `createViews().under` returns every view the region reaches, since which of two overlapping views is in front is known to the interface only.

**Files to create/modify**:
- Create `src/targeting.ts`: `Rect`, `Region` (rectangle or disc) with `meets` and `encloses`; `View` (`name`, `rect()`, `ordered`, `axis`, `under(region)`, `whereShown(ids)`); `createViews()` with `register(view)` returning a disposer, `under(region)` over every view, and `whereShown(container, ids)`; the derived `within(view, region)` and `only(view, ids)`; `viewViolations(view, regions, ids)`.
- Modify `src/index.ts`.
- Create `test/targeting.test.ts`, with views defined by plain tables of rectangles.

**Acceptance Criteria**:
- `under` of a region returns the elements whose rectangles meet it, for a rectangle and for a disc, and nothing for a region outside the view.
- `within` returns the elements all of whose rectangles lie inside the region, and is a subset of `under` for every sample.
- `only(view, ids)` is true at a point that shows nothing outside the ids and false at a point that shows another element.
- For every sample region U and set V: `under(U)` is included in V exactly when every sample point of U satisfies `only(V)`.
- `viewViolations` reports nothing for a consistent view, and reports a view whose `whereShown` returns a rectangle that its `under` does not find.
- `pnpm check` and `pnpm test` pass.

---

### Checkpoint 2 (oldowan): the DOM adapter and the pointer [x]

Implemented. Deviations: a ghost is still published for an unordered view, because a canvas places by position; its place has no rank, and a list draws no ghost row without one. The listeners are added with `{ capture: true }`: Node 24 does not remove a listener added with the boolean form, which made a test of detaching fail. `rankAt` lives in `targeting.ts`, since it needs no DOM.

**Files to create/modify**:
- Create `src/dom.ts`: `domView(root, options)` building a view from the `data-container` name of `root` and its `data-element` descendants; `nestingViolations(root)`; `hitAt(views, x, y, kindsOf)` returning the container instruments' `Hit`, with the rank when the view is ordered; `takePointer(target, views, kindsOf, onInput)`, the capture-phase listeners carried over from brushetta, which call `onInput` with a `ContainerInput`.
- Modify `src/container.ts`: a hit's place has no rank when the view is not ordered; Add offers no ghost and adds at the end in that case.
- Modify `src/index.ts`.
- Create `test/dom.test.ts`, with plain objects standing for elements, as brushetta's `container.test.ts` does.
- Modify `test/container.test.ts` for the place without a rank.
- Modify `README.md`.

**Acceptance Criteria**:
- The cases of brushetta's `container.test.ts` hold for `hitAt`: the nearest marked element under the nearest container; no element on the widget itself; the widget's own coordinates; the rank for a pointer above, between and below the rows.
- `hitAt` gives no rank for a view declared unordered.
- `nestingViolations` reports a marked element outside every container, and a container inside another.
- `viewViolations` reports nothing for a `domView` over a sample tree.
- `pnpm check` and `pnpm test` pass.

---

### Checkpoint 3 (brushetta): targeting and marks through oldowan [x]

Implemented in brushetta commit `142877b` on branch `targeting`.

Done on a new branch `targeting`, created from `oldowan-switch`.

**Files to create/modify**:
- Create `src/lib/components/Marks.svelte`: one overlay, fixed over the page and transparent to the pointer, which draws a rectangle at each place `whereShown` gives for the hovered element and for each pending element.
- Modify `src/lib/instruments.ts`: holds the views beside the machine; `registerView`.
- Modify `src/lib/container.ts`: `resolveHit`, `takePointer` and the element registry lookup by DOM go; the `Container` adapter loses `elementAt`; the marks stream stays.
- Modify `src/lib/document.ts`: `verticesContainer` loses `elementAt`; create `verticesView(document, canvas)`, whose `under` finds the vertices within a region and whose `whereShown` gives a small rectangle around each.
- Modify `src/lib/add.ts`, `src/lib/delete.ts`: `takePointer` comes from `oldowan`.
- Modify `src/lib/components/Layers.svelte`: registers a `domView`; loses the hovered and pending styles; keeps the ghost row.
- Modify `src/lib/composite.ts`: loses the hovered and pending squares; keeps the ghost vertex.
- Modify `src/App.svelte`: mounts `Marks`; registers the canvas view.
- Modify the tests of each module above.

**Acceptance Criteria**:
- No identifier `resolveHit` or `elementAt` remains in `brushetta/src`.
- `pnpm check` passes with 0 errors, 0 warnings and a clean comment budget; `pnpm test` passes.
- In the running app, every flow verified for commit `3841de8` still holds, with one intended difference: the mark on a hovered or pending element is a rectangle drawn by the overlay, on a layer row and on a vertex alike.
- With Delete, the overlay's rectangle for a row matches that row's box within 1 pixel, and for a vertex is centred on it.
- Dragging the Layers box while a row is pending moves its mark with it.
- The browser console shows no error.

---

## Dependencies

No new dependency in either repository.

## Assumption Validation

- The plan assumes two levels of data parts, a container and an element, are enough for now. If a third level is needed (a field of an element), `View` takes paths in place of ids and the nesting check becomes a prefix check.
- The plan assumes marks may be rectangles for every widget. If a widget needs its own drawing of a mark, it can keep reading the marks stream, as it does today.

## Decisions still reserved for Martin

- Whether the sandbox's `use:target` registry is replaced by views, when its instruments are ported.
