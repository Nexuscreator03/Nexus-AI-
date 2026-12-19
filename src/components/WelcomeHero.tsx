import React, { useRef } from 'react';
import {
  Sparkles,
  Globe,
  ArrowUpRight,
  ShieldCheck,
  Zap,
  CloudSun,
  Compass,
  ChevronDown,
} from 'lucide-react';
import { ThemeMode } from '../types/chat';
import { CyberGearLogo } from './CyberGearLogo';
import { cyberAudio } from '../utils/audio';

interface WelcomeHeroProps {
  onSelectPrompt: (prompt: string, enableSearch?: boolean) => void;
  theme?: ThemeMode;
}

const STARTER_PROMPTS = [
  {
    icon: CloudSun,
    title: 'Previsão Temporal & Clima',
    prompt: 'Qual a previsão do tempo e temperatura exata para hoje e os próximos dias em São Paulo?',
    tag: 'Dados Meteorológicos em Tempo Real',
    enableSearch: true,
  },
  {
    icon: Globe,
    title: 'Pesquisa Avançada Multi-Site',
    prompt: 'Pesquise a fundo as últimas descobertas em fusão nuclear e IA cruzando Wikipédia, artigos científicos e portais.',
    tag: 'Pesquisa Profunda Multi-Fontes',
    enableSearch: true,
  },
  {
    icon: Compass,
    title: 'Escolha Autônoma & Opinião',
    prompt: 'Entre Rust e Go para construir microsserviços de altíssima concorrência, qual você prefere e por quê? Seja decisivo.',
    tag: 'Tomada de Decisão Autônoma',
    enableSearch: false,
  },
  {
    icon: Sparkles,
    title: 'Engenharia de Software',
    prompt: 'Crie uma função completa em TypeScript com tipagem estrita para calcular rotação e engrenagens com taxa de torque.',
    tag: 'Precisão Técnica Elevada',
    enableSearch: false,
  },
];

export const WelcomeHero: React.FC<WelcomeHeroProps> = ({ onSelectPrompt, theme = 'cyber' }) => {
  const ideasSectionRef = useRef<HTMLElement>(null);
  const isSimple = theme === 'simple';
  const isNebula = theme === 'nebula';
  const isUltron = theme === 'ultron';

  const ringClass = isSimple
    ? 'rounded-full border-white/[0.16] bg-gradient-to-b from-[#1e2431]/90 to-[#11151e]/95 shadow-[0_14px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]'
    : isNebula
    ? 'rounded-full border-fuchsia-300/60 bg-gradient-to-br from-[#2d0c5c]/85 via-[#160535]/90 to-[#091536]/92 shadow-[0_0_52px_rgba(217,70,239,0.42),0_0_24px_rgba(56,189,248,0.22),inset_0_1px_0_rgba(255,255,255,0.2)]'
    : isUltron
    ? 'ultron-chamfer border-red-500/80 bg-gradient-to-b from-[#2b050b]/95 via-[#120205]/95 to-[#060102] shadow-[0_0_48px_rgba(255,30,56,0.48)]'
    : 'rounded-full border-cyan-300/60 bg-gradient-to-b from-[#062246]/80 to-[#020a18]/95 shadow-[0_0_45px_rgba(34,211,238,0.45)]';

  const innerRingClass = isSimple
    ? 'rounded-full border-white/[0.2] bg-white/[0.03] text-slate-100 shadow-[inset_0_1px_10px_rgba(255,255,255,0.08)]'
    : isNebula
    ? 'rounded-full border-sky-300/65 bg-gradient-to-b from-fuchsia-500/15 to-violet-950/75 text-fuchsia-200 shadow-[inset_0_0_26px_rgba(217,70,239,0.4),0_0_18px_rgba(56,189,248,0.2)]'
    : isUltron
    ? 'ultron-chamfer-sm border-red-400/80 bg-[#1a0307]/80 text-rose-100 shadow-[inset_0_0_28px_rgba(255,30,56,0.52)]'
    : 'rounded-full border-cyan-300/80 text-cyan-200 shadow-[inset_0_0_26px_rgba(34,211,238,0.45)]';

  const titleGradient = isSimple
    ? 'bg-gradient-to-b from-white via-slate-100 to-slate-400'
    : isNebula
    ? 'bg-gradient-to-r from-white via-fuchsia-200 to-sky-300 drop-shadow-[0_0_28px_rgba(217,70,239,0.48)]'
    : isUltron
    ? 'bg-gradient-to-r from-slate-100 via-rose-200 to-red-500 drop-shadow-[0_0_30px_rgba(255,30,56,0.55)]'
    : 'bg-gradient-to-r from-cyan-50 via-cyan-300 to-blue-400 drop-shadow-[0_0_28px_rgba(34,211,238,0.5)]';

  const badgeClass = isSimple
    ? 'bg-white/[0.05] border-white/[0.12] text-slate-200 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
    : isNebula
    ? 'bg-gradient-to-r from-violet-950/80 to-fuchsia-950/70 border-fuchsia-300/35 text-fuchsia-100 backdrop-blur-md shadow-[0_0_14px_rgba(217,70,239,0.22),inset_0_1px_0_rgba(255,255,255,0.1)]'
    : isUltron
    ? 'bg-red-950/80 border-red-500/55 text-rose-100 shadow-[0_0_16px_rgba(255,30,56,0.24)]'
    : 'bg-cyan-950/75 border-cyan-400/45 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.25)]';

  const creatorHighlight = isSimple
    ? 'text-white font-semibold'
    : isNebula
    ? 'text-fuchsia-200 font-bold'
    : isUltron
    ? 'text-red-400 font-bold'
    : 'text-cyan-300 font-bold';

  const cardClass = isSimple
    ? 'rounded-2xl bg-gradient-to-b from-[#1a1f2b]/88 to-[#121620]/90 hover:from-[#202634] hover:to-[#161b26] border-white/[0.1] hover:border-white/[0.24] text-slate-100 shadow-[0_8px_24px_rgba(0,0,0,0.28),inset_0_1px_0_rgba(255,255,255,0.08)]'
    : isNebula
    ? 'rounded-2xl bg-gradient-to-br from-[#19073a]/86 via-[#12042b]/88 to-[#0b102c]/86 hover:from-[#260b52]/92 hover:to-[#121a42]/92 border-fuchsia-400/25 hover:border-sky-300/55 text-violet-50 backdrop-blur-xl shadow-[0_10px_28px_rgba(88,28,135,0.24),inset_0_1px_0_rgba(255,255,255,0.08)] hover:shadow-[0_12px_34px_rgba(217,70,239,0.32)]'
    : isUltron
    ? 'ultron-chamfer-sm bg-gradient-to-br from-[#1d0408]/95 via-[#100205]/95 to-[#080102] hover:from-[#2b060d] hover:to-[#130205] border-red-500/35 hover:border-red-400/85 text-rose-50 shadow-[0_0_20px_rgba(220,38,38,0.16)] hover:shadow-[0_0_30px_rgba(255,30,56,0.35)]'
    : 'rounded-xl bg-gradient-to-br from-[#051833]/90 to-[#020a19]/95 hover:from-[#08244a] hover:to-[#04122b] border-cyan-400/30 hover:border-cyan-300/75 text-slate-100 shadow-[0_0_20px_rgba(6,182,212,0.12)] hover:shadow-[0_0_28px_rgba(34,211,238,0.3)]';

  const dotClass = isSimple
    ? 'bg-slate-100 shadow-[0_0_10px_rgba(248,250,252,0.55)]'
    : isNebula
    ? 'bg-gradient-to-tr from-fuchsia-300 to-sky-300 shadow-[0_0_12px_#e879f9]'
    : isUltron
    ? 'bg-red-500 shadow-[0_0_12px_#ff2a4a]'
    : 'bg-cyan-300 shadow-[0_0_12px_#22d3ee]';

  const hintColor = isSimple
    ? 'text-slate-400 hover:text-white'
    : isNebula
    ? 'text-fuchsia-200/80 hover:text-sky-200'
    : isUltron
    ? 'text-rose-300/80 hover:text-rose-100'
    : 'text-cyan-300/75 hover:text-cyan-200';

  const scrollToIdeas = () => {
    cyberAudio.playTab();
    ideasSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="w-full h-full max-w-4xl mx-auto text-center animate-fadeIn">
      {/* Top fold: occupies 100% of initial visible area so starter cards remain below until user scrolls down */}
      <section className="min-h-full flex flex-col items-center justify-center px-3 sm:px-6 py-6 relative">
        {/* Holographic Cyber Gear Core Emblem */}
        <div className="relative mb-5">
          <div
            className={`w-24 h-24 md:w-28 md:h-28 border flex items-center justify-center transition-all duration-300 ${ringClass}`}
          >
            <div
              className={`w-16 h-16 md:w-20 md:h-20 border flex items-center justify-center transition-all duration-300 ${innerRingClass}`}
            >
              <CyberGearLogo size={54} spinning glow theme={theme} />
            </div>
          </div>

          <span
            className={`absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full animate-ping ${dotClass}`}
          />
          <span className={`absolute -bottom-1 right-2 w-2 h-2 rounded-full ${dotClass}`} />
        </div>

        {/* Main Branding Titles */}
        <div className="space-y-2 mb-5">
          <h1
            className={`text-3xl md:text-5xl font-black font-['Chakra_Petch'] tracking-wide text-transparent bg-clip-text ${titleGradient}`}
          >
            NEXUS AI
          </h1>

          <p className="text-sm md:text-base text-slate-300 max-w-lg mx-auto font-normal leading-relaxed">
            Inteligência artificial avançada com memória global contínua, pesquisa profunda na web, Google Drive e áudio multimodal.
          </p>

          <div className="pt-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-mono shadow-sm ${badgeClass}`}
            >
              Criada pela <strong className={creatorHighlight}>NexusBye</strong>
            </span>
          </div>
        </div>

        {/* Capability tags */}
        <div className="flex flex-wrap items-center justify-center gap-2 md:gap-3 text-xs font-mono">
          <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border ${badgeClass}`}>
            <Globe className="w-3.5 h-3.5" />
            Pesquisa Multi-Sites
          </span>
          <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border ${badgeClass}`}>
            <Zap className="w-3.5 h-3.5" />
            Memória Global Ativa
          </span>
          <span className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border ${badgeClass}`}>
            <ShieldCheck className="w-3.5 h-3.5" />
            NexusBye Core
          </span>
        </div>

        {/* Subtle cue indicating ideas are below when scrolled */}
        <button
          type="button"
          onClick={scrollToIdeas}
          className={`mt-8 inline-flex flex-col items-center gap-1 text-[11px] font-mono transition-colors cursor-pointer ${hintColor}`}
        >
          <span>Arraste para baixo para ver ideias</span>
          <ChevronDown className="w-4 h-4 animate-bounce" />
        </button>
      </section>

      {/* Below-the-fold Starter Prompt Cards: only visible after scrolling down */}
      <section ref={ideasSectionRef} className="pt-4 pb-10 px-1 sm:px-2 space-y-4">
        <div className="flex items-center justify-center gap-2 text-[11px] font-mono uppercase tracking-wider text-slate-400">
          <Sparkles className="w-3.5 h-3.5" />
          <span>Ideias do que podemos fazer</span>
        </div>

        <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
          {STARTER_PROMPTS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <button
                key={idx}
                onClick={() => {
                  cyberAudio.playTab();
                  onSelectPrompt(item.prompt, item.enableSearch);
                }}
                className={`group relative p-4 border transition-all duration-200 text-left flex flex-col justify-between overflow-hidden ${cardClass}`}
              >
                {isUltron && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-red-500 to-transparent opacity-70 group-hover:opacity-100 transition-opacity"
                  />
                )}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className={`p-1.5 rounded-lg border ${badgeClass}`}>
                        <Icon className="w-4 h-4" />
                      </span>
                      <span className="font-['Space_Grotesk'] font-bold text-sm tracking-wide">
                        {item.title}
                      </span>
                    </div>
                    <ArrowUpRight className="w-4 h-4 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                  </div>
                  <p className="text-xs opacity-80 line-clamp-2 leading-relaxed">{item.prompt}</p>
                </div>

                <div className="mt-3 pt-2 border-t border-white/10 flex items-center justify-between text-[10px] font-mono opacity-75">
                  <span>{item.tag}</span>
                  <span className="group-hover:opacity-100">Iniciar →</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
};
