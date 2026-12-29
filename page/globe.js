// This file draws the globe: the Earth with its day and night, the satellite and its beam.
// The Earth stands still in the scene, and the camera and the Sun are moved around it.
// One unit is the radius of the Earth.

import {
  AmbientLight, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, ColorManagement,
  ConeGeometry, DirectionalLight, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, LinearMipmapLinearFilter, LinearSRGBColorSpace,
  Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, PerspectiveCamera, Raycaster, RedFormat, Scene,
  ShaderMaterial, Sphere, SphereGeometry, Sprite, SpriteMaterial, TorusGeometry, Vector2, Vector3, WebGLRenderer,
} from '../vendor/three.js';
import { groundPoint, HOUR, ORBIT, PERIOD } from '../engine/orbit.js';
import { BATTERY } from '../engine/battery.js';
import { LAND } from '../engine/land.js';
import { HORIZON, SPACE_STATION, STATION, STATION_REACH } from '../engine/world.js';

const COLORS = {
  sea: '#1f7570', land: '#f6e7cf', nightSea: '#0d4442', nightLand: '#5f7a6e', rim: '#6fc4b4',
  orange: '#ff8a4c', sand: '#ffd9a8', white: '#ffffff', uplink: '#7db4ff', downlink: '#ff6cc4',
  object: '#8f7af0', gauge: '#0c3b3a', charged: '#8fd14f',
};
const RAD = Math.PI / 180;
const CAMERA_DISTANCE = 4.5;
const ALTITUDE = 1 + ORBIT.altitudeKm / 6371;
const PATH_AHEAD = PERIOD; // seconds of the path drawn in front of the satellite
const PATH_BEHIND = PERIOD / 5;
const PATH_STEP = 30;
const TUBE_SIDES = 6;
const GAUGE = 0.044; // the length of a full battery gauge
const LOW_BATTERY = BATTERY.floor + 15; // percent, below it the gauge changes colour
const DOT = 18; // pixels, the size of the dot of a place
const PULSES = 3; // on the beam of a signal
const PULSE_TIME = 1.4; // seconds a pulse needs for the whole beam
const TRAIL = { dots: 36, step: 45 }; // seconds between two dots on the way of the space station
const RINGS = 3; // on the ground around the station
const RING_TIME = 3; // seconds a ring needs between the station and the edge of its reach
const ASIDE = 0.017; // the distance of each beam from the straight line, so an uplink and a downlink run side by side

/** Returns the point above a place, `height` units from the centre of the Earth. */
function above({ lat, lon }, height = 1) {
  return new Vector3(
    Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.sin(lat * RAD), -Math.cos(lat * RAD) * Math.sin(lon * RAD),
  ).multiplyScalar(height);
}

function placeUnder(v) {
  const n = v.clone().normalize();
  return { lat: Math.asin(n.y) / RAD, lon: Math.atan2(-n.z, n.x) / RAD };
}

/** Draws the land in white on black. The shader sharpens the edge, so the coast stays crisp up close. */
function landTexture(anisotropy) {
  const canvas = document.createElement('canvas');
  canvas.width = 4096;
  canvas.height = 2048;
  const pen = canvas.getContext('2d');
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#fff';
  for (const ring of LAND) {
    pen.beginPath();
    for (const [lon, lat] of ring) pen.lineTo(((lon + 180) / 360) * canvas.width, ((90 - lat) / 180) * canvas.height);
    pen.fill();
  }
  const texture = new CanvasTexture(canvas);
  texture.format = RedFormat;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = anisotropy;
  return texture;
}

function makeEarth(anisotropy) {
  return new Mesh(new SphereGeometry(1, 192, 96), new ShaderMaterial({
    uniforms: {
      map: { value: landTexture(anisotropy) },
      sun: { value: new Vector3() },
      ...Object.fromEntries(['sea', 'land', 'nightSea', 'nightLand', 'rim'].map((k) => [k, { value: new Color(COLORS[k]) }])),
    },
    vertexShader: `
      varying vec2 at; varying vec3 up; varying vec3 eye;
      void main() {
        at = uv; up = position; eye = cameraPosition - position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D map; uniform vec3 sun, sea, land, nightSea, nightLand, rim;
      varying vec2 at; varying vec3 up; varying vec3 eye;
      void main() {
        vec3 n = normalize(up);
        float ground = texture2D(map, at).r;
        float edge = clamp(fwidth(ground), 0.02, 0.5);
        ground = smoothstep(0.5 - edge, 0.5 + edge, ground);
        float height = dot(n, sun);
        float day = smoothstep(-0.10, 0.06, height);
        vec3 lit = mix(sea, land, ground) * mix(0.88, 1.0, smoothstep(0.0, 0.7, height));
        vec3 color = mix(mix(nightSea, nightLand, ground), lit, day);
        float slant = 1.0 - dot(n, normalize(eye));
        color = mix(color, rim, pow(slant, 4.0) * mix(0.2, 0.75, day));
        gl_FragColor = vec4(color, 1.0);
      }`,
  }));
}

/** A thin shell behind the Earth that glows on the sunny side. */
function makeAir(sun) {
  return new Mesh(new SphereGeometry(1.06, 96, 48), new ShaderMaterial({
    uniforms: { sun, rim: { value: new Color(COLORS.rim) } },
    side: BackSide,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec3 up; varying vec3 eye;
      void main() {
        up = position; eye = cameraPosition - position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 sun, rim; varying vec3 up; varying vec3 eye;
      void main() {
        float inside = max(0.0, -dot(normalize(up), normalize(eye)));
        float day = smoothstep(-0.3, 0.5, dot(normalize(up), sun));
        gl_FragColor = vec4(rim, pow(inside * 2.6, 2.5) * mix(0.08, 0.5, day));
      }`,
  }));
}

/** One tube that has the path on the ground for the whole plan. Each frame draws only the part near the satellite. */
function makePath() {
  const rings = Math.ceil((HORIZON + PATH_AHEAD) / PATH_STEP) + 1;
  const position = new Float32Array(rings * TUBE_SIDES * 3);
  const time = new Float32Array(rings * TUBE_SIDES);
  const index = [];
  let here = above(groundPoint(0), 1.003);
  for (let i = 0; i < rings; i++) {
    const next = above(groundPoint((i + 1) * PATH_STEP), 1.003);
    const side = next.clone().cross(here).normalize();
    const up = here.clone().normalize();
    for (let j = 0; j < TUBE_SIDES; j++) {
      const turn = (j / TUBE_SIDES) * 2 * Math.PI;
      const v = i * TUBE_SIDES + j;
      here.clone().addScaledVector(side, Math.cos(turn) * 0.0033).addScaledVector(up, Math.sin(turn) * 0.0033).toArray(position, v * 3);
      time[v] = i * PATH_STEP;
      if (i < rings - 1) {
        const w = i * TUBE_SIDES + ((j + 1) % TUBE_SIDES);
        index.push(v, w, v + TUBE_SIDES, w, w + TUBE_SIDES, v + TUBE_SIDES);
      }
    }
    here = next;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('time', new BufferAttribute(time, 1));
  geometry.setIndex(index);
  const path = new Mesh(geometry, new ShaderMaterial({
    uniforms: { now: { value: 0 }, color: { value: new Color(COLORS.orange) } },
    transparent: true,
    side: DoubleSide,
    vertexShader: `
      attribute float time; varying float when;
      void main() { when = time; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform float now; uniform vec3 color; varying float when;
      void main() {
        float far = when > now ? (when - now) / ${PATH_AHEAD.toFixed(1)} : (now - when) / ${PATH_BEHIND.toFixed(1)};
        gl_FragColor = vec4(color, (when > now ? 1.0 : 0.45) * (1.0 - smoothstep(0.55, 1.0, far)));
      }`,
  }));
  path.frustumCulled = false;
  return path;
}

function setPathTime(path, now) {
  const first = Math.max(0, Math.floor((now - PATH_BEHIND) / PATH_STEP));
  const count = Math.ceil((PATH_AHEAD + PATH_BEHIND) / PATH_STEP);
  path.geometry.setDrawRange(first * TUBE_SIDES * 6, count * TUBE_SIDES * 6);
  path.material.uniforms.now.value = now;
}

/** A dotted circle on the ground: inside it, the station can talk to the satellite. */
function makeStationCircle() {
  const dots = 90;
  const mesh = new InstancedMesh(new SphereGeometry(0.0042, 8, 6), new MeshBasicMaterial({ color: COLORS.sand }), dots);
  const middle = above(STATION);
  const edge = above({ lat: STATION.lat - STATION_REACH, lon: STATION.lon }, 1.002);
  for (let i = 0; i < dots; i++) {
    const at = edge.clone().applyAxisAngle(middle, (i / dots) * 2 * Math.PI);
    mesh.setMatrixAt(i, new Matrix4().makeTranslation(at.x, at.y, at.z));
  }
  mesh.frustumCulled = false;
  return mesh;
}

/** A satellite that is drawn much larger than life. Its long side points along the orbit, and a gauge on its back shows the battery. */
function makeSatellite() {
  const satellite = new Group();
  const part = ([w, h, d], [x, y, z], material) => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    satellite.add(mesh);
    return mesh;
  };
  // The transparent materials are drawn last, so the satellite passes over the dots of the places.
  satellite.renderOrder = 2;
  const paint = (color) => new MeshLambertMaterial({ color, transparent: true });
  const light = (color) => new MeshBasicMaterial({ color, transparent: true }); // the gauge stays bright in the shadow
  part([0.044, 0.034, 0.066], [0, 0, 0], paint(COLORS.white));
  part([0.018, 0.016, 0.018], [0, -0.024, 0], paint(COLORS.sand)); // the camera, on the side that faces the ground
  for (const side of [-1, 1]) {
    part([0.014, 0.004, 0.005], [side * 0.028, 0, 0], paint(COLORS.white));
    part([0.066, 0.003, 0.044], [side * 0.067, 0, 0], paint(COLORS.orange));
  }
  part([0.03, 0.002, 0.052], [0, 0.018, 0], light(COLORS.gauge));
  part([0.012, 0.002, 0.005], [0, 0.018, 0.0285], light(COLORS.gauge));
  const charge = part([0.022, 0.002, GAUGE], [0, 0.0195, 0], light(COLORS.charged));
  return {
    satellite,
    setBattery(level) {
      charge.scale.z = level / 100;
      charge.position.z = (GAUGE * (level / 100 - 1)) / 2;
      charge.material.color.set(level < LOW_BATTERY ? COLORS.orange : COLORS.charged);
    },
  };
}

/** Returns where an object in orbit is. */
const objectAt = (orbit, now) => above(groundPoint(now, orbit), 1 + orbit.altitudeKm / 6371);

/** The space station, and the way it will fly as a dotted line. */
function makeSpaceStation() {
  const model = new Group();
  model.renderOrder = 2;
  const part = ([w, h, d], x, color) => {
    const mesh = new Mesh(new BoxGeometry(w, h, d), new MeshLambertMaterial({ color, transparent: true }));
    mesh.position.x = x;
    model.add(mesh);
  };
  part([0.13, 0.006, 0.006], 0, COLORS.white);
  part([0.02, 0.02, 0.06], 0, COLORS.white);
  for (const x of [-0.058, -0.038, 0.038, 0.058]) part([0.014, 0.003, 0.08], x, COLORS.object);
  model.scale.setScalar(0.8);

  const trail = new InstancedMesh(new SphereGeometry(0.0042, 8, 6), new MeshBasicMaterial({ color: COLORS.object }), TRAIL.dots);
  trail.instanceMatrix.setUsage(DynamicDrawUsage);
  trail.frustumCulled = false;
  const one = new Object3D();
  return {
    group: new Group().add(model, trail),
    show(now) {
      model.position.copy(objectAt(SPACE_STATION, now));
      model.up.copy(model.position).normalize();
      model.lookAt(objectAt(SPACE_STATION, now + 5));
      const first = Math.ceil(now / TRAIL.step); // the dots stand still, and the space station flies over them
      for (let i = 0; i < TRAIL.dots; i++) {
        const t = (first + i) * TRAIL.step;
        one.position.copy(objectAt(SPACE_STATION, t));
        one.scale.setScalar(Math.min(1, (TRAIL.dots - (t - now) / TRAIL.step) / 12));
        one.updateMatrix();
        trail.setMatrixAt(i, one.matrix);
      }
      trail.instanceMatrix.needsUpdate = true;
    },
  };
}

/** Draws the dot of a place, by its state. */
function dotTexture(state, selected) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext('2d');
  const [fill, edge] = {
    planned: [COLORS.white, COLORS.gauge], done: [COLORS.gauge, COLORS.white],
    lost: ['transparent', COLORS.gauge], station: [COLORS.sand, COLORS.gauge],
  }[state];
  pen.fillStyle = selected ? COLORS.orange : fill;
  pen.strokeStyle = edge;
  pen.lineWidth = 11;
  if (state === 'lost') pen.setLineDash([12, 7]);
  if (state === 'station') pen.rotate(Math.PI / 4);
  pen.beginPath();
  if (state === 'station') pen.rect(45.25 - 17, -17, 34, 34);
  else pen.arc(32, 32, 23, 0, 2 * Math.PI);
  pen.fill();
  pen.stroke();
  return new CanvasTexture(canvas);
}

/** The dots of the places, which are drawn over the Earth and under the satellite. */
function makeDots() {
  const group = new Group();
  group.renderOrder = 1;
  const textures = new Map();
  const texture = (state, selected) => {
    const key = `${state} ${selected}`;
    if (!textures.has(key)) textures.set(key, dotTexture(state, selected));
    return textures.get(key);
  };
  return {
    group,
    set(places) {
      while (group.children.length < places.length) group.add(new Sprite(new SpriteMaterial({ transparent: true, depthTest: false })));
      for (const [i, dot] of group.children.entries()) {
        dot.userData.used = i < places.length;
        if (!dot.userData.used) continue;
        dot.position.copy(above(places[i]));
        dot.material.map = texture(places[i].state, Boolean(places[i].selected));
      }
    },
    /** `pixel` is the size of a pixel on the screen, in units at the distance of the camera. */
    show(camera, pixel) {
      for (const dot of group.children) {
        const seen = Math.min(1, (dot.position.dot(camera.position) - 1) * 4);
        dot.visible = dot.userData.used && seen > 0;
        dot.material.opacity = seen;
        dot.scale.setScalar(DOT * pixel * dot.position.distanceTo(camera.position));
      }
    },
  };
}

/** The view of the camera: a cone with its tip at the origin, one unit long, along the z axis. */
function makeBeam() {
  const geometry = new ConeGeometry(0.028, 1, 32, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2);
  return new Mesh(geometry, new MeshBasicMaterial({ transparent: true, depthWrite: false, side: DoubleSide }));
}

/**
 * A radio signal: a beam between the station and the satellite with pulses that run along it, and rings on the ground.
 * The rings of an uplink spread from the station, and the rings of a downlink close in on it.
 */
function makeSignal(color, rises) {
  const paint = (opacity) => Object.assign(new MeshBasicMaterial({ color, transparent: true, depthWrite: false }), { opacity });
  const beam = new Mesh(new BoxGeometry(0.008, 0.008, 1), paint(0.4));
  const pulses = new InstancedMesh(new SphereGeometry(1, 12, 8), paint(1), PULSES);
  pulses.instanceMatrix.setUsage(DynamicDrawUsage);
  pulses.frustumCulled = false;
  const rings = Array.from({ length: RINGS }, () => new Mesh(new TorusGeometry(1, 0.018, 6, 72), paint(1)));
  const group = new Group().add(beam, pulses, ...rings);
  const one = new Object3D();
  return {
    group,
    /** `beat` is seconds of animation. */
    show({ station, satellite, strength, beat }) {
      group.visible = strength > 0;
      if (!group.visible) return;
      const [from, to] = rises ? [station, satellite] : [satellite, station];
      const aside = to.clone().sub(from).cross(station).normalize().multiplyScalar(ASIDE);
      const [start, end] = [from.clone().add(aside), to.clone().add(aside)];
      beam.position.lerpVectors(start, end, 0.5);
      beam.lookAt(end);
      beam.scale.z = start.distanceTo(end);
      beam.material.opacity = 0.4 * strength;
      pulses.material.opacity = strength;
      for (let i = 0; i < PULSES; i++) {
        const way = (i / PULSES + beat / PULSE_TIME) % 1;
        one.position.lerpVectors(start, end, way);
        one.lookAt(end);
        one.scale.set(0.008, 0.008, 0.012).multiplyScalar(Math.min(1, way * 6, (1 - way) * 6));
        one.updateMatrix();
        pulses.setMatrixAt(i, one.matrix);
      }
      pulses.instanceMatrix.needsUpdate = true;
      for (const [i, ring] of rings.entries()) {
        const way = ((i + (rises ? 0 : 0.5)) / RINGS + beat / RING_TIME) % 1; // half a step apart, so two signals don't share a ring
        const angle = STATION_REACH * RAD * (rises ? way : 1 - way);
        ring.position.copy(station).multiplyScalar(Math.cos(angle));
        ring.lookAt(0, 0, 0);
        ring.scale.setScalar(Math.max(0.001, Math.sin(angle)));
        ring.material.opacity = strength * Math.min(1, way * 4, (1 - way) * 4);
      }
    },
  };
}

/** Returns the globe on a canvas. Throws when the browser has no WebGL. */
export function createGlobe(canvas) {
  ColorManagement.enabled = false; // the colours go to the screen as they are written
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = LinearSRGBColorSpace;
  const camera = new PerspectiveCamera(20, 1, 0.1, 20);
  const scene = new Scene();
  const earth = makeEarth(renderer.capabilities.getMaxAnisotropy());
  const { sun } = earth.material.uniforms;
  const path = makePath();
  const { satellite, setBattery } = makeSatellite();
  const beam = makeBeam();
  const dots = makeDots();
  const spaceStation = makeSpaceStation();
  beam.material.color.set(COLORS.orange);
  const station = above(STATION, 1.004);
  const up = makeSignal(COLORS.uplink, true);
  const down = makeSignal(COLORS.downlink, false);
  const sunlight = new DirectionalLight('#ffffff', 2.2);
  scene.add(earth, makeAir(sun), path, makeStationCircle(), satellite, beam, dots.group, spaceStation.group, up.group, down.group, sunlight, new AmbientLight('#ffffff', 1.9));

  const size = { width: 1, height: 1 };
  let time = 0; // of the last frame
  const ray = new Raycaster();
  const ball = new Sphere(new Vector3(), 1);
  const toScreen = (v) => {
    const p = v.clone().project(camera);
    return [((p.x + 1) / 2) * size.width, ((1 - p.y) / 2) * size.height];
  };

  return {
    /** Fits the globe: `radius` and the middle `x`, `y` are pixels in the stage. */
    resize(width, height, { radius, x, y }) {
      Object.assign(size, { width, height });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setSize(width, height, false);
      const focal = radius / Math.tan(Math.asin(1 / CAMERA_DISTANCE));
      camera.fov = (2 * Math.atan(height / 2 / focal)) / RAD;
      camera.aspect = width / height;
      camera.setViewOffset(width, height, width / 2 - x, height / 2 - y, width, height);
    },

    /** Sets the dots. Each place has a `state`: planned, done, lost or station. */
    setDots: dots.set,

    /** Draws one frame. `work` has what runs: `capture`, `up` and `down`, each with a `strength`, and `capture` with its `place` and how far the satellite has `turned` to it, from 0 to 1. `battery` is in percent. */
    draw(now, view, declination, work, beat, battery) {
      time = now;
      camera.position.copy(above(view, CAMERA_DISTANCE));
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      sun.value.copy(above({ lat: declination, lon: 180 - (now / HOUR) * 15 }));
      sunlight.position.copy(sun.value);
      setPathTime(path, now);

      const here = above(groundPoint(now), ALTITUDE);
      const next = above(groundPoint(now + 5), ALTITUDE);
      satellite.position.copy(here);
      satellite.up.copy(here).normalize();
      satellite.lookAt(next);
      setBattery(battery);

      beam.visible = Boolean(work.capture);
      if (work.capture) {
        const { place, turned } = work.capture;
        const target = place.orbit ? objectAt(place.orbit, now) : above(place, 1.001);
        const down = here.clone().negate().normalize();
        const aim = target.clone().sub(here).normalize();
        satellite.rotateOnWorldAxis(down.clone().cross(aim).normalize(), down.angleTo(aim) * turned);
        beam.position.copy(here);
        beam.lookAt(target);
        beam.scale.set(1, 1, here.distanceTo(target));
        beam.material.opacity = 0.7 * work.capture.strength;
      }
      spaceStation.show(now);
      up.show({ station, satellite: here, strength: work.up?.strength ?? 0, beat });
      down.show({ station, satellite: here, strength: work.down?.strength ?? 0, beat });
      dots.show(camera, (2 * Math.tan((camera.fov * RAD) / 2)) / size.height);
      renderer.render(scene, camera);
    },

    /** Returns where a place or an object is on the screen and how squarely it faces the camera. Below 0 it is out of sight. */
    project({ orbit, ...place }) {
      const point = orbit ? objectAt(orbit, time) : above(place);
      const facing = point.dot(camera.position) - 1;
      if (!orbit || facing > 0) return { at: toScreen(point), facing };
      // An object behind the middle of the Earth still shows beside the edge.
      const past = point.clone().cross(camera.position).length() / point.distanceTo(camera.position) - 1;
      return { at: toScreen(point), facing: past * 20 };
    },

    /** Returns the place under a point on the screen, or null for the sky. */
    unproject(x, y) {
      ray.setFromCamera(new Vector2((x / size.width) * 2 - 1, 1 - (y / size.height) * 2), camera);
      const hit = ray.ray.intersectSphere(ball, new Vector3());
      return hit && placeUnder(hit);
    },
    satelliteAt: () => toScreen(satellite.position),
    stationAt: () => toScreen(station),
  };
}
