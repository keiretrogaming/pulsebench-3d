import test from 'node:test';
import assert from 'node:assert/strict';
import { fitText } from '../src/scorecard.js';

const ctx = { measureText: (s) => ({ width: s.length * 10 }) };

test('long text on a scorecard ends in an ellipsis instead of a cut word', () => {
  assert.equal(fitText(ctx, 'Short', 100), 'Short');
  assert.equal(fitText(ctx, 'Extreme Combined (1080p)', 180), 'Extreme Combined…');
  assert.ok(fitText(ctx, 'Oneverylongwordwithoutspaces', 100).length <= 10);
  assert.equal(fitText(ctx, 'A · B · C · D', 80), 'A · B…');
});
