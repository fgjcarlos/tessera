'use strict';
// Draws the report with pdfkit. The drawing is cut in short steps with a turn of the event loop between them, so
// Node-RED goes on with the flow meanwhile.
const path = require('node:path');
const PDFDocument = require('pdfkit');
const { offset } = require('./data');

const FONTS = path.join(__dirname, '..', 'fonts');
const INK = '#1f2933';
const MUTED = '#5b6670';
const LINE = '#d9dee3';
const FAINT = '#eef1f4';
const STATE = { ok: '#2e9d5b', warn: '#d99a00', danger: '#d64545', info: '#3b78d8', off: '#aab3bc' };
const MORE = ['#3b78d8', '#8b5cd6', '#0f9aa8', '#d9772b', '#b5559c', '#7a8a2a']; // states with no colour of their own
const PRIORITY = [STATE.danger, '#d9772b', STATE.warn, STATE.info];
const MARGIN = 40;
const FOOT = 34; // what the page number takes, above the margin
const MAX_ALARMS = 300;
const MINUTE = 6e4;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440, 2880, 7200].map((m) => m * MINUTE);

const turn = () => new Promise((resolve) => setImmediate(resolve));

// Throws what is wrong with a logo. It is tried on a document that is thrown away: one with a damaged image never ends.
// A PNG is decoded in one go, so its size has a limit.
function checkLogo(image) {
  if (image.length > 24 && image.readUInt32BE(0) === 0x89504e47) {
    const pixels = image.readUInt32BE(16) * image.readUInt32BE(20);
    if (pixels > 2e6) throw new Error('it is over 2 megapixels');
  }
  try {
    new PDFDocument().image(image, 0, 0);
  } catch (err) {
    throw new Error(`the image is damaged (${err?.message ?? err})`);
  }
}

/** Times for the axis, round ones on the clock of the zone, at most `max`. */
function ticksOf(from, to, tz, max) {
  const step = STEPS.find((s) => (to - from) / s <= max) ?? STEPS.at(-1);
  const off = offset(from, tz);
  const out = [];
  for (let t = Math.ceil((from + off) / step) * step - off; t <= to; t += step) out.push(t);
  return { step, ticks: out };
}

/** Round numbers around [min, max]: `{ lo, hi, ticks }`. */
function scaleOf(min, max) {
  if (min === max) [min, max] = min === 0 ? [0, 1] : [min - Math.abs(min) * 0.1, max + Math.abs(max) * 0.1];
  const raw = (max - min) / 3;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * unit).find((s) => s >= raw);
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let i = 0; lo + i * step <= hi + step / 1e6; i++) ticks.push(Number((lo + i * step).toPrecision(12)));
  return { lo, hi, ticks };
}

/**
 * -> Buffer. `report`: `{ title, app, from, to, live, slot, summary, alarms, states: [{ label, names, bands, unknown }],
 * trends: [{ label, unit, points, min, max, unknown, other }] }`; `look`: `{ size, accent, logo (Buffer) }`; `w`: the
 * writer of texts.js. `onlogo(err)`: the logo could not be drawn, the report goes without it.
 */
async function draw(report, { size = 'A4', accent = '#0a6e66', logo = null, tz = '', now = Date.now(), onlogo }, w) {
  const { t } = w;
  const { from, to } = report;
  const doc = new PDFDocument({
    size,
    margin: MARGIN,
    bufferPages: true, // the number of pages goes on each of them
    lang: w.lang,
    displayTitle: true,
    info: { Title: [report.title, report.slot, w.day(from)].filter(Boolean).join(' · '), Creator: 'Tessera' },
  });
  const chunks = [];
  const finished = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', resolve);
    doc.on('error', reject);
  });
  doc.registerFont('regular', path.join(FONTS, 'Inter-Regular.ttf'));
  doc.registerFont('bold', path.join(FONTS, 'Inter-SemiBold.ttf'));
  const left = MARGIN;
  const width = doc.page.width - 2 * MARGIN;
  const right = left + width;
  const bottom = doc.page.height - MARGIN - FOOT;
  let y = MARGIN;

  // one line of text, cut with an ellipsis; it does not move `y`
  const line = (s, x, top, { font = 'regular', size: pt = 9, color = INK, width: max = right - x, align } = {}) => {
    doc.font(font).fontSize(pt).fillColor(color);
    doc.text(String(s), x, top, { width: max, height: pt * 1.4, ellipsis: true, lineBreak: true, align });
  };
  const measure = (s, font, pt) => doc.font(font).fontSize(pt).widthOfString(String(s));
  const room = (h) => {
    if (y + h <= bottom) return false;
    doc.addPage();
    y = MARGIN;
    return true;
  };
  const heading = (name, needs = 60) => {
    if (y > MARGIN) y += 14;
    room(24 + needs);
    line(t(name), left, y, { font: 'bold', size: 13 });
    y += 24;
  };
  const note = (s, x = left) => {
    line(s, x, y, { color: MUTED });
    y += 16;
  };
  let plot = left; // where a plot starts; it ends at `right`
  const x = (ms) => plot + ((ms - from) / (to - from)) * (right - plot);
  const manyDays = w.day(from) !== w.day(to);
  // hours under a plot that goes from `top` to `base`
  const { step, ticks } = ticksOf(from, to, tz, 9);
  const axis = (top, base, labels = true) => {
    doc.lineWidth(0.5).strokeColor(LINE);
    for (const at of ticks) doc.moveTo(x(at), top).lineTo(x(at), base).stroke();
    if (!labels) return;
    for (const at of ticks) {
      const name = step >= 1440 * MINUTE ? w.dayMonth(at) : w.hm(at);
      const half = measure(name, 'regular', 7) / 2 + 1;
      const middle = Math.min(right - half, Math.max(plot + half, x(at)));
      line(name, middle - half, base + 3, { size: 7, color: MUTED, width: half * 2 + 2 });
    }
  };

  // ---- the head
  if (logo) {
    try {
      checkLogo(logo);
      doc.image(logo, right - 130, y, { fit: [130, 40], align: 'right', valign: 'top' });
    } catch (err) {
      logo = null;
      onlogo?.(err);
    }
  }
  const room4 = width - (logo ? 145 : 0);
  line(report.app, left, y, { color: MUTED, width: room4 });
  line(report.title, left, y + 13, { font: 'bold', size: 20, width: room4 });
  y += 46;
  await turn();
  const period = manyDays
    ? `${w.long(from)}, ${w.hm(from)} – ${w.long(to)}, ${w.hm(to)}`
    : `${w.long(from)}, ${w.hm(from)} – ${w.hm(to)}`;
  if (report.slot) {
    line(report.slot, left, y, { font: 'bold', size: 11 });
    y += 16;
  }
  line(`${period} (${w.zone})`, left, y, { color: MUTED });
  y += 14;
  if (report.live) {
    line(t('until {time}, the period has not ended', { time: w.hm(to) }), left, y, { color: MUTED });
    y += 14;
  }
  doc.rect(left, y + 2, width, 2).fill(accent);
  y += 8;
  await turn();

  // ---- summary
  heading('Summary', 50);
  if (!report.summary?.length) note(t('The message has no summary.'));
  else {
    const gap = 10;
    const cols = Math.min(4, report.summary.length);
    const w1 = (width - gap * (cols - 1)) / cols;
    for (let i = 0; i < report.summary.length; i += cols) {
      room(52);
      for (const [k, it] of report.summary.slice(i, i + cols).entries()) {
        const x0 = left + k * (w1 + gap);
        doc.lineWidth(0.75).strokeColor(LINE).roundedRect(x0, y, w1, 44, 4).stroke();
        line(it.label, x0 + 9, y + 7, { size: 8, color: MUTED, width: w1 - 18 });
        const value = typeof it.value === 'number' ? w.number(it.value) : it.value;
        line(value, x0 + 9, y + 20, { font: 'bold', size: 14, width: w1 - 18 });
        const used = measure(value, 'bold', 14) + 4;
        if (it.unit && used < w1 - 26) line(it.unit, x0 + 9 + used, y + 25, { color: MUTED, width: w1 - 18 - used });
      }
      y += 52;
      await turn();
    }
  }

  // ---- states
  heading('States', 70);
  if (!report.states.length) note(t('No state tags are set in the node.'));
  for (const s of report.states) {
    room(62);
    line(s.label, left, y, { font: 'bold' });
    y += 14;
    if (!s.bands.length) {
      note(t(s.unknown ? 'No history node records this tag.' : 'No data in this period.'));
      y += 4;
      continue;
    }
    // each state keeps its colour along the bar: its own, that of true and false, or the next free one
    const states = new Map(); // value -> { label, color, ms }
    let next = 0;
    for (const b of s.bands) {
      if (!states.has(b.value)) {
        const own = s.names.get(b.value);
        const truth = { true: ['On', 'ok'], false: ['Off', 'off'] }[b.value];
        const label = b.value === null ? t('No data') : (own?.label ?? (truth ? t(truth[0]) : b.value));
        const color = b.value === null ? FAINT : STATE[own?.color ?? truth?.[1]];
        states.set(b.value, { label, color: color ?? MORE[next++ % MORE.length], ms: 0 });
      }
      states.get(b.value).ms += b.to - b.from;
    }
    axis(y, y + 21);
    // a turn every so often: a chattering signal has thousands of bands
    for (const [i, b] of s.bands.entries()) {
      const w0 = Math.max(0.3, x(b.to) - x(b.from));
      doc.rect(x(b.from), y, w0, 18).fill(states.get(b.value).color);
      if (i % 500 === 499) await turn();
    }
    doc.lineWidth(0.5).strokeColor(LINE).rect(left, y, width, 18).stroke();
    y += 34;
    let x0 = left;
    for (const { label, color, ms } of [...states.values()].sort((a, b) => b.ms - a.ms).slice(0, 12)) {
      const words = `${label}  ${w.duration(ms)} (${w.number(Math.round((ms / (to - from)) * 1000) / 10)} %)`;
      const need = Math.min(width, measure(words, 'regular', 8) + 24);
      if (x0 > left && x0 + need > right) {
        x0 = left;
        y += 12;
      }
      doc
        .lineWidth(0.5)
        .rect(x0, y + 1.5, 7, 7)
        .fillAndStroke(color, color === FAINT ? MUTED : color);
      line(words, x0 + 11, y, { size: 8, width: need - 11 });
      x0 += need;
    }
    y += 20;
    await turn();
  }

  // ---- alarms
  heading('Alarms', 50);
  const alarms = report.alarms;
  if (!alarms) note(t('The message has no list of alarms.'));
  else if (!alarms.length) note(t('No alarms in this period.'));
  else {
    const names = ['Critical', 'Major', 'Minor', 'Info'];
    const counts = names.map((n, i) => [n, alarms.filter((a) => a.priority === i + 1).length]).filter(([, n]) => n);
    note(counts.map(([n, c]) => `${t(n)}: ${c}`).join('   '));
    const cols = [left, left + 88, left + 176, left + 256];
    const titles = () => {
      ['Start', 'Duration', 'Priority', 'Alarm'].forEach((n, i) => {
        line(t(n), cols[i], y, { size: 8, color: MUTED, width: (cols[i + 1] ?? right) - cols[i] - 6 });
      });
      y += 13;
      doc.lineWidth(0.5).strokeColor(LINE).moveTo(left, y).lineTo(right, y).stroke();
      y += 4;
    };
    titles();
    for (const [i, a] of alarms.slice(0, MAX_ALARMS).entries()) {
      doc.font('regular').fontSize(9);
      const h = Math.min(38, doc.heightOfString(a.text, { width: right - cols[3] })); // three lines at most
      if (room(h + 5)) titles();
      const start = a.from ?? null;
      const when = start === null ? t('earlier') : manyDays || start < from ? `${w.dayMonth(start)} ` : '';
      line(start === null ? when : when + w.hms(start), cols[0], y, { width: 84 });
      const lasted = a.to === null ? t('still active') : start === null ? '–' : w.duration(a.to - start);
      line(lasted, cols[1], y, { width: 84 });
      doc.circle(cols[2] + 3.5, y + 5.5, 3).fill(PRIORITY[a.priority - 1]);
      line(t(names[a.priority - 1]), cols[2] + 11, y, { width: 66 });
      doc.font('regular').fontSize(9).fillColor(INK);
      doc.text(a.text, cols[3], y, { width: right - cols[3], height: h + 1, ellipsis: true });
      y += h + 5;
      if (i % 10 === 9) await turn();
    }
    if (alarms.length > MAX_ALARMS) note(t('and {n} more', { n: alarms.length - MAX_ALARMS }));
  }
  await turn();

  // ---- trends
  heading('Trends', 130);
  plot = left + 34; // the numbers of the scale go before it
  if (!report.trends.length) note(t('No trend tags are set in the node.'));
  for (const s of report.trends) {
    const any = s.min <= s.max;
    room(any ? 132 : 40);
    const unit = s.unit ? ` ${s.unit}` : '';
    const range = any && `${t('min')} ${w.number(s.min)}${unit}   ${t('max')} ${w.number(s.max)}${unit}`;
    const need = range ? measure(range, 'regular', 9) + 4 : 0;
    line(s.label, left, y, { font: 'bold', width: width - need - 10 });
    if (range) line(range, right - need, y, { color: MUTED, width: need, align: 'right' });
    y += 16;
    if (!any) {
      const why = s.unknown
        ? 'No history node records this tag.'
        : s.other
          ? 'The values of this tag are not numbers.'
          : 'No data in this period.';
      note(t(why));
      y += 6;
      continue;
    }
    const base = y + 88;
    const { lo, hi, ticks: marks } = scaleOf(s.min, s.max);
    const at = (v) => base - ((v - lo) / (hi - lo)) * 88;
    axis(y, base);
    for (const v of marks) doc.lineWidth(0.5).strokeColor(LINE).moveTo(plot, at(v)).lineTo(right, at(v)).stroke();
    for (const v of marks) line(w.number(v), left, at(v) - 4.5, { size: 7, color: MUTED, width: 30, align: 'right' });
    doc.lineWidth(1.1).lineJoin('round').strokeColor(accent);
    let pen = false;
    for (const [ms, v] of s.points) {
      if (v === null) pen = false;
      else if (pen) doc.lineTo(x(ms), at(v));
      else {
        doc.moveTo(x(ms), at(v));
        pen = true;
      }
    }
    doc.stroke();
    y = base + 24;
    await turn();
  }

  // ---- the foot of each page
  const { count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i);
    const top = doc.page.height - MARGIN - 10;
    const made = t('Made on {time}', { time: `${w.day(now)} ${w.hm(now)}` });
    line(`${made} · ${report.app}`, left, top, { size: 7, color: MUTED, width: width - 90 });
    line(t('Page {n} of {total}', { n: i + 1, total: count }), right - 85, top, {
      size: 7,
      color: MUTED,
      width: 85,
      align: 'right',
    });
    if (i % 5 === 4) await turn();
  }
  doc.end();
  await finished;
  return Buffer.concat(chunks);
}

module.exports = { draw, ticksOf, scaleOf };
