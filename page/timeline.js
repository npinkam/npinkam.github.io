// The chart shows the plan. Its lanes show a few hours in detail and follow the clock.
// The overview below them shows the whole plan and where the lanes are.

import { BATTERY, batteryLevels, MINUTE } from '../engine/battery.js';
import { HOUR } from '../engine/orbit.js';
import { memorySteps, RULES, uplinks } from '../engine/scheduler.js';
import { HORIZON } from '../engine/world.js';
import { clock, dayAndClock, sentNames } from '../engine/words.js';

const GAP = 4; // pixels between two lanes
const LOWEST_SHOWN = 40; // percent, the bottom of the battery lane
const HOURS_SHOWN = { wide: 8, narrow: 3 };
const BEFORE_NOW = 0.25; // where the clock stands in the lanes, as a part of their width
const FOLLOW = 4; // how fast the lanes catch up, per second
const SLIDE = { duration: 1100, easing: 'cubic-bezier(.2,.8,.2,1)' };
const LETTER = 7.6; // pixels, the usual width of a letter in a name
const OVERVIEW = { bar: 22, height: 18, bottom: 46 };

/** Returns the name, the top and the height of each lane. `row` is the height of a lane with bars. */
function lanesOf(row) {
  const lanes = {};
  let top = 20;
  const add = (lane, name, height) => {
    lanes[lane] = [name, top, height];
    top += height + GAP;
  };
  add('pass', 'Station passes', row + 12);
  for (const name of ['Uplink', 'Capture', 'Downlink', 'Deletion', 'Memory']) add(name.toLowerCase(), name, row);
  add('battery', 'Battery', row + 8);
  return lanes;
}

const rect = (cls, x, y, w, h, more = '') => `<rect class="${cls}" x="${x.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${h}" ${more}/>`;

/** Returns the chart. A page without room for the whole plan leaves out `overview`. */
export function createTimeline({ names, lanes, overview }, { onSelect, onSwitch, onExplain, row = 24 }) {
  const LANES = lanesOf(row);
  const HEIGHT = LANES.battery[1] + LANES.battery[2] + 2;
  const middle = (lane) => LANES[lane][1] + LANES[lane][2] / 2;
  const svg = lanes.firstElementChild;
  let width = 1; // of the lanes on the screen
  let hours = HOURS_SHOWN.wide;
  let overviewWidth = 1;
  let left = null; // the time at the left edge of the lanes
  let wanted = null; // the time the visitor looks at, or null for the clock
  let hand;
  let levels = [];
  let overviewHand;
  let frame;
  let places = new Map(); // element key -> its x in the last overview
  let bars = new Map(); // the same for the lanes

  // The name of a task opens its explanation.
  names.innerHTML = Object.keys(LANES).map((lane) => {
    const tag = ['uplink', 'capture', 'downlink', 'deletion'].includes(lane) ? 'button' : 'span';
    return `<${tag} style="top:${middle(lane) - 10}px">${LANES[lane][0]}</${tag}>`;
  }).join('');
  names.addEventListener('click', (e) => { if (e.target.closest('button')) onExplain(); });
  names.style.height = `${HEIGHT}px`;

  const x = (t) => (t / (hours * HOUR)) * width;
  const small = (t) => (t / HORIZON) * overviewWidth;
  const clamp = (t) => Math.max(0, Math.min(HORIZON - hours * HOUR, t));

  /** Lets each bar slide from where it was in the last drawing. Returns the new places of the bars. */
  function glide(root, before, slide) {
    const after = new Map();
    for (const el of root.querySelectorAll('[data-key]')) {
      const at = Number(el.getAttribute('x'));
      const shift = (before.get(el.dataset.key) ?? at) - at;
      after.set(el.dataset.key, at);
      if (slide && Math.abs(shift) > 1) el.animate([{ transform: `translateX(${shift}px)` }, { transform: 'none' }], SLIDE);
    }
    return after;
  }

  function drawLanes({ now, plan, passes, requests, light, chances = [] }, selected, slide) {
    const name = (task) => requests.find((r) => r.id === task.request).name;
    const end = x(HORIZON);
    const sent = uplinks(plan.tasks);
    let out = rect('sent', 0, 0, x(plan.ready), HEIGHT);
    for (const [, top, height] of Object.values(LANES)) out += rect('lane', 0, top, end, height);
    for (let h = 0; h <= 48; h++) {
      out += `<path class="hour" d="M${x(h * HOUR).toFixed(1)} 16V${HEIGHT}"/>`;
      const wide = hours === HOURS_SHOWN.wide;
      const label = h === 24 && !wide ? 'tomorrow' : `${h >= 24 && wide ? 'tomorrow ' : ''}${clock(h * HOUR)}`;
      if (h < 48) out += `<text class="tick" x="${(x(h * HOUR) + 4).toFixed(1)}" y="12">${label}</text>`;
    }

    // Each coming pass is a switch, as wide as the time that the station sees the satellite.
    const [, passTop, passHeight] = LANES.pass;
    const focus = svg.contains(document.activeElement) && document.activeElement.dataset.pass;
    const coming = passes.findIndex((pass) => pass.start > now);
    const tabStop = Math.max(coming, Number(focus || 0)); // the Tab key stops at one pass, and the arrow keys go to the others
    for (const [i, pass] of passes.entries()) {
      const at = x(pass.start);
      const wide = x(pass.end) - at;
      const gone = pass.start <= now;
      const label = `Station pass ${dayAndClock(pass.start)}`;
      out += rect('reach', at, passTop, wide, HEIGHT - passTop)
        + `<g class="switch${pass.on ? ' on' : ''}${gone ? ' gone' : ''}" data-pass="${i}" `
        + `${gone ? '' : `role="switch" tabindex="${i === tabStop ? 0 : -1}" aria-checked="${pass.on}" aria-label="${label}"`} transform="translate(${at.toFixed(1)} ${passTop})">`
        + `<rect class="hit" width="${wide + 44}" height="${passHeight}"/>`
        + `<rect class="face" y="6" width="${wide}" height="24" rx="3"/>`
        + `<text class="utc" x="${wide + 6}" y="${passHeight / 2 + 5}">${pass.on ? clock(pass.start) : 'off'}</text></g>`;
    }

    // A line joins the tasks of each picture: uplink, capture, downlink, uplink of the delete command, deletion.
    const mid = (from, to) => x((from + to) / 2).toFixed(1);
    const upAt = ({ uplink }) => `${mid(uplink.start, uplink.start + RULES.uplinkTime)} ${middle('uplink')}`;
    for (const request of requests) {
      const tasks = plan.tasks.filter((t) => t.request === request.id);
      if (!tasks.length) continue;
      const points = tasks.flatMap((t) => [...(t.uplink ? [upAt(t)] : []), `${mid(t.start, t.end)} ${middle(t.kind)}`]);
      out += `<path class="chain${request.id === selected ? ' on' : ''}" d="M${points.join('L')}"/>`;
    }

    // The bars of a lane are in time order. Bars that stand close together share one text.
    const drawBars = (lane, bars) => {
      const [, top, height] = LANES[lane];
      let group = null;
      const write = (next) => {
        if (!group) return;
        const mark = lane === 'capture' && chances.find((c) => x(c.start) < group.end + 10 && x(c.end) > group.end - 10);
        const from = Math.max(group.end, mark ? x(mark.end) + 4 : 0) + 5;
        const letters = Math.floor((next - from) / LETTER);
        const text = group.texts.join(', ');
        out += `<text class="name${group.on ? ' on' : ''}" x="${from.toFixed(1)}" y="${top + height / 2 + 5}">${text.length > letters ? `${text.slice(0, letters - 1)}…` : text}</text>`;
      };
      for (const { from, to, id, text } of bars) {
        const w = Math.max(5, x(to) - x(from));
        const chosen = id === selected;
        out += rect(`task ${lane}${chosen ? ' on' : ''}${lane === 'capture' && requests.find((r) => r.id === id).orbit ? ' space' : ''}`, x(from), top + 2, w, height - 4, `rx="2" data-id="${id}" data-key="${lane}${lane === 'uplink' ? from : id}"`);
        if (!group || x(from) > group.end + 40) { write(x(from)); group = { texts: [] }; }
        group.texts.push(text);
        group.on ||= chosen;
        group.end = x(from) + w;
      }
      write(end);
    };
    drawBars('uplink', sent.sort((a, b) => a.start - b.start).map(({ start, end: to, tasks }) => (
      { from: start, to, id: (tasks.find((t) => t.request === selected) ?? tasks[0]).request, text: sentNames(tasks, name) })));
    for (const kind of ['capture', 'downlink', 'deletion']) {
      drawBars(kind, plan.tasks.filter((t) => t.kind === kind).map((t) => ({ from: t.start, to: t.end, id: t.request, text: name(t) })));
    }

    const [, captureTop, captureHeight] = LANES.capture;
    for (const { start, end: to, state } of chances) out += rect(`chance ${state}`, x(start) - 3, captureTop, x(to) - x(start) + 6, captureHeight, 'rx="3"');

    const [, memoryTop, memoryHeight] = LANES.memory;
    const base = memoryTop + memoryHeight;
    let steps = `M0 ${base}`;
    let counts = '';
    const pictures = memorySteps(plan.tasks);
    for (const [i, { t, used }] of pictures.entries()) {
      steps += `H${x(t).toFixed(1)}V${base - (used / RULES.memory) * memoryHeight}`;
      const room = x(pictures[i + 1]?.t ?? HORIZON) - x(t);
      if (room > 50) counts += `<text x="${(x(t) + 4).toFixed(1)}" y="${base - 5}">${used} of ${RULES.memory}</text>`;
    }
    out += `<path class="memory" d="${steps}H${end}V${base}Z"/>${counts}`;

    // The battery falls in the shadow of the Earth and during a capture or a downlink.
    const [, batteryTop, batteryHeight] = LANES.battery;
    const y = (level) => batteryTop + (batteryHeight * (100 - level)) / (100 - LOWEST_SHOWN);
    levels = batteryLevels(plan.tasks, light);
    let dark = null;
    for (const [i, lit] of light.entries()) {
      if (!lit) dark ??= i;
      if (dark !== null && (lit || i === light.length - 1)) {
        out += rect('shadow', x(dark * MINUTE), batteryTop, x((i - dark) * MINUTE), batteryHeight);
        dark = null;
      }
    }
    const line = levels.map((level, i) => `${x(i * MINUTE).toFixed(1)} ${y(level).toFixed(1)}`).join('L');
    out += `<path class="battery" d="M0 ${y(LOWEST_SHOWN)}L${line}L${end} ${y(LOWEST_SHOWN)}Z"/><path class="floor" d="M0 ${y(BATTERY.floor)}H${end}"/>`;

    svg.innerHTML = `${out}<g class="now"><path d="M0 14V${HEIGHT}"/><circle cy="10" r="6"/><text x="6" y="${batteryTop + 24}"></text></g>`;
    if (focus) svg.querySelector(`[data-pass="${focus}"]`)?.focus({ preventScroll: true });
    bars = glide(svg, bars, slide);
    svg.setAttribute('width', end);
    svg.setAttribute('height', HEIGHT);
    hand = svg.lastChild;
  }

  function drawOverview({ plan, passes, requests }, selected, moved, slide) {
    const { bar, height, bottom } = OVERVIEW;
    let out = rect('window', 0, bar - 5, small(hours * HOUR), height + 10, 'rx="3"') + rect('sent', 0, bar, small(plan.ready), height);
    for (const pass of passes) out += rect('reach', small(pass.start), bar, Math.max(2, small(pass.end) - small(pass.start)), height);
    for (let h = 0; h <= 48; h += overviewWidth < 700 ? 12 : 6) {
      const anchor = h === 0 ? 'start' : h === 48 ? 'end' : 'middle';
      out += `<text x="${small(h * HOUR)}" y="${bottom + 14}" text-anchor="${anchor}">${h === 24 ? 'tomorrow' : clock(h * HOUR)}</text>`;
    }
    const captures = plan.tasks.filter((t) => t.kind === 'capture').map((t) => ({ ...t, x: small(t.anchor), name: requests.find((r) => r.id === t.request).name }));
    for (const [id, old] of moved) {
      const to = captures.find((t) => t.request === id);
      if (to) out += rect('ghost', small(old) - 3, bar, 6, height) + `<path class="move${small(old) > to.x ? ' back' : ''}" d="M${small(old)} ${bar + height / 2}H${to.x}"/>`;
    }
    const rank = (t) => (t.request === selected ? 0 : moved.has(t.request) ? 1 : 2);
    const used = [];
    for (const t of captures.sort((a, b) => rank(a) - rank(b) || a.x - b.x)) {
      const on = t.request === selected ? ' on' : '';
      out += rect(`capture task${on}`, t.x - 3, bar, 6, height, `data-key="bar${t.request}"`);
      const w = t.name.length * LETTER;
      const from = Math.min(Math.max(0, t.x - w / 2), overviewWidth - w);
      if (used.some(([a, b]) => from < b + 8 && a < from + w + 8)) continue; // no room for this name
      used.push([from, from + w]);
      out += `<text class="name${on}" data-key="name${t.request}" x="${from.toFixed(1)}" y="12">${t.name}</text>`;
    }
    overview.innerHTML = `${out}<g class="now"><path d="M0 ${bar - 5}V${bottom}"/></g>`;
    frame = overview.firstChild;
    overviewHand = overview.lastChild;

    places = glide(overview, places, slide);
    if (slide) for (const el of overview.querySelectorAll('.move')) el.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], SLIDE);
  }

  // A drag moves the lanes. A click opens the commands of a bar, or switches a pass.
  let drag = null;
  lanes.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, far: 0, hit: e.target.closest('[data-id], [data-pass]')?.dataset }; lanes.setPointerCapture(e.pointerId); });
  lanes.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    drag.far += Math.abs(dx);
    drag.x = e.clientX;
    if (drag.far < 5) return;
    left = clamp(left - (dx / width) * hours * HOUR);
    wanted = left + BEFORE_NOW * hours * HOUR;
  });
  lanes.addEventListener('pointerup', () => {
    if (drag?.far < 5 && drag.hit?.pass) onSwitch(Number(drag.hit.pass));
    else if (drag?.far < 5 && drag.hit) onSelect(Number(drag.hit.id));
    drag = null;
  });
  lanes.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (step && e.target.dataset.pass) {
      e.preventDefault();
      const next = svg.querySelector(`[role="switch"][data-pass="${Number(e.target.dataset.pass) + step}"]`);
      if (!next) return;
      e.target.setAttribute('tabindex', -1);
      next.setAttribute('tabindex', 0);
      next.focus({ preventScroll: true });
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (e.target.dataset.pass) onSwitch(Number(e.target.dataset.pass));
  });
  lanes.addEventListener('focusin', (e) => {
    lanes.scrollLeft = 0; // the lanes move with a transform, so the browser's own scrolling is undone
    if (e.target.matches(':focus-visible') && e.target.dataset.pass) wanted = shownPasses[e.target.dataset.pass].start;
  });
  lanes.addEventListener('pointercancel', () => { drag = null; });

  let shown = null;
  let shownPasses = [];
  return {
    resize() {
      width = lanes.clientWidth;
      hours = width < 700 ? HOURS_SHOWN.narrow : HOURS_SHOWN.wide;
      if (overview) overviewWidth = overview.clientWidth;
      shown = null;
      bars = new Map();
      places = new Map();
    },

    /** Draws the plan, and the `chances` of a picture when the demo has them. `moved` has the old time of each picture that got a new one. With `slide`, those pictures are moved there step by step. */
    draw(demo, selected, moved, slide) {
      shownPasses = demo.passes;
      drawLanes(demo, selected, slide);
      if (overview) drawOverview(demo, selected, moved, slide);
      shown = null;
    },

    /** Returns the battery level at a time in the plan, in percent. */
    battery: (t) => levels[Math.floor(t / MINUTE)],

    setNow(t) {
      hand.lastChild.textContent = `${Math.round(this.battery(t))}%`;
      hand.setAttribute('transform', `translate(${x(t).toFixed(1)} 0)`);
      overviewHand?.setAttribute('transform', `translate(${small(t).toFixed(1)} 0)`);
    },

    /** Moves the lanes to a time and keeps them there. With null, the lanes are moved by the clock again. */
    lookAt(t) { wanted = t; },

    /** Stops the lanes where they are. */
    hold() { wanted = left + BEFORE_NOW * hours * HOUR; },

    /** Moves the lanes a step closer to where they belong. Returns whether they moved. */
    follow(now, dt, atOnce) {
      const goal = clamp((wanted ?? now) - BEFORE_NOW * hours * HOUR);
      left = left === null || atOnce ? goal : left + (goal - left) * (1 - Math.exp(-FOLLOW * dt));
      if (Math.abs(goal - left) < 5) left = goal;
      if (left === shown) return false;
      shown = left;
      svg.style.transform = `translate3d(${(-x(left)).toFixed(1)}px, 0, 0)`;
      frame?.setAttribute('x', small(left).toFixed(1));
      return true;
    },
  };
}
