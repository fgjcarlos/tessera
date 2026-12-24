'use strict';
// tessera-report (#315): a message with a period in, the shift report as a PDF out. The states and the trends come from
// the tag history, through Tessera's public API; the summary and the alarms come in the message.
const fs = require('node:fs');
const path = require('node:path');
const data = require('./lib/data');
const { writer, LANGS } = require('./lib/texts');
const { draw } = require('./lib/pdf');

const MAX_WAITING = 10; // reports asked for while one is made
const MAX_LOGO = 1024 * 1024;

const slug = (s) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

module.exports = function (RED) {
  const tessera = require('@fgjcarlos/node-red-tessera')(RED);

  // The file of a logo: the node's own, or the dashboard's when it is one Node-RED serves from a folder (httpStatic).
  // Nothing is ever downloaded: a report is made on plant networks too.
  function logoFile(own, url) {
    if (own) return path.resolve(RED.settings.userDir || '.', own);
    if (!url || /^https?:/i.test(url)) return '';
    let name;
    try {
      name = decodeURIComponent(url.split(/[?#]/)[0]);
    } catch {
      return '';
    }
    if (!name.startsWith('/')) return '';
    const folders = [].concat(RED.settings.httpStatic || []).map((s) => (typeof s === 'string' ? { path: s } : s));
    for (const f of folders) {
      if (!f || typeof f.path !== 'string') continue;
      const root = `/${f.root || ''}/`.replace(/\/+/g, '/');
      if (!name.startsWith(root)) continue;
      const file = path.resolve(f.path, name.slice(root.length));
      if (file.startsWith(path.resolve(f.path) + path.sep) && fs.existsSync(file)) return file;
    }
    return '';
  }
  async function logoOf(own, url) {
    const file = logoFile(own, url);
    if (!file) return null;
    const { size } = await fs.promises.stat(file);
    if (size > MAX_LOGO) throw new Error('it is over 1 MB');
    const image = await fs.promises.readFile(file);
    if (!/^(89504e47|ffd8)/.test(image.toString('hex', 0, 4))) {
      if (own) throw new Error('it is not a PNG or JPEG image');
      return null; // the dashboard's logo is often an SVG: the report goes without it
    }
    return image;
  }

  function ReportNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const tz = data.text(config.tz);
    const states = data.list(config.states).filter((r) => data.text(r?.tag));
    const trends = data.list(config.trends).filter((r) => data.text(r?.tag));
    const nameOf = (r) => data.text(r.label) || data.text(r.tag);
    const red = (text) => node.status({ fill: 'red', shape: 'ring', text });
    let closed = false;
    let waiting = 0;
    let last = Promise.resolve(); // one report at a time
    let complained = ''; // about the logo: once for each problem

    const problem =
      typeof tessera.readHistory !== 'function'
        ? 'needs Tessera 0.17 or later'
        : data.zoneOk(tz)
          ? ''
          : `time zone "${tz}" does not exist`;
    if (problem) red(problem);
    else node.status({});

    async function make(msg) {
      const asked = data.requestOf(msg.payload, { tz });
      const dash = tessera.dashboard(config.base) || { title: 'Tessera', lang: '', accent: undefined, logo: '' };
      const w = writer(LANGS.includes(config.lang) ? config.lang : dash.lang, tz);
      const { from, to } = asked;
      const badLogo = (err) => {
        if (complained !== err.message) node.warn(`the report has no logo: ${err.message}`);
        complained = err.message;
      };
      const logo = await logoOf(data.text(config.logo), dash.logo).catch(badLogo);
      const report = { ...asked, title: data.text(config.title) || w.t('Shift report'), app: dash.title };
      report.states = [];
      for (const r of states) {
        const found = await data.statesOf(tessera.readHistory, data.text(r.tag), from, to);
        report.states.push({ label: nameOf(r), names: data.namesOf(r.names), ...found });
      }
      report.trends = [];
      for (const r of trends) {
        const found = await data.trendOf(tessera.readHistory, data.text(r.tag), from, to);
        report.trends.push({ label: nameOf(r), unit: data.text(r.unit), ...found });
      }
      const look = { size: config.size === 'LETTER' ? 'LETTER' : 'A4', accent: dash.accent, logo, tz, onlogo: badLogo };
      const pdf = await draw(report, look, w);
      const name = [report.title, w.day(from), asked.slot || w.hm(from)].map(slug).filter(Boolean).join('-');
      node.status({ fill: 'green', shape: 'dot', text: `${asked.slot || w.day(from)} · ${w.hm(from)}–${w.hm(to)}` });
      return { payload: pdf, filename: `${name}.pdf` };
    }

    node.on('input', (msg, send, done) => {
      // tessera-schedule also says when a shift starts: wired straight to this node, only its end makes a report
      if (msg.payload?.event === 'start') return done();
      if (problem) return done(new Error(problem));
      if (waiting >= MAX_WAITING) return done(new Error(`${MAX_WAITING} reports are waiting: this one is not made`));
      waiting++;
      last = last.then(async () => {
        if (closed) return done();
        node.status({ fill: 'blue', shape: 'dot', text: 'making the report…' });
        try {
          const made = await make(msg);
          if (!closed) send(Object.assign(msg, made));
          done();
        } catch (err) {
          red(String(err.message).slice(0, 80));
          done(err);
        } finally {
          waiting--;
        }
      });
    });
    node.on('close', () => {
      closed = true;
    });
  }
  RED.nodes.registerType('tessera-report', ReportNode);
};
