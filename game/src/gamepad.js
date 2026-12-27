// gamepad.js: reading a controller, and the names and shapes of its buttons.
// What each button does is in padplay.js.

// Standard layout: 0 bottom face button (✕ / A), 1 right (○ / B), 2 left (□ / X), 3 top (△ / Y),
// 4 to 7 L1 R1 L2 R2, 8 Create / View, 9 Options / Menu, 12 to 15 the d-pad.
const DPAD = { 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
const DEAD = 0.25;                       // the scrolling stick: nothing below this
const PUSH = 0.5, LET_GO = 0.35;         // the choosing stick: how far counts as a push, and as let go
const REPEAT_WAIT = 350, REPEAT = 120;   // ms, with a direction held

function stickDir(x, y, was) {
  const ax = Math.abs(x), ay = Math.abs(y), len = Math.hypot(x, y);
  if (len < (was ? LET_GO : PUSH)) return null;
  const d = ax > ay ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
  // near a diagonal, keep the direction already pushed, so one push is one move
  if (was && d !== was && (len < PUSH || Math.max(ax, ay) < 1.7 * Math.min(ax, ay))) return was;
  return d;
}

// The controller in use: the last one with a button down or a stick moved (some
// computers list one controller twice, and the first copy never changes).
let padIndex = null;
const lastAxes = {};
function activePad() {
  let pads = [];
  try { pads = [...(navigator.getGamepads?.() || [])].filter((p) => p?.connected); } catch { /* not allowed here */ }
  // A stick counts when it moves, not where it rests (one can rest off-center).
  const used = pads.find((p) => p.buttons.some((b) => b.pressed)
    || p.axes.some((a, i) => Math.abs(a - (lastAxes[p.index]?.[i] ?? a)) > 0.5));
  for (const p of pads) if (!lastAxes[p.index] || p === used) lastAxes[p.index] = [...p.axes];
  if (used) padIndex = used.index;
  return pads.find((p) => p.index === padIndex) || pads[0] || null;
}

export const pad = {
  id: '', family: 'xbox', standard: true, connected: false,
  held: [], stick: null, nextRepeat: 0,
  waitLetGo: false,   // ignore the stick and d-pad until they are let go (a menu just opened)

  setId(id) {
    this.id = id;
    // Xbox first: "Xbox Wireless Controller" also has PlayStation's "wireless controller" in it.
    this.family = /045e|xbox|xinput/i.test(id) ? 'xbox'
      : /057e|pro controller|joy-con/i.test(id) ? 'nintendo'
      : /054c|dualsense|dualshock|playstation|wireless controller/i.test(id) ? 'ps' : 'xbox';
  },

  // Once a frame. What's new: the buttons pressed, the direction to move the
  // highlight, how far to scroll, whether it was used, and whether it has just gone.
  poll(ms) {
    const out = { pressed: [], dir: null, scroll: 0, used: false, lost: false };
    const p = activePad();
    if (!p) {
      out.lost = this.connected;
      this.connected = false; this.held = []; this.stick = null;
      return out;
    }
    const fresh = !this.connected;
    this.connected = true;
    if (p.id !== this.id) this.setId(p.id);
    this.standard = p.mapping === 'standard';
    const held = Array.from(p.buttons, b => b.pressed);
    const stick = stickDir(p.axes[0] || 0, p.axes[1] || 0, fresh ? null : this.stick);
    const ry = p.axes[3] || 0;
    const down = DPAD[[12, 13, 14, 15].find(i => held[i])] || stick;
    if (!down) this.waitLetGo = false;
    if (fresh) {
      // The press that shows the browser a controller only says "I'm here": it presses nothing.
      out.used = held.some(Boolean);
      this.waitLetGo = !!down;
    } else {
      let dir = null;
      held.forEach((h, i) => {
        if (!h || this.held[i]) return;
        out.used = true;
        if (DPAD[i]) dir = DPAD[i]; else out.pressed.push(i);
      });
      if (!dir && stick && stick !== this.stick) dir = stick;
      if (dir) this.nextRepeat = ms + REPEAT_WAIT;
      else if (down && ms >= this.nextRepeat) { dir = down; this.nextRepeat = ms + REPEAT; }
      if (Math.abs(ry) > DEAD) out.scroll = (Math.abs(ry) - DEAD) / (1 - DEAD) * Math.sign(ry);
      if (dir || out.scroll) out.used = true;
      if (!this.waitLetGo) out.dir = dir;
    }
    this.held = held; this.stick = stick;
    return out;
  },
};

// ---------------------------------------------------------------- button names and shapes
const NAMES = {
  ps: { l1: 'L1', r1: 'R1', l2: 'L2', r2: 'R2', options: 'Options', create: 'Create' },
  xbox: { bottom: 'A', right: 'B', left: 'X', top: 'Y', l1: 'LB', r1: 'RB', l2: 'LT', r2: 'RT', options: 'Menu', create: 'View' },
  nintendo: { bottom: 'B', right: 'A', left: 'Y', top: 'X', l1: 'L', r1: 'R', l2: 'ZL', r2: 'ZR', options: '+', create: '−' },
};
// PlayStation's symbols are drawn as shapes: fonts often lack them.
const SHAPE = {
  bottom: '<path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/>',
  right: '<circle cx="12" cy="12" r="7.5"/>',
  left: '<rect x="5.5" y="5.5" width="13" height="13"/>',
  top: '<path d="M12 4.5l8 14H4z"/>',
};
const SAID = { bottom: 'Cross', right: 'Circle', left: 'Square', top: 'Triangle' };

// One button as HTML, to sit among words.
export function button(pos) {
  if (pos === 'rstick') return '<span class="pb pb-word">R stick</span>';
  const name = NAMES[pad.family][pos];
  return name ? `<span class="pb${name.length > 1 ? ' pb-word' : ''}">${name}</span>`
    : `<span class="pb" role="img" aria-label="${SAID[pos]}"><svg viewBox="0 0 24 24" aria-hidden="true">${SHAPE[pos]}</svg></span>`;
}
export const buttonName = (pos) => NAMES[pad.family][pos] || SAID[pos];
