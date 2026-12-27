// padplay.js: the game by controller. A highlight moves over whatever can be
// chosen now (people, things and exits; replies; battle commands; menus), and
// pressing it is the same as clicking it. What has to be typed is typed on
// the "Say or do…" sheet, which sends it through the ordinary command line.
// It changes nothing until a controller is used, and steps aside as soon as a
// key or the mouse is. Reading the controller is in gamepad.js.

import { DB, S, R } from './state.js';
import * as UI from './ui.js';
import * as A from './actions.js';
import * as D from './dialogue.js';
import * as P from './parser.js';
import * as Inv from './inventory.js';
import * as Audio from './audio.js';
import { pad, button, buttonName } from './gamepad.js';

const $ = (s) => document.querySelector(s);
const el = UI.el;
let G = null;            // what main.js lends: see initPad
let cur = null;          // the highlighted element
let curScope = null;     // the scope it's in
let inPanel = false;     // on a computer, where the side panel always shows: is the highlight in it?
let guardUntil = 0;      // replies that have only just appeared can't be picked yet
let createDown = false;  // Create went down where it opens the journal: it does as it's let go
let silent = false;      // begun by controller, which browsers don't let start the sound
let seen = false;        // a controller has been used since the page loaded
let cmd = null;          // the "Say or do…" sheet, while it's open
let bar = null, note = null, barHTML = '', noteHTML = '';
const places = new Map();   // scope -> where the highlight was, to come back to

// g: { act-like functions and getters from main.js }
export function initPad(g) {
  G = g;
  bar = el('div', { id: 'padbar', 'aria-hidden': 'true' });
  $('#cmdform').after(bar);
  note = el('p', { id: 'padnote' });
  $('#scr-title').append(note);
  if (!(!/Windows NT/.test(navigator.userAgent) && matchMedia('(pointer: coarse)').matches)) $('#t-tap').textContent = 'Click, or press any button';
  R.padWords = padWords; R.padTip = padTip;
  addEventListener('keydown', e => { if (!G.forReport(e) && e.isTrusted && !['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) away('keyboard'); }, true);
  addEventListener('pointerdown', e => { if (!G.forReport(e) && e.isTrusted) away(e.pointerType === 'touch' ? 'touch' : 'keyboard'); }, true);
  // the first real key or click lets the sound start, if a controller began the game
  for (const ev of ['keydown', 'pointerup']) addEventListener(ev, e => { if (silent && e.isTrusted) { silent = false; Audio.unlock(); } }, true);
  requestAnimationFrame(tick);
}

// Browsers let a key or a click start the sound, but not a controller.
export function soundAllowed() {
  silent = !!R.padOn && !!navigator.userActivation && !navigator.userActivation.hasBeenActive;
  return !silent;
}
export function padState() { return { input: R.input || 'keyboard', controller: pad.connected ? pad.id : null }; }

// ---------------------------------------------------------------- on and off
function take() {
  R.input = 'gamepad'; R.idleSeconds = 0;
  if (document.body.dataset.pad !== pad.family) document.body.dataset.pad = pad.family;
  if (R.padOn) return;
  R.padOn = true; seen = true;
  document.body.classList.add('pad');
  document.body.classList.remove('kb-open');
  $('#cmd').blur();
  words();
  UI.layout();
}
function away(how) {
  R.input = how;
  document.querySelectorAll('.pad-lost').forEach(e => e.remove());
  if (!R.padOn) return;
  R.padOn = false;
  if (cmd) closeCmd();
  mark(null);
  inPanel = false;
  document.body.classList.remove('pad');
  words();
  UI.layout();
}
// The few lines of text that name a way to press things
function words() {
  const on = R.padOn;
  if (on) { $('#t-tap').innerHTML = `${button('bottom')} Begin`; document.querySelector('.card-tap').innerHTML = `${button('bottom')} to continue`; }
  else {
    $('#t-tap').textContent = (!/Windows NT/.test(navigator.userAgent) && matchMedia('(pointer: coarse)').matches) ? 'Tap to begin' : 'Click, or press any button';
    document.querySelector('.card-tap').textContent = UI.tapWords('tap to continue');
  }
  if (R.targeting) A.targetBanner();
}
function padWords(s) {
  return String(s).replace(/Tap an enemy to pick a target, then Attack \(or type [^)]*\)/, `Pick a target with ${buttonName('l1')} and ${buttonName('r1')}, then Attack`)
    .replace(/\b([Tt])ap(s|ped|ping)?\b/g, (m, t, end) => (t === 'T' ? 'Pick' : 'pick') + ({ s: 's', ped: 'ed', ping: 'ing' }[end] || ''));
}
function padTip(id) {
  if (id === 'exit') return 'Exits are in the tray below the story.';
  if (id === 'use') return `Using an item: pick a person, a thing, or a chip. ${button('right')} cancels.`;
  if (id === 'battle') return `Battle! Each command hits the target named on its button. ${button('l1')} and ${button('r1')} change the target.`;
  return null;
}
// Pulled out or out of battery: pause, and say so.
function lost() {
  if (!R.padOn || R.screen !== 'game') return;
  if (cmd) closeCmd();
  if (!G.paused()) G.pause();
  const body = $('.modal.pause .m-body');
  if (body && !body.querySelector('.pad-lost')) body.prepend(el('p', { class: 'pad-lost' }, 'Controller disconnected. Reconnect it, or use the keyboard or mouse.'));
}

// ---------------------------------------------------------------- what can be chosen now
// -> { id (a change of it means a new screen or question), kind, els, scroll }
const shown = (e) => e.getClientRects().length > 0 && !e.disabled;
const all = (sel, root = document) => [...root.querySelectorAll(sel)].filter(shown);
let uid = 0; const ids = new WeakMap();
const idOf = (o) => { if (!ids.has(o)) ids.set(o, ++uid); return ids.get(o); };

function scope() {
  const m = [...document.querySelectorAll('#overlay .m-wrap')].pop();
  if (m) {
    const c = cmd && m.contains(cmd.body);
    return { id: 'modal' + idOf(m) + (c ? cmd.step + cmd.verb : ''), kind: c ? 'cmd' : 'modal', els: all('button:not(.m-x), input', m), scroll: m.querySelector('.m-body') };
  }
  const pop = $('.popover');
  if (pop) return { id: 'pop' + idOf(pop), kind: 'pop', els: all('button', pop) };
  if (R.screen === 'title') return $('#t-tap').hidden ? { id: 'title', kind: 'menu', els: all('#t-menu button') } : { id: 'begin', kind: 'begin', els: [] };
  if (R.screen === 'card') return { id: 'card', kind: 'card', els: [], scroll: $('.card-inner') };
  if (R.screen === 'gameover') return { id: 'over', kind: 'menu', els: all('#scr-gameover button') };
  if (R.screen === 'end') return { id: 'end', kind: 'menu', els: all('#scr-end button') };
  if (R.screen !== 'game') return { id: 'none', kind: 'none', els: [] };
  const desktop = UI.getLayout() === 'desktop';
  if (R.inBattle) {
    const els = all('#buttons .tbtn');
    return { id: 'battle' + (G.battle()?._debug().B?.awaiting || '') + els.length, kind: 'battle', els, scroll: $('#story') };
  }
  if (R.targeting) inPanel = false;
  const onPanel = desktop ? inPanel : UI.panelName !== 'play';
  if (onPanel && !desktop || onPanel && R.mode === 'explore' && !D.choosing()) return { id: 'panel' + UI.panelName, kind: 'panel', els: all('#panel-body button, #panel-body .m-node.travel'), scroll: $('#panel-body') };
  if (D.choosing() || R.mode !== 'explore') {
    const els = all('#buttons .tbtn');
    return { id: 'ask' + els.map(b => b.textContent).join('|'), kind: D.choosing() ? 'ask' : 'told', els, scroll: $('#story') };
  }
  let list = null;   // worked out only when it's needed, not every frame
  return { id: 'room' + S.room + (R.targeting ? ' target' : ''), kind: 'room', get els() { return list ||= [...storyWords(), ...all('#chips .chip, #buttons .tbtn')]; }, scroll: $('#story'), first: $('#chips .chip:not(.chip-bag)') || $('#buttons .tbtn') };
}
// The glowing words on show that still mean something here
function storyWords() {
  if (UI.isTyping()) return [];
  const box = $('#story').getBoundingClientRect(), out = [];
  for (let ln = $('#log').lastElementChild; ln && !ln.classList.contains('ln-head'); ln = ln.previousElementSibling) {
    out.unshift(...all('.kw', ln).filter(k => {
      const r = k.getClientRects()[0], id = k.dataset.id;
      return r.top >= box.top && r.bottom <= box.bottom && (A.thing(id) || A.exits().some(e => e.dir === id || e.to === id) || Inv.count(id, true) > 0 || S.party.some(p => p.id === id));
    }));
  }
  return out;
}

// ---------------------------------------------------------------- the highlight
// Lists are rebuilt all the time, so a place is remembered by what it says.
function placeOf(e, sc) {
  if (!e) return null;
  if (sc.kind === 'battle') return 'b' + e.dataset.idx;
  return [e.tagName, e.dataset.id || e.getAttribute('aria-label') || e.querySelector('.grow')?.textContent || e.closest('label')?.firstChild.textContent + e.textContent].join('|');
}
function mark(e) {
  if (cur && cur !== e) cur.classList.remove('pad-at');
  cur = e;
  e?.classList.add('pad-at');
}
function settle(sc) {
  if (cur && cur.isConnected && shown(cur) && (sc.kind === 'room' || sc.els.includes(cur))) { if (!cur.classList.contains('pad-at')) mark(cur); return; }
  const was = places.get(sc.id);
  const same = (x) => x && placeOf(x, sc) === was.place;
  const e = (was && (same(sc.els[was.index]) && sc.els[was.index] || sc.els.find(same) || sc.els[Math.min(was.index, sc.els.length - 1)])) || (sc.first && sc.els.includes(sc.first) ? sc.first : sc.els[0]) || null;
  mark(e);
  if (e && was) keep(sc, e);
}
function keep(sc, e) { places.set(sc.id, { place: placeOf(e, sc), index: sc.els.indexOf(e) }); }
function goTo(e, sc) {
  mark(e); keep(sc, e);
  e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (sc.els.indexOf(e) === 0 && sc.kind !== 'room' && sc.scroll) sc.scroll.scrollTop = 0;   // the top of a list shows what's above it, too
}
function move(dir, sc) {
  if (!cur) { scrollBy(sc, dir === 'up' ? -60 : dir === 'down' ? 60 : 0); return; }
  if (cur.type === 'range' && (dir === 'left' || dir === 'right')) {
    cur.value = +cur.value + (dir === 'left' ? -5 : 5);
    cur.dispatchEvent(new Event('input')); cur.dispatchEvent(new Event('change'));
    return;
  }
  const a = cur.getClientRects()[0], side = dir === 'left' || dir === 'right', fwd = dir === 'right' || dir === 'down';
  let best = null, least = Infinity;
  for (const e of sc.els) {
    if (e === cur) continue;
    const b = e.getClientRects()[0]; if (!b) continue;
    const [a0, a1, b0, b1] = side ? [a.left, a.right, b.left, b.right] : [a.top, a.bottom, b.top, b.bottom];
    const [c0, c1, d0, d1] = side ? [a.top, a.bottom, b.top, b.bottom] : [a.left, a.right, b.left, b.right];
    if (fwd ? b0 + b1 <= a0 + a1 + 4 : b0 + b1 >= a0 + a1 - 4) continue;
    const ahead = fwd ? b0 - a1 : a0 - b1;
    const off = Math.max(0, d0 - c1, c0 - d1);
    const map = e instanceof SVGElement;
    if (side ? off > 0 && !map : ahead < -8) continue;   // left and right stay in the row
    const cost = Math.max(0, ahead) + off * 2 + Math.abs(d0 + d1 - c0 - c1) * 0.1;
    if (cost < least) { least = cost; best = e; }
  }
  // a long row: the next of its kind (chips off the edge, glowing words on the next line); a keyboard's row goes round
  if (!best && side && cur.matches('.kw, .chip')) best = sc.els.filter(e => e.matches('.kw') === cur.matches('.kw') && e.matches('.chip') === cur.matches('.chip'))[sc.els.indexOf(cur) + (fwd ? 1 : -1)];
  if (!best && side && cur.matches('.pc-key')) { const row = [...cur.parentElement.children]; best = row[fwd ? 0 : row.length - 1]; }
  if (best && sc.els.includes(best)) goTo(best, sc);
  else if (!side) scrollBy(sc, fwd ? 60 : -60);
}
function press(e, sc) {
  if (!e) return;
  keep(sc, e);
  if (e.type === 'range') return;
  if (e instanceof SVGElement) e.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  else e.click();
}
function scrollBy(sc, d) { if (sc.scroll && d) sc.scroll.scrollTop += d; }

// ---------------------------------------------------------------- each frame
let lastMs = 0;
function tick(ms) {
  requestAnimationFrame(tick);
  const dt = Math.min(50, ms - lastMs); lastMs = ms;
  const ev = pad.poll(ms);
  if (ev.lost) lost();
  if (G.reportOpen() || !R.padOn || ev.lost) createDown = false;
  if (G.reportOpen()) {   // "Report a bug" reads the controller itself (but not one without the standard layout: ○ still closes it there)
    if (!pad.standard && ev.pressed.includes(1)) window.gameReport.close();
    return;
  }
  if (ev.used) { take(); document.querySelectorAll('.pad-lost').forEach(e => e.remove()); }
  if (!R.padOn) return;
  const sc = scope();
  if (sc.id !== curScope) {
    curScope = sc.id;
    pad.waitLetGo = true;                            // a menu that opens while the stick is held waits for it
    guardUntil = sc.kind === 'ask' ? ms + 300 : 0;   // and replies, for a thumb still hurrying the story along
    mark(null);
  }
  settle(sc);
  if (ev.dir && !pad.waitLetGo) move(ev.dir, sc);
  else if (ev.pressed.length) pressed(ev.pressed[0], sc, ms);
  // Create: a tap is the journal, as it's let go; a hold opens "Report a bug" (vendor/report.js).
  if (createDown && !pad.held[8]) { createDown = false; journal(scope()); }
  if (ev.scroll) scrollBy(sc, ev.scroll * dt * 0.8);
  hints(ev.pressed.length ? scope() : sc);
}

function pressed(i, sc, ms) {
  const k = sc.kind;
  if (k === 'begin') { if (i < 4 || i === 9) G.begin(); return; }
  if (k === 'card') { if (i === 0 || i === 9) $('#scr-card').click(); return; }
  if (i === 6 || i === 7) { scrollBy(sc, (i === 6 ? -0.8 : 0.8) * (sc.scroll?.clientHeight || 0)); return; }
  if (k === 'cmd') { cmdPressed(i, sc); return; }
  if (k === 'modal') {
    if (i === 0) press(cur, sc);
    else if (i === 1 || i === 9 && G.paused()) UI.closeTopModal();
    return;
  }
  if (k === 'pop') { if (i === 0) press(cur, sc); else if (i === 1 || i === 9) G.closePopover(); return; }
  if (k === 'menu') { if (i === 0) press(cur, sc); return; }
  if (R.screen !== 'game') return;
  if (i === 9) { G.pause(); return; }
  if (UI.isTyping() && (i === 0 || i === 1)) { UI.skip(); return; }
  const toast = [...document.querySelectorAll('.toast:not(.out) .toast-act')].pop();
  if (i === 3 && toast) { toast.click(); return; }
  if (k === 'battle') {
    if (i === 0) press(cur, sc);
    else if (i === 1) $('#buttons .tbtn.cancel')?.click();
    else { const key = { 2: 'r', 3: 'a', 4: 'ArrowLeft', 5: 'ArrowRight' }[i]; if (key) G.battle()?.onKey({ key }); }
    return;
  }
  if (i === 0) { if (ms >= guardUntil) press(cur, sc); return; }
  if (k === 'ask' || k === 'told') { if (i === 1) $('#buttons .tbtn.cancel')?.click(); return; }
  if (i === 1) { if (R.targeting) A.cancelTargeting(); else if (k === 'panel') panel('play'); return; }
  if (i === 4 || i === 5) {
    const names = ['play', 'items', 'party', 'journal', 'map'];
    const at = k === 'panel' ? names.indexOf(UI.panelName) : 0;
    panel(names[(at + (i === 4 ? -1 : 1) + names.length) % names.length]);
  } else if (i === 8) createDown = true;   // see tick
  else if (i === 3 && !R.acting) { if (R.targeting) A.cancelTargeting(); G.bag(); }
  else if (i === 2 && !R.acting && !UI.isTyping()) openCmd();
}
function journal(sc) { if (sc.kind === 'room' || sc.kind === 'panel') panel(sc.kind === 'panel' && UI.panelName === 'journal' ? 'play' : 'journal'); }
function panel(name) {
  Audio.sfx('tap');
  if (R.targeting) A.cancelTargeting();
  inPanel = name !== 'play';
  if (inPanel || UI.getLayout() !== 'desktop') UI.setPanel(name);
  UI.layout();
}

// ---------------------------------------------------------------- which button does what
const hint = (pos, what) => `<span class="ph">${[].concat(pos).map(button).join('')} ${what}</span>`;
function hints(sc) {
  let h = '';
  if (R.screen === 'title') {
    const n = [silent ? 'For sound, click or press a key once.' : '', pad.standard ? '' : 'Controllers work best in Chrome or Edge.'].filter(Boolean).join(' ');
    if (n !== noteHTML) { noteHTML = n; note.textContent = n; }
    return;
  }
  if (['modal', 'cmd', 'pop'].includes(sc.kind)) return;   // the bar is behind them
  const L1R1 = ['l1', 'r1'];
  if (sc.kind === 'battle') h = hint('bottom', 'Choose') + hint(L1R1, 'Target') + hint('left', 'Repeat') + hint('top', 'Auto') + hint('options', 'Menu');
  else if (sc.kind === 'told' || (sc.kind === 'room' || sc.kind === 'ask') && UI.isTyping()) h = hint('bottom', 'Continue') + hint('rstick', 'Scroll') + hint('options', 'Menu');
  else if (sc.kind === 'ask') h = hint('bottom', 'Choose') + (document.querySelector('#buttons .tbtn.cancel') ? hint('right', 'Back') : '') + hint('rstick', 'Scroll') + hint('options', 'Menu');
  else if (sc.kind === 'panel') h = hint('bottom', 'Choose') + hint('right', 'Back') + hint(L1R1, 'Pages') + hint('rstick', 'Scroll');
  else if (R.targeting) h = hint('bottom', 'Use it on this') + hint('right', 'Cancel');
  else h = hint('bottom', 'Choose') + hint('left', 'Say or do…') + hint('top', 'Bag') + hint(L1R1, 'Items, Party…') + hint('rstick', 'Scroll') + hint('options', 'Menu');
  if (h !== barHTML) { barHTML = h; bar.innerHTML = h; }
}

// The controller's card in "How to play", once one has been used.
export function howToCard() {
  if (!seen) return null;
  const line = (pos, what) => `<span class="ph">${[].concat(pos).map(button).join('')} ${what}</span>`;
  return el('div', { class: 'how how-pad' }, el('div', {}, el('b', {}, 'Controller'),
    el('div', { html: '<p>The left stick or d-pad moves the highlight.</p><p class="how-btns">' + [
      line('bottom', 'choose, or hurry the story along'), line('right', 'back, or cancel'), line('left', 'say or do anything: build a command, or spell one out'),
      line('top', 'bag (in battle: Auto)'), line(['l1', 'r1'], 'Items, Party, Journal, Map (in battle: change target)'),
      line('rstick', 'scroll the story'), line('create', 'Journal'), ...(G.canReport() ? [line('create', 'held: report a bug')] : []), line('options', 'pause')].join('') + '</p>'
      + (pad.standard ? '' : '<p>Controllers work best in Chrome or Edge.</p>') })));
}

// ---------------------------------------------------------------- "Say or do…": the command line
// A command from everyday verbs and what's in plain sight (the same things the
// chips, exits and bag already show), or spelled out letter by letter. It never
// lists a word the player has to think of: the likes of a password or a shout
// are theirs to come up with and spell.
const VERBS = [['look', 'Look at'], ['talk', 'Talk to'], ['take', 'Take'], ['use', 'Use'], ['give', 'Give'], ['combine', 'Combine'], ['hit', 'Hit'], ['go', 'Go'], ['say', 'Say…'], ['', 'Something else…']];
const SAY = { look: 'look', talk: 'talk to', take: 'take', use: 'use', give: 'give', combine: 'combine', hit: 'hit', go: 'go' };
const JOIN = { use: 'on', give: 'to', combine: 'with' };
const ROWS = ["qwertyuiop", "asdfghjkl'", 'zxcvbnm-'];
const JOINERS = /\b(on|with|in|into|at|to|onto|from|over|and|for|about)\b/;

function openCmd() {
  if (R.screen !== 'game' || R.mode !== 'explore' || R.inBattle || D.choosing() || UI.modalOpen()) return;
  if (R.targeting) A.cancelTargeting();
  Audio.sfx('tap');
  cmd = { step: 'verb', verb: '', first: null, text: '', body: null, close: null };
  const m = UI.openModal({ title: 'Say or do…', cls: 'padcmd', sheet: true, onClose: () => { cmd = null; } });
  cmd.body = m.body; cmd.close = m.close;
  drawCmd();
}
function closeCmd(silently) { const c = cmd; cmd = null; c?.close(silently); }
function sendCmd(text) {
  if (!text.trim()) return;
  closeCmd(true);
  $('#cmd').value = text;
  $('#cmdform').requestSubmit();
}
function setCmd(o) { Object.assign(cmd, o); drawCmd(); }

const thingsHere = () => A.things().filter(t => t.chip !== false).map(t => ({ type: 'thing', id: t.id, label: t.name, names: t.names, npc: t.kind === 'npc' }));
const friends = () => S.party.filter(p => !p.frozen && p.id !== 'kord').map(p => ({ type: 'member', id: p.id, label: DB.members[p.id]?.name || p.id, names: DB.members[p.id]?.names || [], npc: true }));
// (weapons, armor and charms after the rest)
const gear = (e) => ['weapon', 'armor', 'charm'].includes(e.it?.kind);
const carried = () => { const had = new Set(); return Inv.list('all', 'newest').sort((a, b) => gear(a) - gear(b)).filter(e => !had.has(e.id) && had.add(e.id)).map(e => ({ type: e.companion ? 'member' : 'item', id: e.id, label: Inv.itemName(e.id), names: [DB.members[e.id]?.name, ...(DB.items[e.id]?.names || []), ...(DB.itemNames[e.id] || [])] })); };
// the words to send for it: ones the command line takes to mean this and nothing else
function wordsFor(x, want) {
  const ok = (w, prefer) => { if (!w || JOINERS.test(w.toLowerCase())) return false; const l = P.resolve(w, prefer); return l.length === 1 && l[0].id === x.id && l[0].type === x.type; };
  const tries = [x.label, ...(x.names || [])];
  return tries.find(w => ok(w)) || tries.find(w => ok(w, want)) || x.label;
}

function choices() {
  const { verb, step, first } = cmd;
  if (step === 'verb') return VERBS.map(([v, label]) => ({ label, go: () => v === 'say' ? setCmd({ step: 'letters', text: 'say ' }) : v === '' ? setCmd({ step: 'letters', text: '' }) : setCmd({ step: 'first', verb: v, first: null }) }));
  if (step === 'first') {
    if (verb === 'go') return A.exits().map(ex => ({ label: ex.label, go: () => sendCmd('go ' + (A.exits().filter(e => e.dir === ex.dir).length === 1 ? { n: 'north', s: 'south', e: 'east', w: 'west', u: 'up', d: 'down' }[ex.dir] || ex.dir : ex.label)) }));
    const list = { look: () => [...thingsHere(), ...friends(), ...carried()], talk: () => [...thingsHere().sort((a, b) => b.npc - a.npc), ...friends()], take: thingsHere, hit: thingsHere, use: () => [...carried(), ...thingsHere()], give: carried, combine: () => carried().filter(x => x.type === 'item') }[verb]();
    const had = new Set();
    const out = list.filter(x => !had.has(x.type + x.id) && had.add(x.type + x.id)).filter(x => !(x.type === 'member' && had.has('thing' + x.id))).map(x => ({ label: x.label, go: () => {
      const w = wordsFor(x, verb === 'use' ? ['item', 'member', 'thing'] : verb === 'give' || verb === 'combine' ? ['item'] : ['thing', 'member', 'item']);
      if (JOIN[verb] && x.type !== 'thing') setCmd({ step: 'second', first: { x, w } });
      else sendCmd(`${SAY[verb]} ${w}`);
    } }));
    return verb === 'look' ? [{ label: 'Everything here', go: () => sendCmd('look') }, ...out] : out;
  }
  const list = verb === 'combine' ? carried().filter(x => x.type === 'item') : verb === 'give' ? [...thingsHere().filter(x => x.npc), ...friends()] : [...thingsHere(), ...friends()];
  const out = list.filter(x => x.id !== first.x.id).map(x => ({ label: x.label, go: () => sendCmd(`${SAY[verb]} ${first.w} ${JOIN[verb]} ${wordsFor(x, verb === 'combine' ? ['item'] : ['thing', 'member', 'item'])}`) }));
  return verb === 'use' && first.x.type === 'item' ? [{ label: 'Just use it', go: () => sendCmd('use ' + first.w) }, ...out] : out;
}
function soFar() {
  const { step, verb, first, text } = cmd;
  return step === 'letters' ? text : step === 'verb' ? '' : step === 'first' ? SAY[verb] + ' ' : `${SAY[verb]} ${first.w} ${JOIN[verb]} `;
}
function drawCmd() {
  const b = cmd.body, letters = cmd.step === 'letters';
  const line = el('div', { class: 'pc-line' }, el('span', { class: 'prompt' }, '›'), el('span', { class: 'pc-text' }, soFar(), el('i', { class: 'pc-caret' })));
  const type = (c) => setCmd({ text: cmd.text + c });
  let grid;
  if (letters) {
    grid = el('div', { class: 'pc-keys' }, ROWS.map(r => el('div', { class: 'pc-row' }, [...r].map(c => el('button', { class: 'pc-key', onclick: () => type(c), 'aria-label': c }, c)))),
      el('div', { class: 'pc-row' }, el('button', { class: 'pc-key pc-wide', onclick: () => type(' ') }, 'space'), el('button', { class: 'pc-key pc-wide', onclick: () => setCmd({ text: cmd.text.slice(0, -1) }) }, 'delete'), el('button', { class: 'pc-key pc-wide pc-send', onclick: () => sendCmd(cmd.text) }, 'send')));
  } else {
    const list = choices();
    grid = list.length ? el('div', { class: 'pc-words' }, list.map(c => el('button', { class: 'tbtn pc-word', onclick: () => { Audio.sfx('tap'); c.go(); } }, c.label))) : el('p', { class: 'muted' }, 'Nothing here for that.');
  }
  const help = el('div', { class: 'pc-help', html: letters
    ? hint('bottom', 'Letter') + hint('left', 'Delete') + hint('top', 'Space') + hint('options', 'Send') + hint(['l1', 'r1'], 'Words')
    : hint('bottom', 'Choose') + hint('right', 'Back') + hint(['l1', 'r1'], 'Letters') });
  b.replaceChildren(line, grid, help);
}
function cmdPressed(i, sc) {
  const letters = cmd.step === 'letters';
  if (i === 0) press(cur, sc);
  else if (i === 4 || i === 5) letters ? setCmd({ step: 'verb', verb: '', first: null, text: '' }) : setCmd({ step: 'letters', text: soFar() });
  else if (i === 1) {
    if (cmd.step === 'verb') closeCmd();
    else if (cmd.step === 'second') setCmd({ step: 'first', first: null });
    else { Audio.sfx('back'); setCmd({ step: 'verb', verb: '', first: null, text: '' }); }
  } else if (letters && i === 2) setCmd({ text: cmd.text.slice(0, -1) });
  else if (letters && i === 3) setCmd({ text: cmd.text + ' ' });
  else if (letters && i === 9) sendCmd(cmd.text);
  else if (i === 9) closeCmd();
}
