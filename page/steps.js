// The popup shows the steps of each task. It reads them from the templates that the scheduler uses.

import { RULES } from '../engine/scheduler.js';
import { TEMPLATES } from '../engine/templates.js';
import { capital } from '../engine/words.js';

const minutes = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** Returns one column: a task, what it is for, and its steps with the time since the first one. */
function column(kind, about, steps) {
  const rows = steps.map(({ at, command, about: why }) => `<li><time>${minutes(at - steps[0].at)}</time><div><b>${capital(command)}</b>${why}</div></li>`);
  return `<section><h3 class="${kind}">${capital(kind)}</h3><p>${about}</p><ol>${rows.join('')}</ol></section>`;
}

const popup = document.createElement('dialog');
popup.id = 'steps';
popup.setAttribute('aria-labelledby', 'steps-title');
popup.innerHTML = `<form method="dialog"><h2 id="steps-title">What the satellite does for one picture</h2><button>Close</button></form>
<div>${column('uplink', 'The station sends the commands up to the satellite.', [
    { at: 0, command: 'send commands', about: 'They wait on board until their time.' },
    { at: RULES.uplinkTime, command: 'done', about: 'The delete command goes up in a later pass.' },
  ])}${Object.entries(TEMPLATES).map(([kind, { about, steps }]) => column(kind, about, steps)).join('')}</div>
<p>Times are in minutes and seconds from the first step. The steps are made up for this page.</p>`;
popup.addEventListener('click', (e) => { if (e.target === popup) popup.close(); }); // a click on the backdrop
document.body.append(popup);

/** Opens the popup with one column for each kind of task. */
export const showSteps = () => popup.showModal();
