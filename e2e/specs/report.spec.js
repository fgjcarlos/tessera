// The shift report package (#315), extensions/report, in a real Node-RED: a PDF with what the tag history recorded, and
// the node's dialog. What is in the PDF is checked by the package's own tests. Flow: e2e/fixtures/report.flow.json.
const { test, expect } = require('@playwright/test');
const { openTesseraSidebar, useFlow, flows } = require('../helpers');

useFlow(test);

test('a period in, a PDF with the recorded tags out', async ({ request }) => {
  const history = async () => (await request.get(`/tessera/history?tag=PDF/Level&from=${Date.now() - 36e5}`)).json();
  await expect.poll(async () => (await history()).tags?.['PDF/Level']?.length ?? 0).toBeGreaterThan(0);
  const now = Date.now();
  const make = (data) => request.post('/e2e-report', { data, timeout: 15_000 });
  const res = await make({ slot: 'Morning', from: now - 36e5, to: now, summary: { OEE: '82 %' }, alarms: [] });
  expect(res.ok()).toBe(true);
  const pdf = await res.body();
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.subarray(-6).toString()).toContain('%%EOF');
  const empty = await (await make({ from: 0, to: 36e5 })).body(); // nothing recorded then: no line, no bar
  expect(pdf.length).toBeGreaterThan(empty.length);
});

test('the dialog keeps the tags it lists', async ({ page, request }) => {
  const saved = async () => (await flows(request)).find((n) => n.id === 'e2e_pdf_node');
  await openTesseraSidebar(page);
  await page.evaluate(() => RED.editor.edit(RED.nodes.node('e2e_pdf_node')));
  const states = page.locator('#node-input-states-list');
  const trends = page.locator('#node-input-trends-list');
  await expect(states.getByLabel('Tag', { exact: true })).toHaveValue('PDF/Run');
  await expect(states.getByLabel('Names of the values')).toHaveValue('true=Running:ok');
  await expect(trends.getByLabel('Unit')).toHaveValue('%');
  await page.locator('.red-ui-editableList:has(#node-input-trends-list) .red-ui-editableList-addButton').click();
  await trends.getByLabel('Tag', { exact: true }).nth(1).fill('PDF/Run');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/report-dialog.png` });
  await page.locator('#node-dialog-ok').click();
  await expect(page.locator('#node-dialog-ok')).toHaveCount(0);
  await page.locator('#red-ui-header-button-deploy').click();
  await expect.poll(async () => (await saved()).trends.length).toBe(2);
  expect((await saved()).trends).toEqual([
    { tag: 'PDF/Level', label: 'Level', unit: '%' },
    { tag: 'PDF/Run', label: '', unit: '' },
  ]);
  expect((await saved()).states).toEqual([{ tag: 'PDF/Run', label: 'Pump', names: 'true=Running:ok' }]);
});
