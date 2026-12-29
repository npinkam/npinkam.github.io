// Random visitors ask for pictures, switch passes and let the clock run. Each new plan is checked.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDemo } from '../engine/demo.js';
import { HOUR } from '../engine/orbit.js';
import { isSent, RULES } from '../engine/scheduler.js';
import { SPACE_STATION } from '../engine/world.js';
import { check } from './check.js';
import { randomPlace, randomPriority, seededRandom } from './random.js';

const VISITS = 20;

const times = (plan) => plan.tasks.map(({ kind, request, anchor }) => [kind, request, anchor]);
const pick = (list, random) => list[Math.floor(random() * list.length)];

function randomRequest(random) {
  if (random() > 0.2) return randomPlace(random);
  const orbit = { ...SPACE_STATION, northboundLocalTime: random() * 24, startAngle: random() * 360 };
  return { name: 'Object', orbit, priority: randomPriority(random) };
}

/** Returns a function that makes one change to the demo and checks the plan after it. */
function createStep(demo) {
  const earlier = []; // the tasks of all plans before the current one
  return (change) => {
    const sent = demo.plan.tasks.filter((task) => isSent(task, demo.now));
    earlier.push(...demo.plan.tasks);
    change();
    const at = `at ${(demo.now / HOUR).toFixed(1)} h`;
    const passes = demo.passes.filter((pass) => pass.on);
    assert.deepEqual(check({ ...demo, ...demo.plan, passes, memory: RULES.memory, sent: earlier }), [], at);
    // A switched-off pass takes its tasks out of the plan. The other sent tasks stay.
    const lost = sent.filter((task) => isSent(task, demo.now) && !demo.plan.tasks.includes(task));
    assert.deepEqual(lost, [], `a task with commands on board moved ${at}`);
  };
}

function visit(random) {
  const demo = createDemo();
  const step = createStep(demo);
  for (let hour = 0; hour < 44; hour += 0.3 + random() * 2) {
    step(() => demo.moveClock(hour * HOUR));
    if (random() < 0.4) step(() => demo.add(randomRequest(random)));

    const pass = pick(demo.passes.filter((p) => p.start > demo.now).slice(0, 6), random);
    if (!pass || random() > 0.6) continue;
    const { on } = pass;
    const before = times(demo.plan);
    step(() => demo.setPass(pass, !on));
    if (random() > 0.5) continue;
    step(() => demo.setPass(pass, on));
    assert.deepEqual(times(demo.plan), before, 'a pass that is switched twice gives the same plan');
  }
}

test(`${VISITS} random visits break no rule`, () => {
  const random = seededRandom(11);
  for (let i = 0; i < VISITS; i++) visit(random);
});
