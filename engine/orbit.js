// This file calculates where the satellite is, what it can see, and whether the Sun is up.
//
// The orbit is a circle that keeps the same angle to the Sun all year (a
// Sun-synchronous orbit). Seen from the Sun, the orbit stands still and the
// Earth turns under it once a day, so no orbit library is needed.
// The tests compare this circle with SGP4, the standard orbit model.
// Times are seconds from the start of the plan. Angles are degrees.

const EARTH_RADIUS_KM = 6371;
const EARTH_GM = 398600.4;
export const HOUR = 3600;

export const ORBIT = {
  altitudeKm: 733, // 14.5 orbits a day, so the second day flies between the paths of the first
  inclination: 98.3,
  northboundLocalTime: 22.5, // hours, so the southbound half is at 10:30 in the morning
  startAngle: 270, // where on the circle the plan starts, counted from the equator going north
  nodeDrift: 0, // degrees per day that the orbit turns, seen from the Sun
};

const radiusKm = ({ altitudeKm }) => EARTH_RADIUS_KM + altitudeKm;
const period = (orbit) => 2 * Math.PI * Math.sqrt(radiusKm(orbit) ** 3 / EARTH_GM);
export const PERIOD = period(ORBIT);

const sin = (deg) => Math.sin((deg * Math.PI) / 180);
const cos = (deg) => Math.cos((deg * Math.PI) / 180);
const degrees = (rad) => (rad * 180) / Math.PI;
const wrap = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** Returns the point on the ground under the satellite at time `t`, or under an object on another orbit. */
export function groundPoint(t, orbit = ORBIT) {
  const angle = orbit.startAngle + (360 * t) / period(orbit);
  const lat = degrees(Math.asin(sin(orbit.inclination) * sin(angle)));
  const eastOfNode = degrees(Math.atan2(cos(orbit.inclination) * sin(angle), cos(angle)));
  const lon = wrap(15 * (orbit.northboundLocalTime - t / HOUR) + (orbit.nodeDrift * t) / (24 * HOUR) + eastOfNode);
  return { t, lat, lon, angle: ((angle % 360) + 360) % 360, northbound: cos(angle) > 0 };
}

/** Returns the angle between two ground points, seen from the centre of the Earth. */
export function angleBetween(a, b) {
  const c = sin(a.lat) * sin(b.lat) + cos(a.lat) * cos(b.lat) * cos(a.lon - b.lon);
  return degrees(Math.acos(Math.min(1, Math.max(-1, c))));
}

/** Returns how high the satellite stands above the horizon for someone `angle` away. */
export function elevation(angle) {
  return degrees(Math.atan2(cos(angle) - EARTH_RADIUS_KM / radiusKm(ORBIT), sin(angle)));
}

/** Returns how far the satellite tilts from straight down to see a target `angle` away, on the ground or higher up. */
export function tilt(angle, altitudeKm = 0) {
  const target = EARTH_RADIUS_KM + altitudeKm;
  return degrees(Math.atan2(target * sin(angle), radiusKm(ORBIT) - target * cos(angle)));
}

/** Returns the kilometres between the satellite and an object on another orbit. `under` is the satellite's ground point. */
export function distanceKm(under, orbit) {
  const [a, b] = [radiusKm(ORBIT), radiusKm(orbit)];
  return Math.sqrt(a * a + b * b - 2 * a * b * cos(angleBetween(under, groundPoint(under.t, orbit))));
}

/** Returns whether the Sun shines on something in orbit, so that it is out of the shadow of the Earth. */
export function inSunlight(t, declination, orbit = ORBIT) {
  const shadowEdge = 180 - degrees(Math.asin(EARTH_RADIUS_KM / radiusKm(orbit)));
  return angleBetween(groundPoint(t, orbit), sunPoint(t, declination)) < shadowEdge;
}

/** Returns the height of the Sun over a place. `declination` is the Sun's latitude that day. */
export function sunHeight(place, t, declination) {
  const hourAngle = (t / HOUR) * 15 + place.lon - 180;
  return degrees(Math.asin(
    sin(place.lat) * sin(declination) + cos(place.lat) * cos(declination) * cos(hourAngle)));
}

/** Returns the place that has the Sun straight above it. */
export function sunPoint(t, declination) {
  return { lat: declination, lon: wrap(180 - (t / HOUR) * 15) };
}

/** Returns the Sun's latitude on a date, good to about one degree. */
export function sunDeclination(date) {
  const day = (date - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
  return -23.44 * cos((360 / 365) * (day + 10));
}

/** Returns the satellite's path as one ground point every `step` seconds. */
export function groundTrack(from, to, step = 10) {
  const track = [];
  for (let t = from; t <= to; t += step) track.push(groundPoint(t));
  return track;
}

/** Returns each stretch of the track where the satellite is within `maxAngle` of a place. */
export function flyovers(track, place, maxAngle) {
  return stretches(track, (point) => angleBetween(point, place), maxAngle)
    .map(({ least, ...stretch }) => ({ ...stretch, angle: least }));
}

/** Returns each stretch of the track where the satellite is within `maxKm` of an object in sunlight. */
export function meetings(track, orbit, maxKm, declination) {
  return stretches(track, (point) => {
    const km = distanceKm(point, orbit);
    return km <= maxKm && inSunlight(point.t, declination, orbit) ? km : Infinity;
  }, maxKm);
}

/** Returns the stretches where `measure` is at most `max`, each with the time and the size of its least value. */
function stretches(track, measure, max) {
  const found = [];
  let current = null;
  for (const point of track) {
    const value = measure(point);
    if (value > max) { current = null; continue; }
    if (!current) found.push((current = { start: point.t, end: point.t, closest: point.t, least: value }));
    current.end = point.t;
    if (value < current.least) { current.least = value; current.closest = point.t; }
  }
  return found;
}

/** Returns the largest ground angle for which `measure(angle)` still passes `ok`. */
export function reach(measure, ok) {
  let angle = 0;
  while (angle < 40 && ok(measure(angle + 0.05))) angle += 0.05;
  return angle;
}
