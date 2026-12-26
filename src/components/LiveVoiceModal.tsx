import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneOff,
  AudioLines,
  Sparkles,
  Loader2,
  Volume2,
  RefreshCw,
  BookmarkCheck,
} from 'lucide-react';
import { AiVoiceId, PersonaMode, ThemeMode } from '../types/chat';
import { getThemeColors } from '../utils/themeStyles';
import { getVoiceMeta, stopGlobalTts } from '../utils/browserTts';
import { cyberAudio } from '../utils/audio';
import { isMemorizeCommand } from '../utils/memory';

export interface LiveTranscriptTurn {
  role: 'user' | 'model';
  text: string;
}

interface LiveVoiceModalProps {
  isOpen: boolean;
  onClose: (savedTurns?: LiveTranscriptTurn[], shouldMemorize?: boolean) => void;
  voiceName?: AiVoiceId;
  userName?: string;
  persona: PersonaMode;
  slangTerms?: string[];
  theme?: ThemeMode;
}

function downsampleTo16kPcmBase64(input: Float32Array, sourceRate: number): string {
  const targetRate = 16000;
  let samples: Float32Array;
  if (sourceRate === targetRate) {
    samples = input;
  } else {
    const ratio = sourceRate / targetRate;
    const newLength = Math.max(1, Math.round(input.length / ratio));
    samples = new Float32Array(newLength);
    for (let i = 0; i < newLength; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[idx] ?? 0;
      const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
      samples[i] = s0 + (s1 - s0) * frac;
    }
  }

  const pcm16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodePcm24kBase64ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  const floats = new Float32Array(new ArrayBuffer(int16.length * 4));
  for (let i = 0; i < int16.length; i++) {
    floats[i] = int16[i] / 32768;
  }
  return floats;
}

function buildCompactPriorTranscript(turns: LiveTranscriptTurn[]): string {
  if (!turns.length) return '';
  return turns
    .slice(-14)
    .map((t) => `${t.role === 'user' ? 'Usuário' : 'GearOn'}: ${t.text.slice(0, 220)}`)
    .join('\n')
    .slice(-2400);
}

export const LiveVoiceModal: React.FC<LiveVoiceModalProps> = ({
  isOpen,
  onClose,
  voiceName = 'Kore',
  userName,
  persona,
  slangTerms = [],
  theme = 'cyber',
}) => {
  const [status, setStatus] = useState<'connecting' | 'reconnecting' | 'listening' | 'speaking' | 'error'>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [turns, setTurns] = useState<LiveTranscriptTurn[]>([]);
  const [liveUserDraft, setLiveUserDraft] = useState('');
  const [liveAiDraft, setLiveAiDraft] = useState('');
  const [memorizeRequested, setMemorizeRequested] = useState(false);
  const [manualReconnectTick, setManualReconnectTick] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const activeOutSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const pingTimerRef = useRef<number | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const resumptionHandleRef = useRef<string | undefined>(undefined);
  const intentionalCloseRef = useRef(false);

  const isMutedRef = useRef(false);
  const isReadyRef = useRef(false);
  const turnsRef = useRef<LiveTranscriptTurn[]>([]);
  const userDraftRef = useRef('');
  const aiDraftRef = useRef('');
  const memorizeRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sessionPropsRef = useRef({ voiceName, userName, persona, slangTerms });
  sessionPropsRef.current = { voiceName, userName, persona, slangTerms };

  isMutedRef.current = isMuted;

  const colors = getThemeColors(theme);
  const voiceMeta = getVoiceMeta(voiceName);

  const clearTimers = () => {
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  };

  const clearPlaybackQueue = () => {
    activeOutSourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    });
    activeOutSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
  };

  const commitUserDraft = () => {
    const uText = userDraftRef.current.trim();
    if (!uText) return;
    if (isMemorizeCommand(uText)) {
      memorizeRef.current = true;
      setMemorizeRequested(true);
    }
    userDraftRef.current = '';
    setLiveUserDraft('');
    const next = [...turnsRef.current, { role: 'user' as const, text: uText }];
    turnsRef.current = next;
    setTurns(next);
  };

  const commitAiDraft = () => {
    const aText = aiDraftRef.current.trim();
    if (!aText) return;
    aiDraftRef.current = '';
    setLiveAiDraft('');
    const next = [...turnsRef.current, { role: 'model' as const, text: aText }];
    turnsRef.current = next;
    setTurns(next);
  };

  const commitDrafts = () => {
    const uText = userDraftRef.current.trim();
    const aText = aiDraftRef.current.trim();
    if (!uText && !aText) return;
    const appended: LiveTranscriptTurn[] = [];
    if (uText) {
      if (isMemorizeCommand(uText)) {
        memorizeRef.current = true;
        setMemorizeRequested(true);
      }
      appended.push({ role: 'user', text: uText });
    }
    if (aText) appended.push({ role: 'model', text: aText });
    userDraftRef.current = '';
    aiDraftRef.current = '';
    setLiveUserDraft('');
    setLiveAiDraft('');
    if (appended.length > 0) {
      const next = [...turnsRef.current, ...appended];
      turnsRef.current = next;
      setTurns(next);
    }
  };

  const closeSocketOnly = () => {
    isReadyRef.current = false;
    if (pingTimerRef.current !== null) {
      window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        if (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING) {
          wsRef.current.close();
        }
      } catch {}
      wsRef.current = null;
    }
  };

  const cleanupSession = () => {
    intentionalCloseRef.current = true;
    clearTimers();
    closeSocketOnly();
    clearPlaybackQueue();

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {}
      processorRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {}
      sourceNodeRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (inputCtxRef.current) {
      try {
        void inputCtxRef.current.close();
      } catch {}
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      try {
        void outputCtxRef.current.close();
      } catch {}
      outputCtxRef.current = null;
    }
  };

  // Reset transcript only when opening a brand-new modal session
  useEffect(() => {
    if (!isOpen) return;
    setTurns([]);
    setLiveUserDraft('');
    setLiveAiDraft('');
    setMemorizeRequested(false);
    turnsRef.current = [];
    userDraftRef.current = '';
    aiDraftRef.current = '';
    memorizeRef.current = false;
    resumptionHandleRef.current = undefined;
    reconnectAttemptsRef.current = 0;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    stopGlobalTts();
    intentionalCloseRef.current = false;
    setErrorMsg(null);
    setIsMuted(false);
    if (manualReconnectTick === 0) {
      setStatus('connecting');
    } else {
      setStatus('reconnecting');
      reconnectAttemptsRef.current = 0;
    }

    let cancelled = false;

    const scheduleReconnect = (handleFromServer?: string | null) => {
      if (cancelled || intentionalCloseRef.current) return;
      commitDrafts();
      closeSocketOnly();
      if (handleFromServer) {
        resumptionHandleRef.current = handleFromServer;
      }

      if (reconnectAttemptsRef.current >= 8) {
        setErrorMsg('A conexão de voz caiu após várias tentativas. Toque em Reconectar para continuar.');
        setStatus('error');
        return;
      }

      reconnectAttemptsRef.current += 1;
      const delayMs = Math.min(3500, 450 * Math.pow(1.4, reconnectAttemptsRef.current - 1));
      setStatus('reconnecting');
      setErrorMsg(null);

      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!cancelled && !intentionalCloseRef.current) {
          connectWs(true);
        }
      }, delayMs);
    };

    const connectWs = (isReconnect: boolean) => {
      if (cancelled || intentionalCloseRef.current) return;
      closeSocketOnly();

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/api/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled || intentionalCloseRef.current) return;
        const sp = sessionPropsRef.current;
        ws.send(
          JSON.stringify({
            type: 'start',
            voiceName: sp.voiceName,
            userName: sp.userName,
            persona: sp.persona,
            slangTerms: sp.slangTerms,
            resumptionHandle: isReconnect ? resumptionHandleRef.current : undefined,
            priorTranscript: isReconnect ? buildCompactPriorTranscript(turnsRef.current) : undefined,
          })
        );

        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }));
            } catch {}
          }
        }, 15000);
      };

      ws.onmessage = (ev) => {
        if (cancelled || intentionalCloseRef.current) return;
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'pong') return;

          if (msg.type === 'ready') {
            isReadyRef.current = true;
            reconnectAttemptsRef.current = 0;
            setErrorMsg(null);
            setStatus('listening');
            if (!isReconnect) {
              cyberAudio.playToggle(true);
            }
          } else if (msg.type === 'resumptionUpdate' && typeof msg.handle === 'string') {
            resumptionHandleRef.current = msg.handle;
          } else if (msg.type === 'audio' && typeof msg.data === 'string') {
            setStatus('speaking');
            const outCtx = outputCtxRef.current;
            if (!outCtx) return;
            if (outCtx.state === 'suspended') void outCtx.resume().catch(() => {});

            const floats = decodePcm24kBase64ToFloat32(msg.data);
            if (floats.length === 0) return;

            const buf = outCtx.createBuffer(1, floats.length, 24000);
            buf.copyToChannel(floats, 0);

            const src = outCtx.createBufferSource();
            src.buffer = buf;
            src.connect(outCtx.destination);

            const startAt = Math.max(outCtx.currentTime + 0.015, nextStartTimeRef.current);
            src.start(startAt);
            nextStartTimeRef.current = startAt + buf.duration;

            activeOutSourcesRef.current.add(src);
            src.onended = () => {
              activeOutSourcesRef.current.delete(src);
              if (activeOutSourcesRef.current.size === 0 && !cancelled && isReadyRef.current) {
                setStatus('listening');
              }
            };
          } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
            if (aiDraftRef.current.trim()) {
              commitAiDraft();
            }
            userDraftRef.current = `${userDraftRef.current} ${msg.text}`.replace(/\s+/g, ' ').trim();
            setLiveUserDraft(userDraftRef.current);
            if (msg.finished) {
              commitUserDraft();
            }
          } else if (msg.type === 'inputTranscriptFinished') {
            commitUserDraft();
          } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
            if (userDraftRef.current.trim()) {
              commitUserDraft();
            }
            aiDraftRef.current = `${aiDraftRef.current}${msg.text}`;
            setLiveAiDraft(aiDraftRef.current);
            if (msg.finished) {
              commitAiDraft();
            }
          } else if (msg.type === 'outputTranscriptFinished') {
            commitAiDraft();
          } else if (msg.type === 'interrupted') {
            clearPlaybackQueue();
            commitDrafts();
            setStatus('listening');
          } else if (msg.type === 'turnComplete') {
            commitDrafts();
            if (activeOutSourcesRef.current.size === 0 && isReadyRef.current) {
              setStatus('listening');
            }
          } else if (msg.type === 'goAway') {
            // Proactively rotate the session before server forcibly drops it
            scheduleReconnect(msg.resumptionHandle || resumptionHandleRef.current);
          } else if (msg.type === 'closed') {
            scheduleReconnect(msg.resumptionHandle || resumptionHandleRef.current);
          } else if (msg.type === 'error') {
            commitDrafts();
            if (!isReadyRef.current && reconnectAttemptsRef.current < 2) {
              scheduleReconnect(null);
            } else {
              setErrorMsg(msg.message || 'Falha na conversa em tempo real.');
              setStatus('error');
            }
          }
        } catch {}
      };

      ws.onerror = () => {
        if (cancelled || intentionalCloseRef.current) return;
        // Let onclose drive automatic reconnect cleanly
      };

      ws.onclose = () => {
        if (cancelled || intentionalCloseRef.current) return;
        scheduleReconnect(resumptionHandleRef.current);
      };
    };

    const handleVisibilityResume = () => {
      if (document.visibilityState !== 'visible') return;
      if (inputCtxRef.current?.state === 'suspended') void inputCtxRef.current.resume().catch(() => {});
      if (outputCtxRef.current?.state === 'suspended') void outputCtxRef.current.resume().catch(() => {});
      const ws = wsRef.current;
      if (!cancelled && !intentionalCloseRef.current && (!ws || ws.readyState === WebSocket.CLOSED)) {
        scheduleReconnect(resumptionHandleRef.current);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityResume);

    const start = async () => {
      try {
        if (!streamRef.current) {
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error('Seu navegador não oferece suporte a microfone em tempo real.');
          }
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          if (cancelled) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
        }

        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (!inputCtxRef.current || inputCtxRef.current.state === 'closed') {
          inputCtxRef.current = new AudioCtx({ sampleRate: 16000 });
        }
        if (!outputCtxRef.current || outputCtxRef.current.state === 'closed') {
          outputCtxRef.current = new AudioCtx({ sampleRate: 24000 });
        }

        const inputCtx = inputCtxRef.current;
        const outputCtx = outputCtxRef.current;
        if (inputCtx.state === 'suspended') await inputCtx.resume().catch(() => {});
        if (outputCtx.state === 'suspended') await outputCtx.resume().catch(() => {});
        nextStartTimeRef.current = outputCtx.currentTime;

        if (!processorRef.current && streamRef.current) {
          const srcNode = inputCtx.createMediaStreamSource(streamRef.current);
          const processor = inputCtx.createScriptProcessor(2048, 1, 1);
          sourceNodeRef.current = srcNode;
          processorRef.current = processor;

          const silentGain = inputCtx.createGain();
          silentGain.gain.value = 0;

          processor.onaudioprocess = (e) => {
            const ctxNow = inputCtxRef.current;
            if (ctxNow && ctxNow.state === 'suspended') {
              void ctxNow.resume().catch(() => {});
            }
            if (cancelled || !isReadyRef.current || isMutedRef.current) {
              setAudioLevel(0);
              return;
            }
            const wsCurr = wsRef.current;
            if (!wsCurr || wsCurr.readyState !== WebSocket.OPEN) return;

            const ch0 = e.inputBuffer.getChannelData(0);
            let sumSq = 0;
            for (let i = 0; i < ch0.length; i++) {
              sumSq += ch0[i] * ch0[i];
            }
            const rms = Math.sqrt(sumSq / ch0.length);
            setAudioLevel(Math.min(1, rms * 6));

            const base64Pcm = downsampleTo16kPcmBase64(ch0, ctxNow?.sampleRate || 16000);
            try {
              wsCurr.send(JSON.stringify({ type: 'audio', data: base64Pcm }));
            } catch {}
          };

          srcNode.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(inputCtx.destination);
        }

        connectWs(manualReconnectTick > 0 || turnsRef.current.length > 0);
      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(
            err?.name === 'NotAllowedError'
              ? 'Permissão do microfone negada. Libere o microfone no navegador para conversar por voz.'
              : err?.message || 'Não foi possível iniciar a conversa em tempo real.'
          );
          setStatus('error');
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityResume);
      clearTimers();
      closeSocketOnly();
      if (!isOpen) {
        cleanupSession();
      }
    };
  }, [isOpen, manualReconnectTick]);

  // Ensure mic/audio contexts are always released when modal closes or unmounts
  useEffect(() => {
    if (!isOpen) {
      cleanupSession();
    }
    return () => {
      cleanupSession();
    };
  }, [isOpen]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'auto' });
  }, [turns, liveUserDraft, liveAiDraft]);

  if (!isOpen) return null;

  const handleFinish = () => {
    cyberAudio.playClick();
    commitDrafts();
    const collected = [...turnsRef.current];
    const shouldMem = memorizeRef.current;
    cleanupSession();
    onClose(collected, shouldMem);
  };

  const handleManualReconnect = () => {
    cyberAudio.playClick();
    reconnectAttemptsRef.current = 0;
    setErrorMsg(null);
    setStatus('reconnecting');
    setManualReconnectTick((t) => t + 1);
  };

  const orbScale =
    status === 'speaking' ? 1.14 : status === 'listening' ? 1 + audioLevel * 0.22 : 1;

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 animate-fadeIn">
      <div
        className={`w-full max-w-lg rounded-3xl border p-5 sm:p-6 shadow-2xl flex flex-col gap-4 max-h-[90vh] ${colors.panelBg} ${colors.border}`}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono font-bold border ${colors.badgeBg}`}>
              <AudioLines className="w-3.5 h-3.5 animate-pulse" />
              MODO VOZ AO VIVO
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-white/5 border border-white/15 text-slate-300">
              <Volume2 className="w-3 h-3 text-cyan-300" />
              {voiceMeta.label}
            </span>
            {memorizeRequested && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 border border-emerald-400/40 text-emerald-300"
                title="Esta conversa será memorizada ao encerrar"
              >
                <BookmarkCheck className="w-3 h-3" />
                Memorizada
              </span>
            )}
          </div>

          <span className="text-[11px] font-mono text-slate-400">
            {status === 'connecting'
              ? 'Conectando...'
              : status === 'reconnecting'
              ? 'Reconectando...'
              : status === 'speaking'
              ? 'Respondendo'
              : status === 'error'
              ? 'Desconectado'
              : isMuted
              ? 'Silenciado'
              : 'Ouvindo'}
          </span>
        </div>

        {/* Futuristic Neural Voice Orb */}
        <div className="py-4 flex flex-col items-center justify-center gap-3">
          <div className="relative flex items-center justify-center w-32 h-32">
            <div
              className={`absolute inset-0 rounded-full blur-xl opacity-45 transition-transform duration-150 ${
                status === 'error'
                  ? 'bg-rose-500'
                  : status === 'reconnecting'
                  ? 'bg-amber-400'
                  : status === 'speaking'
                  ? 'bg-cyan-400'
                  : isMuted
                  ? 'bg-slate-600'
                  : 'bg-sky-500'
              }`}
              style={{ transform: `scale(${orbScale})` }}
            />
            <div
              className={`relative w-24 h-24 rounded-full border-2 flex items-center justify-center transition-transform duration-150 bg-black/70 ${
                status === 'error'
                  ? 'border-rose-400 text-rose-300'
                  : status === 'reconnecting'
                  ? 'border-amber-400 text-amber-200'
                  : status === 'speaking'
                  ? 'border-cyan-300 text-cyan-200 shadow-[0_0_30px_rgba(34,211,238,0.5)]'
                  : isMuted
                  ? 'border-slate-500 text-slate-400'
                  : 'border-sky-400 text-sky-200 shadow-[0_0_24px_rgba(56,189,248,0.35)]'
              }`}
              style={{ transform: `scale(${orbScale})` }}
            >
              {status === 'connecting' || status === 'reconnecting' ? (
                <Loader2 className="w-9 h-9 animate-spin" />
              ) : status === 'speaking' ? (
                <Sparkles className="w-9 h-9 animate-pulse" />
              ) : isMuted ? (
                <MicOff className="w-9 h-9" />
              ) : (
                <AudioLines className="w-9 h-9" />
              )}
            </div>
          </div>

          <p className="text-xs sm:text-sm font-mono text-center text-slate-200">
            {status === 'connecting' && 'Estabelecendo canal neural em tempo real...'}
            {status === 'reconnecting' && 'Reconectando canal de voz mantendo sua conversa...'}
            {status === 'listening' &&
              (isMuted
                ? 'Microfone pausado — toque no botão para falar'
                : 'Pode falar naturalmente com o GearOn')}
            {status === 'speaking' && `${voiceMeta.label} está respondendo... (pode interromper falando)`}
            {status === 'error' && (errorMsg || 'Erro de conexão')}
          </p>
        </div>

        {/* Live Transcript Log */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-[110px] max-h-52 overflow-y-auto rounded-2xl bg-black/45 border border-white/10 p-3 space-y-2 text-xs scrollbar-thin"
        >
          {turns.length === 0 && !liveUserDraft && !liveAiDraft ? (
            <p className="text-[11px] font-mono text-slate-500 text-center py-4">
              As falas aparecem aqui em tempo real...
            </p>
          ) : (
            <>
              {turns.map((t, idx) => (
                <div
                  key={idx}
                  className={`px-2.5 py-1.5 rounded-xl ${
                    t.role === 'user'
                      ? 'bg-cyan-950/40 border border-cyan-500/25 text-cyan-100'
                      : 'bg-white/5 border border-white/10 text-slate-200'
                  }`}
                >
                  <span className="font-mono text-[10px] font-bold uppercase opacity-70 mr-1.5">
                    {t.role === 'user' ? 'Você:' : 'GearOn:'}
                  </span>
                  <span>{t.text}</span>
                </div>
              ))}
              {liveUserDraft && (
                <div className="px-2.5 py-1.5 rounded-xl bg-cyan-950/30 border border-cyan-500/20 text-cyan-200/90">
                  <span className="font-mono text-[10px] font-bold uppercase opacity-70 mr-1.5">
                    Você:
                  </span>
                  <span>{liveUserDraft}</span>
                </div>
              )}
              {liveAiDraft && (
                <div className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-slate-200">
                  <span className="font-mono text-[10px] font-bold uppercase opacity-70 mr-1.5">
                    GearOn:
                  </span>
                  <span>{liveAiDraft}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Controls */}
        <div className="flex items-center justify-center gap-2.5 sm:gap-3 pt-1 flex-wrap">
          {status === 'error' ? (
            <button
              type="button"
              onClick={handleManualReconnect}
              className="flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/60 text-cyan-100 text-xs font-mono font-semibold transition-all cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reconectar</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                cyberAudio.playToggle(!isMuted);
                setIsMuted((prev) => !prev);
              }}
              disabled={status === 'connecting' || status === 'reconnecting'}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl border text-xs font-mono font-semibold transition-all cursor-pointer disabled:opacity-40 ${
                isMuted
                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 hover:bg-amber-500/30'
                  : 'bg-white/10 border-white/20 text-white hover:bg-white/15'
              }`}
            >
              {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{isMuted ? 'Ativar Voz' : 'Silenciar'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleFinish}
            className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-rose-600/85 hover:bg-rose-500 border border-rose-400/60 text-white text-xs font-mono font-bold transition-all cursor-pointer shadow-[0_0_18px_rgba(244,63,94,0.35)]"
          >
            <PhoneOff className="w-4 h-4" />
            <span>Encerrar</span>
          </button>
        </div>
      </div>
    </div>
  );
};
