<script module>
  import '@fontsource-variable/inter';
  import { iconConfig } from '../../../ui/src/lib/Icon.svelte';

  // Same setup as Demo.svelte: icons are served by the docs site.
  iconConfig.base = `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}icons/`;
</script>

<script>
  // Live demo of tessera-notification: buttons send the same `notify`
  // messages the runtime sends; dialog answers show the output msg.
  import { onDestroy } from 'svelte';
  import { dispatch, devtools } from '../../../ui/src/lib/store.svelte.js';
  import Notifications from '../../../ui/src/shell/Notifications.svelte';
  import Icon from '../../../ui/src/lib/Icon.svelte';

  const id = `demo-note-${Math.random().toString(36).slice(2, 8)}`;
  let out = $state(null);
  let n = 0;

  const prev = devtools.onEmit;
  devtools.onEmit = (wid, event, value) => {
    if (wid !== id) return prev?.(wid, event, value);
    out = { payload: value.action, topic: 'confirm', _client: { id: 'c1-demo' } };
  };
  onDestroy(() => (devtools.onEmit = prev));

  const send = (m) =>
    dispatch({
      t: 'notify',
      id,
      key: `${id}:${++n}`,
      timeout: 5,
      position: 'top-right',
      ok: 'OK',
      cancel: 'Cancel',
      ...m,
    });

  const examples = [
    {
      label: 'Info',
      icon: 'info',
      m: { kind: 'toast', type: 'info', title: 'Shift change', text: 'Line 2 handed over to the night shift.' },
    },
    {
      label: 'Success',
      icon: 'circle-check',
      m: { kind: 'toast', type: 'success', title: 'Recipe saved', text: 'Olive oil 1 L · batch B-2041' },
    },
    {
      label: 'Warning',
      icon: 'triangle-alert',
      m: {
        kind: 'toast',
        type: 'warning',
        title: 'Tank 3 at 85 %',
        text: 'Plan a transfer in the next hour.',
        position: 'bottom-right',
      },
    },
    {
      label: 'Error',
      icon: 'circle-x',
      m: {
        kind: 'toast',
        type: 'error',
        title: 'Pump P-101 tripped',
        text: 'Overcurrent. Check the motor protection.',
        timeout: 0,
      },
    },
    {
      label: 'Dialog',
      icon: 'message-square-warning',
      m: {
        kind: 'dialog',
        type: 'warning',
        title: 'Stop line 2?',
        text: 'The current batch will be put on hold.',
        ok: 'Stop line',
        cancel: 'Keep running',
      },
    },
  ];
</script>

<!-- renders on <body> (outside Starlight's prose styles); docs.css resets .nt-root -->
<Notifications />

<div class="not-content tessera-demo framed">
  <div class="btns">
    {#each examples as e (e.label)}
      <button onclick={() => send(e.m)}><Icon name={e.icon} size={15} />{e.label}</button>
    {/each}
  </div>
  <div class="log" class:has={out}>
    <span class="k">output</span>
    {#if out}
      <code>msg.payload = <b>{JSON.stringify(out.payload)}</b>, msg.topic = "confirm"</code>
    {:else}
      <span class="hint">answer the dialog…</span>
    {/if}
  </div>
</div>

<style>
  .tessera-demo {
    margin-block: 1.25rem;
    overflow: hidden;
    border-radius: 14px;
    border: 1px solid var(--line-strong);
    font-family: var(--font-sans);
    color: var(--fg);
  }
  .btns {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 22px 20px;
    background: var(--bg);
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 36px;
    padding: 0 14px;
    border-radius: 9px;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    color: var(--fg);
    font-size: 13.5px;
    font-weight: 550;
    cursor: pointer;
  }
  button:hover {
    border-color: var(--accent);
  }
  .log {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 10px 16px;
    border-top: 1px solid var(--line);
    background: var(--surface);
    font-size: 12.5px;
  }
  .k {
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .hint {
    color: var(--faint);
  }
</style>
