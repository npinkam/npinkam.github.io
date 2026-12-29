// This check reads a finished plan and tests each rule again,
// without calling the scheduler. A bug in the scheduler has to be written twice to
// get past it. Both use orbit.js, so an orbit bug passes this check. The orbit test covers that.

import { BATTERY } from '../engine/battery.js';
import { angleBetween, groundPoint, sunHeight, sunPoint, tilt } from '../engine/orbit.js';

/** Returns x, y and z in kilometres, `altitudeKm` above a ground point. */
function position({ lat, lon }, altitudeKm) {
  const [a, b, r] = [(lat * Math.PI) / 180, (lon * Math.PI) / 180, 6371 + altitudeKm];
  return [r * Math.cos(a) * Math.cos(b), r * Math.cos(a) * Math.sin(b), r * Math.sin(a)];
}

/** Returns what is wrong with a capture of an object in orbit, or an empty list. */
function checkObject({ name, orbit }, t, declination) {
  const object = position(groundPoint(t, orbit), orbit.altitudeKm);
  const satellite = position(groundPoint(t), 733);
  const sun = position(sunPoint(t, declination), -6370); // one kilometre long, so a product with it is a length
  const towardsSun = object.reduce((sum, v, i) => sum + v * sun[i], 0);
  const fromAxis = Math.sqrt(object.reduce((sum, v) => sum + v * v, 0) - towardsSun ** 2);
  return [
    ...(Math.hypot(...object.map((v, i) => v - satellite[i])) > 1000 ? [`${name} is too far away`] : []),
    ...(towardsSun < 0 && fromAxis < 6371 ? [`${name} is in the shadow of the Earth`] : []),
  ];
}

/** Returns a list of broken rules. An empty list means that the plan is valid. */
export function check({ tasks, requests, passes, ready, declination, memory, sent = [] }) {
  const broken = [];
  const on = (pass) => passes.includes(pass) && pass.on;
  const sorted = [...tasks].sort((a, b) => a.start - b.start);

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) broken.push(`two tasks at once at ${sorted[i].start}`);
  }

  for (const request of requests) {
    const mine = tasks.filter((task) => task.request === request.id);
    if (mine.length === 0) continue;
    const [capture, send, deletion] = ['capture', 'downlink', 'deletion']
      .map((kind) => mine.find((task) => task.kind === kind));
    // A picture that was already on its way can lose its downlink or its deletion when passes are switched off.
    const whole = mine.length === 3 && capture && send && deletion;
    if (!whole && !sent.includes(capture)) {
      broken.push(`${request.name} isn't one capture, one downlink and one deletion`);
      continue;
    }
    for (const task of mine) {
      if (!on(task.uplink) || task.uplink.end > task.start) broken.push(`${request.name}'s ${task.kind} has no commands on board`);
      if (!sent.includes(task) && task.start < ready) broken.push(`${request.name}'s ${task.kind} starts before its commands arrive`);
    }
    if (request.orbit) broken.push(...checkObject(request, capture.anchor, declination));
    else if (tilt(angleBetween(groundPoint(capture.anchor), request)) > 45) broken.push(`${request.name} is out of view`);
    if (!request.orbit && sunHeight(request, capture.anchor, declination) < 10) broken.push(`${request.name} is dark`);
    if (!send) continue;
    const pass = passes.find((p) => p.start <= send.start && send.end <= p.end && p.on);
    if (!pass) broken.push(`${request.name} is sent with no station pass`);
    if (send.start < capture.end) broken.push(`${request.name} is sent before it is taken`);
    if (pass && deletion && deletion.uplink.start <= pass.end) broken.push(`${request.name} is deleted before the ground can check it`);
  }

  for (const moment of tasks) {
    const onBoard = tasks.filter((task) => task.kind === 'capture' && task.start <= moment.start
      && !tasks.some((d) => d.kind === 'deletion' && d.request === task.request && d.end <= moment.start));
    if (onBoard.length > memory) broken.push(`${onBoard.length} pictures on board at ${moment.start}`);
  }
  // The battery is counted in shorter steps than in the scheduler, which counts in minutes. One minute of sunlight is the largest fair difference.
  let level = BATTERY.start;
  let lowest = level;
  for (let t = 0; t < 48 * 3600; t += 10) {
    const running = tasks.filter((task) => task.start <= t && t < task.end).reduce((sum, task) => sum + BATTERY[task.kind], 0);
    const lit = angleBetween(groundPoint(t), sunPoint(t, declination)) < 116.2;
    level = Math.min(100, level + (((lit ? BATTERY.sun : 0) - BATTERY.idle - running) * 10) / 3600);
    lowest = Math.min(lowest, level);
  }
  if (lowest < BATTERY.floor - BATTERY.sun / 60) broken.push(`the battery falls to ${lowest.toFixed(1)}%`);
  return broken;
}
