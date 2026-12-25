import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  Camera,
  X,
  RefreshCw,
  Check,
  QrCode,
  Crosshair,
  Flashlight,
  FlashlightOff,
  ExternalLink,
  ShieldCheck,
  ZoomIn,
} from 'lucide-react';
import { ThemeMode } from '../types/chat';
import { getThemeColors } from '../utils/themeStyles';
import { cyberAudio } from '../utils/audio';
import {
  decodeQrFromVideo,
  decodeQrFromDataUrl,
  describeQrKind,
  extractSafeHttpUrl,
} from '../utils/qrScanner';

interface CameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (dataUrl: string, base64: string, presetPrompt?: string, decodedQr?: string) => void;
  theme?: ThemeMode;
}

const QR_ANALYSIS_PROMPT =
  'Analise este QR Code, verifique se é seguro, explique o que foi checado e me envie o link direto dele (se for seguro).';

const CAMERA_MODES = [
  { id: 'attach', label: 'Só anexar', prompt: '' },
  { id: 'qr', label: 'Analisar QR', prompt: QR_ANALYSIS_PROMPT },
  {
    id: 'ocr',
    label: 'Ler texto',
    prompt: 'Transcreva todo o texto desta imagem de forma organizada e corrija pequenos erros de leitura se houver.',
  },
  {
    id: 'solve',
    label: 'Resolver exercício',
    prompt: 'Leia a questão ou exercício desta imagem e resolva passo a passo de forma clara e didática.',
  },
] as const;

type CaptureModeId = (typeof CAMERA_MODES)[number]['id'];

export const CameraModal: React.FC<CameraModalProps> = ({
  isOpen,
  onClose,
  onCapture,
  theme = 'cyber',
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const isScanningRef = useRef(false);

  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [capturedPreview, setCapturedPreview] = useState<string | null>(null);
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [captureMode, setCaptureMode] = useState<CaptureModeId>('attach');

  // Focus, Zoom & Torch controls
  const zoomApplyingRef = useRef(false);
  const pendingZoomRef = useRef<number | null>(null);
  const zoomRafRef = useRef<number | null>(null);
  const [focusReticle, setFocusReticle] = useState<{ x: number; y: number; active: boolean } | null>(null);
  const [focusStatus, setFocusStatus] = useState<'idle' | 'focusing' | 'locked'>('idle');
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number; hardware: boolean } | null>(null);
  const [zoomValue, setZoomValue] = useState(1);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  // QR detection state
  const [detectedQr, setDetectedQr] = useState<string | null>(null);
  const colors = getThemeColors(theme);

  const stopCamera = useCallback(() => {
    if (focusTimerRef.current) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
    if (zoomRafRef.current) {
      window.cancelAnimationFrame(zoomRafRef.current);
      zoomRafRef.current = null;
    }
    pendingZoomRef.current = null;
    zoomApplyingRef.current = false;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraReady(false);
    setZoomRange(null);
    setZoomValue(1);
    setTorchSupported(false);
    setTorchOn(false);
    setFocusReticle(null);
    setFocusStatus('idle');
  }, []);

  useEffect(() => {
    let cancelled = false;

    const initCamera = async () => {
      stopCamera();
      setErrorMsg(null);
      setIsCameraReady(false);
      setDetectedQr(null);
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error('Navegador não suporta acesso direto à câmera.');
        }

        let mediaStream: MediaStream;
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode,
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              advanced: [{ focusMode: 'continuous' } as any],
            },
            audio: false,
          });
        } catch {
          try {
            mediaStream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
              audio: false,
            });
          } catch {
            mediaStream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false,
            });
          }
        }

        if (cancelled) {
          mediaStream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = mediaStream;
        const track = mediaStream.getVideoTracks()[0];
        let hasHardwareZoom = false;
        if (track && typeof track.getCapabilities === 'function') {
          try {
            const caps: any = track.getCapabilities();
            if (caps?.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
              hasHardwareZoom = true;
              setZoomRange({
                min: caps.zoom.min,
                max: Math.min(caps.zoom.max, 5),
                step: Math.min(caps.zoom.step || 0.05, 0.05),
                hardware: true,
              });
              setZoomValue(caps.zoom.min || 1);
            }
            if (caps?.torch) {
              setTorchSupported(true);
            }
            if (Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')) {
              await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
            }
          } catch {
            // Optional hardware capabilities not available
          }
        }
        // Provide smooth digital zoom fallback so the slider is always crisp & available
        if (!hasHardwareZoom) {
          setZoomRange({ min: 1, max: 3, step: 0.05, hardware: false });
          setZoomValue(1);
        }

        if (videoRef.current) {
          videoRef.current.srcObject = mediaStream;
        }
      } catch (err: any) {
        if (!cancelled) {
          console.warn('Camera access error:', err);
          setErrorMsg('Não foi possível acessar a câmera. Você também pode anexar uma foto existente.');
        }
      }
    };

    if (isOpen) {
      initCamera();
    } else {
      stopCamera();
      setCapturedPreview(null);
      setDetectedQr(null);
      setCaptureMode('attach');
      setErrorMsg(null);
    }

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [isOpen, facingMode, stopCamera]);

  // Continuous lightweight QR scan while live camera is open
  useEffect(() => {
    if (!isOpen || !isCameraReady || capturedPreview || errorMsg) return;
    let active = true;

    const timer = window.setInterval(async () => {
      if (!active || isScanningRef.current) return;
      const video = videoRef.current;
      const scanCanvas = scanCanvasRef.current;
      if (!video || !scanCanvas) return;
      isScanningRef.current = true;
      try {
        const result = await decodeQrFromVideo(video, scanCanvas);
        if (active && result) {
          setDetectedQr((prev) => {
            if (prev !== result) cyberAudio.playClick();
            return result;
          });
        }
      } finally {
        isScanningRef.current = false;
      }
    }, 360);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isOpen, isCameraReady, capturedPreview, errorMsg]);

  // Decode QR from captured/gallery preview automatically
  useEffect(() => {
    if (!capturedPreview) return;
    let active = true;
    void decodeQrFromDataUrl(capturedPreview).then((res) => {
      if (!active) return;
      if (res) {
        setDetectedQr(res);
        setCaptureMode((prev) => (prev === 'attach' ? 'qr' : prev));
      }
    });
    return () => {
      active = false;
    };
  }, [capturedPreview]);

  const applyFocusAtPoint = async (clientX?: number, clientY?: number, rect?: DOMRect) => {
    const nx = rect && typeof clientX === 'number' ? Math.max(0.05, Math.min(0.95, (clientX - rect.left) / rect.width)) : 0.5;
    const ny = rect && typeof clientY === 'number' ? Math.max(0.05, Math.min(0.95, (clientY - rect.top) / rect.height)) : 0.5;

    cyberAudio.playClick();
    setFocusReticle({ x: nx * 100, y: ny * 100, active: true });
    setFocusStatus('focusing');

    const track = streamRef.current?.getVideoTracks()[0];
    if (track && typeof track.applyConstraints === 'function') {
      try {
        const caps: any = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};
        const focusModes: string[] = Array.isArray(caps?.focusMode) ? caps.focusMode : [];
        const advanced: any = {};
        if (caps?.pointsOfInterest) {
          advanced.pointsOfInterest = [{ x: nx, y: ny }];
        }
        if (focusModes.includes('single-shot')) {
          advanced.focusMode = 'single-shot';
        } else if (focusModes.includes('manual') && caps?.focusDistance) {
          advanced.focusMode = 'continuous';
        } else if (focusModes.includes('continuous')) {
          advanced.focusMode = 'continuous';
        }
        if (Object.keys(advanced).length > 0) {
          await track.applyConstraints({ advanced: [advanced] }).catch(() => {});
          // Re-enable continuous focus briefly after single-shot lock so movement stays crisp
          if (focusModes.includes('single-shot') && focusModes.includes('continuous')) {
            window.setTimeout(() => {
              track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
            }, 900);
          }
        }
      } catch {
        // Unsupported on this device — reticle feedback still runs smoothly
      }
    }

    if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      setFocusStatus('locked');
      focusTimerRef.current = window.setTimeout(() => {
        setFocusReticle(null);
        setFocusStatus('idle');
      }, 900);
    }, 380);
  };

  const handleVideoTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (capturedPreview || errorMsg || !isCameraReady) return;
    const rect = e.currentTarget.getBoundingClientRect();
    void applyFocusAtPoint(e.clientX, e.clientY, rect);
  };

  const flushHardwareZoom = useCallback(async () => {
    if (zoomApplyingRef.current) return;
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') {
      pendingZoomRef.current = null;
      return;
    }
    zoomApplyingRef.current = true;
    try {
      while (pendingZoomRef.current !== null) {
        const nextVal = pendingZoomRef.current;
        pendingZoomRef.current = null;
        await track.applyConstraints({ advanced: [{ zoom: nextVal } as any] }).catch(() => {});
      }
    } finally {
      zoomApplyingRef.current = false;
    }
  }, []);

  const handleZoomChange = (nextZoom: number) => {
    setZoomValue(nextZoom);
    if (!zoomRange?.hardware) return;
    pendingZoomRef.current = nextZoom;
    if (zoomRafRef.current === null) {
      zoomRafRef.current = window.requestAnimationFrame(() => {
        zoomRafRef.current = null;
        void flushHardwareZoom();
      });
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as any] });
      cyberAudio.playClick();
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const switchCamera = () => {
    cyberAudio.playClick();
    setFacingMode((prev) => (prev === 'user' ? 'environment' : 'user'));
  };

  const captureCurrentFrame = (): { dataUrl: string; base64: string } | null => {
    if (!videoRef.current || !canvasRef.current) return null;
    const video = videoRef.current;
    if (!video.videoWidth || !video.videoHeight) return null;
    const canvas = canvasRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // Match visual digital zoom crop when hardware zoom isn't active
    if (!zoomRange?.hardware && zoomValue > 1.01) {
      const cropW = canvas.width / zoomValue;
      const cropH = canvas.height / zoomValue;
      const sx = (canvas.width - cropW) / 2;
      const sy = (canvas.height - cropH) / 2;
      ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
    return { dataUrl, base64 };
  };

  const handleCapture = () => {
    const frame = captureCurrentFrame();
    if (!frame) return;
    cyberAudio.playClick();
    setCapturedPreview(frame.dataUrl);
  };

  const handleVerifyDetectedQrNow = () => {
    if (!detectedQr) return;
    cyberAudio.playClick();
    if (capturedPreview) {
      const base64 = capturedPreview.replace(/^data:[^;]+;base64,/, '');
      onCapture(capturedPreview, base64, QR_ANALYSIS_PROMPT, detectedQr);
    } else {
      const frame = captureCurrentFrame();
      if (!frame) return;
      onCapture(frame.dataUrl, frame.base64, QR_ANALYSIS_PROMPT, detectedQr);
    }
    setCaptureMode('attach');
    onClose();
  };

  const confirmCapture = () => {
    if (!capturedPreview) return;
    cyberAudio.playClick();
    const base64 = capturedPreview.replace(/^data:[^;]+;base64,/, '');
    const selectedPrompt = CAMERA_MODES.find((m) => m.id === captureMode)?.prompt || '';
    onCapture(capturedPreview, base64, selectedPrompt || undefined, detectedQr || undefined);
    setCaptureMode('attach');
    onClose();
  };

  const handleSystemPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setDetectedQr(null);
      setCapturedPreview(dataUrl);
      setErrorMsg(null);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const retake = () => {
    cyberAudio.playClick();
    setCapturedPreview(null);
    setDetectedQr(null);
    setCaptureMode('attach');
  };

  if (!isOpen) return null;

  const qrInfo = detectedQr ? describeQrKind(detectedQr) : null;
  const safeQrUrl = detectedQr ? extractSafeHttpUrl(detectedQr) : null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 bg-black/80 backdrop-blur-md animate-fadeIn"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg rounded-2xl border p-4 shadow-2xl flex flex-col ${colors.panelBg} ${colors.border}`}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-3">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className={`w-5 h-5 shrink-0 ${colors.accent}`} />
            <h3 className="font-['Space_Grotesk'] font-bold text-sm tracking-wide text-white truncate">
              CÂMERA // QR &amp; ANÁLISE VISUAL
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Viewport container */}
        <div
          onClick={handleVideoTap}
          className={`relative aspect-video w-full rounded-xl overflow-hidden bg-black flex items-center justify-center border border-white/10 ${
            !capturedPreview && !errorMsg && isCameraReady ? 'cursor-crosshair' : ''
          }`}
        >
          {errorMsg ? (
            <div className="p-4 text-center text-xs text-amber-300 font-mono">
              <p>{errorMsg}</p>
              <label className="inline-block mt-3 px-3 py-1.5 rounded-lg bg-white/10 border border-white/20 text-white cursor-pointer hover:bg-white/20 transition-colors">
                Tirar foto pelo celular
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handleSystemPhoto}
                />
              </label>
            </div>
          ) : capturedPreview ? (
            <img src={capturedPreview} alt="Captura" className="w-full h-full object-contain" />
          ) : (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                onLoadedMetadata={() => setIsCameraReady(true)}
                onCanPlay={() => setIsCameraReady(true)}
                style={
                  !zoomRange?.hardware && zoomValue > 1.01
                    ? { transform: `scale(${zoomValue})`, transformOrigin: 'center center' }
                    : undefined
                }
                className="w-full h-full object-cover will-change-transform transition-transform duration-75 ease-out"
              />
              {/* Framing + QR Guide Overlay */}
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                <div
                  className={`w-36 h-36 border-2 border-dashed rounded-xl transition-all duration-200 ${
                    detectedQr
                      ? 'border-emerald-400 scale-105 shadow-[0_0_24px_rgba(52,211,153,0.45)]'
                      : `${colors.borderStrong} opacity-45`
                  }`}
                />
                <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-black/55 backdrop-blur-sm text-[10px] font-mono text-white/80">
                  <span>{zoomRange ? `${zoomValue.toFixed(1)}x` : '1.0x'}</span>
                  <span className="opacity-40">•</span>
                  <span className={detectedQr ? 'text-emerald-300' : 'text-white/75'}>
                    {detectedQr ? 'QR DETECTADO' : 'TOQUE P/ FOCAR'}
                  </span>
                </div>
                {focusStatus !== 'idle' && (
                  <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/60 text-[10px] font-mono text-cyan-300">
                    {focusStatus === 'focusing' ? 'FOCANDO...' : 'FOCO OK'}
                  </div>
                )}
              </div>

              {/* Animated Tap-to-Focus Reticle */}
              {focusReticle && (
                <div
                  className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2 transition-all duration-200"
                  style={{ left: `${focusReticle.x}%`, top: `${focusReticle.y}%` }}
                >
                  <div
                    className={`w-14 h-14 rounded-lg border-2 ${
                      focusStatus === 'locked'
                        ? 'border-emerald-400 scale-90 shadow-[0_0_14px_rgba(52,211,153,0.65)]'
                        : 'border-amber-300 scale-110'
                    } transition-all duration-200`}
                  />
                </div>
              )}
            </>
          )}

          <canvas ref={canvasRef} className="hidden" />
          <canvas ref={scanCanvasRef} className="hidden" />
        </div>

        {/* Smooth Zoom slider (hardware or digital fallback) */}
        {!capturedPreview && !errorMsg && zoomRange && (
          <div className="flex items-center gap-2.5 pt-2.5 px-1 select-none">
            <ZoomIn className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              type="range"
              min={zoomRange.min}
              max={zoomRange.max}
              step={zoomRange.step}
              value={zoomValue}
              onInput={(e) => handleZoomChange(parseFloat((e.target as HTMLInputElement).value))}
              onChange={(e) => handleZoomChange(parseFloat(e.target.value))}
              className="flex-1 h-2 rounded-full bg-white/15 accent-cyan-400 cursor-pointer touch-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-cyan-300 [&::-webkit-slider-thumb]:shadow-[0_0_10px_rgba(34,211,238,0.65)]"
              aria-label="Zoom da câmera"
            />
            <span className="text-[11px] font-mono text-slate-200 w-10 text-right tabular-nums">
              {zoomValue.toFixed(1)}x
            </span>
          </div>
        )}

        {/* Detected QR Banner */}
        {detectedQr && qrInfo && (
          <div
            className={`mt-2.5 rounded-xl border p-2.5 text-xs flex flex-col gap-2 ${
              qrInfo.kind === 'risky'
                ? 'bg-red-500/15 border-red-400/50 text-red-100'
                : 'bg-emerald-500/12 border-emerald-400/40 text-emerald-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold">
                <QrCode className="w-3.5 h-3.5 shrink-0" />
                <span>{qrInfo.label}</span>
              </div>
              {safeQrUrl && (
                <a
                  href={safeQrUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-1 text-[10px] font-mono text-cyan-300 hover:underline shrink-0"
                >
                  Abrir link
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <p className="text-[11px] font-mono break-all line-clamp-2 opacity-90">{detectedQr}</p>
            <button
              type="button"
              onClick={handleVerifyDetectedQrNow}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-100 text-[11px] font-mono font-bold transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Verificar segurança com o Nexus
            </button>
          </div>
        )}

        {/* Quick mode chips when photo is ready */}
        {capturedPreview && (
          <div className="flex flex-wrap items-center gap-1.5 pt-3 text-[11px] font-mono">
            {CAMERA_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  cyberAudio.playClick();
                  setCaptureMode(m.id);
                }}
                className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                  captureMode === m.id
                    ? colors.badgeBg
                    : 'bg-black/30 border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}

        {/* Action controls */}
        <div className="flex items-center justify-between gap-2 pt-3 mt-1">
          {capturedPreview ? (
            <>
              <button
                type="button"
                onClick={retake}
                className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-mono transition-colors cursor-pointer"
              >
                Tirar outra
              </button>
              <button
                type="button"
                onClick={confirmCapture}
                className={`flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${colors.sendBtn}`}
              >
                <Check className="w-4 h-4" />
                Usar Foto
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={switchCamera}
                  disabled={Boolean(errorMsg)}
                  className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 transition-colors disabled:opacity-40 cursor-pointer"
                  title="Trocar câmera"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void applyFocusAtPoint()}
                  disabled={!isCameraReady || Boolean(errorMsg)}
                  className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-300 transition-colors disabled:opacity-40 cursor-pointer"
                  title="Refocar câmera"
                >
                  <Crosshair className="w-4 h-4" />
                </button>
                {torchSupported && (
                  <button
                    type="button"
                    onClick={() => void toggleTorch()}
                    className={`p-2.5 rounded-xl border transition-colors cursor-pointer ${
                      torchOn
                        ? 'bg-amber-400/25 border-amber-300/60 text-amber-200'
                        : 'bg-white/10 border-transparent hover:bg-white/20 text-slate-300'
                    }`}
                    title={torchOn ? 'Desligar lanterna' : 'Ligar lanterna'}
                  >
                    {torchOn ? <Flashlight className="w-4 h-4" /> : <FlashlightOff className="w-4 h-4" />}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={handleCapture}
                disabled={!isCameraReady || Boolean(errorMsg)}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-mono font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${colors.sendBtn}`}
              >
                <Camera className="w-4 h-4" />
                Capturar
              </button>

              <label
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-mono text-slate-200 cursor-pointer transition-colors"
                title="Abrir câmera nativa do celular ou escolher foto"
              >
                Celular
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handleSystemPhoto}
                />
              </label>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
