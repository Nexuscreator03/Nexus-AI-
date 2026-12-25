import React, { useState, useRef, useEffect } from 'react';
import {
  User,
  Copy,
  Check,
  Volume2,
  VolumeX,
  AlertTriangle,
  RotateCcw,
  Clock,
  FileText,
  FileCode,
  Maximize2,
  X,
  ThumbsUp,
  ThumbsDown,
  Mic,
  Loader2,
  Pencil,
  Scissors,
  Sparkles,
  Layers,
  BookmarkCheck,
} from 'lucide-react';
import { Message, ThemeMode, Attachment, AiVoiceId, Reminder } from '../types/chat';
import { MarkdownRenderer } from './MarkdownRenderer';
import { GroundingSources } from './GroundingSources';
import { VisualResultsStrip } from './VisualResultsStrip';
import { CyberGearLogo } from './CyberGearLogo';
import { cyberAudio } from '../utils/audio';
import { getThemeColors } from '../utils/themeStyles';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  base64ToPlayableUrl,
  getCachedClientTts,
  getVoiceMeta,
  playAudioBase64ViaContext,
  registerGlobalTtsStop,
  revokePlayableUrl,
  setCachedClientTts,
  speakWithDistinctBrowserVoice,
  stopActiveWebAudio,
  stopGlobalTts,
  unlockAudioContextSync,
} from '../utils/browserTts';
import { isStudyOrAcademicMessage } from '../utils/studyDetection';

interface ChatMessageProps {
  message: Message;
  onRetry?: () => void;
  onRegenerate?: (messageId: string) => void;
  onEditMessage?: (messageId: string, newContent: string) => void;
  onFeedback?: (messageId: string, feedback: 'like' | 'dislike' | null) => void;
  onPollVote?: (question: string, option: string) => void;
  onAddReminder?: (input: { title: string; dueAt?: number | null; notes?: string }) => void;
  onSaveMemory?: (note: string, kind?: 'permanent' | 'temporary') => void;
  onQuickFollowUp?: (prompt: string) => void;
  onStudyMessage?: (content: string) => void;
  previousUserPrompt?: string;
  reminders?: Reminder[];
  isBusy?: boolean;
  isStreaming?: boolean;
  isHighlighted?: boolean;
  textSize?: 'small' | 'medium' | 'large';
  fontFamily?: 'sans' | 'serif' | 'mono';
  lineSpacing?: 'compact' | 'comfortable';
  showReadingMeta?: boolean;
  voiceName?: AiVoiceId;
  theme?: ThemeMode;
}

function computeReadingMeta(text: string): { words: number; minutes: number } {
  const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/[#*`>|=~_[\]()]/g, ' ').trim();
  const words = clean ? clean.split(/\s+/).filter(Boolean).length : 0;
  const minutes = Math.max(1, Math.round(words / 200));
  return { words, minutes };
}

function cleanSpeechClientFallback(text: string): string {
  return text
    .replace(/```(?:copiar|copy|bloco|poema|poem|verso|versos|carta|letra|musica|redacao|discurso|frase|frases|roteiro|post|tweet|whatsapp|zap|resposta|texto|text|txt|plain|mensagem|email|e-mail|prompt|resumo|legenda|bio|formula|equacao|importante|conceito|definicao|glossario|lista)\r?\n([\s\S]*?)```/gi, ' $1 ')
    .replace(/```[\s\S]*?```/g, ' Código exibido na tela. ')
    .replace(/\[\[([^\]\n]+)\]\]/g, '$1')
    .replace(/<\/?(?:kbd|sup|sub|small|u)>/gi, '')
    .replace(/\[(?:DESTAQUE|IMPORTANTE|ATENÇÃO|DICA|NOTA|CRÍTICO|RESULTADO|ESSENCIAL|EXEMPLO|RESUMO|SUCESSO|NOVO|ATUAL|CONCEITO|FÓRMULA|FORMULA|CURIOSIDADE|PROVA|MACETE|REGRA|HISTÓRIA|HISTORIA|DEFINIÇÃO|DEFINICAO|LEMBRETE|BÔNUS|BONUS)\]/gi, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/g, '')
    .replace(/==(?:[a-zA-ZÀ-ÿ_-]+\s*:\s*)?([^=]+)==/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s*(\[!.*?\]\s*)?/gm, '')
    .replace(/^[-*]\s+/gm, '')
    .replace(/\|/g, ', ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ChatMessageComponent: React.FC<ChatMessageProps> = ({
  message,
  onRetry,
  onRegenerate,
  onEditMessage,
  onFeedback,
  onPollVote,
  onAddReminder,
  onSaveMemory,
  onQuickFollowUp,
  onStudyMessage,
  previousUserPrompt,
  reminders = [],
  isBusy = false,
  isStreaming = false,
  isHighlighted = false,
  textSize = 'medium',
  fontFamily = 'sans',
  lineSpacing = 'compact',
  showReadingMeta = true,
  voiceName = 'Kore',
  theme = 'cyber',
}) => {
  const isUser = message.role === 'user';
  const [copied, setCopied] = useState(false);
  const [copiedSelection, setCopiedSelection] = useState(false);
  const [selectedSnippet, setSelectedSnippet] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isLoadingVoice, setIsLoadingVoice] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);
  const colors = getThemeColors(theme);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioBlobUrlRef = useRef<string | null>(null);
  const speechAbortRef = useRef<AbortController | null>(null);
  const speechRequestIdRef = useRef(0);
  const contentBoxRef = useRef<HTMLDivElement>(null);

  const checkLocalSelection = () => {
    if (typeof window === 'undefined' || !contentBoxRef.current) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectedSnippet('');
      return;
    }
    const text = sel.toString().trim();
    if (!text) {
      setSelectedSnippet('');
      return;
    }
    const anchorInBox = sel.anchorNode && contentBoxRef.current.contains(sel.anchorNode);
    const focusInBox = sel.focusNode && contentBoxRef.current.contains(sel.focusNode);
    if (anchorInBox || focusInBox) {
      setSelectedSnippet(text);
    } else {
      setSelectedSnippet('');
    }
  };

  useEffect(() => {
    const handleSelChange = () => {
      checkLocalSelection();
    };
    document.addEventListener('selectionchange', handleSelChange);
    return () => document.removeEventListener('selectionchange', handleSelChange);
  }, []);

  const stopAllSpeech = () => {
    speechRequestIdRef.current += 1;
    if (speechAbortRef.current) {
      speechAbortRef.current.abort();
      speechAbortRef.current = null;
    }
    stopActiveWebAudio();
    if (audioElRef.current) {
      audioElRef.current.onended = null;
      audioElRef.current.onerror = null;
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    revokePlayableUrl(audioBlobUrlRef.current);
    audioBlobUrlRef.current = null;
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setIsLoadingVoice(false);
  };

  useEffect(() => {
    stopAllSpeech();
  }, [voiceName]);

  useEffect(() => {
    return () => {
      stopAllSpeech();
    };
  }, []);

  const handleCopy = async () => {
    cyberAudio.playCopy();
    const ok = await copyTextToClipboard(message.content);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleCopySelection = async () => {
    if (!selectedSnippet) return;
    cyberAudio.playCopy();
    const ok = await copyTextToClipboard(selectedSnippet);
    if (ok) {
      setCopiedSelection(true);
      setTimeout(() => setCopiedSelection(false), 1800);
    }
  };

  const playBase64Audio = async (
    audioBase64: string,
    mimeType: string,
    reqId: number
  ): Promise<boolean> => {
    if (speechRequestIdRef.current !== reqId) return false;

    const playedViaCtx = await playAudioBase64ViaContext(audioBase64, {
      mimeType,
      isCancelled: () => speechRequestIdRef.current !== reqId,
      onEnded: () => {
        if (speechRequestIdRef.current === reqId) {
          setIsSpeaking(false);
          setIsLoadingVoice(false);
        }
      },
      onError: () => {
        if (speechRequestIdRef.current === reqId) {
          setIsSpeaking(false);
          setIsLoadingVoice(false);
        }
      },
    });
    if (playedViaCtx) {
      setIsLoadingVoice(false);
      setIsSpeaking(true);
      return true;
    }
    if (speechRequestIdRef.current !== reqId) return false;

    const { url, isBlob } = base64ToPlayableUrl(audioBase64, mimeType || 'audio/wav');
    if (isBlob) {
      audioBlobUrlRef.current = url;
    }
    const audio = new Audio(url);
    audioElRef.current = audio;

    const cleanup = () => {
      if (audioElRef.current === audio) {
        audioElRef.current = null;
      }
      if (audioBlobUrlRef.current === url) {
        revokePlayableUrl(url);
        audioBlobUrlRef.current = null;
      }
      if (speechRequestIdRef.current === reqId) {
        setIsSpeaking(false);
        setIsLoadingVoice(false);
      }
    };

    audio.onended = cleanup;
    audio.onerror = cleanup;

    try {
      setIsLoadingVoice(false);
      setIsSpeaking(true);
      await audio.play();
      if (speechRequestIdRef.current !== reqId) {
        audio.pause();
        cleanup();
        return false;
      }
      return true;
    } catch {
      audio.pause();
      cleanup();
      if (speechRequestIdRef.current === reqId) {
        setIsLoadingVoice(true);
      }
      return false;
    }
  };

  const handleSpeak = async () => {
    if (isSpeaking || isLoadingVoice) {
      cyberAudio.playClick();
      stopAllSpeech();
      registerGlobalTtsStop(null);
      return;
    }

    stopGlobalTts();
    stopAllSpeech();
    unlockAudioContextSync();
    registerGlobalTtsStop(stopAllSpeech);
    const reqId = ++speechRequestIdRef.current;
    const controller = new AbortController();
    speechAbortRef.current = controller;
    setIsLoadingVoice(true);
    cyberAudio.playVoice();

    try {
      const voiceMeta = getVoiceMeta(voiceName);
      let cleanText = cleanSpeechClientFallback(message.content);

      const cachedAudio = getCachedClientTts(voiceMeta.id, message.content);
      if (cachedAudio) {
        if (speechRequestIdRef.current !== reqId) return;
        const played = await playBase64Audio(cachedAudio.audioBase64, cachedAudio.mimeType, reqId);
        if (played || speechRequestIdRef.current !== reqId) return;
      }

      // 1. Try server-side Neural TTS / cleaner first
      try {
        const ttsRes = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: message.content, voiceName: voiceMeta.id }),
          signal: controller.signal,
        });

        if (speechRequestIdRef.current !== reqId) return;

        if (ttsRes.ok) {
          const ttsData = await ttsRes.json();
          if (speechRequestIdRef.current !== reqId) return;

          if (ttsData.audioBase64) {
            const mime = ttsData.mimeType || 'audio/wav';
            setCachedClientTts(voiceMeta.id, message.content, {
              audioBase64: ttsData.audioBase64,
              mimeType: mime,
              cleanSpeechText: ttsData.cleanSpeechText || cleanText,
            });
            const played = await playBase64Audio(ttsData.audioBase64, mime, reqId);
            if (played || speechRequestIdRef.current !== reqId) return;
          }

          if (ttsData.cleanSpeechText) {
            cleanText = ttsData.cleanSpeechText;
          }
        }
      } catch (fetchErr: any) {
        if (fetchErr?.name === 'AbortError' || speechRequestIdRef.current !== reqId) return;
      }

      if (speechRequestIdRef.current !== reqId) return;
      const started = await speakWithDistinctBrowserVoice({
        text: cleanText,
        voiceId: voiceMeta.id,
        isCancelled: () => speechRequestIdRef.current !== reqId,
        onStart: () => {
          if (speechRequestIdRef.current !== reqId) return;
          setIsLoadingVoice(false);
          setIsSpeaking(true);
        },
        onEnd: () => {
          if (speechRequestIdRef.current !== reqId) return;
          setIsSpeaking(false);
          setIsLoadingVoice(false);
        },
        onError: () => {
          if (speechRequestIdRef.current !== reqId) return;
          setIsSpeaking(false);
          setIsLoadingVoice(false);
        },
      });
      if (!started && speechRequestIdRef.current === reqId) {
        setIsLoadingVoice(false);
        setIsSpeaking(false);
      }
    } catch {
      if (speechRequestIdRef.current === reqId) {
        setIsLoadingVoice(false);
        setIsSpeaking(false);
      }
    }
  };

  const formatTime = (ts: number) => {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const formatDuration = (sec?: number) => {
    if (!sec && sec !== 0) return '';
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem.toString().padStart(2, '0')}`;
  };

  const renderAttachments = (attachments?: Attachment[]) => {
    if (!attachments || attachments.length === 0) return null;

    const images = attachments.filter((a) => a.type === 'image');
    const audios = attachments.filter((a) => a.type === 'audio');
    const docs = attachments.filter((a) => a.type !== 'image' && a.type !== 'audio');

    return (
      <div className="space-y-2.5 mb-2.5 w-full min-w-0">
        {/* Images Grid */}
        {images.length > 0 && (
          <div
            className={`grid gap-2 ${
              images.length === 1
                ? 'grid-cols-1'
                : images.length === 2
                ? 'grid-cols-2'
                : 'grid-cols-2 sm:grid-cols-3'
            }`}
          >
            {images.map((img) => (
              <div
                key={img.id}
                onClick={() => img.dataUrl && setPreviewImage(img.dataUrl)}
                className={`group/img relative rounded-xl overflow-hidden cursor-pointer border ${
                  theme === 'simple'
                    ? 'border-white/20 bg-white/5'
                    : theme === 'nebula'
                    ? 'border-purple-500/40 bg-purple-950/30'
                    : theme === 'ultron'
                    ? 'border-red-500/45 bg-red-950/30'
                    : 'border-cyan-500/40 bg-cyan-950/30'
                } max-h-56 transition-all duration-200 hover:scale-[1.01]`}
              >
                {img.dataUrl ? (
                  <img
                    src={img.dataUrl}
                    alt={img.name}
                    className="w-full h-full object-cover max-h-56 block"
                  />
                ) : (
                  <div className="p-4 text-xs font-mono text-slate-400">Imagem: {img.name}</div>
                )}
                {img.dataUrl && (
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/img:opacity-100 transition-opacity flex items-center justify-center gap-1.5 text-xs text-white backdrop-blur-[2px]">
                    <Maximize2 className="w-4 h-4" />
                    <span>Ampliar</span>
                  </div>
                )}
                <div className="absolute bottom-0 inset-x-0 p-1.5 bg-gradient-to-t from-black/80 to-transparent text-[10px] text-slate-300 truncate">
                  {img.name}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Voice / Audio Attachments */}
        {audios.length > 0 && (
          <div className="space-y-2 w-full min-w-0">
            {audios.map((aud) => {
              const rawTranscript = aud.textContent?.trim() || '';
              const isSilentTag = rawTranscript === '[Áudio vazio ou inaudível]';
              const isUnreadableTag = rawTranscript === '[Áudio não compreendido]';
              const isGenericOldTag = rawTranscript === '[Áudio enviado anteriormente]';
              const isSameAsMessageContent =
                Boolean(rawTranscript) &&
                !isSilentTag &&
                !isUnreadableTag &&
                !isGenericOldTag &&
                rawTranscript === (message.content || '').trim();

              return (
                <div
                  key={aud.id}
                  className={`flex flex-col gap-1.5 px-3 py-2.5 rounded-xl border text-xs font-mono w-full min-w-0 ${
                    theme === 'simple'
                      ? 'bg-white/5 border-white/20 text-slate-200'
                      : theme === 'nebula'
                      ? 'bg-purple-950/50 border-purple-500/40 text-purple-200'
                      : theme === 'ultron'
                      ? 'bg-red-950/50 border-red-500/45 text-rose-100'
                      : 'bg-cyan-950/50 border-cyan-500/40 text-cyan-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="p-1.5 rounded-lg bg-cyan-500/20 text-cyan-300 shrink-0">
                        <Mic className="w-3.5 h-3.5" />
                      </span>
                      <span className="truncate font-semibold text-[11px] sm:text-xs">
                        Mensagem de Áudio
                      </span>
                      {isSameAsMessageContent && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 shrink-0">
                          Transcrito
                        </span>
                      )}
                    </div>
                    {aud.durationSec !== undefined && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/30 text-cyan-300 shrink-0 tabular-nums">
                        {formatDuration(aud.durationSec)}
                      </span>
                    )}
                  </div>
                  {aud.dataUrl ? (
                    <audio controls src={aud.dataUrl} className="w-full h-8 rounded-lg" />
                  ) : (
                    <span className="text-[10px] opacity-70">Áudio processado na sessão anterior</span>
                  )}
                  {rawTranscript && !isGenericOldTag && !isSameAsMessageContent && (
                    <div className="text-[11px] leading-snug pt-1 border-t border-white/10 font-sans">
                      {isSilentTag ? (
                        <span className="opacity-75 italic">Áudio vazio ou sem fala detectada</span>
                      ) : isUnreadableTag ? (
                        <span className="opacity-75 italic">Não foi possível compreender o áudio</span>
                      ) : (
                        <>
                          <span className="opacity-60 font-mono text-[10px] mr-1.5">TRANSCRIÇÃO:</span>
                          <span>{rawTranscript}</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Documents Cards */}
        {docs.length > 0 && (
          <div className="space-y-1.5 w-full min-w-0">
            {docs.map((doc) => (
              <div
                key={doc.id}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-mono ${
                  theme === 'simple'
                    ? 'bg-white/5 border-white/20 text-slate-200'
                    : theme === 'nebula'
                    ? 'bg-purple-950/40 border-purple-500/40 text-purple-200'
                    : theme === 'ultron'
                    ? 'bg-red-950/40 border-red-500/45 text-rose-100'
                    : 'bg-cyan-950/40 border-cyan-500/40 text-cyan-200'
                }`}
              >
                <div
                  className={`p-1.5 rounded-lg shrink-0 ${
                    theme === 'simple'
                      ? 'bg-white/10 text-white'
                      : theme === 'nebula'
                      ? 'bg-purple-900/60 text-purple-300'
                      : theme === 'ultron'
                      ? 'bg-red-900/60 text-rose-200'
                      : 'bg-cyan-900/60 text-cyan-300'
                  }`}
                >
                  {doc.type === 'document' ? (
                    <FileText className="w-4 h-4" />
                  ) : (
                    <FileCode className="w-4 h-4" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="truncate font-medium text-[11px] sm:text-xs">{doc.name}</p>
                  <p className="text-[10px] opacity-70">
                    {doc.type === 'document' ? 'Documento / PDF' : 'Arquivo de Dados'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  if (isUser) {
    const userBubbleClass =
      theme === 'simple'
        ? 'bg-gradient-to-b from-[#232936] to-[#1a1f2a] border border-white/[0.12] text-slate-50 shadow-[0_8px_22px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.09)]'
        : theme === 'nebula'
        ? 'bg-gradient-to-br from-[#2c0d59]/92 via-[#1e0842]/92 to-[#10163b]/90 border border-fuchsia-400/35 text-violet-50 backdrop-blur-xl shadow-[0_10px_26px_rgba(139,92,246,0.24),inset_0_1px_0_rgba(255,255,255,0.12)]'
        : theme === 'ultron'
        ? 'bg-gradient-to-br from-[#35060e] via-[#210409] to-[#120205] border border-red-500/50 text-rose-50 shadow-[0_0_18px_rgba(255,30,56,0.2)]'
        : 'bg-gradient-to-br from-[#0c2444] via-[#091b35] to-[#08152b] border border-cyan-500/40 text-slate-100 shadow-[0_0_15px_rgba(6,182,212,0.15)]';

    const userAvatarClass =
      theme === 'simple'
        ? 'bg-gradient-to-b from-[#232936] to-[#151923] border border-white/[0.18] text-slate-100 shadow-[0_4px_12px_rgba(0,0,0,0.3)]'
        : theme === 'nebula'
        ? 'bg-gradient-to-br from-[#2a0b54] to-[#11153a] border border-fuchsia-300/55 shadow-[0_0_16px_rgba(217,70,239,0.35)] text-fuchsia-200'
        : theme === 'ultron'
        ? 'ultron-chamfer-sm bg-[#24040a] border border-red-500/65 shadow-[0_0_14px_rgba(255,30,56,0.35)] text-rose-200'
        : 'bg-[#091e38] border border-cyan-500/50 shadow-[0_0_10px_rgba(6,182,212,0.3)] text-cyan-300';

    const handleStartEdit = () => {
      if (isBusy) return;
      cyberAudio.playClick();
      setEditDraft(message.content);
      setIsEditing(true);
    };

    const handleSaveEdit = () => {
      const cleaned = editDraft.trim();
      if (!cleaned && (!message.attachments || message.attachments.length === 0)) return;
      cyberAudio.playClick();
      setIsEditing(false);
      onEditMessage?.(message.id, cleaned);
    };

    return (
      <div
        id={`msg-${message.id}`}
        className={`nexus-msg-row flex items-start justify-end gap-2.5 sm:gap-3 my-4 group animate-fadeIn w-full min-w-0 rounded-2xl transition-all ${
          isHighlighted ? 'ring-2 ring-cyan-400/80 bg-cyan-500/10 p-1.5 -m-1.5' : ''
        }`}
      >
        <div className="flex flex-col items-end max-w-[88%] sm:max-w-xl md:max-w-2xl min-w-0">
          <div className="flex items-center gap-2 mb-1 text-[11px] font-mono text-slate-400">
            {onEditMessage && !isEditing && (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleStartEdit}
                title="Editar mensagem e reenviar"
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-transparent transition-all ${
                  isBusy
                    ? 'opacity-40 cursor-not-allowed'
                    : 'opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:text-cyan-300 hover:bg-white/5 cursor-pointer'
                }`}
              >
                <Pencil className="w-3 h-3" />
                <span>Editar</span>
              </button>
            )}
            {message.memorized && (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-[10px]"
                title="Informação memorizada"
              >
                <BookmarkCheck className="w-3 h-3" />
                <span>Memorizado</span>
              </span>
            )}
            <span>VOCÊ</span>
            <span>•</span>
            <span>{formatTime(message.timestamp)}</span>
          </div>

          <div
            className={`p-3.5 sm:p-4 rounded-2xl rounded-tr-sm leading-relaxed text-[13.5px] sm:text-[14.5px] break-words [overflow-wrap:anywhere] max-w-full min-w-0 ${userBubbleClass} ${
              isEditing ? 'w-full sm:min-w-[340px]' : ''
            }`}
          >
            {renderAttachments(message.attachments)}

            {isEditing ? (
              <div className="space-y-2.5">
                <textarea
                  value={editDraft}
                  onChange={(e) => setEditDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setIsEditing(false);
                    } else if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSaveEdit();
                    }
                  }}
                  rows={3}
                  autoFocus
                  className="w-full rounded-xl bg-black/40 border border-cyan-400/50 px-3 py-2 text-[13.5px] sm:text-[14px] text-white placeholder-slate-400 focus:outline-none focus:border-cyan-300 resize-y"
                />
                <div className="flex items-center justify-end gap-2 text-xs font-mono">
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className="px-2.5 py-1 rounded-lg border border-white/15 bg-black/30 text-slate-300 hover:text-white transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    disabled={!editDraft.trim() && (!message.attachments || message.attachments.length === 0)}
                    className="px-3 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-semibold transition-colors"
                  >
                    Salvar e Enviar
                  </button>
                </div>
              </div>
            ) : (
              message.content && (
                <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {message.content}
                </div>
              )
            )}
          </div>
        </div>

        <div
          className={`relative w-8 h-8 sm:w-9 sm:h-9 shrink-0 flex items-center justify-center rounded-xl mt-1 ${userAvatarClass}`}
        >
          <User className="w-4 h-4" />
        </div>

        {previewImage && (
          <div
            className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn"
            onClick={() => setPreviewImage(null)}
          >
            <div className="relative max-w-4xl max-h-[90vh] flex flex-col items-center">
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="absolute -top-10 right-0 p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
                title="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
              <img
                src={previewImage}
                alt="Visualização ampliada"
                className="max-h-[85vh] max-w-full rounded-lg object-contain shadow-2xl border border-white/20"
                onClick={(e) => e.stopPropagation()}
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  // Model / NEXUS AI message
  const aiAvatarClass =
    theme === 'simple'
      ? 'bg-gradient-to-b from-[#232936] to-[#141821] border border-white/[0.18] text-slate-100 shadow-[0_6px_16px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.14)]'
      : theme === 'nebula'
      ? 'bg-gradient-to-br from-[#2d0c59] via-[#170636] to-[#0c1438] border border-fuchsia-300/75 shadow-[0_0_20px_rgba(217,70,239,0.45),0_0_10px_rgba(56,189,248,0.2)] text-fuchsia-200'
      : theme === 'ultron'
      ? 'ultron-chamfer-sm bg-gradient-to-b from-[#2d050c] to-[#0f0204] border border-red-500 shadow-[0_0_20px_rgba(255,30,56,0.5)] text-rose-200'
      : 'bg-gradient-to-b from-[#061830] to-[#040e1f] border border-cyan-400/80 shadow-[0_0_18px_rgba(6,182,212,0.4)] text-cyan-300';

  const aiCardClass =
    theme === 'simple'
      ? 'bg-gradient-to-b from-[#171b24]/92 to-[#12161f]/94 border-white/[0.09] shadow-[0_10px_28px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.06)] text-slate-100 backdrop-blur-xl'
      : theme === 'nebula'
      ? 'bg-gradient-to-br from-[#14052e]/88 via-[#100426]/90 to-[#0a102b]/88 border-fuchsia-400/28 shadow-[0_10px_30px_rgba(88,28,135,0.26),inset_0_1px_0_rgba(255,255,255,0.07)] text-violet-50 backdrop-blur-xl'
      : theme === 'ultron'
      ? 'bg-[#100205]/94 border-red-500/35 shadow-[0_0_24px_rgba(220,38,38,0.14)] text-rose-50'
      : 'bg-[#050e1c]/90 border-cyan-500/30 shadow-[0_0_20px_rgba(6,182,212,0.08)] text-slate-100';

  const actionBtnClass =
    theme === 'simple'
      ? 'bg-white/[0.04] hover:bg-white/[0.09] border-white/[0.1] hover:border-white/[0.22] text-slate-200'
      : theme === 'nebula'
      ? 'bg-violet-950/45 hover:bg-fuchsia-900/55 border-fuchsia-400/25 hover:border-sky-300/55 text-fuchsia-100'
      : theme === 'ultron'
      ? 'bg-[#1d0308] hover:bg-red-950/75 border-red-500/30 hover:border-red-400/65 text-rose-200'
      : 'bg-[#071529] hover:bg-cyan-950/70 border-cyan-500/20 hover:border-cyan-400/50 text-cyan-300';

  const actionBorderClass =
    theme === 'simple'
      ? 'border-white/[0.07]'
      : theme === 'nebula'
      ? 'border-fuchsia-400/18'
      : theme === 'ultron'
      ? 'border-red-500/20'
      : 'border-cyan-500/15';

  const protocolTextClass =
    theme === 'simple'
      ? 'text-slate-400/60'
      : theme === 'nebula'
      ? 'text-fuchsia-300/55'
      : theme === 'ultron'
      ? 'text-red-400/55'
      : 'text-cyan-400/40';

  const readingMeta = !isStreaming && !message.error ? computeReadingMeta(message.content) : null;

  return (
    <div
      id={`msg-${message.id}`}
      className={`${isStreaming ? '' : 'nexus-msg-row '}flex items-start gap-2.5 sm:gap-3.5 my-5 group animate-fadeIn w-full min-w-0 rounded-2xl transition-all ${
        isHighlighted ? 'ring-2 ring-cyan-400/80 bg-cyan-500/10 p-1.5 -m-1.5' : ''
      }`}
    >
      <div
        className={`relative w-8 h-8 sm:w-9 sm:h-9 shrink-0 flex items-center justify-center rounded-xl mt-1 ${aiAvatarClass}`}
      >
        <CyberGearLogo size={20} glow={theme !== 'simple'} theme={theme} />
        <span className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ${colors.dot}`} />
      </div>

      <div className="flex-1 min-w-0 max-w-full md:max-w-3xl">
        <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2 text-[11px] font-mono">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`font-bold tracking-wider flex items-center gap-1.5 ${colors.accent}`}>
              <CyberGearLogo size={13} glow={false} theme={theme} />
              NEXUS AI
            </span>
            {isStreaming && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] bg-cyan-950/70 border border-cyan-500/30 text-cyan-300 animate-pulse">
                Escrevendo...
              </span>
            )}
            {message.memorized && (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] bg-emerald-500/15 border border-emerald-400/35 text-emerald-300"
                title="Informação memorizada"
              >
                <BookmarkCheck className="w-3 h-3" />
                <span>Memorizado</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-slate-500">
            {showReadingMeta && readingMeta && readingMeta.words >= 60 && (
              <span className="hidden sm:inline text-[10px] text-slate-400/80 tabular-nums">
                {readingMeta.words} palavras · ~{readingMeta.minutes} min
              </span>
            )}
            {message.durationMs && (
              <span className={`flex items-center gap-1 text-[10px] ${colors.accent}`}>
                <Clock className="w-2.5 h-2.5" />
                {(message.durationMs / 1000).toFixed(1)}s
              </span>
            )}
            <span>{formatTime(message.timestamp)}</span>
          </div>
        </div>

        <div
          ref={contentBoxRef}
          onMouseUp={checkLocalSelection}
          onTouchEnd={checkLocalSelection}
          className={`relative p-3.5 sm:p-4 rounded-2xl rounded-tl-sm border min-w-0 w-full overflow-hidden select-text ${
            message.error ? 'border-red-500/50 bg-red-950/10' : aiCardClass
          }`}
        >
          {message.error ? (
            <div className="space-y-3 min-w-0">
              <div className="flex items-center gap-2 text-amber-400 font-mono text-xs font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>
                  {message.content.includes('429') || message.content.includes('cota')
                    ? 'Aviso de Cota do Sistema Neural (429)'
                    : 'Falha na transmissão neural'}
                </span>
              </div>
              <div className="text-sm text-slate-200 leading-relaxed min-w-0">
                <MarkdownRenderer
                  content={message.content}
                  onPollVote={onPollVote}
                  isBusy={isBusy}
                  textSize={textSize}
                  fontFamily={fontFamily}
                  lineSpacing={lineSpacing}
                  theme={theme}
                />
              </div>
              {onRetry && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playTab();
                      onRetry();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-cyan-950/60 hover:bg-cyan-900/60 border border-cyan-500/40 text-cyan-300 hover:text-cyan-100 text-xs font-mono transition-colors shadow-[0_0_10px_rgba(6,182,212,0.2)]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Tentar novamente agora
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {message.visualResults &&
                message.visualResults.length > 0 &&
                (Boolean(message.content) || !isStreaming) && (
                  <VisualResultsStrip items={message.visualResults} theme={theme} />
                )}

              {message.content ? (
                <MarkdownRenderer
                  content={message.content}
                  onPollVote={onPollVote}
                  onAddReminder={onAddReminder}
                  onSaveMemory={onSaveMemory}
                  onRunFollowup={onQuickFollowUp}
                  reminders={reminders}
                  isBusy={isBusy}
                  isStreaming={isStreaming}
                  textSize={textSize}
                  fontFamily={fontFamily}
                  lineSpacing={lineSpacing}
                  theme={theme}
                />
              ) : isStreaming ? (
                <div className="flex items-center gap-2 py-1 text-xs font-mono text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                  <span>Gerando resposta...</span>
                </div>
              ) : null}

              {!isStreaming && message.groundingSources && message.groundingSources.length > 0 && (
                <GroundingSources
                  sources={message.groundingSources}
                  queries={message.searchQueries}
                  verification={message.verification}
                />
              )}
            </>
          )}

          {!message.error && !isStreaming && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 mt-3.5 pt-2.5 border-t ${actionBorderClass} text-[11px] text-slate-400 font-mono`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={handleCopy}
                  className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border transition-colors cursor-pointer ${actionBtnClass}`}
                  title="Copiar toda a resposta"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copiar</span>
                    </>
                  )}
                </button>

                {(selectedSnippet || copiedSelection) && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleCopySelection}
                    className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border border-emerald-400/60 bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-200 transition-colors animate-fadeIn cursor-pointer"
                    title="Copiar apenas as palavras selecionadas"
                  >
                    {copiedSelection ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                        <span>Trecho copiado!</span>
                      </>
                    ) : (
                      <>
                        <Scissors className="w-3.5 h-3.5" />
                        <span>Copiar seleção</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  onClick={handleSpeak}
                  className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border transition-colors cursor-pointer ${
                    isSpeaking || isLoadingVoice
                      ? theme === 'simple'
                        ? 'bg-white/20 border-white text-white animate-pulse'
                        : theme === 'nebula'
                        ? 'bg-fuchsia-500/20 border-fuchsia-300 text-fuchsia-100 animate-pulse'
                        : theme === 'ultron'
                        ? 'bg-red-500/20 border-red-400 text-rose-100 animate-pulse'
                        : 'bg-cyan-500/20 border-cyan-400 text-cyan-200 animate-pulse'
                      : actionBtnClass
                  }`}
                  title={isSpeaking ? 'Parar leitura' : 'Ouvir resposta com voz neural'}
                >
                  {isLoadingVoice ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Carregando voz...</span>
                    </>
                  ) : isSpeaking ? (
                    <>
                      <VolumeX className="w-3.5 h-3.5" />
                      <span>Parar</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Ouvir</span>
                    </>
                  )}
                </button>

                {onRegenerate && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      if (isBusy) return;
                      cyberAudio.playTab();
                      onRegenerate(message.id);
                    }}
                    className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border transition-colors cursor-pointer ${
                      isBusy ? 'opacity-40 cursor-not-allowed ' : ''
                    }${actionBtnClass}`}
                    title="Gerar outra resposta a partir deste ponto"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Regenerar</span>
                  </button>
                )}

                {onQuickFollowUp && readingMeta && readingMeta.words >= 90 && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      if (isBusy) return;
                      cyberAudio.playTab();
                      onQuickFollowUp(
                        'Resuma sua resposta anterior de forma bem direta e coloque o resumo pronto em um bloco para copiar.'
                      );
                    }}
                    className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border transition-colors cursor-pointer ${
                      isBusy ? 'opacity-40 cursor-not-allowed ' : ''
                    }${actionBtnClass}`}
                    title="Gerar um resumo curto pronto para copiar"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Resumir</span>
                  </button>
                )}

                {onStudyMessage &&
                  readingMeta &&
                  readingMeta.words >= 45 &&
                  isStudyOrAcademicMessage(message.content, previousUserPrompt) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      if (isBusy) return;
                      cyberAudio.playTab();
                      onStudyMessage(message.content);
                    }}
                    className={`h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg border transition-colors cursor-pointer ${
                      isBusy ? 'opacity-40 cursor-not-allowed ' : ''
                    }${actionBtnClass}`}
                    title="Criar flashcards e quiz interativo desta resposta"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Flashcards</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      const next = message.feedback === 'like' ? null : 'like';
                      if (next === 'like') cyberAudio.playLike();
                      else cyberAudio.playClick();
                      onFeedback?.(message.id, next);
                    }}
                    className={`w-7 h-7 rounded-lg transition-all flex items-center justify-center cursor-pointer ${
                      message.feedback === 'like'
                        ? 'text-emerald-400 bg-emerald-950/60 border border-emerald-500/50 shadow-[0_0_8px_rgba(52,211,153,0.35)]'
                        : 'text-slate-400 hover:text-emerald-400 hover:bg-white/[0.06] border border-transparent'
                    }`}
                    title={
                      message.feedback === 'like'
                        ? 'Avaliado positivamente'
                        : 'Gostei desta resposta'
                    }
                  >
                    <ThumbsUp
                      className={`w-3.5 h-3.5 ${message.feedback === 'like' ? 'fill-current' : ''}`}
                    />
                  </button>

                  <button
                    onClick={() => {
                      const next = message.feedback === 'dislike' ? null : 'dislike';
                      if (next === 'dislike') cyberAudio.playDislike();
                      else cyberAudio.playClick();
                      onFeedback?.(message.id, next);
                    }}
                    className={`w-7 h-7 rounded-lg transition-all flex items-center justify-center cursor-pointer ${
                      message.feedback === 'dislike'
                        ? 'text-rose-400 bg-rose-950/60 border border-rose-500/50 shadow-[0_0_8px_rgba(244,63,94,0.35)]'
                        : 'text-slate-400 hover:text-rose-400 hover:bg-white/[0.06] border border-transparent'
                    }`}
                    title={message.feedback === 'dislike' ? 'Avaliado negativamente' : 'Não gostei'}
                  >
                    <ThumbsDown
                      className={`w-3.5 h-3.5 ${message.feedback === 'dislike' ? 'fill-current' : ''}`}
                    />
                  </button>
                </div>

                <span
                  className={`text-[10px] tracking-wider hidden lg:inline ${protocolTextClass}`}
                  title={
                    message.modelMeta?.failoverUsed
                      ? `Resposta via ${message.modelMeta.providerLabel || message.modelMeta.provider} (${message.modelMeta.model})${message.modelMeta.failoverReason ? ` • ${message.modelMeta.failoverReason}` : ''}`
                      : undefined
                  }
                >
                  {message.modelMeta?.failoverUsed
                    ? `ALT · ${message.modelMeta.providerLabel || message.modelMeta.model}`
                    : 'NEXUS OK'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const ChatMessage = React.memo(
  ChatMessageComponent,
  (prev, next) =>
    prev.message === next.message &&
    prev.isBusy === next.isBusy &&
    prev.isStreaming === next.isStreaming &&
    prev.isHighlighted === next.isHighlighted &&
    prev.textSize === next.textSize &&
    prev.voiceName === next.voiceName &&
    prev.theme === next.theme &&
    prev.reminders === next.reminders
);
