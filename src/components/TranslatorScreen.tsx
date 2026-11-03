import { useState, useCallback, useRef, useEffect } from 'react'
import { useToast } from '../hooks/useToast'
import { TrashIcon } from './Icons'
import {
  translate, LANGUAGES, SPEECH_LANG_MAP,
  saveTranslation, getSavedTranslations, deleteTranslation,
  type SavedTranslation, type Language,
} from '../services/translator'
import {
  startSpeechSession, canUseSpeech, type SpeechSession,
} from '../services/speechRecognition'

export default function TranslatorScreen() {
  const [sourceLang, setSourceLang] = useState<Language>(LANGUAGES[0]) // Telugu
  const [targetLang, setTargetLang] = useState<Language>(LANGUAGES[1]) // English
  const [sourceText, setSourceText] = useState('')
  const [translatedText, setTranslatedText] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<SavedTranslation[]>(getSavedTranslations())
  const [showSaved, setShowSaved] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const toast = useToast()
  const speechRef = useRef<SpeechSession | null>(null)
  const spokenRef = useRef('')
  const mountedRef = useRef(true)
  const listeningWantedRef = useRef(false)

  const showToast = toast.show

  const handleTranslate = useCallback(async (text?: string) => {
    const t = text || sourceText
    if (!t.trim()) return
    setLoading(true); setError(null)
    try {
      const result = await translate(t, sourceLang.code, targetLang.code)
      setTranslatedText(result.translatedText)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Translation failed')
    }
    setLoading(false)
  }, [sourceText, sourceLang, targetLang])

  /** Stop the microphone and (by default) translate what was spoken. */
  const stopVoice = useCallback(async (translateAfter = true) => {
    listeningWantedRef.current = false
    const session = speechRef.current
    speechRef.current = null
    if (session) {
      try { await session.stop() } catch { /* already stopped */ }
    }
    setIsListening(false)
    const text = spokenRef.current.trim()
    if (translateAfter && text) await handleTranslate(text)
  }, [handleTranslate])

  // Release the microphone if the screen is left while listening.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      listeningWantedRef.current = false
      void speechRef.current?.stop()
      speechRef.current = null
    }
  }, [])

  const handleSwap = () => {
    if (isListening) void stopVoice(false)
    setSourceLang(targetLang); setTargetLang(sourceLang)
    setSourceText(translatedText); setTranslatedText(sourceText)
  }

  const handleSave = () => {
    if (!sourceText.trim() || !translatedText.trim()) return
    saveTranslation({
      sourceLang: sourceLang.code, targetLang: targetLang.code,
      sourceText, translatedText,
    })
    setSaved(getSavedTranslations())
    showToast('✅ Translation saved!')
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(translatedText)
      showToast('📋 Copied!')
    } catch { showToast('Copy failed') }
  }

  const handleDelete = (id: string) => {
    deleteTranslation(id)
    setSaved(getSavedTranslations())
    showToast('🗑️ Deleted')
  }

  const handleVoiceInput = async () => {
    if (isListening) {
      await stopVoice()
      return
    }

    if (!canUseSpeech()) {
      setError('Speech recognition is not supported here. Use Google Chrome or Microsoft Edge, or the VoiceDiary app.')
      return
    }

    setError(null)
    spokenRef.current = sourceText.trim()
    listeningWantedRef.current = true
    setIsListening(true)

    try {
      // Keep listening across pauses until the user taps Stop. The previous
      // one-shot version stopped after the first sentence, which looked like
      // the mic had stopped working.
      const session = await startSpeechSession({
        lang: SPEECH_LANG_MAP[sourceLang.code] || 'en-US',
        continuous: true,
        onFinal: text => {
          spokenRef.current = [spokenRef.current, text]
            .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
          setSourceText(spokenRef.current)
        },
        onInterim: text => {
          const live = [spokenRef.current, text]
            .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
          setSourceText(live)
        },
        onError: message => {
          listeningWantedRef.current = false
          setError(message)
          setIsListening(false)
          speechRef.current = null
        },
      })

      // The screen may have closed, or the user may have tapped Stop, while
      // the permission prompt / engine was still starting.
      if (!mountedRef.current || !listeningWantedRef.current) {
        void session.stop()
        return
      }
      speechRef.current = session
    } catch (e) {
      listeningWantedRef.current = false
      setIsListening(false)
      setError(e instanceof Error ? e.message : 'Could not start speech recognition')
    }
  }

  return (
    <div className="tab-content">
      {/* Language Selectors */}
      <div className="translator-langs">
        <div className="lang-selector">
          <label className="lang-label">From</label>
          <select className="lang-select"
            value={sourceLang.code}
            onChange={e => {
              if (isListening) void stopVoice(false)
              setSourceLang(LANGUAGES.find(l => l.code === e.target.value)!)
            }}
          >
            {LANGUAGES.map(l => (
              <option key={l.code} value={l.code}>{l.flag} {l.name}</option>
            ))}
          </select>
        </div>

        <button className="swap-btn" onClick={handleSwap} title="Swap languages">⇄</button>

        <div className="lang-selector">
          <label className="lang-label">To</label>
          <select className="lang-select"
            value={targetLang.code}
            onChange={e => setTargetLang(LANGUAGES.find(l => l.code === e.target.value)!)}
          >
            {LANGUAGES.map(l => (
              <option key={l.code} value={l.code}>{l.flag} {l.name}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Source Input */}
      <div className="trans-box">
        <div className="trans-box-header">
          <span className="trans-box-label">{sourceLang.flag} {sourceLang.name}</span>
          <button className={`voice-input-btn ${isListening ? 'active' : ''}`}
            onClick={handleVoiceInput}
            title={isListening ? 'Stop listening and translate' : `Speak in ${sourceLang.name}`}>
            {isListening ? '⏹ Stop' : '🎤 Speak'}
          </button>
        </div>
        <textarea
          className="trans-textarea"
          value={sourceText}
          onChange={e => setSourceText(e.target.value)}
          placeholder={`Type or speak in ${sourceLang.name}...`}
          rows={4}
        />
        <div className="trans-box-footer">
          <span className="char-count">
            {isListening ? '🎙️ Listening… keep speaking, then tap Stop' : `${sourceText.length} chars`}
          </span>
          <button className="translate-btn" onClick={() => handleTranslate()} disabled={loading || !sourceText.trim()}>
            {loading ? '⏳ Translating...' : '🌐 Translate'}
          </button>
        </div>
      </div>

      {error && <div className="error-box">⚠️ {error}</div>}

      {/* Translation Result */}
      {translatedText && (
        <div className="trans-box result">
          <div className="trans-box-header">
            <span className="trans-box-label">{targetLang.flag} {targetLang.name}</span>
            <div className="trans-result-actions">
              <button className="icon-btn" onClick={handleCopy} title="Copy">📋</button>
              <button className="icon-btn" onClick={handleSave} title="Save">💾</button>
            </div>
          </div>
          <div className="trans-result-text">{translatedText}</div>
        </div>
      )}

      {/* Popular Pairs */}
      <div className="quick-pairs">
        <span className="quick-label">Quick:</span>
        {[
          { s: 'te', t: 'en', label: 'Telugu→English' },
          { s: 'hi', t: 'en', label: 'Hindi→English' },
          { s: 'en', t: 'te', label: 'English→Telugu' },
          { s: 'en', t: 'hi', label: 'English→Hindi' },
        ].map(p => (
          <button key={p.label} className="quick-pair-btn"
            onClick={() => {
              if (isListening) void stopVoice(false)
              setSourceLang(LANGUAGES.find(l => l.code === p.s)!)
              setTargetLang(LANGUAGES.find(l => l.code === p.t)!)
            }}>
            {p.label}
          </button>
        ))}
      </div>

      {/* Saved Translations */}
      <div className="saved-section">
        <button className="saved-toggle" onClick={() => setShowSaved(!showSaved)}>
          📑 Saved Translations ({saved.length}) {showSaved ? '▲' : '▼'}
        </button>
        {showSaved && (
          <div className="saved-list">
            {saved.length === 0 ? (
              <div className="empty-small">No saved translations yet</div>
            ) : saved.map(s => (
              <div key={s.id} className="saved-item">
                <div className="saved-item-langs">
                  {LANGUAGES.find(l => l.code === s.sourceLang)?.flag} → {LANGUAGES.find(l => l.code === s.targetLang)?.flag}
                  <span className="saved-date">{s.date}</span>
                </div>
                <div className="saved-source">{s.sourceText}</div>
                <div className="saved-target">{s.translatedText}</div>
                <button className="saved-delete" onClick={() => handleDelete(s.id)} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <TrashIcon size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {toast.visible && <div className="mini-toast">{toast.msg}</div>}
    </div>
  )
}
