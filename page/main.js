// This file runs the clock, listens to the visitor and asks the scheduler for a new plan.

import { distanceKm, groundPoint, HOUR } from '../engine/orbit.js';
import { uplinks } from '../engine/scheduler.js';
import { createDemo } from '../engine/demo.js';
import { TEMPLATES } from '../engine/templates.js';
import { HORIZON, STATION } from '../engine/world.js';
import { clock, commandRows, dayAndClock, explainChanges, sentNames, story } from '../engine/words.js';
import { createGlobe } from './globe.js';
import { createLabels } from './labels.js';
import { showSteps } from './steps.js';
import { createTimeline } from './timeline.js';

const START = 7.7 * HOUR; // the satellite is on its way to Nairobi
const SPEED = 120; // seconds of the plan in one second on the page
const WORK_SPEED = 25; // the same during an uplink, a capture or a downlink, so a visitor can see it
const WORK_MARGIN = 45; // seconds a beam or a signal takes to fade in and out
const TURN_TIME = 50; // seconds the satellite needs to turn to a target, or back
const REPLAN_EVERY = 300; // seconds of the plan between two looks at the uplink
const LAT_FOLLOW = 0.7; // the view stays closer to the equator than the satellite does
const ANSWER_TIME = 9000; // milliseconds an answer stays while the clock runs
const FOLLOW = 1.6; // how fast the view catches up, per second
const MAX_SPIN = 200; // degrees per second
const GLIDE = 3; // how fast a thrown globe slows down, per second

const $ = (selector) => document.querySelector(selector);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const canvas = $('#globe');

const demo = createDemo();
let now = START;
demo.moveClock(now);
let playing = !calm.matches;
let waiting = false; // an open box stopped the clock, and closing the box starts it again
let rate = 1; // how much faster the visitor runs the clock
let beat = 0; // seconds of animation for the radio signals
let selected = null; // the request whose commands are open
let asked = null; // the place the visitor tapped
let moved = new Map(); // request id -> the time its picture had before the last change
let answeredUntil = 0; // the page time until which the text shows an answer
let stale = true; // something changed since the last frame

const size = { width: 1, height: 1 };
let blocked = [];
const turn = { lat: 0, lon: 0 }; // how far the visitor turned the globe away from the satellite
const spin = { lat: 0, lon: 0 }; // degrees per second, after a throw
let view = goal();

const captureOf = (id) => demo.plan.tasks.find((t) => t.request === id && t.kind === 'capture');
const requestOf = (id) => demo.requests.find((r) => r.id === id);
const nearest = (from, to) => from + ((((to - from + 180) % 360) + 360) % 360) - 180; // `to`, on the short way round

const globe = startGlobe();
const labels = createLabels($('#labels'), select);
const timeline = createTimeline({ names: $('#names'), lanes: $('#lanes'), overview: $('#overview svg') }, { onSelect: select, onSwitch: switchPass, onExplain: showSteps });

function startGlobe() {
  try {
    return createGlobe(canvas);
  } catch (error) {
    $('#title p').textContent = 'The globe needs WebGL, and this browser has it turned off. The plan below still runs.';
    console.error(error);
    return null;
  }
}

// ---- drawing ----

function goal() {
  const under = groundPoint(now);
  return { lat: Math.max(-65, Math.min(65, under.lat * LAT_FOLLOW + turn.lat)), lon: under.lon + turn.lon };
}

const captureStep = (command) => TEMPLATES.capture.steps.find((step) => step.command === command).at;
const TURN = captureStep('turn to target');
const TURN_BACK = captureStep('turn back to the Sun');

/** Returns how far the satellite has turned to the target of a capture: 0 is straight down, 1 is at the target. */
function turnNow({ anchor }) {
  const part = Math.max(0, Math.min(1, (now - anchor - TURN) / TURN_TIME, 1 - (now - anchor - TURN_BACK) / TURN_TIME));
  return part * part * (3 - 2 * part); // starts and stops softly
}

/** Returns what runs at this moment. Each strength goes from 0 to 1 and back, so nothing starts with a jump. */
function workNow() {
  const running = (from, to) => Math.max(0, Math.min(1, (now - from) / WORK_MARGIN + 1, (to - now) / WORK_MARGIN + 1));
  const work = {};
  for (const sent of uplinks(demo.plan.tasks)) {
    const strength = running(sent.start, sent.end);
    if (strength) work.up = { ...sent, strength };
  }
  for (const task of demo.plan.tasks) {
    if (task.kind === 'capture') {
      const turned = turnNow(task);
      const strength = running(task.anchor + TURN + TURN_TIME + WORK_MARGIN, task.anchor + TURN_BACK - WORK_MARGIN); // the beam shows while the camera is on the target
      if (turned) work.capture = { task, turned, strength, place: requestOf(task.request) };
      continue;
    }
    const strength = running(task.start, task.end);
    if (!strength) continue;
    if (task.kind === 'downlink') work.down = { task, strength };
  }
  return work;
}

function drawLabels() {
  const shortTime = (t) => (t < 24 * HOUR ? '' : 'tomorrow ') + clock(t);
  const requests = demo.requests.toReversed().map((r) => {
    const time = captureOf(r.id)?.anchor;
    const state = time === undefined ? 'lost' : time < now ? 'done' : 'planned';
    return { ...r, key: r.id, state, selected: r.id === selected, text: r.name + (time === undefined ? ': not possible' : ` ${shortTime(time)}`), kind: `${state} ${r.id === selected ? 'on' : ''}` };
  }).sort((a, b) => (b.id === selected) - (a.id === selected));
  const { up, down } = workNow();
  const station = { ...STATION, key: STATION.name, state: 'station', text: STATION.name, kind: `station ${up || down ? 'busy' : ''}`, station: true };
  labels.set([station, ...requests]);
  globe?.setDots([station, ...requests.filter((r) => !r.orbit)]);
}

function drawPlan(slide = false) {
  drawLabels();
  timeline.draw(demo, selected, moved, slide && !calm.matches);
  timeline.setNow(now);
  stale = true;
}

function drawFrame(work) {
  $('#clock').textContent = `${dayAndClock(now)} UTC`;
  timeline.setNow(now);
  if (performance.now() > answeredUntil) say(describe(work));
  if (!globe) return;
  globe.draw(now, view, demo.declination, work, beat, timeline.battery(now));
  const [x, y] = globe.satelliteAt();
  const clear = [[x, y, 30]];
  if (work.up || work.down) { // names stay off the signal too
    const [sx, sy] = globe.stationAt();
    for (const way of [0.2, 0.4, 0.6, 0.8]) clear.push([x + (sx - x) * way, y + (sy - y) * way, 16]);
  }
  labels.move(globe.project, size, [...blocked, ...clear.map(([cx, cy, r]) => [cx - r, cy - r, cx + r, cy + r])]);
}

function describe({ up, capture, down }) {
  const name = (task) => requestOf(task.request).name;
  const parts = [];
  if (up) parts.push(`Uplink: ${sentNames(up.tasks, name)}.`);
  if (capture) {
    const { orbit } = capture.place;
    const far = orbit && `, ${Math.round(distanceKm(groundPoint(capture.task.anchor), orbit))} km away`;
    parts.push(`Capture: ${name(capture.task)}${far ?? ''}.`);
  }
  if (down) parts.push(`Downlink: ${name(down.task)}.`);
  if (parts.length) return parts.join(' ');
  const next = demo.plan.tasks.find((t) => t.kind === 'capture' && t.anchor > now);
  return next ? `Next capture: ${name(next)}, ${dayAndClock(next.anchor)}.` : 'No more captures in this plan.';
}

function say(text) {
  if ($('#said').textContent !== text) $('#said').textContent = text;
}

// ---- the clock ----

function moveClock(t) {
  const back = t < now;
  now = t;
  if (back) demo.plan = null; // an earlier clock starts a new plan, with nothing sent yet
  if (back || now - demo.now > REPLAN_EVERY) {
    demo.moveClock(now);
    drawPlan();
  }
  stale = true;
}

/** Shows an answer. It stays while the clock stands still, and for a few seconds while it runs. */
function giveAnswer(text) {
  answeredUntil = playing ? performance.now() + ANSWER_TIME : Infinity;
  say(text);
}

function endAnswer() {
  answeredUntil = 0;
  timeline.lookAt(null);
  if (moved.size) { moved = new Map(); drawPlan(); }
}

function setPlaying(on) {
  playing = on;
  waiting = false;
  $('#play').textContent = on ? 'Pause' : 'Play';
  if (on) endAnswer();
}

/** Stops the clock while a box is open. */
function openBox() {
  const was = playing || waiting;
  setPlaying(false);
  waiting = was;
}

/** Closes both boxes and starts the clock again when a box stopped it. */
function closeBox() {
  const resume = waiting;
  $('#ask').hidden = true;
  if (selected !== null) select(null);
  if (resume) setPlaying(true);
}

let last = 0;
let visible = true;
let speed = SPEED;
let busy = ''; // which radios worked in the last frame
function frame(ms) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (ms - last) / 1000);
  last = ms;
  if (!visible) return;
  if (playing && answeredUntil && ms > answeredUntil) endAnswer();
  let work = workNow();
  if (playing) {
    beat += dt;
    speed += ((Object.keys(work).length ? WORK_SPEED : SPEED) - speed) * Math.min(1, dt * 6);
    moveClock((now + dt * speed * rate) % HORIZON);
    $('#scrub').value = now;
    work = workNow();
  }
  if (!drag) {
    for (const axis of ['lat', 'lon']) {
      turn[axis] += spin[axis] * dt;
      spin[axis] = Math.abs(spin[axis]) < 0.5 ? 0 : spin[axis] * Math.exp(-GLIDE * dt);
    }
    turn.lat = Math.max(-90, Math.min(90, turn.lat));
  }
  const to = goal();
  const lon = nearest(view.lon, to.lon);
  const off = Math.abs(lon - view.lon) + Math.abs(to.lat - view.lat);
  if (off > 0.01) {
    const step = drag || calm.matches ? 1 : 1 - Math.exp(-FOLLOW * dt * (spin.lon || spin.lat ? 8 : 1));
    view = { lat: view.lat + (to.lat - view.lat) * step, lon: view.lon + (lon - view.lon) * step };
    stale = true;
  }
  if (timeline.follow(now, dt, calm.matches)) stale = true;
  if (!stale) return;
  stale = false;
  const radios = `${Boolean(work.up)} ${Boolean(work.down)}`;
  if (radios !== busy) { busy = radios; drawLabels(); }
  drawFrame(work);
}

// ---- what the visitor can do ----

function lookAt({ orbit, ...target }) {
  const place = orbit ? groundPoint(now, orbit) : target;
  const under = groundPoint(now);
  turn.lat = place.lat - under.lat * LAT_FOLLOW;
  turn.lon = nearest(0, place.lon - under.lon);
  spin.lat = spin.lon = 0;
}

function select(id) {
  selected = id;
  const request = requestOf(id);
  $('#commands').hidden = !request;
  $('#ask').hidden = true;
  if (request) {
    openBox();
    lookAt(request);
    if (captureOf(id)) timeline.lookAt(captureOf(id).uplink.start);
    const rows = commandRows(demo, id);
    $('#commands h2').textContent = request.name;
    $('#commands p').textContent = rows ? 'The commands for this picture:' : story(demo, request);
    $('#commands table').innerHTML = rows;
  }
  setBlocked();
  drawPlan();
}

function ask(x, y) {
  const place = globe?.unproject(x, y);
  $('#ask').hidden = !place;
  if (!place) return;
  asked = place;
  spin.lat = spin.lon = 0;
  openBox();
  Object.assign(turn, { lat: view.lat - groundPoint(now).lat * LAT_FOLLOW, lon: view.lon - groundPoint(now).lon });
  $('#ask').style.left = `${Math.max(8, Math.min(x - 150, size.width - 308))}px`;
  $('#ask').style.top = `${canvas.offsetTop + Math.max(8, Math.min(y + 16, size.height - 140))}px`;
  $('#ask p').textContent = `A picture at ${Math.abs(place.lat).toFixed(0)}° ${place.lat < 0 ? 'south' : 'north'}, `
    + `${Math.abs(place.lon).toFixed(0)}° ${place.lon < 0 ? 'west' : 'east'}. How soon?`;
  $('#ask button').focus({ preventScroll: true });
}

/** Returns the old time of each picture that the last plan moved. */
function movedPictures() {
  const both = demo.changes.filter((c) => c.from !== c.to && c.from !== undefined && c.to !== undefined);
  return new Map(both.map((c) => [c.request.id, c.from]));
}

/** Switches a station pass, and solves the plan again while the clock runs on. */
function switchPass(index) {
  const pass = demo.passes[index];
  if (pass.start <= now) return;
  demo.setPass(pass, !pass.on);
  moved = movedPictures();
  timeline.hold();
  giveAnswer(`The pass at ${clock(pass.start)} is ${pass.on ? 'on' : 'off'}. ${explainChanges(demo.changes) || 'No picture has to move.'}`);
  if (selected) $('#commands table').innerHTML = commandRows(demo, selected);
  drawPlan(true);
}

function add(priority) {
  const mine = demo.requests.filter((r) => r.name.startsWith('Your picture')).length;
  const id = demo.add({ ...asked, name: mine ? `Your picture ${mine + 1}` : 'Your picture', priority });
  moved = movedPictures();
  $('#ask').hidden = true;
  $('#commands').hidden = true;
  selected = id;
  giveAnswer(`${story(demo, requestOf(id))} ${captureOf(id) ? explainChanges(demo.changes) : 'Tap another place.'}`);
  if (captureOf(id)) timeline.lookAt(captureOf(id).uplink.start);
  setBlocked();
  drawPlan(true);
}

// A drag can start on the globe or on a name. Only a press that stays in place counts as a tap.
let drag = null;
let dragged = false; // the last press was a drag, so the click after it opens nothing
for (const el of [canvas, $('#labels')]) {
  el.addEventListener('pointerdown', (e) => {
    spin.lat = spin.lon = 0;
    dragged = false;
    drag = { x: e.clientX, y: e.clientY, at: e.timeStamp, far: 0 };
  });
}
addEventListener('pointermove', (e) => {
  if (!drag) return;
  const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
  drag.far += Math.hypot(dx, dy);
  if (drag.far < 6) { drag.x = e.clientX; drag.y = e.clientY; return; }
  dragged = true;
  $('#ask').hidden = true;
  const perPixel = 180 / Math.PI / fit().radius;
  const seconds = Math.max(0.004, (e.timeStamp - drag.at) / 1000);
  const step = { lat: dy * perPixel, lon: -dx * perPixel };
  for (const axis of ['lat', 'lon']) {
    turn[axis] += step[axis];
    const speedNow = spin[axis] * 0.6 + (step[axis] / seconds) * 0.4;
    spin[axis] = Math.max(-MAX_SPIN, Math.min(MAX_SPIN, speedNow));
  }
  Object.assign(drag, { x: e.clientX, y: e.clientY, at: e.timeStamp });
});
addEventListener('pointerup', (e) => {
  if (!drag) return;
  if (calm.matches || e.timeStamp - drag.at > 80) spin.lat = spin.lon = 0; // the globe was held still before the release
  drag = null;
});
addEventListener('pointercancel', () => { drag = null; });
canvas.addEventListener('click', (e) => { if (!dragged) ask(e.offsetX, e.offsetY); });
$('#labels').addEventListener('click', (e) => { if (dragged) e.stopPropagation(); dragged = false; }, true);
canvas.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [0, -10], ArrowRight: [0, 10], ArrowUp: [10, 0], ArrowDown: [-10, 0] }[e.key];
  if (step) { turn.lat += step[0]; turn.lon += step[1]; }
  if (e.key === 'Enter') ask(...globe.project(view).at);
  if (step || e.key === 'Enter') e.preventDefault();
});

$('#ask').addEventListener('click', (e) => {
  if (e.target.dataset.priority) add(Number(e.target.dataset.priority));
  else if (e.target.tagName === 'BUTTON') closeBox();
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBox(); });
$('#commands button').addEventListener('click', closeBox);
$('#play').addEventListener('click', () => setPlaying(!playing));
$('#twice').addEventListener('click', (e) => {
  rate = rate === 1 ? 2 : 1;
  e.target.setAttribute('aria-pressed', rate === 2);
});
$('#scrub').addEventListener('input', (e) => { setPlaying(false); endAnswer(); moveClock(Number(e.target.value)); });

// ---- layout ----

/** Returns the size and the middle of the globe in the stage. */
function fit() {
  const { width, height } = size;
  return width <= 900
    ? { radius: Math.min(width * 0.62, 380), x: width / 2, y: height * 0.65 }
    : { radius: Math.min(width * 0.33, height * 0.86), x: width * 0.655, y: height * 0.66 };
}

/** Finds the parts of the globe's canvas that names must keep clear of. */
function setBlocked() {
  const frame = canvas.getBoundingClientRect();
  blocked = ['#title', '#commands'].map((s) => $(s)).filter((el) => !el.hidden).map((el) => {
    const b = el.getBoundingClientRect();
    return [b.left - frame.left, b.top - frame.top, b.right - frame.left, b.bottom - frame.top];
  });
}

function layout() {
  Object.assign(size, { width: canvas.clientWidth, height: canvas.clientHeight });
  globe?.resize(size.width, size.height, fit());
  setBlocked();
  timeline.resize();
  drawPlan();
}

setPlaying(playing);
$('#scrub').value = now;
layout();
new ResizeObserver(layout).observe(canvas);
document.fonts.ready.then(layout);
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe($('main'));
requestAnimationFrame(frame);
