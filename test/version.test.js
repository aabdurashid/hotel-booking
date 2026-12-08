import assert from 'node:assert/strict';
import test from 'node:test';

import { Comparison, advance, compare } from '../src/reservations/version.js';

test('an edit that saw exactly what is stored is the same', () => {
    assert.equal(compare({ A: 2, B: 1 }, { A: 2, B: 1 }), Comparison.Same);
});

test('an edit that missed a stored change is older', () => {
    assert.equal(compare({ A: 1, B: 1 }, { A: 2, B: 1 }), Comparison.Older);
});

test('an edit that saw everything and more is newer, and moves this machine on', () => {
    assert.equal(compare({ A: 1, B: 1 }, { A: 1 }), Comparison.Newer);
    assert.deepEqual(advance({ A: 1, B: 1 }, { A: 1 }), { A: 2, B: 1 });
});

test('two edits that never saw each other clash', () => {
    // The tablet's { B: 1 } has no A at all: a machine missing from one side counts as 0 there.
    assert.equal(compare({ B: 1 }, { A: 1 }), Comparison.Clash);
});
