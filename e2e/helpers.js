// Shared by the specs that drive the Node-RED editor.

// Opens the editor and shows the Tessera sidebar tab. A fresh userDir asks about update
// notifications (a modal): it is answered whenever it shows up. Node-RED 4 collapses the sidebar
// tabs into a menu and 5 uses an icon bar, so the tab is opened through the editor API.
async function openTesseraSidebar(editor) {
  await editor.addLocatorHandler(editor.getByRole('button', { name: 'No, do not enable notifications' }), (b) =>
    b.click(),
  );
  await editor.goto('/');
  // The editor resets the sidebar while it loads (and show() throws before the tab exists):
  // wait for the loading overlay to go away, then show the tab.
  await editor.waitForFunction(
    () => window.RED?.sidebar && !document.querySelector('#red-ui-loading-progress')?.offsetParent,
  );
  await editor.evaluate(() => RED.sidebar.show('tessera'));
}

module.exports = { openTesseraSidebar };
