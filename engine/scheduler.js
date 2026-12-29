// The scheduler walks the requests from most to least important and gives
// each one the first chance that works. Inside one plan, it never goes back on a
// choice. A new request makes a new plan, so older pictures can move then.
//
// A picture is three tasks: take it, send it down, delete it. They are placed
// together or not at all, so memory is never filled with a picture that has no
// way home.
//
// The uplink takes commands up and the downlink brings pictures down. Both can run at once
// in the same pass. A pass can be switched off.

import { hasPower } from './battery.js';
import { angleBetween, flyovers, groundPoint, meetings, sunHeight, tilt } from './orbit.js';
import { span } from './templates.js';

export const RULES = {
  captureReach: 7, // degrees along the ground, about as far as a 45° tilt can see
  minSunHeight: 10,
  objectReach: 1000, // km to an object in orbit, a made-up limit
  memory: 3, // pictures
  uplinkLead: 10 * 60, // seconds the ground needs to prepare the commands
  uplinkTime: 90, // seconds to send the commands of one pass
};

/** Returns the end of the next pass that can carry new commands up. `passes` has no pass that is off. */
function commandsReady(passes, now) {
  const pass = passes.find((p) => p.start >= now + RULES.uplinkLead);
  return pass ? pass.end : Infinity;
}

/** Returns whether the commands of a task are on the satellite, or so close to their pass that they can't be stopped. */
export function isSent({ uplink, pass = uplink }, now) {
  return uplink.start < now + RULES.uplinkLead && uplink.on && pass.on;
}

/** Returns a plan: the tasks in time order and a verdict for each request. */
export function solve({ now, requests, passes, track, declination, light, sent = [] }) {
  const tasks = [...sent];
  const verdicts = new Map();
  const ready = commandsReady(passes, now);

  // Pictures the satellite takes in any case come first, because a switched-off pass can cost them their way home.
  for (const capture of sent.filter((task) => task.kind === 'capture')) {
    tasks.push(...bringHome(capture, { tasks, passes, ready, light }).tasks);
  }
  // The satellite skips a picture when its memory is full.
  while (peakMemory(tasks) > RULES.memory) {
    const skipped = tasks.findLast((task) => task.kind === 'capture' && task.start > now);
    if (!skipped) break;
    tasks.splice(0, tasks.length, ...tasks.filter((task) => task.request !== skipped.request));
  }

  const onBoard = new Set(tasks.map((task) => task.request));
  const queue = requests
    .filter((request) => !onBoard.has(request.id))
    .sort((a, b) => a.priority - b.priority || a.id - b.id);

  for (const request of queue) {
    const tried = [];
    for (const chance of chances(request, track, declination)) {
      const answer = tryChance(request, chance, { tasks, passes, ready, light });
      tried.push({ ...chance, ...answer });
      if (answer.tasks) { tasks.push(...answer.tasks); break; }
    }
    verdicts.set(request.id, { placed: Boolean(tried.at(-1)?.tasks), tried });
  }

  tasks.sort((a, b) => a.start - b.start);
  return { tasks, verdicts, ready };
}

/** Returns the moments when the satellite can photograph a place in daylight, or an object in orbit in sunlight. */
function chances({ orbit, ...place }, track, declination) {
  if (orbit) {
    return meetings(track, orbit, RULES.objectReach, declination)
      .map(({ closest: t }) => ({ t, tilt: tilt(angleBetween(groundPoint(t), groundPoint(t, orbit)), orbit.altitudeKm) }));
  }
  return flyovers(track, place, RULES.captureReach)
    .map(({ closest, angle }) => ({ t: closest, tilt: tilt(angle) }))
    .filter(({ t }) => sunHeight(place, t, declination) >= RULES.minSunHeight);
}

/** Returns the three tasks for one chance, or the reason it doesn't work. */
function tryChance(request, chance, { tasks, passes, ready, light }) {
  const capture = makeTask('capture', chance.t, request.id, { tilt: chance.tilt });
  if (capture.start < ready) return { reason: 'too soon' };
  capture.uplink = uplinkFor(capture, passes);

  const blocker = tasks.find((task) => overlaps(task, capture));
  if (blocker) return { reason: 'busy', blocker };

  if (!hasPower([...tasks, capture], light)) return { reason: 'battery low' };
  const home = bringHome(capture, { tasks: [...tasks, capture], passes, ready, light });
  if (home.reason) return { reason: home.reason };

  const chain = [capture, ...home.tasks];
  if (peakMemory([...tasks, ...chain]) > RULES.memory) return { reason: 'memory full' };
  return { tasks: chain };
}

/** Returns the downlink and the deletion that a picture still needs, and a reason when one has no place. */
function bringHome(capture, { tasks, passes, ready, light }) {
  const planned = (kind) => tasks.find((task) => task.request === capture.request && task.kind === kind);
  if (planned('deletion')) return { tasks: [] };

  const send = planned('downlink') ?? firstDownlink(capture, ready, passes, tasks, light);
  if (!send) return { tasks: [], reason: 'no downlink' };
  const added = planned('downlink') ? [] : [send];

  // The ground checks the picture first, so the delete command goes up one pass later.
  const nextPass = passes.find((pass) => pass.start > send.pass.end && pass.end >= ready);
  if (!nextPass) return { tasks: added, reason: 'no deletion' };
  const deletion = firstGap('deletion', capture.request, nextPass.end, Infinity, [...tasks, ...added]);
  deletion.uplink = uplinkFor(deletion, passes);
  return { tasks: [...added, deletion] };
}

/** Returns the last pass before a task. Its commands go up as late as possible, so the plan can still change. */
function uplinkFor(task, passes) {
  return passes.findLast((pass) => pass.end <= task.start);
}

function makeTask(kind, anchor, request, extra) {
  const { before, after } = span(kind);
  return {
    kind, anchor, start: anchor - before, end: anchor + after,
    request, picture: request, ...extra,
  };
}

const overlaps = (a, b) => a.start < b.end && b.start < a.end;

/** Returns the first free place for a task between two times. It slides the task past each
    task that is in the way, in time order. */
function firstGap(kind, request, from, to, busy, extra) {
  let anchor = from + span(kind).before;
  for (const other of [...busy].sort((a, b) => a.start - b.start)) {
    const task = makeTask(kind, anchor, request, extra);
    if (overlaps(task, other)) anchor = other.end + span(kind).before;
  }
  const task = makeTask(kind, anchor, request, extra);
  return task.end <= to ? task : null;
}

/** Returns the downlink in the first pass that has room for it, and enough battery. */
function firstDownlink(capture, ready, passes, busy, light) {
  for (const pass of passes) {
    if (pass.start < Math.max(capture.end, ready)) continue;
    const task = firstGap('downlink', capture.request, pass.start, pass.end, busy, { pass });
    if (task && hasPower([...busy, task], light)) return { ...task, uplink: uplinkFor(task, passes) };
  }
  return null;
}

/** Returns each pass that sends commands up, with the tasks it sends them for. */
export function uplinks(tasks) {
  const passes = new Set(tasks.map((task) => task.uplink));
  return [...passes].map((pass) => ({
    pass, start: pass.start, end: pass.start + RULES.uplinkTime, tasks: tasks.filter((task) => task.uplink === pass),
  }));
}

/** Returns the largest number of pictures on board at one time. */
export function peakMemory(tasks) {
  return Math.max(0, ...memorySteps(tasks).map((step) => step.used));
}

/** Returns the number of pictures on board after each capture and each deletion. */
export function memorySteps(tasks) {
  const taken = tasks.filter((task) => task.kind === 'capture').map((task) => task.start);
  const freed = tasks.filter((task) => task.kind === 'deletion').map((task) => task.end);
  return [...taken, ...freed].sort((a, b) => a - b).map((t) => ({
    t,
    used: taken.filter((time) => time <= t).length - freed.filter((time) => time <= t).length,
  }));
}
