import assert from 'node:assert/strict';
import { saveLead, validateLead, leadCredentials } from '../scripts/kiosk-leads.js';

const expiry = new Date(Date.now() + 86400000).toISOString();
const sas = (permissions) => `https://ffservices24.blob.core.windows.net/meow-glam-telemetry?sv=2023-11-03&sr=c&sp=${permissions}&spr=https&se=${encodeURIComponent(expiry)}&sig=MOCK_ONLY`;
const settings = {
  version: 1,
  eventId: 'Event',
  telemetryUploadContainerSasUrl: sas('c'),
  telemetryReadContainerSasUrl: sas('rl'),
};
const storage = (value) => ({ getItem: () => (value ? JSON.stringify(value) : null) });
const id = '123e4567-e89b-42d3-a456-426614174000';
const lead = {
  firstName: ' Ada ', lastName: 'Lovelace', email: 'ada@example.invalid', country: 'gb',
};

assert.equal(validateLead(lead).country, 'GB');
assert.equal(validateLead(lead).firstName, 'Ada');
for (const bad of [{ ...lead, email: 'nope' }, { ...lead, country: '1' }, { ...lead, firstName: '' }]) {
  assert.throws(() => validateLead(bad), /lead_invalid/);
}
assert.equal(leadCredentials(storage(null), 'Event').problem, 'settings');
assert.equal(leadCredentials(storage(settings), 'Other').problem, 'event');
assert.equal(leadCredentials(storage(settings), undefined).problem, 'event');
assert.equal(leadCredentials(storage(settings), 'Event').status, 'ready');

await assert.rejects(saveLead({
  eventId: 'Event', id, lead, storage: storage(null), fetcher: () => assert.fail('no network'),
}), /lead_unconfigured/);

const calls = [];
const ok = async (url, init) => { calls.push({ url, init }); return new Response('', { status: 201 }); };
await saveLead({
  eventId: 'Event', id, lead, language: 'fr', storage: storage(settings), fetcher: ok,
});
assert.equal(calls.length, 1);
assert.equal(new URL(calls[0].url).pathname, `/meow-glam-telemetry/Event/leads/${id}.json`);
assert.equal(calls[0].init.method, 'PUT');
assert.equal(calls[0].init.headers['If-None-Match'], '*');
const body = JSON.parse(calls[0].init.body);
assert.deepEqual(
  [body.firstName, body.lastName, body.email, body.country, body.language],
  ['Ada', 'Lovelace', 'ada@example.invalid', 'GB', 'fr'],
);

const dup = async (url, init) => {
  if (init.method === 'PUT') return new Response('', { status: 409 });
  return new Response(JSON.stringify({ id, email: 'ada@example.invalid' }), { status: 200 });
};
await saveLead({ eventId: 'Event', id, lead, storage: storage(settings), fetcher: dup });

const other = async (url, init) => {
  if (init.method === 'PUT') return new Response('', { status: 409 });
  return new Response(JSON.stringify({ id, email: 'x@example.invalid' }), { status: 200 });
};
await assert.rejects(saveLead({ eventId: 'Event', id, lead, storage: storage(settings), fetcher: other }), /lead_upload_failed/);
await assert.rejects(saveLead({
  eventId: 'Event', id, lead, storage: storage(settings), fetcher: async () => new Response('', { status: 500 }),
}), /lead_upload_failed/);
console.log('Lead list: validation, credential gating, create-only PUT, idempotent retry and failures passed.');

const { readLeads, leadsCSV } = await import('../scripts/kiosk-leads.js');
const stored = { version: 1, id, eventId: 'Event', stationId: null, language: 'en', createdAt: '2026-01-01T00:00:00Z', firstName: 'Ada', lastName: 'Lovelace', email: '=x@example.invalid', country: 'GB' };
const fake = async (url) => {
  if (url.includes('comp=list')) {
    return new Response(`<EnumerationResults><Blobs><Blob><Name>Event/leads/${id}.json</Name></Blob><Blob><Name>Event/telemetry/x.json</Name></Blob></Blobs><NextMarker/></EnumerationResults>`);
  }
  return new Response(JSON.stringify(stored));
};
const parseXML = (xml) => ({
  querySelectorAll: () => [...xml.matchAll(/<Name>(.*?)<\/Name>/g)].map((m) => ({ textContent: m[1] })),
  querySelector: () => ({ textContent: '' }),
});
const read = await readLeads(leadsCreds(), 'Event', { fetcher: fake, parseXML });
assert.equal(read.leads.length, 1);
assert.match(leadsCSV(read.leads), /"'=x@example.invalid"/);
console.log('Lead list: listing and CSV export passed.');
function leadsCreds() { return leadCredentials(storage(settings), 'Event'); }
