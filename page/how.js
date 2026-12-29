// This page shows the function that decides, with the answers of one run beside its lines.
// The visitor can switch passes and change two rules, and the scheduler plans again.
// The code on the page is fetched from the file that the browser runs.

import { BATTERY, batteryLevels } from '../engine/battery.js';
import { createDemo } from '../engine/demo.js';
import { peakMemory, RULES } from '../engine/scheduler.js';
import { span } from '../engine/templates.js';
import { called, capital, clock, dayAndClock, why } from '../engine/words.js';
import { makeRequest } from '../engine/world.js';
import { showSteps } from './steps.js';
import { createTimeline } from './timeline.js';

const $ = (selector) => document.querySelector(selector);
const pictures = (n) => `${n} picture${n === 1 ? '' : 's'}`;
const LINE_TIME = 140; // milliseconds between two answers
const KNOBS = [ // the rules a visitor can change, each on the line that uses it
  { line: "reason: 'memory full'", name: 'memory limit', rules: RULES, key: 'memory', min: 1, max: 4, step: 1, show: (n) => `limit ${n}`, say: pictures },
  { line: "reason: 'battery low'", name: 'battery limit', rules: BATTERY, key: 'floor', min: 50, max: 85, step: 5, show: (n) => `limit ${n}%`, say: (n) => `${n}%` },
];
for (const knob of KNOBS) knob.first = knob.rules[knob.key];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const source = (await (await fetch('engine/scheduler.js')).text()).split('\n');
const first = source.findIndex((line) => line.startsWith('function tryChance('));
const code = source.slice(first, source.indexOf('}', first) + 1).map((text, i) => ({ text, number: first + i + 1 })); // the lines on the page, with their numbers in the file
const rowOf = (piece) => code.findIndex(({ text }) => text.includes(piece));

const demo = createDemo();
demo.add(makeRequest(0, 'Athens', 1));
demo.add(makeRequest(0, 'Mumbai', 2)); // the satellite never sees it by day, so it shows a refusal
let who = demo.requests.find((r) => r.name === 'Madrid');
let at = 0; // the chance on the page
let said = ''; // what the visitor's last change did
let timers = [];

const timeline = createTimeline({ names: $('#names'), lanes: $('#lanes') }, { onSelect: follow, onSwitch: switchPass, onExplain: showSteps, row: matchMedia('(min-width: 901px)').matches ? 18 : 24 });
const queue = () => demo.requests.toSorted((a, b) => a.priority - b.priority || a.id - b.id);
const tried = () => demo.plan.verdicts.get(who.id).tried;
const nameOf = (id) => capital(called(demo.requests.find((r) => r.id === id)));
const from = (task) => `${clock(task.start)} to ${clock(task.end)}`;

/** Returns the tasks that had their place before the turn of this picture. */
function placedBefore() {
  const earlier = new Set(queue().slice(0, queue().indexOf(who)).map((r) => r.id));
  return demo.plan.tasks.filter((task) => earlier.has(task.request));
}

/** Returns what each line of the function did for one chance: a piece of the line, and its answer. The last line is the one that returned. */
function trace(chance) {
  const busy = placedBefore();
  const { before, after } = span('capture');
  const capture = { kind: 'capture', request: who.id, start: chance.t - before, end: chance.t + after };
  const uplink = demo.passes.findLast((pass) => pass.on && pass.end <= capture.start);
  const [, send, deletion] = chance.tasks ?? [];
  const level = Math.floor(Math.min(...batteryLevels([...busy, capture], demo.light)));
  const lines = [
    ['function tryChance(', `${nameOf(who.id)}, ${dayAndClock(chance.t)}`],
    ['const capture =', `From ${from(capture)}, with time to turn the satellite`],
    ["reason: 'too soon'", chance.reason === 'too soon' ? `Yes. New commands can’t be up before ${clock(demo.plan.ready)}.` : `No. The first pass for new commands ends at ${clock(demo.plan.ready)}.`],
    ['capture.uplink =', `Its commands go up at ${uplink && clock(uplink.start)}`],
    ['const blocker =', chance.blocker ? `${nameOf(chance.blocker.request)}, ${chance.blocker.kind} from ${from(chance.blocker)}` : 'Nothing else runs then'],
    ["reason: 'busy'", chance.blocker ? `Yes. ${nameOf(chance.blocker.request)} was there first.` : 'No. The satellite is free.'],
    ["reason: 'battery low'", chance.reason === 'battery low' ? `Yes. It would fall to ${level}%.` : `No. The lowest level in the plan is ${level}%.`],
    ['const home =', send ? `Downlink at ${clock(send.anchor)}, deletion at ${clock(deletion.anchor)}` : { 'no downlink': 'Finds no downlink', 'no deletion': 'Finds a downlink, but no deletion' }[chance.reason] ?? 'Finds a downlink and a deletion'],
    ['if (home.reason)', chance.reason?.startsWith('no ') ? `Yes, ${why(chance, demo.requests)}.` : 'No, both have a time.'],
    ['const chain =', 'Capture, downlink and deletion'],
    ["reason: 'memory full'", send ? `No. The peak is ${pictures(peakMemory([...busy, ...chance.tasks]))}.` : `Yes. It would hold more than ${pictures(RULES.memory)}.`],
    ['return { tasks: chain }', `${nameOf(who.id)} has its place.`],
  ];
  const last = chance.reason?.startsWith('no ') ? 'if (home.reason)' : chance.reason ? `reason: '${chance.reason}'` : 'return { tasks: chain }';
  return lines.slice(0, lines.findIndex(([text]) => text === last) + 1);
}

/** Writes the answers beside the lines in the order they run. */
function run(chance) {
  timers.forEach(clearTimeout);
  const rows = [...$('#code').children];
  const answers = chance ? trace(chance) : [['function tryChance(', 'No chance, so the function never runs.']];
  const end = rowOf(answers.at(-1)[0]);
  for (const [i, row] of rows.entries()) {
    row.className = i > end ? 'later' : '';
    row.children[2].textContent = '';
  }
  timers = answers.map(([piece, answer], i) => setTimeout(() => {
    const row = rowOf(piece);
    rows[row].children[2].textContent = answer;
    if (row === end) rows[row].className = chance?.tasks ? 'end placed' : 'end';
  }, calm.matches ? 0 : i * LINE_TIME));
}

function draw() {
  const chances = tried();
  const chance = chances[at];
  const place = queue().indexOf(who);
  $('#queue').innerHTML = queue().map((r) => `<button data-id="${r.id}" aria-pressed="${r === who}">${r.name}</button>`).join('');
  const chosen = $('#queue [aria-pressed="true"]');
  $('#queue').scrollLeft = chosen.offsetLeft - ($('#queue').clientWidth - chosen.offsetWidth) / 2;
  const placed = chances.at(-1)?.tasks;
  $('h1').textContent = placed ? `Why is ${called(who)}’s picture taken ${dayAndClock(placed[0].anchor)}?` : `Why is there no picture of ${called(who)}?`;
  $('#story').textContent = `${nameOf(who.id)} ${{ 1: 'is urgent', 2: 'has normal priority', 3: 'has low priority' }[who.priority]}. `
    + `${place === 0 ? 'It goes first.' : `${place === 1 ? 'One picture goes' : `${place} pictures go`} first.`} `
    + (chances.length ? `It has ${chances.length === 1 ? 'one chance' : `${chances.length} chances`}, when ${who.orbit ? `it’s within ${RULES.objectReach} km and in sunlight` : 'the satellite flies over in daylight'}.` : 'It has no chance, because it’s never in view in daylight.');
  run(chance);

  const last = at >= chances.length - 1;
  $('#when').textContent = chance ? `Chance ${at + 1} of ${chances.length}, ${clock(chance.t)}` : 'No chance';
  const verdict = !chance ? `${nameOf(who.id)} has no place in this plan.`
    : chance.reason ? `${dayAndClock(chance.t).replace(/^./, (c) => c.toUpperCase())} doesn’t work, because ${why(chance, demo.requests)}.${last ? ' That was the last chance.' : ''}`
      : `${nameOf(who.id)} has its place. The picture comes down ${dayAndClock(chance.tasks[1].anchor)}.`;
  $('#said').textContent = said || verdict;
  $('#next').disabled = last;
  $('#back').disabled = at === 0;

  const tasks = [...placedBefore(), ...(chance?.tasks ?? [])].sort((a, b) => a.start - b.start);
  const shown = { ...demo, plan: { ...demo.plan, tasks }, chances: chances.map(({ t }, i) => ({ start: t - span('capture').before, end: t + span('capture').after, state: i === at ? 'now' : '' })) };
  timeline.draw(shown, who.id, new Map(), false);
  timeline.setNow(chance?.t ?? 0);
  timeline.lookAt(chance?.t ?? 0);
}

function follow(id) {
  who = demo.requests.find((r) => r.id === id);
  at = 0;
  said = '';
  draw();
}

/** Makes a change, and goes to the first chance of this picture with another answer. */
function change(make, what) {
  const answers = () => tried().map(({ t, reason, tasks }) => `${t} ${reason} ${tasks?.map((task) => task.start)}`);
  const before = answers();
  make();
  const other = answers().findIndex((answer, k) => answer !== before[k]);
  at = Math.max(0, other >= 0 ? other : Math.min(at, tried().length - 1));
  const count = demo.changes.length;
  said = `${what} ${count ? `That changes ${pictures(count)}.` : 'No picture has to move.'}`;
  drawKnobs();
  draw();
}

function switchPass(i) {
  const pass = demo.passes[i];
  change(() => demo.setPass(pass, !pass.on), `The pass at ${clock(pass.start)} is ${pass.on ? 'off' : 'on'}.`);
}

function turn(knob, value) {
  change(() => { knob.rules[knob.key] = value; demo.moveClock(0); }, `The ${knob.name} is ${knob.say(value)}.`);
}

function reset() {
  change(() => {
    for (const knob of KNOBS) knob.rules[knob.key] = knob.first;
    for (const pass of demo.passes) pass.on = true;
    demo.moveClock(0);
  }, 'Everything is back.');
}

function drawKnobs() {
  for (const { line, rules, key, min, max, show } of KNOBS) {
    const [less, value, more] = $('#code').children[rowOf(line)].lastChild.children;
    value.textContent = show(rules[key]);
    less.disabled = rules[key] === min;
    more.disabled = rules[key] === max;
  }
  $('#reset').disabled = KNOBS.every((k) => k.rules[k.key] === k.first) && demo.passes.every((pass) => pass.on);
}

$('#code').innerHTML = code.map(({ text, number }) => `<div><i>${number}</i><code></code><span${/[a-z]/.test(text) ? '' : ' hidden'}></span></div>`).join('');
code.forEach(({ text }, i) => { $('#code').children[i].children[1].textContent = text; });
for (const knob of KNOBS) {
  const box = document.createElement('div');
  box.className = 'knob';
  box.innerHTML = `<button aria-label="Lower the ${knob.name}">−</button><b></b><button aria-label="Raise the ${knob.name}">+</button>`;
  box.firstChild.addEventListener('click', () => turn(knob, knob.rules[knob.key] - knob.step));
  box.lastChild.addEventListener('click', () => turn(knob, knob.rules[knob.key] + knob.step));
  $('#code').children[rowOf(knob.line)].append(box);
}
$('#reset').addEventListener('click', reset);
$('#intro button').addEventListener('click', showSteps);
$('#queue').addEventListener('click', (e) => { if (e.target.dataset.id) follow(Number(e.target.dataset.id)); });
$('#next').addEventListener('click', () => { at += 1; said = ''; draw(); });
$('#back').addEventListener('click', () => { at -= 1; said = ''; draw(); });

let last = 0;
function frame(ms) {
  timeline.follow(0, Math.min(0.1, (ms - last) / 1000), calm.matches);
  last = ms;
  requestAnimationFrame(frame);
}
drawKnobs();
const layout = () => { timeline.resize(); draw(); };
layout();
new ResizeObserver(layout).observe($('#lanes'));
requestAnimationFrame(frame);
