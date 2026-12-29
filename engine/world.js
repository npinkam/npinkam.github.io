// This file describes the made-up world of the demo: one ground station, a space station and the first requests.

import { sunlight } from './battery.js';
import { elevation, flyovers, groundTrack, reach, sunDeclination, HOUR } from './orbit.js';

export const START = new Date('2027-04-12T00:00:00Z');
export const HORIZON = 48 * HOUR;

// The satellite is in a low, near-polar orbit, so a station at the pole sees it
// on each orbit, and each pass is as high and as long as the last one.
export const STATION = { name: 'North Pole', lat: 90, lon: 0 };

const PLACES = {
  Athens: [38.0, 23.7], Auckland: [-36.8, 174.8], Denver: [39.7, -105.0], Istanbul: [41.0, 29.0],
  Jakarta: [-6.2, 106.8], Lisbon: [38.7, -9.1], Madrid: [40.4, -3.7], 'Mexico City': [19.4, -99.1],
  'Mount Fuji': [35.4, 138.7], Mumbai: [19.0, 72.8], Nairobi: [-1.3, 36.8], 'New York': [40.7, -74.0],
  Oslo: [59.9, 10.7], Paris: [48.9, 2.4], Reykjavik: [64.1, -21.9], 'Rio de Janeiro': [-22.9, -43.2],
  Singapore: [1.3, 103.8], Sydney: [-33.9, 151.2], Vancouver: [49.3, -123.1],
};

// The space station is made up. Its orbit crosses the path of the satellite.
export const SPACE_STATION = { altitudeKm: 420, inclination: 51.6, northboundLocalTime: 10, startAngle: 312, nodeDrift: -6 };

const FIRST_REQUESTS = [
  ['Paris', 2], ['Nairobi', 2], ['Istanbul', 3], ['Rio de Janeiro', 3], ['New York', 2],
  ['Madrid', 3], ['Mount Fuji', 1], ['Vancouver', 3], ['Singapore', 2],
];

export const REQUESTS = [
  ...FIRST_REQUESTS.map(([name, priority], i) => makeRequest(i + 1, name, priority)),
  { id: FIRST_REQUESTS.length + 1, name: 'Space station', orbit: SPACE_STATION, priority: 2 },
];

export function makeRequest(id, name, priority) {
  const [lat, lon] = PLACES[name];
  return { id, name, lat, lon, priority };
}

/** Returns the ground angle at which a station still sees the satellite high enough above the horizon. */
export const STATION_REACH = reach(elevation, (height) => height >= 10);

/** Builds the parts of the plan that don't depend on the requests. */
export function buildWorld() {
  const track = groundTrack(0, HORIZON);
  // Each pass has an uplink for commands and a downlink for pictures. The visitor can switch a pass off.
  const passes = flyovers(track, STATION, STATION_REACH)
    .filter((pass) => pass.end - pass.start >= 200)
    .map((pass) => ({ ...pass, station: STATION.name, on: true }));
  const declination = sunDeclination(START);
  return { track, passes, declination, light: sunlight(HORIZON, declination) };
}
