import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Clock,
  Download,
  FileText,
  Copy,
  Check,
  ShieldAlert,
  Play,
  XCircle,
  Sparkles,
} from 'lucide-react';
import { copyTextToClipboard } from '../utils/clipboard';
import { cyberAudio } from '../utils/audio';
import { ThemeMode } from '../types/chat';

export interface AgentActionPayload {
  kind: 'reminder' | 'memory' | 'followup';
  title: string;
  detail?: string;
  dueAt?: string;
  prompt?: string;
}

export interface AgentStep {
  label: string;
  status: 'done' | 'running' | 'pending' | 'approval';
}

interface AgentPlanBlockProps {
  content: string;
  theme?: ThemeMode;
  onAddReminder?: (input: { title: string; dueAt?: number | null; notes?: string }) => void;
  onSaveMemory?: (note: string, kind?: 'permanent' | 'temporary') => void;
  onRunFollowup?: (prompt: string) => void;
}

function parseAgentBlock(raw: string): {
  title: string;
  steps: AgentStep[];
  action?: AgentActionPayload;
  summary?: string;
} {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { title: 'Tarefa automatizada', steps: [] };

  // Support structured JSON first
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const steps: AgentStep[] = Array.isArray(parsed.steps)
        ? parsed.steps
            .map((s: any) => {
              if (typeof s === 'string') return { label: s.trim(), status: 'done' as const };
              const statusRaw = String(s?.status || 'done').toLowerCase();
              const status: AgentStep['status'] =
                statusRaw === 'approval' || statusRaw === 'awaiting_approval'
                  ? 'approval'
                  : statusRaw === 'running'
                  ? 'running'
                  : statusRaw === 'pending'
                  ? 'pending'
                  : 'done';
              return { label: String(s?.label || s?.title || '').trim(), status };
            })
            .filter((s: AgentStep) => Boolean(s.label))
        : [];
      const action =
        parsed.action && typeof parsed.action === 'object' && parsed.action.title
          ? {
              kind: (['reminder', 'memory', 'followup'].includes(parsed.action.kind)
                ? parsed.action.kind
                : 'followup') as AgentActionPayload['kind'],
              title: String(parsed.action.title).slice(0, 140),
              detail: parsed.action.detail ? String(parsed.action.detail).slice(0, 300) : undefined,
              dueAt: parsed.action.dueAt ? String(parsed.action.dueAt) : undefined,
              prompt: parsed.action.prompt ? String(parsed.action.prompt).slice(0, 400) : undefined,
            }
          : undefined;
      return {
        title: String(parsed.title || 'Tarefa automatizada').slice(0, 120),
        steps,
        action,
        summary: parsed.summary ? String(parsed.summary).slice(0, 300) : undefined,
      };
    } catch {
      // Fall through to line-based parser
    }
  }

  // Fallback compact line parser: "title: ..." / "- [x] step" / "autorizar: kind | title | detail"
  const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
  let title = 'Plano de tarefa';
  const steps: AgentStep[] = [];
  let action: AgentActionPayload | undefined;

  for (const line of lines) {
    if (/^(titulo|título|title)\s*:/i.test(line)) {
      title = line.replace(/^(titulo|título|title)\s*:/i, '').trim() || title;
      continue;
    }
    if (/^(autorizar|acao|ação|confirmar|action)\s*:/i.test(line)) {
      const rest = line.replace(/^(autorizar|acao|ação|confirmar|action)\s*:/i, '').trim();
      const [rawKind, rawTitle, rawDetail] = rest.split('|').map((p) => p.trim());
      if (rawTitle) {
        const k = /lembrete|reminder/i.test(rawKind)
          ? 'reminder'
          : /mem[oó]ria|memory/i.test(rawKind)
          ? 'memory'
          : 'followup';
        action = { kind: k, title: rawTitle, detail: rawDetail || undefined };
      }
      continue;
    }
    const cleanStep = line.replace(/^[-*•]\s*/, '').replace(/^\[([ xX?!])\]\s*/, (_, flag) => {
      return flag === 'x' || flag === 'X' ? '__DONE__' : flag === '?' || flag === '!' ? '__APPROVAL__' : '__PENDING__';
    });
    if (cleanStep.startsWith('__DONE__')) {
      steps.push({ label: cleanStep.slice(8).trim(), status: 'done' });
    } else if (cleanStep.startsWith('__APPROVAL__')) {
      steps.push({ label: cleanStep.slice(12).trim(), status: 'approval' });
    } else if (cleanStep.startsWith('__PENDING__')) {
      steps.push({ label: cleanStep.slice(11).trim(), status: 'pending' });
    } else {
      steps.push({ label: cleanStep, status: 'done' });
    }
  }

  return { title, steps, action };
}

export const AgentPlanBlock: React.FC<AgentPlanBlockProps> = ({
  content,
  theme = 'cyber',
  onAddReminder,
  onSaveMemory,
  onRunFollowup,
}) => {
  const plan = useMemo(() => parseAgentBlock(content), [content]);
  const [decision, setDecision] = useState<'idle' | 'approved' | 'cancelled'>('idle');
  const [execError, setExecError] = useState<string | null>(null);

  const borderClass =
    theme === 'simple'
      ? 'border-white/[0.14] bg-white/[0.04]'
      : theme === 'nebula'
      ? 'border-fuchsia-400/30 bg-violet-950/35'
      : theme === 'ultron'
      ? 'border-red-500/40 bg-red-950/30'
      : 'border-cyan-400/35 bg-[#041428]/80';

  const accentText =
    theme === 'simple'
      ? 'text-slate-100'
      : theme === 'nebula'
      ? 'text-fuchsia-200'
      : theme === 'ultron'
      ? 'text-rose-200'
      : 'text-cyan-200';

  const handleApprove = () => {
    if (!plan.action) return;
    setExecError(null);
    try {
      cyberAudio.playCopy();
      if (plan.action.kind === 'reminder' && onAddReminder) {
        let dueAt: number | null = null;
        if (plan.action.dueAt) {
          const parsed = Date.parse(plan.action.dueAt.replace(' ', 'T'));
          if (!Number.isNaN(parsed)) dueAt = parsed;
        }
        onAddReminder({
          title: plan.action.title,
          dueAt,
          notes: plan.action.detail,
        });
      } else if (plan.action.kind === 'memory' && onSaveMemory) {
        onSaveMemory(plan.action.detail ? `${plan.action.title}: ${plan.action.detail}` : plan.action.title, 'permanent');
      } else if (plan.action.kind === 'followup' && onRunFollowup) {
        onRunFollowup(plan.action.prompt || plan.action.title);
      } else {
        setExecError('Ação indisponível neste contexto.');
        return;
      }
      setDecision('approved');
    } catch {
      setExecError('Não foi possível executar esta ação.');
    }
  };

  return (
    <div className={`my-3 rounded-xl border p-3.5 space-y-2.5 ${borderClass}`}>
      <div className="flex items-center justify-between gap-2">
        <div className={`flex items-center gap-2 text-xs font-mono font-semibold ${accentText} min-w-0`}>
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{plan.title}</span>
        </div>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/10 text-slate-300 shrink-0">
          {decision === 'approved'
            ? 'Concluído'
            : decision === 'cancelled'
            ? 'Cancelado'
            : plan.action
            ? 'Aguardando confirmação'
            : 'Executado'}
        </span>
      </div>

      {plan.steps.length > 0 && (
        <div className="space-y-1.5">
          {plan.steps.map((step, i) => (
            <div key={i} className="flex items-start gap-2 text-xs text-slate-200 leading-snug">
              {step.status === 'done' || decision === 'approved' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              ) : step.status === 'approval' && decision === 'idle' ? (
                <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              ) : step.status === 'running' ? (
                <Clock className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0 mt-0.5" />
              ) : (
                <Circle className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
              )}
              <span className="min-w-0 flex-1">{step.label}</span>
            </div>
          ))}
        </div>
      )}

      {plan.summary && (
        <p className="text-[11px] text-slate-300 border-t border-white/10 pt-2">{plan.summary}</p>
      )}

      {plan.action && (
        <div className="rounded-lg bg-black/35 border border-amber-400/25 p-2.5 space-y-2">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1 text-[11px] leading-snug">
              <p className="font-semibold text-amber-200">
                Autorização necessária:{' '}
                {plan.action.kind === 'reminder'
                  ? 'criar lembrete'
                  : plan.action.kind === 'memory'
                  ? 'salvar na memória'
                  : 'continuar tarefa'}
              </p>
              <p className="text-slate-200 mt-0.5 break-words">{plan.action.title}</p>
              {plan.action.detail && (
                <p className="text-slate-400 mt-0.5 break-words">{plan.action.detail}</p>
              )}
            </div>
          </div>

          {decision === 'idle' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleApprove}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium transition-colors cursor-pointer"
              >
                <Play className="w-3 h-3" />
                Autorizar
              </button>
              <button
                type="button"
                onClick={() => {
                  cyberAudio.playClick();
                  setDecision('cancelled');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-[11px] font-medium transition-colors cursor-pointer"
              >
                <XCircle className="w-3 h-3" />
                Cancelar
              </button>
            </div>
          )}
          {decision === 'approved' && (
            <p className="text-[11px] text-emerald-300 font-medium">Ação autorizada e executada.</p>
          )}
          {decision === 'cancelled' && (
            <p className="text-[11px] text-slate-400">Ação cancelada pelo usuário.</p>
          )}
          {execError && <p className="text-[11px] text-rose-300">{execError}</p>}
        </div>
      )}
    </div>
  );
};

interface DownloadableFileBlockProps {
  content: string;
  theme?: ThemeMode;
}

const MIME_BY_EXT: Record<string, string> = {
  md: 'text/markdown;charset=utf-8',
  txt: 'text/plain;charset=utf-8',
  csv: 'text/csv;charset=utf-8',
  json: 'application/json;charset=utf-8',
  html: 'text/html;charset=utf-8',
  xml: 'application/xml;charset=utf-8',
  js: 'text/javascript;charset=utf-8',
  ts: 'text/typescript;charset=utf-8',
  py: 'text/x-python;charset=utf-8',
  sql: 'application/sql;charset=utf-8',
  css: 'text/css;charset=utf-8',
  yaml: 'text/yaml;charset=utf-8',
  yml: 'text/yaml;charset=utf-8',
};

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\.\.+/g, '.')
    .slice(0, 80);
  if (!cleaned) return 'documento-nexus.md';
  return cleaned.includes('.') ? cleaned : `${cleaned}.txt`;
}

export const DownloadableFileBlock: React.FC<DownloadableFileBlockProps> = ({
  content,
  theme = 'cyber',
}) => {
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  const { fileName, body, ext } = useMemo(() => {
    const lines = (content || '').split('\n');
    const first = (lines[0] || '').trim();
    let detectedName = 'relatorio-nexus.md';
    let bodyStart = 0;

    const headerMatch = first.match(/^(?:arquivo|file|filename)\s*:\s*(.+)$/i);
    if (headerMatch && headerMatch[1]) {
      detectedName = sanitizeFileName(headerMatch[1]);
      bodyStart = 1;
    } else if (/^#\s+[\w.-]+\.(?:md|txt|csv|json|html|xml|js|ts|py|sql|css|ya?ml)$/i.test(first)) {
      detectedName = sanitizeFileName(first.replace(/^#\s+/, ''));
      bodyStart = 1;
    }

    const fileBody = lines.slice(bodyStart).join('\n').replace(/^\n+/, '');
    const fileExt = (detectedName.split('.').pop() || 'txt').toLowerCase();
    return { fileName: detectedName, body: fileBody, ext: fileExt };
  }, [content]);

  const handleDownload = () => {
    cyberAudio.playCopy();
    const mime = MIME_BY_EXT[ext] || 'text/plain;charset=utf-8';
    const blob = new Blob([body], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2000);
  };

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(body);
    if (ok) {
      cyberAudio.playClick();
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const lineCount = body ? body.split('\n').length : 0;
  const cardClass =
    theme === 'simple'
      ? 'border-white/[0.14] bg-white/[0.04]'
      : theme === 'nebula'
      ? 'border-violet-400/30 bg-violet-950/35'
      : theme === 'ultron'
      ? 'border-red-500/35 bg-red-950/25'
      : 'border-cyan-400/30 bg-[#041224]/85';

  return (
    <div className={`my-3 rounded-xl border overflow-hidden ${cardClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-black/30 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <p className="text-xs font-mono font-semibold text-slate-100 truncate">{fileName}</p>
            <p className="text-[10px] font-mono text-slate-400">
              {ext.toUpperCase()} · {lineCount} {lineCount === 1 ? 'linha' : 'linhas'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-[11px] font-medium transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium transition-colors cursor-pointer"
          >
            {downloaded ? <Check className="w-3 h-3" /> : <Download className="w-3 h-3" />}
            {downloaded ? 'Baixado' : 'Baixar'}
          </button>
        </div>
      </div>
      <pre className="p-3 text-[11px] font-mono text-slate-200 max-h-56 overflow-auto whitespace-pre-wrap break-words leading-relaxed">
        {body.slice(0, 4000)}
        {body.length > 4000 ? '\n\n[... prévia reduzida; clique em Baixar para ver o arquivo completo ...]' : ''}
      </pre>
    </div>
  );
};
