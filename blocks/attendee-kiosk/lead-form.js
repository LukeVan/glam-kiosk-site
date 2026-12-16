import { saveLead, validateLead } from '../../scripts/kiosk-leads.js';

const REGIONS = 'AF AX AL DZ AS AD AO AI AQ AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BQ BA BW BV BR IO BN BG BF BI CV KH CM CA KY CF TD CL CN CX CC CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF TF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HM VA HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU NF MK MP NO OM PK PW PS PA PG PY PE PH PN PL PT PR QA RE RO RU RW BL SH KN LC MF PM VC WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA GS SS ES LK SD SR SJ SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UG UA AE GB UM US UY UZ VU VE VN VG VI WF EH YE ZM ZW'.split(' ');

const LABELS = {
  en: {
    first: 'First name', last: 'Last name', email: 'Email', country: 'Country', choose: 'Choose a country',
  },
  fr: {
    first: 'Prénom', last: 'Nom', email: 'E-mail', country: 'Pays', choose: 'Choisissez un pays',
  },
};

// Same markup classes as the Marketo form so the existing responsive styling applies.
export default function mountLeadForm(container, {
  eventId, signal, consent, language, onSubmitting, onSuccess, onFailure,
}) {
  const labels = LABELS[language === 'fr' ? 'fr' : 'en'];
  const id = crypto.randomUUID();
  const form = document.createElement('form');
  form.className = 'mktoForm';
  form.noValidate = true;
  const group = document.createElement('fieldset');
  group.className = 'kiosk-lead-fields';
  const fields = {};
  const add = (key, label, control, attributes) => {
    const row = document.createElement('div');
    row.className = 'mktoFormRow';
    const caption = document.createElement('label');
    caption.className = 'mktoLabel';
    caption.textContent = label;
    control.className = 'mktoField';
    control.id = `kiosk-lead-${key}`;
    control.name = key;
    control.required = true;
    Object.entries(attributes).forEach(([name, value]) => control.setAttribute(name, value));
    caption.htmlFor = control.id;
    row.append(caption, control);
    fields[key] = control;
    return row;
  };
  const input = (type) => Object.assign(document.createElement('input'), { type });
  const country = document.createElement('select');
  country.append(new Option(labels.choose, ''));
  const names = new Intl.DisplayNames([language === 'fr' ? 'fr' : 'en'], { type: 'region' });
  REGIONS.map((code) => [code, names.of(code)])
    .sort((a, b) => a[1].localeCompare(b[1], language))
    .forEach(([code, name]) => country.append(new Option(name, code)));
  group.append(
    add('firstName', labels.first, input('text'), { autocomplete: 'off', maxlength: '80' }),
    add('lastName', labels.last, input('text'), { autocomplete: 'off', maxlength: '80' }),
    add('email', labels.email, input('email'), { autocomplete: 'off', maxlength: '254', inputmode: 'email' }),
    add('country', labels.country, country, { autocomplete: 'off' }),
  );
  form.append(group);
  container.append(form);
  let sending = false;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending || signal.aborted || !consent()) return;
    let lead;
    try {
      lead = validateLead(Object.fromEntries(Object.entries(fields)
        .map(([key, field]) => [key, field.value])));
    } catch {
      const invalid = Object.values(fields).find((field) => !field.value.trim()
        || (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(field.value.trim())));
      invalid?.focus();
      onFailure('invalid');
      return;
    }
    sending = true;
    onSubmitting();
    try {
      await saveLead({
        eventId, id, lead, language,
      });
      if (!signal.aborted) onSuccess({ FirstName: lead.firstName, LastName: lead.lastName });
    } catch (error) {
      sending = false;
      if (!signal.aborted) onFailure(error.message.startsWith('lead_unconfigured') ? error.message.replace('lead_', '') : 'failed');
    }
  });
  return {
    submit() { form.requestSubmit(); },
  };
}
