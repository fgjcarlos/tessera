'use strict';
// Synoptic diagram schema (#112): the code lives in ui/src/lib/synoptic-schema.js, shared with the builder (#114);
// nodes/lib/shared/synoptic.js is its generated CommonJS copy (ui/scripts/build-shared.mjs).
const { cleanDiagram, LIMITS, PART_BINDS, PART_ID } = require('./shared/synoptic');

module.exports = { cleanDiagram, LIMITS, PART_BINDS, PART_ID };
