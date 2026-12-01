import { untrack } from 'svelte';

// The server echoes every event of this browser back as `state` (#140), later than the user's next step.
// `sent` holds the values this widget emitted and the server has not echoed yet: while there are any, the
// widget shows the last one it sent; an incoming value that is in the list is an echo (it and the older steps
// are dropped from it, in order), anything else is a change from somewhere else and clears the list.
// Call it while a widget initialises; `read()` is the value in w.state.
export function echoGuard(read, same = (a, b) => a === b) {
  const sent = $state([]);
  $effect(() => {
    const v = read();
    untrack(() => {
      const i = sent.findIndex((x) => same(x, v));
      sent.splice(0, i < 0 ? sent.length : i + 1);
    });
  });
  return {
    /** The value to show: what the user last sent, until the server has caught up. */
    show: (server) => (sent.length ? sent[sent.length - 1] : server),
    busy: () => sent.length > 0,
    /** Call right before emitting `v`. */
    sent(v) {
      sent.push(v);
      if (sent.length > 50) sent.shift(); // a lost echo (rejected or offline) must not grow it for ever
    },
  };
}
