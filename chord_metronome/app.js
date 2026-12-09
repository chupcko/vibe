'use strict';

// Chord Metronome: clicks every beat and highlights the chord of that beat.
// Each song line is one row; cells split the row and hold the beats.

const MIN_TEMPO = 30;
const MAX_TEMPO = 240;

const state = {
  bars: [],
  tree: [],
  rowStart: [],
  uidLastEnd: {},
  uidOcc: {},
  maxCells: 4,
  songTitle: '',
  beatsPerBar: 4,
  timeLabel: '4/4',
  tempo: 120,
  loop: false,
  playing: false,
  position: 0,
  countinOn: false,
  parsed: null,
  audioCtx: null,
  timerId: 0,
  rafId: 0,
  nextTime: 0,
  ending: false,
  beatTimes: [],
  stopPoint: null,
  epoch: 0,
};

const barsEl = document.getElementById('bars');
const playStopBtn = document.getElementById('playStop');
const tempoInput = document.getElementById('tempo');
const tempoSlider = document.getElementById('tempoSlider');
const songTitleEl = document.getElementById('songTitle');
const songListEl = document.getElementById('songList');
const timeSigView = document.getElementById('timeSigView');
const loopCheckbox = document.getElementById('loop');
const countinCheckbox = document.getElementById('countin');
const songSearch = document.getElementById('songSearch');
const songText = document.getElementById('songText');

function filterSongs() {
  const q = songSearch.value.trim().toLowerCase();
  songListEl.querySelectorAll('.song-link').forEach((b) => {
    b.hidden = q !== '' && (b.textContent || '').toLowerCase().indexOf(q) < 0;
  });
}

function clampTempo(value) {
  if (Number.isNaN(value)) return state.tempo;
  return Math.min(MAX_TEMPO, Math.max(MIN_TEMPO, Math.round(value)));
}

// Rows hold as many bars as their line has; each bar holds its row's beats.
function totalBeats() {
  let total = 0;
  for (const row of state.bars) total += row.cells.length * row.n;
  return total;
}

let uidCounter = 0;

// Parses raw lines into a tree: labels, settings, data rows and nested loops.
// "{" opens a block, "}" optionally followed by a repeat count closes it.
// Reads "3+2+2/8" into beat groups: 7 beats with group starts on 0, 3, 5.
function parseMeter(text) {
  const m = text.match(/^([\d\s+]+)\s*\/\s*(\d+)\s*$/);
  if (!m) return null;
  const groups = m[1].split('+').map((s) => parseInt(s.trim(), 10)).filter((v) => v >= 1);
  const y = Math.max(1, parseInt(m[2], 10));
  if (groups.length === 0) return null;
  return { groups, y, n: groups.reduce((a, b) => a + b, 0) };
}

function meterLabel(m) {
  return ((m.groups && m.groups.length > 0 ? m.groups : [m.n]).join('+')) + '/' + m.y;
}

// Accent level of a beat: 2 is the big accent on the bar start, 1 is the
// small accent on later group starts, 0 is a plain click.
function accentLevel(index, iloc, irow) {
  const beatInCell = index - (iloc.rowStart + iloc.col * irow.n);
  if (beatInCell === 0) return 2;
  let acc = 0;
  for (const g of (irow.groups || [irow.n])) {
    acc += g;
    if (beatInCell === acc) return 1;
    if (beatInCell < acc) return 0;
  }
  return 0;
}

function parseLevel(lines, i) {
  const nodes = [];
  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.startsWith('{')) {
      const inner = parseLevel(lines, i + 1);
      nodes.push({ kind: 'loop', uid: 'L' + (uidCounter++), count: inner.count, children: inner.nodes });
      i = inner.nextI;
      continue;
    }
    if (line.startsWith('}')) {
      const m = line.match(/^}\s*(\d+)/);
      return { nodes, nextI: i + 1, count: m ? Math.max(1, parseInt(m[1], 10)) : 1 };
    }
    if (line === '') { i++; continue; }
    const tempoMatch = line.match(/^tempo\s*=\s*(\d+(?:\.\d+)?)/i);
    if (tempoMatch) {
      nodes.push({ kind: 'tempo', value: clampTempo(Number(tempoMatch[1])) });
      i++;
      continue;
    }
    const timeMatch = line.match(/^time\s*=\s*(.+?)\s*$/i);
    if (timeMatch) {
      const meter = parseMeter(timeMatch[1]);
      if (meter) {
        nodes.push({ kind: 'time', n: meter.n, y: meter.y, groups: meter.groups });
        i++;
        continue;
      }
    }
    if (line.startsWith(':')) {
      const text = line.slice(1).trim();
      if (text !== '') nodes.push({ kind: 'label', text });
      i++;
      continue;
    }
    if (line.startsWith('#')) {
      nodes.push({ kind: 'title', text: line.slice(1).trim() });
      i++;
      continue;
    }
    if (line.startsWith('$')) {
      nodes.push({ kind: 'settings', text: line.slice(1) });
      i++;
      continue;
    }
    if (line.startsWith('@')) {
      nodes.push({ kind: 'header', text: line.slice(1) });
      i++;
      continue;
    }
    nodes.push({ kind: 'rowline', text: line, uid: 'R' + (uidCounter++) });
    i++;
  }
  return { nodes, nextI: i, count: 1 };
}

// Reads "key = value" pairs from a "$" settings line into the current values.
function applySettings(text, cur) {
  const pair = /(\w+)\s*=\s*([^\s]+)/g;
  let m;
  while ((m = pair.exec(text)) !== null) {
    const key = m[1].toLowerCase();
    if (key === 'tempo') {
      cur.tempo = clampTempo(Number(m[2]));
      cur.tempoChanged = true;
    } else if (key === 'time') {
      const meter = parseMeter(m[2]);
      if (meter) {
        cur.n = meter.n;
        cur.y = meter.y;
        cur.groups = meter.groups;
      }
    }
  }
}

// Reads "key = value" pairs from an "@" header line. Header lines only
// count before the first row; anything later in the file is ignored.
function applyHeader(text, cur) {
  const pair = /(\w+)\s*=\s*([^\s]+)/g;
  let m;
  while ((m = pair.exec(text)) !== null) {
    const key = m[1].toLowerCase();
    if (key === 'countin') {
      cur.countin = Math.max(0, parseInt(m[2], 10) || 0);
    } else if (key === 'loop') {
      if (/^(true|1|on|yes)$/i.test(m[2])) cur.loop = true;
      else if (/^(false|0|off|no)$/i.test(m[2])) cur.loop = false;
    }
  }
}

// Walks the tree, applying settings to following rows and expanding loops
// into one flat list where each entry knows its loop stack.
function expandTree(tree, cur, loopStack, flatOut) {
  for (const node of tree) {
    if (node.kind === 'label') continue;
    if (node.kind === 'title') {
      if (cur.title === null) cur.title = node.text;
      continue;
    }
    if (node.kind === 'tempo') {
      cur.tempo = node.value;
      cur.tempoChanged = true;
      continue;
    }
    if (node.kind === 'time') {
      cur.n = node.n;
      cur.y = node.y;
      cur.groups = node.groups;
      continue;
    }
    if (node.kind === 'settings') {
      applySettings(node.text, cur);
      continue;
    }
    if (node.kind === 'header') {
      if (flatOut.length === 0) applyHeader(node.text, cur);
      continue;
    }
    if (node.kind === 'rowline') {
      const cells = node.text.split('|').map((s) => s.trim());
      if (cells.every((c) => c === '')) continue;
      node.n = cur.n;
      node.y = cur.y;
      node.groups = cur.groups;
      flatOut.push({
        cells,
        n: cur.n,
        y: cur.y,
        groups: cur.groups,
        tempo: cur.tempo,
        tempoChange: cur.tempoChanged,
        uid: node.uid,
        loops: loopStack.map((l) => ({ uid: l.uid, rep: l.rep, count: l.count })),
      });
      cur.tempoChanged = false;
      continue;
    }
    if (node.kind === 'loop') {
      for (let r = 0; r < node.count; r++) {
        expandTree(node.children, cur, [...loopStack, { uid: node.uid, rep: r, count: node.count }], flatOut);
      }
      continue;
    }
  }
}

// Parses the song file format:
//   @ countin = 1
//   @ loop = false
//   tempo = 100
//   time = 4/4
//   : Intro
//   $ tempo = 110
//   Dm D7 | Am | A7 | Gm
//   {
//     Am | G | F | E
//   } 3
// Each data line is one row; "|" splits the row into bars (cells).
// A row shows exactly as many bars as the line has. Each bar holds as many
// beats as the numbers before the `/` add up to. Chords inside a bar are
// separated by spaces and split the bar's beats equally; `(Dm)2` holds Dm
// for two beats. ":" starts a section label, "$" sets tempo/time for
// following rows, "{ ... } N" repeats its rows N times. `time = 3+2+2/8`
// groups the beats 3+2+2 with a small accent on each group start.
// "@" lines only count before the first row: `countin` adds that many
// count-in bars before the song, `loop` turns looping on or off.
function parseSong(text) {
  uidCounter = 0;
  const tree = parseLevel(text.split('\n'), 0).nodes;
  const cur = { tempo: 120, n: state.beatsPerBar, y: 4, tempoChanged: false, title: null, countin: 0, loop: null, groups: [state.beatsPerBar] };
  const flat = [];
  expandTree(tree, cur, [], flat);
  // A "@ countin = N" header generates what ": Count-in" followed by N
  // empty bars would: one label plus one empty bar per count-in bar.
  let ci = null;
  if (cur.countin > 0) {
    const firstN = flat.length > 0 ? flat[0].n : state.beatsPerBar;
    const firstY = flat.length > 0 ? flat[0].y : 4;
    const firstGroups = flat.length > 0 && flat[0].groups ? flat[0].groups : [firstN];
    const firstTempo = flat.length > 0 ? flat[0].tempo : cur.tempo;
    const ciTree = [{ kind: 'label', text: 'Count-in' }];
    const ciBars = [];
    for (let k = 0; k < cur.countin; k++) {
      const uid = 'CI' + k;
      ciTree.push({ kind: 'rowline', text: '', uid, n: firstN, y: firstY, groups: firstGroups });
      ciBars.push({ cells: [''], n: firstN, y: firstY, groups: firstGroups, tempo: firstTempo, tempoChange: false, uid, loops: [] });
    }
    ci = { tree: ciTree, bars: ciBars };
  }
  return { tree, bars: flat, title: cur.title, countin: cur.countin, loop: cur.loop, ci };
}

// Finds the row and cell containing global beat "index".
function locate(index) {
  if (index < 0) return { row: 0, col: 0, rowStart: 0 };
  let start = 0;
  for (let r = 0; r < state.bars.length; r++) {
    const len = state.bars[r].cells.length * state.bars[r].n;
    if (index < start + len) {
      return { row: r, col: Math.floor((index - start) / state.bars[r].n), rowStart: start };
    }
    start += len;
  }
  return { row: 0, col: 0, rowStart: 0 };
}

function applySong(text) {
  const parsed = parseSong(text);
  stop();
  state.parsed = parsed;
  state.stopPoint = null;
  state.position = 0;
  if (parsed.loop !== null) {
    state.loop = parsed.loop;
    loopCheckbox.checked = parsed.loop;
  }
  state.countinOn = parsed.countin > 0;
  countinCheckbox.checked = state.countinOn;
  countinCheckbox.disabled = parsed.countin === 0;
  composeSong();
  tempoInput.value = String(state.tempo);
  tempoSlider.value = String(state.tempo);
  timeSigView.textContent =
    state.bars.length > 0 ? meterLabel(state.bars[0]) : '4/4';
  render();
}

// Builds the playable song from the parsed file plus the count-in section,
// which is included only while the Count-in box is on.
function composeSong() {
  const parsed = state.parsed;
  if (!parsed) return;
  const ci = state.countinOn && parsed.countin > 0 ? parsed.ci : null;
  const bars = ci ? ci.bars.concat(parsed.bars) : parsed.bars.slice();
  state.bars = bars;
  state.tree = ci ? ci.tree.concat(parsed.tree) : parsed.tree.slice();
  state.songTitle = parsed.title || '';
  if (bars.length > 0) {
    state.tempo = bars[0].tempo;
  }
  state.rowStart = [];
  state.uidLastEnd = {};
  state.uidOcc = {};
  state.maxCells = 1;
  let acc = 0;
  bars.forEach((occ, i) => {
    state.rowStart.push(acc);
    state.maxCells = Math.max(state.maxCells, occ.cells.length);
    const len = occ.cells.length * occ.n;
    state.uidLastEnd[occ.uid] = acc + len;
    if (!state.uidOcc[occ.uid]) state.uidOcc[occ.uid] = [];
    state.uidOcc[occ.uid].push({ start: acc, n: occ.n });
    acc += len;
  });
}

function updateView() {
  const loaded = state.bars.length > 0;
  document.getElementById('controls').hidden = !loaded;
  document.getElementById('songSection').hidden = loaded;
}

// Splits one bar into chords. `(Dm)2 Am Gm` holds Dm for two beats and
// Am and Gm for one each: a trailing number sets the chord's weight, plain
// chords weigh 1 and share the remaining beats equally.
function parseChordToken(tok) {
  const m = tok.match(/^\(([^()\s]+)\)(\d*)$/);
  if (m) return { name: m[1], weight: m[2] === '' ? 1 : Math.max(1, parseInt(m[2], 10)) };
  return { name: tok, weight: 1 };
}

function renderBar(node, number, container) {
  const barEl = document.createElement('div');
  barEl.className = 'bar';
  barEl.dataset.uid = node.uid;
  const num = document.createElement('span');
  num.className = 'bar-num';
  num.textContent = String(number);
  barEl.appendChild(num);
  const row = document.createElement('div');
  row.className = 'bar-row';
  const n = node.n || 4;
  const width = 'calc(100% / ' + state.maxCells + ')';
  const cells = node.text.split('|').map((s) => s.trim());
  for (let b = 0; b < cells.length; b++) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.style.width = width;
    const names = (cells[b] || '').split(/\s+/).filter(Boolean).map(parseChordToken);
    const totalWeight = names.reduce((a, t) => a + t.weight, 0) || 1;
    const bounds = [0];
    let accWeight = 0;
    for (const t of names) {
      accWeight += t.weight;
      bounds.push((accWeight * n) / totalWeight);
    }
    names.forEach((chord, j) => {
      const r0 = bounds[j];
      const r1 = bounds[j + 1];
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = chord.name;
      sub.dataset.r0 = String(r0);
      sub.dataset.r1 = String(r1);
      // Explicit width from the beat share, so the green box always ends
      // exactly on the dashed divider instead of relying on flex sizing.
      sub.style.flex = 'none';
      sub.style.width = (((r1 - r0) / n) * 100) + '%';
      cell.appendChild(sub);
    });
    for (let d = 1; d < names.length; d++) {
      const div = document.createElement('div');
      div.className = 'sub-div';
      const edge = (bounds[d] / n) * 100;
      div.style.left = 'calc(' + edge + '% - 1px)';
      cell.appendChild(div);
    }
    const track = document.createElement('div');
    track.className = 'cell-track';
    cell.appendChild(track);
    const line = document.createElement('div');
    line.className = 'cell-fill';
    cell.appendChild(line);
    const ticks = document.createElement('div');
    ticks.className = 'cell-ticks';
    const groupStarts = new Set();
    {
      let a = 0;
      for (const g of (node.groups || [n])) { groupStarts.add(a); a += g; }
    }
    for (let t = 0; t < n; t++) {
      const seg = document.createElement('div');
      seg.className = 'tick-seg' + (t !== 0 && groupStarts.has(t) ? ' tick-group' : '');
      ticks.appendChild(seg);
    }
    cell.appendChild(ticks);
    row.appendChild(cell);
  }
  barEl.appendChild(row);
  container.appendChild(barEl);
}

function renderTree(nodes, container, counter) {
  for (const node of nodes) {
    if (node.kind === 'label') {
      const lab = document.createElement('div');
      lab.className = 'section-label';
      lab.textContent = node.text;
      container.appendChild(lab);
    } else if (node.kind === 'rowline') {
      counter.n += 1;
      renderBar(node, counter.n, container);
    } else if (node.kind === 'loop') {
      const wrap = document.createElement('div');
      wrap.className = 'loop';
      wrap.dataset.loop = node.uid;
      wrap.dataset.count = String(node.count);
      const badge = document.createElement('div');
      badge.className = 'loop-badge';
      const count = document.createElement('span');
      count.className = 'loop-count';
      count.textContent = '×' + node.count;
      badge.appendChild(count);
      wrap.appendChild(badge);
      const body = document.createElement('div');
      body.className = 'loop-body';
      renderTree(node.children, body, counter);
      wrap.appendChild(body);
      container.appendChild(wrap);
    }
  }
}

function render() {
  barsEl.innerHTML = '';
  updateView();
  songTitleEl.textContent = state.songTitle;
  songTitleEl.hidden = state.songTitle === '';
  if (state.bars.length === 0) {
    return;
  }
  renderTree(state.tree, barsEl, { n: 0 });
}

async function loadSongFile(file) {
  try {
    const res = await fetch('songs/' + file);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    songText.value = await res.text();
    applySong(songText.value);
  } catch (err) {
    songListEl.textContent = 'Could not load ' + file + '.';
  }
}

async function loadSongList() {
  try {
    const res = await fetch('songs/index.json');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const items = await res.json();
    songListEl.innerHTML = '';
    if (!Array.isArray(items) || items.length === 0) {
      songListEl.textContent = 'No songs yet. Add .cm files to the songs folder and run: python3 build_index.py';
      return;
    }
    for (const item of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'song-link';
      b.textContent = item.title || item.file;
      b.dataset.file = item.file;
      b.addEventListener('click', () => loadSongFile(item.file));
      songListEl.appendChild(b);
    }
  } catch (err) {
    songListEl.textContent = 'Song list unavailable. Run: python3 build_index.py';
  }
}

function showBeat(index) {
  if (!state.playing) return;
  paintBeat(index);
}

function paintBeat(index) {
  const loc = locate(index);
  const occ = state.bars[loc.row];
  if (!occ) return;
  const n = occ.n;
  const cellStart = loc.rowStart + loc.col * n;
  const subBeat = index - cellStart;
  const label = meterLabel(occ);
  if (timeSigView.textContent !== label) timeSigView.textContent = label;
  barsEl.querySelectorAll('.bar').forEach((barEl) => {
    const done = (state.uidLastEnd[barEl.dataset.uid] ?? Infinity) <= index;
    const isActive = barEl.dataset.uid === occ.uid;
    barEl.querySelectorAll('.cell').forEach((cellEl, col) => {
      const cellDone = done || (isActive && col < loc.col);
      const cellOn = isActive && col === loc.col;
      // While a bar plays the whole bar is green, with the fill line
      // running along the bottom; otherwise it stays uncolored.
      cellEl.classList.toggle('active', cellOn);
      cellEl.querySelectorAll('.sub').forEach((s) => {
        const r0 = Number(s.dataset.r0);
        const r1 = Number(s.dataset.r1);
        s.classList.remove('played');
        s.classList.toggle('active', cellOn && r0 <= subBeat && subBeat < r1);
      });
      const line = cellEl.querySelector('.cell-fill');
      if (line) {
        if (cellDone) line.style.width = '100%';
        else if (cellOn) line.style.width = (Math.max(0, (subBeat / n) * 100)) + '%';
        else line.style.width = '0%';
      }
    });
  });
  barsEl.querySelectorAll('.loop').forEach((el) => {
    el.classList.remove('in-loop');
    el.querySelector('.loop-count').textContent = '×' + el.dataset.count;
  });
  for (const lp of occ.loops) {
    const el = barsEl.querySelector('.loop[data-loop="' + lp.uid + '"]');
    if (el) {
      el.classList.add('in-loop');
      el.querySelector('.loop-count').textContent = (lp.rep + 1) + '/' + lp.count;
    }
  }
  const activeEl = barsEl.querySelector('.sub.active') || barsEl.querySelector('.cell.active');
  if (activeEl) keepActiveVisible(activeEl);
}

// Keeps the active bar around the top third of the screen: when it reaches
// the bottom third (or is above the viewport), scroll so it lands at 1/3.
function keepActiveVisible(cell) {
  const rect = cell.getBoundingClientRect();
  const third = window.innerHeight / 3;
  if (rect.top > third * 2 || rect.bottom < 0) {
    window.scrollTo({ top: window.scrollY + rect.top - third, behavior: 'auto' });
  }
}

// Moves the active bar's line smoothly with the audio clock between beats.
function tickFills() {
  if (!state.playing) return;
  const now = state.audioCtx.currentTime;
  const beatDur = 60 / state.tempo;
  let cur = -1;
  for (let k = 0; k < state.beatTimes.length; k++) {
    if (state.beatTimes[k].time <= now) cur = k;
    else break;
  }
  if (cur >= 0) {
    const index = state.beatTimes[cur].index;
    const loc = locate(index);
    const occ = state.bars[loc.row];
    if (!occ) return;
    const n = occ.n;
    const beatInCell = index - (loc.rowStart + loc.col * n);
    const frac = Math.min(1, Math.max(0, (now - state.beatTimes[cur].time) / beatDur));
    const pos = beatInCell + frac;
    const barEl = barsEl.querySelector('.bar[data-uid="' + occ.uid + '"]');
    if (!barEl) return;
    const cellEl = barEl.querySelectorAll('.cell')[loc.col];
    if (!cellEl) return;
    // Whole-bar highlight follows the same audio clock for every bar,
    // with the fill line running along the bottom of the playing bar.
    barEl.querySelectorAll('.cell').forEach((c) => c.classList.remove('active'));
    cellEl.classList.add('active');
    const line = cellEl.querySelector('.cell-fill');
    if (line) line.style.width = (Math.max(0, (pos / n) * 100)) + '%';
    // Keep the chord highlight on the same audio clock as the fill line.
    // The per-beat highlight lags behind the smooth fill, so with two
    // chords in one bar the first chord stays green past the middle divider.
    cellEl.querySelectorAll('.sub').forEach((s) => {
      const r0 = Number(s.dataset.r0);
      const r1 = Number(s.dataset.r1);
      s.classList.toggle('active', r0 <= pos && pos < r1);
    });
  }
  state.rafId = requestAnimationFrame(tickFills);
}

function seek(delta) {
  const total = totalBeats();
  if (total === 0) return;
  let target = state.position + delta;
  if (state.loop) target = (target + total) % total;
  else target = Math.min(total - 1, Math.max(0, target));
  state.position = target;
  state.stopPoint = null;
  afterSeek();
}

function seekTo(index) {
  const total = totalBeats();
  if (total === 0) return;
  state.position = Math.min(total - 1, Math.max(0, index));
  state.stopPoint = null;
  afterSeek();
}

function afterSeek() {
  if (state.playing) {
    state.epoch++;
    state.nextTime = state.audioCtx.currentTime + 0.05;
    state.beatTimes = [];
  } else {
    paintBeat(state.position);
  }
}

// The beat currently sounding (or the stopped position) and how far into it we are.
function soundingBeat() {
  if (!state.playing || !state.audioCtx || state.beatTimes.length === 0) {
    return { index: state.position, frac: 0, found: false };
  }
  const now = state.audioCtx.currentTime;
  const beatDur = 60 / state.tempo;
  let cur = -1;
  for (let k = 0; k < state.beatTimes.length; k++) {
    if (state.beatTimes[k].time <= now) cur = k;
    else break;
  }
  if (cur < 0) return { index: state.position, frac: 0, found: false };
  return {
    index: state.beatTimes[cur].index,
    frac: Math.min(0.999, Math.max(0, (now - state.beatTimes[cur].time) / beatDur)),
    found: true,
  };
}

function ensureAudio() {
  if (!state.audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    state.audioCtx = new Ctx();
  }
  if (state.audioCtx.state === 'suspended') {
    state.audioCtx.resume();
  }
}

function scheduleClick(time, level) {
  const osc = state.audioCtx.createOscillator();
  const gain = state.audioCtx.createGain();
  const preset = [[800, 0.3], [1000, 0.4], [1200, 0.5]][Math.min(2, Math.max(0, level || 0))];
  osc.frequency.value = preset[0];
  gain.gain.setValueAtTime(preset[1], time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
  osc.connect(gain);
  gain.connect(state.audioCtx.destination);
  osc.start(time);
  osc.stop(time + 0.09);
}

function schedule() {
  if (!state.playing) return;
  const epoch = state.epoch;
  if (state.position >= totalBeats()) {
    if (!state.loop) return;
    state.position = 0;
  }
  const loc = locate(state.position);
  const row = state.bars[loc.row];
  if (!row) return;
  if (row.tempoChange && row.tempo !== state.tempo) {
    state.tempo = row.tempo;
    tempoInput.value = String(state.tempo);
    tempoSlider.value = String(state.tempo);
  }
  const beatDur = 60 / state.tempo;
  while (state.nextTime < state.audioCtx.currentTime + 0.15) {
    const index = state.position;
    const iloc = locate(index);
    const irow = state.bars[iloc.row];
    if (!irow) break;
    scheduleClick(state.nextTime, accentLevel(index, iloc, irow));
    state.beatTimes.push({ index, time: state.nextTime });
    if (state.beatTimes.length > 64) state.beatTimes.shift();
    const delayMs = Math.max(0, (state.nextTime - state.audioCtx.currentTime) * 1000);
    setTimeout(() => { if (epoch === state.epoch) showBeat(index); }, delayMs);
    state.nextTime += beatDur;
    state.position += 1;
    if (state.position >= totalBeats()) {
      if (state.loop) {
        state.position = 0;
      } else {
        state.ending = true;
        const stopMs = Math.max(0, (state.nextTime - state.audioCtx.currentTime) * 1000);
        setTimeout(() => { if (epoch === state.epoch) stop(); }, stopMs);
        break;
      }
    }
  }
}

function start() {
  if (state.playing || state.bars.length === 0) return;
  ensureAudio();
  state.playing = true;
  state.ending = false;
  state.epoch++;
  if (state.stopPoint) {
    // Resume where the beat stopped: the interrupted beat runs out silently
    // (it already clicked) and the next beat clicks exactly when it ends.
    const beatDur = 60 / state.tempo;
    const endTime = state.audioCtx.currentTime +
      Math.max(0.05, (1 - state.stopPoint.frac) * beatDur);
    state.beatTimes = [{ index: state.stopPoint.index, time: endTime - beatDur }];
    state.position = state.stopPoint.index + 1;
    state.nextTime = endTime;
    if (state.position >= totalBeats()) {
      if (state.loop) {
        state.position = 0;
      } else {
        const stopMs = Math.max(0, (endTime - state.audioCtx.currentTime) * 1000);
        const epoch = state.epoch;
        setTimeout(() => { if (epoch === state.epoch) stop(); }, stopMs);
      }
    }
    state.stopPoint = null;
  } else {
    if (state.position >= totalBeats()) state.position = 0;
    state.nextTime = state.audioCtx.currentTime + 0.1;
    state.beatTimes = [];
  }
  playStopBtn.textContent = 'Stop';
  state.timerId = setInterval(schedule, 25);
  schedule();
  state.rafId = requestAnimationFrame(tickFills);
}

function stop() {
  state.epoch++;
  if (state.timerId) {
    clearInterval(state.timerId);
    state.timerId = 0;
  }
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = 0;
  }
  const s = soundingBeat();
  state.playing = false;
  state.ending = false;
  playStopBtn.textContent = 'Play';
  // The stopped position keeps its color and line state.
  state.stopPoint = null;
  if (s.found) state.stopPoint = { index: s.index, frac: s.frac };
}

function toggle() {
  if (state.playing) stop();
  else start();
}

function restart() {
  if (state.bars.length === 0) return;
  stop();
  state.stopPoint = null;
  state.position = 0;
  start();
}

playStopBtn.addEventListener('click', toggle);

document.getElementById('rewind').addEventListener('click', restart);

document.addEventListener('keydown', (event) => {
  const target = event.target;
  let field = null;
  if (target instanceof HTMLTextAreaElement) field = 'text';
  else if (target instanceof HTMLSelectElement) return;
  else if (target instanceof HTMLInputElement) field = target.type;
  if (event.code === 'Space') {
    // Let text editing, number entry and the loop checkbox keep Space.
    if (field === null || field === 'range' || target instanceof HTMLButtonElement) {
      event.preventDefault();
      toggle();
    }
    return;
  }
  if (event.key === '0') {
    if (field === null || field === 'range' || field === 'checkbox' ||
        target instanceof HTMLButtonElement) {
      restart();
    }
    return;
  }
  const editsText = target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement &&
      target.type !== 'range' && target.type !== 'checkbox' && target.type !== 'button');
  if (event.key === '+' || event.key === '=') {
    if (editsText) return;
    setTempo(state.tempo + 1);
    return;
  }
  if (event.key === '-' || event.key === '_') {
    if (editsText) return;
    setTempo(state.tempo - 1);
    return;
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    // Arrows keep working natively inside fields (e.g. the tempo slider).
    if (field !== null && !(target instanceof HTMLButtonElement)) return;
    if (event.shiftKey) {
      // Jump to the start of the previous/next row.
      const s = soundingBeat();
      const loc = locate(s.index);
      const rs = state.rowStart;
      let target;
      if (event.key === 'ArrowRight') {
        target = (loc.row + 1 < rs.length) ? rs[loc.row + 1] : totalBeats();
      } else {
        target = (s.index === loc.rowStart && loc.row > 0) ? rs[loc.row - 1] : loc.rowStart;
      }
      if (state.loop) target = (target + totalBeats()) % totalBeats();
      seekTo(target);
    } else {
      // Move one whole bar (cell) back/forward.
      const s = soundingBeat();
      const loc = locate(s.index);
      const srow = state.bars[loc.row];
      if (!srow) return;
      const cellStart = loc.rowStart + loc.col * srow.n;
      let target;
      if (event.key === 'ArrowRight') target = cellStart + srow.n;
      else target = (s.index === cellStart) ? cellStart - srow.n : cellStart;
      if (state.loop) target = (target + totalBeats()) % totalBeats();
      seekTo(target);
    }
  }
});

function setTempo(value) {
  state.tempo = clampTempo(Math.round(value));
  tempoInput.value = String(state.tempo);
  tempoSlider.value = String(state.tempo);
}

tempoInput.addEventListener('change', () => {
  setTempo(Number(tempoInput.value));
  tempoInput.blur();
});

tempoSlider.addEventListener('input', () => {
  setTempo(Number(tempoSlider.value));
});

loopCheckbox.addEventListener('change', () => {
  state.loop = loopCheckbox.checked;
});

countinCheckbox.addEventListener('change', () => {
  state.countinOn = countinCheckbox.checked;
  state.position = 0;
  state.stopPoint = null;
  composeSong();
  render();
});

document.getElementById('apply').addEventListener('click', () => {
  applySong(songText.value);
});

songSearch.addEventListener('input', filterSongs);

document.getElementById('filePick').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  songText.value = await file.text();
  applySong(songText.value);
});

async function loadFromUrl() {
  const url = document.getElementById('urlPick').value.trim();
  if (!url) return;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    songText.value = await res.text();
    applySong(songText.value);
  } catch (err) {
    songListEl.textContent = 'Could not load URL. The server may block cross-origin reads.';
  }
}

document.getElementById('loadUrl').addEventListener('click', loadFromUrl);
document.getElementById('urlPick').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') loadFromUrl();
});

document.getElementById('clearSong').addEventListener('click', () => {
  songText.value = '';
  applySong('');
});

barsEl.addEventListener('click', (event) => {
  const cell = event.target.closest('.cell');
  if (!cell) return;
  const barEl = cell.closest('.bar');
  if (!barEl) return;
  const occs = state.uidOcc[barEl.dataset.uid] || [];
  if (occs.length === 0) return;
  const cells = barEl.querySelectorAll('.cell');
  let col = 0;
  cells.forEach((c, i) => { if (c === cell) col = i; });
  let target = occs[occs.length - 1].start + col * occs[occs.length - 1].n;
  for (const o of occs) {
    const t = o.start + col * o.n;
    target = t;
    if (t >= state.position) break;
  }
  seekTo(target);
});

// Nothing is loaded on startup: the user picks a song, pastes text or opens a file.
applySong('');
loadSongList();
