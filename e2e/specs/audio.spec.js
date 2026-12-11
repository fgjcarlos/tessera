// #287: tessera-audio in a browser. AudioContext and Audio are replaced by recorders (no sound is made); the stub lets
// the context run only after a real click or key press of this page load, as the autoplay policy does (Chromium's
// own sticky activation is already set by the navigation and survives a reload, so it cannot tell).
// Fixture: e2e/fixtures/audio.flow.json (page "Audio": a horn bound to an alarm rules node, and the alarm list of that
// node to acknowledge). The spec only injects messages and values; it changes no flow. Each test ends with the tag
// back to normal, so no alarm is left active.
const { test, expect } = require('@playwright/test');

const inject = async (request, id) => expect((await request.post(`/inject/${id}`)).ok()).toBe(true);
const horn = (page) => page.locator('[data-cell="e2e_aud_horn"]');
const list = (page) => page.locator('[data-cell="e2e_aud_list"]');
const audio = (page) => page.evaluate(() => ({ ...window.__audio }));
const silenceKeys = (page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('tessera.audio.silence')));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const a = (window.__audio = { plays: 0, stops: 0, beeps: 0, files: [], filePlays: 0, paused: 0 });
    let gesture = false;
    for (const type of ['click', 'keydown']) addEventListener(type, (e) => e.isTrusted && (gesture = true), true);
    class Ctx {
      state = 'suspended';
      currentTime = 0;
      destination = {};
      resume() {
        if (gesture && this.state !== 'running') {
          this.state = 'running';
          this.onstatechange?.();
        }
        return Promise.resolve();
      }
      createGain() {
        const dest = this.destination;
        return {
          gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} },
          connect: (n) => (n === dest && a.plays++, n),
          disconnect: () => a.stops++,
        };
      }
      createOscillator() {
        return { frequency: {}, connect: (n) => n, start: () => a.beeps++, stop() {} };
      }
    }
    class Snd {
      constructor(url) {
        a.files.push(url);
      }
      play() {
        a.filePlays++;
        return Promise.resolve();
      }
      pause() {
        a.paused++;
      }
    }
    window.AudioContext = Ctx;
    window.Audio = Snd;
  });
  await page.goto('/tessera/#/audio');
  await expect(horn(page)).toBeVisible();
});

test.afterEach(async ({ request }) => inject(request, 'e2e_aud_low'));

// the first key press on the page unlocks audio
const unlock = async (page) => {
  await page.keyboard.press('a');
  await expect(horn(page).getByRole('button', { name: 'Silence 5 min' })).toBeVisible();
};

test('S7: the enable-sound hint shows until the first key press or click, then sounds play', async ({
  page,
  request,
}) => {
  await expect(horn(page).getByRole('button', { name: 'Enable sound' })).toBeVisible();
  await expect(horn(page).getByText('Sound is off')).toBeVisible();
  await inject(request, 'e2e_aud_chime'); // nobody could hear it: it is dropped, not queued
  await page.waitForTimeout(400);
  expect((await audio(page)).plays).toBe(0);
  await unlock(page);
  await expect(horn(page).getByRole('button', { name: 'Enable sound' })).toHaveCount(0);
  await expect(horn(page).getByText('Ready')).toBeVisible();
  await inject(request, 'e2e_aud_chime');
  await expect.poll(async () => (await audio(page)).plays).toBe(1);
});

test('S7: the Enable sound button itself unlocks audio', async ({ page }) => {
  await horn(page).getByRole('button', { name: 'Enable sound' }).click();
  await expect(horn(page).getByRole('button', { name: 'Silence 5 min' })).toBeVisible();
});

test('S1: a one-off tone plays once, a file plays, and `false` stops it', async ({ page, request }) => {
  await unlock(page);
  await inject(request, 'e2e_aud_chime');
  await expect.poll(async () => (await audio(page)).beeps).toBe(3); // the three notes of the chime, once
  await page.waitForTimeout(1800); // longer than its cycle: repeat is 1
  expect(await audio(page)).toMatchObject({ plays: 1, beeps: 3 });
  await inject(request, 'e2e_aud_file');
  await expect.poll(async () => (await audio(page)).files).toEqual(['/sounds/e2e.mp3']);
  expect((await audio(page)).filePlays).toBe(1);
  await inject(request, 'e2e_aud_stop');
  await expect.poll(async () => (await audio(page)).paused).toBe(1);
});

test('S4: a reload does not replay a one-off sound', async ({ page, request }) => {
  await unlock(page);
  await inject(request, 'e2e_aud_file');
  await expect.poll(async () => (await audio(page)).filePlays).toBe(1);
  await page.reload();
  await expect(horn(page)).toBeVisible();
  await unlock(page);
  await page.waitForTimeout(800);
  expect(await audio(page)).toMatchObject({ filePlays: 0, plays: 0, files: [] });
});

test('S6: Silence 5 min stops a playing sound at once, survives a reload in this browser, and can be ended', async ({
  page,
  request,
}) => {
  await unlock(page);
  await inject(request, 'e2e_aud_file');
  await expect.poll(async () => (await audio(page)).filePlays).toBe(1);
  await horn(page).getByRole('button', { name: 'Silence 5 min' }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(1); // the sound that was playing is cut
  await expect(horn(page).getByText(/^Silenced · [45]:\d\d$/)).toBeVisible();
  await inject(request, 'e2e_aud_chime'); // while silenced nothing plays
  await page.waitForTimeout(500);
  expect(await audio(page)).toMatchObject({ plays: 0, beeps: 0, filePlays: 1 });
  expect(await silenceKeys(page)).toHaveLength(1);

  await page.reload(); // this browser stays silenced
  await expect(horn(page)).toBeVisible();
  await page.keyboard.press('a'); // unlocks audio; the button reads End silence now
  await expect(horn(page).getByRole('button', { name: 'End silence' })).toBeVisible();
  await inject(request, 'e2e_aud_chime');
  await page.waitForTimeout(500);
  expect((await audio(page)).plays).toBe(0);

  await horn(page).getByRole('button', { name: 'End silence' }).click();
  await expect(horn(page).getByRole('button', { name: 'Silence 5 min' })).toBeVisible();
  expect(await silenceKeys(page)).toHaveLength(0);
  await inject(request, 'e2e_aud_chime');
  await expect.poll(async () => (await audio(page)).plays).toBe(1);
});

test('S6: Silence also cuts the alarm loop that is sounding', async ({ page, request }) => {
  await unlock(page);
  await inject(request, 'e2e_aud_high');
  await expect(horn(page).getByText('critical alarm sounding')).toBeVisible();
  await horn(page).getByRole('button', { name: 'Silence 5 min' }).click();
  await expect.poll(async () => (await audio(page)).stops).toBe(1);
  const beeps = (await audio(page)).beeps;
  await page.waitForTimeout(1500);
  expect((await audio(page)).beeps).toBe(beeps);
});

test('S3: an unacknowledged alarm at or above the threshold loops, and acknowledging it silences it', async ({
  page,
  request,
}) => {
  await unlock(page);
  await inject(request, 'e2e_aud_high');
  await expect(horn(page).getByText('critical alarm sounding')).toBeVisible();
  await expect.poll(async () => (await audio(page)).beeps, { timeout: 5000 }).toBeGreaterThanOrEqual(8); // two passes: a loop
  expect((await audio(page)).plays).toBe(1);
  await list(page).getByRole('button', { name: 'Acknowledge E2E horn alarm' }).click();
  await expect(horn(page).getByText('Ready')).toBeVisible();
  await expect.poll(async () => (await audio(page)).stops).toBe(1);
  const beeps = (await audio(page)).beeps;
  await page.waitForTimeout(1500);
  expect((await audio(page)).beeps).toBe(beeps);
});

test('S4: a browser that opens while the alarm is unacknowledged sounds once it has audio', async ({
  page,
  request,
}) => {
  await inject(request, 'e2e_aud_high');
  await page.reload();
  await expect(horn(page)).toBeVisible();
  await expect(horn(page).getByRole('button', { name: 'Enable sound' })).toBeVisible();
  expect((await audio(page)).plays).toBe(0);
  await page.keyboard.press('a');
  await expect(horn(page).getByText('critical alarm sounding')).toBeVisible();
  await expect.poll(async () => (await audio(page)).plays).toBe(1);
});
