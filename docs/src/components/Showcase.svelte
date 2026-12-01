<script>
  import Demo from './Demo.svelte';

  const cells = [
    {
      w: 3,
      h: 1,
      type: 'stat',
      props: { label: 'Temperature', icon: 'thermometer', unit: '°C', decimals: 1, warn: 28, alarm: 31 },
      sim: { base: 24, amp: 0.3 },
    },
    {
      w: 3,
      h: 1,
      type: 'stat',
      props: { label: 'Pressure', icon: 'gauge', unit: 'bar', decimals: 2 },
      sim: { base: 2.1, amp: 0.05 },
    },
    {
      w: 3,
      h: 1,
      type: 'stat',
      props: { label: 'Flow', icon: 'waves', unit: 'm³/h', decimals: 1 },
      sim: { base: 38, amp: 1.2 },
    },
    {
      w: 3,
      h: 1,
      type: 'stat',
      props: { label: 'Dissolved O₂', icon: 'droplets', unit: 'mg/L', decimals: 2 },
      sim: { base: 8.1, amp: 0.08 },
    },
    {
      w: 3,
      h: 3,
      type: 'gauge',
      props: { label: 'Water temperature', unit: '°C', min: 0, max: 40, decimals: 1, warn: 28, alarm: 31 },
      sim: { base: 24, amp: 0.6 },
    },
    {
      w: 9,
      h: 3,
      type: 'chart',
      props: { label: 'Temperature vs setpoint', unit: '°C', window: 120, maxPoints: 400 },
      sim: { base: 24, amp: 0.25, series: ['Temperature', 'Setpoint'], offset: 0.6 },
    },
    {
      w: 3,
      h: 1,
      type: 'status',
      props: {
        label: 'Feeder',
        style: 'pill',
        states: [
          { value: 'running', label: 'Running', color: 'success', icon: 'play', blink: false },
          { value: 'fault', label: 'Fault', color: 'danger', icon: 'triangle-alert', blink: true },
        ],
      },
      state: { value: 'running' },
    },
    {
      w: 3,
      h: 1,
      type: 'progress',
      props: {
        label: 'Feed silo',
        min: 0,
        max: 100,
        decimals: 0,
        icon: 'cylinder',
        unit: '%',
        warn: 85,
        alarm: 95,
        showValue: true,
      },
      sim: { base: 64, amp: 0.4 },
    },
    {
      w: 3,
      h: 1,
      type: 'text',
      props: { label: 'Last feeding', icon: 'clock', format: '{{payload}}' },
      state: { value: '12.4 kg · 14:30' },
    },
    {
      w: 3,
      h: 1,
      type: 'dropdown',
      props: {
        label: 'Mode',
        icon: 'list',
        options: [
          { label: 'Automatic', value: 'auto', type: 'str' },
          { label: 'Manual', value: 'manual', type: 'str' },
          { label: 'Maintenance', value: 'maint', type: 'str' },
        ],
      },
      state: { value: 'auto' },
    },
    { w: 3, h: 1, type: 'switch', props: { label: 'Main pump', icon: 'power' }, state: { value: true } },
    { w: 3, h: 1, type: 'switch', props: { label: 'Aerator', icon: 'fan' }, state: { value: false } },
    {
      w: 3,
      h: 1,
      type: 'slider',
      props: { label: 'Setpoint', min: 15, max: 35, step: 0.5, unit: '°C' },
      state: { value: 24 },
    },
    {
      w: 3,
      h: 1,
      type: 'button',
      props: {
        label: 'Reset alarms',
        icon: 'bell-off',
        variant: 'outline',
        color: 'danger',
        size: 'lg',
        confirm: 'Reset all alarms?',
      },
    },
  ];
  const spanSm = (c) => (c.w <= 3 && c.h === 1 && ['stat', 'switch', 'button'].includes(c.type) ? 2 : 4);
</script>

<div class="not-content showcase">
  <div class="bar">
    <span class="dots"><i></i><i></i><i></i></span>
    <span class="url">localhost:1880/tessera</span>
  </div>
  <div class="body">
    <div class="board">
      {#each cells as c}
        <div class="cell" style:--w={c.w} style:--w-sm={spanSm(c)} style:--h={c.h}>
          <Demo type={c.type} props={c.props} state={c.state} sim={c.sim} height={c.h} width={4000} bare log={false} />
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .showcase {
    border: 1px solid var(--line-strong);
    border-radius: 14px;
    overflow: hidden;
    background: var(--bg);
    box-shadow: 0 30px 80px -30px rgb(0 0 0 / 0.5);
    margin-block: 2rem;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 14px;
    height: 38px;
    padding: 0 14px;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .dots {
    display: flex;
    gap: 6px;
  }
  .dots i {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--surface-3);
  }
  .url {
    font-size: 12px;
    color: var(--faint);
    font-family: var(--font-sans);
  }
  .body {
    padding: 16px;
  }
  /* the board's wide layout is a container query in tokens.css; the docs have no container: window width */
  @media (min-width: 768px) {
    .board {
      grid-template-columns: repeat(var(--grid-cols, 12), minmax(0, 1fr));
      gap: 16px;
    }
    .cell {
      grid-column: span var(--w);
    }
  }
  .showcase :global(.tessera-demo) {
    margin: 0;
    height: 100%;
  }
  .showcase :global(.tessera-demo .stage) {
    height: 100%;
  }
  .showcase :global(.tessera-demo .stage > div) {
    height: 100% !important;
  }
</style>
