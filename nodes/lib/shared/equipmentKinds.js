'use strict';
// Generated from ui/src/lib/equipment-kinds.js by ui/scripts/build-shared.mjs: do not edit.

// The equipment templates (S2): the one table the runtime (nodes/lib/shared/equipmentKinds.js), the Node-RED dialog
// (inlined in nodes/tessera.html, `TesseraEditor.equipment`) and the card use. `node ui/scripts/build-shared.mjs`
// regenerates both copies. A template is a library symbol plus signals; the node can edit them (config `signals`).
// Pure and free of imports and DOM: the editor copy can't have any.

/** The equipment symbols of the synoptic library (ui/symbols/core, category equipment): id → label. */
const SYMBOLS = {
  tank: 'Tank',
  silo: 'Silo',
  pump: 'Pump',
  motor: 'Motor',
  fan: 'Fan',
  valve: 'Control valve',
  'valve-onoff': 'On/off valve',
  'valve-manual': 'Manual valve',
  compressor: 'Compressor',
  'heat-exchanger': 'Heat exchanger',
  conveyor: 'Belt conveyor',
  cylinder: 'Cylinder',
};

const run = { label: 'Run', bool: true, texts: ['Stopped', 'Running'], role: 'command' };
const fault = { label: 'Fault', bool: true, texts: ['OK', 'Tripped'], fault: true };

/**
 * Templates. A signal has a scale (`min`–`max`, default 0–100), up to four limits (`lolo` < `lo` < normal band < `hi` < `hihi`:
 * the inner ones are priority 3, the outer ones priority 2) and a `band` (the normal range, drawn behind the bar).
 * `ink` is the quantity's colour in the classic theme (a token). Booleans (`bool`) have the texts for off and on; `fault`
 * makes a true value priority 1; `role` is `main` (the big reading) or `command` (Start and Stop act on this boolean).
 * `primary` and `row` choose what the card shows; `group` (General first, then Aquaculture) sorts the template selects.
 */
const KINDS = {
  tank: {
    label: 'Tank',
    group: 'General',
    symbol: 'tank',
    primary: 'Level',
    row: ['Temp', 'Pressure'],
    signals: {
      Level: {
        ink: 'var(--series-5)',
        label: 'Level',
        unit: '%',
        dec: 0,
        lolo: 5,
        lo: 15,
        hi: 90,
        hihi: 95,
        band: [30, 80],
      },
      Temp: {
        ink: 'var(--series-4)',
        label: 'Temp',
        unit: '°C',
        dec: 1,
        max: 120,
        hi: 80,
        hihi: 100,
        band: [15, 60],
      },
      Pressure: {
        ink: 'var(--series-1)',
        label: 'Pressure',
        unit: 'bar',
        dec: 1,
        max: 10,
        hi: 7,
        hihi: 8.5,
        band: [1, 6],
      },
    },
  },
  pump: {
    label: 'Pump',
    group: 'General',
    symbol: 'pump',
    primary: 'Speed',
    row: ['Current', 'Fault'],
    signals: {
      Run: run,
      Fault: fault,
      Speed: { ink: 'var(--series-2)', label: 'Speed', unit: '%', dec: 0 },
      Current: {
        ink: 'var(--series-1)',
        label: 'Current',
        unit: 'A',
        dec: 1,
        max: 60,
        hi: 45,
        hihi: 52,
        band: [8, 40],
      },
    },
  },
  motor: {
    label: 'Motor',
    group: 'General',
    symbol: 'motor',
    primary: 'Speed',
    row: ['Current', 'Fault'],
    signals: {
      Run: run,
      Fault: fault,
      Speed: { ink: 'var(--series-2)', label: 'Speed', unit: '%', dec: 0 },
      Current: {
        ink: 'var(--series-1)',
        label: 'Current',
        unit: 'A',
        dec: 1,
        max: 40,
        hi: 32,
        hihi: 38,
        band: [4, 28],
      },
    },
  },
  valve: {
    label: 'Valve',
    group: 'General',
    symbol: 'valve-onoff',
    primary: 'Position',
    row: ['Open', 'Fault'],
    signals: {
      Open: { label: 'Open', bool: true, texts: ['Closed', 'Open'] },
      Fault: fault,
      Position: { ink: 'var(--series-2)', label: 'Position', unit: '%', dec: 0 },
    },
  },
  compressor: {
    label: 'Compressor',
    group: 'General',
    symbol: 'compressor',
    primary: 'Pressure',
    row: ['Temp', 'Current', 'Fault'],
    signals: {
      Run: run,
      Fault: fault,
      Pressure: {
        ink: 'var(--series-1)',
        label: 'Discharge pressure',
        unit: 'bar',
        dec: 1,
        max: 12,
        hi: 9,
        hihi: 10.5,
        band: [5, 8],
      },
      Temp: {
        ink: 'var(--series-4)',
        label: 'Temp',
        unit: '°C',
        dec: 0,
        max: 150,
        hi: 100,
        hihi: 120,
        band: [40, 90],
      },
      Current: {
        ink: 'var(--series-2)',
        label: 'Current',
        unit: 'A',
        dec: 1,
        max: 100,
        hi: 75,
        hihi: 88,
        band: [10, 65],
      },
    },
  },
  'heat-exchanger': {
    label: 'Heat exchanger',
    group: 'General',
    symbol: 'heat-exchanger',
    primary: 'TempOut',
    row: ['TempIn', 'Flow'],
    signals: {
      TempIn: {
        ink: 'var(--series-2)',
        label: 'Inlet temp',
        unit: '°C',
        dec: 1,
        max: 150,
        hi: 110,
        hihi: 130,
        band: [40, 100],
      },
      TempOut: {
        ink: 'var(--series-4)',
        label: 'Outlet temp',
        unit: '°C',
        dec: 1,
        max: 150,
        hi: 90,
        hihi: 110,
        band: [30, 80],
      },
      Flow: {
        ink: 'var(--series-1)',
        label: 'Flow',
        unit: 'm³/h',
        dec: 1,
        max: 100,
        lolo: 5,
        lo: 10,
        band: [20, 80],
      },
    },
  },
  conveyor: {
    label: 'Conveyor',
    group: 'General',
    symbol: 'conveyor',
    primary: 'Speed',
    row: ['Fault'],
    signals: {
      Run: run,
      Fault: fault,
      Speed: {
        ink: 'var(--series-2)',
        label: 'Belt speed',
        unit: 'm/s',
        dec: 2,
        max: 4,
        hi: 3,
        hihi: 3.5,
        band: [0.3, 2.5],
      },
    },
  },
  // there is no mixer in the symbol library: the agitator is drawn as a motor
  agitator: {
    label: 'Agitator',
    group: 'General',
    symbol: 'motor',
    primary: 'Speed',
    row: ['Current', 'Fault'],
    signals: {
      Run: run,
      Fault: fault,
      Speed: {
        ink: 'var(--series-2)',
        label: 'Speed',
        unit: 'rpm',
        dec: 0,
        max: 1500,
        hi: 1200,
        hihi: 1400,
        band: [50, 1000],
      },
      Current: {
        ink: 'var(--series-1)',
        label: 'Current',
        unit: 'A',
        dec: 1,
        max: 40,
        hi: 32,
        hihi: 38,
        band: [4, 28],
      },
    },
  },
  silo: {
    label: 'Silo',
    group: 'General',
    symbol: 'silo',
    primary: 'Level',
    row: ['Weight', 'LowLevel'],
    signals: {
      Level: { ink: 'var(--series-5)', label: 'Level', unit: '%', dec: 0, lolo: 5, lo: 15, hi: 95, band: [25, 90] },
      Weight: { ink: 'var(--series-1)', label: 'Weight', unit: 't', dec: 1, max: 30 },
      LowLevel: { label: 'Low level', bool: true, texts: ['OK', 'Low'], fault: true },
    },
  },
  blower: {
    label: 'Blower',
    group: 'General',
    symbol: 'fan',
    primary: 'Pressure',
    row: ['Speed', 'Current', 'Fault'],
    signals: {
      Run: run,
      Fault: fault,
      Speed: { ink: 'var(--series-2)', label: 'Speed', unit: '%', dec: 0 },
      Pressure: {
        ink: 'var(--series-1)',
        label: 'Pressure',
        unit: 'mbar',
        dec: 0,
        max: 600,
        hi: 450,
        hihi: 520,
        band: [200, 400],
      },
      Current: {
        ink: 'var(--series-4)',
        label: 'Current',
        unit: 'A',
        dec: 1,
        max: 40,
        hi: 30,
        hihi: 36,
        band: [5, 26],
      },
    },
  },
  custom: {
    label: 'Custom',
    group: 'General',
    symbol: 'tank',
    primary: 'Value',
    row: [],
    signals: { Value: { ink: 'var(--series-1)', label: 'Value', dec: 1 } },
  },
  // aquaculture extras: the fish culture tank (the first `tank`) and the feeder
  'culture-tank': {
    label: 'Culture tank',
    group: 'Aquaculture',
    symbol: 'tank',
    primary: 'O2',
    row: ['Temp', 'Level', 'Feed'],
    signals: {
      O2: {
        label: 'Dissolved O₂',
        ink: 'var(--series-1)',
        short: 'O₂',
        unit: 'mg/L',
        dec: 1,
        min: 4,
        max: 12,
        lolo: 6,
        lo: 6.5,
        band: [7.5, 10],
      },
      Temp: {
        ink: 'var(--series-4)',
        label: 'Temp',
        unit: '°C',
        dec: 1,
        min: 4,
        max: 24,
        lo: 8,
        hi: 17,
        hihi: 20,
        band: [11, 15],
      },
      Level: {
        ink: 'var(--series-5)',
        label: 'Level',
        unit: '%',
        dec: 0,
        lolo: 10,
        lo: 20,
        hi: 90,
        hihi: 95,
        band: [40, 85],
      },
      Feed: { label: 'Feeder', bool: true, texts: ['Off', 'On'] },
    },
  },
  feeder: {
    label: 'Feeder',
    group: 'Aquaculture',
    symbol: 'conveyor',
    primary: 'Rate',
    row: ['Total', 'Fault'],
    signals: {
      Run: run,
      Fault: fault,
      Rate: { ink: 'var(--series-2)', label: 'Feed rate', unit: 'kg/h', dec: 1, max: 120, hi: 100 },
      Total: { ink: 'var(--series-5)', label: 'Fed today', unit: 'kg', dec: 0, max: 1000 },
    },
  },
};

const NONE = { min: 0, max: 100, lolo: null, lo: null, hi: null, hihi: null, band: null };
const LIMITS = ['min', 'max', 'lolo', 'lo', 'hi', 'hihi'];
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

/**
 * What a node shows: `defs` (signal key → definition, in order), `primary` (the big reading), `row` (the small ones),
 * `command` (the key Start and Stop act on, if any), `label` and `symbol` of the template. The node's own `signals`
 * (config, `type: 'bool'` or `bool: true`) replace the template's; its `limits` ({ O2: { lo: 7, hi: null } }, null switches a
 * limit off, `min` and `max` need numbers) override a template's only. An unknown kind is the generic tank.
 */
function resolve(kind, limits, signals) {
  const t = KINDS[kind] ?? KINDS.tank;
  const own = Array.isArray(signals) && signals.length > 0;
  const list = own ? signals : Object.entries(t.signals).map(([key, d]) => ({ key, ...d }));
  const defs = {};
  list.forEach((s, i) => {
    const d = (defs[s.key] = { ...s, key: s.key, label: s.label ?? s.key });
    if (s.bool || s.type === 'bool') {
      d.bool = true;
      d.texts ??= ['Off', 'On'];
      return;
    }
    Object.assign(d, { ...NONE, ink: `var(--series-${[1, 2, 4, 5][i % 4]})`, ...s });
    const o = !own && limits?.[s.key];
    if (!o || typeof o !== 'object') return;
    for (const k of LIMITS) if (isNum(o[k]) || (o[k] === null && k !== 'min' && k !== 'max')) d[k] = o[k];
    if (o.band === null || (Array.isArray(o.band) && o.band.length === 2 && o.band.every(isNum))) d.band = o.band;
  });
  const keys = Object.keys(defs);
  const primary = own
    ? (list.find((s) => s.role === 'main')?.key ?? keys.find((k) => !defs[k].bool) ?? keys[0])
    : t.primary;
  const row = own ? keys.filter((k) => k !== primary).slice(0, 3) : t.row;
  const command = keys.find((k) => defs[k].bool && defs[k].role === 'command');
  return { defs, primary, row, command, label: t.label, symbol: t.symbol };
}

module.exports = {
  SYMBOLS,
  KINDS,
  resolve,
};
