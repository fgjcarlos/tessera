// End-to-end suite (#87): `npm run e2e`. Chromium only; `npm test` never loads this folder.
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './specs',
  outputDir: './test-results',
  globalSetup: require.resolve('./global-setup.js'),
  // One Node-RED serves every spec and the builder specs deploy flows to it: run them one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // no retries, not even in CI: a flaky test must show up as a failure
  retries: 0,
  reporter: [process.env.CI ? ['github'] : ['list'], ['html', { outputFolder: './report', open: 'never' }]],
  use: {
    // set by global-setup.js (a free port): specs use relative URLs
    baseURL: process.env.E2E_BASE_URL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
