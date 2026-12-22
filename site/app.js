import { chart, el, showTip, hideTip } from './chart.js';

const app = document.getElementById('app');
const DAY = 864e5;
const RANGES = { '4w': ['Last 4 weeks', 28], '3m': ['Last 3 months', 91], '12m': ['Last 12 months', 365], all: ['All time', null] };
const LENGTHS = { any: ['Any distance', 0, Infinity], short: ['Under 5 km', 0, 5e3], mid: ['5 to 10 km', 5e3, 1e4], long: ['10 to 20 km', 1e4, 2e4], vlong: ['20 km and more', 2e4, Infinity] };
const BESTS = [['1k', '1 km', 1], ['mile', '1 mile', 1.609344], ['5k', '5 km', 5], ['10k', '10 km', 10], ['half', 'Half marathon', 21.0975], ['marathon', 'Marathon', 42.195]];
const ZONES = ['Zone 1, warm up', 'Zone 2, easy', 'Zone 3, aerobic', 'Zone 4, threshold', 'Zone 5, maximum'];
const MIN_DISTANCE = 200; // metres; anything shorter is a watch started by accident
const WALK = 600; // seconds per km; slower runs would squash the pace and efficiency charts
const state = { range: '12m', length: 'any', sort: 'when', desc: true, shown: 20 };
let runs = [], sample = false;

// ---------- formatting ----------
const pad = n => String(n).padStart(2, '0');
const num = (v, digits = 0) => v.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const pace = s => { s = Math.round(s); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const clock = s => s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s % 3600 / 60))}:${pad(s % 60)}` : pace(s);
const hours = s => `${Math.floor(s / 3600)}h ${pad(Math.floor(s % 3600 / 60))}m`;
const day = (t, year = true) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: year ? 'numeric' : undefined });
const month = (t, year) => new Date(t).toLocaleDateString('en-GB', { month: 'short', year: year ? 'numeric' : undefined });

const sum = (list, key) => list.reduce((s, r) => s + (r[key] ?? 0), 0);
function totals(list) {
  const withHr = list.filter(r => r.hr), dist = sum(list, 'dist'), time = sum(list, 'time');
  return {
    n: list.length, dist, time, elev: sum(list, 'elev'),
    pace: dist ? time / dist * 1000 : null,
    hr: withHr.length ? withHr.reduce((s, r) => s + r.hr * r.time, 0) / sum(withHr, 'time') : null,
  };
}
const midnight = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };

// ---------- building blocks ----------
const stat = (label, value, unit, note) =>
  el('div', { class: 'stat' }, el('span', {}, label), el('b', {}, value, unit ? el('small', {}, ' ' + unit) : ''), note ? el('span', {}, note) : null);

function card(title, note, draw, wide) {
  const plot = el('div', { class: 'plot' });
  return { node: el('div', { class: 'card' + (wide ? ' wide' : '') }, el('h2', {}, title), note ? el('p', {}, note) : null, plot), draw: () => draw(plot) };
}

function monthTicks(from, to) {
  const ticks = [], d = new Date(from);
  d.setHours(0, 0, 0, 0);
  if (to - from < 45 * DAY) {
    for (; d <= to; d.setDate(d.getDate() + 7)) ticks.push({ x: +d, label: day(d, false) });
    return ticks;
  }
  const months = (to - from) / (30 * DAY), every = months <= 14 ? 1 : months <= 40 ? 3 : 12;
  d.setDate(1);
  while (d.getMonth() % every) d.setMonth(d.getMonth() - 1);
  for (; d <= to; d.setMonth(d.getMonth() + every)) ticks.push({ x: +d, label: every === 12 || d.getMonth() === 0 ? String(d.getFullYear()) : month(d) });
  return ticks.filter(t => t.x >= from);
}

const open = r => { location.hash = 'run/' + r.id; };

// ---------- dashboard ----------
function volume(list, from, to) {
  const unit = state.range === '4w' ? 'day' : state.range === 'all' ? 'month' : 'week';
  const start = t => {
    const d = midnight(t);
    if (unit === 'week') d.setDate(d.getDate() - (d.getDay() + 6) % 7);
    if (unit === 'month') d.setDate(1);
    return d;
  };
  const bins = new Map();
  for (const d = start(from); d <= to; unit === 'month' ? d.setMonth(d.getMonth() + 1) : d.setDate(d.getDate() + (unit === 'week' ? 7 : 1)))
    bins.set(+d, { t: +d, dist: 0, time: 0, n: 0 });
  for (const r of list) {
    const b = bins.get(+start(r.when));
    b.dist += r.dist; b.time += r.time; b.n++;
  }
  const data = [...bins.values()].map((b, i) => ({ ...b, i }));
  const ticks = monthTicks(data[0].t, to).map(t => {
    const i = data.findLastIndex(b => b.t <= t.x);
    return { x: Math.max(0, i), label: t.label };
  });
  return card(`Distance per ${unit}`, 'Kilometres', box => chart(box, {
    data, x: b => b.i, band: 1, zero: true, xTicks: ticks, fmt: v => num(v), label: `Distance per ${unit} in kilometres`,
    marks: [{ type: 'bar', y: b => b.dist / 1000, color: 'var(--blue)' }],
    tip: b => ({
      title: unit === 'month' ? month(b.t, true) : unit === 'week' ? `Week of ${day(b.t)}` : day(b.t),
      rows: [[num(b.dist / 1000, 1) + ' km', b.n === 1 ? '1 run' : `${b.n} runs`], ...(b.n ? [[hours(b.time), 'running']] : [])],
    }),
  }), true);
}

function trend(list, title, note, value, options) {
  const data = list.filter(r => value(r)).sort((a, b) => a.when - b.when).map(r => ({ r, v: value(r) }));
  data.forEach((d, i) => { const w = data.slice(Math.max(0, i - 4), i + 1); d.avg = w.reduce((s, x) => s + x.v, 0) / w.length; });
  const color = options.color ?? 'var(--blue)', unit = options.unit;
  return card(title, note, box => chart(box, {
    data, x: d => d.r.when, xTicks: data.length ? monthTicks(data[0].r.when, data.at(-1).r.when) : [],
    marks: [{ type: 'dot', y: d => d.v, color }, { type: 'line', y: d => d.avg, color }],
    label: title, click: d => open(d.r),
    tip: d => ({ title: `${d.r.name}, ${day(d.r.when)}`, rows: [[options.show(d.v), unit], [options.show(d.avg), '5-run average', color], [num(d.r.dist / 1000, 1), 'km']] }),
    fmt: options.show, ...options,
  }));
}

function zonesCard(list) {
  const total = [0, 0, 0, 0, 0];
  for (const r of list) r.zones?.forEach((s, i) => { total[i] += s; });
  const all = total.reduce((a, b) => a + b, 0);
  return card('Time in heart rate zones', 'Share of time with heart rate data', box => {
    if (!all) return box.replaceChildren(el('p', { class: 'muted empty' }, 'No data for this selection'));
    box.replaceChildren(
      el('div', { class: 'zones' }, ...total.map((s, i) => s ? el('div', {
        style: `flex:${s} 0 0;background:var(--z${i + 1})`,
        onpointermove: e => showTip({ title: ZONES[i], rows: [[Math.round(s / all * 100) + '%', 'of time'], [hours(s), '']] }, e.clientX, e.clientY),
        onpointerleave: hideTip,
      }) : null)),
      el('table', { style: 'margin-top:12px' }, el('tbody', {}, ...total.map((s, i) => el('tr', {},
        el('td', { class: 'l legend', style: 'display:table-cell' }, el('i', { style: `background:var(--z${i + 1})` }), ZONES[i]),
        el('td', {}, Math.round(s / all * 100) + '%'), el('td', { class: 'muted' }, hours(s)))))),
    );
  });
}

function yearCard() {
  const now = new Date(), year = now.getFullYear();
  const days = y => Math.round((new Date(y, 11, 31) - new Date(y, 0, 1)) / DAY) + 1;
  const index = t => Math.round((midnight(t) - new Date(new Date(t).getFullYear(), 0, 1)) / DAY);
  const cumulative = y => {
    const out = Array(days(y)).fill(0);
    for (const r of runs) if (new Date(r.when).getFullYear() === y) out[index(r.when)] += r.dist / 1000;
    for (let i = 1; i < out.length; i++) out[i] += out[i - 1];
    return out;
  };
  const a = cumulative(year), b = cumulative(year - 1), today = index(now);
  const data = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => ({ i, a: i <= today ? a[i] : null, b: b[i] ?? null }));
  const at = i => new Date(year, 0, 1 + i), compare = b.at(-1) > 0;
  const result = card(compare ? `${year} against ${year - 1}` : `Distance in ${year}`, 'Kilometres since 1 January', box => chart(box, {
    data, x: d => d.i, zero: true, fmt: v => num(v), label: `Total distance in ${year}`, height: 230,
    xTicks: Array.from({ length: 12 }, (_, m) => ({ x: index(new Date(year, m, 1)), label: month(new Date(year, m, 1)) })),
    marks: [...(compare ? [{ type: 'line', y: d => d.b, color: 'var(--quiet)' }] : []), { type: 'line', y: d => d.a, color: 'var(--blue)' }],
    tip: d => ({ title: `By ${day(at(d.i), false)}`, rows: [...(d.a !== null ? [[num(d.a) + ' km', year, 'var(--blue)']] : []), ...(compare ? [[num(d.b ?? 0) + ' km', year - 1, 'var(--quiet)']] : [])] }),
  }));
  if (compare) result.node.querySelector('.plot').before(el('div', { class: 'legend' },
    el('span', {}, el('i', { class: 'line', style: 'background:var(--blue)' }), String(year)),
    el('span', {}, el('i', { class: 'line', style: 'background:var(--quiet)' }), String(year - 1))));
  return result;
}

function recordsCard() {
  const rows = BESTS.map(([key, label, km]) => {
    const holder = runs.filter(r => r.best[key]).sort((a, b) => a.best[key] - b.best[key])[0];
    return holder && el('tr', { class: 'link', onclick: () => open(holder) },
      el('td', { class: 'l' }, el('a', { href: `#run/${holder.id}` }, label)), el('td', {}, clock(holder.best[key])),
      el('td', { class: 'muted' }, pace(holder.best[key] / km) + ' /km'), el('td', { class: 'muted' }, day(holder.when)));
  }).filter(Boolean);
  return el('div', { class: 'card' }, el('h2', {}, 'Personal bests'), el('p', {}, 'Fastest stretch within any run'),
    rows.length ? el('div', { style: 'overflow-x:auto;margin-top:8px' }, el('table', {}, el('tbody', {}, ...rows))) : el('p', { class: 'empty' }, 'None yet'));
}

const COLUMNS = [
  ['when', 'Date', r => day(r.when), 'l'], ['name', 'Run', r => el('a', { href: `#run/${r.id}` }, r.name), 'l name'],
  ['dist', 'Distance', r => num(r.dist / 1000, 2) + ' km'], ['time', 'Time', r => clock(r.time)],
  ['pace', 'Pace', r => r.pace ? pace(r.pace) + ' /km' : '–'], ['hr', 'Heart rate', r => r.hr ?? '–'],
  ['elev', 'Climb', r => r.elev === null ? '–' : num(r.elev) + ' m'], ['cad', 'Cadence', r => r.cad ?? '–'], ['load', 'Load', r => r.load ?? '–'],
];
function runTable(list) {
  const wrap = el('div');
  const draw = () => {
    const k = state.sort, dir = state.desc ? -1 : 1;
    const sorted = [...list].sort((a, b) => {
      if (a[k] == null || b[k] == null) return (a[k] == null) - (b[k] == null);
      return dir * (k === 'name' ? a.name.localeCompare(b.name) : a[k] - b[k]);
    });
    wrap.replaceChildren(el('div', { class: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, ...COLUMNS.map(([key, label, , cls]) => el('th', { class: cls, scope: 'col', 'aria-sort': key === k && (state.desc ? 'descending' : 'ascending') },
        el('button', { onclick: () => { state.desc = key === k ? !state.desc : key !== 'name' && key !== 'pace'; state.sort = key; draw(); } }, label + (key === k ? (state.desc ? ' ↓' : ' ↑') : '')))))),
      el('tbody', {}, ...sorted.slice(0, state.shown).map(r => el('tr', { class: 'link', onclick: () => open(r) }, ...COLUMNS.map(([, , show, cls]) => el('td', { class: cls }, show(r)))))))),
      sorted.length > state.shown ? el('button', { class: 'more', onclick: () => { state.shown += 50; draw(); } }, `Show more (${sorted.length - state.shown} left)`) : '');
  };
  draw();
  return wrap;
}

function select(label, options, key) {
  return el('select', { 'aria-label': label, onchange: e => { state[key] = e.target.value; state.shown = 20; dashboard(); app.querySelector(`[aria-label="${label}"]`).focus(); } },
    ...Object.entries(options).map(([v, [text]]) => el('option', { value: v, selected: state[key] === v && '' }, text)));
}

function dashboard() {
  document.title = 'Running log';
  const [, min, max] = LENGTHS[state.length], days = RANGES[state.range][1];
  const pool = runs.filter(r => r.dist >= min && r.dist < max);
  const now = Date.now(), from = days ? +midnight(now) - (days - 1) * DAY : pool.at(-1)?.when ?? now;
  const list = pool.filter(r => r.when >= from);
  const before = days ? totals(pool.filter(r => r.when < from && r.when >= from - days * DAY)) : null;
  const t = totals(list);
  const versus = (now, then, show) => {
    if (!before?.n || now === null || then === null) return null;
    const text = show(Math.abs(now - then));
    return text === show(0) ? 'same as before' : `${now > then ? '+' : '−'}${text} vs before`;
  };
  const paceNote = () => {
    if (!before?.n || !t.pace) return null;
    const d = Math.round(before.pace - t.pace);
    return d ? `${pace(Math.abs(d))} ${d > 0 ? 'faster' : 'slower'}` : 'same as before';
  };

  const running = r => r.pace < WALK;
  const beats = r => r.hr && running(r) ? r.dist / (r.hr * r.time / 60) : null;
  const cards = [
    volume(list, Math.max(from, runs.at(-1)?.when ?? from), now),
    trend(list, 'Pace', 'Minutes per km, faster is higher. Line is the 5-run average, walks are left out', r => running(r) && r.pace, { show: pace, steps: 'pace', invert: true, unit: 'per km' }),
    trend(list, 'Heart rate', 'Average beats per minute in each run', r => r.hr, { show: v => num(v), color: 'var(--red)', unit: 'bpm' }),
    trend(list, 'Efficiency', 'Metres covered per 100 heartbeats. Rising means getting fitter', r => beats(r) && beats(r) * 100, { show: v => num(v), unit: 'm per 100 beats' }),
    zonesCard(list),
  ];
  if (list.some(r => r.vo2)) cards.push(trend(list, 'VO₂ max', 'Garmin’s fitness estimate', r => r.vo2, { show: v => num(v, v % 1 ? 1 : 0), unit: 'ml/kg/min' }));
  if (cards.length % 2 === 0) cards.at(-1).node.classList.add('wide'); // the first card is wide too, so this fills the last row
  const year = yearCard();

  app.replaceChildren(
    sample ? el('p', { class: 'notice' }, 'These are made-up sample runs. They disappear after the first Garmin sync.') : '',
    el('header', {},
      el('div', {}, el('h1', {}, 'Running log'), el('p', { class: 'muted' }, runs.length ? `Last run ${day(runs[0].when)}, ${num(runs[0].dist / 1000, 1)} km` : 'No runs yet')),
      el('div', { class: 'filters' }, select('Period', RANGES, 'range'), select('Run length', LENGTHS, 'length'))),
    el('div', { class: 'stats' },
      stat('Distance', num(t.dist / 1000), 'km', versus(t.dist, before?.dist, v => num(v / 1000) + ' km')),
      stat('Runs', num(t.n), '', versus(t.n, before?.n, v => num(v))),
      stat('Time', hours(t.time), '', versus(t.time, before?.time, hours)),
      stat('Average pace', t.pace ? pace(t.pace) : '–', '/km', paceNote()),
      stat('Average heart rate', t.hr ? num(t.hr) : '–', 'bpm', versus(t.hr, before?.hr, v => num(v) + ' bpm')),
      stat('Climb', num(t.elev), 'm', versus(t.elev, before?.elev, v => num(v) + ' m'))),
    el('div', { class: 'grid' }, ...cards.map(c => c.node)),
    el('section', {}, el('h2', {}, 'Runs'), runTable(list)),
    el('section', {}, el('h2', {}, 'All time'), el('div', { class: 'grid' }, year.node, recordsCard())),
  );
  [...cards, year].forEach(c => c.draw());
}

// ---------- single run ----------
async function runPage(id) {
  const r = runs.find(x => String(x.id) === id);
  if (!r) return app.replaceChildren(el('a', { class: 'back', href: '#' }, '← All runs'), el('p', {}, 'This run does not exist.'));
  document.title = `${r.name}, ${day(r.when)}`;
  const response = await fetch(`data/runs/${r.id}.json`).catch(() => null);
  const detail = response?.ok ? await response.json() : null;
  if (location.hash !== '#run/' + id) return;

  const optional = (label, value, unit) => value ? stat(label, num(value), unit) : null;
  const s = detail?.streams ?? {}, data = (s.d ?? []).map((_, i) => i);
  const km = s.d?.length ? s.d.at(-1) / 1000 : 0;
  const kmStep = [.5, 1, 2, 5, 10, 20].find(n => km / n <= 12) ?? 50;
  const xTicks = Array.from({ length: Math.floor(km / kmStep) + 1 }, (_, i) => ({ x: i * kmStep * 1000, label: i ? num(i * kmStep, kmStep < 1 ? 1 : 0) : '0 km' }));
  const plots = [];
  let marker = null;
  const hover = i => {
    plots.forEach(p => p.point(i));
    if (marker) marker.setStyle({ opacity: i === null ? 0 : 1, fillOpacity: i === null ? 0 : 1 });
    if (marker && i !== null && s.lat[i] != null) marker.setLatLng([s.lat[i], s.lon[i]]);
  };
  const tipRows = i => [
    s.pace?.[i] && [pace(s.pace[i]), '/km', 'var(--blue)'], s.hr?.[i] && [num(s.hr[i]), 'bpm', 'var(--red)'],
    s.elev?.[i] != null && [num(s.elev[i]), 'm elevation', 'var(--quiet)'], s.cad?.[i] && [num(s.cad[i]), 'steps/min'],
  ].filter(Boolean);
  const stream = (key, title, note, type, color, options) => s[key] && card(title, note, box => plots.push(chart(box, {
    data, x: i => s.d[i], xDomain: [0, s.d.at(-1)], xTicks, height: 150, label: `${title} over distance`, hover,
    marks: [{ type, y: i => s[key][i], color }], fmt: v => num(v),
    tip: i => ({ title: `${num(s.d[i] / 1000, 2)} km, ${clock(s.t[i])}`, rows: tipRows(i) }), ...options,
  })), true);
  // Short stops would flatten the pace chart, so its axis ignores the slowest 3%.
  const paces = (s.pace ?? []).filter(Boolean).sort((a, b) => a - b);
  const cards = [
    stream('pace', 'Pace', 'Minutes per km, faster is higher', 'line', 'var(--blue)', { fmt: pace, steps: 'pace', invert: true, domain: [paces[0], paces[Math.floor(paces.length * .97)]] }),
    stream('hr', 'Heart rate', 'Beats per minute', 'line', 'var(--red)'),
    stream('elev', 'Elevation', 'Metres', 'area', 'var(--quiet)'),
    stream('cad', 'Cadence', 'Steps per minute', 'line', 'var(--blue)'),
  ].filter(Boolean);
  const hasMap = s.lat && s.lon;

  app.replaceChildren(
    el('a', { class: 'back', href: '#' }, '← All runs'),
    el('header', {}, el('div', {}, el('h1', {}, r.name), el('p', { class: 'muted' },
      [new Date(r.when).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), r.date.slice(11, 16), r.place].filter(Boolean).join(', ')))),
    el('div', { class: 'stats' },
      stat('Distance', num(r.dist / 1000, 2), 'km'), stat('Time', clock(r.time)), stat('Pace', r.pace ? pace(r.pace) : '–', '/km'),
      optional('Average heart rate', r.hr, 'bpm'), optional('Highest heart rate', r.maxHr, 'bpm'), optional('Climb', r.elev, 'm'),
      optional('Cadence', r.cad, 'steps/min'), optional('Power', r.power, 'W'), optional('Calories', r.cal, 'kcal'), optional('Training load', r.load)),
    hasMap ? el('div', { id: 'map', 'aria-label': 'Route map' }) : '',
    detail ? el('div', { class: 'grid' }, ...cards.map(c => c.node)) : el('p', { class: 'notice' }, 'Charts and route for this run have not been synced yet.'),
    detail?.laps.length ? el('section', {}, el('h2', {}, 'Laps'), el('div', { class: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, ...['Lap', 'Distance', 'Time', 'Pace', 'Heart rate', 'Climb', 'Cadence'].map((h, i) => el('th', { class: i ? null : 'l', scope: 'col' }, h)))),
      el('tbody', {}, ...detail.laps.map((l, i) => el('tr', {}, el('td', { class: 'l' }, i + 1), el('td', {}, num(l.dist / 1000, 2) + ' km'), el('td', {}, clock(l.time)),
        el('td', {}, l.dist ? pace(l.time / l.dist * 1000) + ' /km' : '–'), el('td', {}, l.hr ?? '–'), el('td', {}, l.elev === null ? '–' : l.elev + ' m'), el('td', {}, l.cad ?? '–'))))))) : '',
  );
  cards.forEach(c => c.draw());

  if (hasMap) {
    const route = s.lat.map((lat, i) => [lat, s.lon[i]]).filter(p => p[0] != null && p[1] != null);
    const map = L.map('map', { scrollWheelZoom: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    const color = getComputedStyle(document.documentElement).getPropertyValue('--blue');
    const line = L.polyline(route, { color, weight: 4 }).addTo(map);
    map.fitBounds(line.getBounds(), { padding: [24, 24] });
    marker = L.circleMarker(route[0], { radius: 7, color: '#fff', weight: 2, fillColor: color, opacity: 0, fillOpacity: 0 }).addTo(map);
  }
}

// ---------- start ----------
function render() {
  hideTip();
  const id = location.hash.match(/^#run\/(\d+)$/)?.[1];
  return id ? runPage(id) : dashboard();
}
let scrollBack = 0;
addEventListener('hashchange', async e => {
  const toRun = location.hash.startsWith('#run/');
  if (toRun && !new URL(e.oldURL).hash.startsWith('#run/')) scrollBack = scrollY;
  await render();
  scrollTo(0, toRun ? 0 : scrollBack);
});
let width = innerWidth, timer;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; clearTimeout(timer); timer = setTimeout(render, 150); } });

try {
  const response = await fetch('data/runs.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(response.status);
  const file = await response.json();
  sample = file.sample;
  runs = file.runs.filter(r => r.dist >= MIN_DISTANCE).map(r => ({ ...r, when: +new Date(r.date), pace: r.time / r.dist * 1000 }));
  render();
} catch (error) {
  console.error(error);
  app.replaceChildren(el('p', {}, 'The runs could not be loaded. Reload the page to try again.'));
}
