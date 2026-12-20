import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  History,
  Home,
  Loader2,
  Mail,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Smartphone,
  Trash2,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { Conversation, ThemeMode } from '../types/chat';
import {
  AdminUserRecord,
  deleteAdminUpdate,
  fetchAdminUpdates,
  fetchAdminUserConversations,
  fetchAdminUsers,
  isNexusAdminUser,
  saveAdminUpdate,
} from '../firebase';
import { AppUpdateCategory, AppUpdateEntry, BUILTIN_APP_UPDATES } from '../data/appUpdates';
import { getThemeColors } from '../utils/themeStyles';
import { cyberAudio } from '../utils/audio';

interface AdminPanelViewProps {
  authUser: User | null;
  theme: ThemeMode;
  viewportStyle?: React.CSSProperties;
  onBackToChat: () => void;
  onGoHome: () => void;
}

type AccountFilter = 'all' | 'google' | 'visitor';
type AdminTab = 'users' | 'updates';

const CATEGORY_META: Record<
  AppUpdateCategory,
  { label: string; badgeClass: string }
> = {
  feature: {
    label: 'Novidade',
    badgeClass: 'bg-cyan-500/15 border-cyan-400/40 text-cyan-200',
  },
  fix: {
    label: 'Correção',
    badgeClass: 'bg-amber-500/15 border-amber-400/40 text-amber-200',
  },
  improvement: {
    label: 'Melhoria',
    badgeClass: 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200',
  },
  security: {
    label: 'Segurança',
    badgeClass: 'bg-violet-500/15 border-violet-400/40 text-violet-200',
  },
};

function formatDateTime(ts?: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function formatFullUpdateTimestamp(ts?: number): string {
  if (!ts) return '—';
  try {
    const d = new Date(ts);
    const datePart = d.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
    const timePart = d.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} às ${timePart}`;
  } catch {
    return '—';
  }
}

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({
  authUser,
  theme,
  viewportStyle,
  onBackToChat,
  onGoHome,
}) => {
  const isAdmin = isNexusAdminUser(authUser);
  const colors = getThemeColors(theme);

  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<AccountFilter>('all');
  const [userSearch, setUserSearch] = useState('');

  const [selectedUser, setSelectedUser] = useState<AdminUserRecord | null>(null);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(false);
  const [convSearch, setConvSearch] = useState('');
  const [selectedConv, setSelectedConv] = useState<Conversation | null>(null);

  const [customUpdates, setCustomUpdates] = useState<AppUpdateEntry[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [showNewUpdateForm, setShowNewUpdateForm] = useState(false);
  const [newUpdateTitle, setNewUpdateTitle] = useState('');
  const [newUpdateSummary, setNewUpdateSummary] = useState('');
  const [newUpdateCategory, setNewUpdateCategory] = useState<AppUpdateCategory>('improvement');
  const [savingUpdate, setSavingUpdate] = useState(false);

  const loadUpdates = async () => {
    if (!isAdmin) return;
    setLoadingUpdates(true);
    try {
      const list = await fetchAdminUpdates(authUser);
      setCustomUpdates(list.map((u) => ({ ...u, isCustom: true })));
    } catch {
      // Keep built-in changelog visible even if cloud fetch is unavailable
    } finally {
      setLoadingUpdates(false);
    }
  };

  const loadUsers = async () => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    setErrorMsg(null);
    try {
      const list = await fetchAdminUsers(authUser);
      setUsers(list);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível carregar contas e visitantes.');
    } finally {
      setLoadingUsers(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      void loadUsers();
      void loadUpdates();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, authUser?.uid]);

  const allUpdates = useMemo(() => {
    const byId = new Map<string, AppUpdateEntry>();
    for (const u of [...customUpdates, ...BUILTIN_APP_UPDATES]) {
      if (!byId.has(u.id)) byId.set(u.id, u);
    }
    return Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
  }, [customUpdates]);

  const handleCreateUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newUpdateTitle.trim();
    const summary = newUpdateSummary.trim();
    if (title.length < 2 || summary.length < 2 || savingUpdate) return;
    setSavingUpdate(true);
    setErrorMsg(null);
    const entry: AppUpdateEntry = {
      id: `upd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      summary,
      category: newUpdateCategory,
      createdAt: Date.now(),
      isCustom: true,
    };
    try {
      await saveAdminUpdate(authUser, entry);
      setCustomUpdates((prev) => [entry, ...prev]);
      setNewUpdateTitle('');
      setNewUpdateSummary('');
      setShowNewUpdateForm(false);
      cyberAudio.playLike();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível salvar a atualização.');
    } finally {
      setSavingUpdate(false);
    }
  };

  const handleDeleteUpdate = async (id: string) => {
    setErrorMsg(null);
    try {
      await deleteAdminUpdate(authUser, id);
      setCustomUpdates((prev) => prev.filter((u) => u.id !== id));
      cyberAudio.playClick();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível remover a atualização.');
    }
  };

  const handleSelectUser = async (record: AdminUserRecord) => {
    if (!isAdmin) return;
    cyberAudio.playClick();
    setSelectedUser(record);
    setSelectedConv(null);
    setConvSearch('');
    setLoadingConvs(true);
    setErrorMsg(null);
    try {
      const list = await fetchAdminUserConversations(authUser, record.uid, record.accountType);
      setConvs(list);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Não foi possível carregar as conversas.');
      setConvs([]);
    } finally {
      setLoadingConvs(false);
    }
  };

  const counts = useMemo(() => {
    let google = 0;
    let visitor = 0;
    for (const u of users) {
      if (u.accountType === 'visitor') visitor += 1;
      else google += 1;
    }
    return { all: users.length, google, visitor };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (filterType !== 'all' && u.accountType !== filterType) return false;
      if (!q) return true;
      return (
        u.email.toLowerCase().includes(q) ||
        (u.name || '').toLowerCase().includes(q) ||
        (u.deviceHint || '').toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, filterType, userSearch]);

  const filteredConvs = useMemo(() => {
    const q = convSearch.trim().toLowerCase();
    if (!q) return convs;
    return convs.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) => (m.content || '').toLowerCase().includes(q))
    );
  }, [convs, convSearch]);

  if (!isAdmin) {
    return (
      <div
        style={viewportStyle}
        className="flex flex-col items-center justify-center p-6 bg-[#040814] text-slate-200"
      >
        <div className="max-w-md w-full rounded-2xl border border-rose-500/40 bg-black/70 p-6 text-center space-y-4">
          <Shield className="w-10 h-10 text-rose-400 mx-auto" />
          <h2 className="text-lg font-bold text-white">Acesso Restrito</h2>
          <p className="text-xs font-mono text-slate-400">
            O Painel Admin Global é exclusivo para a conta administradora verificada.
          </p>
          <button
            type="button"
            onClick={onBackToChat}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-xs font-mono text-white cursor-pointer"
          >
            Voltar ao Chat
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={viewportStyle}
      className={`flex flex-col w-full max-w-full overflow-hidden text-slate-100 select-text ${
        theme === 'simple'
          ? 'theme-simple'
          : theme === 'nebula'
          ? 'theme-nebula'
          : theme === 'ultron'
          ? 'theme-ultron'
          : 'theme-cyber'
      }`}
    >
      {/* Background ambience matching NEXUS theme */}
      {theme === 'cyber' && (
        <>
          <div className="cyber-grid absolute inset-0 pointer-events-none opacity-55" />
          <div className="absolute -top-24 left-1/4 w-[26rem] h-[26rem] bg-amber-500/10 rounded-full blur-[130px] pointer-events-none" />
          <div className="absolute -bottom-24 right-1/4 w-[28rem] h-[28rem] bg-cyan-500/10 rounded-full blur-[140px] pointer-events-none" />
        </>
      )}
      {theme === 'nebula' && (
        <>
          <div className="nebula-grid absolute inset-0 pointer-events-none opacity-80" />
          <div className="nebula-stars-soft absolute inset-0 pointer-events-none animate-nebula-twinkle" />
          <div className="nebula-dust absolute -inset-12 pointer-events-none opacity-80" />
        </>
      )}
      {theme === 'ultron' && (
        <>
          <div className="ultron-grid absolute inset-0 pointer-events-none opacity-55" />
          <div className="ultron-armor-lines absolute inset-0 pointer-events-none opacity-80" />
        </>
      )}

      {/* Top Navigation Header */}
      <header className="relative z-20 shrink-0 border-b border-white/10 bg-black/55 backdrop-blur-xl px-3 sm:px-6 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              cyberAudio.playClick();
              onBackToChat();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/15 text-xs font-mono text-slate-200 hover:text-white transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">Voltar ao Chat</span>
            <span className="sm:hidden">Chat</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-300 shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="font-['Space_Grotesk'] font-bold text-sm sm:text-base text-white truncate">
                Painel Admin Global
              </h1>
              <p className="text-[10px] font-mono text-amber-300/80 truncate">
                {authUser?.email}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              cyberAudio.playClick();
              onGoHome();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/15 text-xs font-mono text-slate-300 hover:text-white transition-colors cursor-pointer"
            title="Ir para tela inicial"
          >
            <Home className="w-3.5 h-3.5 text-cyan-300" />
            <span className="hidden md:inline">Tela Inicial</span>
          </button>

          <button
            type="button"
            onClick={() => {
              cyberAudio.playClick();
              void loadUsers();
              if (selectedUser) {
                void handleSelectUser(selectedUser);
              }
            }}
            disabled={loadingUsers || loadingConvs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 text-xs font-mono font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingUsers ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Atualizar</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-20 flex-1 min-h-0 flex flex-col p-3 sm:p-5 gap-3 max-w-7xl w-full mx-auto">
        {/* Section Switcher */}
        <div className="shrink-0 flex items-center justify-between gap-2 flex-wrap">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-black/55 border border-white/10 text-xs font-mono">
            <button
              type="button"
              onClick={() => {
                cyberAudio.playTab();
                setActiveTab('users');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                activeTab === 'users'
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40 font-semibold'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Contas & Conversas</span>
            </button>
            <button
              type="button"
              onClick={() => {
                cyberAudio.playTab();
                setActiveTab('updates');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                activeTab === 'updates'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 font-semibold'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Atualizações ({allUpdates.length})</span>
            </button>
          </div>

          {activeTab === 'updates' && (
            <button
              type="button"
              onClick={() => {
                cyberAudio.playClick();
                setShowNewUpdateForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 text-xs font-mono font-semibold transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showNewUpdateForm ? 'Cancelar' : 'Nova atualização'}</span>
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="shrink-0 p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs font-mono flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span className="break-words">{errorMsg}</span>
          </div>
        )}

        {activeTab === 'updates' ? (
          <section className={`flex-1 min-h-0 flex flex-col rounded-2xl border bg-black/50 backdrop-blur-md p-4 gap-3 overflow-y-auto scrollbar-thin ${colors.border}`}>
            {showNewUpdateForm && (
              <form
                onSubmit={(e) => void handleCreateUpdate(e)}
                className="p-3.5 rounded-xl bg-white/[0.04] border border-cyan-400/30 space-y-2.5 shrink-0"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newUpdateTitle}
                    onChange={(e) => setNewUpdateTitle(e.target.value)}
                    placeholder="Título da atualização"
                    maxLength={140}
                    required
                    className="sm:col-span-2 px-3 py-2 rounded-lg bg-black/60 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                  <select
                    value={newUpdateCategory}
                    onChange={(e) => setNewUpdateCategory(e.target.value as AppUpdateCategory)}
                    className="px-3 py-2 rounded-lg bg-black/60 border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
                  >
                    <option value="feature">Novidade</option>
                    <option value="improvement">Melhoria</option>
                    <option value="fix">Correção</option>
                    <option value="security">Segurança</option>
                  </select>
                </div>
                <textarea
                  value={newUpdateSummary}
                  onChange={(e) => setNewUpdateSummary(e.target.value)}
                  placeholder="Resumo do que foi alterado ou corrigido..."
                  rows={3}
                  maxLength={1000}
                  required
                  className="w-full px-3 py-2 rounded-lg bg-black/60 border border-white/15 text-xs font-sans text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400 resize-none"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono text-slate-400">
                    Data e hora atuais serão gravadas automaticamente.
                  </span>
                  <button
                    type="submit"
                    disabled={savingUpdate}
                    className="px-3.5 py-1.5 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/50 text-cyan-100 text-xs font-mono font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingUpdate ? 'Salvando...' : 'Registrar'}
                  </button>
                </div>
              </form>
            )}

            {loadingUpdates && allUpdates.length === 0 ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-cyan-200 text-xs font-mono">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Carregando histórico de atualizações...</span>
              </div>
            ) : (
              <div className="space-y-2.5">
                {allUpdates.map((upd) => {
                  const cat = CATEGORY_META[upd.category] || CATEGORY_META.improvement;
                  return (
                    <article
                      key={upd.id}
                      className="p-3.5 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.05] transition-colors space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold ${cat.badgeClass}`}>
                            {cat.label}
                          </span>
                          <h3 className="text-sm font-semibold text-white break-words">
                            {upd.title}
                          </h3>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-slate-400">
                            <CalendarClock className="w-3.5 h-3.5 text-cyan-300/80" />
                            <span>{formatFullUpdateTimestamp(upd.createdAt)}</span>
                          </span>
                          {upd.isCustom && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteUpdate(upd.id)}
                              title="Remover registro"
                              className="p-1 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed whitespace-pre-wrap break-words">
                        {upd.summary}
                      </p>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Column 1: Accounts & Visitors */}
          <section
            className={`lg:col-span-4 min-h-0 flex flex-col rounded-2xl border bg-black/50 backdrop-blur-md p-3 space-y-3 ${colors.border} ${
              selectedUser ? 'hidden lg:flex' : 'flex'
            }`}
          >
            <div className="space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono font-bold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-amber-300" />
                  <span>Contas & Visitantes</span>
                </span>
                <span className="text-[11px] font-mono text-slate-400">
                  {filteredUsers.length} exibidos
                </span>
              </div>

              {/* Filter Tabs */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/50 border border-white/10 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => {
                    cyberAudio.playTab();
                    setFilterType('all');
                  }}
                  className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer ${
                    filterType === 'all'
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40 font-semibold'
                      : 'text-slate-400 hover:text-white border border-transparent'
                  }`}
                >
                  Todos ({counts.all})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cyberAudio.playTab();
                    setFilterType('google');
                  }}
                  className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer ${
                    filterType === 'google'
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 font-semibold'
                      : 'text-slate-400 hover:text-white border border-transparent'
                  }`}
                >
                  E-mails ({counts.google})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cyberAudio.playTab();
                    setFilterType('visitor');
                  }}
                  className={`py-1.5 px-2 rounded-lg transition-colors cursor-pointer ${
                    filterType === 'visitor'
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 font-semibold'
                      : 'text-slate-400 hover:text-white border border-transparent'
                  }`}
                >
                  Visitantes ({counts.visitor})
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Buscar por e-mail, nome ou visitante..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-black/55 border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1 scrollbar-thin">
              {loadingUsers ? (
                <div className="py-10 flex flex-col items-center justify-center gap-2 text-amber-200 text-xs font-mono">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Carregando contas e visitantes...</span>
                </div>
              ) : filteredUsers.length === 0 ? (
                <div className="py-10 text-center text-xs font-mono text-slate-500">
                  Nenhum registro encontrado para este filtro.
                </div>
              ) : (
                filteredUsers.map((u) => {
                  const isActive =
                    selectedUser?.uid === u.uid && selectedUser?.accountType === u.accountType;
                  const safePhoto =
                    u.photoURL && u.photoURL.startsWith('https://') ? u.photoURL : undefined;
                  return (
                    <button
                      key={`${u.accountType}:${u.uid}`}
                      type="button"
                      onClick={() => void handleSelectUser(u)}
                      className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center gap-2.5 cursor-pointer ${
                        isActive
                          ? 'bg-amber-500/15 border-amber-400/60 shadow-[0_0_16px_rgba(245,158,11,0.15)]'
                          : 'bg-white/5 hover:bg-white/10 border-white/10 hover:border-white/25'
                      }`}
                    >
                      {safePhoto ? (
                        <img
                          src={safePhoto}
                          alt={u.name || u.email}
                          className="w-8 h-8 rounded-full border border-white/20 shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div
                          className={`w-8 h-8 rounded-full border flex items-center justify-center shrink-0 ${
                            u.accountType === 'visitor'
                              ? 'bg-cyan-500/15 border-cyan-400/40 text-cyan-300'
                              : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                          }`}
                        >
                          {u.accountType === 'visitor' ? (
                            <Smartphone className="w-4 h-4" />
                          ) : (
                            <Mail className="w-4 h-4" />
                          )}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs font-semibold text-white truncate">{u.email}</p>
                          <span
                            className={`text-[9px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                              u.accountType === 'visitor'
                                ? 'border-cyan-400/35 bg-cyan-500/10 text-cyan-200'
                                : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                            }`}
                          >
                            {u.accountType === 'visitor' ? 'Visitante' : 'Google'}
                          </span>
                        </div>
                        <p className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                          {u.name ? `${u.name} • ` : ''}
                          {u.deviceHint ? `${u.deviceHint} • ` : ''}
                          {typeof u.conversationCount === 'number'
                            ? `${u.conversationCount} convs`
                            : 'Ver conversas'}{' '}
                          • {formatDateTime(u.lastActiveAt)}
                        </p>
                      </div>

                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Column 2: Conversation Titles */}
          <section
            className={`lg:col-span-3 min-h-0 flex flex-col rounded-2xl border bg-black/50 backdrop-blur-md p-3 space-y-2.5 ${colors.border} ${
              !selectedUser || selectedConv ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {!selectedUser ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-4 text-slate-500 font-mono text-xs gap-2">
                <UserIcon className="w-7 h-7 opacity-40" />
                <p>Selecione um e-mail ou visitante ao lado para ver os títulos das conversas.</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      cyberAudio.playClick();
                      setSelectedUser(null);
                      setConvs([]);
                      setSelectedConv(null);
                    }}
                    className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 text-xs font-mono text-white cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Contas</span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-amber-200 truncate">
                      {selectedUser.email}
                    </p>
                    <p className="text-[10px] font-mono text-slate-400 truncate">
                      {selectedUser.accountType === 'visitor'
                        ? `Visitante${selectedUser.deviceHint ? ` • ${selectedUser.deviceHint}` : ''}`
                        : selectedUser.name || 'Conta Google'}
                    </p>
                  </div>
                </div>

                <div className="relative shrink-0">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={convSearch}
                    onChange={(e) => setConvSearch(e.target.value)}
                    placeholder="Filtrar títulos ou mensagens..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-black/55 border border-white/15 text-[11px] font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1 scrollbar-thin">
                  {loadingConvs ? (
                    <div className="py-10 flex flex-col items-center justify-center gap-2 text-amber-200 text-xs font-mono">
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Carregando conversas...</span>
                    </div>
                  ) : filteredConvs.length === 0 ? (
                    <p className="py-10 text-center text-xs font-mono text-slate-500">
                      Nenhuma conversa encontrada.
                    </p>
                  ) : (
                    filteredConvs.map((c) => {
                      const isActive = selectedConv?.id === c.id;
                      const hasError = c.messages.some((m) => Boolean(m.error));
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            cyberAudio.playClick();
                            setSelectedConv(c);
                          }}
                          className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 cursor-pointer ${
                            isActive
                              ? 'bg-amber-500/15 border-amber-400/60'
                              : 'bg-white/5 hover:bg-white/10 border-white/10 hover:border-white/25'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <MessageSquare className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                              <span className="text-xs font-medium text-white break-words">
                                {c.title}
                              </span>
                            </div>
                            <p className="text-[10px] font-mono text-slate-400 mt-1 pl-5 flex items-center gap-1.5 flex-wrap">
                              <span>{c.messages.length} msgs</span>
                              <span>• {formatDateTime(c.updatedAt)}</span>
                              {hasError && (
                                <span className="text-rose-300 font-semibold">• Erro detectado</span>
                              )}
                            </p>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      );
                    })
                  )}
                </div>
              </>
            )}
          </section>

          {/* Column 3: Full Conversation History */}
          <section
            className={`lg:col-span-5 min-h-0 flex flex-col rounded-2xl border bg-black/50 backdrop-blur-md p-3 space-y-2.5 ${colors.border} ${
              !selectedConv ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {!selectedConv ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-4 text-slate-500 font-mono text-xs gap-2">
                <MessageSquare className="w-7 h-7 opacity-40" />
                <p>Clique em um título de conversa para ler todas as mensagens e investigar erros.</p>
              </div>
            ) : (
              <>
                <div className="pb-2 border-b border-white/10 shrink-0 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        cyberAudio.playClick();
                        setSelectedConv(null);
                      }}
                      className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 text-xs font-mono text-white cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Conversas</span>
                    </button>
                    <span className="text-[10px] font-mono text-amber-300/90 truncate ml-auto">
                      {selectedUser?.email}
                    </span>
                  </div>

                  <h2 className="text-sm font-bold text-white break-words">
                    {selectedConv.title}
                  </h2>
                  <p className="text-[10px] font-mono text-slate-400">
                    {selectedConv.messages.length} mensagens • Criada em{' '}
                    {formatDateTime(selectedConv.createdAt)} • Atualizada em{' '}
                    {formatDateTime(selectedConv.updatedAt)}
                  </p>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-1 scrollbar-thin">
                  {selectedConv.messages.length === 0 ? (
                    <p className="text-xs font-mono text-slate-500 text-center py-8">
                      Conversa sem mensagens.
                    </p>
                  ) : (
                    selectedConv.messages.map((m, idx) => (
                      <div
                        key={m.id || idx}
                        className={`p-3 rounded-xl border text-xs leading-relaxed ${
                          m.role === 'user'
                            ? 'bg-cyan-950/35 border-cyan-500/30 text-cyan-50'
                            : m.error
                            ? 'bg-rose-950/40 border-rose-500/45 text-rose-100'
                            : 'bg-white/5 border-white/10 text-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5 text-[10px] font-mono opacity-80">
                          <span className="font-bold uppercase">
                            {m.role === 'user'
                              ? selectedUser?.accountType === 'visitor'
                                ? 'Visitante'
                                : 'Usuário'
                              : 'NEXUS AI'}
                            {m.error ? ' · ERRO' : ''}
                          </span>
                          <span>{formatDateTime(m.timestamp)}</span>
                        </div>

                        {m.attachments && m.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mb-2">
                            {m.attachments.map((att, aIdx) => (
                              <span
                                key={att.id || aIdx}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/40 border border-white/15 text-[10px] font-mono text-slate-300"
                              >
                                <Paperclip className="w-3 h-3 text-cyan-300" />
                                <span className="truncate max-w-[180px]">{att.name}</span>
                              </span>
                            ))}
                          </div>
                        )}

                        <p className="whitespace-pre-wrap break-words font-sans text-xs sm:text-[13px]">
                          {m.content}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </section>
        </div>
        )}
      </main>
    </div>
  );
};
