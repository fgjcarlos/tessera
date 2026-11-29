'use strict';
// Node set `tessera-charts`: chart.
// See nodes/lib/hub.js for the shared hub and widget factory.

const tessera = require('./lib/hub');

module.exports = function (RED) {
  const { hub, defineWidget, num } = tessera(RED);

  defineWidget('tessera-chart', {
    props: (c) => ({
      label: c.label || 'Chart',
      unit: c.unit || '',
      window: num(c.window, 300),
      maxPoints: num(c.maxPoints, 2000),
    }),
    initial: () => ({ points: [] }),
    input(msg, w) {
      // [] clears; number appends a point to series msg.topic
      if (Array.isArray(msg.payload) && msg.payload.length === 0) {
        return w.setState({ points: [] }, msg);
      }
      const y = Number(msg.payload);
      if (isNaN(y)) return;
      const p = [Number(msg.timestamp) || Date.now(), msg.topic || 'value', y];
      const { maxPoints } = w.def.props;
      if (!(msg._client && msg._client.id)) {
        w.state.points.push(p);
        if (w.state.points.length > maxPoints) w.state.points.splice(0, w.state.points.length - maxPoints);
      }
      hub.deliver(msg, { t: 'append', id: w.node.id, points: [p] });
    },
  });
};
