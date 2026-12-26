import React, { useRef, useEffect, useState } from 'react';
import {
  Send,
  Globe,
  Mic,
  Square,
  Sparkles,
  X,
  Paperclip,
  Camera,
  Image as ImageIcon,
  FileText,
  MapPin,
  Trash2,
  HardDrive,
  Loader2,
  AudioLines,
} from 'lucide-react';
import { cyberAudio } from '../utils/audio';
import { safeGetItem, safeSetItem, safeRemoveItem } from '../utils/storage';
import { ThemeMode, Attachment } from '../types/chat';
import { getThemeColors } from '../utils/themeStyles';
import { CameraModal } from './CameraModal';
import { GoogleDriveModal } from './GoogleDriveModal';
import { decodeQrFromDataUrl } from '../utils/qrScanner';
import { compressImageDataUrl } from '../utils/imageCompression';

const MIC_PERM_KEY = 'nexus_mic_permission_v1';

interface ChatInputProps {
  onSendMessage: (content: string, attachments?: Attachment[]) => void;
  onStopGeneration?: () => void;
  isLoading: boolean;
  useSearch: boolean;
  onToggleSearch: () => void;
  locationStatus?: 'idle' | 'loading' | 'active' | 'error';
  locationLabel?: string;
  locationError?: string | null;
  onToggleLocation?: () => void;
  onDismissLocationError?: () => void;
  onInputFocus?: () => void;
  onOpenLiveVoice?: () => void;
  isKeyboardOpen?: boolean;
  theme?: ThemeMode;
}

export const ChatInput: React.FC<ChatInputProps> = ({
  onSendMessage,
  onStopGeneration,
  isLoading,
  useSearch,
  onToggleSearch,
  locationStatus = 'idle',
  locationLabel,
  locationError,
  onToggleLocation,
  onDismissLocationError,
  onInputFocus,
  onOpenLiveVoice,
  isKeyboardOpen = false,
  theme = 'cyber',
}) => {
  const [input, setInput] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [inputError, setInputError] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isDriveOpen, setIsDriveOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showMicPrompt, setShowMicPrompt] = useState(false);
  const [micPermState, setMicPermState] = useState<'unknown' | 'granted' | 'denied'>(() => {
    return safeGetItem(MIC_PERM_KEY) === 'granted' ? 'granted' : 'unknown';
  });

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recordingSecRef = useRef(0);
  const recordActionRef = useRef<'attach' | 'send' | 'cancel'>('attach');

  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef(input);
  inputRef.current = input;
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const pretranscribeAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const prewarmTimerRef = useRef<number | null>(null);
  const lastPrewarmAtRef = useRef<number>(0);

  const colors = getThemeColors(theme);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      const maxHeight = typeof window !== 'undefined' && window.innerWidth < 640 ? 110 : 200;
      const newHeight = Math.max(46, Math.min(textareaRef.current.scrollHeight, maxHeight));
      textareaRef.current.style.height = `${newHeight}px`;
    }
  }, [input]);

  useEffect(() => {
    const handleClickOutside = (e: Event) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowAttachMenu(false);
      }
    };
    if (showAttachMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [showAttachMenu]);

  useEffect(() => {
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (status.state === 'granted') {
            setMicPermState('granted');
            safeSetItem(MIC_PERM_KEY, 'granted');
          } else if (status.state === 'denied') {
            setMicPermState('denied');
          }
          status.onchange = () => {
            if (status.state === 'granted') {
              setMicPermState('granted');
              safeSetItem(MIC_PERM_KEY, 'granted');
            } else if (status.state === 'denied') {
              setMicPermState('denied');
              safeRemoveItem(MIC_PERM_KEY);
            } else {
              setMicPermState('unknown');
            }
          };
        })
        .catch(() => {});
    }

    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      pretranscribeAbortMapRef.current.forEach((ctrl) => {
        try {
          ctrl.abort();
        } catch {}
      });
      pretranscribeAbortMapRef.current.clear();
      if (prewarmTimerRef.current) {
        window.clearTimeout(prewarmTimerRef.current);
        prewarmTimerRef.current = null;
      }
    };
  }, []);

  const stopStreamTracks = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsRecording(false);
  };

  const handleMicButtonClick = () => {
    setInputError(null);
    if (micPermState === 'granted') {
      startRecording();
      return;
    }
    cyberAudio.playVoice();
    setShowMicPrompt(true);
  };

  const startRecording = async () => {
    setInputError(null);
    setShowMicPrompt(false);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setInputError('Seu navegador ou ambiente não permite captura de microfone.');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      setMicPermState('granted');
      safeSetItem(MIC_PERM_KEY, 'granted');
      streamRef.current = stream;
      chunksRef.current = [];

      const candidateTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
      if (typeof MediaRecorder === 'undefined') {
        stopStreamTracks();
        setInputError('Gravação de áudio não é suportada neste navegador.');
        return;
      }

      let chosenMime = '';
      if (MediaRecorder.isTypeSupported) {
        chosenMime = candidateTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      }

      let recorder: MediaRecorder;
      try {
        recorder = chosenMime
          ? new MediaRecorder(stream, { mimeType: chosenMime })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      mediaRecorderRef.current = recorder;
      recordingSecRef.current = 0;
      setRecordingSec(0);
      recordActionRef.current = 'attach';

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const finalDuration = Math.max(1, recordingSecRef.current);
        const action = recordActionRef.current;
        const rawMime = (recorder.mimeType || chosenMime || chunksRef.current[0]?.type || 'audio/webm')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const normalizedMime =
          rawMime === 'video/mp4' || rawMime === 'audio/x-m4a' || rawMime === 'audio/m4a'
            ? 'audio/mp4'
            : rawMime === 'video/webm'
            ? 'audio/webm'
            : rawMime === 'audio/x-wav' || rawMime === 'audio/wave'
            ? 'audio/wav'
            : rawMime === 'audio/oga' || rawMime === 'application/ogg'
            ? 'audio/ogg'
            : rawMime || 'audio/webm';
        const audioBlob = new Blob(chunksRef.current, { type: normalizedMime });
        chunksRef.current = [];
        stopStreamTracks();

        if (action === 'cancel') {
          return;
        }
        if (audioBlob.size < 100) {
          setInputError('Áudio muito curto. Tente gravar por pelo menos 1 segundo.');
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = reader.result as string;
          const cleanBase64 = dataUrl.replace(/^data:[^,]*;base64,/, '').trim();
          const ext = normalizedMime.includes('mp4')
            ? 'm4a'
            : normalizedMime.includes('ogg')
            ? 'ogg'
            : normalizedMime.includes('wav')
            ? 'wav'
            : 'webm';
          const audioAtt: Attachment = {
            id: 'att-aud-' + Date.now(),
            name: `Audio_${new Date().toLocaleTimeString().replace(/:/g, '-')}.${ext}`,
            type: 'audio',
            mimeType: normalizedMime,
            size: audioBlob.size,
            durationSec: finalDuration,
            dataUrl,
            base64Data: cleanBase64,
            source: 'local',
          };

          if (action === 'send') {
            cyberAudio.playSend();
            onSendMessage(inputRef.current.trim(), [...attachmentsRef.current, audioAtt]);
            setInput('');
            setAttachments([]);
            if (textareaRef.current) {
              textareaRef.current.style.height = 'auto';
            }
          } else {
            cyberAudio.playClick();
            setAttachments((prev) => [...prev, audioAtt]);
            void pretranscribeAudioAttachment(audioAtt.id, cleanBase64, normalizedMime);
          }
        };
        reader.onerror = () => {
          setInputError('Não foi possível ler o áudio gravado. Tente novamente.');
        };
        reader.readAsDataURL(audioBlob);
      };

      // Record as a single clean container without timeslice so iOS/Android MP4 & WebM headers stay intact
      recorder.start();
      setIsRecording(true);

      timerRef.current = window.setInterval(() => {
        recordingSecRef.current += 1;
        setRecordingSec(recordingSecRef.current);
        if (recordingSecRef.current >= 120) {
          finishRecording('attach');
        }
      }, 1000);
    } catch (err: any) {
      console.error('Microphone access error:', err);
      const isDenied =
        err?.name === 'NotAllowedError' ||
        err?.name === 'PermissionDeniedError' ||
        String(err?.message || '').toLowerCase().includes('denied');
      if (isDenied) {
        setMicPermState('denied');
        safeRemoveItem(MIC_PERM_KEY);
        setInputError(
          'Permissão do microfone bloqueada. Clique no ícone de cadeado na barra do navegador para permitir o microfone e tente novamente.'
        );
      } else {
        setInputError('Microfone indisponível neste dispositivo ou navegador.');
      }
      stopStreamTracks();
    }
  };

  const finishRecording = (mode: 'attach' | 'send' | 'cancel') => {
    recordActionRef.current = mode;
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        if (rec.state === 'recording' && typeof rec.requestData === 'function') {
          rec.requestData();
        }
      } catch {}
      try {
        rec.stop();
      } catch {
        stopStreamTracks();
      }
    } else {
      stopStreamTracks();
    }
  };

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem.toString().padStart(2, '0')}`;
  };

  // Anticipatory background audio transcription so sending responds near-instantly
  const pretranscribeAudioAttachment = async (
    attId: string,
    base64Data: string,
    mimeType: string
  ) => {
    if (!base64Data || base64Data.length < 80) return;
    const ctrl = new AbortController();
    pretranscribeAbortMapRef.current.set(attId, ctrl);
    setAttachments((prev) =>
      prev.map((att) =>
        att.id === attId
          ? {
              ...att,
              parsedMeta: {
                ...att.parsedMeta,
                summary: 'Transcrevendo...',
              },
            }
          : att
      )
    );
    try {
      const resp = await fetch('/api/audio/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64Data, mimeType }),
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = await resp.json();
      if (ctrl.signal.aborted) return;
      const transcript = String(data?.transcript || '').trim();
      if (data?.status === 'ok' && transcript) {
        setAttachments((prev) =>
          prev.map((att) =>
            att.id === attId
              ? {
                  ...att,
                  textContent: transcript,
                  parsedMeta: {
                    ...att.parsedMeta,
                    summary: 'Pronto para envio',
                  },
                }
              : att
          )
        );
      } else {
        setAttachments((prev) =>
          prev.map((att) =>
            att.id === attId && att.parsedMeta?.summary === 'Transcrevendo...'
              ? {
                  ...att,
                  parsedMeta: {
                    ...att.parsedMeta,
                    summary: undefined,
                  },
                }
              : att
          )
        );
      }
    } catch {
      if (ctrl.signal.aborted) return;
      setAttachments((prev) =>
        prev.map((att) =>
          att.id === attId && att.parsedMeta?.summary === 'Transcrevendo...'
            ? {
                ...att,
                parsedMeta: {
                  ...att.parsedMeta,
                  summary: undefined,
                },
              }
            : att
        )
      );
    } finally {
      if (pretranscribeAbortMapRef.current.get(attId) === ctrl) {
        pretranscribeAbortMapRef.current.delete(attId);
      }
    }
  };

  // Unified robust file processor supporting Images, PDFs, Audio, Text, Code, JSON, CSV, and generic files
  const processLocalFiles = (files: FileList | File[]) => {
    setInputError(null);
    Array.from(files).forEach((file) => {
      if (file.size > 15 * 1024 * 1024) {
        setInputError(`O arquivo "${file.name}" excede o limite de 15 MB.`);
        return;
      }

      const lowerName = file.name.toLowerCase();
      const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(lowerName);
      const isAudio =
        file.type.startsWith('audio/') ||
        /\.(mp3|wav|ogg|oga|opus|m4a|webm|aac|flac|3gp|amr)$/i.test(lowerName);
      const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
      const isTextLike =
        file.type.startsWith('text/') ||
        /\.(txt|md|json|csv|xml|yaml|yml|log|js|jsx|ts|tsx|py|java|c|cpp|h|cs|go|rs|php|rb|sql|html|css|env|ini|toml)$/i.test(
          lowerName
        );

      if (isImage || isPdf || isAudio) {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = reader.result as string;
          const cleanBase64 = dataUrl.replace(/^data:[^,]*;base64,/, '').trim();
          let mime = (file.type || '').split(';')[0].trim().toLowerCase();
          if (mime === 'audio/x-m4a' || mime === 'audio/m4a') mime = 'audio/mp4';
          if (mime === 'audio/mp3' || mime === 'audio/x-mpeg') mime = 'audio/mpeg';
          if (mime === 'audio/x-wav' || mime === 'audio/wave') mime = 'audio/wav';
          if (mime === 'audio/x-flac') mime = 'audio/flac';
          if (mime === 'audio/x-aac') mime = 'audio/aac';
          if (mime === 'audio/oga' || mime === 'application/ogg') mime = 'audio/ogg';
          if (!mime || mime === 'application/octet-stream') {
            if (isPdf) mime = 'application/pdf';
            else if (isImage) mime = 'image/jpeg';
            else if (lowerName.endsWith('.wav')) mime = 'audio/wav';
            else if (lowerName.endsWith('.ogg') || lowerName.endsWith('.oga')) mime = 'audio/ogg';
            else if (lowerName.endsWith('.opus')) mime = 'audio/opus';
            else if (lowerName.endsWith('.flac')) mime = 'audio/flac';
            else if (lowerName.endsWith('.m4a') || lowerName.endsWith('.mp4')) mime = 'audio/mp4';
            else if (lowerName.endsWith('.webm')) mime = 'audio/webm';
            else if (lowerName.endsWith('.aac')) mime = 'audio/aac';
            else if (lowerName.endsWith('.3gp')) mime = 'audio/3gpp';
            else if (lowerName.endsWith('.amr')) mime = 'audio/amr';
            else mime = 'audio/mpeg';
          }
          const attId = 'att-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
          const newAttachment: Attachment = {
            id: attId,
            name: file.name,
            type: isImage ? 'image' : isAudio ? 'audio' : 'document',
            mimeType: mime,
            size: file.size,
            dataUrl,
            base64Data: cleanBase64,
            source: 'local',
          };
          cyberAudio.playClick();
          setAttachments((prev) => [...prev, newAttachment]);

          if (isAudio) {
            void pretranscribeAudioAttachment(attId, cleanBase64, mime);
          }

          // Silently check uploaded/pasted images for QR codes on full original resolution first,
          // then compress heavy images (>180KB / >1600px) in the background for faster uploads
          if (isImage) {
            void decodeQrFromDataUrl(dataUrl)
              .then((qrText) => {
                if (!qrText) return;
                setAttachments((prev) =>
                  prev.map((att) =>
                    att.id === attId
                      ? {
                          ...att,
                          textContent: `[QR CODE DECODIFICADO]: ${qrText}`,
                          parsedMeta: {
                            ...att.parsedMeta,
                            format: 'qr',
                            summary: `QR Code detectado (${qrText.slice(0, 80)})`,
                          },
                        }
                      : att
                  )
                );
              })
              .finally(() => {
                if (file.size <= 180 * 1024) return;
                void compressImageDataUrl(dataUrl, mime, file.size).then((res) => {
                  if (!res.compressed) return;
                  setAttachments((prev) =>
                    prev.map((att) =>
                      att.id === attId
                        ? {
                            ...att,
                            dataUrl: res.dataUrl,
                            base64Data: res.base64Data,
                            mimeType: res.mimeType,
                            size: res.size,
                          }
                        : att
                    )
                  );
                });
              });
          }
        };
        reader.onerror = () => {
          setInputError(`Falha ao ler o arquivo "${file.name}".`);
        };
        reader.readAsDataURL(file);
      } else if (isTextLike) {
        const reader = new FileReader();
        reader.onload = () => {
          const textContent = ((reader.result as string) || '').slice(0, 80000);
          const newAttachment: Attachment = {
            id: 'att-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            name: file.name,
            type: 'document',
            mimeType: file.type || 'text/plain',
            size: file.size,
            dataUrl: '',
            base64Data: '',
            textContent,
            source: 'local',
          };
          cyberAudio.playClick();
          setAttachments((prev) => [...prev, newAttachment]);
        };
        reader.onerror = () => {
          setInputError(`Falha ao ler texto de "${file.name}".`);
        };
        reader.readAsText(file);
      } else {
        // Office documents (.docx, .xlsx, .xls, .pptx) and other files: read & parse server-side
        const isOfficeDoc = /\.(docx|xlsx|xls|pptx)$/i.test(lowerName);
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = reader.result as string;
          const cleanBase64 = dataUrl.replace(/^data:[^,]*;base64,/, '').trim();
          const tempId = 'att-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
          const baseAttachment: Attachment = {
            id: tempId,
            name: file.name,
            type: 'document',
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            dataUrl: '',
            base64Data: cleanBase64,
            source: 'local',
          };
          cyberAudio.playClick();
          setAttachments((prev) => [...prev, baseAttachment]);

          if (isOfficeDoc) {
            try {
              const resp = await fetch('/api/files/parse', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  name: file.name,
                  mimeType: file.type || 'application/octet-stream',
                  base64Data: cleanBase64,
                }),
              });
              if (resp.ok) {
                const parsed = await resp.json();
                if (parsed?.ok) {
                  setAttachments((prev) =>
                    prev.map((att) =>
                      att.id === tempId
                        ? {
                            ...att,
                            textContent: parsed.textContent || att.textContent,
                            // Avoid keeping duplicate heavy binary once text is cleanly extracted
                            base64Data: parsed.textContent ? '' : att.base64Data,
                            parsedMeta: {
                              format: parsed.format,
                              summary: parsed.summary,
                              sheets: parsed.sheets,
                              slides: parsed.slides,
                              words: parsed.words,
                            },
                          }
                        : att
                    )
                  );
                }
              }
            } catch {
              // Silent fallback: server will parse base64Data automatically on send
            }
          }
        };
        reader.onerror = () => {
          setInputError(`Formato não suportado para "${file.name}".`);
        };
        reader.readAsDataURL(file);
      }
    });
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processLocalFiles(e.target.files);
    }
    e.target.value = '';
    setShowAttachMenu(false);
  };

  const handleDocumentSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processLocalFiles(e.target.files);
    }
    e.target.value = '';
    setShowAttachMenu(false);
  };

  const handleCameraCapture = (
    dataUrl: string,
    base64: string,
    presetPrompt?: string,
    decodedQr?: string
  ) => {
    const newAttachment: Attachment = {
      id: 'att-cam-' + Date.now(),
      name: decodedQr
        ? `QR_Code_${new Date().toLocaleTimeString().replace(/:/g, '-')}.jpg`
        : `Foto_Camera_${new Date().toLocaleTimeString().replace(/:/g, '-')}.jpg`,
      type: 'image',
      mimeType: 'image/jpeg',
      dataUrl,
      base64Data: base64,
      ...(decodedQr
        ? {
            textContent: `[QR CODE DECODIFICADO]: ${decodedQr}`,
            parsedMeta: {
              format: 'qr',
              summary: `QR Code detectado (${decodedQr.slice(0, 80)})`,
            },
          }
        : {}),
      source: 'local',
    };
    setAttachments((prev) => [...prev, newAttachment]);
    if (presetPrompt && !input.trim()) {
      setInput(presetPrompt);
    }
    cyberAudio.playClick();
  };

  const removeAttachment = (id: string) => {
    cyberAudio.playDelete();
    const ctrl = pretranscribeAbortMapRef.current.get(id);
    if (ctrl) {
      try {
        ctrl.abort();
      } catch {}
      pretranscribeAbortMapRef.current.delete(id);
    }
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const handleSend = () => {
    if ((!input.trim() && attachments.length === 0) || isLoading) return;
    cyberAudio.playSend();
    onSendMessage(input.trim(), attachments);
    setInput('');
    setAttachments([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const containerThemeClass =
    theme === 'simple'
      ? 'bg-gradient-to-b from-[#1a1f29]/90 to-[#12161e]/94 border-white/[0.12] shadow-[0_14px_38px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.1)] focus-within:border-white/[0.28] focus-within:shadow-[0_16px_42px_rgba(0,0,0,0.5),0_0_0_1px_rgba(255,255,255,0.14)] backdrop-blur-2xl'
      : theme === 'nebula'
      ? 'bg-gradient-to-br from-[#150632]/90 via-[#100426]/92 to-[#0b102d]/90 border-fuchsia-400/35 shadow-[0_12px_34px_rgba(88,28,135,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] focus-within:border-sky-300/70 focus-within:shadow-[0_14px_40px_rgba(217,70,239,0.38),0_0_20px_rgba(56,189,248,0.22)] backdrop-blur-2xl'
      : theme === 'ultron'
      ? 'bg-gradient-to-b from-[#1a0307]/96 to-[#090103]/96 border-red-500/50 shadow-[0_0_28px_rgba(255,30,56,0.2)] focus-within:border-red-400 focus-within:shadow-[0_0_36px_rgba(255,30,56,0.42)] backdrop-blur-xl'
      : 'bg-gradient-to-b from-[#04142b]/95 to-[#020917]/95 border-cyan-400/45 shadow-[0_0_28px_rgba(34,211,238,0.2)] focus-within:border-cyan-300 focus-within:shadow-[0_0_32px_rgba(34,211,238,0.38)] backdrop-blur-xl';

  const searchToggleClass = useSearch
    ? theme === 'simple'
      ? 'bg-white/[0.12] text-white border-white/[0.24] shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
      : theme === 'nebula'
      ? 'bg-gradient-to-r from-violet-500/25 to-fuchsia-500/25 text-fuchsia-100 border-fuchsia-300/70 shadow-[0_0_14px_rgba(217,70,239,0.32)]'
      : theme === 'ultron'
      ? 'bg-red-500/25 text-rose-100 border-red-400 shadow-[0_0_14px_rgba(255,30,56,0.38)]'
      : 'bg-cyan-500/25 text-cyan-100 border-cyan-300/80 shadow-[0_0_12px_rgba(34,211,238,0.35)]'
    : 'bg-black/30 text-slate-400 border-white/10 hover:text-slate-200';

  const locationToggleClass =
    locationStatus === 'active'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/80 shadow-[0_0_10px_rgba(16,185,129,0.25)]'
      : locationStatus === 'loading'
      ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/60'
      : 'bg-black/30 text-slate-400 border-white/10 hover:text-slate-200';

  const attachBtnClass =
    theme === 'simple'
      ? 'bg-white/[0.05] border-white/[0.12] text-slate-300 hover:text-white hover:bg-white/[0.1] hover:border-white/[0.24]'
      : theme === 'nebula'
      ? 'bg-[#1a073c]/80 border-fuchsia-400/25 text-fuchsia-200 hover:text-white hover:border-sky-300/60 hover:bg-violet-900/50'
      : theme === 'ultron'
      ? 'bg-[#1a0307] border-red-500/35 text-rose-300 hover:text-rose-100 hover:border-red-400/75'
      : 'bg-[#041226] border-cyan-400/30 text-cyan-300/80 hover:text-cyan-200 hover:border-cyan-300/60';

  const micBtnClass = isRecording
    ? 'bg-red-500/20 border-red-500 text-red-300 animate-pulse shadow-[0_0_12px_rgba(239,68,68,0.4)]'
    : attachBtnClass;

  return (
    <div
      className={`w-full max-w-4xl mx-auto px-2 pt-1.5 sm:p-3 md:p-4 min-w-0 shrink-0 ${
        isKeyboardOpen ? 'pb-1.5' : 'pb-[max(0.5rem,env(safe-area-inset-bottom))]'
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          processLocalFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleImageSelect}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="*/*"
        multiple
        className="hidden"
        onChange={handleDocumentSelect}
      />

      <CameraModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapture={handleCameraCapture}
        theme={theme}
      />

      <GoogleDriveModal
        isOpen={isDriveOpen}
        onClose={() => setIsDriveOpen(false)}
        onAttachFile={(att) => setAttachments((prev) => [...prev, att])}
        theme={theme}
      />

      <div
        className={`relative rounded-2xl border transition-all duration-200 min-w-0 ${containerThemeClass} ${
          isDragging ? 'ring-2 ring-cyan-400 scale-[1.01]' : ''
        }`}
      >
        {/* Top input tools bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2.5 pb-1.5 border-b border-white/10 text-xs font-mono">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => {
                cyberAudio.playToggle(!useSearch);
                onToggleSearch();
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-mono transition-all border ${searchToggleClass}`}
              title={useSearch ? 'Pesquisa Web Multi-Sites ativada' : 'Pesquisa Web desativada'}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Pesquisa:</span>
              <span className="font-bold">{useSearch ? 'ON' : 'OFF'}</span>
            </button>

            {onToggleLocation && (
              <button
                type="button"
                onClick={() => {
                  cyberAudio.playToggle(locationStatus !== 'active');
                  onToggleLocation();
                }}
                disabled={locationStatus === 'loading'}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-mono transition-all border max-w-[190px] ${locationToggleClass}`}
                title={
                  locationStatus === 'active'
                    ? `Localização ativa: ${locationLabel || 'Detectada'} (clique para desativar)`
                    : 'Detectar sua localização real para clima e mapas'
                }
              >
                {locationStatus === 'loading' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="truncate">
                  {locationStatus === 'loading'
                    ? 'Detectando...'
                    : locationStatus === 'active'
                    ? locationLabel || 'GPS ON'
                    : 'Localização'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                cyberAudio.playTab();
                setIsDriveOpen(true);
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] sm:text-xs font-mono transition-all border bg-black/30 text-slate-300 border-white/15 hover:border-cyan-400/60 hover:text-white"
              title="Anexar arquivos diretamente do Google Drive"
            >
              <HardDrive className={`w-3.5 h-3.5 ${colors.accent}`} />
              <span>Drive</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-slate-400 text-[11px]">
            {attachments.length > 0 && (
              <span className={`font-semibold ${colors.accent}`}>
                {attachments.length} {attachments.length === 1 ? 'anexo' : 'anexos'}
              </span>
            )}
            {input.length > 0 && <span>{input.length} chars</span>}
            <span className="hidden md:inline">Shift+Enter linha</span>
          </div>
        </div>

        {/* First-time Microphone Permission Prompt */}
        {showMicPrompt && !isRecording && (
          <div className="mx-3 mt-2 p-3 rounded-xl bg-cyan-950/60 border border-cyan-400/50 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fadeIn shadow-[0_0_16px_rgba(34,211,238,0.18)]">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="p-2 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-300 shrink-0">
                <Mic className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-cyan-100">
                  Permitir acesso ao microfone?
                </p>
                <p className="text-[11px] text-slate-300 leading-relaxed mt-0.5">
                  Na primeira vez, confirme a permissão para deixar o microfone disponível e enviar áudios para o GearOn.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 justify-end">
              <button
                type="button"
                onClick={() => setShowMicPrompt(false)}
                className="px-2.5 py-1.5 rounded-lg border border-white/15 bg-black/30 text-slate-300 hover:text-white text-[11px]"
              >
                Agora não
              </button>
              <button
                type="button"
                onClick={() => {
                  cyberAudio.playClick();
                  startRecording();
                }}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all ${colors.sendBtn}`}
              >
                Permitir Microfone
              </button>
            </div>
          </div>
        )}

        {/* Inline Error Banners */}
        {(inputError || locationError) && (
          <div className="mx-3 mt-2 px-3 py-1.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-200 text-[11px] font-mono flex items-center justify-between gap-2">
            <span>{inputError || locationError}</span>
            <button
              type="button"
              onClick={() => {
                setInputError(null);
                onDismissLocationError?.();
              }}
              className="text-rose-300 hover:text-white shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Attached Files Preview Strip */}
        {attachments.length > 0 && (
          <div className="flex items-center gap-2.5 px-3 pt-2.5 overflow-x-auto scrollbar-thin">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="relative group shrink-0 flex items-center gap-2 p-1.5 pr-2.5 rounded-xl bg-black/40 border border-white/15 text-xs font-mono text-slate-200"
              >
                {att.type === 'image' && att.dataUrl ? (
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className="w-10 h-10 rounded-lg object-cover border border-white/10 shrink-0"
                  />
                ) : att.type === 'audio' ? (
                  <div className="w-10 h-10 rounded-lg bg-cyan-950/70 border border-cyan-500/30 flex items-center justify-center shrink-0">
                    <Mic className="w-4 h-4 text-cyan-300" />
                  </div>
                ) : (
                  <div className="w-10 h-10 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                    {att.source === 'drive' ? (
                      <HardDrive className={`w-5 h-5 ${colors.accent}`} />
                    ) : (
                      <FileText className={`w-5 h-5 ${colors.accent}`} />
                    )}
                  </div>
                )}

                <div className="max-w-[140px] truncate text-[11px]">
                  <p className="truncate font-semibold">
                    {att.type === 'audio' ? 'Mensagem de Áudio' : att.name}
                  </p>
                  <p className="text-[10px] text-slate-400 truncate">
                    {att.source === 'drive' ? 'Google Drive • ' : ''}
                    {att.parsedMeta?.slides
                      ? `${att.parsedMeta.slides} slides`
                      : att.parsedMeta?.sheets?.length
                      ? `${att.parsedMeta.sheets.length} ${att.parsedMeta.sheets.length === 1 ? 'aba' : 'abas'}`
                      : att.parsedMeta?.words
                      ? `Lido · ${att.parsedMeta.words} pal.`
                      : att.type === 'audio'
                      ? att.parsedMeta?.summary
                        ? att.durationSec !== undefined
                          ? `${formatTimer(att.durationSec)} · ${att.parsedMeta.summary}`
                          : att.parsedMeta.summary
                        : att.durationSec !== undefined
                        ? `${formatTimer(att.durationSec)}`
                        : att.size
                        ? `${Math.max(1, Math.round(att.size / 1024))} KB`
                        : 'Áudio'
                      : att.size
                      ? `${Math.max(1, Math.round(att.size / 1024))} KB`
                      : att.type}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => removeAttachment(att.id)}
                  className="p-1 rounded-md text-slate-400 hover:text-red-400 hover:bg-red-950/40 transition-colors ml-1"
                  title="Remover anexo"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Live Recording Controls Bar OR Standard Text Input */}
        {isRecording ? (
          <div className="flex items-center justify-between gap-2 p-3 bg-rose-950/20 rounded-b-2xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-3 h-3 rounded-full bg-rose-500 animate-ping shrink-0" />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-mono font-semibold text-rose-200 truncate">
                  Gravando áudio... {formatTimer(recordingSec)}
                </p>
                <p className="text-[10px] font-mono text-rose-300/70 truncate">
                  Fale naturalmente com o GearOn
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => finishRecording('cancel')}
                className="p-2 rounded-xl border border-rose-500/40 bg-black/40 text-rose-300 hover:text-white hover:bg-rose-950/70 transition-colors"
                title="Cancelar gravação"
              >
                <Trash2 className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => finishRecording('attach')}
                className="flex items-center gap-1 px-2.5 py-2 rounded-xl border border-cyan-500/40 bg-cyan-950/60 text-cyan-200 hover:bg-cyan-900/70 text-xs font-mono transition-colors"
                title="Finalizar e anexar áudio"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span className="hidden sm:inline">Anexar</span>
              </button>

              <button
                type="button"
                onClick={() => finishRecording('send')}
                className={`flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-mono font-semibold transition-all ${colors.sendBtn}`}
                title="Enviar áudio imediatamente"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Enviar</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="relative flex items-end gap-2 p-2.5 sm:p-3">
            {/* Attachment Menu Button */}
            <div className="relative shrink-0" ref={menuRef}>
              <button
                type="button"
                onClick={() => {
                  cyberAudio.playTab();
                  setShowAttachMenu(!showAttachMenu);
                }}
                className={`p-2.5 rounded-xl border transition-all ${attachBtnClass}`}
                title="Anexar arquivos, Google Drive, câmera ou imagem"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              {showAttachMenu && (
                <div
                  className={`absolute bottom-full left-0 mb-2 w-52 rounded-2xl border p-1.5 shadow-2xl z-40 animate-fadeIn backdrop-blur-md ${colors.panelBg} ${colors.border}`}
                >
                  <div className="text-[10px] font-mono text-slate-400 px-2 py-1 uppercase tracking-wider font-semibold border-b border-white/10 mb-1">
                    Anexar para IA
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playClick();
                      setShowAttachMenu(false);
                      setIsDriveOpen(true);
                    }}
                    className="flex items-center gap-2.5 w-full p-2 rounded-xl text-xs font-mono text-slate-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <HardDrive className={`w-4 h-4 ${colors.accent}`} />
                    <span>Google Drive</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playClick();
                      setShowAttachMenu(false);
                      fileInputRef.current?.click();
                    }}
                    className="flex items-center gap-2.5 w-full p-2 rounded-xl text-xs font-mono text-slate-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <FileText className={`w-4 h-4 ${colors.accent}`} />
                    <span>Arquivos / PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playClick();
                      setShowAttachMenu(false);
                      imageInputRef.current?.click();
                    }}
                    className="flex items-center gap-2.5 w-full p-2 rounded-xl text-xs font-mono text-slate-200 hover:text-white hover:bg-white/10 transition-colors"
                  >
                    <ImageIcon className={`w-4 h-4 ${colors.accent}`} />
                    <span>Galeria / Imagem</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playClick();
                      setIsCameraOpen(true);
                      setShowAttachMenu(false);
                    }}
                    className="flex items-center gap-2.5 w-full p-2 rounded-xl text-xs font-mono text-slate-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <Camera className={`w-4 h-4 ${colors.accent} shrink-0`} />
                    <span className="flex flex-col items-start leading-tight">
                      <span>Modo Câmera</span>
                      <span className="text-[10px] text-slate-400">Ler caderno ou foto</span>
                    </span>
                  </button>
                </div>
              )}
            </div>

            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => {
                const nextVal = e.target.value;
                setInput(nextVal);
                if (inputError) setInputError(null);
                // Speculative pre-warm: keep model & search connections warm once user starts typing
                const trimmedNext = nextVal.trim();
                if (trimmedNext.length >= 3 && Date.now() - lastPrewarmAtRef.current >= 12_000) {
                  if (prewarmTimerRef.current) window.clearTimeout(prewarmTimerRef.current);
                  prewarmTimerRef.current = window.setTimeout(() => {
                    if (Date.now() - lastPrewarmAtRef.current < 12_000) return;
                    lastPrewarmAtRef.current = Date.now();
                    void fetch('/api/chat/prewarm', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ text: trimmedNext.slice(0, 120), useSearch }),
                    }).catch(() => {});
                  }, 220);
                }
              }}
              onFocus={() => {
                onInputFocus?.();
              }}
              onKeyDown={handleKeyDown}
              rows={2}
              placeholder={
                attachments.length > 0
                  ? 'Adicione uma pergunta sobre o anexo ou pressione Enviar...'
                  : 'Pergunte qualquer coisa ao GearOn...'
              }
              disabled={isLoading}
              className="w-full min-w-0 bg-transparent text-slate-100 placeholder:text-slate-400/80 text-[14px] sm:text-[15px] resize-none focus:outline-none min-h-[46px] sm:min-h-[52px] max-h-[110px] sm:max-h-[200px] py-1.5 sm:py-2 px-1 leading-relaxed font-normal"
            />

            {input.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setInput('');
                  if (textareaRef.current) textareaRef.current.style.height = 'auto';
                }}
                className="p-1.5 text-slate-400 hover:text-white transition-colors shrink-0"
                title="Limpar mensagem"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleMicButtonClick}
              disabled={isLoading}
              className={`relative p-2.5 rounded-xl border transition-all shrink-0 ${micBtnClass}`}
              title={
                micPermState === 'granted'
                  ? 'Microfone disponível — clique para gravar áudio'
                  : 'Clique para permitir e usar o microfone'
              }
            >
              <Mic className="w-4 h-4" />
              {micPermState === 'granted' && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />
              )}
            </button>

            {isLoading && onStopGeneration ? (
              <button
                type="button"
                onClick={() => {
                  cyberAudio.playClick();
                  onStopGeneration();
                }}
                className="p-2.5 rounded-xl flex items-center justify-center transition-all duration-200 shrink-0 bg-rose-500/20 border border-rose-400/70 text-rose-200 hover:bg-rose-500/35"
                title="Parar geração de resposta"
              >
                <Square className="w-4 h-4 fill-current" />
              </button>
            ) : input.trim().length > 0 || attachments.length > 0 || isKeyboardOpen ? (
              <button
                type="button"
                onClick={handleSend}
                disabled={(!input.trim() && attachments.length === 0) || isLoading}
                className={`p-2.5 rounded-xl flex items-center justify-center transition-all duration-200 shrink-0 ${
                  (input.trim() || attachments.length > 0) && !isLoading
                    ? `${colors.sendBtn} hover:scale-105 active:scale-95`
                    : 'bg-white/5 border border-white/10 text-slate-600 cursor-not-allowed'
                }`}
                title="Enviar mensagem"
              >
                {isLoading ? (
                  <Sparkles className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  cyberAudio.playVoice();
                  onOpenLiveVoice?.();
                }}
                disabled={isLoading}
                className={`p-2.5 rounded-xl flex items-center justify-center transition-all duration-200 shrink-0 hover:scale-105 active:scale-95 ${colors.sendBtn}`}
                title="Conversa em tempo real por voz"
              >
                <AudioLines className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      <div
        className={`${
          isKeyboardOpen ? 'hidden sm:flex' : 'flex'
        } items-center justify-between gap-2 mt-1 sm:mt-1.5 px-2 text-[9px] sm:text-[10px] font-mono min-w-0 ${colors.accentDim}`}
      >
        <span className="shrink-0">GEARON • NEXUSBYE</span>
        <span className="truncate text-right">DRIVE, ÁUDIO, GPS E PESQUISA PROFUNDA</span>
      </div>
    </div>
  );
};
