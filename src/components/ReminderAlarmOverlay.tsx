import React, { useEffect, useState } from 'react';
import { BellOff, BellRing, Check, Clock, Repeat, TimerReset, Volume2, VolumeX } from 'lucide-react';
import { AiVoiceId, Reminder, ThemeMode } from '../types/chat';
import { CyberGearLogo } from './CyberGearLogo';
import { getVoiceMeta } from '../utils/browserTts';
import { formatReminderDue, formatReminderRepeat } from '../utils/reminders';

interface ReminderAlarmOverlayProps {
  reminder: Reminder | null;
  queueCount: number;
  theme: ThemeMode;
  voiceName: AiVoiceId;
  isSpeaking: boolean;
  isMuted: boolean;
  onDismiss: () => void;
  onComplete: () => void;
  onSnooze: (minutes: number) => void;
  onReplayVoice: () => void;
  onToggleMute: () => void;
}

const ALARM_THEMES: Record<
  ThemeMode,
  {
    bg: string;
    ring: string;
    ringGlow: string;
    clock: string;
    accentText: string;
    bar: string;
    chip: string;
    dismissBtn: string;
    completeBtn: string;
    badge: string;
    divider: string;
  }
> = {
  simple: {
    bg: 'bg-[radial-gradient(ellipse_85%_60%_at_50%_12%,rgba(226,232,240,0.14),rgba(10,12,16,0.97)_58%,#06080b_100%)]',
    ring: 'border-slate-300/40',
    ringGlow: 'bg-slate-200/10',
    clock: 'text-white',
    accentText: 'text-slate-200',
    bar: 'bg-slate-200',
    chip: 'border-white/15 bg-white/[0.06] hover:bg-white/[0.14] text-slate-100',
    dismissBtn: 'bg-rose-600 hover:bg-rose-500 text-white shadow-[0_0_32px_rgba(225,29,72,0.45)] border-rose-300/50',
    completeBtn: 'bg-emerald-600/85 hover:bg-emerald-500 text-white border-emerald-300/50',
    badge: 'border-white/20 bg-white/[0.08] text-slate-200',
    divider: 'via-white/25',
  },
  cyber: {
    bg: 'bg-[radial-gradient(ellipse_85%_60%_at_50%_12%,rgba(6,182,212,0.28),rgba(2,10,24,0.96)_58%,#01040a_100%)]',
    ring: 'border-cyan-400/55',
    ringGlow: 'bg-cyan-400/18',
    clock: 'text-cyan-50 drop-shadow-[0_0_24px_rgba(34,211,238,0.45)]',
    accentText: 'text-cyan-300',
    bar: 'bg-cyan-300',
    chip: 'border-cyan-400/30 bg-cyan-950/45 hover:bg-cyan-900/60 text-cyan-100',
    dismissBtn: 'bg-gradient-to-r from-rose-600 to-red-500 hover:from-rose-500 hover:to-red-400 text-white shadow-[0_0_36px_rgba(244,63,94,0.5)] border-rose-300/60',
    completeBtn: 'bg-emerald-600/80 hover:bg-emerald-500 text-white shadow-[0_0_20px_rgba(16,185,129,0.3)] border-emerald-300/50',
    badge: 'border-cyan-400/40 bg-cyan-950/60 text-cyan-200',
    divider: 'via-cyan-300/55',
  },
  nebula: {
    bg: 'bg-[radial-gradient(ellipse_85%_60%_at_50%_12%,rgba(192,132,252,0.28),rgba(20,8,40,0.96)_55%,#07020f_100%)]',
    ring: 'border-fuchsia-400/55',
    ringGlow: 'bg-fuchsia-400/18',
    clock: 'text-fuchsia-50 drop-shadow-[0_0_24px_rgba(232,121,249,0.42)]',
    accentText: 'text-fuchsia-300',
    bar: 'bg-gradient-to-t from-violet-400 to-fuchsia-200',
    chip: 'border-fuchsia-400/30 bg-violet-950/50 hover:bg-fuchsia-900/55 text-fuchsia-100',
    dismissBtn: 'bg-gradient-to-r from-rose-600 to-pink-500 hover:from-rose-500 hover:to-pink-400 text-white shadow-[0_0_36px_rgba(244,63,94,0.5)] border-pink-300/60',
    completeBtn: 'bg-emerald-600/80 hover:bg-emerald-500 text-white shadow-[0_0_20px_rgba(16,185,129,0.3)] border-emerald-300/50',
    badge: 'border-fuchsia-400/40 bg-violet-950/65 text-fuchsia-200',
    divider: 'via-fuchsia-300/60',
  },
  ultron: {
    bg: 'bg-[radial-gradient(ellipse_85%_60%_at_50%_12%,rgba(220,38,38,0.32),rgba(18,3,6,0.97)_56%,#050102_100%)]',
    ring: 'border-red-500/60',
    ringGlow: 'bg-red-500/20',
    clock: 'text-rose-50 drop-shadow-[0_0_24px_rgba(239,68,68,0.52)]',
    accentText: 'text-red-400',
    bar: 'bg-gradient-to-t from-red-600 to-rose-300',
    chip: 'border-red-500/35 bg-red-950/50 hover:bg-red-900/65 text-rose-100',
    dismissBtn: 'bg-gradient-to-r from-red-600 via-rose-600 to-red-700 hover:from-red-500 hover:to-red-600 text-white shadow-[0_0_40px_rgba(239,68,68,0.6)] border-red-300/70',
    completeBtn: 'bg-emerald-700/80 hover:bg-emerald-600 text-white border-emerald-400/50',
    badge: 'border-red-500/45 bg-red-950/70 text-red-200',
    divider: 'via-red-500/75',
  },
};

export const ReminderAlarmOverlay: React.FC<ReminderAlarmOverlayProps> = ({
  reminder,
  queueCount,
  theme,
  voiceName,
  isSpeaking,
  isMuted,
  onDismiss,
  onComplete,
  onSnooze,
  onReplayVoice,
  onToggleMute,
}) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!reminder) return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [reminder]);

  if (!reminder) return null;

  const t = ALARM_THEMES[theme] || ALARM_THEMES.cyber;
  const voiceMeta = getVoiceMeta(voiceName);
  const timeText = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const dateText = now.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const isTestAlarm = reminder.id === 'test-preview';

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={`Alarme de lembrete: ${reminder.title}`}
      className={`fixed inset-0 z-[90] flex flex-col items-center justify-between px-5 py-7 sm:py-10 backdrop-blur-2xl animate-fadeIn select-none overflow-y-auto ${t.bg}`}
    >
      {/* Ambient top hairline */}
      <div className={`pointer-events-none fixed top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent ${t.divider} to-transparent`} />

      {/* Header status bar */}
      <div className="w-full max-w-md flex items-center justify-between gap-2 shrink-0">
        <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-mono uppercase tracking-wider font-semibold ${t.badge}`}>
          <BellRing className="w-3.5 h-3.5 animate-pulse" />
          <span>{isTestAlarm ? 'Teste de alarme' : 'Alarme Nexus'}</span>
          {queueCount > 1 && <span className="opacity-75">· +{queueCount - 1}</span>}
        </span>

        <button
          type="button"
          onClick={onToggleMute}
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-mono transition-colors cursor-pointer ${t.chip}`}
          title={isMuted ? 'Reativar toque' : 'Silenciar toque'}
        >
          {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          <span>{isMuted ? 'Mudo' : 'Tocando'}</span>
        </button>
      </div>

      {/* Center phone-alarm visual: clock + pulsing Nexus core + title */}
      <div className="w-full max-w-md flex flex-col items-center text-center my-auto py-6 gap-5">
        <div className="space-y-1">
          <p className={`font-['Space_Grotesk'] text-6xl sm:text-7xl font-bold tracking-tight tabular-nums leading-none ${t.clock}`}>
            {timeText}
          </p>
          <p className="text-xs sm:text-sm font-mono capitalize text-slate-300/90">
            {dateText}
          </p>
        </div>

        {/* Concentric pulsing rings around spinning Nexus gear */}
        <div className="relative flex items-center justify-center w-36 h-36 sm:w-44 sm:h-44 my-1">
          <div className={`absolute inset-0 rounded-full blur-2xl pointer-events-none ${t.ringGlow}`} />
          {!isMuted && (
            <>
              <span
                className={`absolute inset-3 rounded-full border-2 pointer-events-none animate-nexus-alarm-ring ${t.ring}`}
              />
              <span
                className={`absolute inset-3 rounded-full border pointer-events-none animate-nexus-alarm-ring ${t.ring}`}
                style={{ animationDelay: '0.7s' }}
              />
              <span
                className={`absolute inset-3 rounded-full border pointer-events-none animate-nexus-alarm-ring ${t.ring}`}
                style={{ animationDelay: '1.4s' }}
              />
            </>
          )}
          <div className="relative z-10 p-3 rounded-full bg-black/50 border border-white/15 shadow-2xl">
            <CyberGearLogo size={68} glow spinning theme={theme} />
          </div>
        </div>

        {/* Reminder details */}
        <div className="w-full space-y-2 px-1">
          <h2 className="font-['Space_Grotesk'] text-2xl sm:text-3xl font-bold text-white leading-snug break-words">
            {reminder.title}
          </h2>
          {reminder.notes && (
            <p className="text-sm font-mono text-slate-300/90 break-words leading-relaxed">
              {reminder.notes}
            </p>
          )}
          <div className="flex items-center justify-center gap-2 flex-wrap pt-1 text-[11px] font-mono text-slate-400">
            {reminder.dueAt && (
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                <span>{formatReminderDue(reminder.dueAt)}</span>
              </span>
            )}
            {formatReminderRepeat(reminder.repeat) && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-slate-200">
                  <Repeat className="w-3 h-3" />
                  <span>{formatReminderRepeat(reminder.repeat)}</span>
                </span>
              </>
            )}
            <span>·</span>
            <span className={t.accentText}>
              Voz: {voiceMeta.label}
            </span>
          </div>
        </div>

        {/* Live audio wave + replay voice trigger */}
        <div className="flex flex-col items-center gap-2.5">
          <div className="flex items-end justify-center gap-1 h-6" aria-hidden="true">
            {[0, 0.14, 0.28, 0.42, 0.18, 0.34, 0.08].map((delay, idx) => (
              <span
                key={idx}
                className={`w-1 rounded-full ${t.bar} ${
                  isMuted && !isSpeaking ? 'h-1.5 opacity-30' : 'h-full animate-nexus-alarm-bar'
                }`}
                style={{
                  animationDelay: `${delay}s`,
                  animationDuration: isSpeaking ? '0.62s' : '0.95s',
                }}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={onReplayVoice}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-mono transition-all active:scale-95 cursor-pointer ${t.chip}`}
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span>{isSpeaking ? 'Falando lembrete...' : 'Ouvir agora'}</span>
          </button>
        </div>
      </div>

      {/* Bottom phone-alarm action deck */}
      <div className="w-full max-w-md space-y-3.5 shrink-0 pb-1">
        {/* Snooze quick options */}
        <div className="space-y-1.5">
          <p className="text-[10px] font-mono uppercase tracking-wider text-center text-slate-400">
            Adiar alarme
          </p>
          <div className="grid grid-cols-3 gap-2">
            {[5, 10, 30].map((min) => (
              <button
                key={min}
                type="button"
                onClick={() => onSnooze(min)}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-2xl border text-xs font-mono font-semibold transition-all active:scale-95 cursor-pointer ${t.chip}`}
              >
                <TimerReset className="w-3.5 h-3.5" />
                <span>+{min} min</span>
              </button>
            ))}
          </div>
        </div>

        {/* Main tactile buttons: Complete & Dismiss */}
        <div className="grid grid-cols-2 gap-2.5">
          {!isTestAlarm && (
            <button
              type="button"
              onClick={onComplete}
              className={`flex items-center justify-center gap-2 py-3.5 px-4 rounded-2xl border font-['Space_Grotesk'] font-bold text-sm transition-all active:scale-95 cursor-pointer ${t.completeBtn}`}
            >
              <Check className="w-5 h-5 stroke-[2.5]" />
              <span>Concluir</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            className={`flex items-center justify-center gap-2 py-3.5 px-4 rounded-2xl border font-['Space_Grotesk'] font-bold text-sm transition-all active:scale-95 cursor-pointer ${
              isTestAlarm ? 'col-span-2' : ''
            } ${t.dismissBtn}`}
          >
            <BellOff className="w-5 h-5" />
            <span>Desligar</span>
          </button>
        </div>
      </div>
    </div>
  );
};
