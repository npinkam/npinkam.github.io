# Satellite scheduler

The source of https://npinkam.github.io, a portfolio site that runs a small satellite scheduler in the browser. The scheduler plans captures, downlinks, and deletions for one satellite and one ground station. The plan changes when you ask for a picture or switch off a station pass.

The satellite, the station, and the commands aren't real.

## Run it

You need Node.js 22 or later.

```sh
npm install
npm run dev
```

Open http://127.0.0.1:4173. The site has no build step. The browser loads the source files directly, and GitHub Pages serves the `main` branch without changes.

## Read the code

Start with `engine/scheduler.js`. The function `tryChance` decides whether a picture gets its place in the plan. The page `how.html` runs that function line by line.

| File | Content |
|---|---|
| `engine/scheduler.js` | The scheduler and its rules |
| `engine/templates.js` | The commands of a capture, a downlink, and a deletion |
| `engine/battery.js` | The battery model |
| `engine/orbit.js` | The orbit, the view of the satellite, and the sunlight |
| `engine/world.js` | The station, the space station, and the first requests |
| `engine/demo.js` | The requests, the clock, and the current plan |
| `page/` | The globe, the chart, and the text on the page |
| `test/` | The tests, and `check.js`, which checks each rule again without the scheduler |
| `vendor/` | Three.js and the font, with their licenses |

The scheduler is greedy. It takes the most important picture first and gives it the first chance that works. The battery and the memory are simple models.

## Test it

```sh
npm test
```

The tests cover these parts:

- `scheduler.test.js` makes plans from random requests, and `check.js` checks each plan.
- `demo.test.js` acts like random visitors who ask for pictures and switch station passes.
- `orbit.test.js` compares the orbit with SGP4, the standard model for satellite orbits.

## Update the globe library

Change the version in `package.json`, and then build `vendor/three.js` again:

```sh
npm install
npm run vendor
```

## Credits

- [Three.js](https://threejs.org) draws the globe. `vendor/three.js` has only the parts that the globe uses.
- The coastlines are from [Natural Earth](https://www.naturalearthdata.com).
- The font is [Albert Sans](https://fonts.google.com/specimen/Albert+Sans).

## Visitor count

The online pages count visits with [GoatCounter](https://www.goatcounter.com), which uses no cookies. Local pages aren't counted. In a copy of this site, remove the `data-goatcounter` script from `index.html` and `how.html`, or use your own account.

## License

The code is under the [MIT license](LICENSE). Three.js and the font keep their own licenses, which are in `vendor/`.
