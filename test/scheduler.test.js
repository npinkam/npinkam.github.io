import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HOUR } from '../engine/orbit.js';
import { RULES, solve } from '../engine/scheduler.js';
import { buildWorld, REQUESTS } from '../engine/world.js';
import { check } from './check.js';
import { randomPlace, seededRandom } from './random.js';

/** Returns the plan for the first requests of the page, with all that `check` needs. */
function firstPlan() {
  const world = buildWorld();
  return { ...world, ...solve({ now: 0, requests: REQUESTS, ...world }), requests: REQUESTS, memory: RULES.memory };
}

test('the first plan of the page has each request and breaks no rule', () => {
  const plan = firstPlan();
  assert.deepEqual(check(plan), []);
  assert.deepEqual(REQUESTS.filter(({ id }) => !plan.verdicts.get(id).placed), []);
});

test('500 plans with random places break no rule', () => {
  const random = seededRandom(7);
  const world = buildWorld();
  for (let i = 0; i < 500; i++) {
    const requests = Array.from({ length: 1 + Math.floor(random() * 30) }, (_, k) => ({ ...randomPlace(random), id: k + 1 }));
    const now = random() * 20 * HOUR;
    const plan = solve({ now, requests, ...world });
    assert.deepEqual(check({ ...world, ...plan, requests, memory: RULES.memory }), [], `plan ${i}`);
  }
});

test('the check finds a capture whose commands arrive too late', () => {
  const plan = firstPlan();
  plan.tasks.find((task) => task.kind === 'capture').uplink = plan.passes.at(-1);
  assert.match(check(plan).join(), /capture has no commands on board/);
});

test('the check finds a downlink on a pass that is switched off', () => {
  const plan = firstPlan();
  plan.tasks.find((task) => task.kind === 'downlink').pass.on = false;
  assert.match(check(plan).join(), /is sent with no station pass/);
});
