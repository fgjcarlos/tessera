// A template package for Tessera (#312): it registers a folder, and the templates in it show up in the builder.
// It is a Node-RED plugin, not a node: nothing is added to the editor's palette.
const path = require('path');

module.exports = function (RED) {
  const tessera = require('@fgjcarlos/node-red-tessera')(RED);
  tessera.defineTemplatePack('example-templates', { dir: path.join(__dirname, 'templates') });
};
