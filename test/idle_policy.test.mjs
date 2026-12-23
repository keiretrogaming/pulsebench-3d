import test from 'node:test';
import assert from 'node:assert/strict';
import { idleFrameIntervalMs } from '../src/idle_policy.js';

const idle = (over) => idleFrameIntervalMs({ modalOpen: false, recording: false, interacting: false, msSinceInput: 1000, ...over });

test('idle preview is capped, then stops when nobody is using it', () => {
  assert.ok(idle() >= 33 && idle() < 40);
  assert.equal(idle({ msSinceInput: 60000 }), Infinity);
});

test('nothing renders behind an open window', () => {
  assert.equal(idle({ modalOpen: true, recording: true, interacting: true }), Infinity);
});

test('dragging and B-roll recording stay at full rate', () => {
  assert.equal(idle({ interacting: true }), 0);
  assert.equal(idle({ recording: true, msSinceInput: 60000 }), 0);
});
