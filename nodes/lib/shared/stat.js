'use strict';
// Generated from ui/src/lib/stat.js by ui/scripts/build-shared.mjs: do not edit.

// Stat sparkline ring (#203): the runtime keeps the full history in the widget's state (so `init` replays it)
// and the browser trims its own copy to the same size. One generated copy is shared by both, so the two
// numbers cannot drift: edit this module, then run `node ui/scripts/build-shared.mjs`.
const STAT_HISTORY = 40;

module.exports = {
  STAT_HISTORY,
};
