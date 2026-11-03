// ═══════════════════════════════════════════════════════════
//  Speech input that works on the web AND inside the APK
//
//  • Web (Chrome/Edge): Web Speech API
//  • Android / iOS app: @capacitor-community/speech-recognition
//
//  Android WebViews do not implement the Web Speech API, so every
//  screen that records speech goes through this module. Both paths
//  keep the microphone open across natural pauses until stop() is
//  called, so dictation never ends after the first sentence.
// ═══════════════════════════════════════════════════════════

import { Capacitor } from '@capacitor/core';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';

export interface SpeechHandlers {
  /** A confirmed chunk of speech, ready to append to the transcript. */
  onFinal?: (text: string) => void;
  /** The live, not-yet-confirmed tail of the current phrase. */
  onInterim?: (text: string) => void;
  /** A fatal problem; listening has already stopped when this fires. */
  onError?: (message: string) => void;
}

export interface SpeechSession {
  stop: () => Promise<void>;
}

const WEB_RESTART_MS = 120;
const NATIVE_RESTART_MS = 160;
const NATIVE_FINAL_WAIT_MS = 220;
const NATIVE_WATCHDOG_MS = 1500;
const MAX_CONSECUTIVE_ERRORS = 4;

export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

export function hasWebSpeechSupport(): boolean {
  return typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/** True when some form of speech recognition can run on this device. */
export function canUseSpeech(): boolean {
  return isNativeApp() || hasWebSpeechSupport();
}

// ─── Web Speech API ─────────────────────────────────────────

function startWebSession(
  lang: string,
  continuous: boolean,
  handlers: SpeechHandlers,
): SpeechSession {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let active = true;
  let current: SpeechRecognition | null = null;
  let restartTimer: number | null = null;
  let startupTimer: number | null = null;
  let pending = '';
  let errorStreak = 0;

  const clearRestart = () => {
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
  };

  const clearStartup = () => {
    if (startupTimer !== null) {
      window.clearTimeout(startupTimer);
      startupTimer = null;
    }
  };

  const fail = (message: string) => {
    active = false;
    clearRestart();
    clearStartup();
    pending = '';

    const recognition = current;
    current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try { recognition.abort(); } catch { /* already stopped */ }
    }

    handlers.onInterim?.('');
    handlers.onError?.(message);
  };

  const scheduleRestart = (delay = WEB_RESTART_MS) => {
    if (!active || restartTimer !== null) return;
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      begin();
    }, delay);
  };

  const begin = () => {
    if (!active) return;

    const recognition = new SR();
    current = recognition;
    recognition.lang = lang;
    recognition.continuous = continuous;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    // If the engine never opens the mic (blocked, offline, or missing on this
    // browser) the button would otherwise sit on "Listening…" forever.
    clearStartup();
    startupTimer = window.setTimeout(() => {
      if (!active || current !== recognition) return;
      fail('The speech service did not respond. Check the microphone permission and internet connection, then tap the mic again.');
    }, 8000);

    recognition.onstart = () => {
      if (!active) return;
      clearStartup();
    };

    recognition.onresult = event => {
      if (!active) return;
      clearStartup();

      let finalText = '';
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result?.[0]?.transcript ?? '';
        if (result.isFinal) finalText += ` ${text}`;
        else interim += ` ${text}`;
      }

      if (finalText.trim()) {
        errorStreak = 0;
        pending = '';
        handlers.onFinal?.(finalText.trim());
        handlers.onInterim?.('');
      }
      if (interim.trim()) {
        pending = interim.trim();
        handlers.onInterim?.(pending);
      }
    };

    recognition.onerror = event => {
      if (!active) return;
      clearStartup();
      const code = event.error || 'unknown';

      if (code === 'not-allowed' || code === 'service-not-allowed') {
        fail('Microphone access is blocked. Allow the microphone for this site/app, then tap the mic again.');
        return;
      }
      if (code === 'language-not-supported') {
        fail(`This browser cannot transcribe ${lang}. Try Chrome on Android or the VoiceDiary app, or type the text instead.`);
        return;
      }
      if (code === 'audio-capture') {
        fail('No microphone was found. Check the device audio settings and try again.');
        return;
      }
      // A pause in speech is normal — onend starts the next chunk.
      if (code === 'no-speech' || code === 'aborted') return;

      errorStreak += 1;
      if (errorStreak >= MAX_CONSECUTIVE_ERRORS) {
        fail('Speech recognition keeps failing. Check the internet connection and try again.');
      }
    };

    recognition.onend = () => {
      if (!active) return;
      clearStartup();
      // This instance is finished; ignore anything it emits late.
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      if (!continuous) {
        active = false;
        pending = '';
        handlers.onInterim?.('');
        return;
      }
      scheduleRestart();
    };

    try {
      recognition.start();
    } catch {
      // The previous session may still be releasing the mic.
      scheduleRestart(200);
    }
  };

  begin();

  return {
    stop: async () => {
      if (!active) return;
      active = false;
      clearRestart();
      clearStartup();

      const last = pending.trim();
      pending = '';

      const recognition = current;
      current = null;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try { recognition.abort(); } catch { /* already stopped */ }
      }

      if (last) handlers.onFinal?.(last);
      handlers.onInterim?.('');
    },
  };
}

// ─── Capacitor native recognition ───────────────────────────

async function ensureNativePermission(): Promise<void> {
  const permission = await SpeechRecognition.checkPermissions();
  if (permission.speechRecognition === 'granted') return;

  const requested = await SpeechRecognition.requestPermissions();
  if (requested.speechRecognition !== 'granted') {
    throw new Error('Microphone permission is required for voice input. Open Settings → Apps → Diary → Permissions → Microphone and allow it.');
  }
}

async function startNativeSession(
  lang: string,
  continuous: boolean,
  handlers: SpeechHandlers,
): Promise<SpeechSession> {
  await ensureNativePermission();

  const availability = await SpeechRecognition.available().catch(() => ({ available: true }));
  if (!availability.available) {
    throw new Error('No speech recognition service is available on this device. Enable Google voice typing in Android settings, then try again.');
  }

  let active = true;
  let pending = '';
  let restartTimer: number | null = null;
  let finalTimer: number | null = null;
  let watchdog: number | null = null;
  let failures = 0;
  let startedAt = 0;
  const handles: { remove: () => Promise<void> }[] = [];

  const clearRestart = () => {
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
      restartTimer = null;
    }
  };
  const clearFinal = () => {
    if (finalTimer !== null) {
      window.clearTimeout(finalTimer);
      finalTimer = null;
    }
  };
  const clearWatchdog = () => {
    if (watchdog !== null) {
      window.clearInterval(watchdog);
      watchdog = null;
    }
  };

  const releaseEngine = async () => {
    try { await SpeechRecognition.stop(); } catch { /* already stopped */ }
    for (const handle of handles) {
      try { await handle.remove(); } catch { /* already gone */ }
    }
    handles.length = 0;
  };

  const commit = () => {
    const text = pending.trim();
    pending = '';
    if (text) handlers.onFinal?.(text);
  };

  const scheduleNext = () => {
    if (!active || restartTimer !== null) return;
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      if (active) void begin();
    }, NATIVE_RESTART_MS);
  };

  const commitAndContinue = () => {
    commit();
    handlers.onInterim?.('');
    if (!active) return;
    if (!continuous) {
      active = false;
      try { void SpeechRecognition.stop(); } catch { /* ignore */ }
      return;
    }
    scheduleNext();
  };

  const begin = async (): Promise<void> => {
    if (!active) return;
    startedAt = Date.now();

    try {
      const result = await SpeechRecognition.start({
        language: lang,
        maxResults: 5,
        partialResults: true, // text arrives while the user is still speaking
        popup: false,         // no system dialog; the app owns the UI
      });
      const best = result?.matches?.[0];
      if (best) {
        pending = best;
        handlers.onInterim?.(best);
      }
      failures = 0;
    } catch {
      // Some recognizers reject partial results; try one full utterance.
      try {
        const result = await SpeechRecognition.start({
          language: lang,
          maxResults: 5,
          partialResults: false,
          popup: false,
        });
        const best = result?.matches?.[0];
        if (best) {
          failures = 0;
          handlers.onFinal?.(best);
        } else {
          failures += 1;
        }
      } catch {
        failures += 1;
      }

      if (failures >= MAX_CONSECUTIVE_ERRORS) {
        active = false;
        clearRestart();
        clearFinal();
        clearWatchdog();
        void releaseEngine();
        handlers.onInterim?.('');
        handlers.onError?.('The speech engine is not responding. Make sure voice input is enabled on this device, then try again.');
        return;
      }
      scheduleNext();
    }
  };

  try {
    handles.push(
      await SpeechRecognition.addListener('partialResults', data => {
        if (!active) return;
        const text = data?.matches?.[0] || '';
        if (!text) return;
        failures = 0;
        pending = text;
        handlers.onInterim?.(text);
      }),
    );
    handles.push(
      await SpeechRecognition.addListener('listeningState', data => {
        if (!active || data?.status !== 'stopped') return;
        // Let the last final result land, then commit and reopen the mic.
        clearFinal();
        finalTimer = window.setTimeout(() => {
          finalTimer = null;
          if (active) commitAndContinue();
        }, NATIVE_FINAL_WAIT_MS);
      }),
    );
  } catch {
    // Listener registration can fail on very old plugin builds; the
    // watchdog below still restarts listening.
  }

  watchdog = window.setInterval(async () => {
    if (!active || restartTimer !== null || finalTimer !== null) return;
    // Give a freshly started session time to register with the engine.
    if (Date.now() - startedAt < 1000) return;
    try {
      const status = await SpeechRecognition.isListening();
      if (!status?.listening) commitAndContinue();
    } catch { /* status unavailable — leave the engine alone */ }
  }, NATIVE_WATCHDOG_MS);

  await begin();

  return {
    stop: async () => {
      active = false;
      clearRestart();
      clearFinal();
      clearWatchdog();
      commit();
      handlers.onInterim?.('');
      await releaseEngine();
    },
  };
}

// ─── Public API ─────────────────────────────────────────────

/**
 * Open the microphone and stream speech until `stop()` is called.
 * Throws when speech input is unavailable or permission is refused.
 */
export async function startSpeechSession(options: {
  lang: string;
  continuous?: boolean;
} & SpeechHandlers): Promise<SpeechSession> {
  const { lang, continuous = true, ...handlers } = options;

  if (isNativeApp()) {
    return startNativeSession(lang, continuous, handlers);
  }
  if (!hasWebSpeechSupport()) {
    throw new Error('Speech recognition is not supported in this browser. Use Google Chrome or Microsoft Edge, or the VoiceDiary app.');
  }
  return startWebSession(lang, continuous, handlers);
}
