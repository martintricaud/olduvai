# Formal statement of olduvai

## 1. Purpose and status

This document states in mathematical terms what a stream, a substrate, an instrument and a routing are in olduvai. Its formal paragraphs name no function or type of the code. A reader can therefore check them against the literature without reading TypeScript. Each formal section is followed by a paragraph that begins with "In the library". That paragraph names the functions and source files that realize the section, and it says which laws the library checks on samples only.

The document uses the README's words for the library's things: stream, change, merge, channel, step, substrate, state, command, grip, hold, holder, instrument, transfer function, effect, source, port, level, binding, routing table and rule. It uses the literature's words for the mathematics: monoid, free monoid, action, fold, Mealy machine, relation, structural subtype, join, carrier, interleaving, series composition and feedback.

Every formal statement is followed by a sentence of the form "Status: realized.", "Status: checked on samples." or "Status: open.". A status sentence may give one status for each part of a compound statement. The three words have the following meaning:

- In this document, a statement is realized when the library implements it as stated, by its construction or by a type check it runs, for every value.
- In this document, a statement is checked on samples when the library or its test suite tests it on finite samples and fails when a sample breaks it. The library tests a statement when a value is declared or when a program calls one of the two checks of section 6, on samples that the programmer supplies, or, for the merge of grips, on samples that the library supplies, and it then throws or reports. The test suite tests a statement on samples written in a test file. Such a check shows nothing about values that are not among the samples.
- In this document, a statement is open when the library neither implements it nor checks it.

A definition, written in the form "in this document, X names ...", records a choice of words and carries no status. A statement about the logic or the mathematics alone, which says nothing about the library, carries no status either.

The intended semantics of the library is a denotational semantics in which a behaviour is a sheaf over intervals of time. Its sources are Schultz and Spivak's *Temporal Type Theory: A Topos-Theoretic Approach to Systems and Behavior* (Birkhäuser, 2019), Goguen's "Sheaf semantics for concurrent interacting objects" (*Mathematical Structures in Computer Science* 2(2), 1992, pp. 159 to 191), and Zardini, Spivak, Censi and Frazzoli's "A Compositional Sheaf-Theoretic Framework for Event-Based Systems" (ACT 2020, EPTCS 333, 2021, pp. 139 to 153). In that semantics a sheaf assigns data to the open sets of the interval domain, or equivalently to the objects of a site whose objects are intervals, with restriction maps and a gluing condition. This document does not state that semantics, and nothing in the library realizes it. The statements below describe the discrete machine that the library runs.

In this document, "the white paper" names Martin Tricaud's working paper on instrumental interaction, cited by section number, for example "white paper §9.1". Where a direction is open, this document cites the section of the white paper that develops it and restates from it only what the library realizes.

## 2. Streams and merges

In this document, a signature names a pair of a type and a commutative monoid on its values, written $(T, ·, e)$. The operation $·$ is associative and commutative, and $e$ is neutral for it. The README calls $·$ the merge.

In this document, a stream of signature $(T, ·, e)$ names a sequence of changes $x_1, x_2, …$ in $T$, each produced in one step of the machine. A stream may produce no change in a step. Status: realized.

The value read from a stream after its first $n$ changes is the fold

$$x_1 · x_2 · ⋯ · x_n$$

which is $e$ when $n = 0$. Because $·$ is associative and commutative, every permutation of the same $n$ changes gives the same value read from the stream. Associativity alone does not give this: "keep the last change" is associative and not commutative. Status: the fold is realized; associativity, commutativity and neutrality of $·$ are checked on samples when the merge is declared; a merge that was never declared is not checked.

The machine has no global clock. An input arrives on a channel, and one step of the machine handles one input on one channel. Two inputs on different channels are therefore never handled in the same step, and the machine handles them in their order of arrival. The commutativity of the merge is what makes that order irrelevant to the value read from a stream. Two streams computed from the same channel can both produce a change in one step, and a stream that interleaves them then produces the merge of the two changes. Status: realized.

The machine follows the reactive semantics of Async RaTT (Bahr and Møgelberg, "Asynchronous Modal FRP", ICFP 2023), with three departures. First, a signal of the calculus has a value at every tick of its clock, and a stream here may have none in a step. Second, the calculus lets two streams be interleaved with any merge function, and the library requires a commutative monoid. Third, the operation that switches from one stream to another receives functions that build streams, not streams, because a stream built in an earlier step may already have been deleted. Status: realized.

The calculus proves causality, productivity and the absence of implicit space leaks for every program that passes its type checker. TypeScript cannot check those typing rules, so the three properties are open for the library's programs. Status: open. The machine refuses two violations when the program runs, by throwing: running a delayed computation that was deleted, and running one whose clock has not ticked. Status: realized.

In the library, merges are monoids in `src/monoid.ts`, where `declared` and `violations` test the three laws on samples and the provided monoids are `sum`, `max`, `min`, `or`, `union()`, `vector(n)` and `record(fields)`. A signature is `Signature<T>` in `src/type.ts`, and `signature(type, merge, samples)` tests the monoid laws and the type of the samples and of their merges. The machine is `createMachine` in `src/machine.ts`, whose header comment (lines 1 to 8) states the one-input-per-step rule. The fold is `scan` and the interleaving is `interleave` in `src/signal.ts`; `interleave` combines two changes of one step with the monoid's `concat`. The README's sections "Merges", "The machine" and "Departures from the calculus" describe the same facts in the library's terms.

## 3. Substrates

In this document, a substrate names a triple $(S, Δ, act)$ in which $S$ is a set of states, $(Δ, ·, e)$ is a monoid of changes, and $act : S × Δ → S$ is a right action of $Δ$ on $S$. An action satisfies two laws, for every $s ∈ S$ and every $a, b ∈ Δ$:

$$act(s, e) = s$$

$$act(act(s, a), b) = act(s, a · b)$$

The first law says that the neutral change changes nothing. The second law says that applying $a$ and then $b$ gives the same state as applying their merge. White paper §9.1 states this triple with the arguments of act in the other order, $act : Δ × S → S$.

The state of a substrate that starts in $s_0$ and receives the changes $d_1, …, d_n$ is the fold of $act$ over those changes. By the second law, that fold equals $act(s_0, d_1 · ⋯ · d_n)$. White paper §5.2 calls this fold the substrate's persistence, and calls the stream of its successive states its observability. Status: the fold and the stream of states are realized; the equality with the merged change holds when the action laws hold, whose status depends on the kind of substrate below.

### Merged substrates

In this document, a merged substrate names a substrate whose monoid of changes $Δ$ is commutative.

For a merged substrate, the state does not depend on the order in which the changes arrive: for every permutation $σ$ of $1, …, n$, $act(s_0, d_{σ(1)} · ⋯ · d_{σ(n)}) = act(s_0, d_1 · ⋯ · d_n)$. This needs both the commutativity of $Δ$ and the second action law. A commutative merge with a fold that is not an action does not give it: on the interval $[0, 10]$, with changes added and the result clamped, the change $+5$ followed by $−5$ takes the state 9 to 5, and their merge $0$ leaves it at 9. Status: checked on samples, for the monoid laws of $Δ$ and for the two action laws.

A bound enforced by clamping added changes is therefore not part of an action of addition. Such a bound must be stated on the state, outside the action, as white paper §10.2 concludes. Status: checked on samples, since the library refuses a fold that breaks an action law on the samples.

### Held substrates

Let $C$ be a set of commands and $act : S × C → S$ any function. That function extends to a right action on $S$ of the free monoid $C^{*}$, whose elements are the finite sequences of commands, whose operation is concatenation, and whose neutral element is the empty sequence: a sequence acts by applying its commands one after another. The commands are often functions from $S$ to $S$, and $act$ applies the function and may then clamp the result. The monoid $C^{*}$ is not commutative, so the resulting state depends on the order in which commands are obeyed. Status: realized.

In this document, a grip names one of the four messages that an instrument sends to a held substrate, as the README's Holding section names them: begin, apply $c$, end, and once $c$, for a command $c ∈ C$. A grip with the name of its sender is a pair $(n, g)$ of an instrument's name $n ∈ N$ and a grip $g$.

In this document, the hold names a Mealy machine whose state is the holder $h ∈ N + 1$, where the element of $1$ means that nobody holds. Its input is a grip with the name of its sender, and its output is the command it obeys or nothing, an element of $C + 1$. The following table gives its transition for a grip sent by $n$. Status: realized.

| Grip from $n$ | Holder afterwards | Command obeyed |
|---|---|---|
| begin | $n$ if nobody held; the same holder otherwise | nothing |
| end | nobody if $n$ held; the same holder otherwise | nothing |
| apply $c$ | the same holder | $c$ if $n$ holds; nothing otherwise |
| once $c$ | the same holder | $c$ if nobody holds or $n$ holds; nothing otherwise |

An instrument whose begin was refused therefore does not take over when the holder ends. When an instrument is unbound from a held substrate, the hold receives an end with that instrument's name, so an instrument that is dropped does not keep the hold. Status: realized.

In this document, a held substrate names the series composition of the hold with the fold of $act$ over the commands the hold obeys. Its state is a pair $(s, h) ∈ S × (N + 1)$.

Between the step in which the hold takes $n$'s begin and the step in which it takes $n$'s end, the hold obeys the commands of $n$ only, in the order $n$ sent them. If $s_b$ is the state when the hold began and $c_1, …, c_k$ are the commands of $n$ obeyed during the hold, the state when it ends is $act(s_b, c_1 ⋯ c_k)$. That sequence has one order, the order in which one instrument sent it. Because the hold obeys one instrument at a time, the result of a hold does not depend on what other instruments send during it, even when the monoid of commands is not commutative. Status: realized.

The state of a held substrate may be owned outside the machine, by an owner that gives a state when it is read and that stores a projection $p(s)$ of each state $s$ written to it, for example a reduction of an angle to one turn or a rounding to a step. In that case the hold reads $s_b$ from the owner when it begins, keeps $act(s_b, c_1 ⋯ c_i)$ after the $i$-th command it obeys, writes that state to the owner in the step that obeys the command, and forgets it when it ends. The projection $p$ is therefore applied to each written state and never to the state on which the next command acts, so the projection stays outside the action, as the paragraph on merged substrates requires of a bound. A once command obeyed while nobody holds acts on the state read from the owner in that step, and its result is written and not kept. Status: realized.

This exclusion does not cover once commands sent by several instruments while nobody holds. Those commands are obeyed in their order of arrival, and those that arrive in one step are obeyed in the order of the instruments' names. Their result therefore depends on that order unless the commands commute. Status: realized.

The grips that several instruments send in one step arrive as one finite list, sorted by the instrument's name, in which the grips of one instrument keep their order. This merge is commutative only on lists whose grips come from different instruments. The lists that meet in one step always satisfy this condition, because each instrument feeds the port once and sends at most one grip or one list of grips per step. The hold then takes the grips of one step in the order of the instruments' names. Status: the commutativity on lists from different instruments is checked on two samples that the library supplies; the order of handling is realized.

### Constrained substrates

In this document, a constrained substrate names a substrate whose state is several values related by rules, in which each value, and each declared group of values, is a held target with its own hold, and whose single fold settles the rules. A hold on a value or a group follows the table above, and it also ends when the hand gets further from what it holds than the limit the substrate gives that hold, as the README's Links section describes; a link that breaks removes its own rules and leaves the hold in place. Several instruments can then hold different values at once. These rules relate values; they are not the routing rules of the next sections. The README's Constraints section, and its Settling section in particular, describes how the rules are settled, and this document does not restate it. Status: realized.

In the library, `actionViolations` in `src/substrate.ts` (lines 20 to 36) tests the two action laws on samples. `mergedSubstrate` (lines 50 to 77) calls it and throws when a law fails, and its signature's monoid laws are checked on samples when the signature is built with `signature` in `src/type.ts`; `Signature<T>` is a plain object type, so a signature written by hand is not checked. The grips are the type `Grip<C>` (lines 83 to 87). The hold's transition is `admit` (lines 130 to 144). `heldPort` (lines 151 to 200) carries lists of grips with their senders' names, of type `Signed<C>`, merged by `bag` from `src/monoid.ts` with the order `byName` (line 117), tested on the two samples of `SAMPLE_BAGS`, and pushes an `end` with an instrument's name when that instrument is unbound. `heldSubstrate` (from line 208) folds `act` over the commands `admit` obeys, and `heldPerformer` follows the same protocol for a state owned outside the machine. `heldFold` (from line 285) realizes the held substrate whose state is owned outside the machine: it reads the owner when a hold begins, writes the owner after each command it obeys, and gives each step's change from one state to the next as a stream. `constrainedSubstrate` in `src/constrained.ts` builds each value and each group on `heldPort` and `admit`. The README's sections "The action law, and where a constraint goes", "Holding" and "Constraints" describe the same facts.

## 4. Instruments

In this document, an instrument names a tuple $(A, I, E, a_0, τ)$ in which $A$ is a set of states, $I$ is a set of inputs, $E$ is a set of effects, $a_0 ∈ A$ is the initial state, and

$$τ : I × A → A × (E + 1)$$

is the transfer function. For an input $i$ and a state $a$, $τ(i, a)$ gives the next state and either one effect or nothing. Such a tuple is a Mealy machine whose output is partial: its output set is $E + 1$, where the element of $1$ means that the input produced no effect. Status: realized.

The transfer function must be pure: its result depends on $i$ and $a$ only, and it changes nothing. Whoever runs the instrument delivers its effect. Status: open, since TypeScript cannot check purity and the library requires it without checking it.

For inputs $i_1, i_2, …$, the run of an instrument gives the states $a_k$ and the outputs $o_k$ defined by $(a_k, o_k) = τ(i_k, a_{k−1})$. The run yields two streams from that one computation: the stream of states, which is what a representation of the instrument draws, and the stream of effects, which holds the outputs $o_k$ that are effects. A step in which no input arrives produces nothing. Status: realized.

White paper §5.4 decomposes an instrument into a stateless transfer function and a stateful component. In this document's terms, $τ$ is the stateless component, since it holds no state of its own. The stateful component is the feedback of the run, which passes each state $a_k$ back to $τ$ with the next input. White paper §5.4 writes $I$ for the instrument's state and $A$ for its input, which is the reverse of the letters used here. This document does not state the temporal contract of §5.4. Status: realized.

An instrument's effects reach a substrate only through a binding (see Routing), and a binding requires the type of the effects to be a structural subtype of the type that the substrate's port accepts. For a merged substrate, an effect is a change in its monoid $Δ$. For a held substrate, an effect is a grip on its commands, or a finite list of grips that the hold takes in list order. When an instrument is picked up, each effect is a pair of a target's name and an effect for it, and only the named target receives it. Status: realized.

In the library, the type `Instrument<I, A, E>` in `src/instrument.ts` (lines 10 to 13) has the fields `initial` and `transfer`, and `transfer(input, attrs)` returns the next state and an `Occurrence<E>`, which is present or absent. `mealy` and `run` in the same file compute the run, and `run` returns the two streams. `pickUp` in `src/substrate.ts` (from line 293) runs an instrument once and binds its effects, addressed by `Addressed<E>`, to every target whose type is compatible with the effect type. `gripType` and `gripListType` in `src/substrate.ts` give the type of one grip and of a list of grips. The README's section "Instruments and substrates" describes the same facts.

## 5. Routing

In this document, a source names a pair of a name and a stream with its signature, together, for some sources, with a current value: the last value the source produced. In this document, a port names a triple of a name, a signature, and a kind, which is either changes or states. In this document, a level names a source whose signature is $(𝔹, ∨, false)$, where $𝔹$ is the set of the two booleans. These are the README's meanings of the three words.

In this document, the routing table names a relation $B ⊆ Sources × Ports$. A pair $(s, p)$ in $B$ means that the source $s$ feeds the port $p$. Sources and ports are identified by their names. A binding of a source to a port is refused while an earlier binding of the same pair is not undone. Status: realized.

A pair $(s, p)$ may enter $B$ only when the type of $s$ is a structural subtype of the type of $p$, written $type(s) ≤ type(p)$. The relation $≤$ holds when the two types have the same kind and, according to that kind, the following condition holds. Two vector types must have the same length. Two set types must have element types related by $≤$. A record type is a subtype of another when it has every field of the other, with a type related by $≤$, and it may have more fields. Two types known by their name only must have the same name. Only the types are compared: the monoid of $s$ is not compared with the monoid of $p$, and the port's monoid is the one that merges what reaches the port. A value that reaches the port and does not have the port's type is dropped. Status: realized.

The stream of a port $p$ of kind changes, with signature $(T, ·_p, e_p)$, is the interleaving under $·_p$ of the streams of the sources $s$ such that $(s, p) ∈ B$. In each step it produces the merge under $·_p$ of the changes those sources produce in the step, or nothing when none of them produces a change. The port therefore receives the changes of its sources, not their states. When $B$ changes, the port's stream follows the new relation from the next step. Status: realized; the laws of $·_p$ are checked on samples.

The stream of a port $p$ of kind states, with signature $(T, ·_p, e_p)$, is built from the values of its sources and not from their changes. The port keeps a last value $v_s$ for each source $s$ with $(s, p) ∈ B$, and its value is the join

$$v_{s_1} ·_p v_{s_2} ·_p ⋯ ·_p v_{s_m}$$

over the sources $s_1, …, s_m$ that feed it, which is $e_p$ when no source feeds the port. Because $·_p$ is commutative, the join does not depend on the order of the sources. When a source $s$ begins to feed $p$, $v_s$ is the current value of $s$ if $s$ provides one, and $e_p$ otherwise. When $s$ stops feeding $p$, $v_s$ leaves the join. The port produces the join each time one of its sources produces a value. It also produces the join in the step after a source begins or stops feeding it, when that changes the join. The stream may produce the same value twice in a row. Status: realized; the laws of $·_p$ are checked on the samples given when the port's signature is built.

A level port is the state port whose signature is $(𝔹, ∨, false)$. Its value is true while one of the sources that feed it last produced true. A state port of numbers under the minimum, whose neutral element is $+∞$, gives the smallest of the last values of its sources. A state port refuses a source whose type is not a structural subtype of the port's, as every port does. Status: realized.

In this document, a rule names a tuple $r = (ℓ, s, p, q)$ of a level $ℓ$, a source $s$, a port $p$, and an optional port $q$. While $ℓ$ is on, $s$ feeds $p$, and if $q$ is given, the binding of $s$ to $q$ is suspended. The formula below gives the case where a suspended pair still feeds $q$. The state of a rule is the last value of its level. A level that no rule watched before starts in its current value if it provides one, and starts off otherwise. Status: realized.

Let $B_0$ be the pairs that bindings made, and let $R$ be the set of rules whose level is on. For a pair $(s, p)$, let $a(s, p)$ be the number of rules in $R$ whose source is $s$ and whose port is $p$, and let $u(s, p)$ be the number of rules in $R$ whose source is $s$ and whose optional port $q$ is $p$. The routing table in effect is the relation $B$ such that

$$(s, p) ∈ B ⟺ a(s, p) > 0 ∨ ((s, p) ∈ B_0 ∧ u(s, p) = 0)$$

A rule therefore maps the state of its level to a change of the counts: when the level turns on, the rule adds one to $a(s, p)$ and, if $q$ is given, one to $u(s, q)$, and when the level turns off, the rule takes both back. $B$ changes only when a count reaches or leaves 0. Status: realized.

The formula has four consequences, which the README's Routing section states when it says that the router counts the rules that keep each binding on. A pair that two rules add stays in $B$ until both levels are off. A pair that two rules suspend comes back only when both levels are off. A pair that one rule adds and another suspends stays in $B$. A rule suspends only a pair of $B_0$, and a suspended pair that leaves $B_0$, because its binding was undone, does not come back when the level turns off. Status: realized.

A rule is refused unless $type(s) ≤ type(p)$ and, when $q$ is given, $type(s) ≤ type(q)$, and the refusal happens before any pair of $B$ changes. A rule applies in the step of its level's channel, or at its declaration when its level is already on, and the stream of the port changes in the step after. Status: realized.

Polymorphism is structural, as white paper §5.6 states it: an instrument is bound to every target, among those it is picked up with or later reaches, whose accepted type is a structural supertype of its effect type, and its definition names no particular substrate. Status: realized.

In this document, the carrier of a type names its set of values as the structural description of the type gives it, for example "a number" or "a vector of two numbers". A domain, in the README's sense, is the set of numbers a target's value belongs to and how a drag moves through that set, for example the reals modulo 360 or the interval from 0 to 100. The compatibility check at binding compares carriers and not domains: a hue and a length are both numbers, so a binding accepts one where the other is expected. The check does not compare monoids of changes either. White paper §10.2 records that domains are not compared at binding, and white paper §9.1 develops the comparison of monoids of changes and of the topology of the values. Status: comparing domains and monoids at binding is open.

In the library, `source`, `port`, `statePort` and `levelPort` in `src/routing.ts` (lines 19 to 83) build sources and the two kinds of port; a port's kind is its field `join`, `'changes'` or `'states'`, and `levelPort(name)` is `statePort(name, signature(booleanType, or, [true, false]))`. `createRouter` (from line 168) holds the routing table. The `bind` of each port that its `open` returns checks `compatible` from `src/type.ts` (lines 79 to 108) and refuses an `already-bound` pair. Its `changes` stream (line 198) interleaves the sources with the port's merge, and its `states` stream (line 204) keeps the last value of each source in `last`, folds them with the port's merge, and reads `current` when a source begins to feed the port. The counts $a$ and $u$ are the maps `adds` and `suspensions`, and the formula for $B$ is the function `feeds` (lines 233 to 234). The router's `watch` keeps the last value of each level that a rule watches, and its `rule` checks both ports before changing a binding. `pickUp` in `src/substrate.ts` binds an instrument to every compatible target. The README's sections "Types" and "Routing" describe the same facts, and its section "Domains" says that a binding still checks only that a value is a number.

## 6. The lifecycle contract

In this document, held names the atomic proposition that an instrument is picked up, and targeting names the atomic proposition that it affects a target. The word held here concerns the instrument and not the hold of a held substrate. In this document, $AG φ$ is read "on every path of inputs from the current state, $φ$ holds in every state", and $EF φ$ is read "on some path of inputs from the current state, $φ$ holds in some state", as in the temporal logic CTL. The contract is the conjunction of four formulas over the two atoms, which white paper §8.2 states and marks as settled (its tag "solid").

The first conjunct is $AG(held → EF ¬held)$: from every reachable state in which the instrument is held, some sequence of inputs leads to a state in which it is not held, so the instrument can always be put down. The second conjunct is $AG(¬held → EF held)$: from every reachable state in which the instrument is not held, some sequence of inputs leads to a state in which it is held, so the instrument can always be picked up again. Status: realized for the library's operations. Drop has no failure path. Pick-up succeeds whatever the instrument's state, except in the step of a drop of the same name, where it throws because the drop frees the name only at the end of that step. The application decides whether some input of the user calls pick-up or drop, and the library does not check it.

The third conjunct is $AG(held ∧ ¬targeting → EF targeting)$: from every reachable state in which the instrument is held and affects no target, some sequence of inputs leads to a state in which it affects one, so a held instrument can always acquire a target. The fourth conjunct is $AG(held ∧ targeting → EF ¬targeting)$: from every reachable state in which the held instrument affects a target, some sequence of inputs leads to a state in which it affects none, so a held instrument can always release its target. Status: checked on samples for each instrument that a program submits to the first check below, and for each instrument that a program submits to the second check with these two conjuncts as goals; open for every other instrument.

Figure 1 draws the states of the contract in the notation of section 9. It shows the three states that an instrument can reach, the four inputs that move between them, with a drop from each of the two states in which the instrument is held, and, under the states, the set of states that each conjunct requires to be reachable. The state in which the instrument is not held and affects a target is not drawn, because an instrument affects a target only through the bindings that its pick-up makes and its drop undoes. A drop leads from either held state to the state in which the instrument is not held, because the drop unbinds every target and stops the run whatever the instrument's state, and the unbinding frees any hold the instrument had. Status: realized.

![Figure 1: the states of an instrument's lifecycle over the atoms held and targeting, the inputs pick-up, drop, target and release, with a drop from both held states, and the goals of the four conjuncts.](figures/lifecycle.svg)

Every conjunct has the form $AG(φ → EF ψ)$, which claims that a state satisfying $ψ$ can be reached from every reachable state satisfying $φ$; it is a claim about the set of continuations of a state, and not about one sequence of states. For an atomic proposition $p$, $AG EF p$ says that from every reachable state some sequence of inputs leads to a state where $p$ holds. No formula of the linear-time logic LTL is equivalent to it (Emerson and Halpern, "'Sometimes' and 'not never' revisited: on branching versus linear time temporal logic", *Journal of the ACM* 33(1), 1986, pp. 151 to 178; white paper §8.2). The contract cannot be stated in LTL either: adding to a structure a reachable state that is held forever can leave its set of paths unchanged and break the first conjunct.

The check of an instrument alone takes a finite set of sample inputs, a depth $d$, and the atom targeting as a predicate on the instrument's states $A$. Let $R_d(a)$ be the set of states reachable from $a$ by at most $d$ sample inputs. The check reports every state $a ∈ R_d(a_0)$ such that no state of $R_d(a)$ satisfies targeting, and every state $a ∈ R_d(a_0)$ such that no state of $R_d(a)$ satisfies $¬targeting$. For an instrument that is held throughout its run, $AG(held ∧ ¬targeting → EF targeting)$ is equivalent to $AG EF targeting$ (from every reachable state, some sequence of inputs leads to a state that targets), and the fourth conjunct is equivalent to $AG EF ¬targeting$ (from every reachable state, some sequence leads to a state that does not); an empty report says that these two formulas hold for the sample inputs when both $AG$ and $EF$ are limited to $d$ inputs. A state that needs more than $d$ inputs to reach a target is reported although the conjunct may hold for it, and a state that needs more than $d$ inputs to be reached is not examined. Status: checked on samples.

The check of an instrument together with what it acts on takes a Kripke structure whose transitions are labelled by events, a tuple $(S, s_0, U, W, step)$ of a set of states $S$, a start state $s_0$, a finite set $U$ of the user's events, a finite set $W$ of the world's events, and a function $step : S × (U + W) → S$, where $U + W$ is the disjoint union of the two sets of events. A program that uses this check builds each state of $S$ from a state of the instrument and a state of what it acts on. Status: realized. In this document, a goal names a triple of a predicate $Q$ on $S$, which says where the goal must be attainable, a predicate $P$ on $S$, which says which states reach it, and a kind, which is possible or forced.

This check visits every state reachable from $s_0$ by events of $U$ and $W$, up to a limit on the number of states beyond which it throws. For a goal of kind possible, it reports a trap when some reachable state satisfies $Q$ and no sequence of events of $U$ and $W$ leads from it to a state satisfying $P$; an empty report says that $AG(Q → EF P)$ holds on the states the given events reach. Status: checked on samples, where the samples are the given events and the start state.

For a goal of kind forced, let $F$ be the least set of states that contains every state satisfying $P$ and that contains every state $s$ with a user event $u$ such that $s' = step(s, u)$ satisfies $P$, or such that $s' ∈ F$ and $step(s', w) ∈ F$ for every world event $w$. A state of $F$ is one from which the user can reach $P$ whatever the world does after each of the user's events, where the world either leaves the state as it is or applies one of its events. The check reports a trap when some reachable state satisfies $Q$ and is not in $F$. For each goal, the check reports at most one trap, and gives with it a shortest sequence of events from $s_0$ to a state that satisfies $Q$ and from which the goal is out of reach. Status: checked on samples, where the samples are the given events and the start state.

White paper §8.4 proposes to state the contract with the strategy quantifier of alternating-time temporal logic (ATL), under which the user can reach a goal whatever the other agents do, and tags that section as a proposal. This document does not take that logic as settled, and states only the set $F$ that the check computes.

White paper §8.6 states the alterability of a substrate as $AG EF q$ for each predicate $q$ in a family of predicates on the substrate's states, which can be the states the designer names: from every reachable state, each named state can be reached again. Status: open as a property of the library's substrates; checked on samples for each named state that a program gives as a goal of kind possible to the check of an instrument together with what it acts on.

In the library, the check of an instrument alone is `lifecycleViolations` in `src/instrument.ts` (from line 74). Its options are `inputs`, `engaged`, which is the predicate targeting, `depth` and `key`, and it returns the states it found under `cannotEngage` and `cannotRelease`; it explores the sample inputs only and shows nothing about other inputs. The check of an instrument together with what it acts on is `traps` in `src/contract.ts` (from line 32). Its Kripke structure is a `Contract<S, E>` with the fields `start`, `step`, `user`, `world` and `key`, a goal is a `Goal<S>` with the fields `name`, `when`, `reach` and `by`, the limit is 50,000 states by default, and the result lists the number of states visited and each `Trap<E>` with its `path`. `traps` checks on samples the instrument together with what it acts on, for the events it is given. Pick-up and drop are `pickUp` and the `drop` it returns, in `src/substrate.ts`. The README's sections "Checking the lifecycle", "Checking the contract" and "Validation cases" describe the same checks and the cases they were run on.

## 7. Composition

### Series

Let $(A, I, E^{*}, a_0, τ_1)$ and $(B, E, F^{*}, b_0, τ_2)$ be two instruments whose effects are finite lists, where $E^{*}$ is the free monoid of finite lists of elements of $E$. Their series composition is the instrument $(A × B, I, F^{*}, (a_0, b_0), τ)$ whose transfer function is defined as follows. For an input $i$ and a state $(a, b)$, let $(a', o) = τ_1(i, a)$. When $o$ is absent, $τ(i, (a, b)) = ((a', b), nothing)$. When $o$ is the list $e_1, …, e_k$, let $b^{(0)} = b$ and $(b^{(j)}, o_j) = τ_2(e_j, b^{(j−1)})$ for $j = 1, …, k$, and let $f$ be the concatenation, in order, of the lists $o_j$ that are present. Then $τ(i, (a, b)) = ((a', b^{(k)}), f)$ when $f$ is not empty, and $((a', b^{(k)}), nothing)$ when it is empty. The second instrument therefore runs once per element of the first instrument's list, in order, with its state passed from one run to the next. Status: realized.

The effects of the stages are lists because a stage may have to say two things in one step. An instrument whose effects are single effects becomes a stage by giving each effect as a list of one element. Status: realized.

In the reading of white paper §7.3, series composition is Kleisli composition for lists, and the stage that passes each input on unchanged, as a list of one element, is its unit. Status: realized for the composition; checked on samples for associativity and for the unit on both sides.

A picked-up instrument delivers one addressed effect per step, where an addressed effect is a pair of a target's name and an effect for it (section 4). A composite whose last stage is a displacement instrument gives, in one step, a list of such pairs whose effects are lists of grips. It is ended by a stage that concatenates, in order, the lists of grips of one step into one pair, when all the pairs of the step name the same target. A step whose pairs name two targets is an error. Status: realized.

### Parallel

Two streams bound to one port of kind changes are interleaved under the port's monoid (section 5). This is the parallel composition of their producers at that port, and its result does not depend on the order of arrival, because the monoid is commutative (section 2). Status: realized; the laws of the port's monoid are checked on samples.

An instrument that moves an element with one number per screen axis runs once per axis, with no change to its transfer function. Each run receives the pointer with its own axis first and the element's number along that axis, and the two functions of a number that the runs return make one function on the position. These are two runs of one instrument in parallel, whose outputs are combined into one command. Status: realized.

### Feedback

The fold that is a substrate's state passes each state back to the action with the next change: $s_k = act(s_{k−1}, d_k)$ (section 3). This is the feedback loop, a trace in the categorical sense, that white paper §5.2 calls persistence. The run of an instrument has the same form, with $τ$ in place of $act$ (section 4). Status: realized.

### Compositions not treated

Three kinds of composition are open. Constraint-mediated composition, in which one instrument limits another, is open; white paper §7.2 (c) and §7.5 develop it. Higher-order composition, in which one instrument acts on another instrument's state, is open; white paper §7.2 (d) and §7.6 develop it. The contract of a composite is open; white paper §7.7 states it as a conjecture. Status: open.

In the library, `series(first, second)` in `src/series.ts` is the series composition, whose state is the pair of the two states, and `single(instrument)` turns an instrument with single effects into a stage. `gatherGrips(instrument)` in the same file ends a composite whose last stage is a displacement instrument, because `pickUp` pushes one addressed effect per step, and it throws an error when one step addresses two targets. `test/series.test.ts` checks on samples that both bracketings of three stages give the same effects, and that the stage that passes its input on is a unit on both sides. Parallel composition at a port is `interleave` in `src/signal.ts`, which a port of kind changes in `src/routing.ts` uses, and the per-axis runs are `displacementOnPlane` in `src/displacement.ts`. Feedback is `scan` in `src/signal.ts`, which `mergedSubstrate` and `heldSubstrate` in `src/substrate.ts` use. The README's subsection "Composing instruments in series" describes series composition.

## 8. Targeting

The README's Targeting section states the correspondence $F$ from the elements a view draws to the points of the plane, its converse, the four operators derived from the two, and the two adjunctions between the image and the upper inverse of each correspondence. This document does not restate them. Status: the four operators are realized; the two adjunctions are checked on samples, and the second fails for a view that draws an element as a rectangle of zero size, which is how the README says a view draws a point: a rectangle region around that element meets its rectangle, while no point of the region does.

In the library, `correspondence` and `converse` in `src/targeting.ts` (lines 71 and 86) derive the four operators from a view's `graph()`. The tests at lines 99 and 138 of `test/targeting.test.ts` check the two adjunctions on samples, on one view that has no rectangle of zero size.

## 9. Notation

The figures of this document are wiring diagrams for the systems of sections 2 to 5, and a state graph for the contract of section 6. The following table fixes what each kind of mark denotes. The column "Value" gives the value of the `data-denotes` attribute that the group of the mark carries in the SVG source of a figure.

| Mark | Value | Denotes | Defined in |
|---|---|---|---|
| A box labelled with a name and a pair of the form (S, Δ) | `substrate` | A substrate with the set of states S and the monoid of changes Δ. | Section 3 |
| A box labelled with a name and a pair of the form (A, τ) | `instrument` | An instrument with the set of states A and the transfer function τ. | Section 4 |
| A line with an arrowhead, labelled with a signature, or with a type alone when it carries effects or inputs that have no merge | `wire` | A stream with its type, and with its monoid when the label gives one. | Section 2 |
| An end of a wire on a box, labelled with a port's name | `port` | A port of the system that the box denotes. | Section 5 |
| A circle labelled with the operation of a monoid, fed by several wires | `merge` | A port of kind changes, whose stream interleaves the streams of the wires under that monoid. | Section 5 |
| A circle labelled with the monoid of a state port, ∨ for a level port or min for a port of numbers under the minimum, fed by several wires | `join` | A port of kind states, whose value is the join, under that monoid, of the last values of the wires. | Section 5 |
| A box with two output positions labelled on and off, and a dashed control wire from the wire of a level | `switch` | A rule. The position labelled on goes to the port that the rule adds. The position labelled off goes to the port that the rule suspends, or is unconnected and labelled nowhere for a rule without a second port. A rule is drawn as a box because it is a system with a state, the last value of its level, and the router keeps that value. | Section 5 |
| A box labelled with the holder's name, in front of a port | `admit` | The hold of a held substrate. The hold is drawn as a box because it is a system with a state, the holder's name, and the hold is built as a Mealy machine with that state. | Section 3 |
| A rectangle labelled with the values of held and targeting | `state` | A state of the structure over which the contract is stated. | Section 6 |
| An arrow between two such rectangles, labelled with an input | `input` | A transition by that input. | Section 6 |
| A bracket under rectangles, labelled with a formula of the form EF ψ | `goal` | The set of states that satisfy ψ, which one conjunct of the contract requires to be reachable. | Section 6 |

In this document, a figure that contains boxes and wires denotes the system obtained by composing its boxes along its wires, in the sense of the wiring diagrams of David Jaz Myers' *Categorical Systems Theory* and of Patterson, Spivak and Vagner, "Wiring diagrams as normal forms for computing in symmetric monoidal categories" (ACT 2020, EPTCS 333). A wire whose far end is on no box is an input of the whole system that the figure denotes. A state graph denotes a Kripke structure over the two atoms held and targeting, whose transitions carry the inputs that label the arrows. Every group element of a figure carries `data-denotes` with one of the values of the table, so that no mark is without a denotation.

Figure 2 draws the situation of the README's machine example, with the two hands drawn as instruments. Read with the table, it denotes two instruments, each with an input port named movement that receives the pointer's movement, of signature (vector(2), +), as an input of the whole figure, and whose streams of effects, of signature (scalar, +), feed one port of kind changes merged by addition, and that port is the port named changes of the merged substrate total, whose set of states is ℝ and whose monoid of changes is (ℝ, +).

![Figure 2: two instruments, left hand and right hand, each fed with a movement of signature (vector(2), +), whose changes of signature (scalar, +) are merged by addition and feed the port changes of the merged substrate total.](figures/merged-under-two-hands.svg)

Figure 3 draws the routing of the dial of tweeq-svelte 0.3.0 during a drag on the dial, as `src/lib/host.ts` of that package declares it. Read with the table, it shows the following routing table and rules:

- The source keyboard:q is bound to the level port scrub:snap.
- The source keyboard:Shift is bound to the level port number:faster.
- While dial:held is on, keyboard:Shift feeds scrub:snap instead of number:faster.
- While dial:held is on, dial:in-ring feeds scrub:snap.
- While keyboard:Shift is on, dial:grid feeds the state port scrub:grid, whose monoid is the minimum.

It also shows the series composition of the rotary stage with Scrub, the two sources dial:in-ring and dial:grid that the host computes from the stage's state, and Scrub's grips entering the hold of the angle, held by scrub. The figure draws three paths more directly than the code runs them. The values of scrub:snap and scrub:grid reach Scrub through the composite's one input, and the rotary stage passes them on unchanged. The value of number:faster reaches Scrub as a gain that the host computes from the levels, and that gain is 1 during a drag on a dial. The pointer enters the stage as a position that the host pushes on a channel, and a position has no merge, so its wire carries a type alone.

![Figure 3: the routing of the dial during a drag. The pointer enters the rotary stage, which feeds Scrub in series; keyboard:q is bound to scrub:snap; three switches give the three rules; Scrub's grips go through the hold of scrub to the angle.](figures/dial-routing.svg)

## 10. Correspondence with the library

The following table lists each formal element of this document, the functions and types of the library that realize it, the source file that holds them, and its status.

| Formal element | In the library | Source file | Status |
|---|---|---|---|
| Stream of signature $(T, ·, e)$ | `Stream<T>`, `createMachine`, `scan`, `interleave` | `src/machine.ts`, `src/signal.ts` | realized |
| Merge | `Monoid<T>`, `declared`, `violations`, `signature` | `src/monoid.ts`, `src/type.ts` | checked on samples |
| Substrate, merged | `mergedSubstrate`, `actionViolations` | `src/substrate.ts` | realized for the fold; checked on samples for the monoid and action laws |
| Substrate, held | `heldSubstrate`, `heldPerformer`, `heldFold` | `src/substrate.ts` | realized |
| The hold | `admit`, `heldPort`, `Grip<C>`, `Signed<C>` | `src/substrate.ts` | realized; checked on samples for the merge of grips |
| Instrument | `Instrument<I, A, E>`, `mealy`, `run`, `pickUp` | `src/instrument.ts`, `src/substrate.ts` | realized; open for the purity of the transfer function |
| Source | `source`, `Source<T>`, `axis` | `src/routing.ts` | realized |
| Port, changes | `port`, `Port<T>` with `join: 'changes'` | `src/routing.ts` | realized |
| Port, states | `statePort`, `Port<T>` with `join: 'states'`; `levelPort` is its boolean case | `src/routing.ts` | realized; laws checked on samples |
| Binding | `bind` of the port that `open` of `createRouter` returns, `compatible`, `bindings()` | `src/routing.ts`, `src/type.ts` | realized; open for comparing domains and monoids |
| Rule | `rule` of `createRouter`, `RoutingRule`, `rules()` | `src/routing.ts` | realized |
| Contract check alone | `lifecycleViolations` | `src/instrument.ts` | checked on samples |
| Contract check with what the instrument acts on | `traps`, `Contract<S, E>`, `Goal<S>` | `src/contract.ts` | checked on samples |
| Series | `series`, `single`, `gatherGrips` | `src/series.ts` | realized; checked on samples for associativity and the unit |
| Parallel | `interleave`; a port of kind changes | `src/signal.ts`, `src/routing.ts` | realized |
| Feedback | `scan` in the substrates | `src/signal.ts`, `src/substrate.ts` | realized |

## 11. Open points

The following points are open, and the library neither realizes nor checks them:

- The semantics of behaviours as sheaves over intervals of time is open; white paper §5.3 develops it, after the three references of section 1.
- The comparison of domains and of monoids of changes at binding is open, since the current check compares carriers only; white paper §9.3 and §10.2 develop it.
- Making a field of an element a target, with lenses and their laws, is open; white paper §10.3 lists it.
- A general composition of instruments, beyond series composition, is open, and so is the contract of a composite; white paper §7.7 states that contract as a conjecture.
- The case of several users acting on the same substrates is open; the white paper's section "What remains genuinely open", under Checkpoint II, lists it.
