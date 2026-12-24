'use strict';
// The texts of the report, in the dashboard's languages: the English text is the key and the fallback.
const TEXTS = {
  es: {
    'Shift report': 'Informe de turno',
    'until {time}, the period has not ended': 'hasta las {time}, el periodo no ha terminado',
    Summary: 'Resumen',
    'The message has no summary.': 'El mensaje no trae resumen.',
    States: 'Estados',
    'No state tags are set in the node.': 'El nodo no tiene tags de estado.',
    Alarms: 'Alarmas',
    'The message has no list of alarms.': 'El mensaje no trae la lista de alarmas.',
    'No alarms in this period.': 'No hubo alarmas en este periodo.',
    'and {n} more': 'y {n} más',
    Trends: 'Tendencias',
    'No trend tags are set in the node.': 'El nodo no tiene tags de tendencia.',
    'No data in this period.': 'No hay datos en este periodo.',
    'No history node records this tag.': 'Ningún nodo de histórico graba este tag.',
    'The values of this tag are not numbers.': 'Los valores de este tag no son números.',
    'No data': 'Sin datos',
    On: 'Encendido',
    Off: 'Apagado',
    min: 'mín.',
    max: 'máx.',
    Start: 'Inicio',
    Duration: 'Duración',
    Priority: 'Nivel',
    Alarm: 'Alarma',
    'still active': 'sigue activa',
    earlier: 'antes',
    Critical: 'Crítica',
    Major: 'Alta',
    Minor: 'Baja',
    Info: 'Info',
    'Made on {time}': 'Generado el {time}',
    'Page {n} of {total}': 'Página {n} de {total}',
  },
  pt: {
    'Shift report': 'Relatório de turno',
    'until {time}, the period has not ended': 'até {time}, o período não terminou',
    Summary: 'Resumo',
    'The message has no summary.': 'A mensagem não traz resumo.',
    States: 'Estados',
    'No state tags are set in the node.': 'O nó não tem tags de estado.',
    Alarms: 'Alarmes',
    'The message has no list of alarms.': 'A mensagem não traz a lista de alarmes.',
    'No alarms in this period.': 'Não houve alarmes neste período.',
    'and {n} more': 'e mais {n}',
    Trends: 'Tendências',
    'No trend tags are set in the node.': 'O nó não tem tags de tendência.',
    'No data in this period.': 'Não há dados neste período.',
    'No history node records this tag.': 'Nenhum nó de histórico grava esta tag.',
    'The values of this tag are not numbers.': 'Os valores desta tag não são números.',
    'No data': 'Sem dados',
    On: 'Ligado',
    Off: 'Desligado',
    min: 'mín.',
    max: 'máx.',
    Start: 'Início',
    Duration: 'Duração',
    Priority: 'Nível',
    Alarm: 'Alarme',
    'still active': 'ainda ativo',
    earlier: 'antes',
    Critical: 'Crítico',
    Major: 'Alto',
    Minor: 'Baixo',
    Info: 'Info',
    'Made on {time}': 'Gerado em {time}',
    'Page {n} of {total}': 'Página {n} de {total}',
  },
};
const LOCALES = { en: 'en-GB', es: 'es-ES', pt: 'pt-BR' };

/** What writes a report in `lang` and in the time zone `tz` ('' = the server's): texts, dates, numbers. */
function writer(lang, tz) {
  const code = LOCALES[lang] ? lang : 'en';
  const locale = LOCALES[code];
  const timeZone = tz || undefined;
  const date = (options) => {
    const f = new Intl.DateTimeFormat(locale, { timeZone, hourCycle: 'h23', ...options });
    return (ms) => f.format(ms);
  };
  const t = (text, values = {}) =>
    (TEXTS[code]?.[text] ?? text).replace(/\{(\w+)\}/g, (all, k) => (k in values ? String(values[k]) : all));
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const numbers = [0, 1, 2].map((d) => new Intl.NumberFormat(locale, { maximumFractionDigits: d }));
  return {
    lang: code,
    t,
    zone: new Intl.DateTimeFormat('en-GB', { timeZone }).resolvedOptions().timeZone,
    long: date({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    dayMonth: date({ day: 'numeric', month: 'short' }),
    hm: date({ hour: '2-digit', minute: '2-digit' }),
    hms: date({ hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    /** YYYY-MM-DD */
    day: (ms) => day.format(ms),
    /** At most two decimals, fewer when the number is large. */
    number: (v) => numbers[Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 100 ? 1 : 2].format(v),
    /** 6 h 12 min, 4 min, 35 s */
    duration(ms) {
      const s = Math.round(ms / 1000);
      if (s < 60) return `${s} s`;
      const m = Math.round(s / 60);
      return [m >= 60 && `${Math.floor(m / 60)} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(' ');
    },
  };
}

module.exports = { writer, TEXTS, LANGS: Object.keys(LOCALES) };
