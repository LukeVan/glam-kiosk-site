const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(path.join(path.dirname(fs.realpathSync(process.argv[2])), 'index.js'));
const grantTestAccess = require('./kiosk-test-access.cjs');
const addTestFixture = require('./kiosk-test-fixture.cjs');

const mockLibrary = `
window.__marketo = { submissions: 0, forms: [], loads: [] };
window.MktoForms2 = {
  loadForm(host, munchkin, id, done) {
    window.__marketo.loads.push({ host, munchkin, id });
    const element = document.getElementById('mktoForm_' + id);
    let validate = () => {}, submit = () => {}, success = () => {}, allowed = true;
    const instance = {
      loadedId: id,
      addHiddenFields(values) {
        Object.entries(values).forEach(([name, value]) => {
          let field = element.querySelector('[name="' + name + '"]');
          if (!field) { field = document.createElement('input'); field.type = 'hidden'; field.name = name; element.append(field); }
          field.value = value;
        });
      },
      setValuesCoerced(values) { this.vals(values); },
      vals(values) {
        if (values) Object.entries(values).forEach(([name, value]) => {
          const field = element.querySelector('[name="' + name + '"]'); if (field) field.value = value;
        });
        return Object.fromEntries([...element.querySelectorAll('input, select')].map((field) => [field.name, field.value]));
      },
      getFormElem() { return [element]; },
      onValidate(fn) { validate = fn; }, onSubmit(fn) { submit = fn; }, onSuccess(fn) { success = fn; },
      submittable(value) { allowed = value; },
      render() {
        for (const name of ['FirstName', 'LastName', 'Email', 'Company', 'Country', 'Phone']) {
          const row = document.createElement('div'); row.className = 'mktoFormRow';
          const label = document.createElement('label'); label.className = 'mktoLabel'; label.textContent = name;
          const field = document.createElement('input'); field.className = 'mktoField'; field.name = name;
          field.value = 'Previously saved attendee'; field.required = true; label.append(field); row.append(label); element.append(row);
        }
        const row = document.createElement('div'); row.className = 'mktoButtonRow';
        const button = document.createElement('button'); button.type = 'submit'; row.append(button); element.append(row);
        element.className = 'mktoForm';
        element.addEventListener('submit', (event) => {
          event.preventDefault(); validate(true);
          if (allowed) { window.__marketo.submissions += 1; submit(); }
        });
        setTimeout(() => { element.querySelector('[name="FirstName"]').value = 'Late cookie prefill'; }, 100);
      },
      succeed() { return success(this.vals()); },
    };
    instance.render();
    window.__marketo.forms.push(instance);
    done(instance);
  },
};
`;

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await addTestFixture(context, 'http://localhost:3017');
    const requests = [];
    let failProgram = false;
    await context.route('https://601-unb-084.mktoweb.com/**', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      requests.push({ method: request.method(), pathname: url.pathname });
      assert.equal(request.method(), 'GET', 'Never submit real leads');
      if (url.pathname === '/js/forms2/js/forms2.min.js') {
        if (failProgram) return route.abort();
        return route.fulfill({ contentType: 'application/javascript', body: mockLibrary });
      }
      return route.abort();
    });
    await context.route('https://ffservices24.blob.core.windows.net/**', (route) => route.abort());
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
    const capture = page.getByLabel('Lead capture', { exact: true });
    await capture.selectOption('marketo');
    await page.getByText('Lead capture setting saved on this browser.', { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('glam-kiosk-lead-capture-v1')), 'marketo');
    assert.equal(await page.evaluate(() => localStorage.getItem('glam-kiosk-booth-v1')), null);
    await page.goto('http://localhost:3017/drafts/attendee-kiosk.html');
    await page.getByRole('alert').filter({ hasText: 'Choose a Marketo event ID' }).waitFor();
    assert.equal(requests.length, 0, 'No Marketo form is loaded without a selected event');
    assert.equal(await page.getByRole('button', { name: 'Submit', exact: true }).isDisabled(), true);
    await page.goto('http://localhost:3017/drafts/kiosk-settings.html');
    const marketoEvent = page.getByLabel('Marketo event ID');
    await marketoEvent.selectOption('SK261214');
    assert.equal(await page.evaluate(() => localStorage.getItem('glam-kiosk-marketo-event-v1')), 'SK261214');
    await page.goto('http://localhost:3017/drafts/attendee-kiosk.html');
    const wrapper = page.locator('.kiosk-marketo-form');
    await wrapper.locator('[name="FirstName"]').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('.kiosk-marketo-form').hasAttribute('aria-busy'));
    for (const name of ['FirstName', 'LastName', 'Email', 'Company']) {
      assert.equal(await wrapper.locator(`[name="${name}"]`).inputValue(), '', `${name} prefill cleared`);
    }
    assert.equal(await wrapper.locator('[name="Phone"]').isVisible(), true, 'Unknown form fields are not hidden');
    const first = await page.evaluate(() => ({
      loads: window.__marketo.loads,
      values: window.__marketo.forms[0].vals(),
    }));
    assert.deepEqual(first.loads, [{ host: 'https://601-UNB-084.mktoweb.com', munchkin: '601-UNB-084', id: 1004 }]);
    assert.equal(first.values.mktoOnsiteCampaignId, 'SK261214');
    assert.equal(first.values.mktoRetouchCampaignId, 'LORNR');
    assert.equal(first.values.mktoProductionCampaignId, undefined, 'No guessed production campaign');
    for (const name of ['mktoOKtoEmail', 'mktoOKtoMail', 'mktoOKtoCall', 'mktoConsentNotice', 'mktoConsentURL']) {
      assert.equal(first.values[name], undefined, `${name} must not be set by the kiosk`);
    }
    assert.equal(await page.evaluate(() => window.mcz_marketoForm_pref), undefined);
    const button = page.getByRole('button', { name: 'Submit', exact: true });
    assert.equal(await button.isDisabled(), true);
    for (const [name, value] of Object.entries({
      FirstName: 'Test', LastName: 'Visitor', Email: 'test@example.invalid',
      Company: 'Example',
    })) await wrapper.locator(`[name="${name}"]`).fill(value);
    await wrapper.locator('[name="Email"]').press('Enter');
    assert.equal(await page.evaluate(() => window.__marketo.submissions), 0, 'Enter must not bypass consent');
    await page.locator('.kiosk-consent input').check();
    assert.equal(await button.isEnabled(), true);
    await page.evaluate(() => {
      const original = window.setTimeout;
      window.setTimeout = (handler, delay, ...args) => original(handler, delay === 30000 ? 10 : delay, ...args);
    });
    await button.click();
    assert.equal(await page.evaluate(() => window.__marketo.submissions), 1);
    assert.equal(await button.isDisabled(), true);
    await page.getByText('Submission could not be confirmed.', { exact: false }).waitFor();
    assert.equal(await page.locator('.kiosk-panel-portraits').count(), 0, 'No success without callback');
    await page.evaluate(() => window.__marketo.forms[0].succeed());
    await page.locator('.kiosk-portrait-grid .kiosk-card').first().click();
    await page.locator('.kiosk-portrait-actions .kiosk-primary-action').click();
    await page.locator('.kiosk-name input').waitFor();
    assert.equal(await page.locator('.kiosk-name input').inputValue(), 'Test Visitor');
    const stored = await page.evaluate(() => sessionStorage.getItem('glam-attendee-v1:offline-demo'));
    assert(!stored.includes('test@example.invalid') && !stored.includes('Example'), 'Only attendee name persists');
    await page.locator('.kiosk-badge > button').click();
    await page.locator('.kiosk-badge > button').first().click();
    await page.locator('.kiosk-marketo-form [name="FirstName"]').waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('.kiosk-marketo-form').hasAttribute('aria-busy'));
    assert.equal(await page.locator('.kiosk-marketo-form [name="FirstName"]').inputValue(), '');

    const old = await page.evaluate(() => window.__marketo.forms.length - 1);
    await page.locator('.kiosk-badge > button').click();
    await page.locator('.kiosk-badge > button').first().click();
    await page.evaluate((index) => window.__marketo.forms[index].succeed(), old);
    assert.equal(await page.locator('.kiosk-panel-portraits').count(), 0, 'Stale success cannot advance next attendee');

    failProgram = true;
    await page.reload();
    await page.getByRole('alert').filter({ hasText: 'Marketo integration is unavailable' }).waitFor();
    await page.locator('.kiosk-consent input').check();
    assert.equal(await page.getByRole('button', { name: 'Submit', exact: true }).isDisabled(), true);

    await page.goto('http://localhost:3017/drafts/kiosk-settings.html');
    await capture.selectOption('none');
    await page.goto('http://localhost:3017/drafts/attendee-kiosk.html');
    await page.locator('.kiosk-welcome-content').waitFor();
    assert.equal(await page.locator('.kiosk-marketo-form').count(), 0);
    await page.locator('.kiosk-consent input').check();
    await page.getByRole('button', { name: 'Start your creative workflow' }).click();
    await page.locator('.kiosk-portrait-grid').waitFor();
    failProgram = false;
    await page.evaluate(async () => {
      const { saveSettings } = await import('/scripts/kiosk-settings.js');
      saveSettings(localStorage, {
        version: 1,
        containerSAS: `https://ffservices24.blob.core.windows.net/mock-assets?sv=2023-11-03&sr=c&sp=rl&se=${encodeURIComponent(new Date(Date.now() + 86400000).toISOString())}&sig=MOCK_ONLY`,
        eventId: 'EventABC',
        activationProfile: 'max',
        formType: 'marketo',
      });
      localStorage.removeItem('glam-kiosk-lead-capture-v1');
      sessionStorage.clear();
    });
    await page.reload();
    await page.waitForFunction(() => !document.querySelector('.kiosk-marketo-form')?.hasAttribute('aria-busy')
      && !!document.querySelector('.kiosk-marketo-form [name="FirstName"]'));
    assert.equal(await page.evaluate(() => window.__marketo.forms[0].vals().mktoOnsiteCampaignId), 'SK261214');
    assert.equal(await page.evaluate(() => window.__marketo.forms[0].vals().mktoRetouchCampaignId), 'LORNR');
    await page.goto('http://localhost:3017/drafts/kiosk-settings.html');
    await marketoEvent.selectOption('NR270110');
    await page.goto('http://localhost:3017/drafts/attendee-kiosk.html');
    await page.waitForFunction(() => !document.querySelector('.kiosk-marketo-form')?.hasAttribute('aria-busy')
      && !!document.querySelector('.kiosk-marketo-form [name="FirstName"]'));
    assert.equal(await page.evaluate(() => window.__marketo.forms[0].vals().mktoOnsiteCampaignId), 'NR270110');
    assert.equal(await page.evaluate(() => window.__marketo.forms[0].vals().mktoRetouchCampaignId), 'LORNR');
    const settingsPage = await context.newPage();
    await settingsPage.goto('http://localhost:3017/drafts/kiosk-settings.html');
    assert.equal(await settingsPage.getByLabel('Marketo event ID').inputValue(), 'NR270110');
    await settingsPage.getByLabel('Marketo event ID').selectOption('SK261214');
    await page.getByText('Booth settings changed', { exact: false }).waitFor();
    assert.equal(await page.locator('.kiosk-panel-portraits').count(), 0, 'Event changes must interrupt the active kiosk');
    const invalidRejected = await settingsPage.evaluate(async () => {
      const { saveMarketoEvent, loadMarketoEvent } = await import('/scripts/kiosk-settings.js');
      try { saveMarketoEvent(localStorage, 'UNKNOWN'); } catch { return loadMarketoEvent(localStorage) === 'SK261214'; }
      return false;
    });
    assert(invalidRejected, 'Unknown event IDs must be rejected without changing the saved selection');
    await settingsPage.getByLabel('Marketo event ID').selectOption('');
    assert.equal(await settingsPage.evaluate(() => localStorage.getItem('glam-kiosk-marketo-event-v1')), null);
    await settingsPage.close();
    assert(requests.every((request) => request.method === 'GET'));
    assert.deepEqual(errors, []);
    console.log('Marketo: independent setting, offline opt-in/out, mocked direct form 1004 attribution, no prefill leakage, consent, confirmed success, name continuity, reset isolation and unavailable form passed.');
    await context.close();
  } finally { await browser.close(); }
})().catch((error) => { console.error(error); process.exit(1); });
