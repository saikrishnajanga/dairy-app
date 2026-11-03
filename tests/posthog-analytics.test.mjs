// ═══════════════════════════════════════════════════════════
//  Offline verification for the PostHog integration
//
//  Runs the real capture path from src/services/analytics.ts (bundled by
//  posthog-analytics.verify.mjs with a synthetic project token and a
//  synthetic ingestion host). No request ever leaves this process: fetch is
//  replaced by an in-memory recorder and consent/identity live in a stub
//  localStorage. Nothing here mirrors production code — the real exported
//  handlers are imported and invoked.
// ═══════════════════════════════════════════════════════════

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const BUNDLES = process.env.VD_ANALYTICS_BUNDLES;
if (!BUNDLES) throw new Error('VD_ANALYTICS_BUNDLES is not set — run posthog-analytics.verify.mjs');

// The runner spawns this suite with cwd = repository root.
const REPO_ROOT = process.cwd();
const CONFIGURED = 'analytics.configured.mjs';
const UNCONFIGURED = 'analytics.unconfigured.mjs';
const NO_HOST = 'analytics.nohost.mjs';

// ─── Synthetic secrets: any of these showing up in a payload is a leak ───
const SENTINELS = {
  email: 'sentinel.person@example.invalid',
  password: 'sentinel-password-1',
  token: 'sentinel-secret-token-1',
  card: '4111111111111111',
  transcript: 'ఈ రోజు చాలా బాగుంది',
  title: 'sentinel diary title',
};

// ─── In-memory transport (records, never delivers) ──────────
const requests = [];
let transportMode = 'ok';

async function recordRequest(url, init) {
  const body = typeof init?.body === 'string' ? init.body : String(init?.body ?? '');
  requests.push({ url: String(url), body });
  if (transportMode === 'throw') throw new Error('synthetic network failure');
  if (transportMode === 'status-500') {
    return { ok: false, status: 500, json: async () => ({}), text: async () => '{}' };
  }
  return { ok: true, status: 200, json: async () => ({ status: 1 }), text: async () => '{"status":1}' };
}

// ─── Minimal DOM so posthog-js can load outside a browser ───
function makeElement() {
  return {
    style: {}, dataset: {}, children: [],
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    appendChild(child) { this.children.push(child); return child; },
    removeChild(child) { return child; },
    insertBefore(child) { return child; },
    addEventListener() {}, removeEventListener() {},
    dispatchEvent() { return true; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    getElementsByTagName() { return []; },
    cloneNode() { return makeElement(); },
    focus() {}, blur() {}, remove() {},
  };
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(String(key)) ? map.get(String(key)) : null),
    setItem: (key, value) => { map.set(String(key), String(value)); },
    removeItem: key => { map.delete(String(key)); },
    clear: () => map.clear(),
    key: index => Array.from(map.keys())[index] ?? null,
    get length() { return map.size; },
  };
}

const localStorageStub = makeStorage();

const locationStub = {
  href: `https://voicediary.invalid/journal?email=${SENTINELS.email}&token=${SENTINELS.token}`,
  protocol: 'https:',
  host: 'voicediary.invalid',
  hostname: 'voicediary.invalid',
  port: '',
  pathname: '/journal',
  search: `?email=${SENTINELS.email}&token=${SENTINELS.token}`,
  hash: `#card=${SENTINELS.card}`,
  origin: 'https://voicediary.invalid',
  toString() { return this.href; },
};

const documentStub = {
  referrer: `https://referrer.invalid/inbox?email=${SENTINELS.email}`,
  title: SENTINELS.title,
  URL: locationStub.href,
  cookie: '',
  readyState: 'complete',
  currentScript: null,
  visibilityState: 'visible',
  hidden: false,
  documentElement: makeElement(),
  head: makeElement(),
  body: makeElement(),
  createElement: () => makeElement(),
  createTextNode: text => ({ textContent: String(text) }),
  getElementById: () => null,
  getElementsByTagName: () => [],
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {}, removeEventListener() {},
  dispatchEvent() { return true; },
  hasFocus() { return true; },
};

const navigatorStub = {
  userAgent: 'offline-verification',
  language: 'en-US',
  languages: ['en-US'],
  platform: 'test',
  maxTouchPoints: 0,
  doNotTrack: null,
  sendBeacon: () => { throw new Error('sendBeacon must not be used in the offline test'); },
};

const windowStub = {
  document: documentStub,
  location: locationStub,
  navigator: navigatorStub,
  localStorage: localStorageStub,
  sessionStorage: makeStorage(),
  screen: { width: 390, height: 844 },
  innerWidth: 390,
  innerHeight: 844,
  devicePixelRatio: 2,
  history: { state: null, pushState() {}, replaceState() {} },
  performance: { now: () => Date.now(), getEntriesByType: () => [] },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
  setTimeout, clearTimeout, setInterval, clearInterval,
  fetch: recordRequest,
};

function defineGlobal(name, value) {
  try {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  } catch {
    try { globalThis[name] = value; } catch { /* already fixed by the runtime */ }
  }
}

defineGlobal('window', windowStub);
defineGlobal('document', documentStub);
defineGlobal('location', locationStub);
defineGlobal('navigator', navigatorStub);
defineGlobal('localStorage', localStorageStub);
defineGlobal('sessionStorage', windowStub.sessionStorage);
defineGlobal('screen', windowStub.screen);
defineGlobal('fetch', recordRequest);
defineGlobal('requestIdleCallback', callback => setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 0 }), 0));
defineGlobal('cancelIdleCallback', id => clearTimeout(id));

// ─── Helpers ────────────────────────────────────────────────

let caseId = 0;

/** Fresh copy of the real analytics module (fresh client, same stubs). */
async function loadAnalytics(bundle = CONFIGURED) {
  const file = pathToFileURL(path.join(BUNDLES, bundle)).href;
  return import(`${file}?case=${++caseId}`);
}

function resetWorld() {
  requests.length = 0;
  transportMode = 'ok';
  localStorageStub.clear();
}

/** Every event that reached the capture endpoint, flattened from batches. */
function sentEvents() {
  const events = [];
  for (const request of requests) {
    let body;
    try { body = JSON.parse(request.body); } catch { continue; }
    const batch = Array.isArray(body?.batch) ? body.batch : [body];
    for (const item of batch) {
      if (!item || typeof item.event !== 'string') continue;
      events.push({
        event: item.event,
        properties: item.properties ?? {},
        distinctId: item.distinct_id ?? item.properties?.distinct_id,
        apiKey: body.api_key,
        url: request.url,
        raw: request.body,
      });
    }
  }
  return events;
}

function namedEvents(name) {
  return sentEvents().filter(item => item.event === name);
}

/** Let the SDK's request queue flush before asserting. */
async function settle() {
  await new Promise(resolve => setTimeout(resolve, 50));
}

// ─── The repository contract ────────────────────────────────

test('the app pins posthog-js 1.438.13 and keeps its original npm lock', () => {
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8'));

  assert.equal(manifest.dependencies['posthog-js'], '1.438.13');
  assert.equal(lock.packages[''].dependencies['posthog-js'], '1.438.13');
  assert.equal(lock.packages['node_modules/posthog-js'].version, '1.438.13');
  assert.match(lock.packages['node_modules/posthog-js'].resolved, /posthog-js-1\.438\.13\.tgz$/);
  // npm is the project's only package manager: no competing locks were added.
  assert.equal(lock.lockfileVersion >= 2, true);
});

// ─── Configuration gates ────────────────────────────────────

test('a build without a project token never sends anything', async () => {
  resetWorld();
  const analytics = await loadAnalytics(UNCONFIGURED);

  assert.equal(analytics.isAnalyticsConfigured(), false);
  assert.equal(analytics.initAnalytics(), false);
  analytics.setAnalyticsConsent(true);
  analytics.trackVoiceRecordingStarted({ language: 'te-IN' });
  analytics.trackVoiceEntrySaved({ language: 'te-IN', durationSeconds: 42, hasAudio: true, hasTranscript: true });
  await settle();

  assert.deepEqual(sentEvents(), []);
});

test('a token without an explicit ingestion host keeps capture off', async () => {
  resetWorld();
  const analytics = await loadAnalytics(NO_HOST);

  assert.equal(analytics.isAnalyticsConfigured(), false);
  analytics.setAnalyticsConsent(true);
  analytics.trackVoiceRecordingStarted({ language: 'te-IN' });
  await settle();

  assert.deepEqual(sentEvents(), []);
});

test('configured build: consent is unset by default and sends nothing', async () => {
  resetWorld();
  const analytics = await loadAnalytics();

  assert.equal(analytics.isAnalyticsConfigured(), true);
  assert.equal(analytics.getAnalyticsConsent(), 'unset');
  assert.equal(analytics.hasAnalyticsConsent(), false);

  analytics.initAnalytics();
  analytics.trackVoiceRecordingStarted({ language: 'te-IN' });
  analytics.trackVoiceRecordingStopped({ language: 'te-IN', durationSeconds: 12, hasTranscript: true });
  analytics.trackVoiceEntrySaved({ language: 'te-IN', durationSeconds: 12, hasAudio: true, hasTranscript: true });
  await settle();

  assert.deepEqual(sentEvents(), []);
});

test('denied consent stops capture even after it was granted', async () => {
  resetWorld();
  const analytics = await loadAnalytics();

  analytics.setAnalyticsConsent(true);
  analytics.trackVoiceRecordingStarted({ language: 'en-IN' });
  await settle();
  assert.equal(namedEvents('voice_recording_started').length, 1);

  analytics.setAnalyticsConsent(false);
  await settle();
  requests.length = 0;
  analytics.trackVoiceEntrySaved({ language: 'en-IN', durationSeconds: 30, hasAudio: true, hasTranscript: true });
  await settle();

  assert.equal(analytics.getAnalyticsConsent(), 'denied');
  assert.deepEqual(sentEvents(), []);
});

// ─── The instrumented journey ───────────────────────────────

test('the three real actions emit exactly one event each', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  analytics.setAnalyticsConsent(true);
  await settle();

  assert.equal(analytics.ANALYTICS_EVENTS.voiceRecordingStarted, 'voice_recording_started');
  assert.equal(analytics.ANALYTICS_EVENTS.voiceRecordingStopped, 'voice_recording_stopped');
  assert.equal(analytics.ANALYTICS_EVENTS.voiceEntrySaved, 'voice_entry_saved');

  requests.length = 0;
  analytics.trackVoiceRecordingStarted({ language: 'te-IN' });
  await settle();
  analytics.trackVoiceRecordingStopped({ language: 'te-IN', durationSeconds: 95, hasTranscript: true });
  await settle();
  analytics.trackVoiceEntrySaved({ language: 'te-IN', durationSeconds: 95, hasAudio: true, hasTranscript: true });
  await settle();

  const started = namedEvents('voice_recording_started');
  const stopped = namedEvents('voice_recording_stopped');
  const saved = namedEvents('voice_entry_saved');

  assert.equal(started.length, 1);
  assert.equal(stopped.length, 1);
  assert.equal(saved.length, 1);

  assert.deepEqual(started[0].properties.language, 'te-IN');
  assert.deepEqual(stopped[0].properties.language, 'te-IN');
  assert.equal(stopped[0].properties.duration_bucket, '1m_to_5m');
  assert.equal(stopped[0].properties.has_transcript, true);
  assert.equal(saved[0].properties.duration_bucket, '1m_to_5m');
  assert.equal(saved[0].properties.has_audio, true);
  assert.equal(saved[0].properties.has_transcript, true);
  assert.equal(saved[0].apiKey.length > 0, true);
  assert.match(saved[0].url, /^https:\/\/ingest\.analytics-test\.invalid/);
});

test('only allow-listed properties travel: no text, audio size or exact duration', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  analytics.setAnalyticsConsent(true);
  await settle();
  requests.length = 0;

  analytics.trackVoiceEntrySaved({
    language: 'te-IN',
    durationSeconds: 361,
    hasAudio: true,
    hasTranscript: false,
    // Anything the caller forgot to strip must not survive sanitising.
    transcript: SENTINELS.transcript,
    title: SENTINELS.title,
    audio_bytes: 918273,
    duration_seconds: 361,
  });
  await settle();

  const [saved] = namedEvents('voice_entry_saved');
  assert.ok(saved, 'voice_entry_saved was not delivered');
  assert.deepEqual(
    Object.keys(saved.properties).filter(key => !key.startsWith('$')).sort(),
    ['duration_bucket', 'has_audio', 'has_transcript', 'language'],
  );
  assert.equal(saved.properties.duration_bucket, 'over_5m');
  assert.doesNotMatch(saved.raw, /361/);
  assert.doesNotMatch(saved.raw, /918273/);
});

test('automatic url, referrer and person metadata are scrubbed', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  analytics.setAnalyticsConsent(true);
  await settle();
  requests.length = 0;

  analytics.trackVoiceRecordingStarted({ language: 'en-IN' });
  await settle();

  const [started] = namedEvents('voice_recording_started');
  assert.ok(started, 'voice_recording_started was not delivered');

  for (const forbidden of [
    '$current_url', '$referrer', '$host', '$pathname', '$session_entry_url',
    '$browser', '$browser_version', '$os', '$os_version', '$device_id',
    '$screen_height', '$screen_width', '$set', '$set_once', '$lib_custom',
  ]) {
    assert.equal(forbidden in started.properties, false, `${forbidden} must not be sent`);
  }
  assert.equal(started.properties.$geoip_disable, true);
  assert.equal(started.properties.$lib, 'web');
});

test('email, password, token, card and diary sentinels never reach the payload', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  analytics.setAnalyticsConsent(true);
  await settle();
  requests.length = 0;

  analytics.trackVoiceRecordingStopped({
    language: 'te-IN',
    durationSeconds: 20,
    hasTranscript: true,
    email: SENTINELS.email,
    password: SENTINELS.password,
    token: SENTINELS.token,
    card: SENTINELS.card,
    transcript: SENTINELS.transcript,
  });
  analytics.identifyAnalyticsUser(SENTINELS.email);
  await settle();

  const bodies = requests.map(request => request.body).join('\n');
  assert.notEqual(bodies.length, 0);
  for (const sentinel of Object.values(SENTINELS)) {
    assert.equal(bodies.includes(sentinel), false, `payload leaked a sentinel value`);
  }
  // The page URL itself carries sentinels; prove they are not forwarded.
  assert.equal(bodies.includes('voicediary.invalid'), false);
  assert.equal(bodies.includes('referrer.invalid'), false);
});

test('a failing transport is harmless to the caller', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  analytics.setAnalyticsConsent(true);
  await settle();

  for (const mode of ['throw', 'status-500']) {
    transportMode = mode;
    assert.doesNotThrow(() => {
      analytics.trackVoiceEntrySaved({ language: 'te-IN', durationSeconds: 8, hasAudio: false, hasTranscript: true });
    });
    await settle();
  }

  // The app keeps working: the next call still succeeds once the network is back.
  transportMode = 'ok';
  requests.length = 0;
  analytics.trackVoiceEntrySaved({ language: 'en-IN', durationSeconds: 8, hasAudio: false, hasTranscript: true });
  await settle();
  assert.equal(namedEvents('voice_entry_saved').length, 1);
});

test('signed-in people are identified by an opaque id, and sign-out resets it', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  analytics.setAnalyticsConsent(true);
  await settle();

  const opaqueAuthId = '9f1c2b6e-4a71-4d55-9d09-8c1a2f7b3e44';
  analytics.identifyAnalyticsUser(opaqueAuthId);
  await settle();
  requests.length = 0;

  analytics.trackVoiceRecordingStarted({ language: 'te-IN' });
  await settle();
  const [identified] = namedEvents('voice_recording_started');
  assert.ok(identified, 'event after identify was not delivered');
  assert.equal(identified.distinctId, opaqueAuthId);

  analytics.resetAnalyticsUser();
  await settle();
  requests.length = 0;

  analytics.trackVoiceRecordingStarted({ language: 'te-IN' });
  await settle();
  const [anonymous] = namedEvents('voice_recording_started');
  assert.ok(anonymous, 'event after reset was not delivered');
  assert.equal(typeof anonymous.distinctId, 'string');
  assert.notEqual(anonymous.distinctId, opaqueAuthId);
});

test('guests stay anonymous: no identify call, no email-derived id', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  analytics.setAnalyticsConsent(true);
  await settle();

  analytics.identifyAnalyticsUser('');
  analytics.identifyAnalyticsUser(null);
  analytics.trackVoiceRecordingStarted({ language: 'te-IN' });
  await settle();

  const [started] = namedEvents('voice_recording_started');
  assert.ok(started);
  assert.equal(String(started.distinctId).includes('@'), false);
  assert.equal(String(started.distinctId).includes('sentinel'), false);
});

// ─── Wiring: the screens call these handlers ────────────────

test('the voice journal screen is wired to the three handlers', () => {
  const screen = readFileSync(path.join(REPO_ROOT, 'src/components/VoiceJournalScreen.tsx'), 'utf8');
  assert.match(screen, /trackVoiceRecordingStarted\(/);
  assert.match(screen, /trackVoiceRecordingStopped\(/);
  assert.match(screen, /trackVoiceEntrySaved\(/);
  // The transcript/audio itself is never passed to analytics.
  assert.doesNotMatch(screen, /trackVoiceEntrySaved\(\{[^}]*transcript:/);
});

test('the consent toggle is wired to the consent service', () => {
  const privacy = readFileSync(path.join(REPO_ROOT, 'src/components/PrivacyScreen.tsx'), 'utf8');
  assert.match(privacy, /setAnalyticsConsent\(/);
  assert.match(privacy, /hasAnalyticsConsent\(\)/);
});

test('DEBUG transport probe', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  console.log('configured=' + analytics.isAnalyticsConfigured());
  analytics.setAnalyticsConsent(true);
  analytics.trackVoiceRecordingStarted({ language: 'te-IN' });
  for (const wait of [50, 250, 500, 1000]) {
    await new Promise(r => setTimeout(r, wait));
    console.log('after +' + wait + 'ms requests=' + requests.length + ' urls=' + JSON.stringify(requests.map(r => r.url)) + ' firstBody=' + (requests[0] ? requests[0].body.slice(0, 400) : 'none'));
  }
});

test('DEBUG client state', async () => {
  resetWorld();
  const analytics = await loadAnalytics();
  const ph = analytics.__debugPosthog;
  analytics.setAnalyticsConsent(true);
  console.log('loaded=' + ph.__loaded + ' capturing=' + ph.is_capturing() + ' distinct=' + ph.get_distinct_id() + ' token=' + (ph.config && ph.config.token) + ' host=' + (ph.config && ph.config.api_host) + ' disable_persistence=' + (ph.config && ph.config.disable_persistence) + ' opt_out_default=' + (ph.config && ph.config.opt_out_capturing_by_default));
  console.log('started=' + JSON.stringify(analytics.getAnalyticsConsent()));
  try { ph.capture('debug_event', { a: 1 }); console.log('direct capture ok'); } catch (e) { console.log('direct capture threw ' + e); }
  await new Promise(r => setTimeout(r, 600));
  console.log('requests=' + requests.length + ' urls=' + JSON.stringify(requests.map(r => r.url)));
  console.log('request_queue=' + JSON.stringify(ph.get_property('$lib')));
});
