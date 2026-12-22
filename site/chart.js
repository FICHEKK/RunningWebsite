// Small SVG charts with a shared tooltip.
const NS = 'http://www.w3.org/2000/svg';
const tip = document.getElementById('tip');

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v);
  }
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
}

function svg(tag, attrs, parent, text) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  parent?.append(node);
  return node;
}

export function showTip({ title, rows }, x, y) {
  tip.replaceChildren(
    el('p', {}, title),
    ...rows.map(([value, label, color]) =>
      el('div', {}, color ? el('i', { style: `background:${color}` }) : null, el('b', {}, value), el('span', {}, label))),
  );
  tip.hidden = false;
  const { width, height } = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, x + 14 + width > innerWidth ? x - width - 14 : x + 14) + 'px';
  tip.style.top = Math.max(8, Math.min(innerHeight - height - 8, y - height - 10)) + 'px';
}
export const hideTip = () => { tip.hidden = true; };

const STEPS = {
  number: [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000],
  pace: [5, 10, 15, 30, 60, 120, 300],
};

/* options:
   data, x(d), marks: [{ type: bar|dot|line|area, y(d), color }], xTicks: [{ x, label }],
   fmt(y), tip(d), label; optional: steps, zero, invert, domain, band, height, click(d), hover(i) */
export function chart(box, o) {
  const ys = o.marks.flatMap(m => o.data.map(m.y)).filter(v => v !== null && v !== undefined);
  if (!ys.length) { box.replaceChildren(el('p', { class: 'muted empty' }, 'No data for this selection')); return { point() {} }; }

  const W = box.clientWidth, H = o.height ?? 200, top = 10, bottom = 24, right = 10;
  let [lo, hi] = o.domain ?? [Math.min(...ys), Math.max(...ys)];
  if (o.zero) lo = 0;
  if (hi - lo < 1) { hi += 1; if (!o.zero) lo -= 1; }
  const steps = STEPS[o.steps ?? 'number'];
  const step = steps.find(s => (hi - lo) / s <= 4) ?? steps.at(-1);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);

  const left = Math.max(...ticks.map(t => o.fmt(t).length)) * 7 + 12;
  const xs = o.data.map(o.x), pad = o.band ? o.band / 2 : 0;
  const x0 = (o.xDomain?.[0] ?? xs[0]) - pad, x1 = (o.xDomain?.[1] ?? xs.at(-1)) + pad;
  const inset = o.band ? 0 : 6;
  const X = v => left + inset + (x1 === x0 ? .5 : (v - x0) / (x1 - x0)) * (W - left - right - 2 * inset);
  const Y = v => { const f = (v - lo) / (hi - lo); return top + (o.invert ? f : 1 - f) * (H - top - bottom); };
  const base = H - bottom;

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', tabindex: 0, 'aria-label': o.label });
  if (o.click) root.style.cursor = 'pointer';
  for (const t of ticks) {
    svg('line', { x1: left, x2: W - right, y1: Y(t), y2: Y(t), stroke: 'var(--grid)' }, root);
    svg('text', { x: left - 8, y: Y(t) + 4, 'text-anchor': 'end' }, root, o.fmt(t));
  }
  let lastEnd = -Infinity;
  for (const t of o.xTicks) {
    const half = t.label.length * 3.4, x = Math.min(W - half - 2, Math.max(half, X(t.x)));
    if (X(t.x) < left - 1 || X(t.x) > W - right + 1 || x - half < lastEnd + 6) continue;
    svg('text', { x, y: H - 6, 'text-anchor': 'middle' }, root, t.label);
    lastEnd = x + half;
  }

  const clip = 'c' + Math.random().toString(36).slice(2);
  svg('rect', { x: 0, y: top - 6, width: W, height: base - top + 6.5 }, svg('clipPath', { id: clip }, svg('defs', {}, root)));
  const plot = svg('g', { 'clip-path': `url(#${clip})` }, root);
  const bars = [];
  for (const m of o.marks) {
    if (m.type === 'bar') {
      const w = Math.max(1, Math.min(24, (X(x0 + o.band) - X(x0)) - 2));
      o.data.forEach((d, i) => {
        const v = m.y(d);
        if (!v) return;
        const x = X(xs[i]) - w / 2, y = Y(v), r = Math.min(4, w / 2, base - y);
        bars[i] = svg('path', { fill: m.color, d: `M${x},${base}V${y + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${base}z` }, plot);
      });
    } else if (m.type === 'dot') {
      o.data.forEach((d, i) => {
        if (m.y(d) != null) svg('circle', { cx: X(xs[i]), cy: Y(m.y(d)), r: 4, fill: m.color, 'fill-opacity': .32 }, plot);
      });
    } else {
      let path = '', run = [];
      const flush = () => {
        if (!run.length) return;
        const line = 'M' + run.map(p => p.join(',')).join('L');
        path += line;
        if (m.type === 'area') svg('path', { d: `${line}V${base}H${run[0][0]}z`, fill: m.color, 'fill-opacity': .1 }, plot);
        run = [];
      };
      o.data.forEach((d, i) => { const v = m.y(d); if (v == null) flush(); else run.push([X(xs[i]).toFixed(1), Y(v).toFixed(1)]); });
      flush();
      svg('path', { d: path, fill: 'none', stroke: m.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, plot);
    }
  }

  const cross = svg('line', { y1: top, y2: base, stroke: 'var(--ink-2)', visibility: 'hidden' }, root);
  const dots = o.marks.filter(m => m.type !== 'bar').map(m =>
    [m, svg('circle', { r: 5, fill: m.color, stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' }, root)]);
  let current = null;

  function point(i) {
    if (bars[current]) bars[current].style.opacity = '';
    current = i;
    const on = i !== null;
    cross.setAttribute('visibility', on && !o.band ? 'visible' : 'hidden');
    if (on) { cross.setAttribute('x1', X(xs[i])); cross.setAttribute('x2', X(xs[i])); if (bars[i]) bars[i].style.opacity = .7; }
    for (const [m, dot] of dots) {
      const v = on ? m.y(o.data[i]) : null;
      const inside = v != null && v >= lo && v <= hi;
      dot.setAttribute('visibility', inside ? 'visible' : 'hidden');
      if (inside) { dot.setAttribute('cx', X(xs[i])); dot.setAttribute('cy', Y(v)); }
    }
  }
  function select(i, clientX, clientY) {
    point(i);
    o.hover?.(i);
    if (i === null) return hideTip();
    const r = root.getBoundingClientRect();
    showTip(o.tip(o.data[i]), clientX ?? r.left + X(xs[i]), clientY ?? r.top + top + 20);
  }
  function nearest(e) {
    const r = root.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const scatter = o.marks.find(m => m.type === 'dot');
    let best = 0, bestD = Infinity;
    xs.forEach((x, i) => {
      const dx = X(x) - px, y = scatter ? scatter.y(o.data[i]) : null;
      const d = scatter ? dx * dx * 4 + (y == null ? 1e9 : (Y(y) - py) ** 2) : dx * dx;
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }
  root.addEventListener('pointermove', e => select(nearest(e), e.clientX, e.clientY));
  root.addEventListener('pointerleave', () => select(null));
  root.addEventListener('blur', () => select(null));
  root.addEventListener('click', e => o.click?.(o.data[nearest(e)]));
  root.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = current === null ? xs.length - 1 : current + (e.key === 'ArrowRight' ? 1 : -1);
      select(Math.max(0, Math.min(xs.length - 1, next)));
    } else if (e.key === 'Enter' && current !== null) o.click?.(o.data[current]);
    else if (e.key === 'Escape') select(null);
  });
  box.replaceChildren(root);
  return { point };
}
