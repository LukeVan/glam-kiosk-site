const assert = require('node:assert/strict');
const fs = require('node:fs');
const { realpathSync } = require('node:fs');
const path = require('node:path');

const { chromium } = require(path.join(path.dirname(realpathSync(process.argv[2])), 'index.js'));
const addTestFixture = require('./kiosk-test-fixture.cjs');
const grantTestAccess = require('./kiosk-test-access.cjs');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await addTestFixture(context, 'http://localhost:3017');
    const puts = [];
    await context.route('https://ffservices24.blob.core.windows.net/**', (route) => {
      const request = route.request();
      if (request.url().includes('/meow-glam-telemetry/') && request.method() === 'PUT') {
        puts.push({ url: request.url(), body: request.postData() });
        return route.fulfill({ status: 201, body: '' });
      }
      return route.abort();
    });
    await context.route('**/drafts/kiosk-settings.html', (route) => route.fulfill({
      contentType: 'text/html',
      body: fs.readFileSync('drafts/kiosk-settings.html', 'utf8')
        .replace('<body>', '<body><header></header>')
        .replace('</body>', '<footer></footer></body>'),
    }));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.stack));
    await page.goto('http://localhost:3017/drafts/kiosk-settings.html');
    await grantTestAccess(page);
    const saved = await page.evaluate(async () => {
      const { saveSettings } = await import('/scripts/kiosk-settings.js');
      const expiry = encodeURIComponent(new Date(Date.now() + 86400000).toISOString());
      const sas = (c, p) => `https://ffservices24.blob.core.windows.net/${c}?sv=2023-11-03&sr=c&sp=${p}&spr=https&se=${expiry}&sig=MOCK_ONLY`;
      saveSettings(localStorage, {
        version: 1,
        containerSAS: sas('mock-assets', 'rl'),
        eventId: 'EventABC',
        activationProfile: 'max',
        formType: 'list',
        telemetryUploadContainerSasUrl: sas('meow-glam-telemetry', 'c'),
        telemetryReadContainerSasUrl: sas('meow-glam-telemetry', 'rl'),
      });
      return JSON.parse(localStorage.getItem('glam-kiosk-booth-v1')).formType;
    });
    assert.equal(saved, 'list', 'Booth settings accept the attendee list');
    await page.goto('http://localhost:3017/drafts/attendee-kiosk.html');
    const form = page.locator('.kiosk-marketo-form');
    await form.locator('[name="firstName"]').waitFor({ state: 'visible' });
    await form.locator('[name="firstName"]').fill('Ada');
    await form.locator('[name="lastName"]').fill('Lovelace');
    await form.locator('[name="email"]').fill('ada@example.invalid');
    await form.locator('[name="country"]').selectOption('GB');
    const button = page.locator('.kiosk-print');
    assert.equal(await button.isDisabled(), true, 'Consent gates submit');
    await page.locator('.kiosk-consent input').check();
    await button.click();
    await page.locator('.kiosk-marketo-form').waitFor({ state: 'detached' });
    assert.equal(puts.length, 1);
    assert.match(puts[0].url, /\/meow-glam-telemetry\/EventABC\/leads\/[0-9a-f-]{36}\.json\?/);
    assert.equal(JSON.parse(puts[0].body).email, 'ada@example.invalid');
    assert.deepEqual(errors, []);
    console.log('Lead list browser: settings save, consent gate, form submit and Azure PUT passed.');
    await context.close();
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exit(1); });
