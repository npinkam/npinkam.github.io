/** Returns a function like Math.random that gives the same numbers for the same seed. */
export function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

/** Returns a request for a random place between 60° south and 60° north. */
export function randomPlace(random) {
  return { name: 'Place', lat: -60 + random() * 120, lon: -180 + random() * 360, priority: randomPriority(random) };
}

export const randomPriority = (random) => 1 + Math.floor(random() * 3);
