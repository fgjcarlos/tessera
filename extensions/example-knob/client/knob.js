// Browser module of the example knob. Plain JavaScript, no build step: any
// framework works as long as the default export mounts into `el`.
//   ctx.root   the widget's shadow root (add your <style> here)
//   ctx.props  label, unit, min, max, step (what the runtime's props() returned)
//   ctx.state  the last state ({ value }) or null
//   ctx.emit(event, value) / ctx.send(payload)  → the runtime's event()
const CSS = `
  .knob { height: 100%; display: grid; place-items: center; touch-action: none; user-select: none; }
  svg { height: 100%; max-height: 160px; aspect-ratio: 1; cursor: grab; outline: none; }
  svg:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 50%; }
  .track { fill: none; stroke: var(--line-strong); stroke-width: 8; stroke-linecap: round; }
  .arc { fill: none; stroke: var(--accent); stroke-width: 8; stroke-linecap: round; }
  .value { fill: var(--fg); font-size: 22px; font-weight: 650; text-anchor: middle; }
  .unit { fill: var(--muted); font-size: 11px; text-anchor: middle; }
`;
const START = 135; // degrees: the arc goes from 135° to 405°, clockwise
const SWEEP = 270;

const point = (deg, r = 40) => {
  const a = (deg * Math.PI) / 180;
  return [50 + r * Math.cos(a), 50 + r * Math.sin(a)];
};
const arc = (from, to) => {
  const [x1, y1] = point(from);
  const [x2, y2] = point(to);
  return `M ${x1} ${y1} A 40 40 0 ${to - from > 180 ? 1 : 0} 1 ${x2} ${y2}`;
};

export default function mount(el, ctx) {
  const style = document.createElement('style');
  style.textContent = CSS;
  ctx.root.append(style);
  el.innerHTML = `<div class="knob"><svg viewBox="0 0 100 100" tabindex="0" role="slider">
    <path class="track" d="${arc(START, START + SWEEP)}" /><path class="arc" />
    <text class="value" x="50" y="56"></text><text class="unit" x="50" y="72"></text></svg></div>`;
  const svg = el.querySelector('svg');
  const fill = el.querySelector('.arc');
  let props = ctx.props;
  let value = ctx.state?.value ?? props.min;
  // values emitted whose echo hasn't come back yet (#140): the echo of step N must not undo step N+1
  let sent = [];

  const clamp = (v) => {
    const { min, max, step } = props;
    const s = step > 0 ? Math.round((v - min) / step) * step + min : v;
    return Math.min(max, Math.max(min, Number(s.toFixed(6))));
  };
  function draw() {
    const { min, max, unit, label } = props;
    const f = max > min ? (value - min) / (max - min) : 0;
    fill.setAttribute('d', f > 0 ? arc(START, START + SWEEP * f) : '');
    el.querySelector('.value').textContent = String(value);
    el.querySelector('.unit').textContent = unit;
    svg.setAttribute('aria-label', label || 'Knob');
    svg.setAttribute('aria-valuemin', min);
    svg.setAttribute('aria-valuemax', max);
    svg.setAttribute('aria-valuenow', value);
  }
  function set(v, send) {
    const next = clamp(v);
    if (next === value) return;
    value = next;
    draw();
    if (send) {
      sent = [...sent.slice(-49), value];
      ctx.emit('change', value);
    }
  }

  // drag around the centre; arrow keys for keyboards
  function fromPointer(e) {
    const r = svg.getBoundingClientRect();
    let deg = (Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 180) / Math.PI;
    deg = (deg - START + 720) % 360;
    if (deg > SWEEP) deg = deg > SWEEP + (360 - SWEEP) / 2 ? 0 : SWEEP; // the gap at the bottom: nearest end
    return props.min + (deg / SWEEP) * (props.max - props.min);
  }
  let dragging = false;
  svg.addEventListener('pointerdown', (e) => {
    dragging = true;
    svg.setPointerCapture(e.pointerId);
    set(fromPointer(e), true);
  });
  svg.addEventListener('pointermove', (e) => dragging && set(fromPointer(e), true));
  svg.addEventListener('pointerup', () => (dragging = false));
  svg.addEventListener('keydown', (e) => {
    const step = props.step > 0 ? props.step : (props.max - props.min) / 100;
    const d = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step }[e.key];
    if (d === undefined) return;
    e.preventDefault();
    set(value + d, true);
  });
  draw();

  return {
    message(state) {
      if (!state || !Number.isFinite(state.value)) return;
      const i = sent.indexOf(state.value);
      sent = i < 0 ? [] : sent.slice(i + 1); // an echo drops itself and the older steps; anything else is news
      if (!dragging && !sent.length) {
        value = clamp(state.value);
        draw();
      }
    },
    props(next) {
      props = next;
      value = clamp(value);
      draw();
    },
    destroy() {},
  };
}
