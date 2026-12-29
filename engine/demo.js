// This file holds the state behind the page: the requests, the clock and the current plan.
// Each change solves the whole plan again. Tasks whose commands are already on
// the satellite stay where they are.

import { isSent, RULES, solve } from './scheduler.js';
import { buildWorld, HORIZON, REQUESTS } from './world.js';

export function createDemo() {
  const world = buildWorld();
  const demo = { ...world, now: 0, requests: [...REQUESTS], plan: null, changes: [] };

  let waiting = []; // tasks whose commands are on the satellite, but whose pass is switched off

  /** Returns the tasks that can't change, and keeps the ones that wait for their pass to be on again. */
  function sentTasks(tasks) {
    const sent = tasks.filter((task) => isSent(task, demo.now));
    const back = waiting.filter((task) => isSent(task, demo.now)
      && !sent.some((t) => (t.request === task.request && t.kind === task.kind) || (t.start < task.end && task.start < t.end)));
    waiting = [...waiting, ...tasks].filter(({ uplink, pass = uplink }) => (
      uplink.start < demo.now + RULES.uplinkLead && pass.start > demo.now && !(uplink.on && pass.on)));
    return [...sent, ...back].sort((a, b) => a.start - b.start);
  }

  function replan() {
    const before = demo.plan;
    if (!before) waiting = [];
    demo.plan = solve({
      ...world, now: demo.now, requests: demo.requests,
      passes: demo.passes.filter((pass) => pass.on),
      sent: before ? sentTasks(before.tasks) : [],
    });
    demo.changes = before ? compare(before, demo.plan, demo.requests) : [];
  }

  demo.add = (request) => {
    const id = Math.max(...demo.requests.map((r) => r.id)) + 1;
    demo.requests.push({ ...request, id });
    replan();
    return id;
  };
  demo.remove = (id) => { demo.requests = demo.requests.filter((r) => r.id !== id); replan(); };
  /** Switches a coming pass on or off, and plans again. */
  demo.setPass = (pass, on) => { pass.on = on; replan(); };
  demo.moveClock = (now) => { demo.now = Math.min(now, HORIZON); replan(); };
  replan();
  return demo;
}

/** Returns the pictures that a new plan moved, dropped or brought back, or that come down at another time. */
function compare(before, after, requests) {
  const time = (plan, id, kind) => plan.tasks.find((t) => t.request === id && t.kind === kind)?.anchor;
  const known = new Set([...before.verdicts.keys(), ...before.tasks.map((t) => t.request)]);
  return requests.filter((request) => known.has(request.id)).map((request) => ({
    request,
    from: time(before, request.id, 'capture'), to: time(after, request.id, 'capture'),
    downFrom: time(before, request.id, 'downlink'), downTo: time(after, request.id, 'downlink'),
  })).filter((c) => c.from !== c.to || c.downFrom !== c.downTo);
}
