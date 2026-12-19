import { ThemeMode } from '../types/chat';

export interface ThemeColors {
  name: string;
  border: string;
  borderStrong: string;
  borderSubtle: string;
  surfaceBg: string;
  panelBg: string;
  inputBg: string;
  badgeBg: string;
  hoverBg: string;
  accent: string;
  accentLight: string;
  accentDim: string;
  textPrimary: string;
  textSecondary: string;
  sendBtn: string;
  glow: string;
  glowStrong: string;
  dot: string;
  logoBox: string;
  headerBg: string;
  sidebarBg: string;
}

export function getThemeColors(theme: ThemeMode): ThemeColors {
  if (theme === 'simple') {
    return {
      name: 'Simples',
      border: 'border-white/[0.12]',
      borderStrong: 'border-white/[0.26]',
      borderSubtle: 'border-white/[0.08]',
      surfaceBg: 'bg-[#161a23]/88 backdrop-blur-xl',
      panelBg: 'bg-[#11151d]/95 backdrop-blur-2xl',
      inputBg: 'bg-[#141821]/92 backdrop-blur-xl',
      badgeBg: 'bg-white/[0.09] text-slate-50 border-white/[0.18] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]',
      hoverBg: 'hover:bg-white/[0.08]',
      accent: 'text-slate-100',
      accentLight: 'text-white',
      accentDim: 'text-slate-400',
      textPrimary: 'text-slate-50',
      textSecondary: 'text-slate-400',
      sendBtn:
        'bg-gradient-to-b from-white via-slate-50 to-slate-200 hover:from-white hover:to-white text-[#0b0e14] font-bold shadow-[0_6px_22px_rgba(255,255,255,0.16)] hover:shadow-[0_8px_26px_rgba(255,255,255,0.24)]',
      glow: 'shadow-[0_8px_28px_rgba(0,0,0,0.34)]',
      glowStrong: 'shadow-[0_12px_36px_rgba(0,0,0,0.48)]',
      dot: 'bg-slate-100 shadow-[0_0_8px_rgba(248,250,252,0.55)]',
      logoBox:
        'bg-gradient-to-br from-[#232936] to-[#12161f] border-white/[0.28] shadow-[0_4px_16px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.18)]',
      headerBg: 'bg-[#0e1118]/82 backdrop-blur-2xl border-white/[0.08] shadow-[0_1px_0_rgba(255,255,255,0.04)]',
      sidebarBg: 'bg-[#0b0e14]/94 md:bg-[#0b0e14]/92 backdrop-blur-2xl border-white/[0.08]',
    };
  }

  if (theme === 'nebula') {
    return {
      name: 'Nebulosa',
      border: 'border-fuchsia-400/30',
      borderStrong: 'border-fuchsia-300/80',
      borderSubtle: 'border-violet-400/20',
      surfaceBg: 'bg-[#12062b]/82 backdrop-blur-xl',
      panelBg: 'bg-[#0b031d]/94 backdrop-blur-2xl',
      inputBg: 'bg-[#100426]/90 backdrop-blur-xl',
      badgeBg:
        'bg-gradient-to-r from-violet-950/85 to-fuchsia-950/75 text-fuchsia-100 border-fuchsia-400/40 shadow-[0_0_14px_rgba(217,70,239,0.2),inset_0_1px_0_rgba(255,255,255,0.12)]',
      hoverBg: 'hover:bg-violet-500/[0.12]',
      accent: 'text-fuchsia-300',
      accentLight: 'text-fuchsia-100',
      accentDim: 'text-violet-300/75',
      textPrimary: 'text-violet-50',
      textSecondary: 'text-violet-200/70',
      sendBtn:
        'bg-gradient-to-r from-violet-500 via-fuchsia-500 to-sky-400 hover:from-violet-400 hover:via-fuchsia-400 hover:to-sky-300 text-white font-bold shadow-[0_6px_24px_rgba(217,70,239,0.45),0_0_14px_rgba(56,189,248,0.28)]',
      glow: 'shadow-[0_10px_28px_rgba(139,92,246,0.28)]',
      glowStrong: 'shadow-[0_0_34px_rgba(217,70,239,0.5)]',
      dot: 'bg-fuchsia-300 shadow-[0_0_12px_#e879f9]',
      logoBox:
        'bg-gradient-to-br from-[#2b0b58] via-[#170533] to-[#0a1333] border-fuchsia-300/80 shadow-[0_0_22px_rgba(217,70,239,0.42),inset_0_1px_0_rgba(255,255,255,0.22)]',
      headerBg:
        'bg-[#080216]/82 backdrop-blur-2xl border-fuchsia-400/20 shadow-[0_4px_26px_rgba(139,92,246,0.16)]',
      sidebarBg: 'bg-[#070214]/94 md:bg-[#070214]/92 backdrop-blur-2xl border-violet-400/20',
    };
  }

  if (theme === 'ultron') {
    return {
      name: 'Ultron',
      border: 'border-red-500/45',
      borderStrong: 'border-red-400',
      borderSubtle: 'border-red-500/25',
      surfaceBg: 'bg-[#120306]/92 backdrop-blur-xl',
      panelBg: 'bg-[#0a0204]/96 backdrop-blur-xl',
      inputBg: 'bg-[#0f0205]/95',
      badgeBg: 'bg-red-950/85 text-rose-100 border-red-500/50 shadow-[0_0_12px_rgba(255,42,74,0.22)]',
      hoverBg: 'hover:bg-red-950/45',
      accent: 'text-red-400',
      accentLight: 'text-rose-100',
      accentDim: 'text-red-400/75',
      textPrimary: 'text-rose-50',
      textSecondary: 'text-rose-200/70',
      sendBtn:
        'bg-gradient-to-r from-[#ff1e38] via-red-600 to-rose-700 hover:from-[#ff3b52] hover:to-red-500 text-white font-bold shadow-[0_0_24px_rgba(255,30,56,0.55)]',
      glow: 'shadow-[0_0_22px_rgba(239,68,68,0.28)]',
      glowStrong: 'shadow-[0_0_34px_rgba(255,30,56,0.62)]',
      dot: 'bg-red-500 shadow-[0_0_12px_#ff2a4a]',
      logoBox:
        'bg-gradient-to-br from-[#230409] via-[#120205] to-[#080102] border-red-500/90 shadow-[0_0_22px_rgba(255,30,56,0.55)]',
      headerBg: 'bg-[#090204]/92 backdrop-blur-xl border-red-500/30 shadow-[0_4px_26px_rgba(220,38,38,0.18)]',
      sidebarBg: 'bg-[#070103]/96 md:bg-[#070103]/96 border-red-500/30',
    };
  }

  // Ultra-Futuristic Cyber Theme
  return {
    name: 'Cyber',
    border: 'border-cyan-400/40',
    borderStrong: 'border-cyan-300',
    borderSubtle: 'border-cyan-500/25',
    surfaceBg: 'bg-[#041328]/90 backdrop-blur-xl',
    panelBg: 'bg-[#020a18]/95 backdrop-blur-xl',
    inputBg: 'bg-[#030f22]/95',
    badgeBg: 'bg-cyan-950/80 text-cyan-200 border-cyan-400/45 shadow-[0_0_10px_rgba(34,211,238,0.18)]',
    hoverBg: 'hover:bg-cyan-900/35',
    accent: 'text-cyan-300',
    accentLight: 'text-cyan-100',
    accentDim: 'text-cyan-400/75',
    textPrimary: 'text-cyan-50',
    textSecondary: 'text-cyan-300/70',
    sendBtn:
      'bg-gradient-to-r from-cyan-400 via-sky-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-[#020814] font-bold shadow-[0_0_24px_rgba(34,211,238,0.55)]',
    glow: 'shadow-[0_0_22px_rgba(34,211,238,0.28)]',
    glowStrong: 'shadow-[0_0_34px_rgba(34,211,238,0.6)]',
    dot: 'bg-cyan-300 shadow-[0_0_12px_#22d3ee]',
    logoBox:
      'bg-gradient-to-br from-[#061c38] to-[#020b1a] border-cyan-300/90 shadow-[0_0_20px_rgba(34,211,238,0.55)]',
    headerBg: 'bg-[#020814]/88 backdrop-blur-xl border-cyan-400/25 shadow-[0_4px_24px_rgba(6,182,212,0.12)]',
    sidebarBg: 'bg-[#020713]/95 md:bg-[#020713]/95 border-cyan-400/25',
  };
}
