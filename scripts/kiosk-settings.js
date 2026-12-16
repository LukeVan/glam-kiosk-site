export const SETTINGS_KEY = 'glam-kiosk-booth-v1';
export const APPEARANCE_KEY = 'glam-kiosk-appearance-v1';
export const GRAPH_VIEW_KEY = 'glam-kiosk-graph-view-v1';
export const LEAD_CAPTURE_KEY = 'glam-kiosk-lead-capture-v1';
export const MARKETO_EVENT_KEY = 'glam-kiosk-marketo-event-v1';
export const MARKETO_EVENT_IDS = ['SK261214', 'NR270110'];

export function loadMarketoEvent(storage) {
  const value = storage.getItem(MARKETO_EVENT_KEY);
  if (value === null) return '';
  if (!MARKETO_EVENT_IDS.includes(value)) throw new Error('Saved Marketo event is invalid. Choose an event in booth settings.');
  return value;
}

export function saveMarketoEvent(storage, value) {
  if (value === '') {
    storage.removeItem(MARKETO_EVENT_KEY);
  } else if (MARKETO_EVENT_IDS.includes(value)) {
    storage.setItem(MARKETO_EVENT_KEY, value);
  } else throw new Error('Choose a valid Marketo event in booth settings.');
}

export function loadLeadCapture(storage, fallback = 'none') {
  const value = storage.getItem(LEAD_CAPTURE_KEY) ?? fallback;
  if (!['none', 'marketo', 'list'].includes(value)) throw new Error('Saved lead capture setting is invalid. Choose None, Marketo or Attendee list in booth settings.');
  return value;
}

export function saveLeadCapture(storage, value) {
  if (!['none', 'marketo', 'list'].includes(value)) throw new Error('Choose None, Marketo or Attendee list for lead capture.');
  storage.setItem(LEAD_CAPTURE_KEY, value);
}

export function loadGraphView(storage) {
  const value = storage.getItem(GRAPH_VIEW_KEY) ?? 'capsule';
  if (!['editor', 'capsule'].includes(value)) throw new Error('Saved Graph view is invalid. Choose Current editor or New capsule in booth settings.');
  return value;
}

export function saveGraphView(storage, value) {
  if (!['editor', 'capsule'].includes(value)) throw new Error('Choose Current editor or New capsule for Firefly Graph view.');
  storage.setItem(GRAPH_VIEW_KEY, value);
}

export function loadAppearance(storage, fallback = 'dark') {
  const value = storage.getItem(APPEARANCE_KEY);
  if (value === null) return fallback;
  if (!['light', 'dark'].includes(value)) throw new Error('Saved activation appearance is invalid. Choose Light or Dark in booth settings.');
  return value;
}

export function saveAppearance(storage, value) {
  if (!['light', 'dark'].includes(value)) throw new Error('Choose Light or Dark for activation appearance.');
  storage.setItem(APPEARANCE_KEY, value);
}

export const SYSTEM_PREFIXES = new Set([
  'assets', 'portraits', 'print', 'thumbnails', 'logs', 'dgr-production',
  'print-templates', 'product-crop-temp',
]);

export function parseContainerSAS(value, now = Date.now(), access = 'read') {
  let url;
  try {
    url = new URL(value);
  } catch {
    if (typeof value === 'string' && value.trimStart().startsWith('{')) {
      throw new Error('This field accepts one SAS URL, not the complete access file. Use Import kiosk access file to choose the Glam Creator .txt file.');
    }
    throw new Error('Paste a complete Azure Blob container SAS URL.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash
    || url.hostname !== 'ffservices24.blob.core.windows.net'
    || url.port || !/^\/[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(url.pathname)
    || url.pathname.includes('--')) {
    throw new Error('Use an HTTPS ffservices24 Azure Blob container URL, not a blob or account URL.');
  }
  const params = url.searchParams;
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length
    || keys.some((key) => ![
      'sv', 'st', 'se', 'sr', 'sp', 'sig', 'spr', 'sip',
      'skoid', 'sktid', 'skt', 'ske', 'sks', 'skv', 'saoid', 'suoid', 'scid',
    ].includes(key))) {
    throw new Error('The SAS contains duplicate or unsupported parameters.');
  }
  const create = ['create', 'telemetry-create'].includes(access);
  const permissions = create ? ['c'] : ['rl', 'lr'];
  if (params.get('sr') !== 'c' || !permissions.includes(params.get('sp'))
    || !params.get('sig') || !params.get('sv')
    || (params.has('spr') && params.get('spr') !== 'https')) {
    throw new Error(create
      ? 'Request access must be a container SAS with create only.'
      : 'Kiosk access must be a container SAS with read + list only.');
  }
  if (access === 'create' && url.pathname !== '/glam-kiosk-requests') {
    throw new Error('Request access must use the dedicated glam-kiosk-requests container.');
  }
  if (access === 'telemetry-create' && url.pathname !== '/meow-glam-telemetry') {
    throw new Error('Telemetry access must use the dedicated meow-glam-telemetry container.');
  }
  const expiresAt = Date.parse(params.get('se'));
  if (!Number.isFinite(expiresAt)) throw new Error('The SAS must have an explicit expiry.');
  if (expiresAt <= now) throw new Error('Kiosk access has expired. Generate a new SAS in Glam Creator.');
  if (params.has('st')) {
    const startsAt = Date.parse(params.get('st'));
    if (!Number.isFinite(startsAt)) throw new Error('The SAS start time is invalid.');
    if (startsAt > now) throw new Error('Kiosk access is not active yet. Check its start time.');
  }
  return { url, expiresAt: new Date(expiresAt).toISOString() };
}

export function validateSettings(value) {
  if (!value || value.version !== 1 || typeof value.containerSAS !== 'string'
    || typeof value.eventId !== 'string' || !value.eventId
    || value.eventId.length > 256 || /[/\\]/.test(value.eventId)
    || [...value.eventId].some((character) => character.charCodeAt(0) < 32)
    || SYSTEM_PREFIXES.has(value.eventId)
    || value.activationProfile !== 'max'
    || (value.appearance !== undefined && !['light', 'dark'].includes(value.appearance))
    || !['none', 'marketo', 'list'].includes(value.formType)
    || (value.printScope !== undefined && !['selected', 'all'].includes(value.printScope))
    || (value.showFinalQR !== undefined && typeof value.showFinalQR !== 'boolean')
    || (value.showCompletedPortraits !== undefined
      && typeof value.showCompletedPortraits !== 'boolean')
    || (value.requestSAS !== undefined && typeof value.requestSAS !== 'string')) {
    throw new Error('Saved booth settings are invalid. Clear them and configure this kiosk again.');
  }
  const { expiresAt } = parseContainerSAS(value.containerSAS);
  if (value.requestSAS) parseContainerSAS(value.requestSAS, Date.now(), 'create');
  return {
    version: 1,
    containerSAS: value.containerSAS,
    eventId: value.eventId,
    activationProfile: 'max',
    appearance: value.appearance || 'dark',
    formType: value.formType,
    introMode: value.formType === 'none' ? 'normal' : 'registration-form',
    requestSAS: value.requestSAS || '',
    printScope: value.printScope || 'selected',
    showFinalQR: value.showFinalQR ?? value.adEnding !== 'print',
    showCompletedPortraits: value.showCompletedPortraits ?? false,
    expiresAt,
    ...Object.fromEntries(['telemetryUploadContainerSasUrl', 'telemetryReadContainerSasUrl']
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, typeof value[key] === 'string' && value[key].length <= 8192
        ? value[key] : 'invalid'])),
  };
}

export function loadSettings(storage) {
  const raw = storage.getItem(SETTINGS_KEY);
  if (!raw) return null;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Saved booth settings cannot be read. Clear them and configure this kiosk again.');
  }
  return validateSettings(value);
}

export function saveSettings(storage, value) {
  const validated = validateSettings(value);
  storage.setItem(SETTINGS_KEY, JSON.stringify(validated));
  saveAppearance(storage, validated.appearance);
  return validated;
}

export function clearSettings(storage) {
  storage.removeItem(SETTINGS_KEY);
  storage.removeItem(APPEARANCE_KEY);
  storage.removeItem(GRAPH_VIEW_KEY);
  storage.removeItem(LEAD_CAPTURE_KEY);
  storage.removeItem(MARKETO_EVENT_KEY);
}

export async function listBlobs(containerSAS, {
  fetcher = fetch, signal, prefix, delimiter,
  parseXML = (xml) => new DOMParser().parseFromString(xml, 'application/xml'),
} = {}) {
  const { url } = parseContainerSAS(containerSAS);
  const blobs = [];
  const markers = new Set();
  let marker = '';
  let pages = 0;
  do {
    pages += 1;
    if (pages > 1000) throw new Error('Container listing is too large. Ask booth staff to review its contents.');
    const requestURL = new URL(url);
    requestURL.searchParams.set('restype', 'container');
    requestURL.searchParams.set('comp', 'list');
    requestURL.searchParams.set('maxresults', '5000');
    if (prefix) requestURL.searchParams.set('prefix', prefix);
    if (delimiter) requestURL.searchParams.set('delimiter', delimiter);
    if (marker) requestURL.searchParams.set('marker', marker);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timeout = setTimeout(abort, 15000);
    let response;
    let xml;
    try {
      // Each Azure page depends on the previous response's continuation marker.
      // eslint-disable-next-line no-await-in-loop
      response = await fetcher(requestURL.href, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: { 'x-ms-version': '2023-11-03' },
        signal: controller.signal,
      });
      if (response.ok) {
        // eslint-disable-next-line no-await-in-loop
        xml = await response.text();
      }
    } catch {
      if (signal?.aborted) throw new Error('Connection test cancelled.');
      if (controller.signal.aborted) throw new Error('Azure connection timed out. Try again.');
      throw new Error('Cannot reach Azure Blob. Check the network and allowed CORS origin.');
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
    }
    if (!response.ok) {
      if (response.status === 403) throw new Error('Azure denied access. Check SAS expiry, permissions, and storage policy.');
      throw new Error(`Azure connection failed (HTTP ${response.status}).`);
    }
    const doc = parseXML(xml);
    if (doc.querySelector('parsererror') || doc.documentElement.tagName !== 'EnumerationResults'
      || !doc.querySelector('Blobs') || !doc.querySelector('NextMarker')) {
      throw new Error('Azure returned an invalid container listing.');
    }
    doc.querySelectorAll('Blobs > BlobPrefix').forEach((entry) => {
      const name = entry.querySelector('Name')?.textContent;
      if (!name || (prefix && !name.startsWith(prefix))) {
        throw new Error('Azure returned a blob outside the requested scope.');
      }
      blobs.push({ name });
    });
    doc.querySelectorAll('Blobs > Blob').forEach((blob) => {
      const name = blob.querySelector('Name')?.textContent;
      if (!name || (prefix && !name.startsWith(prefix))) {
        throw new Error('Azure returned a blob outside the requested scope.');
      }
      blobs.push({
        name,
        lastModified: blob.querySelector('Properties > Last-Modified')?.textContent,
      });
    });
    marker = doc.querySelector('NextMarker').textContent;
    if (marker && markers.has(marker)) throw new Error('Azure returned a repeated continuation marker.');
    if (marker) markers.add(marker);
  } while (marker);
  return blobs;
}

export async function listEvents(containerSAS, options) {
  // The delimiter returns top-level folders only instead of every blob.
  const blobs = await listBlobs(containerSAS, { ...options, delimiter: '/' });
  const events = new Set();
  blobs.forEach(({ name }) => {
    if (!name.includes('/')) return;
    const prefix = name.split('/')[0];
    if (prefix && !SYSTEM_PREFIXES.has(prefix)) events.add(prefix);
  });
  return [...events].sort((a, b) => a.localeCompare(b));
}

export function blobURL(containerSAS, name) {
  const { url } = parseContainerSAS(containerSAS);
  if (typeof name !== 'string' || !name || name.split('/').some((part) => (
    !part || ['.', '..'].includes(part)
  ))) throw new Error('Invalid Azure blob path.');
  url.pathname = `${url.pathname}/${name.split('/').map(encodeURIComponent).join('/')}`;
  return url.href;
}
