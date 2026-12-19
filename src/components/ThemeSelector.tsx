import React from 'react';
import { Palette, Sparkles, Cpu, Moon, ShieldAlert } from 'lucide-react';
import { ThemeMode } from '../types/chat';
import { cyberAudio } from '../utils/audio';

interface ThemeSelectorProps {
  currentTheme: ThemeMode;
  onSelectTheme: (theme: ThemeMode) => void;
  compact?: boolean;
}

export const THEMES_CONFIG = [
  {
    id: 'simple' as ThemeMode,
    name: 'Simples',
    desc: 'Minimalista obsidiana e pérola editorial',
    icon: Sparkles,
    badgeBg: 'bg-slate-800/80',
    borderActive: 'border-white/55 text-white shadow-[0_6px_20px_rgba(255,255,255,0.12)]',
    colorDot: 'bg-slate-100 shadow-[0_0_8px_rgba(248,250,252,0.55)]',
  },
  {
    id: 'cyber' as ThemeMode,
    name: 'Cyber',
    desc: 'Neon azul ciano futurista',
    icon: Cpu,
    badgeBg: 'bg-cyan-950',
    borderActive: 'border-cyan-400 text-cyan-200 shadow-[0_0_12px_rgba(6,182,212,0.4)]',
    colorDot: 'bg-cyan-400 shadow-[0_0_8px_#06b6d4]',
  },
  {
    id: 'nebula' as ThemeMode,
    name: 'Nebulosa',
    desc: 'Aurora cósmica, estrelas e orquídea-ciano',
    icon: Moon,
    badgeBg: 'bg-violet-950',
    borderActive: 'border-fuchsia-300/80 text-fuchsia-100 shadow-[0_0_16px_rgba(217,70,239,0.45),0_0_8px_rgba(56,189,248,0.22)]',
    colorDot: 'bg-gradient-to-tr from-fuchsia-400 via-violet-300 to-sky-300 shadow-[0_0_10px_#e879f9]',
  },
  {
    id: 'ultron' as ThemeMode,
    name: 'Ultron',
    desc: 'Armadura obsidiana, titânio e carmesim',
    icon: ShieldAlert,
    badgeBg: 'bg-red-950',
    borderActive: 'border-red-500 text-rose-100 shadow-[0_0_14px_rgba(255,30,56,0.5)]',
    colorDot: 'bg-red-500 shadow-[0_0_8px_#ff2a4a]',
  },
];

export const ThemeSelector: React.FC<ThemeSelectorProps> = ({
  currentTheme,
  onSelectTheme,
  compact = false,
}) => {
  const isUltron = currentTheme === 'ultron';
  const isNebula = currentTheme === 'nebula';
  const isSimple = currentTheme === 'simple';

  if (compact) {
    return (
      <div
        className={`flex items-center gap-1 p-1 rounded-xl border ${
          isUltron
            ? 'bg-[#0a0204] border-red-500/30'
            : isNebula
              ? 'bg-[#0a0218] border-purple-500/25'
              : isSimple
                ? 'bg-[#0f131d] border-white/15'
                : 'bg-[#050914] border-cyan-500/20'
        }`}
      >
        {THEMES_CONFIG.map((t) => {
          const active = currentTheme === t.id;
          return (
            <button
              key={t.id}
              onClick={() => {
                cyberAudio.playTheme();
                onSelectTheme(t.id);
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono whitespace-nowrap transition-all ${
                active
                  ? `${t.borderActive} bg-white/10 font-bold border`
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/5 border border-transparent'
              }`}
              title={t.desc}
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${t.colorDot}`} />
              <span>{t.name}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] font-mono uppercase text-slate-400 px-0.5 font-semibold">
        <span className="flex items-center gap-1.5">
          <Palette
            className={`w-3.5 h-3.5 ${
              isUltron
                ? 'text-red-400'
                : isNebula
                  ? 'text-purple-400'
                  : isSimple
                    ? 'text-slate-200'
                    : 'text-cyan-400'
            }`}
          />
          <span>Tema de Fundo</span>
        </span>
        <span
          className={`text-[10px] font-bold ${
            isUltron
              ? 'text-red-400'
              : isNebula
                ? 'text-purple-300'
                : isSimple
                  ? 'text-slate-200'
                  : 'text-cyan-400'
          }`}
        >
          {THEMES_CONFIG.find((t) => t.id === currentTheme)?.name}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {THEMES_CONFIG.map((t) => {
          const active = currentTheme === t.id;
          const Icon = t.icon;
          const isUltronCard = t.id === 'ultron';
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                cyberAudio.playTheme();
                onSelectTheme(t.id);
              }}
              title={t.desc}
              className={`relative flex flex-col items-center justify-center p-2.5 border text-center transition-all overflow-hidden ${
                isUltronCard ? 'ultron-chamfer-sm' : 'rounded-xl'
              } ${
                active
                  ? `${t.borderActive} ${
                      isUltronCard
                        ? 'bg-gradient-to-b from-red-950/60 via-[#150307] to-[#0a0103]'
                        : 'bg-white/10'
                    }`
                  : isUltronCard
                    ? 'bg-[#110205]/70 text-rose-200/75 hover:text-rose-100 border-red-500/25 hover:border-red-500/60'
                    : 'bg-black/25 text-slate-400 hover:text-slate-200 border-white/10 hover:border-white/25'
              }`}
            >
              {isUltronCard && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-red-500 to-transparent opacity-80"
                />
              )}
              <div className="flex items-center gap-1.5 mb-1">
                <span className={`w-2 h-2 rounded-full shrink-0 ${t.colorDot}`} />
                <Icon className="w-3.5 h-3.5" />
              </div>
              <span className="text-xs font-mono font-semibold">{t.name}</span>
              <span className="text-[10px] leading-tight text-slate-400 mt-0.5 line-clamp-1">
                {t.id === 'ultron'
                  ? 'Carmesim'
                  : t.id === 'cyber'
                    ? 'Ciano Neon'
                    : t.id === 'nebula'
                      ? 'Aurora Cósmica'
                      : 'Minimalista'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
