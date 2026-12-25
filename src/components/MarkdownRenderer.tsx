import React, { useState } from 'react';
import {
  Copy,
  Check,
  Terminal,
  ExternalLink,
  Lightbulb,
  AlertTriangle,
  Info,
  BarChart3,
  Send,
  CheckCircle2,
  Eye,
  Code2,
  Flame,
  Pin,
  Bell,
  Clock,
  Plus,
  FileText,
  ChevronDown,
  TrendingUp,
  ThumbsUp,
  ThumbsDown,
  Quote,
  Sparkles,
  XCircle,
  BookOpen,
  Brain,
  Target,
  Sigma,
  BookmarkCheck,
} from 'lucide-react';

import { copyTextToClipboard } from '../utils/clipboard';
import { cyberAudio } from '../utils/audio';
import { formatReminderDue, parseReminderBlockItems } from '../utils/reminders';
import { Reminder, ThemeMode } from '../types/chat';
import { AgentPlanBlock, DownloadableFileBlock } from './AgentTaskCard';

interface MarkdownRendererProps {
  content: string;
  onPollVote?: (question: string, option: string) => void;
  onAddReminder?: (input: { title: string; dueAt?: number | null; notes?: string }) => void;
  onSaveMemory?: (note: string, kind?: 'permanent' | 'temporary') => void;
  onRunFollowup?: (prompt: string) => void;
  reminders?: Reminder[];
  isBusy?: boolean;
  isStreaming?: boolean;
  textSize?: 'small' | 'medium' | 'large';
  fontFamily?: 'sans' | 'serif' | 'mono';
  lineSpacing?: 'compact' | 'comfortable';
  theme?: ThemeMode;
}

const TEXT_SIZE_CLASSES: Record<'small' | 'medium' | 'large', string> = {
  small: 'text-[12.5px] sm:text-[13.5px]',
  medium: 'text-[13.5px] sm:text-[14.5px]',
  large: 'text-[15px] sm:text-[16.5px]',
};

const FONT_FAMILY_CLASSES: Record<'sans' | 'serif' | 'mono', string> = {
  sans: "font-['Plus_Jakarta_Sans',sans-serif]",
  serif: "font-['Lora',Georgia,serif] tracking-[0.005em]",
  mono: "font-['JetBrains_Mono',monospace] text-[0.94em]",
};

const LINE_SPACING_CLASSES: Record<'compact' | 'comfortable', string> = {
  compact: 'leading-relaxed',
  comfortable: 'leading-[1.85]',
};

const COPYABLE_BLOCK_LABELS: Record<string, string> = {
  copiar: 'Bloco para copiar',
  copy: 'Bloco para copiar',
  bloco: 'Bloco para copiar',
  poema: 'Poema para copiar',
  poem: 'Poema para copiar',
  verso: 'Versos para copiar',
  versos: 'Versos para copiar',
  carta: 'Carta para copiar',
  letra: 'Letra para copiar',
  musica: 'Letra para copiar',
  redacao: 'Redação para copiar',
  discurso: 'Discurso para copiar',
  frase: 'Frase para copiar',
  frases: 'Frases para copiar',
  roteiro: 'Roteiro para copiar',
  post: 'Post para copiar',
  tweet: 'Post para copiar',
  whatsapp: 'Mensagem para copiar',
  zap: 'Mensagem para copiar',
  texto: 'Texto para copiar',
  text: 'Texto para copiar',
  txt: 'Texto para copiar',
  plain: 'Texto para copiar',
  resposta: 'Resposta para copiar',
  mensagem: 'Mensagem para copiar',
  email: 'E-mail para copiar',
  'e-mail': 'E-mail para copiar',
  prompt: 'Prompt para copiar',
  resumo: 'Resumo para copiar',
  legenda: 'Legenda para copiar',
  bio: 'Bio para copiar',
  formula: 'Fórmula para copiar',
  lista: 'Lista para copiar',
};

function normalizeBlockTag(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)[0]
    .replace(/^[^a-zA-Z0-9À-ÿ]+|[^a-zA-Z0-9À-ÿ-]+$/g, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const MarkdownRendererInner: React.FC<MarkdownRendererProps> = ({
  content,
  onPollVote,
  onAddReminder,
  onSaveMemory,
  onRunFollowup,
  reminders = [],
  isBusy = false,
  isStreaming = false,
  textSize = 'medium',
  fontFamily = 'sans',
  lineSpacing = 'compact',
  theme = 'cyber',
}) => {
  if (!content) return null;

  const parts = parseMarkdown(content, isStreaming);
  const sizeClass = TEXT_SIZE_CLASSES[textSize] || TEXT_SIZE_CLASSES.medium;
  const familyClass = FONT_FAMILY_CLASSES[fontFamily] || FONT_FAMILY_CLASSES.sans;
  const spacingClass = LINE_SPACING_CLASSES[lineSpacing] || LINE_SPACING_CLASSES.compact;

  return (
    <div
      className={`${lineSpacing === 'comfortable' ? 'space-y-3.5' : 'space-y-2.5'} text-slate-100 ${sizeClass} ${familyClass} ${spacingClass} font-normal break-words [overflow-wrap:anywhere] min-w-0 w-full`}
    >
      {parts.map((part, index) => {
        if (part.type === 'code') {
          const lang = normalizeBlockTag(part.language || 'code');
          if (lang === 'poll' || lang === 'enquete') {
            if (part.isIncomplete) {
              return (
                <div
                  key={index}
                  className="my-2 px-3.5 py-2.5 rounded-xl border border-cyan-500/30 bg-[#061224]/80 text-xs font-mono text-cyan-300 flex items-center gap-2"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0" />
                  <span>Montando enquete interativa...</span>
                </div>
              );
            }
            return (
              <PollBlock
                key={index}
                content={part.content}
                onVote={onPollVote}
                isBusy={isBusy}
              />
            );
          }
          if (lang === 'reminder' || lang === 'lembrete' || lang === 'checklist') {
            if (part.isIncomplete) {
              return (
                <div
                  key={index}
                  className="my-2 px-3.5 py-2.5 rounded-xl border border-emerald-500/30 bg-[#051815]/80 text-xs font-mono text-emerald-300 flex items-center gap-2"
                >
                  <Bell className="w-3.5 h-3.5 text-emerald-400 animate-pulse shrink-0" />
                  <span>{lang === 'checklist' ? 'Montando checklist...' : 'Preparando lembrete...'}</span>
                </div>
              );
            }
            return (
              <ReminderChecklistBlock
                key={index}
                content={part.content}
                isChecklist={lang === 'checklist'}
                onAddReminder={onAddReminder}
                existingReminders={reminders}
              />
            );
          }
          if (lang === 'agent' || lang === 'agente' || lang === 'tarefa') {
            if (part.isIncomplete) {
              return (
                <div
                  key={index}
                  className="my-2 px-3.5 py-2.5 rounded-xl border border-cyan-500/30 bg-[#051426]/80 text-xs font-mono text-cyan-200 flex items-center gap-2"
                >
                  <Clock className="w-3.5 h-3.5 text-cyan-400 animate-pulse shrink-0" />
                  <span className="truncate">Organizando etapas da tarefa...</span>
                </div>
              );
            }
            return (
              <AgentPlanBlock
                key={index}
                content={part.content}
                theme={theme}
                onAddReminder={onAddReminder}
                onSaveMemory={onSaveMemory}
                onRunFollowup={onRunFollowup}
              />
            );
          }
          if (lang === 'file' || lang === 'arquivo' || lang === 'relatorio') {
            if (part.isIncomplete) {
              return (
                <div
                  key={index}
                  className="my-2 px-3.5 py-2.5 rounded-xl border border-emerald-500/30 bg-[#051815]/80 text-xs font-mono text-emerald-200 flex items-center gap-2"
                >
                  <FileText className="w-3.5 h-3.5 text-emerald-400 animate-pulse shrink-0" />
                  <span className="truncate">Criando arquivo para download...</span>
                </div>
              );
            }
            return (
              <DownloadableFileBlock
                key={index}
                content={part.content}
                theme={theme}
              />
            );
          }
          if (lang === 'metricas' || lang === 'kpi' || lang === 'kpis' || lang === 'stats' || lang === 'indicadores') {
            if (part.isIncomplete) return null;
            return <MetricsCardsBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'proscontras' || lang === 'pros-contras' || lang === 'comparacao') {
            if (part.isIncomplete) return null;
            return <ProsConsBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'passos' || lang === 'timeline' || lang === 'etapas' || lang === 'cronologia') {
            if (part.isIncomplete) return null;
            return <TimelineStepsBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'progresso' || lang === 'barras' || lang === 'notas' || lang === 'avaliacoes') {
            if (part.isIncomplete) return null;
            return <ProgressBarsBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'detalhes' || lang === 'spoiler' || lang === 'acordeao' || lang === 'faq') {
            if (part.isIncomplete) return null;
            return <CollapsibleBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'destaque' || lang === 'citacao' || lang === 'quote') {
            return <HighlightQuoteBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'importante' || lang === 'alerta-info' || lang === 'atencao' || lang === 'info') {
            return <ImportantPanelBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'conceito' || lang === 'definicao') {
            return <ConceptDefinitionBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'formula' || lang === 'equacao') {
            return <FormulaCardBlock key={index} content={part.content} theme={theme} />;
          }
          if (lang === 'glossario') {
            if (part.isIncomplete) return null;
            return <GlossaryBlock key={index} content={part.content} theme={theme} />;
          }
          if (COPYABLE_BLOCK_LABELS[lang]) {
            return (
              <CopyableAnswerBlock
                key={index}
                content={part.content}
                label={COPYABLE_BLOCK_LABELS[lang]}
                theme={theme}
                textSize={textSize}
                isIncomplete={part.isIncomplete}
                isLiterary={['poema', 'poem', 'verso', 'versos', 'letra', 'musica', 'citacao', 'frase'].includes(lang)}
              />
            );
          }
          return (
            <CodeBlock
              key={index}
              code={part.content}
              language={part.language || 'code'}
              theme={theme}
            />
          );
        }
        return <FormattedText key={index} text={part.content} theme={theme} />;
      })}
      {isStreaming && (
        <span
          aria-hidden="true"
          className={`inline-block w-2 h-4 ml-1 align-middle rounded-[2px] animate-pulse ${
            theme === 'ultron'
              ? 'bg-red-500 shadow-[0_0_8px_rgba(255,30,56,0.9)]'
              : theme === 'nebula'
              ? 'bg-purple-400 shadow-[0_0_8px_rgba(192,132,252,0.85)]'
              : theme === 'simple'
              ? 'bg-slate-200 shadow-[0_0_6px_rgba(255,255,255,0.6)]'
              : 'bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]'
          }`}
        />
      )}
    </div>
  );
};

export const MarkdownRenderer = React.memo(MarkdownRendererInner);

interface PollBlockProps {
  content: string;
  onVote?: (question: string, option: string) => void;
  isBusy?: boolean;
}

const PollBlock: React.FC<PollBlockProps> = ({ content, onVote, isBusy = false }) => {
  const lines = content
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const optionLines = lines.filter((l) => /^([-*•]|\d+[.)])\s+/.test(l));
  const questionLines = lines.filter((l) => !/^([-*•]|\d+[.)])\s+/.test(l));

  const question = questionLines[0] || 'Qual você prefere?';
  const options = optionLines.map((l) => l.replace(/^([-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);

  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [sentToChat, setSentToChat] = useState(false);

  if (options.length === 0) {
    return (
      <div className="my-3 p-3.5 rounded-xl border border-cyan-500/30 bg-[#061124] text-sm text-cyan-100">
        {content}
      </div>
    );
  }

  // Deterministic friendly vote distribution when user selects an option
  const getPercent = (idx: number) => {
    if (selectedIdx === null) return 0;
    const baseWeights = options.map((_, i) => (i === selectedIdx ? 52 : 18 + ((i * 11) % 19)));
    const sum = baseWeights.reduce((a, b) => a + b, 0);
    return Math.round((baseWeights[idx] / sum) * 100);
  };

  return (
    <div className="my-3 rounded-2xl border border-cyan-500/35 bg-gradient-to-br from-[#071429] to-[#050c1a] p-3.5 sm:p-4 shadow-[0_0_18px_rgba(6,182,212,0.12)] w-full max-w-full">
      <div className="flex items-center gap-2 text-cyan-300 font-mono text-[11px] uppercase tracking-wider mb-1.5">
        <BarChart3 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
        <span>Enquete Interativa</span>
      </div>

      <p className="font-semibold text-white text-[14px] sm:text-[15px] mb-3 leading-snug break-words">
        {question}
      </p>

      <div className="space-y-2">
        {options.map((opt, idx) => {
          const isSelected = selectedIdx === idx;
          const pct = getPercent(idx);

          return (
            <button
              key={idx}
              type="button"
              onClick={() => {
                setSelectedIdx(idx);
                setSentToChat(false);
              }}
              className={`relative w-full text-left rounded-xl border px-3 py-2.5 text-[13px] transition-all overflow-hidden ${
                isSelected
                  ? 'border-cyan-400 bg-cyan-950/50 text-white shadow-[0_0_12px_rgba(6,182,212,0.25)]'
                  : 'border-white/15 bg-black/25 hover:border-cyan-500/40 hover:bg-cyan-950/20 text-slate-200'
              }`}
            >
              {selectedIdx !== null && (
                <div
                  className={`absolute inset-y-0 left-0 transition-all duration-500 ${
                    isSelected ? 'bg-cyan-500/25' : 'bg-slate-700/20'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              )}

              <div className="relative z-10 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                      isSelected
                        ? 'border-cyan-300 bg-cyan-400 text-slate-950'
                        : 'border-slate-500 text-transparent'
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                  <span className="break-words leading-snug">{opt}</span>
                </div>

                {selectedIdx !== null && (
                  <span className="text-[11px] font-mono font-bold text-cyan-300 shrink-0 tabular-nums">
                    {pct}%
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {selectedIdx !== null && onVote && (
        <div className="mt-3 flex items-center justify-between gap-2 pt-2.5 border-t border-white/10">
          <span className="text-[11px] font-mono text-slate-400 truncate">
            Voto registrado!
          </span>
          <button
            type="button"
            disabled={sentToChat || isBusy}
            onClick={() => {
              if (isBusy) return;
              setSentToChat(true);
              onVote(question, options[selectedIdx]);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-mono transition-all ${
              sentToChat
                ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 cursor-default'
                : isBusy
                ? 'bg-slate-800 border border-white/10 text-slate-400 cursor-not-allowed'
                : 'bg-cyan-600/80 hover:bg-cyan-500 text-white border border-cyan-400/50'
            }`}
          >
            {sentToChat ? (
              <>
                <CheckCircle2 className="w-3 h-3" />
                <span>Enviado</span>
              </>
            ) : isBusy ? (
              <span>Aguarde...</span>
            ) : (
              <>
                <Send className="w-3 h-3" />
                <span>Responder com esta opção</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
};

interface ReminderChecklistBlockProps {
  content: string;
  isChecklist?: boolean;
  onAddReminder?: (input: { title: string; dueAt?: number | null; notes?: string }) => void;
  existingReminders?: Reminder[];
}

const ReminderChecklistBlock: React.FC<ReminderChecklistBlockProps> = ({
  content,
  isChecklist = false,
  onAddReminder,
  existingReminders = [],
}) => {
  const items = parseReminderBlockItems(content);
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>(() => {
    const init: Record<number, boolean> = {};
    items.forEach((it, idx) => {
      if (it.checked) init[idx] = true;
    });
    return init;
  });
  const [savedIndices, setSavedIndices] = useState<Set<number>>(() => new Set());

  if (items.length === 0) {
    return (
      <div className="my-3 p-3.5 rounded-xl border border-emerald-500/30 bg-[#051814] text-sm text-emerald-100">
        {content}
      </div>
    );
  }

  const isAlreadySaved = (title: string, idx: number) => {
    if (savedIndices.has(idx)) return true;
    const norm = title.trim().toLowerCase();
    return existingReminders.some((r) => !r.completed && r.title.trim().toLowerCase() === norm);
  };

  const handleSaveItem = (idx: number) => {
    if (!onAddReminder || isAlreadySaved(items[idx].title, idx)) return;
    cyberAudio.playLike();
    const item = items[idx];
    onAddReminder({ title: item.title, dueAt: item.dueAt, notes: item.notes });
    setSavedIndices((prev) => {
      const next = new Set(prev);
      next.add(idx);
      return next;
    });
  };

  const handleSaveAll = () => {
    if (!onAddReminder) return;
    let addedAny = false;
    const nextSaved = new Set(savedIndices);
    items.forEach((item, idx) => {
      if (!isAlreadySaved(item.title, idx)) {
        onAddReminder({ title: item.title, dueAt: item.dueAt, notes: item.notes });
        nextSaved.add(idx);
        addedAny = true;
      }
    });
    if (addedAny) {
      cyberAudio.playLike();
      setSavedIndices(nextSaved);
    }
  };

  const allSaved = items.every((item, idx) => isAlreadySaved(item.title, idx));

  return (
    <div className="my-3 rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-[#061b18] to-[#040d14] p-3.5 sm:p-4 shadow-[0_0_18px_rgba(16,185,129,0.12)] w-full max-w-full space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-emerald-300 font-mono text-[11px] uppercase tracking-wider">
          <Bell className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>{isChecklist ? 'Checklist Interativo' : 'Lembrete Inteligente'}</span>
        </div>

        {onAddReminder && (
          <button
            type="button"
            disabled={allSaved}
            onClick={handleSaveAll}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-mono border transition-all shrink-0 ${
              allSaved
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300 cursor-default'
                : 'bg-emerald-600/30 hover:bg-emerald-500/40 border-emerald-400/50 text-emerald-100 cursor-pointer'
            }`}
          >
            {allSaved ? (
              <>
                <CheckCircle2 className="w-3 h-3" />
                <span>Salvo nos Lembretes</span>
              </>
            ) : (
              <>
                <Plus className="w-3 h-3" />
                <span>{items.length > 1 ? 'Salvar todos' : 'Salvar Lembrete'}</span>
              </>
            )}
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        {items.map((item, idx) => {
          const isChecked = Boolean(checkedMap[idx]);
          const saved = isAlreadySaved(item.title, idx);
          return (
            <div
              key={idx}
              className="flex items-start justify-between gap-2 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-[13px]"
            >
              <button
                type="button"
                onClick={() => {
                  cyberAudio.playToggle(!isChecked);
                  setCheckedMap((prev) => ({ ...prev, [idx]: !isChecked }));
                }}
                className="flex items-start gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
              >
                <span
                  className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                    isChecked
                      ? 'bg-emerald-500/30 border-emerald-400 text-emerald-300'
                      : 'bg-black/40 border-emerald-500/40 text-transparent'
                  }`}
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <span className={`block break-words ${isChecked ? 'line-through text-slate-400' : 'text-slate-100'}`}>
                    {item.title}
                  </span>
                  {item.notes && (
                    <span className="block text-[11px] font-mono text-slate-400 break-words">
                      {item.notes}
                    </span>
                  )}
                  {item.dueAt && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-300">
                      <Clock className="w-2.5 h-2.5" />
                      <span>{formatReminderDue(item.dueAt)}</span>
                    </span>
                  )}
                </div>
              </button>

              {onAddReminder && items.length > 1 && (
                <button
                  type="button"
                  disabled={saved}
                  onClick={() => handleSaveItem(idx)}
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-mono shrink-0 transition-colors ${
                    saved
                      ? 'border-emerald-500/30 bg-emerald-950/40 text-emerald-300'
                      : 'border-white/15 bg-black/40 hover:border-emerald-400/50 text-slate-300 hover:text-white cursor-pointer'
                  }`}
                  title={saved ? 'Já salvo em Lembretes' : 'Salvar este item em Lembretes'}
                >
                  {saved ? 'Salvo' : '+ Lembrar'}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface CopyableAnswerBlockProps {
  content: string;
  label: string;
  theme?: ThemeMode;
  textSize?: 'small' | 'medium' | 'large';
  isIncomplete?: boolean;
  isLiterary?: boolean;
}

const CopyableAnswerBlock: React.FC<CopyableAnswerBlockProps> = ({
  content,
  label,
  theme = 'cyber',
  textSize = 'medium',
  isIncomplete = false,
  isLiterary = false,
}) => {
  const [copied, setCopied] = useState(false);

  const rawClean = content.replace(/^\r?\n/, '').trimEnd();
  const isPromptBlock = /^prompt\b/i.test(label);
  const cleanContent = rawClean
    .replace(/==(?:[a-zA-ZÀ-ÿ_-]+\s*:\s*)?([^=\n]+)==/g, '$1')
    .replace(isPromptBlock ? /(?!)/g : /\*\*([^*\n]+)\*\*/g, '$1');

  const handleCopy = async () => {
    if (!cleanContent) return;
    cyberAudio.playCopy();
    const ok = await copyTextToClipboard(cleanContent);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const isUltron = theme === 'ultron';
  const isNebula = theme === 'nebula';
  const isSimple = theme === 'simple';

  const wrapperClass = isUltron
    ? 'ultron-chamfer-sm border-red-500/45 bg-[#120306]/95 shadow-[0_0_22px_rgba(220,38,38,0.16)]'
    : isNebula
    ? 'rounded-2xl border-fuchsia-400/35 bg-gradient-to-br from-[#140530]/92 to-[#0b102d]/92 shadow-[0_10px_28px_rgba(139,92,246,0.22),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl'
    : isSimple
    ? 'rounded-2xl border-white/[0.12] bg-[#171b24]/92 shadow-[0_8px_24px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.06)]'
    : 'rounded-xl border-cyan-500/35 bg-[#071224]/95 shadow-[0_0_20px_rgba(6,182,212,0.12)]';

  const headerClass = isUltron
    ? 'bg-[#21050a] border-red-500/25 text-rose-200'
    : isNebula
    ? 'bg-gradient-to-r from-[#220846]/90 to-[#11153a]/85 border-fuchsia-400/22 text-fuchsia-100'
    : isSimple
    ? 'bg-white/[0.03] border-white/[0.08] text-slate-300'
    : 'bg-[#0b1930] border-cyan-500/20 text-cyan-200';

  const copyBtnClass = copied
    ? 'bg-emerald-950/70 border-emerald-400/60 text-emerald-300'
    : isUltron
    ? 'bg-red-950/70 hover:bg-red-900/80 border-red-500/35 text-rose-100 hover:border-red-400/70'
    : isNebula
    ? 'bg-violet-950/75 hover:bg-fuchsia-900/75 border-fuchsia-300/35 hover:border-sky-300/60 text-fuchsia-100'
    : isSimple
    ? 'bg-white/[0.08] hover:bg-white/[0.15] border-white/[0.16] text-white'
    : 'bg-cyan-950/70 hover:bg-cyan-900/80 border-cyan-500/30 text-cyan-200 hover:text-cyan-50';

  const bodySize = TEXT_SIZE_CLASSES[textSize] || TEXT_SIZE_CLASSES.medium;

  return (
    <div className={`relative my-3 overflow-hidden border w-full max-w-full ${wrapperClass}`}>
      {isUltron && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-red-500 to-transparent opacity-80"
        />
      )}
      <div className={`flex items-center justify-between gap-2 px-3.5 py-2 border-b text-[11px] font-mono ${headerClass}`}>
        <div className="flex items-center gap-1.5 min-w-0">
          <FileText className="w-3.5 h-3.5 shrink-0 opacity-85" />
          <span className="font-semibold tracking-wide truncate">{label}</span>
        </div>
        {!isIncomplete && (
          <button
            type="button"
            onClick={handleCopy}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-mono font-medium transition-colors cursor-pointer shrink-0 ${copyBtnClass}`}
            title="Copiar somente este bloco"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-300" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copiar</span>
              </>
            )}
          </button>
        )}
      </div>
      <div
        className={`px-4 py-3.5 text-slate-100 whitespace-pre-wrap break-words [overflow-wrap:anywhere] select-text ${
          isLiterary ? "font-['Lora',Georgia,serif] leading-[1.9] tracking-[0.008em] text-slate-50" : 'font-sans leading-relaxed'
        } ${bodySize}`}
      >
        {cleanContent}
      </div>
    </div>
  );
};

function getBlockThemePalette(theme: ThemeMode = 'cyber') {
  if (theme === 'ultron') {
    return {
      card: 'ultron-chamfer-sm border-red-500/40 bg-[#130306]/92 shadow-[0_0_20px_rgba(220,38,38,0.14)]',
      header: 'bg-[#24050b] border-red-500/25 text-rose-200',
      accent: 'text-red-400',
      accentBg: 'bg-red-500',
      bar: 'from-red-600 to-rose-400',
      border: 'border-red-500/25',
      rowEven: 'even:bg-red-950/15',
      rowHover: 'hover:bg-red-950/30',
      btn: 'bg-red-950/70 hover:bg-red-900/80 border-red-500/35 text-rose-100',
      badge: 'bg-red-950/85 border-red-500/45 text-rose-200',
      divider: 'border-red-500/25',
      bullet: 'bg-red-400 shadow-[0_0_6px_#ef4444]',
    };
  }
  if (theme === 'nebula') {
    return {
      card: 'rounded-2xl border-fuchsia-400/30 bg-gradient-to-br from-[#160633]/92 to-[#0b102c]/92 shadow-[0_10px_28px_rgba(139,92,246,0.2)] backdrop-blur-xl',
      header: 'bg-gradient-to-r from-[#24094a]/90 to-[#11153b]/85 border-fuchsia-400/25 text-fuchsia-100',
      accent: 'text-fuchsia-300',
      accentBg: 'bg-fuchsia-400',
      bar: 'from-violet-500 via-fuchsia-400 to-sky-400',
      border: 'border-fuchsia-400/20',
      rowEven: 'even:bg-fuchsia-950/15',
      rowHover: 'hover:bg-violet-950/35',
      btn: 'bg-violet-950/75 hover:bg-fuchsia-900/75 border-fuchsia-300/35 text-fuchsia-100',
      badge: 'bg-violet-950/85 border-fuchsia-400/40 text-fuchsia-200',
      divider: 'border-fuchsia-400/25',
      bullet: 'bg-fuchsia-400 shadow-[0_0_6px_#e879f9]',
    };
  }
  if (theme === 'simple') {
    return {
      card: 'rounded-2xl border-white/[0.12] bg-[#161a23]/92 shadow-[0_8px_24px_rgba(0,0,0,0.25)]',
      header: 'bg-white/[0.04] border-white/[0.1] text-slate-200',
      accent: 'text-slate-200',
      accentBg: 'bg-slate-300',
      bar: 'from-slate-300 to-white',
      border: 'border-white/[0.1]',
      rowEven: 'even:bg-white/[0.025]',
      rowHover: 'hover:bg-white/[0.06]',
      btn: 'bg-white/[0.08] hover:bg-white/[0.14] border-white/[0.15] text-white',
      badge: 'bg-white/[0.08] border-white/[0.18] text-slate-100',
      divider: 'border-white/[0.12]',
      bullet: 'bg-slate-300',
    };
  }
  return {
    card: 'rounded-2xl border-cyan-500/35 bg-gradient-to-b from-[#061224] to-[#040a16] shadow-[0_0_18px_rgba(6,182,212,0.1)]',
    header: 'bg-[#0a1e3b] border-cyan-400/30 text-cyan-200',
    accent: 'text-cyan-300',
    accentBg: 'bg-cyan-400',
    bar: 'from-cyan-500 to-sky-300',
    border: 'border-cyan-500/18',
    rowEven: 'even:bg-cyan-950/15',
    rowHover: 'hover:bg-cyan-950/35',
    btn: 'bg-cyan-950/75 hover:bg-cyan-900/80 border-cyan-500/30 text-cyan-200',
    badge: 'bg-cyan-950/90 border-cyan-500/40 text-cyan-300',
    divider: 'border-cyan-500/25',
    bullet: 'bg-cyan-400 shadow-[0_0_6px_#06b6d4]',
  };
}

const MetricsCardsBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const pal = getBlockThemePalette(theme);
  const items = content
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      if (line.includes('|')) {
        const [label, value, note] = line.split('|').map((s) => s.trim());
        return { label: label || '', value: value || label || '', note: note || '' };
      }
      const colon = line.match(/^([^:]{1,42}):\s*(.+)$/);
      if (colon) {
        return { label: colon[1].trim(), value: colon[2].trim(), note: '' };
      }
      return { label: '', value: line, note: '' };
    })
    .filter((it) => it.value)
    .slice(0, 8);
  if (items.length === 0) return null;

  return (
    <div className={`my-3 grid gap-2.5 ${items.length >= 3 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2'}`}>
      {items.map((item, i) => (
        <div key={i} className={`border p-3 flex flex-col gap-1 min-w-0 ${pal.card}`}>
          {item.label && (
            <span className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400 truncate">
              {item.label}
            </span>
          )}
          <span className={`text-lg sm:text-xl font-extrabold font-['Space_Grotesk'] leading-tight break-words ${pal.accent}`}>
            {item.value}
          </span>
          {item.note && <span className="text-[11px] text-slate-300 leading-snug break-words">{item.note}</span>}
        </div>
      ))}
    </div>
  );
};

const ProsConsBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const pal = getBlockThemePalette(theme);
  const pros: string[] = [];
  const cons: string[] = [];
  let section: 'pros' | 'cons' | null = null;

  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const norm = line
      .replace(/^\*+|\*+$/g, '')
      .replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s]+/gu, '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
    if (/^(?:\+\s*)?(?:pros?|vantagens?|pontos?\s+positivos?):?$/.test(norm)) {
      section = 'pros';
      continue;
    }
    if (/^(?:-\s*)?(?:contras?|desvantagens?|pontos?\s+negativos?):?$/.test(norm)) {
      section = 'cons';
      continue;
    }
    if (/^(?:pro|vantagem|\+)\s*[:\-]\s*/i.test(norm)) {
      pros.push(line.replace(/^(?:\*\*?)?(?:pr[oó]|vantagem|\+)\s*[:\-]\s*(?:\*\*?)?/i, '').trim());
    } else if (/^(?:contra|desvantagem|-)\s*[:\-]\s*/i.test(norm)) {
      cons.push(line.replace(/^(?:\*\*?)?(?:contra|desvantagem|-)\s*[:\-]\s*(?:\*\*?)?/i, '').trim());
    } else {
      const cleaned = line.replace(/^[-*•+]\s*/, '');
      if (section === 'cons') cons.push(cleaned);
      else pros.push(cleaned);
    }
  }
  if (pros.length === 0 && cons.length === 0) return null;

  return (
    <div className="my-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
      <div className={`border p-3.5 min-w-0 ${pal.card} !border-emerald-500/35`}>
        <div className="flex items-center gap-1.5 text-emerald-300 font-mono text-xs font-bold uppercase tracking-wider mb-2">
          <ThumbsUp className="w-3.5 h-3.5 shrink-0" />
          <span>Prós</span>
        </div>
        <div className="space-y-1.5 text-[13px] text-emerald-50/95">
          {pros.map((p, i) => (
            <div key={i} className="flex items-start gap-2">
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-1" />
              <span className="min-w-0 break-words">{parseInline(p)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className={`border p-3.5 min-w-0 ${pal.card} !border-rose-500/35`}>
        <div className="flex items-center gap-1.5 text-rose-300 font-mono text-xs font-bold uppercase tracking-wider mb-2">
          <ThumbsDown className="w-3.5 h-3.5 shrink-0" />
          <span>Contras</span>
        </div>
        <div className="space-y-1.5 text-[13px] text-rose-50/95">
          {cons.map((c, i) => (
            <div key={i} className="flex items-start gap-2">
              <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-1" />
              <span className="min-w-0 break-words">{parseInline(c)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const TimelineStepsBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const pal = getBlockThemePalette(theme);
  const steps = content
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line, idx) => {
      const cleaned = line.replace(/^[-*•]\s*/, '').replace(/^\d+[.)]\s*/, '');
      if (cleaned.includes('|')) {
        const [badge, title, desc] = cleaned.split('|').map((s) => s.trim());
        return { badge: badge || String(idx + 1), title: title || '', desc: desc || '' };
      }
      const colon = cleaned.match(/^([^:]{1,40}):\s*(.+)$/);
      if (colon) {
        return { badge: String(idx + 1), title: colon[1].trim(), desc: colon[2].trim() };
      }
      return { badge: String(idx + 1), title: cleaned, desc: '' };
    })
    .slice(0, 12);
  if (steps.length === 0) return null;

  return (
    <div className={`my-3 border p-3.5 ${pal.card}`}>
      <div className="space-y-0">
        {steps.map((s, i) => (
          <div key={i} className="flex items-stretch gap-3">
            <div className="flex flex-col items-center shrink-0">
              <span className={`min-w-6 h-6 px-1.5 rounded-full border flex items-center justify-center text-[10.5px] font-mono font-bold ${pal.badge}`}>
                {s.badge}
              </span>
              {i < steps.length - 1 && <span className={`w-[1.5px] flex-1 my-1 opacity-45 ${pal.accentBg}`} />}
            </div>
            <div className={`${i < steps.length - 1 ? 'pb-3' : 'pb-0.5'} flex-1 min-w-0`}>
              {s.title && <div className="font-semibold text-white text-[13.5px] leading-snug break-words">{parseInline(s.title)}</div>}
              {s.desc && <div className="text-[12.5px] text-slate-300 leading-relaxed mt-0.5 break-words">{parseInline(s.desc)}</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const ProgressBarsBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const pal = getBlockThemePalette(theme);
  const bars = content
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      if (line.includes('|')) {
        const [label, rawPct, note] = line.split('|').map((s) => s.trim());
        const num = Math.max(0, Math.min(100, parseFloat(String(rawPct || '0').replace(',', '.')) || 0));
        return { label: label || '', pct: num, note: note || '' };
      }
      const m = line.match(/^(.+?):\s*(\d{1,3}(?:[.,]\d+)?)\s*%?(?:\s*[-—]\s*(.*))?$/);
      if (m) {
        const num = Math.max(0, Math.min(100, parseFloat(m[2].replace(',', '.')) || 0));
        return { label: m[1].trim(), pct: num, note: (m[3] || '').trim() };
      }
      return null;
    })
    .filter((b): b is { label: string; pct: number; note: string } => Boolean(b))
    .slice(0, 10);
  if (bars.length === 0) return null;

  return (
    <div className={`my-3 border p-3.5 space-y-2.5 ${pal.card}`}>
      {bars.map((b, i) => (
        <div key={i} className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-100 truncate">{parseInline(b.label)}</span>
            <span className={`font-mono font-bold shrink-0 ${pal.accent}`}>{Math.round(b.pct)}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${pal.bar}`}
              style={{ width: `${b.pct}%` }}
            />
          </div>
          {b.note && <div className="text-[11px] text-slate-400 break-words">{parseInline(b.note)}</div>}
        </div>
      ))}
    </div>
  );
};

const CollapsibleBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const [open, setOpen] = useState(false);
  const pal = getBlockThemePalette(theme);
  const lines = content.replace(/^\r?\n/, '').split('\n');
  const title = (lines[0] || 'Ver detalhes').replace(/^#+\s*/, '').trim();
  const body = lines.slice(1).join('\n').trim();

  return (
    <div className={`my-2.5 border overflow-hidden ${pal.card}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[13px] font-semibold cursor-pointer transition-colors ${pal.header}`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Sparkles className={`w-3.5 h-3.5 shrink-0 ${pal.accent}`} />
          <span className="truncate">{title}</span>
        </span>
        <ChevronDown className={`w-4 h-4 shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && body && (
        <div className="px-4 py-3 text-[13px] text-slate-200 leading-relaxed">
          <FormattedText text={body} theme={theme} />
        </div>
      )}
    </div>
  );
};

const HighlightQuoteBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const [copied, setCopied] = useState(false);
  const pal = getBlockThemePalette(theme);
  const clean = content.replace(/^\r?\n/, '').trimEnd();

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(clean);
    if (ok) {
      cyberAudio.playCopy();
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div className={`my-3 border p-4 relative flex items-start gap-3 ${pal.card}`}>
      <Quote className={`w-5 h-5 shrink-0 mt-0.5 opacity-80 ${pal.accent}`} />
      <div className="flex-1 min-w-0 font-['Lora',Georgia,serif] italic text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
        {parseInline(clean)}
      </div>
      <button
        type="button"
        onClick={handleCopy}
        className={`px-2 py-1 rounded-md border text-[10.5px] font-mono shrink-0 cursor-pointer transition-colors ${pal.btn}`}
        title="Copiar destaque"
      >
        {copied ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
      </button>
    </div>
  );
};

const ImportantPanelBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const [copied, setCopied] = useState(false);
  const pal = getBlockThemePalette(theme);
  const rawLines = content.replace(/^\r?\n/, '').trimEnd().split('\n');
  const firstRaw = (rawLines[0] || '').trim();
  const hasCustomTitle =
    rawLines.length > 1 &&
    firstRaw.length > 0 &&
    firstRaw.length <= 72 &&
    (/^#+\s*/.test(firstRaw) || /^titulo\s*:\s*/i.test(firstRaw) || (/^\*\*[^*]+\*\*:?$/.test(firstRaw)));
  const title = hasCustomTitle
    ? firstRaw.replace(/^#+\s*/, '').replace(/^titulo\s*:\s*/i, '').replace(/^\*\*|\*\*:?$/g, '').replace(/^\[(.*)\]$/, '$1').trim()
    : 'Informação Importante';
  const body = (hasCustomTitle ? rawLines.slice(1).join('\n') : rawLines.join('\n')).trim();

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(`${title}\n${body}`);
    if (ok) {
      cyberAudio.playCopy();
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div
      className="my-3 p-3.5 sm:p-4 rounded-xl border border-l-4 border-cyan-400/50 border-l-cyan-400 bg-gradient-to-br from-cyan-950/45 to-[#041022]/90 text-cyan-50 shadow-[0_0_20px_rgba(6,182,212,0.16)] flex items-start gap-3 min-w-0"
    >
      <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border bg-cyan-500/15 border-cyan-400/40 text-cyan-300">
        <BookmarkCheck className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-cyan-300">
            {title}
          </span>
          <button
            type="button"
            onClick={handleCopy}
            className={`px-2 py-0.5 rounded-md border text-[10px] font-mono shrink-0 cursor-pointer transition-colors ${pal.btn}`}
            title="Copiar informação"
          >
            {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          </button>
        </div>
        <div className="text-[13px] sm:text-sm leading-relaxed break-words">
          <FormattedText text={body} theme={theme} />
        </div>
      </div>
    </div>
  );
};

const ConceptDefinitionBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const lines = content.replace(/^\r?\n/, '').trimEnd().split('\n');
  const title = (lines[0] || 'Conceito-chave')
    .replace(/^#+\s*/, '')
    .replace(/^(conceito|termo|defini[cç][aã]o)\s*:\s*/i, '')
    .replace(/^\[(.*)\]$/, '$1')
    .trim();
  const body = lines.slice(1).join('\n').trim();

  return (
    <div className="my-3 p-3.5 sm:p-4 rounded-xl border border-l-4 border-violet-400/45 border-l-violet-400 bg-gradient-to-br from-violet-950/40 to-[#0e0720]/90 text-violet-50 shadow-[0_0_20px_rgba(139,92,246,0.16)] flex items-start gap-3 min-w-0">
      <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 border bg-violet-500/15 border-violet-400/40 text-violet-300">
        <Brain className="w-4 h-4" />
      </div>
      <div className="flex-1 min-w-0 space-y-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border bg-violet-500/15 border-violet-400/35 text-violet-300">
            Conceito
          </span>
          <span className="font-bold text-[14px] sm:text-[15px] tracking-tight break-words">
            {parseInline(title)}
          </span>
        </div>
        {body && (
          <div className="text-[13px] sm:text-sm leading-relaxed break-words pt-0.5">
            <FormattedText text={body} theme={theme} />
          </div>
        )}
      </div>
    </div>
  );
};

const FormulaCardBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const [copied, setCopied] = useState(false);
  const lines = content
    .replace(/^\r?\n/, '')
    .trimEnd()
    .split('\n')
    .map((l) => l.trimEnd());
  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  const expr = firstNonEmptyIdx >= 0 ? lines[firstNonEmptyIdx].trim() : '';
  const notes = firstNonEmptyIdx >= 0 ? lines.slice(firstNonEmptyIdx + 1).join('\n').trim() : '';

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(expr || content.trim());
    if (ok) {
      cyberAudio.playCopy();
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div className="my-3 rounded-xl border border-teal-400/40 bg-gradient-to-br from-teal-950/35 to-[#041416]/90 text-teal-50 shadow-[0_0_18px_rgba(45,212,191,0.14)] overflow-hidden min-w-0">
      <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 border-b border-teal-500/25 bg-teal-950/60">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono font-bold uppercase tracking-wider text-teal-300">
          <Sigma className="w-3.5 h-3.5" />
          Fórmula / Equação
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="px-2 py-0.5 rounded-md border border-teal-400/35 bg-teal-950/70 text-teal-200 hover:bg-teal-900/70 text-[10px] font-mono cursor-pointer transition-colors"
          title="Copiar fórmula"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
        </button>
      </div>
      <div className="px-4 py-3.5 text-center overflow-x-auto">
        <div className="font-['JetBrains_Mono',monospace] text-[15px] sm:text-[17px] font-bold tracking-wide whitespace-pre-wrap break-words text-teal-100">
          {parseInline(expr)}
        </div>
      </div>
      {notes && (
        <div className="px-4 py-2.5 border-t border-teal-500/20 bg-black/20 text-slate-200 text-[12.5px] sm:text-[13px] leading-relaxed">
          <FormattedText text={notes} theme={theme} />
        </div>
      )}
    </div>
  );
};

const GlossaryBlock: React.FC<{ content: string; theme: ThemeMode }> = ({ content, theme }) => {
  const pal = getBlockThemePalette(theme);
  const items = content
    .replace(/^\r?\n/, '')
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const sepMatch = line.match(/^([^:|—–]+?)\s*(?::|\||—|–)\s*(.+)$/);
      if (sepMatch) {
        return { term: sepMatch[1].replace(/\*\*/g, '').trim(), desc: sepMatch[2].trim() };
      }
      return { term: '', desc: line };
    });

  if (items.length === 0) return null;

  return (
    <div className={`my-3 border overflow-hidden ${pal.card}`}>
      <div className={`flex items-center gap-2 px-3.5 py-2 border-b text-[11px] font-mono font-bold uppercase tracking-wider ${pal.header}`}>
        <BookOpen className={`w-3.5 h-3.5 ${pal.accent}`} />
        <span>Glossário Rápido</span>
      </div>
      <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map((it, i) => (
          <div
            key={i}
            className="p-2.5 rounded-lg border bg-white/[0.03] border-white/10 text-slate-200 text-[12.5px] leading-relaxed"
          >
            {it.term && (
              <div className={`font-bold text-[12.5px] mb-0.5 ${pal.accent}`}>
                {it.term}
              </div>
            )}
            <div className="break-words">{parseInline(it.desc)}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

const RichTableBlock: React.FC<{
  headers: string[];
  rows: string[][];
  theme: ThemeMode;
}> = ({ headers, rows, theme }) => {
  const [copied, setCopied] = useState(false);
  const pal = getBlockThemePalette(theme);

  const handleCopyTable = async () => {
    const tsv = [headers, ...rows].map((r) => r.join('\t')).join('\n');
    const ok = await copyTextToClipboard(tsv);
    if (ok) {
      cyberAudio.playCopy();
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div className={`my-3.5 w-full max-w-full overflow-hidden border ${pal.card}`}>
      <div className={`flex items-center justify-between gap-2 px-3 py-1.5 border-b text-[10.5px] font-mono ${pal.header}`}>
        <span className="inline-flex items-center gap-1.5 opacity-90">
          <TrendingUp className="w-3 h-3" />
          Tabela ({rows.length} {rows.length === 1 ? 'linha' : 'linhas'})
        </span>
        <button
          type="button"
          onClick={handleCopyTable}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] cursor-pointer transition-colors ${pal.btn}`}
          title="Copiar tabela para Excel ou planilhas"
        >
          {copied ? (
            <>
              <Check className="w-2.5 h-2.5 text-emerald-300" />
              <span>Copiada</span>
            </>
          ) : (
            <>
              <Copy className="w-2.5 h-2.5" />
              <span>Copiar</span>
            </>
          )}
        </button>
      </div>
      <div className="w-full overflow-x-auto">
        <table className="w-full table-auto text-left text-xs sm:text-[13px] font-sans border-collapse">
          <thead>
            <tr className={`border-b font-semibold font-mono ${pal.header}`}>
              {headers.map((h, hIdx) => (
                <th key={hIdx} className="px-3.5 py-2.5 break-words tracking-wide">
                  {parseInline(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={`divide-y ${pal.border}`}>
            {rows.map((row, rIdx) => (
              <tr key={rIdx} className={`transition-colors odd:bg-transparent ${pal.rowEven} ${pal.rowHover}`}>
                {headers.map((_, cIdx) => (
                  <td key={cIdx} className="px-3.5 py-2.5 text-slate-200 break-words align-top">
                    {parseInline(row[cIdx] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

interface CodeBlockProps {
  code: string;
  language: string;
  theme?: ThemeMode;
}

const CodeBlock: React.FC<CodeBlockProps> = ({ code, language, theme = 'cyber' }) => {
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const normalizedLang = language.trim().toLowerCase();
  const isHtml = normalizedLang === 'html' || normalizedLang === 'htm';
  const isUltron = theme === 'ultron';
  const isNebula = theme === 'nebula';
  const isSimple = theme === 'simple';

  const handleCopy = async () => {
    cyberAudio.playCopy();
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      className={`my-3 overflow-hidden border shadow-lg w-full max-w-full ${
        isUltron
          ? 'ultron-chamfer-sm border-red-500/40 bg-[#0d0204] shadow-red-950/30'
          : isNebula
          ? 'rounded-2xl border-fuchsia-400/30 bg-[#0c031e] shadow-[0_8px_28px_rgba(88,28,135,0.28)]'
          : isSimple
          ? 'rounded-2xl border-white/[0.11] bg-[#10131b] shadow-[0_8px_24px_rgba(0,0,0,0.34)]'
          : 'rounded-xl border-cyan-500/30 bg-[#060d1a] shadow-cyan-950/20'
      }`}
    >
      <div
        className={`flex items-center justify-between gap-2 px-3.5 py-2 border-b text-xs font-mono ${
          isUltron
            ? 'bg-[#1c0409] border-red-500/25 text-rose-300'
            : isNebula
            ? 'bg-gradient-to-r from-[#1a0638] to-[#0f1133] border-fuchsia-400/20 text-fuchsia-200'
            : isSimple
            ? 'bg-white/[0.03] border-white/[0.08] text-slate-300'
            : 'bg-[#0a1628] border-cyan-500/20 text-cyan-400'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 shrink-0 opacity-90" />
          <span className="uppercase tracking-wider font-semibold truncate">{language}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isHtml && (
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition-colors border text-xs shrink-0 ${
                showPreview
                  ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                  : isUltron
                  ? 'bg-red-950/60 hover:bg-red-900/60 text-rose-200 hover:text-white border-red-500/25'
                  : 'bg-cyan-950/60 hover:bg-cyan-900/60 text-cyan-300 hover:text-cyan-100 border-cyan-500/20'
              }`}
              title={showPreview ? 'Voltar para o código HTML' : 'Visualizar HTML em tempo real'}
            >
              {showPreview ? (
                <>
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Ver código</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  <span>Visualizar</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded transition-colors border text-xs shrink-0 cursor-pointer ${
              isUltron
                ? 'bg-red-950/65 hover:bg-red-900/70 text-rose-200 hover:text-white border-red-500/30'
                : isNebula
                ? 'bg-violet-950/70 hover:bg-fuchsia-900/75 text-fuchsia-100 hover:text-white border-fuchsia-300/30 hover:border-sky-300/55'
                : isSimple
                ? 'bg-white/10 hover:bg-white/15 text-slate-200 hover:text-white border-white/15'
                : 'bg-cyan-950/60 hover:bg-cyan-900/60 text-cyan-300 hover:text-cyan-100 border-cyan-500/20'
            }`}
            title="Copiar código"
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
        </div>
      </div>
      {isHtml && showPreview ? (
        <div className="w-full bg-white">
          <iframe
            srcDoc={code}
            sandbox="allow-scripts"
            title="Visualização HTML ao vivo"
            className="w-full h-80 border-0 block bg-white"
          />
        </div>
      ) : (
        <pre className="p-3.5 text-xs sm:text-[13px] font-mono text-cyan-100/90 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-w-full">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
};

interface FormattedTextProps {
  text: string;
  theme?: ThemeMode;
}

function splitMarkdownTableRow(rowLine: string): string[] {
  let clean = rowLine.trim();
  if (clean.startsWith('|')) clean = clean.slice(1);
  if (clean.endsWith('|') && !clean.endsWith('\\|')) clean = clean.slice(0, -1);
  const cells: string[] = [];
  let buf = '';
  for (let i = 0; i < clean.length; i++) {
    if (clean[i] === '\\' && clean[i + 1] === '|') {
      buf += '|';
      i++;
    } else if (clean[i] === '|') {
      cells.push(buf.trim());
      buf = '';
    } else {
      buf += clean[i];
    }
  }
  cells.push(buf.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') || !/[-–—]/.test(trimmed)) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length >= 2 && cells.every((c) => /^:?[-–—]+:?$/.test(c.trim()));
}

const FormattedText: React.FC<FormattedTextProps> = ({ text, theme = 'cyber' }) => {
  const pal = getBlockThemePalette(theme);
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      elements.push(<div key={`empty-${idx}`} className="h-1" />);
      idx++;
      continue;
    }

    if (/^(\*\*\*|---|___)$/.test(trimmed)) {
      elements.push(<div key={`hr-${idx}`} className={`my-3.5 border-t ${pal.divider}`} />);
      idx++;
      continue;
    }

    // Markdown Table Detection (works with OR without outer pipes!)
    if (trimmed.includes('|') && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1])) {
      const headers = splitMarkdownTableRow(trimmed);
      if (headers.length >= 2) {
        const rows: string[][] = [];
        let tIdx = idx + 2;
        while (tIdx < lines.length) {
          const rowTrimmed = lines[tIdx].trim();
          if (!rowTrimmed || !rowTrimmed.includes('|')) break;
          rows.push(splitMarkdownTableRow(rowTrimmed));
          tIdx++;
        }
        elements.push(
          <RichTableBlock key={`table-${idx}`} headers={headers} rows={rows} theme={theme} />
        );
        idx = tIdx;
        continue;
      }
    }

    // Headers
    if (trimmed.startsWith('### ')) {
      elements.push(
        <h3
          key={`h3-${idx}`}
          className={`text-[15px] sm:text-base font-bold font-['Space_Grotesk'] tracking-wide mt-3 mb-1 flex items-center gap-2 break-words ${pal.accent}`}
        >
          <span className={`inline-block w-1.5 h-3.5 rounded-sm shrink-0 ${pal.accentBg}`} />
          <span className="min-w-0">{parseInline(trimmed.substring(4))}</span>
        </h3>
      );
      idx++;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      elements.push(
        <h2
          key={`h2-${idx}`}
          className={`text-base sm:text-lg font-bold text-slate-100 font-['Space_Grotesk'] tracking-wide mt-3.5 mb-1.5 pb-1 border-b flex items-center gap-2 break-words ${pal.divider}`}
        >
          <span className={`inline-block w-2 h-4 rounded-sm shrink-0 ${pal.accentBg}`} />
          <span className="min-w-0">{parseInline(trimmed.substring(3))}</span>
        </h2>
      );
      idx++;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      elements.push(
        <h1
          key={`h1-${idx}`}
          className={`text-lg sm:text-xl font-extrabold text-white font-['Space_Grotesk'] tracking-wide mt-4 mb-2 pb-1 border-b flex items-center gap-2 break-words ${pal.divider}`}
        >
          <span className={`inline-block w-2.5 h-5 rounded-sm shrink-0 ${pal.accentBg}`} />
          <span className="min-w-0">{parseInline(trimmed.substring(2))}</span>
        </h1>
      );
      idx++;
      continue;
    }

    // Multi-line Callouts, Quadros & Blockquotes
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      let qIdx = idx;
      while (qIdx < lines.length && lines[qIdx].trim().startsWith('>')) {
        quoteLines.push(lines[qIdx].trim().replace(/^>\s?/, ''));
        qIdx++;
      }

      const firstLine = quoteLines[0] || '';
      const combinedLower = quoteLines.join('\n').toLowerCase();

      const renderQuoteInner = (linesToRender: string[]) => (
        <div className="space-y-1.5 min-w-0 flex-1 leading-relaxed break-words">
          {linesToRender.map((ql, lIdx) => {
            const cleanQl = ql.trim();
            if (!cleanQl) return <div key={lIdx} className="h-1" />;
            if (cleanQl.startsWith('- ') || cleanQl.startsWith('* ')) {
              return (
                <div key={lIdx} className="flex items-start gap-2 pl-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-current opacity-80 mt-2 shrink-0" />
                  <span className="flex-1 min-w-0">{parseInline(cleanQl.slice(2))}</span>
                </div>
              );
            }
            return <div key={lIdx}>{parseInline(cleanQl)}</div>;
          })}
        </div>
      );

      if (
        combinedLower.startsWith('[!warning]') ||
        combinedLower.startsWith('[!cuidado]') ||
        combinedLower.startsWith('[!aviso]') ||
        combinedLower.startsWith('[!alerta]') ||
        firstLine.toLowerCase().includes('**atenção:**') ||
        firstLine.toLowerCase().includes('**aviso:**') ||
        firstLine.toLowerCase().includes('**alerta:**') ||
        firstLine.toLowerCase().includes('**cuidado:**') ||
        firstLine.includes('⚠️') ||
        firstLine.includes('🚨')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(warning|cuidado|aviso|alerta)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-warn-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-amber-500/40 border-l-4 border-l-amber-400 bg-gradient-to-br from-amber-950/35 to-[#120b03]/90 text-amber-100 text-[13px] sm:text-sm shadow-[0_0_16px_rgba(245,158,11,0.14)] flex items-start gap-2.5 min-w-0"
          >
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!erro]') ||
        combinedLower.startsWith('[!error]') ||
        combinedLower.startsWith('[!perigo]') ||
        combinedLower.startsWith('[!danger]')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(erro|error|perigo|danger)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-err-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-rose-500/45 border-l-4 border-l-rose-400 bg-gradient-to-br from-rose-950/35 to-[#140407]/90 text-rose-100 text-[13px] sm:text-sm flex items-start gap-2.5 min-w-0"
          >
            <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!sucesso]') ||
        combinedLower.startsWith('[!success]') ||
        combinedLower.startsWith('[!ok]') ||
        combinedLower.startsWith('[!concluido]')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(sucesso|success|ok|concluido)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-ok-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-emerald-500/45 border-l-4 border-l-emerald-400 bg-gradient-to-br from-emerald-950/35 to-[#03120c]/90 text-emerald-100 text-[13px] sm:text-sm flex items-start gap-2.5 min-w-0"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!tip]') ||
        combinedLower.startsWith('[!dica]') ||
        firstLine.toLowerCase().includes('**dica:**') ||
        firstLine.includes('💡')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(tip|dica)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-tip-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-emerald-500/40 border-l-4 border-l-emerald-400 bg-gradient-to-br from-emerald-950/35 to-[#03120c]/90 text-emerald-100 text-[13px] sm:text-sm shadow-[0_0_16px_rgba(52,211,153,0.14)] flex items-start gap-2.5 min-w-0"
          >
            <Lightbulb className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!conceito]') ||
        combinedLower.startsWith('[!definicao]') ||
        combinedLower.startsWith('[!definição]') ||
        firstLine.toLowerCase().includes('**conceito-chave:**') ||
        firstLine.toLowerCase().includes('**conceito:**') ||
        firstLine.toLowerCase().includes('**definição:**') ||
        firstLine.toLowerCase().includes('**definicao:**') ||
        firstLine.includes('🧠')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(conceito|definicao|definição)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-concept-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-violet-400/45 border-l-4 border-l-violet-400 bg-gradient-to-br from-violet-950/40 to-[#0e0720]/90 text-violet-100 text-[13px] sm:text-sm shadow-[0_0_16px_rgba(139,92,246,0.16)] flex items-start gap-2.5 min-w-0"
          >
            <Brain className="w-4 h-4 text-violet-300 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!formula]') ||
        combinedLower.startsWith('[!equacao]') ||
        combinedLower.startsWith('[!equação]') ||
        firstLine.toLowerCase().includes('**fórmula:**') ||
        firstLine.toLowerCase().includes('**formula:**') ||
        firstLine.toLowerCase().includes('**equação:**') ||
        firstLine.includes('🧮')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(formula|equacao|equação)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-formula-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-teal-400/45 border-l-4 border-l-teal-400 bg-gradient-to-br from-teal-950/40 to-[#041416]/90 text-teal-100 text-[13px] sm:text-sm shadow-[0_0_16px_rgba(45,212,191,0.14)] flex items-start gap-2.5 min-w-0"
          >
            <Sigma className="w-4 h-4 text-teal-300 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!curiosidade]') ||
        combinedLower.startsWith('[!sabia]') ||
        firstLine.toLowerCase().includes('**curiosidade:**') ||
        firstLine.toLowerCase().includes('**você sabia?:**') ||
        firstLine.toLowerCase().includes('**você sabia:**') ||
        firstLine.toLowerCase().includes('**fato histórico:**') ||
        firstLine.toLowerCase().includes('**fato historico:**') ||
        firstLine.includes('✨')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(curiosidade|sabia)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-cur-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-amber-400/45 border-l-4 border-l-amber-400 bg-gradient-to-br from-amber-950/35 to-[#150e02]/90 text-amber-100 text-[13px] sm:text-sm shadow-[0_0_16px_rgba(251,191,36,0.15)] flex items-start gap-2.5 min-w-0"
          >
            <Sparkles className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!regra]') ||
        combinedLower.startsWith('[!macete]') ||
        combinedLower.startsWith('[!prova]') ||
        firstLine.toLowerCase().includes('**regra de ouro:**') ||
        firstLine.toLowerCase().includes('**macete:**') ||
        firstLine.toLowerCase().includes('**dica de prova:**') ||
        firstLine.toLowerCase().includes('**cai na prova:**') ||
        firstLine.includes('🎯')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(regra|macete|prova)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-rule-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-fuchsia-400/50 border-l-4 border-l-fuchsia-400 bg-gradient-to-br from-fuchsia-950/40 to-[#14041a]/90 text-fuchsia-100 text-[13px] sm:text-sm shadow-[0_0_16px_rgba(217,70,239,0.16)] flex items-start gap-2.5 min-w-0"
          >
            <Target className="w-4 h-4 text-fuchsia-300 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!exemplo]') ||
        firstLine.toLowerCase().includes('**exemplo:**') ||
        firstLine.toLowerCase().includes('**na prática:**') ||
        firstLine.toLowerCase().includes('**aplicação:**') ||
        firstLine.includes('📝')
      ) {
        const cleanedLines = [
          firstLine.replace(/^\[!(exemplo)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-ex-${idx}`}
            className="my-2.5 p-3.5 rounded-xl border border-sky-400/45 border-l-4 border-l-sky-400 bg-gradient-to-br from-sky-950/35 to-[#061224]/90 text-sky-100 text-[13px] sm:text-sm shadow-[0_0_16px_rgba(56,189,248,0.14)] flex items-start gap-2.5 min-w-0"
          >
            <BookOpen className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      if (
        combinedLower.startsWith('[!important]') ||
        combinedLower.startsWith('[!destaque]') ||
        combinedLower.startsWith('[!note]') ||
        combinedLower.startsWith('[!info]') ||
        combinedLower.startsWith('[!essencial]') ||
        combinedLower.startsWith('[!resumo]') ||
        combinedLower.startsWith('[!quadro]') ||
        firstLine.toLowerCase().includes('**importante:**') ||
        firstLine.toLowerCase().includes('**informação importante:**') ||
        firstLine.toLowerCase().includes('**informações importantes:**') ||
        firstLine.toLowerCase().includes('**pontos importantes:**') ||
        firstLine.toLowerCase().includes('**vale lembrar:**') ||
        firstLine.toLowerCase().includes('**não esqueça:**') ||
        firstLine.toLowerCase().includes('**nao esqueca:**') ||
        firstLine.toLowerCase().includes('**nota:**') ||
        firstLine.toLowerCase().includes('**nota importante:**') ||
        firstLine.toLowerCase().includes('**lembrete:**') ||
        firstLine.toLowerCase().includes('**destaque:**') ||
        firstLine.toLowerCase().includes('**essencial:**') ||
        firstLine.toLowerCase().includes('**resumo:**') ||
        firstLine.toLowerCase().includes('**resumo rápido:**') ||
        firstLine.toLowerCase().includes('**quadro:**') ||
        firstLine.toLowerCase().includes('**ponto-chave:**') ||
        firstLine.includes('ℹ️') ||
        firstLine.includes('📌') ||
        firstLine.includes('🔥') ||
        firstLine.includes('📊')
      ) {
        const isHot =
          combinedLower.startsWith('[!essencial]') ||
          firstLine.toLowerCase().includes('**essencial:**') ||
          firstLine.includes('🔥');
        const isQuadro =
          combinedLower.startsWith('[!quadro]') ||
          combinedLower.startsWith('[!resumo]') ||
          firstLine.toLowerCase().includes('**resumo') ||
          firstLine.toLowerCase().includes('**quadro') ||
          firstLine.includes('📌') ||
          firstLine.includes('📊');
        const cleanedLines = [
          firstLine.replace(/^\[!(important|destaque|note|info|essencial|resumo|quadro)\]\s*/i, ''),
          ...quoteLines.slice(1),
        ];
        elements.push(
          <div
            key={`callout-imp-${idx}`}
            className={`my-2.5 p-3.5 rounded-xl border border-l-4 text-[13px] sm:text-sm flex items-start gap-2.5 min-w-0 ${
              isHot
                ? 'border-fuchsia-400/50 border-l-fuchsia-400 bg-gradient-to-br from-fuchsia-950/35 to-[#120416]/90 text-fuchsia-100 shadow-[0_0_18px_rgba(217,70,239,0.16)]'
                : isQuadro
                ? 'border-sky-400/45 border-l-sky-400 bg-gradient-to-br from-sky-950/35 to-[#061224]/90 text-sky-100 shadow-[0_0_18px_rgba(56,189,248,0.14)]'
                : 'border-cyan-400/50 border-l-cyan-400 bg-gradient-to-br from-cyan-950/40 to-[#041022]/90 text-cyan-100 shadow-[0_0_18px_rgba(6,182,212,0.18)]'
            }`}
          >
            {isHot ? (
              <Flame className="w-4 h-4 text-fuchsia-300 shrink-0 mt-0.5" />
            ) : isQuadro ? (
              <Pin className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
            ) : (
              <BookmarkCheck className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
            )}
            {renderQuoteInner(cleanedLines)}
          </div>
        );
        idx = qIdx;
        continue;
      }

      elements.push(
        <blockquote
          key={`quote-${idx}`}
          className="pl-3.5 pr-3 py-2 border-l-2 border-cyan-400 bg-cyan-950/20 text-cyan-100/95 rounded-r-xl my-2.5 text-[13px] sm:text-sm leading-relaxed break-words"
        >
          {renderQuoteInner(quoteLines)}
        </blockquote>
      );
      idx = qIdx;
      continue;
    }

    // Checklists (- [ ] or - [x])
    const checkMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (checkMatch) {
      const checked = checkMatch[1].toLowerCase() === 'x';
      elements.push(
        <div key={`check-${idx}`} className="flex items-start gap-2.5 pl-1 my-1 min-w-0">
          <span
            className={`mt-1 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
              checked
                ? 'bg-emerald-500/25 border-emerald-400 text-emerald-300'
                : 'bg-black/30 border-cyan-500/40 text-transparent'
            }`}
          >
            <Check className="w-3 h-3" />
          </span>
          <div
            className={`flex-1 min-w-0 leading-relaxed break-words ${
              checked ? 'line-through text-slate-400' : ''
            }`}
          >
            {parseInline(checkMatch[2])}
          </div>
        </div>
      );
      idx++;
      continue;
    }

    // Bullet lists
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      elements.push(
        <div key={`bullet-${idx}`} className="flex items-start gap-2.5 pl-1.5 my-1 min-w-0">
          <span className={`w-1.5 h-1.5 rounded-full mt-2 shrink-0 ${pal.bullet}`} />
          <div className="flex-1 min-w-0 leading-relaxed break-words">
            {parseInline(trimmed.substring(2))}
          </div>
        </div>
      );
      idx++;
      continue;
    }

    // Numbered lists
    const matchNum = trimmed.match(/^(\d+)\.\s+(.*)$/);
    if (matchNum) {
      elements.push(
        <div key={`num-${idx}`} className="flex items-start gap-2.5 pl-1.5 my-1 min-w-0">
          <span className={`font-mono text-[11px] font-bold border px-1.5 py-0.5 rounded shrink-0 ${pal.badge}`}>
            {matchNum[1]}
          </span>
          <div className="flex-1 min-w-0 leading-relaxed break-words">
            {parseInline(matchNum[2])}
          </div>
        </div>
      );
      idx++;
      continue;
    }

    // Standard paragraph
    elements.push(
      <p key={`p-${idx}`} className="leading-relaxed text-slate-200 break-words [overflow-wrap:anywhere]">
        {parseInline(rawLine)}
      </p>
    );
    idx++;
  }

  return <div className="space-y-2 min-w-0 w-full">{elements}</div>;
};

const CopyableCode: React.FC<{ code: string }> = ({ code }) => {
  const [copied, setCopied] = useState(false);

  const handleClick = async (e: React.MouseEvent) => {
    const sel = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
    if (sel && sel.trim().length > 0) return;
    e.stopPropagation();
    const ok = await copyTextToClipboard(code);
    if (ok) {
      cyberAudio.playCopy();
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <code
      onClick={handleClick}
      title="Clique para copiar apenas este termo"
      className={`px-1.5 py-0.5 rounded font-mono text-xs border break-all cursor-pointer transition-colors inline-flex items-center gap-1 align-baseline ${
        copied
          ? 'bg-emerald-950/90 text-emerald-200 border-emerald-400/60'
          : 'bg-cyan-950/90 hover:bg-cyan-900/90 text-cyan-300 border-cyan-500/30 hover:border-cyan-400/60'
      }`}
    >
      <span>{code}</span>
      {copied && <Check className="w-2.5 h-2.5 text-emerald-400 inline shrink-0" />}
    </code>
  );
};

const HIGHLIGHT_COLOR_CLASSES: Record<string, string> = {
  amarelo:
    'bg-yellow-300/20 text-yellow-100 border-b-[2px] border-yellow-300/90 shadow-[0_1px_8px_rgba(253,224,71,0.18)]',
  amber:
    'bg-amber-300/20 text-amber-100 border-b-[2px] border-amber-300/90 shadow-[0_1px_8px_rgba(251,191,36,0.18)]',
  yellow:
    'bg-yellow-300/20 text-yellow-100 border-b-[2px] border-yellow-300/90 shadow-[0_1px_8px_rgba(253,224,71,0.18)]',
  dourado:
    'bg-amber-400/20 text-amber-100 border-b-[2px] border-amber-400/90 shadow-[0_1px_8px_rgba(251,191,36,0.22)]',
  gold:
    'bg-amber-400/20 text-amber-100 border-b-[2px] border-amber-400/90 shadow-[0_1px_8px_rgba(251,191,36,0.22)]',
  ouro:
    'bg-amber-400/20 text-amber-100 border-b-[2px] border-amber-400/90 shadow-[0_1px_8px_rgba(251,191,36,0.22)]',
  verde:
    'bg-emerald-400/18 text-emerald-100 border-b-[2px] border-emerald-400/90 shadow-[0_1px_8px_rgba(16,185,129,0.18)]',
  green:
    'bg-emerald-400/18 text-emerald-100 border-b-[2px] border-emerald-400/90 shadow-[0_1px_8px_rgba(16,185,129,0.18)]',
  emerald:
    'bg-emerald-400/18 text-emerald-100 border-b-[2px] border-emerald-400/90 shadow-[0_1px_8px_rgba(16,185,129,0.18)]',
  lima:
    'bg-lime-400/18 text-lime-100 border-b-[2px] border-lime-400/90 shadow-[0_1px_8px_rgba(163,230,53,0.18)]',
  lime:
    'bg-lime-400/18 text-lime-100 border-b-[2px] border-lime-400/90 shadow-[0_1px_8px_rgba(163,230,53,0.18)]',
  vermelho:
    'bg-red-500/20 text-red-100 border-b-[2px] border-red-400/90 shadow-[0_1px_8px_rgba(239,68,68,0.22)]',
  red:
    'bg-red-500/20 text-red-100 border-b-[2px] border-red-400/90 shadow-[0_1px_8px_rgba(239,68,68,0.22)]',
  roxo:
    'bg-purple-400/22 text-purple-100 border-b-[2px] border-purple-400/90 shadow-[0_1px_8px_rgba(168,85,247,0.2)]',
  purple:
    'bg-purple-400/22 text-purple-100 border-b-[2px] border-purple-400/90 shadow-[0_1px_8px_rgba(168,85,247,0.2)]',
  violeta:
    'bg-violet-400/22 text-violet-100 border-b-[2px] border-violet-400/90 shadow-[0_1px_8px_rgba(139,92,246,0.2)]',
  violet:
    'bg-violet-400/22 text-violet-100 border-b-[2px] border-violet-400/90 shadow-[0_1px_8px_rgba(139,92,246,0.2)]',
  indigo:
    'bg-indigo-400/22 text-indigo-100 border-b-[2px] border-indigo-400/90 shadow-[0_1px_8px_rgba(99,102,241,0.2)]',
  anil:
    'bg-indigo-400/22 text-indigo-100 border-b-[2px] border-indigo-400/90 shadow-[0_1px_8px_rgba(99,102,241,0.2)]',
  rosa:
    'bg-rose-400/18 text-rose-100 border-b-[2px] border-rose-400/90 shadow-[0_1px_8px_rgba(244,63,94,0.18)]',
  pink:
    'bg-pink-400/20 text-pink-100 border-b-[2px] border-pink-400/90 shadow-[0_1px_8px_rgba(236,72,153,0.2)]',
  rose:
    'bg-rose-400/18 text-rose-100 border-b-[2px] border-rose-400/90 shadow-[0_1px_8px_rgba(244,63,94,0.18)]',
  magenta:
    'bg-fuchsia-400/20 text-fuchsia-100 border-b-[2px] border-fuchsia-400/90 shadow-[0_1px_8px_rgba(232,121,249,0.2)]',
  azul:
    'bg-cyan-400/20 text-cyan-100 border-b-[2px] border-cyan-400/90 shadow-[0_1px_8px_rgba(34,211,238,0.2)]',
  blue:
    'bg-sky-400/20 text-sky-100 border-b-[2px] border-sky-400/90 shadow-[0_1px_8px_rgba(56,189,248,0.2)]',
  ciano:
    'bg-cyan-400/20 text-cyan-100 border-b-[2px] border-cyan-400/90 shadow-[0_1px_8px_rgba(34,211,238,0.2)]',
  cyan:
    'bg-cyan-400/20 text-cyan-100 border-b-[2px] border-cyan-400/90 shadow-[0_1px_8px_rgba(34,211,238,0.2)]',
  turquesa:
    'bg-teal-400/20 text-teal-100 border-b-[2px] border-teal-400/90 shadow-[0_1px_8px_rgba(45,212,191,0.2)]',
  teal:
    'bg-teal-400/20 text-teal-100 border-b-[2px] border-teal-400/90 shadow-[0_1px_8px_rgba(45,212,191,0.2)]',
  laranja:
    'bg-orange-400/20 text-orange-100 border-b-[2px] border-orange-400/90 shadow-[0_1px_8px_rgba(251,146,60,0.2)]',
  orange:
    'bg-orange-400/20 text-orange-100 border-b-[2px] border-orange-400/90 shadow-[0_1px_8px_rgba(251,146,60,0.2)]',
  cinza:
    'bg-slate-400/20 text-slate-100 border-b-[2px] border-slate-400/80',
  gray:
    'bg-slate-400/20 text-slate-100 border-b-[2px] border-slate-400/80',
  grey:
    'bg-slate-400/20 text-slate-100 border-b-[2px] border-slate-400/80',
  prata:
    'bg-slate-300/20 text-slate-50 border-b-[2px] border-slate-300/85',
  silver:
    'bg-slate-300/20 text-slate-50 border-b-[2px] border-slate-300/85',
  branco:
    'bg-white/15 text-white border-b-[2px] border-white/75',
  white:
    'bg-white/15 text-white border-b-[2px] border-white/75',
  esmeralda:
    'bg-emerald-400/20 text-emerald-100 border-b-[2px] border-emerald-300/90 shadow-[0_1px_8px_rgba(52,211,153,0.2)]',
  celeste:
    'bg-sky-400/20 text-sky-100 border-b-[2px] border-sky-300/90 shadow-[0_1px_8px_rgba(56,189,248,0.2)]',
  cereja:
    'bg-rose-500/20 text-rose-100 border-b-[2px] border-rose-400/90 shadow-[0_1px_8px_rgba(244,63,94,0.22)]',
  lavanda:
    'bg-violet-300/22 text-violet-100 border-b-[2px] border-violet-300/90 shadow-[0_1px_8px_rgba(167,139,250,0.2)]',
  salmao:
    'bg-orange-300/20 text-orange-100 border-b-[2px] border-rose-300/85 shadow-[0_1px_8px_rgba(251,146,60,0.18)]',
};

const HIGHLIGHT_COLOR_LABELS: Record<string, string> = {
  amarelo: 'Amarelo',
  amber: 'Âmbar',
  yellow: 'Amarelo',
  dourado: 'Dourado',
  gold: 'Dourado',
  ouro: 'Dourado',
  verde: 'Verde',
  green: 'Verde',
  emerald: 'Verde',
  lima: 'Lima',
  lime: 'Lima',
  vermelho: 'Vermelho',
  red: 'Vermelho',
  roxo: 'Roxo',
  purple: 'Roxo',
  violeta: 'Violeta',
  violet: 'Violeta',
  indigo: 'Índigo',
  anil: 'Anil',
  rosa: 'Rosa',
  pink: 'Rosa',
  rose: 'Rosa',
  magenta: 'Magenta',
  azul: 'Azul',
  blue: 'Azul',
  ciano: 'Ciano',
  cyan: 'Ciano',
  turquesa: 'Turquesa',
  teal: 'Turquesa',
  laranja: 'Laranja',
  orange: 'Laranja',
  cinza: 'Cinza',
  gray: 'Cinza',
  grey: 'Cinza',
  prata: 'Prata',
  silver: 'Prata',
  branco: 'Branco',
  white: 'Branco',
  esmeralda: 'Esmeralda',
  celeste: 'Celeste',
  cereja: 'Cereja',
  lavanda: 'Lavanda',
  salmao: 'Salmão',
};

const COLOR_PREFIX_KEYS = Object.keys(HIGHLIGHT_COLOR_CLASSES).join('|');
const COLOR_PREFIX_REGEX = new RegExp(
  `^\\s*(?:\\*\\*(${COLOR_PREFIX_KEYS})(?:\\s*:\\s*\\*\\*|\\*\\*\\s*:)|(${COLOR_PREFIX_KEYS})\\s*:)\\s*([\\s\\S]+?)\\s*$`,
  'i'
);

const CopyableMark: React.FC<{ raw: string }> = ({ raw }) => {
  const [copied, setCopied] = useState(false);
  const trimmedRaw = raw.trim();
  const normalizedForLookup = trimmedRaw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const colorMatch = normalizedForLookup.match(COLOR_PREFIX_REGEX);
  const rawPrefixMatch = trimmedRaw.match(
    /^\s*(?:\*\*[a-zA-ZÀ-ÿ_-]+(?:\s*:\s*\*\*|\*\*\s*:)|[a-zA-ZÀ-ÿ_-]+\s*:)\s*([\s\S]+?)\s*$/
  );
  const matchedColor = colorMatch ? colorMatch[1] || colorMatch[2] : null;
  const colorKey = matchedColor ? matchedColor.toLowerCase() : 'azul';
  const cleanText =
    colorMatch && rawPrefixMatch
      ? rawPrefixMatch[1].trim()
      : colorMatch
      ? colorMatch[3].trim()
      : trimmedRaw;
  const colorClass = HIGHLIGHT_COLOR_CLASSES[colorKey] || HIGHLIGHT_COLOR_CLASSES.azul;
  const plainCopy = cleanText.replace(/\*\*|__|~~|<u>|<\/u>|\*/g, '').trim();

  const handleClick = async (e: React.MouseEvent) => {
    const sel = typeof window !== 'undefined' ? window.getSelection()?.toString() : '';
    if (sel && sel.trim().length > 0) return;
    e.stopPropagation();
    const ok = await copyTextToClipboard(plainCopy);
    if (ok) {
      cyberAudio.playCopy();
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <mark
      onClick={handleClick}
      title={`Destaque ${HIGHLIGHT_COLOR_LABELS[colorKey] || 'colorido'} — clique para copiar`}
      className={`${colorClass} font-semibold px-1.5 py-0.5 rounded mx-0.5 inline cursor-pointer hover:brightness-110 transition-all`}
    >
      {parseInline(cleanText, 1)}
      {copied && <Check className="w-3 h-3 text-emerald-300 inline ml-1 align-middle" />}
    </mark>
  );
};

function parseInline(text: string, depth = 0): React.ReactNode[] {
  if (!text) return [];
  if (depth > 4) return [text];

  const parts: React.ReactNode[] = [];
  let remaining = text;
  let keyIndex = 0;

  const pattern =
    /(`[^`\n]+`|==[^=\n]+==|\[\[[^\]\n]+\]\]|<kbd>[^<\n]+<\/kbd>|<sup>[^<\n]+<\/sup>|<sub>[^<\n]+<\/sub>|<small>[^<\n]+<\/small>|\*\*[^\n]+?\*\*|__[^\n]+?__|<u>[^\n]+?<\/u>|~~[^\n]+?~~|\*(?!\s)[^*\n]+?(?<!\s)\*|\[[^\]\n]+\]\([^)\n]+\)|\[(DESTAQUE|IMPORTANTE|ATENÇÃO|DICA|NOTA|CRÍTICO|RESULTADO|ESSENCIAL|EXEMPLO|RESUMO|SUCESSO|NOVO|ATUAL|CONCEITO|FÓRMULA|FORMULA|CURIOSIDADE|PROVA|MACETE|REGRA|HISTÓRIA|HISTORIA|DEFINIÇÃO|DEFINICAO|LEMBRETE|BÔNUS|BONUS)\])/;

  let safetyIterations = 0;
  while (remaining.length > 0) {
    if (++safetyIterations > 300) {
      parts.push(remaining);
      break;
    }
    const match = remaining.match(pattern);
    if (!match || match.index === undefined) {
      parts.push(remaining);
      break;
    }

    if (match.index > 0) {
      parts.push(remaining.substring(0, match.index));
    }

    const matchedStr = match[0];

    if (matchedStr.startsWith('`') && matchedStr.endsWith('`')) {
      const code = matchedStr.slice(1, -1);
      parts.push(<CopyableCode key={keyIndex++} code={code} />);
    } else if (matchedStr.startsWith('==') && matchedStr.endsWith('==')) {
      const highlighted = matchedStr.slice(2, -2);
      parts.push(<CopyableMark key={keyIndex++} raw={highlighted} />);
    } else if (
      (matchedStr.startsWith('[[') && matchedStr.endsWith(']]')) ||
      (matchedStr.startsWith('<kbd>') && matchedStr.endsWith('</kbd>'))
    ) {
      const keyLabel = matchedStr.startsWith('<kbd>')
        ? matchedStr.slice(5, -6).trim()
        : matchedStr.slice(2, -2).trim();
      parts.push(
        <kbd
          key={keyIndex++}
          className="inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md border border-slate-400/50 border-b-2 border-b-slate-500/70 bg-slate-800/80 text-slate-100 font-['JetBrains_Mono',monospace] text-[11px] font-semibold leading-tight shadow-sm align-baseline"
        >
          {keyLabel}
        </kbd>
      );
    } else if (matchedStr.startsWith('<sup>') && matchedStr.endsWith('</sup>')) {
      parts.push(
        <sup key={keyIndex++} className="text-[0.72em] leading-none align-super font-semibold text-cyan-200">
          {matchedStr.slice(5, -6)}
        </sup>
      );
    } else if (matchedStr.startsWith('<sub>') && matchedStr.endsWith('</sub>')) {
      parts.push(
        <sub key={keyIndex++} className="text-[0.72em] leading-none align-sub font-semibold text-cyan-200">
          {matchedStr.slice(5, -6)}
        </sub>
      );
    } else if (matchedStr.startsWith('<small>') && matchedStr.endsWith('</small>')) {
      parts.push(
        <small key={keyIndex++} className="text-[0.82em] text-slate-400 font-normal">
          {parseInline(matchedStr.slice(7, -8), depth + 1)}
        </small>
      );
    } else if (matchedStr.startsWith('**') && matchedStr.endsWith('**')) {
      const boldText = matchedStr.slice(2, -2);
      parts.push(
        <strong
          key={keyIndex++}
          className="font-bold text-white tracking-[0.01em] drop-shadow-[0_0_8px_rgba(255,255,255,0.16)]"
        >
          {parseInline(boldText, depth + 1)}
        </strong>
      );
    } else if (
      (matchedStr.startsWith('__') && matchedStr.endsWith('__')) ||
      (matchedStr.startsWith('<u>') && matchedStr.endsWith('</u>'))
    ) {
      const underlinedText = matchedStr.startsWith('<u>')
        ? matchedStr.slice(3, -4)
        : matchedStr.slice(2, -2);
      parts.push(
        <span
          key={keyIndex++}
          className="underline decoration-2 decoration-cyan-400/80 underline-offset-4 text-white font-medium"
        >
          {parseInline(underlinedText, depth + 1)}
        </span>
      );
    } else if (matchedStr.startsWith('~~') && matchedStr.endsWith('~~')) {
      const strikeText = matchedStr.slice(2, -2);
      parts.push(
        <span key={keyIndex++} className="line-through text-slate-500 opacity-75">
          {parseInline(strikeText, depth + 1)}
        </span>
      );
    } else if (matchedStr.startsWith('*') && matchedStr.endsWith('*')) {
      const italicText = matchedStr.slice(1, -1);
      parts.push(
        <em key={keyIndex++} className="italic text-slate-300">
          {parseInline(italicText, depth + 1)}
        </em>
      );
    } else if (matchedStr.startsWith('[') && !matchedStr.includes('](')) {
      const badgeText = matchedStr.slice(1, -1).toUpperCase();
      let badgeStyle = 'bg-cyan-950/80 border-cyan-500/40 text-cyan-300';
      if (badgeText.includes('ATENÇÃO') || badgeText.includes('CRÍTICO')) {
        badgeStyle = 'bg-rose-950/80 border-rose-500/40 text-rose-300';
      } else if (badgeText.includes('DICA') || badgeText.includes('RESULTADO') || badgeText.includes('SUCESSO') || badgeText.includes('BÔNUS') || badgeText.includes('BONUS')) {
        badgeStyle = 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300';
      } else if (badgeText.includes('DESTAQUE') || badgeText.includes('NOVO') || badgeText.includes('CURIOSIDADE') || badgeText.includes('HISTÓRIA') || badgeText.includes('HISTORIA')) {
        badgeStyle = 'bg-amber-950/80 border-amber-500/40 text-amber-300';
      } else if (badgeText.includes('ESSENCIAL') || badgeText.includes('EXEMPLO') || badgeText.includes('ATUAL') || badgeText.includes('CONCEITO') || badgeText.includes('DEFINIÇÃO') || badgeText.includes('DEFINICAO')) {
        badgeStyle = 'bg-purple-950/80 border-purple-500/40 text-purple-300';
      } else if (badgeText.includes('FÓRMULA') || badgeText.includes('FORMULA')) {
        badgeStyle = 'bg-teal-950/80 border-teal-500/40 text-teal-300';
      } else if (badgeText.includes('PROVA') || badgeText.includes('MACETE') || badgeText.includes('REGRA')) {
        badgeStyle = 'bg-fuchsia-950/80 border-fuchsia-500/40 text-fuchsia-300';
      } else if (badgeText.includes('LEMBRETE')) {
        badgeStyle = 'bg-sky-950/80 border-sky-500/40 text-sky-300';
      }

      parts.push(
        <span
          key={keyIndex++}
          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold tracking-wider border uppercase mx-1 ${badgeStyle}`}
        >
          {badgeText}
        </span>
      );
    } else if (matchedStr.startsWith('[')) {
      const linkMatch = matchedStr.match(/\[([^\]]+)\]\(([^)]+)\)/);
      if (linkMatch) {
        const linkText = linkMatch[1];
        const linkUrl = linkMatch[2];
        const safeHref = /^https?:\/\//i.test(linkUrl) || linkUrl.startsWith('/') ? linkUrl : '#';
        parts.push(
          <a
            key={keyIndex++}
            href={safeHref}
            target={safeHref.startsWith('http') ? '_blank' : undefined}
            rel="noopener noreferrer"
            className="inline items-center gap-0.5 text-cyan-400 hover:text-cyan-300 underline underline-offset-2 decoration-cyan-500/50 hover:decoration-cyan-400 font-medium break-words [overflow-wrap:anywhere]"
          >
            {linkText}
            {safeHref.startsWith('http') && <ExternalLink className="w-3 h-3 inline ml-0.5 opacity-70" />}
          </a>
        );
      } else {
        parts.push(matchedStr);
      }
    }

    remaining = remaining.substring(match.index + matchedStr.length);
  }

  return parts;
}

function parseMarkdown(
  content: string,
  isStreaming = false
): Array<{ type: 'text' | 'code'; content: string; language?: string; isIncomplete?: boolean }> {
  const result: Array<{
    type: 'text' | 'code';
    content: string;
    language?: string;
    isIncomplete?: boolean;
  }> = [];

  // Normalize stray literal "\n" immediately after an opening copy fence (e.g. ```copiar\nTexto)
  const normalized = content.replace(
    /```([a-zA-ZÀ-ÿ0-9_-]{2,20})\\n([\s\S]*?)```/g,
    '```$1\n$2```'
  );

  // Supports:
  // 1) Multi-line fenced blocks (allowing optional trailing spaces & accents on tag)
  // 2) Single-line fenced copy/code blocks like ```copiar texto curto ```
  const codeBlockRegex = /```([^\r\n`]*?)(?:\r?\n([\s\S]*?)|[ \t]+([^\r\n`]+?))```/g;

  let lastIndex = 0;
  let match;

  while ((match = codeBlockRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      result.push({
        type: 'text',
        content: normalized.substring(lastIndex, match.index),
      });
    }

    const body = match[2] !== undefined ? match[2] : match[3] || '';
    result.push({
      type: 'code',
      language: (match[1] || 'code').trim() || 'code',
      content: body.trimEnd(),
    });

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < normalized.length) {
    const tail = normalized.substring(lastIndex);

    // Handle unclosed trailing fenced block BOTH while streaming AND if finished message omitted closing ```
    const openFenceWithBody = tail.match(/```([^\r\n`]*)\r?\n([\s\S]*)$/);
    if (openFenceWithBody && openFenceWithBody.index !== undefined) {
      const tag = normalizeBlockTag(openFenceWithBody[1] || 'code');
      const hasKnownTag = Boolean(
        COPYABLE_BLOCK_LABELS[tag] ||
          ['poll', 'enquete', 'reminder', 'lembrete', 'checklist', 'metricas', 'kpi', 'kpis', 'stats', 'indicadores', 'proscontras', 'pros-contras', 'comparacao', 'passos', 'timeline', 'etapas', 'cronologia', 'progresso', 'barras', 'notas', 'avaliacoes', 'detalhes', 'spoiler', 'acordeao', 'faq', 'destaque', 'citacao', 'quote', 'file', 'arquivo', 'relatorio', 'agent', 'agente', 'tarefa'].includes(tag)
      );
      if (isStreaming || hasKnownTag || openFenceWithBody[2].trim().length > 0) {
        const beforeFence = tail.substring(0, openFenceWithBody.index);
        if (beforeFence) {
          result.push({ type: 'text', content: beforeFence });
        }
        result.push({
          type: 'code',
          language: (openFenceWithBody[1] || 'code').trim() || 'code',
          content: openFenceWithBody[2].trimEnd(),
          isIncomplete: isStreaming,
        });
        return result;
      }
    }

    // While streaming, hide a bare incomplete opening fence like "```Copiar" before newline arrives
    if (isStreaming) {
      const bareOpeningFence = tail.match(/```([^\r\n`]*)$/);
      if (bareOpeningFence && bareOpeningFence.index !== undefined) {
        const beforeFence = tail.substring(0, bareOpeningFence.index);
        if (beforeFence) {
          result.push({ type: 'text', content: beforeFence });
        }
        const tag = normalizeBlockTag(bareOpeningFence[1] || 'copiar');
        if (COPYABLE_BLOCK_LABELS[tag] || !tag) {
          result.push({
            type: 'code',
            language: tag || 'copiar',
            content: '',
            isIncomplete: true,
          });
        }
        return result;
      }
    }

    // Strip any dangling solitary "```Copiar" token with no content at end of finished message
    const cleanedTail = tail.replace(/^\s*```[a-zA-ZÀ-ÿ0-9_-]*:?\s*$/gm, '');
    if (cleanedTail.trim().length > 0 || cleanedTail.length > 0) {
      result.push({
        type: 'text',
        content: cleanedTail,
      });
    }
  }

  return result;
}
