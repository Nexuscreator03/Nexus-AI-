import { ReminderRepeat } from '../types/chat';

export interface ParsedReminderItem {
  title: string;
  dueAt: number | null;
  notes?: string;
  checked?: boolean;
}

export function parseFlexibleDueDate(raw?: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^(sem\s*prazo|sem\s*data|nenhum|livre|-)$/i.test(trimmed)) {
    return null;
  }

  // ISO or YYYY-MM-DD HH:mm
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2}))?/);
  if (isoMatch) {
    const [, y, m, d, hh = '09', mm = '00'] = isoMatch;
    const dt = new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), 0, 0);
    if (!Number.isNaN(dt.getTime())) return dt.getTime();
  }

  // DD/MM/YYYY [HH:mm] or DD/MM [HH:mm]
  const brDateMatch = trimmed.match(
    /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?:\s*(?:às|as|-|,)?\s*(\d{1,2})(?::(\d{2})|h(\d{2})?)?)?/i
  );
  if (brDateMatch) {
    const now = new Date();
    const day = Number(brDateMatch[1]);
    const month = Number(brDateMatch[2]) - 1;
    let year = brDateMatch[3] ? Number(brDateMatch[3]) : now.getFullYear();
    if (year < 100) year += 2000;
    const hour = brDateMatch[4] ? Number(brDateMatch[4]) : 9;
    const min = Number(brDateMatch[5] || brDateMatch[6] || 0);
    const dt = new Date(year, month, day, hour, min, 0, 0);
    if (!Number.isNaN(dt.getTime())) return dt.getTime();
  }

  // Natural PT-BR: "hoje às 19h30", "amanhã 08:00"
  const relMatch = trimmed.match(
    /\b(hoje|amanh[aã])\b(?:\s*(?:às|as|para|pra)?\s*(\d{1,2})(?::(\d{2})|h(\d{2})?)?)?/i
  );
  if (relMatch) {
    const base = new Date();
    if (/amanh/i.test(relMatch[1])) {
      base.setDate(base.getDate() + 1);
    }
    const hour = relMatch[2] ? Number(relMatch[2]) : 9;
    const min = Number(relMatch[3] || relMatch[4] || 0);
    base.setHours(hour, min, 0, 0);
    return base.getTime();
  }

  // Time only: "19:30" or "19h"
  const timeOnlyMatch = trimmed.match(/^(\d{1,2})(?::(\d{2})|h(\d{2})?)$/i);
  if (timeOnlyMatch) {
    const now = new Date();
    const hour = Number(timeOnlyMatch[1]);
    const min = Number(timeOnlyMatch[2] || timeOnlyMatch[3] || 0);
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, min, 0, 0);
      if (target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
      }
      return target.getTime();
    }
  }

  const fallbackMs = Date.parse(trimmed);
  return Number.isNaN(fallbackMs) ? null : fallbackMs;
}

export function parseReminderBlockItems(blockContent: string): ParsedReminderItem[] {
  const lines = blockContent
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const items: ParsedReminderItem[] = [];

  for (const rawLine of lines) {
    const checkMatch = rawLine.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
    const checked = Boolean(checkMatch && checkMatch[1].toLowerCase() === 'x');
    const cleanLine = (checkMatch ? checkMatch[2] : rawLine.replace(/^([-*•]|\d+[.)])\s+/, '')).trim();
    if (!cleanLine) continue;

    const segments = cleanLine.split('|').map((s) => s.trim());
    const title = (segments[0] || '').slice(0, 200);
    if (!title) continue;

    let dueAt: number | null = null;
    let notes: string | undefined;

    if (segments.length >= 2) {
      const parsedDue = parseFlexibleDueDate(segments[1]);
      if (parsedDue !== null) {
        dueAt = parsedDue;
        const rawNote = segments.slice(2).join(' • ').trim();
        if (rawNote && !/^(-|nenhum|nenhuma|n\/a)$/i.test(rawNote)) {
          notes = rawNote.slice(0, 300);
        }
      } else {
        const rawNote = segments.slice(1).join(' • ').trim();
        if (rawNote && !/^(-|nenhum|nenhuma|n\/a)$/i.test(rawNote)) {
          notes = rawNote.slice(0, 300);
        }
      }
    }

    items.push({ title, dueAt, notes, checked });
  }

  return items;
}

export const REMINDER_REPEAT_OPTIONS: Array<{ id: ReminderRepeat; label: string; short: string }> = [
  { id: 'none', label: 'Não repetir', short: 'Único' },
  { id: 'daily', label: 'Todos os dias', short: 'Diário' },
  { id: 'weekdays', label: 'Dias úteis (seg–sex)', short: 'Seg–Sex' },
  { id: 'weekly', label: 'Toda semana', short: 'Semanal' },
];

export function formatReminderRepeat(repeat?: ReminderRepeat | null): string | null {
  if (!repeat || repeat === 'none') return null;
  return REMINDER_REPEAT_OPTIONS.find((o) => o.id === repeat)?.short || null;
}

export function computeNextReminderDue(
  dueAt: number | null | undefined,
  repeat?: ReminderRepeat | null,
  fromMs = Date.now()
): number | null {
  if (!repeat || repeat === 'none') return null;
  const base = dueAt ? new Date(dueAt) : new Date(fromMs);
  if (Number.isNaN(base.getTime())) return null;

  const next = new Date(base.getTime());
  const advanceOnce = () => {
    if (repeat === 'daily') {
      next.setDate(next.getDate() + 1);
    } else if (repeat === 'weekly') {
      next.setDate(next.getDate() + 7);
    } else if (repeat === 'weekdays') {
      do {
        next.setDate(next.getDate() + 1);
      } while (next.getDay() === 0 || next.getDay() === 6);
    }
  };

  let guard = 0;
  do {
    advanceOnce();
    guard++;
  } while (next.getTime() <= fromMs && guard < 400);

  return next.getTime();
}

export function formatReminderDue(dueAt?: number | null): string {
  if (!dueAt) return 'Sem horário';
  const target = new Date(dueAt);
  if (Number.isNaN(target.getTime())) return 'Sem horário';

  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTomorrow = startToday + 86_400_000;
  const startDayAfter = startTomorrow + 86_400_000;
  const timeStr = target.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  if (dueAt >= startToday && dueAt < startTomorrow) {
    return `Hoje às ${timeStr}`;
  }
  if (dueAt >= startTomorrow && dueAt < startDayAfter) {
    return `Amanhã às ${timeStr}`;
  }

  const dateStr = target.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `${dateStr} às ${timeStr}`;
}

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function formatIcsUtc(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear().toString() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    'T' +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z'
  );
}

export function downloadReminderIcs(reminder: {
  id: string;
  title: string;
  notes?: string;
  dueAt?: number | null;
  repeat?: ReminderRepeat | null;
}): boolean {
  if (typeof document === 'undefined') return false;
  const startMs = reminder.dueAt && reminder.dueAt > 0 ? reminder.dueAt : Date.now() + 60_000;
  const endMs = startMs + 15 * 60_000;
  const dtStamp = formatIcsUtc(Date.now());
  const dtStart = formatIcsUtc(startMs);
  const dtEnd = formatIcsUtc(endMs);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GearOn//NexusBye Lembretes//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${reminder.id}@nexus-ai`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escapeIcsText(reminder.title || 'Lembrete GearOn')}`,
  ];

  if (reminder.notes?.trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(reminder.notes.trim())}`);
  }
  if (reminder.repeat === 'daily') {
    lines.push('RRULE:FREQ=DAILY');
  } else if (reminder.repeat === 'weekdays') {
    lines.push('RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
  } else if (reminder.repeat === 'weekly') {
    lines.push('RRULE:FREQ=WEEKLY');
  }

  lines.push(
    'BEGIN:VALARM',
    'TRIGGER:PT0S',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(reminder.title || 'Lembrete GearOn')}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  );

  try {
    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = (reminder.title || 'lembrete')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    a.download = `nexus-${slug || 'alarme'}.ics`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return true;
  } catch {
    return false;
  }
}
