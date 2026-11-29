'use strict';
// Node set `tessera-advanced`: custom components (template, in HTML or Svelte).
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

module.exports = function (RED) {
  const { defineWidget, pick } = tessera(RED);

  // Template: the author's HTML, CSS and script, rendered in the browser. The
  // last message is stored and replayed; the script's send(payload) is the output.
  defineWidget('tessera-template', {
    props: (c) => ({
      label: c.label || '',
      icon: c.uiIcon || '',
      format: pick(c.format, ['html', 'svelte'], 'html'),
      frame: c.frame !== false,
      template: typeof c.template === 'string' ? c.template : '',
    }),
    initial: () => null,
    input(msg, w) {
      w.setState({ payload: msg.payload, topic: msg.topic }, msg);
    },
    event(ev, value, w, clientId) {
      if (ev === 'send') w.emit(value, clientId);
    },
  });
};
