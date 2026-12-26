import React, { useEffect, useMemo, useState } from 'react';
import { Cpu, Globe, Zap, Sparkles } from 'lucide-react';
import { PersonaMode, ThemeMode } from '../types/chat';

interface ThinkingIndicatorProps {
  useSearch: boolean;
  persona?: PersonaMode;
  theme?: ThemeMode;
  statusText?: string;
  progressPct?: number;
}

export const ThinkingIndicator: React.FC<ThinkingIndicatorProps> = ({
  useSearch,
  persona = 'standard',
  theme = 'cyber',
  statusText,
  progressPct,
}) => {
  const [subStepIndex, setSubStepIndex] = useState(0);

  const serverText = statusText?.trim() || '';
  const isSpecificQueryStatus = /^(Pesquisando|Buscando|Consultando|Analisando|Interpretando|Comparando|Verificando|Preparando|Executando|Lendo|Criando|Convertendo|Escrevendo)/i.test(
    serverText
  );

  const stageSequence = useMemo(() => {
    if (useSearch || /^Pesquisando|^Buscando|^Comparando|^Verificando/i.test(serverText)) {
      const first = serverText || 'Pesquisando na internet';
      return Array.from(
        new Set([
          first,
          'Comparando fontes recentes',
          'Verificando datas e dados',
          'Preparando resposta',
        ])
      );
    }
    if (/^Analisando|^Lendo|^Interpretando/i.test(serverText)) {
      return Array.from(
        new Set([
          serverText,
          'Extraindo informações principais',
          'Organizando a análise',
          'Preparando resposta',
        ])
      );
    }
    if (/^Executando|^Criando|^Preparando/i.test(serverText)) {
      return Array.from(
        new Set([
          serverText,
          'Organizando etapas',
          'Revisando resultado',
        ])
      );
    }
    if (persona === 'code') {
      const first = serverText || 'Analisando o código';
      return Array.from(
        new Set([
          first,
          'Revisando lógica e solução',
          'Escrevendo resposta',
        ])
      );
    }
    if (persona === 'concise') {
      const first = serverText || 'Organizando resposta';
      return Array.from(
        new Set([
          first,
          'Resumindo pontos principais',
        ])
      );
    }
    const first = serverText || 'Pensando na melhor resposta';
    return Array.from(
      new Set([
        first,
        'Revisando contexto da conversa',
        'Escrevendo resposta',
      ])
    );
  }, [serverText, useSearch, persona]);

  useEffect(() => {
    setSubStepIndex(0);
    if (stageSequence.length <= 1) return;

    const delayMs = isSpecificQueryStatus ? 2000 : 1400;
    const timer = window.setInterval(() => {
      setSubStepIndex((prev) => (prev + 1) % stageSequence.length);
    }, delayMs);

    return () => window.clearInterval(timer);
  }, [stageSequence, isSpecificQueryStatus]);

  const displayStatus = stageSequence[subStepIndex] || stageSequence[0] || 'Pensando na melhor resposta';
  const baseProgress = progressPct ?? (useSearch ? 42 : 48);
  const dynamicBoost = Math.min(28, subStepIndex * 9);
  const safeProgress = Math.max(20, Math.min(94, baseProgress + dynamicBoost));

  const avatarClass =
    theme === 'simple'
      ? 'bg-gradient-to-b from-[#232936] to-[#131720] border-white/[0.22] text-slate-100 shadow-[0_6px_18px_rgba(0,0,0,0.4)]'
      : theme === 'nebula'
      ? 'bg-gradient-to-br from-[#2a0a56] to-[#0e1538] border-fuchsia-300/80 text-fuchsia-200 shadow-[0_0_24px_rgba(217,70,239,0.48),0_0_12px_rgba(56,189,248,0.22)]'
      : theme === 'ultron'
      ? 'ultron-chamfer-sm bg-[#220409] border-red-500 text-rose-200 shadow-[0_0_24px_rgba(255,30,56,0.55)]'
      : 'bg-[#04152b] border-cyan-300 text-cyan-200 shadow-[0_0_22px_rgba(34,211,238,0.55)]';

  const containerClass =
    theme === 'simple'
      ? 'bg-gradient-to-r from-[#171b24]/92 via-[#1c212c]/92 to-[#171b24]/92 border-white/[0.11] shadow-[0_10px_28px_rgba(0,0,0,0.34),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl'
      : theme === 'nebula'
      ? 'bg-gradient-to-r from-[#160533]/92 via-[#1f0842]/92 to-[#0b1332]/92 border-fuchsia-400/35 shadow-[0_10px_30px_rgba(139,92,246,0.28),inset_0_1px_0_rgba(255,255,255,0.09)] backdrop-blur-xl'
      : theme === 'ultron'
      ? 'ultron-chamfer-sm bg-gradient-to-r from-[#1a0307]/96 via-[#2b060d]/96 to-[#140205]/96 border-red-500/55 shadow-[0_0_28px_rgba(255,30,56,0.28)]'
      : 'bg-gradient-to-r from-[#041226]/95 via-[#071f3f]/95 to-[#041226]/95 border-cyan-400/50 shadow-[0_0_28px_rgba(6,182,212,0.24)]';

  const badgeClass =
    theme === 'simple'
      ? 'bg-white/[0.07] text-slate-100 border-white/[0.16]'
      : theme === 'nebula'
      ? 'bg-gradient-to-r from-violet-950/85 to-fuchsia-950/80 text-fuchsia-100 border-fuchsia-300/40'
      : theme === 'ultron'
      ? 'bg-red-950/85 text-rose-100 border-red-500/50'
      : 'bg-cyan-950/80 text-cyan-200 border-cyan-400/40';

  const progressClass =
    theme === 'simple'
      ? 'bg-gradient-to-r from-slate-400 via-slate-200 to-white'
      : theme === 'nebula'
      ? 'bg-gradient-to-r from-violet-500 via-fuchsia-400 to-sky-300 shadow-[0_0_12px_#e879f9]'
      : theme === 'ultron'
      ? 'bg-gradient-to-r from-red-800 via-[#ff1e38] to-rose-300 shadow-[0_0_12px_#ff2a4a]'
      : 'bg-gradient-to-r from-blue-500 via-cyan-400 to-teal-300 shadow-[0_0_12px_#22d3ee]';

  const waveClass =
    theme === 'simple'
      ? 'bg-gradient-to-t from-slate-500 to-slate-100'
      : theme === 'nebula'
      ? 'bg-gradient-to-t from-violet-600 via-fuchsia-400 to-sky-300 shadow-[0_0_10px_#e879f9]'
      : theme === 'ultron'
      ? 'bg-gradient-to-t from-red-700 via-[#ff2a4a] to-rose-300 shadow-[0_0_10px_#ff2a4a]'
      : 'bg-gradient-to-t from-blue-500 via-cyan-400 to-teal-300 shadow-[0_0_10px_#22d3ee]';

  const dotClass =
    theme === 'simple'
      ? 'bg-slate-100'
      : theme === 'nebula'
      ? 'bg-fuchsia-300'
      : theme === 'ultron'
      ? 'bg-red-500'
      : 'bg-cyan-300';

  return (
    <div className="flex items-start gap-3.5 my-3 w-full min-w-0">
      <div className={`relative w-9 h-9 shrink-0 flex items-center justify-center rounded-xl border ${avatarClass}`}>
        <Cpu className="w-5 h-5 animate-pulse" />
        <span className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full animate-ping ${dotClass}`} />
        <span className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full ${dotClass}`} />
      </div>

      <div className={`flex-1 min-w-0 max-w-2xl rounded-2xl px-4 py-3.5 relative overflow-hidden border ${containerClass}`}>
        <div className="absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-current to-transparent opacity-60 animate-pulse" />

        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono font-bold tracking-wider uppercase border ${badgeClass}`}>
              <Sparkles className="w-3 h-3 animate-spin" style={{ animationDuration: '4s' }} />
              GEARON NEURAL CORE
            </span>
            {useSearch && (
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border ${badgeClass}`}>
                <Globe className="w-2.5 h-2.5 animate-pulse" />
                Multi-Pesquisa
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 text-[11px] font-mono opacity-80">
            <Zap className="w-3 h-3" />
            <span>PROCESSANDO</span>
          </div>
        </div>

        <div className="flex items-center gap-3 min-w-0 min-h-[28px]">
          <div className="flex items-center gap-1 h-5 shrink-0">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className={`w-1 rounded-full animate-pulse ${waveClass}`}
                style={{
                  height: `${12 + ((i * 5) % 12)}px`,
                  animationDelay: `${i * 150}ms`,
                  animationDuration: '800ms',
                }}
              />
            ))}
          </div>

          <div
            className="flex-1 min-w-0 font-mono text-[11px] sm:text-xs leading-[1.3] opacity-95 tracking-wide truncate"
            title={displayStatus}
          >
            {displayStatus}
          </div>
        </div>

        <div className="mt-2.5 w-full bg-black/40 h-1 rounded-full overflow-hidden border border-white/10">
          <div
            className={`h-full transition-all duration-500 rounded-full ${progressClass}`}
            style={{ width: `${safeProgress}%` }}
          />
        </div>
      </div>
    </div>
  );
};
