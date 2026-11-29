// The Svelte runtime for templates compiled in the browser (#68), built on its
// own by ui/scripts/build-svelte.mjs into dist/svelte/runtime.js: a separate
// copy, so the dashboard's core bundle doesn't carry the parts only templates use.
import * as svelte from 'svelte';
import * as internal from 'svelte/internal/client';
import 'svelte/internal/init-operations';
import * as animate from 'svelte/animate';
import * as attachments from 'svelte/attachments';
import * as easing from 'svelte/easing';
import * as events from 'svelte/events';
import * as motion from 'svelte/motion';
import * as reactivity from 'svelte/reactivity';
import * as store from 'svelte/store';
import * as transition from 'svelte/transition';

/** What compiled templates may import. */
export const modules = {
  svelte,
  'svelte/internal/client': internal,
  'svelte/internal/disclose-version': {},
  'svelte/internal/init-operations': {}, // side effect, run above
  'svelte/animate': animate,
  'svelte/attachments': attachments,
  'svelte/easing': easing,
  'svelte/events': events,
  'svelte/motion': motion,
  'svelte/reactivity': reactivity,
  'svelte/store': store,
  'svelte/transition': transition,
};

export { start } from './bridge.svelte.js';
