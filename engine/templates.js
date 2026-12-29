// A template turns "take a picture at 10:42" into the commands the satellite runs.
//
// Each step has a time relative to one moment, the anchor. For a capture the
// anchor is the shutter, so the steps before it have negative times.
// `about` explains a template or a step to the visitor.
// The steps and names are made up for this page.

export const TEMPLATES = {
  capture: {
    anchor: 'shutter opens',
    about: 'The satellite takes the picture and keeps it in memory.',
    steps: [
      { at: -180, command: 'camera on', about: 'It starts early, so it’s ready in time.' },
      { at: -120, command: 'turn to target', args: ({ tilt }) => `${tilt.toFixed(0)}° from straight down`, about: 'The whole satellite turns to point the camera.' },
      { at: 0, command: 'open shutter', args: ({ picture }) => `picture ${picture}`, about: 'The picture starts.' },
      { at: 12, command: 'close shutter', about: 'The picture is in memory.' },
      { at: 20, command: 'camera off', about: 'This saves battery.' },
      { at: 80, command: 'turn back to the Sun', about: 'The solar panels can charge the battery.' },
    ],
  },
  downlink: {
    anchor: 'first byte',
    about: 'The satellite sends the picture down to the station.',
    steps: [
      { at: -20, command: 'radio on', about: 'It’s ready before the first byte.' },
      { at: 0, command: 'send', args: ({ picture }) => `picture ${picture}`, about: 'The picture goes to the station.' },
      { at: 150, command: 'radio off', about: 'This saves battery.' },
    ],
  },
  deletion: {
    anchor: 'start',
    about: 'The satellite deletes the picture to make room for the next one.',
    steps: [
      { at: 0, command: 'delete', args: ({ picture }) => `picture ${picture}`, about: 'The picture is already on the ground.' },
      { at: 30, command: 'report free memory', about: 'The ground knows how much room there is.' },
    ],
  },
};

/** Returns how long a template runs before and after its anchor. */
export function span(kind) {
  const { steps } = TEMPLATES[kind];
  return { before: -steps[0].at, after: steps.at(-1).at };
}

/** Returns the timed commands of one task: the steps of its template, moved to its anchor. */
export function compile(task) {
  return TEMPLATES[task.kind].steps.map(({ at, command, args }) => ({
    t: task.anchor + at,
    command,
    args: args ? args(task) : '',
  }));
}
