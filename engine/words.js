// This file turns times and verdicts into words.

import { HOUR } from './orbit.js';
import { compile } from './templates.js';

const two = (n) => String(n).padStart(2, '0');

export function clock(t) {
  const minutes = Math.round(t / 60);
  return `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;
}

export function dayAndClock(t) {
  return `${t < 24 * HOUR ? 'today' : 'tomorrow'} at ${clock(t)}`;
}

/** Returns one sentence that says what happened to a request. */
function explain(verdict, requests) {
  const last = verdict.tried.at(-1);
  if (!last) return 'The satellite has no daylight view of this place in the next 48 hours.';
  if (verdict.placed) return `Capture ${dayAndClock(last.t)} UTC.`;
  return `Its last chance is ${dayAndClock(last.t)}, but ${why(last, requests)}.`;
}

/** Returns the name of a request inside a sentence: "Paris" or "the space station". */
export function called({ name, orbit }) {
  return orbit ? `the ${name.toLowerCase()}` : name;
}

export const capital = (text) => text[0].toUpperCase() + text.slice(1);

export function why(chance, requests) {
  const name = chance.blocker && called(requests.find((r) => r.id === chance.blocker.request));
  return {
    'too soon': 'the commands can’t reach the satellite in time',
    busy: `the satellite is busy with ${name}`,
    'no downlink': 'no station pass has time and power for its downlink',
    'no deletion': 'no station pass is left for the delete command',
    'memory full': 'the memory is full',
    'battery low': 'the battery would get too low',
  }[chance.reason];
}

/** Returns one sentence for a request, whether its commands are on board or not. */
export function answer(demo, request) {
  const capture = demo.plan.tasks.find((t) => t.request === request.id && t.kind === 'capture');
  if (capture) return `Capture ${dayAndClock(capture.anchor)} UTC.`;
  const verdict = demo.plan.verdicts.get(request.id);
  return verdict ? explain(verdict, demo.requests) : 'It was in an earlier plan.';
}

const NOTICEABLE = 600; // seconds a downlink can move before the page mentions it

/** Returns what a new plan changed, in at most three sentences. */
export function explainChanges(changes) {
  const sentences = changes.map(explainChange).filter(Boolean);
  const more = sentences.length - 3;
  return [...sentences.slice(0, 3), ...(more > 0 ? [`${more} more changed.`] : [])].join(' ');
}

function explainChange({ request, from, to, downFrom, downTo }) {
  const name = capital(called(request));
  if (to === undefined) return `${name} lost its place.`;
  if (from === undefined) return `${name} is back, ${dayAndClock(to)}.`;
  if (from !== to) return `${name} moved from ${dayAndClock(from)} to ${dayAndClock(to)}.`;
  if (downTo === undefined) return `${name} has no downlink any more.`;
  if (downFrom === undefined) return `${name} downlinks ${dayAndClock(downTo)}.`;
  return Math.abs(downTo - downFrom) < NOTICEABLE ? '' : `${name} downlinks ${dayAndClock(downTo)}, not at ${clock(downFrom)}.`;
}

function clockWithSeconds(t) {
  const second = Math.round(t) % 60;
  return `${two(Math.floor(t / HOUR) % 24)}:${two(Math.floor(t / 60) % 60)}:${two(second)}`;
}

/** Returns the commands of a request's three tasks, and when they go up, as table rows. */
export function commandRows(demo, id) {
  const tasks = demo.plan.tasks.filter((task) => task.request === id);
  const sent = [...new Set(tasks.map((task) => task.uplink))].map((uplink) => ({
    t: uplink.start, command: 'uplink', args: `${tasks.find((task) => task.uplink === uplink).kind} commands`,
  }));
  const rows = [...sent, ...tasks.flatMap(compile)].sort((a, b) => a.t - b.t);
  const tomorrow = rows.find(({ t }) => t >= 24 * HOUR);
  return rows.map((row) => `${row === tomorrow ? '<tr><td colspan="3">Tomorrow</td></tr>' : ''}<tr><td>${clockWithSeconds(row.t)}</td><td>${row.command}</td><td>${row.args}</td></tr>`)
    .join('');
}

/** Returns what happens to a picture, from the uplink of its commands to its deletion, as sentences. */
export function story(demo, request) {
  const [capture, send, deletion] = ['capture', 'downlink', 'deletion']
    .map((kind) => demo.plan.tasks.find((t) => t.request === request.id && t.kind === kind));
  if (!capture) return answer(demo, request);
  const taken = `Uplink ${dayAndClock(capture.uplink.start)}. Capture ${dayAndClock(capture.anchor)}. `;
  if (!send) return `${taken}No station pass is left for the downlink.`;
  const down = `${taken}Downlink ${dayAndClock(send.anchor)}. `;
  return down + (deletion ? `Deletion ${dayAndClock(deletion.anchor)}.` : 'No station pass is left for the delete command.');
}

/** Returns what one pass sends up, in a few words: "Paris, delete Nairobi" or "3 pictures". */
export function sentNames(tasks, name) {
  const hasCapture = ({ request }) => tasks.some((task) => task.kind === 'capture' && task.request === request);
  const list = (kind, one, many) => {
    const mine = tasks.filter((task) => task.kind === kind && !(kind === 'downlink' && hasCapture(task)));
    return mine.length > 1 ? many(mine.length) : mine.map((task) => one(name(task))).join('');
  };
  return [
    list('capture', (n) => n, (n) => `${n} pictures`),
    list('downlink', (n) => `downlink ${n}`, (n) => `downlink ${n}`),
    list('deletion', (n) => `delete ${n}`, (n) => `delete ${n}`),
  ].filter(Boolean).join(', ');
}
