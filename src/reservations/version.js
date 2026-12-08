// P12c Step 5: a version vector - one counter per machine that changes a booking's special request.
// Comparing two versions counter by counter tells "older", "newer" and "neither": a clash that a
// timestamp would hide by keeping one edit and silently dropping the other.

// This app's own name in a version. Two instances on one database are still one machine: they share
// one copy of every booking, so they share one counter.
export const MACHINE = 'A';

// JavaScript has no enum keyword: a frozen object does the same job.
export const Comparison = Object.freeze({
    Same: 'same', // the edit saw exactly what is stored
    Older: 'older', // the edit missed a change that is stored: refuse it
    Newer: 'newer', // the edit saw everything stored, and more
    Clash: 'clash' // each side has a change the other never saw: keep both
});

// One machine's counter in a version; a machine missing from it counts as 0. Only the version's own
// keys count: a name such as "constructor" must not find something every object inherits.
export const counterOf = (version, machine) => (Object.hasOwn(version, machine) ? version[machine] : 0);

// Every machine named on either side, in text order.
const machinesOf = (basedOn, stored) => [...new Set([...Object.keys(basedOn), ...Object.keys(stored)])].sort();

// Counter by counter; a machine missing from one side counts as 0 there.
export function compare(basedOn, stored) {
    const pairs = machinesOf(basedOn, stored).map(machine => [counterOf(basedOn, machine), counterOf(stored, machine)]);

    if (pairs.every(([mine, theirs]) => mine === theirs)) return Comparison.Same;
    if (pairs.every(([mine, theirs]) => mine <= theirs)) return Comparison.Older;
    if (pairs.every(([mine, theirs]) => mine >= theirs)) return Comparison.Newer;

    return Comparison.Clash;
}

// The version after this machine accepts an edit: every change either side has seen, plus one.
export function advance(basedOn, stored, machine = MACHINE) {
    const merged = new Map(machinesOf(basedOn, stored)
        .map(name => [name, Math.max(counterOf(basedOn, name), counterOf(stored, name))]));

    merged.set(machine, (merged.get(machine) ?? 0) + 1);

    return Object.fromEntries([...merged].sort(([a], [b]) => (a < b ? -1 : 1)));
}
