import { SETTINGS_KEY } from './kiosk-settings.js';
import {
  telemetryCredentials, telemetryPreferences, telemetryFetch, telemetryURL,
} from './kiosk-telemetry-config.js';

export const LEAD_LIMITS = { name: 80, email: 254 };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function leadCredentials(storage, eventId) {
  let settings;
  try { settings = JSON.parse(storage.getItem(SETTINGS_KEY) || 'null'); } catch { return { problem: 'settings' }; }
  if (!settings) return { problem: 'settings' };
  if (!eventId || settings.eventId !== eventId) return { problem: 'event' };
  const credentials = telemetryCredentials(settings);
  if (credentials.status === 'unconfigured') return { problem: 'missing' };
  if (credentials.status !== 'ready') return { problem: 'invalid' };
  return credentials;
}

export function validateLead(value) {
  const clean = (text, max) => (typeof text === 'string' ? text.trim().slice(0, max) : '');
  const lead = {
    firstName: clean(value?.firstName, LEAD_LIMITS.name),
    lastName: clean(value?.lastName, LEAD_LIMITS.name),
    email: clean(value?.email, LEAD_LIMITS.email),
    country: clean(value?.country, 2).toUpperCase(),
  };
  if (!lead.firstName || !lead.lastName || !EMAIL.test(lead.email)
    || !/^[A-Z]{2}$/.test(lead.country)) {
    throw new Error('lead_invalid');
  }
  return lead;
}

// One blob per lead under <event>/leads/. The id is chosen when the form mounts,
// so retries are idempotent.
export async function saveLead({
  eventId, id, lead, language, storage = localStorage, fetcher = fetch,
}) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('lead_invalid');
  const credentials = leadCredentials(storage, eventId);
  if (credentials.problem) throw new Error(`lead_unconfigured:${credentials.problem}`);
  let stationId = null;
  try {
    stationId = telemetryPreferences(storage)?.stationId || null;
  } catch { /* station is optional */ }
  const body = JSON.stringify({
    version: 1,
    id,
    eventId,
    stationId,
    language: language === 'fr' ? 'fr' : 'en',
    createdAt: new Date().toISOString(),
    ...validateLead(lead),
  });
  const blob = `${eventId}/leads/${id}.json`;
  const response = await telemetryFetch(telemetryURL(credentials.upload, blob), {
    method: 'PUT',
    headers: {
      'x-ms-blob-type': 'BlockBlob',
      'x-ms-version': '2023-11-03',
      'Content-Type': 'application/json',
      'If-None-Match': '*',
    },
    body,
  }, fetcher);
  if (response.ok) return;
  if ([409, 412].includes(response.status)) {
    // The same id already exists only if an earlier attempt succeeded but its response was lost.
    const existing = await telemetryFetch(telemetryURL(credentials.read, blob), {}, fetcher);
    if (existing.ok) {
      const saved = await existing.json();
      if (saved?.id === id && saved.email === JSON.parse(body).email) return;
    }
  }
  throw new Error('lead_upload_failed');
}

export async function readLeads(credentials, eventId, {
  fetcher = fetch, parseXML = (xml) => new DOMParser().parseFromString(xml, 'application/xml'),
} = {}) {
  if (!eventId || /[/\\]/.test(eventId)) throw new Error('lead_invalid');
  const prefix = `${eventId}/leads/`;
  const names = [];
  let marker = '';
  do {
    const url = new URL(credentials.read);
    url.searchParams.set('restype', 'container');
    url.searchParams.set('comp', 'list');
    url.searchParams.set('prefix', prefix);
    url.searchParams.set('maxresults', '500');
    if (marker) url.searchParams.set('marker', marker);
    // Azure continuation markers require serial listing.
    // eslint-disable-next-line no-await-in-loop
    const response = await telemetryFetch(url.href, { maxBytes: 1048576 }, fetcher);
    if (!response.ok) throw new Error('leads_listing_failed');
    // eslint-disable-next-line no-await-in-loop
    const doc = parseXML(await response.text());
    names.push(...[...doc.querySelectorAll('Blobs > Blob > Name')].map((entry) => entry.textContent));
    marker = doc.querySelector('NextMarker')?.textContent || '';
  } while (marker);
  const leads = [];
  const valid = names.filter((name) => /^[^/]+\/leads\/[a-f0-9-]{36}\.json$/.test(name));
  for (let index = 0; index < valid.length; index += 4) {
    // eslint-disable-next-line no-await-in-loop
    const batch = await Promise.all(valid.slice(index, index + 4).map(async (name) => {
      try {
        const response = await telemetryFetch(telemetryURL(credentials.read, name), {}, fetcher);
        if (!response.ok) throw new Error('read');
        const saved = await response.json();
        validateLead(saved);
        return saved;
      } catch { return null; }
    }));
    leads.push(...batch.filter(Boolean));
  }
  const failed = valid.length - leads.length;
  leads.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return { leads, failed, listed: names.length };
}

export function leadsCSV(leads) {
  const quote = (value) => `"${String(value ?? '').replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`;
  const rows = leads.map((lead) => [lead.createdAt, lead.firstName, lead.lastName, lead.email,
    lead.country, lead.language, lead.stationId, lead.id]);
  return [['createdAt', 'firstName', 'lastName', 'email', 'country', 'language', 'stationId', 'id'], ...rows]
    .map((row) => row.map(quote).join(',')).join('\r\n');
}
