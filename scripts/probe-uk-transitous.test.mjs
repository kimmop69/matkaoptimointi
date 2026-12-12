import assert from 'node:assert/strict';
import { test } from 'vitest';
import { analyseJourney } from './probe-uk-transitous.mjs';

const walk = (distance, duration = 120) => ({ mode: 'WALK', distance, duration });
const rail = { mode: 'REGIONAL_RAIL', agencyName: 'Northern' };

test('includes the terminal walk at the airport end in either direction', () => {
  const leg = { legs: [walk(124), rail, walk(100)], duration: 5400 };
  assert.equal(analyseJourney(leg, 'outbound').longestKnownWalkMetres, 531);
  assert.equal(analyseJourney(leg, 'return').longestKnownWalkMetres, 507);
  assert.equal(analyseJourney(leg, 'outbound').walking, 'over_limit');
  assert.equal(analyseJourney(leg, 'outbound', 407, 750).walking, 'within_reported_limit');
});

test('flags unmeasured walking and keeps the fare unknown', () => {
  const leg = { legs: [walk(0), rail, walk(50)], duration: 5400 };
  assert.equal(analyseJourney(leg, 'outbound').walking, 'uncertain');
  assert.equal(analyseJourney(leg, 'outbound').price, null);
});
