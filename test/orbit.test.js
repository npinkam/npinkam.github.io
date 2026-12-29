// Compares the circular orbit of the page with SGP4, the standard model for satellite orbits.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { degreesLat, degreesLong, eciToGeodetic, gstime, propagate, twoline2satrec } from 'satellite.js';

import { angleBetween, groundPoint, HOUR, ORBIT, PERIOD } from '../engine/orbit.js';
import { HORIZON, START } from '../engine/world.js';

const DAY = 24 * HOUR;
const KM_PER_DEGREE = 111.2; // on the ground

// SGP4 also turns the lowest point of the orbit, which makes one trip around the Earth a little longer.
// The page has no lowest point, so the comparison corrects the speed with this constant.
const PERIGEE_TURN = 1.00063;

/** Returns a line of a two-line element set with its checksum. */
function withChecksum(line) {
  const sum = [...line].reduce((total, c) => total + (c === '-' ? 1 : Number(c) || 0), 0);
  return line + (sum % 10);
}

/** Returns the orbit of the page as an SGP4 record. */
function sgp4Record() {
  const year = START.getUTCFullYear();
  const dayOfYear = (START - Date.UTC(year, 0, 1)) / (DAY * 1000) + 1;
  const node = ((gstime(START) * 180) / Math.PI + 15 * ORBIT.northboundLocalTime) % 360;
  const degrees = (value) => value.toFixed(4).padStart(8);
  const tripsPerDay = ((PERIGEE_TURN * DAY) / PERIOD).toFixed(8).padStart(11);
  return twoline2satrec(
    withChecksum(`1 99999U 27001A   ${String(year).slice(2)}${dayOfYear.toFixed(8).padStart(12, '0')}  .00000000  00000-0  00000-0 0  999`),
    withChecksum(`2 99999 ${degrees(ORBIT.inclination)} ${degrees(node)} 0000010 ${degrees(0)} ${degrees(ORBIT.startAngle)} ${tripsPerDay}    0`),
  );
}

test('the satellite stays within 100 km of SGP4 for the whole plan', () => {
  const record = sgp4Record();
  let worst = 0;
  for (let t = 0; t <= HORIZON; t += 60) {
    const date = new Date(START.getTime() + t * 1000);
    const { latitude, longitude } = eciToGeodetic(propagate(record, date).position, gstime(date));
    const point = { lat: degreesLat(latitude), lon: degreesLong(longitude) };
    worst = Math.max(worst, angleBetween(point, groundPoint(t)) * KM_PER_DEGREE);
  }
  assert.ok(worst < 100, `${worst.toFixed(0)} km`);
});
