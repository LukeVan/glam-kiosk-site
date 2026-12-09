import { SETTINGS_KEY } from './kiosk-settings.js';
import {
  telemetryCredentials, telemetryPreferences, telemetryFetch, telemetryURL,
} from './kiosk-telemetry-config.js';

export const LEAD_LIMITS = { name: 80, email: 254 };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function leadCredentials(storage, eventId) {
  let settings;
  try { settings = JSON.parse(storage.getItem(SETTINGS_KEY) || 'null'); } catch { return null; }
  const credentials = telemetryCredentials(settings);
  if (!eventId || settings?.eventId !== eventId || credentials.status !== 'ready') return null;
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
  if (!credentials) throw new Error('lead_unconfigured');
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
