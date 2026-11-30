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
  // Then retry show() until the tab is registered (it throws before) and its content is visible.
  await editor
    .waitForFunction(() => {
      try {
        RED.sidebar.show('tessera');
      } catch {
        return false;
      }
      return !!document.querySelector('.tessera-sidebar')?.offsetParent;
    })
    .catch((e) => {
      throw new Error(`The Tessera sidebar tab never showed in the Node-RED editor: ${e.message}`);
    });
}

// Waits until the element stopped moving (two equal bounding boxes in a row) and returns the box.
// The builder animates layout shifts (padding-left transition when the palette opens, FLIP on
// cells), so a box taken right after the element appears is stale by the time the mouse uses it.
async function settledBox(locator, { expect }) {
  let prev;
  await expect
    .poll(async () => {
      const cur = JSON.stringify(await locator.boundingBox());
      const same = cur === prev;
      prev = cur;
      return same;
    })
    .toBe(true);
  return JSON.parse(prev);
}

module.exports = { openTesseraSidebar, settledBox };
