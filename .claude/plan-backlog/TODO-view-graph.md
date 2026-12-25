# Implementation Plan: Views that carry their graph

## Overview

A view currently supplies two functions, `under(region)` and `whereShown(ids)`, which read one relation between element ids and rectangles in its two directions. Every existing view builds a list of (id, rectangle) pairs and derives both functions from it in the same way: `domView` in `src/dom.ts` and brushetta's `placesView`. After this plan, a view must carry that list, its **graph**, and olduvai must derive every operator from it.

The graph denotes a correspondence F from the ids a view draws to the plane: F(i) is the union of the rectangles paired with i. The operators are the image and the upper inverse of F and of its converse F˘, which form two adjunctions between sets of ids and regions of the plane:

| Operator | Definition | Replaces |
|---|---|---|
| `correspondence(view).image(ids)` | the rectangles of the ids | `view.whereShown(ids)` |
| `correspondence(view).upperInverse(region)` | the ids whose every rectangle lies in the region | `within(view, region)` |
| `converse(view).image(region)` | the ids with a rectangle that meets the region | `view.under(region)` |
| `converse(view).upperInverse(ids)` | the points at which every id drawn is among `ids`, as a test on a point | `only(view, ids, x, y)` |

Two further changes ride on the new type:
- The tolerance for picking an element must belong to the instrument. An instrument gives the radius of its footprint, a disc around the pointer. Brushetta currently encodes it in the vertices themselves, as a square of `PICK_RADIUS` around each vertex (`brushetta/src/lib/document.ts:283`).
- When a footprint meets several elements of one view, the target must be the element nearest to the footprint's centre.

This plan is the first part of a redesign of targeting. Its later parts are recorded in `TODO-targeting-modes-and-locator.md`. Rover's Checkpoint 3 (`brushetta/.claude/plan-backlog/TODO-rover-sepia-shared-package.md`) depends on this plan only.

## Unknowns

**Who calls the operators.** `grep` over olduvai's `src/` and `examples/` and brushetta's `src/` found these callers outside `targeting.ts`:
- `view.under` in `olduvai/src/dom.ts:104`;
- `views.whereShown` in `brushetta/src/lib/components/Marks.svelte:22-23`;
- `placesView` in `brushetta/src/App.svelte:124` and `:136`, and in `brushetta/src/lib/document.ts:283`.

`within`, `only`, `viewViolations`, `createViews().under` and `createViews().whereShown` have no caller outside `targeting.ts` and the tests. The tests that use them are in `olduvai/test/targeting.test.ts`, `dom.test.ts` and `host.test.ts`, and in `brushetta/src/lib/container.test.ts`, `displace.test.ts` and `document.test.ts`.

**Views without an order.** Brushetta's three `placesView` calls state `ordered: false` and `axis: 'y'` only because the `View` type requires both fields. After this plan, both fields must be optional, defaulting to `false` and `'y'`, so that a canvas view is `{ name, rect, graph }`. `domView` keeps its current defaults, `ordered: true` and `axis: 'y'`.

**Where the radius is declared.** Brushetta's instruments reach the pointer in two ways: Add, Delete and Type through `host.listen(target, onInput, options)` (`add.ts:38`, `delete.ts:37`, `type.ts:54`), and Displace through `host.displacement(name, definition).attach(target, show)` (`displace.ts:14`). The radius must be an option of `takePointer`, which `host.listen` already forwards, and an option of `host.displacement`. Add, Delete and Displace must pass brushetta's current radius of 6 pixels, so that vertex picking keeps its reach. Type targets DOM elements only and keeps a radius of 0.

**How the DOM path and the view path combine.** `hitAt` takes the element from the nearest ancestor of the pressed node that carries `data-element`, and asks the view only when no such ancestor exists. That precedence must stay. Only the request to the view changes, from `view.under(point)[0]` to the nearest element within the instrument's footprint.

---

### Checkpoint 1: Carry the graph, derive the operators, bind the tolerance to the instrument

**Files to create/modify**:
- Modify `olduvai/src/targeting.ts`, `olduvai/src/dom.ts`, `olduvai/src/host.ts`, `olduvai/README.md` (section "Targeting")
- Modify `olduvai/test/targeting.test.ts`, `olduvai/test/dom.test.ts`, `olduvai/test/host.test.ts`
- Modify `brushetta/src/lib/container.ts`, `brushetta/src/App.svelte`, `brushetta/src/lib/document.ts`, `brushetta/src/lib/components/Marks.svelte`, `brushetta/src/lib/instruments.ts` (the shared radius), `brushetta/src/lib/add.ts`, `brushetta/src/lib/delete.ts`, `brushetta/src/lib/displace.ts`
- Modify `brushetta/src/lib/container.test.ts`, `brushetta/src/lib/displace.test.ts`, `brushetta/src/lib/document.test.ts`

**Acceptance Criteria**:
- `View` has the fields `name`, `rect()`, `graph()`, and the optional `ordered` and `axis`, and no field `under` or `whereShown`
- `graph()` returns (id, rectangle) pairs. An id may appear in several pairs, and a view lists only the ids it draws
- `targeting.ts` exports `correspondence(view)` and `converse(view)`, each with `image` and `upperInverse` as defined in the Overview, and no longer exports `within`, `only` or `viewViolations`
- `createViews()` no longer has `under` or `whereShown`
- A test checks both adjunctions on sample sets of ids, sample rectangular regions and sample points:
  - every rectangle of `correspondence(view).image(J)` lies in A exactly when J ⊆ `correspondence(view).upperInverse(A)`;
  - `converse(view).image(A)` ⊆ J exactly when `converse(view).upperInverse(J)` holds at every sample point of A
- `targeting.ts` exports `nearest(view, region)`, which returns the id among `converse(view).image(region)` whose rectangle is closest to the region's centre, the first in graph order on a tie, and `undefined` when the region meets nothing. A test covers each of these three cases
- `takePointer` accepts a `radius` option, default 0, and `hitAt` uses `nearest` with a disc of that radius when no ancestor of the pressed node carries `data-element`
- `host.displacement(name, definition, options)` accepts a `radius` option and passes it to `listen`
- `placesView` no longer exists in brushetta
- Brushetta's vertices view pairs each vertex with a rectangle of zero size at the vertex, and `PICK_RADIUS` no longer exists in `document.ts`
- Add, Delete and Displace in brushetta pass a radius of 6 pixels, defined once in `instruments.ts`
- `pnpm check` and `pnpm test` pass in olduvai
- `pnpm check`, `pnpm test` and `pnpm build` pass in brushetta. Every brushetta test that existed before the change either still passes or was removed because it tested `placesView`, and the commit message lists the removed tests
- One commit exists in each repository
- Runtime, to be checked in brushetta's dev server: Displace, Add and Delete still reach a vertex from up to 6 pixels away; between two vertices closer than 12 pixels, a press targets the nearer one; the hover and sweep marks still appear on numbers, vectors and boxes

---

## Dependencies

- No new dependency in olduvai or brushetta.

## Assumption Validation

The runtime criterion of Checkpoint 1 is not covered by any test. Vertex picking changes from a square of 6 pixels to a disc of 6 pixels, so a press near the corner of the former square no longer reaches the vertex. If the reviewer finds any other change in picking, the plan must be revised before rover's Checkpoint 3 starts.
