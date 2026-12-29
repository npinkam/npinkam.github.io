// The names on the globe are HTML, so the text stays sharp and each request is a button.

const HEIGHT = 26;
const ROOM = 10; // free pixels around a name before it is bright again, or to the edge where it starts to fade
const DIM = 0.4; // the opacity of a name with something in its way
const SIDES = [
  (w) => [12, -13], (w) => [-12 - w, -13], (w) => [-w / 2, -38], (w) => [-w / 2, 12], (w) => [8, 10], (w) => [8, -36],
];
const OBJECT_SIDES = [(w) => [-w / 2, 28]]; // below the drawing, which is larger than a dot
const sidesOf = ({ place }) => (place.orbit ? OBJECT_SIDES : SIDES);

export function createLabels(container, onSelect) {
  const items = new Map();

  function make(place) {
    const pin = document.createElement(place.station ? 'span' : 'button');
    pin.innerHTML = '<b></b>';
    if (!place.station) pin.addEventListener('click', () => onSelect(place.id));
    container.append(pin);
    const item = { pin, label: pin.lastChild, side: null, dim: false };
    items.set(place.key, item);
    return item;
  }

  return {
    /** Sets the texts. Each place has `key`, `text` and `kind`, with the most important place first. */
    set(places) {
      const keys = new Set(places.map((p) => p.key));
      for (const [key, item] of items) if (!keys.has(key)) { item.pin.remove(); items.delete(key); }
      for (const place of places) {
        const item = items.get(place.key) ?? make(place);
        item.place = place;
        item.pin.className = `place ${place.kind}`;
        if (item.label.textContent !== place.text) {
          item.label.textContent = place.text;
          item.width = 0;
        }
      }
      for (const item of items.values()) item.width ||= item.label.offsetWidth;
      this.order = places.map((p) => items.get(p.key));
    },

    /**
     * Moves the names to where the places are. A name keeps its side for as long as its place is in sight,
     * and turns dim while something is in its way. The selected name stays bright.
     * A name fades out before an edge of the globe's canvas cuts it.
     */
    move(project, size, blocked) {
      const shown = [];
      for (const item of this.order) {
        const { at: [x, y], facing } = project(item.place);
        const reach = item.width + 20; // a name slides out of the canvas after its place
        const near = x > -reach && x < size.width + reach && y > -50 && y < size.height + 50;
        const seen = near ? Math.min(1, Math.max(0, facing * 4)) : 0;
        item.pin.style.opacity = seen;
        item.pin.style.visibility = seen > 0.1 ? '' : 'hidden';
        if (seen > 0.1) shown.push({ item, x, y });
        else item.side = null;
      }
      const taken = [...blocked.map((box) => ({ box })), ...shown.map(({ item, x, y }) => ({ item, box: [x - 9, y - 9, x + 9, y + 9] }))];
      const inView = (box) => box[0] > ROOM && box[1] > ROOM && box[2] < size.width - ROOM && box[3] < size.height - ROOM;
      const free = (item, box, room) => !taken.some(({ item: owner, box: b }) => owner !== item
        && box[0] - room < b[2] && b[0] < box[2] + room && box[1] - room < b[3] && b[1] < box[3] + room);
      for (const { item, x, y } of shown) {
        item.pin.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        const boxes = sidesOf(item).map((side) => {
          const [left, top] = side(item.width);
          return [x + left, y + top, x + left + item.width, y + top + HEIGHT];
        });
        if (item.side === null) {
          const visible = boxes.filter(inView);
          const best = visible.find((box) => free(item, box, ROOM)) ?? visible.find((box) => free(item, box, 0)) ?? visible.at(-1);
          item.label.style.visibility = best ? '' : 'hidden';
          if (!best) continue;
          item.side = boxes.indexOf(best);
          item.dim = false;
          const [left, top] = sidesOf(item)[item.side](item.width);
          item.label.style.transform = `translate(${left}px, ${top}px)`;
        }
        const box = boxes[item.side];
        item.dim = !item.place.selected && !free(item, box, item.dim ? ROOM : 0);
        const edge = Math.min(box[0], box[1], size.width - box[2], size.height - box[3]); // pixels to the nearest edge
        item.label.style.opacity = (item.dim ? DIM : 1) * Math.max(0, Math.min(1, edge / ROOM));
        if (!item.dim) taken.push({ item, box });
      }
    },
  };
}
