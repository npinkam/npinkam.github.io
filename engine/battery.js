// The battery charges in sunlight, and each capture and downlink drains it.
// The numbers are made up. They are percent of a full battery, or percent per hour.

import { HOUR, inSunlight } from './orbit.js';

export const BATTERY = {
  start: 90,
  floor: 50, // the scheduler keeps the battery above this
  sun: 45, // what the solar panels bring in
  idle: 15, // what the satellite uses all the time
  capture: 170, // the camera, and turning the panels away from the Sun
  downlink: 190, // the radio that sends the picture
  deletion: 0,
};
export const MINUTE = 60;

/** Returns whether the satellite is in sunlight for the whole of each minute up to `horizon`. */
export function sunlight(horizon, declination) {
  const lit = (t) => inSunlight(t, declination);
  return Array.from({ length: horizon / MINUTE + 1 }, (_, i) => lit(i * MINUTE) && lit((i + 1) * MINUTE));
}

/** Returns the battery level at each minute of a plan. */
export function batteryLevels(tasks, light) {
  const used = new Float64Array(light.length);
  for (const { kind, start, end } of tasks) {
    for (let i = Math.floor(start / MINUTE); i * MINUTE < end && i < used.length; i++) {
      const seconds = Math.min(end, (i + 1) * MINUTE) - Math.max(start, i * MINUTE);
      used[i] += (BATTERY[kind] * seconds) / HOUR;
    }
  }
  const perMinute = MINUTE / HOUR;
  let level = BATTERY.start;
  return light.map((lit, i) => {
    const before = level;
    level = Math.min(100, level + ((lit ? BATTERY.sun : 0) - BATTERY.idle) * perMinute - used[i]);
    return before;
  });
}

/** Returns whether a plan keeps the battery above its floor. */
export function hasPower(tasks, light) {
  return Math.min(...batteryLevels(tasks, light)) >= BATTERY.floor;
}
