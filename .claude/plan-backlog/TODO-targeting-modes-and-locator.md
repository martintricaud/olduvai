# Plan outline: Targeting modes, feedforward and the locator

## Status

This outline records the decisions taken on 2026-12-21 and 2026-12-22 for the parts of the targeting redesign that follow `TODO-view-graph.md`. Its checkpoints are not de-risked yet: each one must be explored against the code, and given its files and acceptance criteria, before it is handed to an implementer. Rover does not depend on any of them.

## Decisions

**Boxes.** Each view must declare the interval of planes it occupies on z, as it declares its extent on x and y. An element then occupies a box, the product of an interval on x, one on y and one on z. The boundaries of two element boxes must never cross: two boxes are either disjoint or one contains the other. A plane can hold several views, and a view can span consecutive planes. Constraint solving keeps boxes apart, and a checker must report boxes whose boundaries cross. A view's rectangle gives the origin of its coordinates and need not enclose its elements, because some views draw elements scattered over the window.

**The chain at a point.** Under the rule on boundaries, the boxes over a point (x, y) form a chain. Two of them are either disjoint, in which case their z intervals are disjoint and the higher one comes first, or nested. Proposed and not yet confirmed: a box nested in another comes before it, because the contents of a box are painted over the box. Olduvai must compute the chain from the declared z intervals. The checker must also report points at which that order disagrees with `document.elementsFromPoint`.

**Targeting modes.** A targeting mode keeps a top segment of the chain at a point. The modes named so far are: topmost; the k topmost; down to a fixed z; down to a depth d below the topmost box; across all planes. Each instrument declares its targeting mode. The tolerance of an instrument is the radius of its footprint. When the footprint meets several boxes that the chain does not order, the instrument takes the one nearest to the footprint's centre.

**Lifting effects.** A targeting mode returns a set of targets, so an instrument's effect must be defined on a set of targets. The per-target effects are combined in a monoid, and the empty set gives the monoid's unit, which does nothing. The combination is well defined only when the per-target effects commute.

**Feedforward and feedback.** During a gesture, the screen is a function of the committed state s and the instrument's attributes a. Each instrument must provide its targets T(a) and its pending effect δ(a). The paint divides as follows:
- the target paints s, which is the feedback;
- the target paints T(a) as a modification of its own paint;
- the instrument paints a in its own view.

A continuous gesture (`begin`, `apply`, `end`) commits each `apply`, so its δ(a) is the identity. The `Marks` type and `marksOfAdd`, `marksOfDelete`, `marksOfDisplacement` and `marksOfType` must be replaced by T(a) and the instrument's own paint. No current instrument needs the target to render δ(a)(s), so widgets keep reading their stores until an instrument needs it. At that point, widgets must receive the state they display as a prop and render it as a pure function of that prop.

**The locator.** Add must be the serial composition of two Mealy machines: the pointer, which is the locator of the viewport and is painted as the cursor, and a locator in the position space of the target container. For a list of n elements, that space is the chain of slots 0 to n. The locator has its own state: inputs other than the pointer, such as the arrow keys, can move it, and it keeps its slot with hysteresis near the boundary inside each element. Add acts on the locator's slot only. The ghost row is the paint of the locator inside the list. A container must provide its position space, the map from the pointer into that space, and the paint of the locator. When the pointer moves to another container, the locator must be created anew for that container. `rankAt` and `Place.index` are replaced by the locator.

**Open question: an instrument that reaches nothing.** An instrument in the plane has a footprint of positive radius. One proposal, not yet examined, is that an instrument reaching nothing acts on a target that absorbs every effect, so that every gesture has an effect and "no effect" is the effect on that target. For lifted effects, this target must give the same result as acting on the empty set of targets, which is the monoid's unit.

## Checkpoints, in dependency order

1. **Boxes and the chain.** Views declare their z interval, element boxes become three-dimensional, and the checker reports crossing boundaries and disagreements with the paint order.
2. **Targeting modes and lifted effects.** Instruments declare a targeting mode, and effects act on sets of targets.
3. **Feedforward.** T(a) and the instruments' own paint replace `Marks`. Brushetta's `Marks.svelte` and the ghost row in `Layers.svelte` change accordingly.
4. **The locator.** Serial composition of instruments, the list locator with hysteresis and arrow keys, and Add rewritten over the locator.
