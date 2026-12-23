// The browser part: plain JavaScript, no build. The default export draws the widget in `el`.
//   ctx.root   the shadow root: styles stay inside, and the colours of the theme (var(--accent)…) get in
//   ctx.props  what props() returned in the runtime
//   ctx.state  the last state, or null
//   ctx.emit(event, value)  → event() in the runtime
const CSS = `
  .box { display: flex; height: 100%; align-items: center; justify-content: space-between; gap: 12px; }
  .value { font-size: 32px; font-weight: 650; color: var(--fg); }
  .unit { margin-left: 4px; font-size: 14px; font-weight: 400; color: var(--muted); }
  button {
    width: 44px; height: 44px; border: 1px solid var(--line-strong); border-radius: 10px;
    background: var(--surface-2); color: var(--fg); font-size: 22px; cursor: pointer;
  }
  button:hover { border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button:disabled { opacity: 0.4; cursor: default; }
`;

export default function mount(el, ctx) {
  const style = document.createElement('style');
  style.textContent = CSS;
  ctx.root.append(style);
  el.innerHTML = `<div class="box">
    <button type="button" aria-label="Less">−</button>
    <div role="status"><span class="value"></span><span class="unit"></span></div>
    <button type="button" aria-label="More">+</button>
  </div>`;
  const [less, more] = el.querySelectorAll('button');
  let props = ctx.props;
  let state = ctx.state;

  function draw() {
    const value = state?.value;
    // textContent, never innerHTML: what comes in a message is text
    el.querySelector('.value').textContent = value ?? '–';
    el.querySelector('.unit').textContent = props.unit;
    less.disabled = value <= props.min;
    more.disabled = value >= props.max;
  }
  less.addEventListener('click', () => ctx.emit('step', -1));
  more.addEventListener('click', () => ctx.emit('step', 1));
  draw();

  return {
    // every new state
    message(next) {
      state = next;
      draw();
    },
    // msg.ui, or the inspector of the builder, changed the props
    props(next) {
      props = next;
      draw();
    },
    // stop timers and remove listeners of window or document here
    destroy() {},
  };
}
