import { MARKETO_EVENT_IDS } from '../../scripts/kiosk-settings.js';

const DOMAIN = 'https://601-UNB-084.mktoweb.com';
const MUNCHKIN_ID = '601-UNB-084';
const FORM_ID = 1004;
const ACTIVATION_ID = 'LORNR';
const PERSONAL_FIELDS = ['FirstName', 'LastName', 'Email', 'Company', 'mktoFormsCompany'];
let libraryPromise;

function library() {
  if (window.MktoForms2?.loadForm) return Promise.resolve(window.MktoForms2);
  if (libraryPromise) return libraryPromise;
  libraryPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error('Marketo library timed out.'));
    }, 15000);
    script.src = `${DOMAIN}/js/forms2/js/forms2.min.js`;
    script.onload = () => {
      clearTimeout(timer);
      if (window.MktoForms2?.loadForm) resolve(window.MktoForms2);
      else reject(new Error('Marketo library is unavailable.'));
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error('Marketo library failed to load.'));
    };
    document.head.append(script);
  }).catch((error) => {
    libraryPromise = null;
    throw error;
  });
  return libraryPromise;
}

export default async function mountMarketo(container, {
  eventId, signal, consent, onSubmitting, onSuccess,
}) {
  if (!MARKETO_EVENT_IDS.includes(eventId)) throw new Error('Choose a valid Marketo event in booth settings.');
  const forms = await library();
  if (signal.aborted) throw new DOMException('Form load cancelled.', 'AbortError');
  const formElement = document.createElement('form');
  formElement.id = `mktoForm_${FORM_ID}`;
  container.append(formElement);
  const form = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Marketo form rendering timed out.')), 15000);
    forms.loadForm(DOMAIN, MUNCHKIN_ID, FORM_ID, (instance) => {
      clearTimeout(timer);
      if (!instance) reject(new Error('Marketo form is unavailable.'));
      else resolve(instance);
    });
  });
  if (signal.aborted) throw new DOMException('Form load cancelled.', 'AbortError');
  let consentBlocked = false;
  form.onValidate(() => {
    if (!consent() || signal.aborted) {
      form.submittable(false);
      consentBlocked = true;
    } else if (consentBlocked) {
      form.submittable(true);
      consentBlocked = false;
    }
  });
  form.onSubmit(() => {
    if (!signal.aborted) onSubmitting();
  });
  form.onSuccess(() => {
    if (!signal.aborted && consent()) onSuccess(form.vals());
    return false;
  });
  const rendered = form.getFormElem()?.[0];
  if (!rendered || !container.contains(rendered)) throw new Error('Marketo form was not rendered.');
  const attribution = {
    mktoOnsiteCampaignId: eventId,
    mktoRetouchCampaignId: ACTIVATION_ID,
  };
  const missing = Object.fromEntries(Object.entries(attribution)
    .filter(([name]) => !rendered.querySelector(`[name="${name}"]`)));
  if (Object.keys(missing).length) form.addHiddenFields(missing);
  form.setValuesCoerced(attribution);
  const clearPrefill = () => {
    form.vals(Object.fromEntries(PERSONAL_FIELDS
      .filter((name) => rendered.querySelector(`[name="${name}"]`))
      .map((name) => [name, ''])));
  };
  clearPrefill();
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  if (signal.aborted) throw new DOMException('Form load cancelled.', 'AbortError');
  clearPrefill();
  return {
    submit() {
      const native = rendered.querySelector('.mktoButtonRow button[type="submit"], .mktoButtonRow input[type="submit"], .mktoButtonRow button:not([type])');
      if (!native) throw new Error('Marketo submit button is unavailable.');
      native.click();
    },
  };
}
