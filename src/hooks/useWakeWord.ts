import { useEffect, useRef, useState } from 'react';

const WAKE_WORD_PREF_KEY = 'nexus_wake_word_enabled_v1';

export function loadWakeWordEnabled(): boolean {
  try {
    return localStorage.getItem(WAKE_WORD_PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveWakeWordEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(WAKE_WORD_PREF_KEY, enabled ? 'true' : 'false');
  } catch {}
}

export function normalizeSpeechPhrase(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesHiNexus(raw: string): boolean {
  const s = normalizeSpeechPhrase(raw);
  if (!s) return false;
  return /\b(hi|hey|high|oi|ei|ai|ola|fala)\s+(nexus|nexos|nexo|nexu|necsus)\b/.test(s)
    || /\bnexus\s+(acorda|ouve|escuta|vem|abre|abrir)\b/.test(s);
}

export function matchesByeNexus(raw: string): boolean {
  const s = normalizeSpeechPhrase(raw);
  if (!s) return false;
  return /\b(bye|bai|by|tchau|xau|chau|adeus|ate\s+mais|fechar|fecha)\s+(nexus|nexos|nexo|nexu|necsus)\b/.test(s)
    || /\b(pode\s+fechar|encerrar\s+nexus|sair\s+do\s+nexus)\b/.test(s);
}

export function isWakeWordSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}

interface UseWakeWordOptions {
  enabled: boolean;
  /** Pause continuous recognition when Live Voice WebSocket owns the microphone */
  paused: boolean;
  onWake: () => void;
  onBye: () => void;
}

export function useWakeWord({ enabled, paused, onWake, onBye }: UseWakeWordOptions) {
  const [supported] = useState<boolean>(() => isWakeWordSupported());
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onWakeRef = useRef(onWake);
  const onByeRef = useRef(onBye);
  const enabledRef = useRef(enabled);
  const pausedRef = useRef(paused);
  const lastTriggerRef = useRef(0);

  onWakeRef.current = onWake;
  onByeRef.current = onBye;
  enabledRef.current = enabled;
  pausedRef.current = paused;

  useEffect(() => {
    if (!enabled || paused || !supported) {
      setListening(false);
      return;
    }

    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) return;

    let stopped = false;
    let restartTimer: number | null = null;
    let recognition: any = null;

    const startRec = () => {
      if (stopped || !enabledRef.current || pausedRef.current) return;
      try {
        recognition = new SpeechRec();
        recognition.lang = 'pt-BR';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 2;

        recognition.onstart = () => {
          if (stopped) return;
          setListening(true);
          setError(null);
        };

        recognition.onresult = (event: any) => {
          if (stopped) return;
          const now = Date.now();
          if (now - lastTriggerRef.current < 1600) return;

          const startIdx = Math.max(0, event.resultIndex || 0);
          for (let i = startIdx; i < event.results.length; i++) {
            const result = event.results[i];
            for (let j = 0; j < result.length; j++) {
              const transcript = result[j]?.transcript || '';
              if (matchesByeNexus(transcript)) {
                lastTriggerRef.current = now;
                onByeRef.current();
                return;
              }
              if (matchesHiNexus(transcript)) {
                lastTriggerRef.current = now;
                onWakeRef.current();
                return;
              }
            }
          }
        };

        recognition.onerror = (ev: any) => {
          const code = ev?.error || '';
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            setError('Permissão do microfone negada para "Hi Nexus".');
            setListening(false);
            stopped = true;
            return;
          }
          if (code === 'no-speech' || code === 'aborted') {
            return;
          }
        };

        recognition.onend = () => {
          setListening(false);
          if (stopped || !enabledRef.current || pausedRef.current) return;
          if (restartTimer) window.clearTimeout(restartTimer);
          restartTimer = window.setTimeout(() => {
            startRec();
          }, 420);
        };

        recognition.start();
      } catch {
        setListening(false);
      }
    };

    startRec();

    return () => {
      stopped = true;
      setListening(false);
      if (restartTimer) {
        window.clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (recognition) {
        try {
          recognition.onstart = null;
          recognition.onresult = null;
          recognition.onerror = null;
          recognition.onend = null;
          recognition.stop();
        } catch {}
        recognition = null;
      }
    };
  }, [enabled, paused, supported]);

  return { supported, listening, error };
}
