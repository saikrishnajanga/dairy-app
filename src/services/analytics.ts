// ═══════════════════════════════════════════════════════════
//  VoiceDiary Pro — optional product analytics (PostHog)
//
//  Rules this module enforces, so the screens never have to:
//   • Off unless a PostHog project token AND host are configured
//   • Off unless the person granted consent in Security & Privacy
//     (opt_out_capturing_by_default — no decision means off)
//   • Only the handful of events in ANALYTICS_EVENTS are ever sent
//   • Only allow-listed, non-identifying properties travel; diary
//     text, audio, titles, emails and URLs never do
//   • No autocapture, pageviews, session recording, surveys, error
//     capture or feature flags
//   • Analytics can never break the app: every call is best-effort
//
//  See posthog-analytics.md for the product question and contract.
// ═══════════════════════════════════════════════════════════

import posthog from 'posthog-js';
import type { CaptureResult } from 'posthog-js';

/** Where the person's analytics decision lives (per device). */
export const ANALYTICS_CONSENT_KEY = 'vd_analytics_consent';

export type AnalyticsConsent = 'granted' | 'denied';
export type AnalyticsConsentState = AnalyticsConsent | 'unset';

// Empty unless VITE_POSTHOG_PROJECT_TOKEN / VITE_POSTHOG_HOST are set
// (see .env.example). An unknown region leaves capture switched off.
const PROJECT_TOKEN = (import.meta.env.VITE_POSTHOG_PROJECT_TOKEN || '').trim();
const INGESTION_HOST = (import.meta.env.VITE_POSTHOG_HOST || '').trim();

export interface PostHogSettings {
  token: string;
  host: string;
}

// ─── Event contract (see posthog-analytics.md) ──────────────

export const ANALYTICS_EVENTS = {
  voiceRecordingStarted: 'voice_recording_started',
  voiceRecordingStopped: 'voice_recording_stopped',
  voiceEntrySaved: 'voice_entry_saved',
} as const;

export type AnalyticsEvent = typeof ANALYTICS_EVENTS[keyof typeof ANALYTICS_EVENTS];

const ALLOWED_EVENT_NAMES: ReadonlySet<string> = new Set(Object.values(ANALYTICS_EVENTS));

export type VoiceLanguage = 'te-IN' | 'en-IN';

/** Coarse recording length — the exact duration is never sent. */
export type DurationBucket = 'under_15s' | '15s_to_1m' | '1m_to_5m' | 'over_5m';

export interface AnalyticsProperties {
  language?: VoiceLanguage;
  duration_bucket?: DurationBucket;
  has_audio?: boolean;
  has_transcript?: boolean;
}

const APP_PROPERTY_KEYS: (keyof AnalyticsProperties)[] = [
  'language',
  'duration_bucket',
  'has_audio',
  'has_transcript',
];

/**
 * Keys allowed to reach the ingestion endpoint. Everything else the SDK
 * attaches by itself — $current_url, $referrer, $host, $pathname, $browser,
 * $os, $device_id, person properties — is dropped by scrubCaptureResult.
 */
const SAFE_PROPERTY_KEYS = [
  'distinct_id',
  '$lib',
  '$lib_version',
  ...APP_PROPERTY_KEYS,
];

// ─── Configuration ─────────────────────────────────────────

/** Resolved settings, or null when this build has no usable PostHog project. */
export function posthogSettings(): PostHogSettings | null {
  if (!PROJECT_TOKEN || PROJECT_TOKEN.includes('YOUR-')) return null;
  if (!/^https:\/\/[^\s/]+/i.test(INGESTION_HOST)) return null;
  return { token: PROJECT_TOKEN, host: INGESTION_HOST.replace(/\/+$/, '') };
}

export function isAnalyticsConfigured(): boolean {
  return posthogSettings() !== null;
}

// ─── Consent ───────────────────────────────────────────────

export function getAnalyticsConsent(): AnalyticsConsentState {
  try {
    const raw = localStorage.getItem(ANALYTICS_CONSENT_KEY);
    return raw === 'granted' || raw === 'denied' ? raw : 'unset';
  } catch {
    return 'unset';
  }
}

export function hasAnalyticsConsent(): boolean {
  return getAnalyticsConsent() === 'granted';
}

let initialized = false;

/**
 * Start the one PostHog client for this app. Safe to call more than once and
 * safe to call when nothing is configured (it simply stays off).
 */
export function initAnalytics(): boolean {
  if (initialized) return true;
  const settings = posthogSettings();
  if (!settings) return false;

  try {
    posthog.init(settings.token, {
      api_host: settings.host,
      // No implicit collection of any kind.
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      capture_exceptions: false,
      capture_performance: false,
      advanced_disable_flags: true,
      disable_external_dependency_loading: true,
      // Small, readable payloads: this app sends a few events a day.
      disable_compression: true,
      // Consent first: nothing is captured until the person opts in.
      opt_out_capturing_by_default: true,
      respect_dnt: true,
      persistence: 'localStorage',
      disable_cookie: true,
      before_send: scrubCaptureResult,
    });
    initialized = true;
    if (hasAnalyticsConsent()) posthog.opt_in_capturing();
    else posthog.opt_out_capturing();
    return true;
  } catch {
    return false;
  }
}

/**
 * Record the person's decision from Security & Privacy and apply it to the
 * client. Denying turns capture off again straight away.
 */
export function setAnalyticsConsent(granted: boolean): void {
  try {
    localStorage.setItem(ANALYTICS_CONSENT_KEY, granted ? 'granted' : 'denied');
  } catch { /* storage full — the in-memory client still follows the decision */ }

  try {
    if (granted) {
      if (initAnalytics()) posthog.opt_in_capturing();
    } else {
      if (initAnalytics()) posthog.opt_out_capturing();
      posthog.reset();
    }
  } catch { /* analytics must never break the settings screen */ }
}

// ─── Scrubbing ─────────────────────────────────────────────

/**
 * before_send hook: rebuild every event from the allow-list so automatic
 * URL / referrer / person metadata can never leave the device. Events that
 * are not part of the documented contract are dropped entirely.
 */
export function scrubCaptureResult(event: CaptureResult | null): CaptureResult | null {
  if (!event) return null;
  if (!ALLOWED_EVENT_NAMES.has(event.event)) return null;

  const incoming = (event.properties ?? {}) as Record<string, unknown>;
  const properties: Record<string, unknown> = {};
  for (const key of SAFE_PROPERTY_KEYS) {
    const value = incoming[key];
    if (value !== undefined) properties[key] = value;
  }
  properties.$geoip_disable = true;

  return {
    uuid: event.uuid,
    event: event.event,
    properties: properties as CaptureResult['properties'],
    timestamp: event.timestamp,
  };
}

function sanitizeProperties(properties: AnalyticsProperties): Record<string, string | boolean> {
  const clean: Record<string, string | boolean> = {};
  for (const key of APP_PROPERTY_KEYS) {
    const value = properties[key];
    if (typeof value === 'string' || typeof value === 'boolean') clean[key] = value;
  }
  return clean;
}

// ─── Capture ───────────────────────────────────────────────

/** Send one allow-listed event. No-ops without consent or configuration. */
export function captureAnalyticsEvent(
  event: AnalyticsEvent,
  properties: AnalyticsProperties = {},
): void {
  try {
    if (!hasAnalyticsConsent()) return;
    if (!initAnalytics()) return;
    posthog.capture(event, sanitizeProperties(properties));
  } catch { /* transport errors are harmless */ }
}

export function durationBucket(seconds: number): DurationBucket {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'under_15s';
  if (seconds < 15) return 'under_15s';
  if (seconds < 60) return '15s_to_1m';
  if (seconds < 300) return '1m_to_5m';
  return 'over_5m';
}

// ─── The instrumented actions ──────────────────────────────

export function trackVoiceRecordingStarted(props: { language: VoiceLanguage }): void {
  captureAnalyticsEvent(ANALYTICS_EVENTS.voiceRecordingStarted, {
    language: props.language,
  });
}

export function trackVoiceRecordingStopped(props: {
  language: VoiceLanguage;
  durationSeconds: number;
  hasTranscript: boolean;
}): void {
  captureAnalyticsEvent(ANALYTICS_EVENTS.voiceRecordingStopped, {
    language: props.language,
    duration_bucket: durationBucket(props.durationSeconds),
    has_transcript: props.hasTranscript,
  });
}

export function trackVoiceEntrySaved(props: {
  language: VoiceLanguage;
  durationSeconds: number;
  hasAudio: boolean;
  hasTranscript: boolean;
}): void {
  captureAnalyticsEvent(ANALYTICS_EVENTS.voiceEntrySaved, {
    language: props.language,
    duration_bucket: durationBucket(props.durationSeconds),
    has_audio: props.hasAudio,
    has_transcript: props.hasTranscript,
  });
}

// ─── Identity ──────────────────────────────────────────────

/**
 * Identify a signed-in person by the opaque ID their auth provider issued.
 * Guests and on-device profiles stay anonymous.
 */
export function identifyAnalyticsUser(authUserId?: string | null): void {
  try {
    const id = (authUserId ?? '').trim();
    if (!id) return;
    if (!hasAnalyticsConsent()) return;
    if (!initAnalytics()) return;
    posthog.identify(id);
  } catch { /* analytics must never break sign-in */ }
}

/** Drop the identity (and rotate the anonymous id) when someone signs out. */
export function resetAnalyticsUser(): void {
  try {
    posthog.reset();
  } catch { /* analytics must never break sign-out */ }
}
