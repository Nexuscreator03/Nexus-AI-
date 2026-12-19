import React, { useEffect, useState } from 'react';
import {
  X,
  Bell,
  BellRing,
  Plus,
  Check,
  Trash2,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Sparkles,
  Volume2,
  VolumeX,
  Smartphone,
  TimerReset,
  RefreshCw,
  ExternalLink,
  Copy,
  Play,
  Pause,
  RotateCcw,
  Timer,
  Repeat,
  Music2,
  Cloud,
} from 'lucide-react';
import { AiVoiceId, Reminder, ReminderRepeat, ThemeMode } from '../types/chat';
import { getThemeColors } from '../utils/themeStyles';
import { cyberAudio } from '../utils/audio';
import {
  REMINDER_REPEAT_OPTIONS,
  downloadReminderIcs,
  formatReminderDue,
  formatReminderRepeat,
} from '../utils/reminders';
import {
  ALARM_TONE_OPTIONS,
  AlarmToneId,
  ReminderAlertPrefs,
  getNotificationPermissionState,
  isEmbeddedPreview,
  loadReminderAlertPrefs,
  playReminderSoundAndVoice,
  requestReminderNotificationPermission,
  saveReminderAlertPrefs,
  showMobileReminderNotification,
  speakReminderAlert,
} from '../utils/reminderAlerts';
import { unlockAudioContextSync } from '../utils/browserTts';
import {
  getCurrentPushSubscription,
  getServerPushStatus,
  isWebPushSupported,
  sendServerTestPush,
  subscribeToWebPush,
  syncRemindersWithPushServer,
  unsubscribeFromWebPush,
} from '../utils/webPush';

export interface FocusSessionState {
  running: boolean;
  mode: 'focus' | 'break';
  totalSec: number;
  remainingSec: number;
  reminderId: string | null;
}

interface RemindersModalProps {
  isOpen: boolean;
  onClose: () => void;
  reminders: Reminder[];
  onAddReminder: (input: { title: string; dueAt?: number | null; notes?: string; repeat?: ReminderRepeat }) => void;
  onToggleReminder: (id: string) => void;
  onSnoozeReminder?: (id: string, minutes?: number) => void;
  onDeleteReminder: (id: string) => void;
  onClearCompleted: () => void;
  theme: ThemeMode;
  isSynced: boolean;
  voiceName?: AiVoiceId;
  focusSession?: FocusSessionState;
  onFocusAction?: (patch: Partial<FocusSessionState>) => void;
  onTestAlarm?: () => void;
}

function toDatetimeLocalValue(ms: number): string {
  const dt = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export const RemindersModal: React.FC<RemindersModalProps> = ({
  isOpen,
  onClose,
  reminders,
  onAddReminder,
  onToggleReminder,
  onSnoozeReminder,
  onDeleteReminder,
  onClearCompleted,
  theme,
  isSynced,
  voiceName = 'Kore',
  focusSession,
  onFocusAction,
  onTestAlarm,
}) => {
  const [title, setTitle] = useState('');
  const [dueLocal, setDueLocal] = useState('');
  const [notes, setNotes] = useState('');
  const [repeat, setRepeat] = useState<ReminderRepeat>('none');
  const [filter, setFilter] = useState<'pending' | 'completed' | 'all'>('pending');
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermissionState()
  );
  const [isEmbedded] = useState<boolean>(() => isEmbeddedPreview());
  const [linkCopied, setLinkCopied] = useState(false);
  const [alertPrefs, setAlertPrefs] = useState<ReminderAlertPrefs>(() => loadReminderAlertPrefs());
  const [testSentMsg, setTestSentMsg] = useState<string | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushScheduledCount, setPushScheduledCount] = useState<number>(0);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushSupported] = useState<boolean>(() => isWebPushSupported());

  const refreshPushState = async () => {
    if (!pushSupported) return;
    const browserSub = await getCurrentPushSubscription();
    if (!browserSub) {
      setPushSubscribed(false);
      setPushScheduledCount(0);
      return;
    }
    let server = await getServerPushStatus();
    if (server && !server.subscribed) {
      await syncRemindersWithPushServer(reminders);
      server = await getServerPushStatus();
    }
    setPushSubscribed(Boolean(server?.subscribed ?? browserSub));
    setPushScheduledCount(server?.scheduledReminders || 0);
  };

  useEffect(() => {
    if (!isOpen) return;
    const syncPerm = () => {
      setNotifPerm(getNotificationPermissionState());
      void refreshPushState();
    };
    syncPerm();

    window.addEventListener('focus', syncPerm);
    document.addEventListener('visibilitychange', syncPerm);

    let permStatus: PermissionStatus | null = null;
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((status) => {
          permStatus = status;
          status.onchange = syncPerm;
        })
        .catch(() => {});
    }

    return () => {
      window.removeEventListener('focus', syncPerm);
      document.removeEventListener('visibilitychange', syncPerm);
      if (permStatus) permStatus.onchange = null;
    };
  }, [isOpen]);

  const colors = getThemeColors(theme);

  if (!isOpen) return null;

  const now = Date.now();
  const pendingCount = reminders.filter((r) => !r.completed).length;
  const completedCount = reminders.filter((r) => r.completed).length;
  const overdueCount = reminders.filter((r) => !r.completed && r.dueAt && r.dueAt <= now).length;

  const filtered = reminders
    .filter((r) => {
      if (filter === 'pending') return !r.completed;
      if (filter === 'completed') return r.completed;
      return true;
    })
    .slice()
    .sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      const aDue = a.dueAt ?? Number.MAX_SAFE_INTEGER;
      const bDue = b.dueAt ?? Number.MAX_SAFE_INTEGER;
      if (aDue !== bDue) return aDue - bDue;
      return b.createdAt - a.createdAt;
    });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) return;

    let dueAt: number | null = null;
    if (dueLocal) {
      const parsed = new Date(dueLocal).getTime();
      if (!Number.isNaN(parsed)) {
        dueAt = parsed;
      }
    }

    cyberAudio.playLike();
    onAddReminder({
      title: cleanTitle.slice(0, 200),
      dueAt,
      notes: notes.trim() ? notes.trim().slice(0, 500) : undefined,
      repeat,
    });
    setTitle('');
    setDueLocal('');
    setNotes('');
    setRepeat('none');
    setFilter('pending');
  };

  const handleUpdateAlertPrefs = (patch: Partial<ReminderAlertPrefs>) => {
    setAlertPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveReminderAlertPrefs(next);
      return next;
    });
  };

  const handleEnableBrowserNotifs = async () => {
    cyberAudio.playClick();
    const res = await requestReminderNotificationPermission();
    setNotifPerm(res);
    if (res === 'granted') {
      cyberAudio.playReminderChime(true);
    } else if (res === 'denied') {
      setTestSentMsg(
        isEmbedded
          ? 'Nesta visualização incorporada o navegador bloqueia notificações. Abra o app em uma aba própria.'
          : 'Permissão bloqueada nas configurações do navegador. Veja o passo abaixo para liberar.'
      );
      window.setTimeout(() => setTestSentMsg(null), 5000);
    }
  };

  const handleRecheckPermission = () => {
    cyberAudio.playClick();
    const current = getNotificationPermissionState();
    setNotifPerm(current);
    if (current === 'granted') {
      cyberAudio.playReminderChime(true);
      setTestSentMsg('Notificações liberadas com sucesso!');
    } else if (current === 'default') {
      setTestSentMsg('Pronto! Agora toque em "Ativar notificações".');
    } else {
      setTestSentMsg(
        isEmbedded
          ? 'Ainda bloqueado nesta aba incorporada. Abra o link em uma aba própria.'
          : 'Ainda bloqueado. Libere nas configurações de site do navegador e tente novamente.'
      );
    }
    window.setTimeout(() => setTestSentMsg(null), 4000);
  };

  const handleCopyAppLink = async () => {
    cyberAudio.playClick();
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {}
  };

  const handleTestAlert = async () => {
    // Unlock both audio engines synchronously inside the tap gesture
    cyberAudio.unlock();
    unlockAudioContextSync();

    const demoReminder = {
      id: 'test-preview',
      title: 'Teste de alarme do Nexus AI',
      notes: 'Toque corrente e voz personalizada funcionando!',
    };

    if (onTestAlarm) {
      onTestAlarm();
    } else {
      playReminderSoundAndVoice(demoReminder, {
        sound: alertPrefs.soundEnabled,
        voice: alertPrefs.voiceEnabled,
        voiceName,
        forceSound: true,
      });
    }

    let perm = getNotificationPermissionState();
    setNotifPerm(perm);
    if (perm === 'default') {
      perm = await requestReminderNotificationPermission();
      setNotifPerm(perm);
    }

    if (perm === 'granted') {
      const shown = await showMobileReminderNotification(demoReminder);
      setTestSentMsg(
        shown
          ? 'Alarme iniciado e notificação enviada!'
          : 'Alarme iniciado! Permita notificações do app no celular.'
      );
    } else if (perm === 'denied') {
      setTestSentMsg('Alarme iniciado no app! Para notificação fora do app, libere no navegador.');
    } else {
      setTestSentMsg('Alarme iniciado! Ative notificações para receber fora do app.');
    }
    window.setTimeout(() => setTestSentMsg(null), 4000);
  };

  const setQuickTime = (offsetMinutes?: number, tomorrow9am?: boolean) => {
    cyberAudio.playClick();
    if (tomorrow9am) {
      const dt = new Date();
      dt.setDate(dt.getDate() + 1);
      dt.setHours(9, 0, 0, 0);
      setDueLocal(toDatetimeLocalValue(dt.getTime()));
      return;
    }
    if (offsetMinutes) {
      setDueLocal(toDatetimeLocalValue(Date.now() + offsetMinutes * 60_000));
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-lg max-h-[88vh] overflow-y-auto scrollbar-thin rounded-2xl border p-5 space-y-4 shadow-2xl ${colors.panelBg} ${colors.borderStrong}`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-3 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-2 rounded-xl border ${colors.badgeBg} relative`}>
              {overdueCount > 0 ? <BellRing className="w-5 h-5 animate-pulse" /> : <Bell className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-['Space_Grotesk'] font-bold text-base text-white truncate">
                  Lembretes & Tarefas
                </h3>
                {isSynced && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 shrink-0">
                    Na conta
                  </span>
                )}
              </div>
              <p className="text-[11px] font-mono text-slate-400 truncate">
                {pendingCount === 0
                  ? 'Nenhum lembrete pendente'
                  : `${pendingCount} pendente${pendingCount > 1 ? 's' : ''}${
                      overdueCount > 0 ? ` · ${overdueCount} no horário` : ''
                    }`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
            title="Fechar lembretes"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Quick Add Form (top position for fast creation) */}
        <form onSubmit={handleSubmit} className="p-3 rounded-xl bg-black/35 border border-white/10 space-y-2.5">
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 uppercase tracking-wider">
            <span className="flex items-center gap-1.5">
              <Sparkles className={`w-3 h-3 ${colors.accent}`} />
              <span>Novo lembrete</span>
            </span>
            <span className="normal-case text-slate-500">Você também pode pedir no chat!</span>
          </div>

          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            placeholder="Ex: Estudar TypeScript, Pagar conta, Reunião..."
            className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-white/40"
          />

          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            <span className="text-slate-500 mr-0.5">Atalhos:</span>
            <button
              type="button"
              onClick={() => setQuickTime(15)}
              className="px-2 py-0.5 rounded-md border border-white/10 bg-black/40 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            >
              +15 min
            </button>
            <button
              type="button"
              onClick={() => setQuickTime(60)}
              className="px-2 py-0.5 rounded-md border border-white/10 bg-black/40 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            >
              +1 hora
            </button>
            <button
              type="button"
              onClick={() => setQuickTime(undefined, true)}
              className="px-2 py-0.5 rounded-md border border-white/10 bg-black/40 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
            >
              Amanhã 9h
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="relative">
              <CalendarClock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="datetime-local"
                value={dueLocal}
                onChange={(e) => setDueLocal(e.target.value)}
                className="w-full pl-8 pr-2 py-1.5 rounded-lg bg-black/50 border border-white/15 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-white/40"
                title="Data e hora opcional"
              />
            </div>

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={200}
              placeholder="Nota curta (opcional)..."
              className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/15 text-[11px] font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-white/40"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono">
              <span className="inline-flex items-center gap-1 text-slate-400 mr-0.5">
                <Repeat className="w-3 h-3" />
                <span>Repetir:</span>
              </span>
              {REMINDER_REPEAT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    cyberAudio.playClick();
                    setRepeat(opt.id);
                  }}
                  className={`px-2 py-0.5 rounded-md border transition-colors cursor-pointer ${
                    repeat === opt.id
                      ? colors.badgeBg
                      : 'bg-black/40 border-white/10 text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.short}
                </button>
              ))}
            </div>

            <button
              type="submit"
              disabled={!title.trim()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border text-xs font-mono font-semibold transition-all disabled:opacity-40 cursor-pointer ${colors.badgeBg}`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Adicionar</span>
            </button>
          </div>
        </form>

        {/* Mobile Notification & Audible Alert Settings */}
        <div className="p-3 rounded-xl bg-black/35 border border-white/10 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-300 font-semibold">
              <Smartphone className={`w-3.5 h-3.5 ${colors.accent}`} />
              <span>Alertas com som &amp; voz no celular</span>
            </span>

            {notifPerm === 'granted' ? (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-950/60 border border-emerald-500/40 text-emerald-300">
                Notificações ativas
              </span>
            ) : notifPerm === 'default' ? (
              <button
                type="button"
                onClick={handleEnableBrowserNotifs}
                className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono font-semibold transition-colors cursor-pointer ${colors.badgeBg}`}
              >
                Ativar notificações
              </button>
            ) : notifPerm === 'denied' ? (
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-rose-950/60 border border-rose-500/40 text-rose-300">
                  {isEmbedded ? 'Bloqueado nesta prévia' : 'Bloqueado no navegador'}
                </span>
                <button
                  type="button"
                  onClick={handleRecheckPermission}
                  className="p-1 rounded-md border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 transition-colors cursor-pointer"
                  title="Verificar permissão novamente"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <span className="text-[10px] font-mono text-slate-500">Som e voz no app</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            <button
              type="button"
              onClick={() => {
                const next = !alertPrefs.soundEnabled;
                handleUpdateAlertPrefs({ soundEnabled: next });
                if (next) cyberAudio.playReminderChime(true);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                alertPrefs.soundEnabled
                  ? colors.badgeBg
                  : 'bg-black/30 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              {alertPrefs.soundEnabled ? <BellRing className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
              <span>Som: {alertPrefs.soundEnabled ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !alertPrefs.voiceEnabled;
                cyberAudio.playToggle(next);
                handleUpdateAlertPrefs({ voiceEnabled: next });
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                alertPrefs.voiceEnabled
                  ? colors.badgeBg
                  : 'bg-black/30 border-white/10 text-slate-400 hover:text-white'
              }`}
            >
              <Volume2 className="w-3 h-3" />
              <span>Ler em voz alta: {alertPrefs.voiceEnabled ? 'ON' : 'OFF'}</span>
            </button>

            <button
              type="button"
              onClick={handleTestAlert}
              className="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 transition-colors cursor-pointer"
              title="Abrir tela de alarme com toque e voz"
            >
              <Volume2 className="w-3 h-3" />
              <span>Testar alerta</span>
            </button>
          </div>

          {/* Ringtone picker & independent alarm volume */}
          <div className="pt-2 border-t border-white/10 space-y-2">
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
              <span className="inline-flex items-center gap-1.5 uppercase tracking-wider">
                <Music2 className={`w-3 h-3 ${colors.accent}`} />
                <span>Toque do alarme</span>
              </span>
              <span className="tabular-nums text-slate-200">
                Volume: {alertPrefs.alarmVolume}%
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono">
              {ALARM_TONE_OPTIONS.map((opt) => {
                const selected = alertPrefs.alarmTone === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      handleUpdateAlertPrefs({ alarmTone: opt.id as AlarmToneId });
                      cyberAudio.previewAlarmTone(opt.id, alertPrefs.alarmVolume);
                    }}
                    className={`px-2 py-1.5 rounded-lg border text-left transition-all cursor-pointer ${
                      selected
                        ? colors.badgeBg
                        : 'bg-black/30 border-white/10 text-slate-300 hover:bg-white/[0.08] hover:text-white'
                    }`}
                    title={`Ouvir toque ${opt.label}`}
                  >
                    <p className="font-semibold leading-tight">{opt.label}</p>
                    <p className="text-[9px] opacity-75 truncate">{opt.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <VolumeX className="w-3 h-3 text-slate-500 shrink-0" />
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={alertPrefs.alarmVolume}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  handleUpdateAlertPrefs({ alarmVolume: val });
                  cyberAudio.setAlarmVolume(val);
                }}
                onMouseUp={() => cyberAudio.previewAlarmTone(alertPrefs.alarmTone, alertPrefs.alarmVolume)}
                onTouchEnd={() => cyberAudio.previewAlarmTone(alertPrefs.alarmTone, alertPrefs.alarmVolume)}
                className="flex-1 h-1.5 accent-cyan-400 cursor-pointer"
                aria-label="Volume do alarme"
              />
              <Volume2 className="w-3 h-3 text-slate-300 shrink-0" />
            </div>
          </div>

          {/* Closed-app Web Push toggle */}
          {pushSupported && (
            <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <Cloud className={`w-3.5 h-3.5 ${pushSubscribed ? 'text-emerald-400' : 'text-slate-500'}`} />
                <span>
                  App fechado (Push):{' '}
                  <strong className={pushSubscribed ? 'text-emerald-300' : 'text-amber-300'}>
                    {pushSubscribed
                      ? `Ativo${pushScheduledCount > 0 ? ` (${pushScheduledCount} agendado${pushScheduledCount > 1 ? 's' : ''})` : ''}`
                      : 'Desativado'}
                  </strong>
                </span>
              </span>

              <div className="flex items-center gap-1.5">
                {pushSubscribed ? (
                  <>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={async () => {
                        setPushBusy(true);
                        const res = await sendServerTestPush();
                        setPushBusy(false);
                        setTestSentMsg(res.ok ? 'Push real enviado pelo servidor!' : res.error || 'Erro ao enviar push.');
                        window.setTimeout(() => setTestSentMsg(null), 4000);
                      }}
                      className="px-2 py-1 rounded-md border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 cursor-pointer disabled:opacity-50"
                    >
                      Testar push
                    </button>
                    <button
                      type="button"
                      disabled={pushBusy}
                      onClick={async () => {
                        setPushBusy(true);
                        await unsubscribeFromWebPush();
                        setPushSubscribed(false);
                        setPushScheduledCount(0);
                        setPushBusy(false);
                        setTestSentMsg('Push em segundo plano desativado.');
                        window.setTimeout(() => setTestSentMsg(null), 3500);
                      }}
                      className="px-2 py-1 rounded-md border border-rose-500/30 bg-rose-950/30 hover:bg-rose-900/40 text-rose-200 cursor-pointer disabled:opacity-50"
                    >
                      Desativar
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={pushBusy || isEmbedded}
                    onClick={async () => {
                      setPushBusy(true);
                      const res = await subscribeToWebPush(reminders);
                      setPushBusy(false);
                      if (res.ok) {
                        setPushSubscribed(true);
                        setPushScheduledCount(res.scheduledReminders || 0);
                        setNotifPerm(getNotificationPermissionState());
                        setTestSentMsg('Push ativado! Avisos chegam mesmo com o app fechado.');
                      } else {
                        setTestSentMsg(res.error || 'Não foi possível ativar Push.');
                      }
                      window.setTimeout(() => setTestSentMsg(null), 4500);
                    }}
                    className={`px-2.5 py-1 rounded-md border font-semibold cursor-pointer disabled:opacity-45 ${colors.badgeBg}`}
                    title={isEmbedded ? 'Abra o app em aba própria para ativar Push' : 'Receber lembretes mesmo com o navegador fechado'}
                  >
                    {pushBusy ? 'Ativando...' : 'Ativar push'}
                  </button>
                )}
              </div>
            </div>
          )}

          {testSentMsg && (
            <p className="text-[10px] font-mono text-emerald-300 animate-fadeIn">{testSentMsg}</p>
          )}
          <p className="text-[10px] font-mono text-slate-400/90 leading-relaxed pt-1">
            Dica celular: sites não abrem alarme sobre a tela bloqueada. Se a notificação vier sem som, ative <strong className="text-slate-200">Som + Pop-up</strong> em Configurações do navegador → Notificações (e bateria <strong className="text-slate-200">Sem restrições</strong>), ou toque no ícone <CalendarPlus className="inline w-3 h-3 text-slate-200 -mt-0.5" /> no lembrete para adicionar ao alarme/calendário nativo.
          </p>
          {notifPerm === 'denied' && (
            <div className="p-2.5 rounded-lg bg-rose-950/25 border border-rose-500/25 space-y-2 text-[10px] font-mono text-slate-300 leading-relaxed">
              {isEmbedded ? (
                <>
                  <p>
                    O navegador bloqueia notificações dentro de janelas de prévia. Abra o Nexus em uma aba própria no Chrome ou Safari para ativar no celular.
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={typeof window !== 'undefined' ? window.location.href : '/'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/20 bg-white/10 hover:bg-white/15 text-white transition-colors"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Abrir em aba própria</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyAppLink}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-white/15 bg-black/40 hover:bg-white/10 text-slate-200 transition-colors cursor-pointer"
                    >
                      {linkCopied ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                      <span>{linkCopied ? 'Link copiado' : 'Copiar link'}</span>
                    </button>
                  </div>
                </>
              ) : (
                <p>
                  Como liberar: toque no ícone de configurações/cadeado ao lado do endereço do site → <strong className="text-white">Permissões</strong> → <strong className="text-white">Notificações</strong> → <strong className="text-white">Permitir</strong>, e depois toque no botão de atualizar acima.
                </p>
              )}
              <p className="text-slate-400">
                Enquanto o app estiver aberto, o som e a leitura em voz alta continuam funcionando normalmente.
              </p>
            </div>
          )}
        </div>

        {/* Focus Mode (Pomodoro) — shown only when there are pending reminders */}
        {pendingCount > 0 && focusSession && onFocusAction && (() => {
          const pendingList = reminders.filter((r) => !r.completed);
          const activeRemId =
            focusSession.reminderId && pendingList.some((r) => r.id === focusSession.reminderId)
              ? focusSession.reminderId
              : pendingList[0]?.id || null;
          const activeRem = pendingList.find((r) => r.id === activeRemId);
          const mins = Math.floor(Math.max(0, focusSession.remainingSec) / 60);
          const secs = Math.max(0, focusSession.remainingSec) % 60;
          const timeLabel = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
          const pct = focusSession.totalSec > 0
            ? Math.min(100, Math.max(0, ((focusSession.totalSec - focusSession.remainingSec) / focusSession.totalSec) * 100))
            : 0;
          const setPreset = (minutes: number, mode: 'focus' | 'break') => {
            cyberAudio.playClick();
            onFocusAction({
              mode,
              totalSec: minutes * 60,
              remainingSec: minutes * 60,
              running: false,
              reminderId: activeRemId,
            });
          };
          return (
            <div className="p-3 rounded-xl bg-black/35 border border-white/10 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-slate-300 font-semibold">
                  <Timer className={`w-3.5 h-3.5 ${colors.accent}`} />
                  <span>{focusSession.mode === 'break' ? 'Pausa curta' : 'Modo Foco'}</span>
                </span>
                <span className={`font-mono text-base font-bold tabular-nums ${focusSession.running ? colors.accent : 'text-white'}`}>
                  {timeLabel}
                </span>
              </div>

              {pendingList.length > 1 ? (
                <select
                  value={activeRemId || ''}
                  onChange={(e) => onFocusAction({ reminderId: e.target.value || null })}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/15 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-white/35"
                >
                  {pendingList.map((r) => (
                    <option key={r.id} value={r.id} className="bg-slate-900">
                      {r.title}
                    </option>
                  ))}
                </select>
              ) : activeRem ? (
                <p className="text-[11px] font-mono text-slate-300 truncate">
                  Focando em: <strong className="text-white">{activeRem.title}</strong>
                </p>
              ) : null}

              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full transition-all duration-500 ${
                    focusSession.mode === 'break'
                      ? 'bg-gradient-to-r from-emerald-400 to-teal-300'
                      : 'bg-gradient-to-r from-cyan-400 via-fuchsia-400 to-amber-300'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono">
                <div className="flex items-center gap-1 flex-wrap">
                  {(
                    [
                      [15, 'focus', '15m'],
                      [25, 'focus', '25m'],
                      [45, 'focus', '45m'],
                      [5, 'break', 'Pausa 5m'],
                    ] as const
                  ).map(([m, mode, label]) => {
                    const isSelected = focusSession.mode === mode && focusSession.totalSec === m * 60;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setPreset(m, mode)}
                        className={`px-2 py-1 rounded-md border transition-colors cursor-pointer ${
                          isSelected ? colors.badgeBg : 'bg-black/35 border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playClick();
                      onFocusAction({
                        running: !focusSession.running,
                        reminderId: activeRemId,
                        remainingSec:
                          focusSession.remainingSec <= 0 ? focusSession.totalSec : focusSession.remainingSec,
                      });
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${colors.badgeBg}`}
                  >
                    {focusSession.running ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    <span>{focusSession.running ? 'Pausar' : 'Iniciar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playClick();
                      onFocusAction({ running: false, remainingSec: focusSession.totalSec });
                    }}
                    className="p-1.5 rounded-lg border border-white/15 bg-black/35 hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                    title="Zerar cronômetro"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Filter Tabs */}
        <div className="flex items-center justify-between gap-2">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono flex-1">
            {(
              [
                ['pending', `Pendentes (${pendingCount})`],
                ['completed', `Feitos (${completedCount})`],
                ['all', `Todos (${reminders.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  cyberAudio.playTab();
                  setFilter(key);
                }}
                className={`py-1 px-2 rounded-lg transition-all truncate ${
                  filter === key ? colors.badgeBg : 'text-slate-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {completedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                cyberAudio.playDelete();
                onClearCompleted();
              }}
              className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-950/30 hover:bg-rose-900/40 text-rose-300 text-[10px] font-mono shrink-0 transition-colors"
              title="Remover todos os lembretes concluídos"
            >
              Limpar feitos
            </button>
          )}
        </div>

        {/* Reminders List */}
        <div className="space-y-2 max-h-64 overflow-y-auto pr-1 scrollbar-thin">
          {filtered.length === 0 ? (
            <div className="p-6 rounded-xl bg-black/25 border border-white/10 text-center space-y-1.5">
              <CheckCircle2 className="w-6 h-6 text-slate-500 mx-auto" />
              <p className="text-xs font-mono text-slate-400">
                {filter === 'pending'
                  ? 'Tudo em dia! Nenhum lembrete pendente.'
                  : filter === 'completed'
                  ? 'Nenhum lembrete concluído ainda.'
                  : 'Você ainda não adicionou nenhum lembrete.'}
              </p>
            </div>
          ) : (
            filtered.map((item) => {
              const isOverdue = Boolean(!item.completed && item.dueAt && item.dueAt <= now);
              return (
                <div
                  key={item.id}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border transition-all ${
                    item.completed
                      ? 'bg-black/20 border-white/10 opacity-70'
                      : isOverdue
                      ? 'bg-amber-950/25 border-amber-400/50 shadow-[0_0_12px_rgba(245,158,11,0.15)]'
                      : 'bg-black/35 border-white/15 hover:border-white/30'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playToggle(!item.completed);
                      onToggleReminder(item.id);
                    }}
                    className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      item.completed
                        ? 'bg-emerald-500/30 border-emerald-400 text-emerald-300'
                        : 'bg-black/40 border-white/30 text-transparent hover:border-white/60'
                    }`}
                    title={item.completed ? 'Marcar como pendente' : 'Concluir lembrete'}
                  >
                    <Check className="w-3 h-3 stroke-[3]" />
                  </button>

                  <div className="flex-1 min-w-0 space-y-1">
                    <p
                      className={`text-xs sm:text-[13px] font-medium break-words ${
                        item.completed ? 'line-through text-slate-400' : 'text-white'
                      }`}
                    >
                      {item.title}
                    </p>
                    {item.notes && (
                      <p className="text-[11px] font-mono text-slate-400 break-words">{item.notes}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.dueAt && (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                            isOverdue
                              ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                              : item.completed
                              ? 'bg-white/5 border-white/10 text-slate-400'
                              : 'bg-white/[0.06] border-white/15 text-slate-200'
                          }`}
                        >
                          <Clock className="w-2.5 h-2.5" />
                          <span>
                            {isOverdue ? `No horário · ${formatReminderDue(item.dueAt)}` : formatReminderDue(item.dueAt)}
                          </span>
                        </span>
                      )}

                      {formatReminderRepeat(item.repeat) && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border border-white/15 bg-white/[0.06] text-slate-200">
                          <Repeat className="w-2.5 h-2.5" />
                          <span>{formatReminderRepeat(item.repeat)}</span>
                        </span>
                      )}

                      {isOverdue && onSnoozeReminder && (
                        <button
                          type="button"
                          onClick={() => {
                            cyberAudio.playClick();
                            onSnoozeReminder(item.id, 10);
                          }}
                          className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border border-white/15 bg-black/40 hover:bg-white/10 text-slate-200 cursor-pointer"
                          title="Adiar 10 minutos"
                        >
                          <TimerReset className="w-2.5 h-2.5" />
                          <span>+10 min</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {!item.completed && item.dueAt && (
                      <button
                        type="button"
                        onClick={() => {
                          cyberAudio.playClick();
                          const ok = downloadReminderIcs(item);
                          if (ok) {
                            setTestSentMsg('Arquivo .ics baixado! Abra para salvar no alarme/calendário nativo do celular.');
                            window.setTimeout(() => setTestSentMsg(null), 5000);
                          }
                        }}
                        className="p-1 rounded-md text-slate-400 hover:text-emerald-300 hover:bg-emerald-950/30 transition-colors cursor-pointer"
                        title="Salvar no alarme / calendário nativo do celular (.ics)"
                        aria-label="Salvar no alarme nativo do celular"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        cyberAudio.playVoice();
                        speakReminderAlert(item.title, item.notes, voiceName);
                      }}
                      className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                      title="Ouvir lembrete"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        cyberAudio.playDelete();
                        onDeleteReminder(item.id);
                      }}
                      className="p-1 rounded-md text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors cursor-pointer"
                      title="Excluir lembrete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
