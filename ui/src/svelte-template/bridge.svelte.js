// Mounts a template compiled in the browser, with its props in a $state the
// tile updates (compiled with runes; see runtime.js).
import { mount, unmount } from 'svelte';
import Host from './Host.svelte';

/** Mounts a compiled template into `target`. `set(w)` passes new props/state. */
export function start(C, target, w, send, onerror) {
  const data = $state({ w });
  const app = mount(Host, { target, props: { C, data, send, onerror } });
  return {
    set(next) {
      data.w = next;
    },
    destroy() {
      unmount(app);
    },
  };
}
