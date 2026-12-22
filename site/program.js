// The training program: every planned session next to the run that was done for it.
import { el } from './chart.js';
import { clock, day, num, pace } from './format.js';

const DAY = 864e5;
const TOLERANCE = 5; // seconds per km that still count as on pace
const at = iso => +new Date(iso + 'T00:00');
const today = () => new Date().setHours(0, 0, 0, 0);
const weekday = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short' });

// "5:15" or "6:45–7:15" in seconds, fastest first
const target = s => { const p = s.pace.split('–').map(x => { const [m, sec] = x.split(':'); return m * 60 + +sec; }); return [p[0], p.at(-1)]; };

// A session belongs to the run on its own day, or else to a free run one day before or after.
function match(sessions, runs) {
  const byDay = new Map(), used = new Set(), result = new Map();
  for (const r of runs) {
    const d = new Date(r.when).setHours(0, 0, 0, 0);
    if (!byDay.has(d) || byDay.get(d).dist < r.dist) byDay.set(d, r);
  }
  for (const shift of [0, 1, -1]) {
    for (const s of sessions) {
      const run = byDay.get(new Date(at(s.date) + shift * DAY + DAY / 2).setHours(0, 0, 0, 0));
      if (result.has(s) || !run || used.has(run)) continue;
      result.set(s, run);
      used.add(run);
    }
  }
  return result;
}

// In interval and threshold sessions only the hard laps count, not the warm-up, strides or recoveries.
async function mainPace(session, run) {
  if (session.type !== 'int' && session.type !== 'thr') return { pace: run.pace };
  const response = await fetch(`data/runs/${run.id}.json`).catch(() => null);
  if (!response?.ok) return null;
  const limit = target(session)[1] + 25;
  const hard = (await response.json()).laps.filter(l => l.dist >= 300 && l.time / l.dist * 1000 <= limit);
  if (!hard.length) return null;
  return { pace: hard.reduce((s, l) => s + l.time, 0) / hard.reduce((s, l) => s + l.dist, 0) * 1000 };
}

function verdict(session, actual) {
  const [fast, slow] = target(session), s = Math.round(actual);
  if (s < fast - TOLERANCE) return `${fast - s} s faster than planned`;
  if (s > slow + TOLERANCE) return `${s - slow} s slower than planned`;
  return 'on pace';
}

function row(session, run) {
  const t = at(session.date), now = today();
  const actual = el('td', { 'data-label': 'Actual pace' }, run ? '…' : '–');
  if (run) mainPace(session, run).then(m => actual.replaceChildren(...(m ? [`${pace(m.pace)} /km`, el('small', {}, verdict(session, m.pace))] : ['–'])));
  const state = t > now ? '' : t === now ? 'Today' : session.optional ? 'Skipped' : 'Missed';
  return el('tr', { class: [t === now && 'today', !run && 'open'].filter(Boolean).join(' ') || null },
    el('td', { class: 'l' }, `${weekday(t)} ${day(t, false)}`),
    el('td', { class: 'l steps' }, el('b', {}, session.title), session.optional ? el('span', { class: 'muted' }, ' optional') : null, el('small', {}, session.steps.join('. '))),
    el('td', { 'data-label': 'Planned pace' }, session.pace + ' /km'),
    el('td', { class: 'l', 'data-label': 'Run' }, run ? el('a', { href: `#run/${run.id}` }, `${num(run.dist / 1000, 1)} km in ${clock(run.time)}`) : el('span', { class: 'muted' }, state)),
    actual,
    el('td', { 'data-label': 'Heart rate' }, run?.hr ?? '–'));
}

function week(n, sessions, matches, open) {
  const first = at(sessions[0].date), monday = new Date(first);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const sunday = new Date(monday);
  sunday.setDate(sunday.getDate() + 6);
  const km = list => Math.round(list.reduce((s, x) => s + x.km, 0));
  const done = sessions.reduce((s, x) => s + (matches.get(x)?.dist ?? 0), 0) / 1000;
  const optional = km(sessions.filter(s => s.optional));
  const race = sessions.length === 1 && sessions[0].type === 'race';
  const body = el('div', { class: 'scroll' });
  const fill = () => {
    if (body.childElementCount) return;
    body.append(el('table', {}, el('thead', {}, el('tr', {}, ...[['Day', 'l'], ['Session', 'l'], ['Planned pace'], ['Run', 'l'], ['Actual pace'], ['Heart rate']].map(([h, c]) => el('th', { class: c, scope: 'col' }, h)))),
      el('tbody', {}, ...sessions.map(s => row(s, matches.get(s))))));
  };
  const node = el('details', { class: 'week', ontoggle: () => node.open && fill() },
    el('summary', {}, el('b', {}, race ? 'Race' : `Week ${n}`),
      el('span', { class: 'muted' }, race ? day(first, false) : `${day(monday, false)} – ${day(sunday, false)}`),
      el('span', { class: 'km' }, `${first <= today() || done ? num(done, 1) + ' of ' : ''}${km(sessions.filter(s => !s.optional))} km`, optional ? el('span', { class: 'muted' }, ` + ${optional} optional`) : null)),
    body);
  if (open) { fill(); node.open = true; }
  return node;
}

export function program(plan, runs) {
  const { sessions } = plan, matches = match(sessions, runs), now = today();
  const next = sessions.find(s => at(s.date) >= now && !matches.has(s));
  const due = sessions.filter(s => !s.optional && (at(s.date) < now || matches.has(s)));
  const left = Math.round((at(plan.race) - now) / DAY);
  const weeks = Map.groupBy ? Map.groupBy(sessions, s => s.week) : sessions.reduce((m, s) => m.set(s.week, [...(m.get(s.week) ?? []), s]), new Map());
  const current = [...weeks].find(([, list]) => at(list.at(-1).date) >= now)?.[0];
  const show = ([n, list]) => week(n, list, matches, n === current);
  const near = [...weeks].filter(([n]) => !current || n <= current + 1), later = [...weeks].slice(near.length);
  const fact = (label, value, note) => el('div', { class: 'stat' }, el('span', {}, label), el('b', {}, value), note ? el('span', {}, note) : null);

  return el('section', { id: 'program' }, el('h2', {}, `Program: ${plan.title}`),
    el('div', { class: 'stats' },
      next ? fact('Next session', next.title, `${weekday(at(next.date))} ${day(at(next.date), false)}, ${next.pace} /km${next.optional ? ', optional' : ''}`) : null,
      fact('Key sessions done', `${due.filter(s => matches.has(s)).length} of ${due.length}`, `${sessions.filter(s => !s.optional).length} in the whole program`),
      fact('Race', left > 0 ? `${left} days` : left ? 'Finished' : 'Today', day(at(plan.race)))),
    ...near.map(show),
    later.length ? el('details', { class: 'later' }, el('summary', {}, `Later weeks (${later.length})`), ...later.map(show)) : null,
    el('details', { class: 'week' }, el('summary', {}, el('b', {}, 'Rules')), el('dl', {}, ...plan.rules.flatMap(([name, text]) => [el('dt', {}, name), el('dd', {}, text)]))));
}
