// Template packs (#312): the templates of extensions/example-templates (installed by global-setup) in the builder's palette
const { test, expect } = require('@playwright/test');

const open = async (page) => {
  await page.goto('/tessera/?edit=1#/overview');
  const search = page.getByPlaceholder('Search components…');
  await expect(search).toBeVisible();
  return search;
};

test('an installed page template shows its picture and package, and makes a page', async ({ page }) => {
  const search = await open(page);
  await search.fill('pump station');
  const insert = page.getByRole('button', { name: /^Insert template Pump station/ });
  await expect(insert).toContainText('From example-templates');
  await expect
    .poll(() => insert.locator('img').evaluate((img) => img.complete && img.naturalWidth))
    .toBeGreaterThan(400);
  await page.getByRole('button', { name: 'New page from template Pump station' }).click();
  await expect(page).toHaveURL(/#\/pump-station$/);
  await expect(page.locator('main')).toContainText('Tank level');
  await expect(page.locator('main [data-cell]')).toHaveCount(9);
});

test('an installed block inserts its extension widget; without that package it says what to install', async ({
  page,
}) => {
  let search = await open(page);
  const insert = page.getByRole('button', { name: /^Insert template Speed setpoint/ });
  await search.fill('speed setpoint');
  await expect(insert).toBeEnabled();
  const before = await page.locator('main [data-cell]').count();
  await insert.click();
  await expect(page.locator('main [data-cell]')).toHaveCount(before + 2);
  await expect(page.locator('main')).toContainText('Measured speed');

  // the same template, needing a widget that is not installed here
  await page.route('**/templates/index.json', async (route) => {
    const body = await (await route.fetch()).text();
    await route.fulfill({
      contentType: 'application/json',
      body: body
        .replaceAll('"fgjcarlos-knob"', '"acme-dial"')
        .replaceAll('@fgjcarlos/node-red-tessera-knob', 'node-red-acme-dial'),
    });
  });
  page.on('dialog', (d) => d.accept());
  await page.reload();
  search = await open(page);
  await search.fill('speed setpoint');
  await expect(insert).toBeDisabled();
  await expect(insert).toContainText('Install node-red-acme-dial in Node-RED to use it');
});
