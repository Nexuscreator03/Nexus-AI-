import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  AudioLines,
  Keyboard,
  Mic,
  MicOff,
  Send,
  X,
  Loader2,
} from 'lucide-react';
import { AiVoiceId, PersonaMode, ThemeMode } from '../types/chat';
import { CyberGearLogo } from './CyberGearLogo';
import { cyberAudio } from '../utils/audio';
import { stopGlobalTts } from '../utils/browserTts';
import { LiveTranscriptTurn } from './LiveVoiceModal';

interface NexusAssistantOverlayProps {
  isOpen: boolean;
  initialMode: 'voice' | 'text';
  theme: ThemeMode;
  voiceName?: AiVoiceId;
  userName?: string;
  persona: PersonaMode;
  slangTerms?: string[];
  onClose: (savedTurns?: LiveTranscriptTurn[]) => void;
  onOpenFullApp: (savedTurns?: LiveTranscriptTurn[]) => void;
  onSendText: (text: string) => void;
}

const SHEET_PALETTES: Record<
  ThemeMode,
  {
    backdrop: string;
    sheet: string;
    accent: string;
    chip: string;
    chipActive: string;
    waveColors: [string, string, string];
    orbGlow: string;
    primaryBtn: string;
    topLine: string;
  }
> = {
  simple: {
    backdrop: 'bg-black/60',
    sheet: 'bg-[#0e1117]/95 border-white/15 shadow-[0_-12px_60px_rgba(0,0,0,0.75)]',
    accent: 'text-slate-100',
    chip: 'border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-slate-200',
    chipActive: 'border-white/50 bg-white text-[#0b0e14]',
    waveColors: ['rgba(241,245,249,0.9)', 'rgba(148,163,184,0.7)', 'rgba(203,213,225,0.45)'],
    orbGlow: 'rgba(226,232,240,0.22)',
    primaryBtn: 'bg-white text-[#0b0e14] hover:bg-slate-200 border-white/40',
    topLine: 'via-white/35',
  },
  cyber: {
    backdrop: 'bg-[#01050d]/65',
    sheet: 'bg-[#040d1d]/94 border-cyan-400/35 shadow-[0_-12px_65px_rgba(6,182,212,0.25)]',
    accent: 'text-cyan-300',
    chip: 'border-cyan-400/25 bg-cyan-950/45 hover:bg-cyan-900/60 text-cyan-100',
    chipActive: 'border-cyan-300/80 bg-cyan-400 text-[#020814] shadow-[0_0_22px_rgba(34,211,238,0.45)]',
    waveColors: ['rgba(34,211,238,0.95)', 'rgba(56,189,248,0.78)', 'rgba(59,130,246,0.52)'],
    orbGlow: 'rgba(34,211,238,0.34)',
    primaryBtn: 'bg-gradient-to-r from-cyan-400 to-blue-500 text-[#020814] hover:from-cyan-300 hover:to-blue-400 border-cyan-200/60',
    topLine: 'via-cyan-300/75',
  },
  nebula: {
    backdrop: 'bg-[#090214]/68',
    sheet: 'bg-[#120624]/94 border-fuchsia-400/35 shadow-[0_-12px_65px_rgba(192,132,252,0.28)]',
    accent: 'text-fuchsia-300',
    chip: 'border-fuchsia-400/25 bg-violet-950/50 hover:bg-fuchsia-900/55 text-fuchsia-100',
    chipActive: 'border-fuchsia-300/80 bg-gradient-to-r from-violet-400 to-fuchsia-400 text-white shadow-[0_0_24px_rgba(232,121,249,0.48)]',
    waveColors: ['rgba(232,121,249,0.95)', 'rgba(167,139,250,0.8)', 'rgba(56,189,248,0.55)'],
    orbGlow: 'rgba(217,70,239,0.36)',
    primaryBtn: 'bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 text-white border-fuchsia-200/50',
    topLine: 'via-fuchsia-300/80',
  },
  ultron: {
    backdrop: 'bg-[#080102]/72',
    sheet: 'bg-[#110305]/95 border-red-500/40 shadow-[0_-12px_65px_rgba(220,38,38,0.34)]',
    accent: 'text-red-400',
    chip: 'border-red-500/30 bg-red-950/50 hover:bg-red-900/65 text-rose-100',
    chipActive: 'border-red-300/80 bg-gradient-to-r from-red-600 to-rose-600 text-white shadow-[0_0_26px_rgba(239,68,68,0.55)]',
    waveColors: ['rgba(255,42,74,0.95)', 'rgba(220,38,38,0.8)', 'rgba(251,113,133,0.48)'],
    orbGlow: 'rgba(239,68,68,0.38)',
    primaryBtn: 'bg-gradient-to-r from-red-600 to-rose-700 text-white border-red-300/60',
    topLine: 'via-red-500/85',
  },
};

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

export const NexusAssistantOverlay: React.FC<NexusAssistantOverlayProps> = ({
  isOpen,
  initialMode,
  theme,
  voiceName = 'Kore',
  userName,
  persona,
  slangTerms = [],
  onClose,
  onOpenFullApp,
  onSendText,
}) => {
  const [mode, setMode] = useState<'voice' | 'text'>(initialMode);
  const [status, setStatus] = useState<'connecting' | 'reconnecting' | 'listening' | 'speaking' | 'muted' | 'error'>('connecting');
  const [isMuted, setIsMuted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [liveUserDraft, setLiveUserDraft] = useState('');
  const [liveAiDraft, setLiveAiDraft] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const audioLevelRef = useRef(0);
  const statusRef = useRef(status);
  statusRef.current = status;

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
  const propsRef = useRef({ voiceName, userName, persona, slangTerms });
  propsRef.current = { voiceName, userName, persona, slangTerms };

  isMutedRef.current = isMuted;

  const p = SHEET_PALETTES[theme] || SHEET_PALETTES.cyber;

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setTextDraft('');
      setErrorMsg(null);
      if (initialMode === 'text') {
        window.setTimeout(() => textInputRef.current?.focus(), 120);
      }
    }
  }, [isOpen, initialMode]);

  const clearPlaybackQueue = () => {
    activeOutSourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    });
    activeOutSourcesRef.current.clear();
    nextStartTimeRef.current = outputCtxRef.current ? outputCtxRef.current.currentTime : 0;
  };

  const commitDrafts = () => {
    const u = userDraftRef.current.trim();
    const a = aiDraftRef.current.trim();
    if (!u && !a) return;
    if (u) turnsRef.current.push({ role: 'user', text: u });
    if (a) turnsRef.current.push({ role: 'model', text: a });
    userDraftRef.current = '';
    aiDraftRef.current = '';
    setLiveUserDraft('');
    setLiveAiDraft('');
  };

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

  const cleanupVoice = () => {
    intentionalCloseRef.current = true;
    clearTimers();
    closeSocketOnly();
    audioLevelRef.current = 0;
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

  const handleCloseClean = (openFull = false) => {
    commitDrafts();
    const saved = turnsRef.current.slice();
    turnsRef.current = [];
    cleanupVoice();
    cyberAudio.playToggle(false);
    if (openFull) {
      onOpenFullApp(saved);
    } else {
      onClose(saved);
    }
  };

  // Start / stop Gemini Live voice session when overlay is open in 'voice' mode
  useEffect(() => {
    if (!isOpen || mode !== 'voice') {
      cleanupVoice();
      return;
    }

    stopGlobalTts();
    intentionalCloseRef.current = false;
    reconnectAttemptsRef.current = 0;
    resumptionHandleRef.current = undefined;
    setStatus('connecting');
    setErrorMsg(null);
    setIsMuted(false);
    setLiveUserDraft('');
    setLiveAiDraft('');
    userDraftRef.current = '';
    aiDraftRef.current = '';
    let cancelled = false;

    const scheduleReconnect = (handle?: string | null) => {
      if (cancelled || intentionalCloseRef.current) return;
      commitDrafts();
      closeSocketOnly();
      if (handle) resumptionHandleRef.current = handle;
      if (reconnectAttemptsRef.current >= 6) {
        setErrorMsg('Conexão de voz interrompida. Toque em Ao vivo para tentar novamente.');
        setStatus('error');
        return;
      }
      reconnectAttemptsRef.current += 1;
      const delayMs = Math.min(3200, 450 * Math.pow(1.4, reconnectAttemptsRef.current - 1));
      setStatus('reconnecting');
      setErrorMsg(null);
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!cancelled && !intentionalCloseRef.current) connectWs(true);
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
        const sp = propsRef.current;
        const priorTranscript = isReconnect
          ? turnsRef.current
              .slice(-10)
              .map((t) => `${t.role === 'user' ? 'Usuário' : 'GearOn'}: ${t.text.slice(0, 200)}`)
              .join('\n')
              .slice(-2000)
          : undefined;
        ws.send(
          JSON.stringify({
            type: 'start',
            voiceName: sp.voiceName,
            userName: sp.userName,
            persona: sp.persona,
            slangTerms: sp.slangTerms,
            resumptionHandle: isReconnect ? resumptionHandleRef.current : undefined,
            priorTranscript,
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
            setStatus(isMutedRef.current ? 'muted' : 'listening');
            if (!isReconnect) cyberAudio.playVoice();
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
                setStatus(isMutedRef.current ? 'muted' : 'listening');
              }
            };
          } else if (msg.type === 'inputTranscript' && typeof msg.text === 'string') {
            if (aiDraftRef.current.trim()) commitDrafts();
            userDraftRef.current = `${userDraftRef.current} ${msg.text}`.replace(/\s+/g, ' ').trim();
            setLiveUserDraft(userDraftRef.current);
            if (msg.finished) commitDrafts();
          } else if (msg.type === 'inputTranscriptFinished') {
            if (userDraftRef.current.trim()) {
              turnsRef.current.push({ role: 'user', text: userDraftRef.current.trim() });
              userDraftRef.current = '';
              setLiveUserDraft('');
            }
          } else if (msg.type === 'outputTranscript' && typeof msg.text === 'string') {
            if (userDraftRef.current.trim()) {
              const u = userDraftRef.current.trim();
              userDraftRef.current = '';
              setLiveUserDraft('');
              turnsRef.current.push({ role: 'user', text: u });
            }
            aiDraftRef.current = `${aiDraftRef.current}${msg.text}`;
            setLiveAiDraft(aiDraftRef.current);
            if (msg.finished) commitDrafts();
          } else if (msg.type === 'outputTranscriptFinished') {
            if (aiDraftRef.current.trim()) {
              turnsRef.current.push({ role: 'model', text: aiDraftRef.current.trim() });
              aiDraftRef.current = '';
              setLiveAiDraft('');
            }
          } else if (msg.type === 'interrupted') {
            clearPlaybackQueue();
            commitDrafts();
            setStatus(isMutedRef.current ? 'muted' : 'listening');
          } else if (msg.type === 'turnComplete') {
            commitDrafts();
            if (activeOutSourcesRef.current.size === 0 && isReadyRef.current) {
              setStatus(isMutedRef.current ? 'muted' : 'listening');
            }
          } else if (msg.type === 'goAway' || msg.type === 'closed') {
            scheduleReconnect(msg.resumptionHandle || resumptionHandleRef.current);
          } else if (msg.type === 'error') {
            commitDrafts();
            if (!isReadyRef.current && reconnectAttemptsRef.current < 2) {
              scheduleReconnect(null);
            } else {
              setErrorMsg(msg.message || 'Erro na conversa por voz.');
              setStatus('error');
            }
          }
        } catch {}
      };

      ws.onerror = () => {};
      ws.onclose = () => {
        if (!cancelled && !intentionalCloseRef.current) {
          scheduleReconnect(resumptionHandleRef.current);
        }
      };
    };

    const startLive = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Navegador sem suporte a microfone em tempo real.');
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

        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const inputCtx = new AudioCtx({ sampleRate: 16000 });
        const outputCtx = new AudioCtx({ sampleRate: 24000 });
        inputCtxRef.current = inputCtx;
        outputCtxRef.current = outputCtx;

        if (inputCtx.state === 'suspended') await inputCtx.resume().catch(() => {});
        if (outputCtx.state === 'suspended') await outputCtx.resume().catch(() => {});
        nextStartTimeRef.current = outputCtx.currentTime;

        connectWs(false);

        const srcNode = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(2048, 1, 1);
        sourceNodeRef.current = srcNode;
        processorRef.current = processor;

        const silentGain = inputCtx.createGain();
        silentGain.gain.value = 0;

        processor.onaudioprocess = (e) => {
          const ctxNow = inputCtxRef.current;
          if (ctxNow && ctxNow.state === 'suspended') void ctxNow.resume().catch(() => {});
          if (cancelled || !isReadyRef.current || isMutedRef.current) {
            audioLevelRef.current = 0;
            return;
          }
          const wsCurr = wsRef.current;
          if (!wsCurr || wsCurr.readyState !== WebSocket.OPEN) return;
          const ch0 = e.inputBuffer.getChannelData(0);
          let sumSq = 0;
          for (let i = 0; i < ch0.length; i++) sumSq += ch0[i] * ch0[i];
          const rms = Math.sqrt(sumSq / ch0.length);
          audioLevelRef.current = Math.min(1, rms * 7.5);
          try {
            wsCurr.send(JSON.stringify({ type: 'audio', data: downsampleTo16kPcmBase64(ch0, ctxNow?.sampleRate || 16000) }));
          } catch {}
        };

        srcNode.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(inputCtx.destination);
      } catch (err: any) {
        if (!cancelled) {
          setErrorMsg(
            err?.name === 'NotAllowedError'
              ? 'Microfone bloqueado. Libere nas configurações do navegador para falar com o Nexus.'
              : err?.message || 'Não foi possível iniciar a conversa por voz.'
          );
          setStatus('error');
        }
      }
    };

    void startLive();
    return () => {
      cancelled = true;
      cleanupVoice();
    };
  }, [isOpen, mode, voiceName, persona]);

  // Smooth Siri / Gemini acoustic vibration ribbons rendered on <canvas>
  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let phase = 0;
    let smoothedLevel = 0.08;

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth || 320;
      const height = canvas.clientHeight || 110;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const st = statusRef.current;
      const targetAmp =
        mode === 'text'
          ? 0.12
          : st === 'speaking'
          ? 0.62 + 0.25 * Math.sin(phase * 2.4)
          : st === 'listening'
          ? Math.max(0.16, audioLevelRef.current)
          : st === 'connecting'
          ? 0.26
          : 0.06;

      smoothedLevel += (targetAmp - smoothedLevel) * 0.16;
      phase += st === 'speaking' ? 0.13 : st === 'listening' ? 0.085 : 0.045;

      const midY = height / 2;
      const maxH = height * 0.42;

      // Ambient central radial glow
      const glow = ctx.createRadialGradient(width / 2, midY, 4, width / 2, midY, width * 0.36);
      glow.addColorStop(0, p.orbGlow);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);

      // 3 layered luminous sine ribbons
      const configs = [
        { color: p.waveColors[0], freq: 2.2, speed: 1.0, scale: 1.0, lineWidth: 2.8 },
        { color: p.waveColors[1], freq: 3.1, speed: -1.35, scale: 0.78, lineWidth: 2.1 },
        { color: p.waveColors[2], freq: 4.0, speed: 0.7, scale: 0.58, lineWidth: 1.6 },
      ];

      for (const cfg of configs) {
        ctx.beginPath();
        const steps = 64;
        for (let i = 0; i <= steps; i++) {
          const x = (i / steps) * width;
          const norm = i / steps;
          const envelope = Math.sin(norm * Math.PI); // Taper cleanly to 0 at edges
          const wave =
            Math.sin(norm * Math.PI * cfg.freq + phase * cfg.speed) *
            Math.cos(norm * Math.PI * 1.5 - phase * 0.4);
          const y = midY + wave * maxH * smoothedLevel * cfg.scale * Math.pow(envelope, 1.35);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = cfg.color;
        ctx.lineWidth = cfg.lineWidth;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      if (!prefersReduced) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    render();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isOpen, mode, theme, p.orbGlow, p.waveColors]);

  if (!isOpen) return null;

  const handleSubmitText = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = textDraft.trim();
    if (!clean) return;
    setTextDraft('');
    cyberAudio.playSend();
    cleanupVoice();
    onSendText(clean);
  };

  const handleToggleMic = () => {
    if (mode !== 'voice') {
      cyberAudio.playClick();
      setMode('voice');
      return;
    }
    const next = !isMuted;
    setIsMuted(next);
    cyberAudio.playToggle(!next);
    setStatus(next ? 'muted' : 'listening');
  };

  const statusLabel =
    mode === 'text'
      ? 'Modo texto rápido'
      : status === 'connecting'
      ? 'Conectando voz...'
      : status === 'reconnecting'
      ? 'Reconectando voz...'
      : status === 'speaking'
      ? 'Nexus falando...'
      : status === 'muted'
      ? 'Microfone pausado'
      : status === 'error'
      ? 'Conexão interrompida'
      : 'Ouvindo você...';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Assistente rápido Nexus"
      className={`fixed inset-0 z-[85] flex flex-col justify-end sm:items-center sm:justify-center p-0 sm:p-5 backdrop-blur-xl animate-fadeIn ${p.backdrop}`}
      onClick={() => handleCloseClean(false)}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full sm:max-w-lg rounded-t-[2rem] sm:rounded-[2rem] border-t sm:border px-5 pt-4 pb-6 overflow-hidden ${p.sheet}`}
      >
        {/* Top luminous hairline */}
        <div className={`pointer-events-none absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent ${p.topLine} to-transparent`} />

        {/* Subtle mobile drag indicator */}
        <div className="sm:hidden w-10 h-1 rounded-full bg-white/20 mx-auto mb-3" />

        {/* Top bar: Abrir Nexus (left lateral) + X (right) */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleCloseClean(true)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-mono font-semibold transition-all active:scale-95 cursor-pointer ${p.chip}`}
            title="Abrir app completo do Nexus"
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
            <span>Abrir Nexus</span>
          </button>

          <button
            type="button"
            onClick={() => handleCloseClean(false)}
            className={`p-2 rounded-full border transition-all active:scale-95 cursor-pointer ${p.chip}`}
            title="Fechar assistente"
            aria-label="Fechar assistente"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Center glowing Nexus emblem + acoustic vibration waves */}
        <div className="flex flex-col items-center text-center pt-5 pb-3 gap-2.5">
          <div className="relative flex items-center justify-center">
            <CyberGearLogo
              size={48}
              glow
              spinning={mode === 'voice' && (status === 'speaking' || status === 'connecting' || status === 'reconnecting')}
              theme={theme}
            />
          </div>

          <canvas
            ref={canvasRef}
            className="w-full h-24 sm:h-28 pointer-events-none"
            aria-hidden="true"
          />

          <div className="space-y-1 min-h-[2.75rem] px-2 w-full">
            <p className={`inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider font-semibold ${p.accent}`}>
              {mode === 'voice' && (status === 'connecting' || status === 'reconnecting') && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{statusLabel}</span>
            </p>
            {errorMsg ? (
              <p className="text-xs font-mono text-rose-300 leading-snug">{errorMsg}</p>
            ) : liveAiDraft ? (
              <p className="text-sm text-white/95 line-clamp-2 leading-snug">{liveAiDraft}</p>
            ) : liveUserDraft ? (
              <p className="text-xs font-mono text-slate-300 line-clamp-2">&ldquo;{liveUserDraft}&rdquo;</p>
            ) : null}
          </div>
        </div>

        {/* Optional quick text input when user taps Escrever */}
        {mode === 'text' && (
          <form onSubmit={handleSubmitText} className="mb-4 flex items-center gap-2">
            <input
              ref={textInputRef}
              type="text"
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              placeholder="Pergunte algo rápido ao Nexus..."
              className="flex-1 px-4 py-2.5 rounded-full bg-black/50 border border-white/20 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-white/45"
            />
            <button
              type="submit"
              disabled={!textDraft.trim()}
              className={`p-2.5 rounded-full border transition-all disabled:opacity-40 cursor-pointer ${p.primaryBtn}`}
              title="Enviar mensagem"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        )}

        {/* Bottom 3-button dock: Escrever, Áudio, Conversa ao vivo */}
        <div className="grid grid-cols-3 gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => {
              cyberAudio.playClick();
              setMode('text');
              window.setTimeout(() => textInputRef.current?.focus(), 80);
            }}
            className={`flex flex-col items-center justify-center gap-1 py-3 px-2 rounded-2xl border text-[11px] font-mono font-semibold transition-all active:scale-95 cursor-pointer ${
              mode === 'text' ? p.chipActive : p.chip
            }`}
          >
            <Keyboard className="w-5 h-5" />
            <span>Escrever</span>
          </button>

          <button
            type="button"
            onClick={handleToggleMic}
            className={`flex flex-col items-center justify-center gap-1 py-3 px-2 rounded-2xl border text-[11px] font-mono font-semibold transition-all active:scale-95 cursor-pointer ${
              mode === 'voice' && !isMuted ? p.chipActive : p.chip
            }`}
          >
            {mode === 'voice' && isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            <span>{mode === 'voice' && isMuted ? 'Ativar áudio' : 'Áudio'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              cyberAudio.playVoice();
              setIsMuted(false);
              setMode('voice');
            }}
            className={`flex flex-col items-center justify-center gap-1 py-3 px-2 rounded-2xl border text-[11px] font-mono font-semibold transition-all active:scale-95 cursor-pointer ${
              mode === 'voice' ? p.chipActive : p.chip
            }`}
          >
            <AudioLines className="w-5 h-5" />
            <span>Ao vivo</span>
          </button>
        </div>
      </div>
    </div>
  );
};
