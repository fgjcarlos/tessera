// `npm run docs:report`: a sample shift report (docs/public/shift-report.pdf) and its first page as an image
// (docs/public/img/shift-report.jpg), for its guide and the README of extensions/report. The data is made up and does
// not change between runs. Needs pdftoppm (poppler) on PATH. Not part of `npm run check` or CI.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PKG = path.join(__dirname, '..', '..', 'extensions', 'report', 'lib');
const { requestOf, statesOf, trendOf, namesOf } = require(path.join(PKG, 'data'));
const { writer } = require(path.join(PKG, 'texts'));
const { draw } = require(path.join(PKG, 'pdf'));

const OUT = path.join(__dirname, '..', 'public');
const MIN = 6e4;
const T0 = Date.parse('2026-12-23T06:00:00+01:00');
const at = (h, m = 0) => T0 + (h * 60 + m) * MIN;
const every = (f) => Array.from({ length: 961 }, (_, i) => [T0 + i * 30e3, f(i), 'good']);
const line = [[0, 0, 1], [1, 35, 0], [1, 49, 1], [3, 2, 2], [3, 24, 1], [4, 30, 3], [5, 0, 1], [7, 10, 2], [7, 18, 1]]; // prettier-ignore
const running = (i) => line.findLast(([h, m]) => at(h, m) <= T0 + i * 30e3)[2] === 1;
const history = {
  'L1/State': line.map(([h, m, v]) => [at(h, m), v, 'good']),
  'L1/CIP': [[0, 0, false], [4, 32, true], [4, 58, false]].map(([h, m, v]) => [at(h, m), v, 'good']), // prettier-ignore
  'L1/Speed': every((i) => (running(i) ? Math.round(118 + 5 * Math.sin(i / 9) + 2 * Math.sin(i)) : 0)),
  'L1/Temp': every((i) => +(68 + 7 * Math.sin(i / 95) + Math.sin(i / 7)).toFixed(1)),
  'L1/Pressure': every((i) => +(3.2 + 0.4 * Math.sin(i / 60) + (running(i) ? 0.3 : 0)).toFixed(2)),
};
const read = async ({ tags: [t] }) => ({
  tags: { [t]: history[t] },
  before: {},
  unknown: [],
  reduced: [],
  truncated: [],
});
const alarm = (h, m, minutes, severity, text) => ({
  text,
  severity,
  time: at(h, m),
  clearTime: at(h, m) + minutes * MIN,
});

async function main() {
  const tz = 'Europe/Madrid';
  const w = writer('en', tz);
  const payload = {
    slot: 'Morning',
    from: at(0),
    to: at(8),
    summary: [
      { label: 'OEE', value: 82.4, unit: '%' },
      { label: 'Good units', value: 48210 },
      { label: 'Rejected', value: 131 },
      { label: 'Longest stop', value: '22 min' },
    ],
    alarms: [
      alarm(1, 58, 6, 'minor', 'Tank 1 is over 74 °C'),
      alarm(3, 2, 22, 'critical', 'Filler 1: motor overload'),
      alarm(5, 41, 3, 'minor', 'Compressed air under 5.5 bar'),
      alarm(7, 10, 8, 'major', 'Capper 1: no caps in the feeder'),
    ],
  };
  const asked = requestOf(payload, { tz, now: at(8, 1) });
  const states = [];
  for (const [tag, label, names] of [
    ['L1/State', 'Filling line 1', '0=Stopped:off, 1=Running:ok, 2=Fault:danger, 3=Changeover:warn'],
    ['L1/CIP', 'Cleaning', 'true=On:info, false=Off:off'],
  ])
    states.push({ label, names: namesOf(names), ...(await statesOf(read, tag, asked.from, asked.to)) });
  const trends = [];
  for (const [tag, label, unit] of [
    ['L1/Speed', 'Speed', 'u/min'],
    ['L1/Temp', 'Temperature of tank 1', '°C'],
    ['L1/Pressure', 'Filling pressure', 'bar'],
  ])
    trends.push({ label, unit, ...(await trendOf(read, tag, asked.from, asked.to)) });
  const report = { title: 'Shift report', app: 'North plant', states, trends, ...asked };
  const pdf = path.join(OUT, 'shift-report.pdf');
  fs.writeFileSync(pdf, await draw(report, { accent: '#0a6e66', tz, now: at(8, 1) }, w));
  const image = path.join(OUT, 'img', 'shift-report');
  execFileSync('pdftoppm', ['-jpeg', '-jpegopt', 'quality=85', '-r', '110', '-f', '1', '-singlefile', pdf, image]);
  for (const f of [pdf, `${image}.jpg`])
    console.log(`${path.basename(f)}  ${(fs.statSync(f).size / 1024).toFixed(0)} KB`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
