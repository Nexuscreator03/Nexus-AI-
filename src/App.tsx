import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { User } from 'firebase/auth';
import { ArrowDown, BellOff, BellRing, BookmarkCheck, Check, Maximize2, Volume2, TimerReset, Timer } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { Navbar } from './components/Navbar';
import { ChatMessage } from './components/ChatMessage';
import { ChatInput } from './components/ChatInput';
import { WelcomeHero } from './components/WelcomeHero';
import { ThinkingIndicator } from './components/ThinkingIndicator';
import type { FocusSessionState } from './components/RemindersModal';
import type { LiveTranscriptTurn } from './components/LiveVoiceModal';
import { OfflineIndicator } from './components/OfflineIndicator';

const AccountModal = lazy(() =>
  import('./components/AccountModal').then((m) => ({ default: m.AccountModal }))
);
const RemindersModal = lazy(() =>
  import('./components/RemindersModal').then((m) => ({ default: m.RemindersModal }))
);
const ReminderAlarmOverlay = lazy(() =>
  import('./components/ReminderAlarmOverlay').then((m) => ({ default: m.ReminderAlarmOverlay }))
);
const FlashcardsModal = lazy(() =>
  import('./components/FlashcardsModal').then((m) => ({ default: m.FlashcardsModal }))
);
const NexusSite = lazy(() =>
  import('./components/NexusSite').then((m) => ({ default: m.NexusSite }))
);
const AdminPanelView = lazy(() =>
  import('./components/AdminPanelView').then((m) => ({ default: m.AdminPanelView }))
);
const LiveVoiceModal = lazy(() =>
  import('./components/LiveVoiceModal').then((m) => ({ default: m.LiveVoiceModal }))
);
const NexusAssistantOverlay = lazy(() =>
  import('./components/NexusAssistantOverlay').then((m) => ({ default: m.NexusAssistantOverlay }))
);
import {
  Conversation,
  Message,
  PersonaMode,
  ThemeMode,
  Attachment,
  Project,
  Reminder,
  ReminderRepeat,
  UserProfile,
  ClientLocation,
  ResponseCustomization,
  MemorizedConversation,
  VisualSearchItem,
} from './types/chat';
import { cyberAudio } from './utils/audio';
import { prefetchVoicePreviews, unlockAudioContextSync } from './utils/browserTts';
import {
  safeSetItem,
  safeGetItem,
  safeRemoveItem,
  pruneStorageToFreeSpace,
} from './utils/storage';
import {
  extractUserKnowledge,
  buildCrossConversationMemory,
  learnFromFeedback,
  isMemorizeCommand,
  buildMemorizedConversationSnapshot,
} from './utils/memory';
import {
  computeNextReminderDue,
  formatReminderDue,
  parseReminderBlockItems,
} from './utils/reminders';
import {
  closeReminderNotifications,
  playReminderSoundAndVoice,
  showMobileReminderNotification,
  speakReminderAlert,
  startContinuousReminderAlarm,
  stopContinuousReminderAlarm,
} from './utils/reminderAlerts';
import { ackReminderOnPushServer, syncRemindersWithPushServer } from './utils/webPush';
import {
  subscribeToAuth,
  signInWithEmailAccount,
  signOutEmailAccount,
  loadCloudUserProfile,
  saveCloudUserProfile,
  registerCloudUserDirectory,
  loadCloudConversations,
  saveCloudConversation,
  deleteCloudConversation,
  loadCloudProjects,
  saveCloudProject,
  deleteCloudProject,
  loadCloudReminders,
  saveCloudReminder,
  deleteCloudReminder,
  isNexusAdminUser,
  ensureVisitorSessionRegistered,
  syncVisitorConversation,
} from './firebase';

const STORAGE_KEY = 'nexus_conversations_v1';
const ACTIVE_CONV_KEY = 'nexus_active_conv_v1';
const THEME_KEY = 'nexus_theme_v1';
const PROJECTS_KEY = 'nexus_projects_v1';
const PROFILE_KEY = 'nexus_user_profile_v1';
const USE_SEARCH_KEY = 'nexus_use_search_v1';
const LOCATION_ENABLED_KEY = 'nexus_location_enabled_v1';
const LOCATION_CACHE_KEY = 'nexus_location_cache_v1';
const PERSONA_KEY = 'nexus_persona_v1';
const RESPONSE_PREFS_KEY = 'nexus_response_prefs_v1';
const REMINDERS_KEY = 'nexus_reminders_v1';
const DISMISSED_ALARMS_KEY = 'nexus_dismissed_alarms_v1';

function loadDismissedAlarmKeys(): Set<string> {
  try {
    const raw = safeGetItem(DISMISSED_ALARMS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is string => typeof x === 'string').slice(-160));
  } catch {
    return new Set();
  }
}

function persistDismissedAlarmKeys(keys: Set<string>): void {
  try {
    const arr = Array.from(keys).slice(-160);
    safeSetItem(DISMISSED_ALARMS_KEY, JSON.stringify(arr));
  } catch {}
}

const DEFAULT_RESPONSE_PREFS: ResponseCustomization = {
  tone: 'friendly',
  length: 'balanced',
  format: 'rich',
  useEmojis: true,
  fontSize: 'medium',
  fontFamily: 'sans',
  lineSpacing: 'compact',
  showReadingMeta: true,
  voiceName: 'Kore',
  customInstructions: '',
};

pruneStorageToFreeSpace();

const DEFAULT_PROJECTS: Project[] = [
  { id: 'proj-dev', name: 'Desenvolvimento', color: '#06b6d4', createdAt: Date.now() },
  { id: 'proj-estudos', name: 'Estudos & Ciência', color: '#a855f7', createdAt: Date.now() },
  { id: 'proj-geral', name: 'Geral & Ideias', color: '#10b981', createdAt: Date.now() },
];

const DEFAULT_PROFILE: UserProfile = {
  humorPreference: true,
  technicalDepth: 'high',
  autonomyDecisiveness: true,
  likedTopics: ['explicações claras', 'humor leve e amigável'],
  dislikedTopics: [],
  userVibe: 'humorous',
  totalLikes: 0,
  totalDislikes: 0,
  notes: [],
  slangTerms: [],
  slangCounts: {},
};

function mergeStringArrays(a: string[] = [], b: string[] = [], limit = 30): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of [...a, ...b]) {
    const clean = (item || '').trim();
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
    if (result.length >= limit) break;
  }
  return result;
}

function mergeMemorizedConversations(
  a: MemorizedConversation[] = [],
  b: MemorizedConversation[] = [],
  limit = 40
): MemorizedConversation[] {
  const byKey = new Map<string, MemorizedConversation>();
  for (const item of [...a, ...b]) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.title !== 'string') {
      continue;
    }
    const key = item.sourceConvId || item.id;
    const prev = byKey.get(key);
    if (!prev || (item.memorizedAt || 0) >= (prev.memorizedAt || 0)) {
      byKey.set(key, {
        ...item,
        title: item.title.slice(0, 120),
        summary: String(item.summary || '').slice(0, 560),
        keyPoints: Array.isArray(item.keyPoints)
          ? item.keyPoints.filter((k): k is string => typeof k === 'string').slice(0, 6)
          : [],
        messageCount: typeof item.messageCount === 'number' ? item.messageCount : 0,
        memorizedAt: typeof item.memorizedAt === 'number' ? item.memorizedAt : Date.now(),
      });
    }
  }
  return Array.from(byKey.values())
    .sort((x, y) => (y.memorizedAt || 0) - (x.memorizedAt || 0))
    .slice(0, limit);
}

function safeParseConversations(raw: string | null): Conversation[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((c): c is Conversation => Boolean(c && typeof c === 'object' && typeof c.id === 'string'))
      .map((c) => ({
        ...c,
        title: typeof c.title === 'string' && c.title.trim() ? c.title : 'Conversa',
        messages: Array.isArray(c.messages)
          ? c.messages.filter(
              (m): m is Message =>
                Boolean(m && typeof m === 'object' && typeof m.id === 'string' && typeof m.content === 'string')
            )
          : [],
        createdAt: typeof c.createdAt === 'number' ? c.createdAt : Date.now(),
        updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : Date.now(),
        isCustomTitle: Boolean(c.isCustomTitle),
      }));
  } catch (e) {
    console.error('Failed to parse conversations:', e);
    return [];
  }
}

function safeParseProjects(raw: string | null): Project[] {
  if (!raw) return DEFAULT_PROJECTS;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_PROJECTS;
    const valid = parsed.filter(
      (p): p is Project =>
        Boolean(p && typeof p === 'object' && typeof p.id === 'string' && typeof p.name === 'string')
    );
    return valid.length > 0 ? valid : DEFAULT_PROJECTS;
  } catch (e) {
    console.error('Failed to parse projects:', e);
    return DEFAULT_PROJECTS;
  }
}

function safeParseProfile(raw: string | null): UserProfile {
  if (!raw) return DEFAULT_PROFILE;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return DEFAULT_PROFILE;
    return {
      ...DEFAULT_PROFILE,
      ...parsed,
      likedTopics: Array.isArray(parsed.likedTopics) ? parsed.likedTopics : DEFAULT_PROFILE.likedTopics,
      dislikedTopics: Array.isArray(parsed.dislikedTopics) ? parsed.dislikedTopics : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      slangTerms: Array.isArray(parsed.slangTerms) ? parsed.slangTerms : [],
      slangCounts:
        parsed.slangCounts && typeof parsed.slangCounts === 'object' && !Array.isArray(parsed.slangCounts)
          ? parsed.slangCounts
          : {},
      memorizedConversations: Array.isArray(parsed.memorizedConversations)
        ? mergeMemorizedConversations(parsed.memorizedConversations, [], 40)
        : [],
      totalLikes: typeof parsed.totalLikes === 'number' ? parsed.totalLikes : 0,
      totalDislikes: typeof parsed.totalDislikes === 'number' ? parsed.totalDislikes : 0,
    };
  } catch (e) {
    console.error('Failed to parse profile:', e);
    return DEFAULT_PROFILE;
  }
}

function safeParseReminders(raw: string | null): Reminder[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is Reminder => Boolean(r && typeof r === 'object' && typeof r.id === 'string' && typeof r.title === 'string'))
      .map((r) => ({
        ...r,
        title: r.title.trim().slice(0, 200),
        completed: Boolean(r.completed),
        dueAt: typeof r.dueAt === 'number' ? r.dueAt : null,
        createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
        updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : Date.now(),
      }));
  } catch {
    return [];
  }
}

function safeParseResponsePrefs(raw: string | null): ResponseCustomization {
  if (!raw) return DEFAULT_RESPONSE_PREFS;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return DEFAULT_RESPONSE_PREFS;
    }
    const validTones = new Set(['friendly', 'professional', 'creative', 'didactic']);
    const validLengths = new Set(['short', 'balanced', 'detailed']);
    const validFormats = new Set(['rich', 'bullets', 'steps', 'plain']);
    const validSizes = new Set(['small', 'medium', 'large']);
    const validFamilies = new Set(['sans', 'serif', 'mono']);
    const validSpacing = new Set(['compact', 'comfortable']);
    const validVoices = new Set(['Kore', 'Zephyr', 'Charon', 'Fenrir']);
    return {
      tone: validTones.has(parsed.tone) ? parsed.tone : DEFAULT_RESPONSE_PREFS.tone,
      length: validLengths.has(parsed.length) ? parsed.length : DEFAULT_RESPONSE_PREFS.length,
      format: validFormats.has(parsed.format) ? parsed.format : DEFAULT_RESPONSE_PREFS.format,
      useEmojis: typeof parsed.useEmojis === 'boolean' ? parsed.useEmojis : DEFAULT_RESPONSE_PREFS.useEmojis,
      fontSize: validSizes.has(parsed.fontSize) ? parsed.fontSize : DEFAULT_RESPONSE_PREFS.fontSize,
      fontFamily: validFamilies.has(parsed.fontFamily) ? parsed.fontFamily : DEFAULT_RESPONSE_PREFS.fontFamily,
      lineSpacing: validSpacing.has(parsed.lineSpacing) ? parsed.lineSpacing : DEFAULT_RESPONSE_PREFS.lineSpacing,
      showReadingMeta:
        typeof parsed.showReadingMeta === 'boolean'
          ? parsed.showReadingMeta
          : DEFAULT_RESPONSE_PREFS.showReadingMeta,
      voiceName: validVoices.has(parsed.voiceName) ? parsed.voiceName : DEFAULT_RESPONSE_PREFS.voiceName,
      customInstructions:
        typeof parsed.customInstructions === 'string'
          ? parsed.customInstructions.slice(0, 240)
          : '',
    };
  } catch {
    return DEFAULT_RESPONSE_PREFS;
  }
}

function safeParseCachedLocation(raw: string | null): ClientLocation | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof parsed.lat === 'number' &&
      typeof parsed.lon === 'number'
    ) {
      return parsed as ClientLocation;
    }
  } catch {}
  return null;
}

function fitWordsLocal(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const words = clean.split(' ');
  let out = '';
  for (const w of words) {
    const candidate = out ? `${out} ${w}` : w;
    if (candidate.length <= maxChars) {
      out = candidate;
    } else {
      break;
    }
  }
  return out || clean.slice(0, maxChars).trim();
}

function buildConciseLocalTopic(raw: string, maxChars = 22): string {
  let clean = (raw || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[`*_#>"'«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  clean = clean
    .replace(
      /^(?:oi|ol[áa]|e\s*a[íi]|fala|salve|bom\s+dia|boa\s+tarde|boa\s+noite|nexus|por\s+favor|pfv|ei)\b[\s,!:.-]*/i,
      ''
    )
    .replace(
      /^(?:me\s+(?:diz|fala|explica|conta|ajuda\s+com|ajuda\s+a|mostra|dá|da|passa|resume|resuma)|pode\s+(?:me\s+)?(?:dizer|falar|explicar|buscar|pesquisar|ver|ajudar\s+com)|quero\s+(?:saber|entender|ver|aprender)\s*(?:sobre|como)?|busca(?:r)?\s+(?:sobre|por|na\s+internet)?|pesquisa(?:r)?\s+(?:sobre|por|na\s+internet)?|o\s+que\s+(?:é|eh|são|significa|aconteceu\s+(?:com|em|no|na))|quais\s+(?:são|foram)|qual\s+(?:é|o|a)|como\s+(?:está|esta|tá|ta|fazer|funciona)|quem\s+(?:é|foi)|onde\s+(?:fica|está))\b[\s,?:.-]*/i,
      ''
    )
    .replace(/[?!.,;:]+$/g, '')
    .trim();

  if (!clean) return '';
  const capitalized = clean.charAt(0).toUpperCase() + clean.slice(1);
  return fitWordsLocal(capitalized, maxChars);
}

function buildConciseLocalTitle(raw: string, attachments?: Attachment[]): string {
  const clean = (raw || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[`*_#>"'«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) {
    if (attachments?.some((a) => a.type === 'audio')) return 'Análise de áudio';
    if (attachments?.some((a) => a.type === 'image')) return 'Análise de imagem';
    if (attachments && attachments.length > 0) return 'Análise de arquivo';
    return 'Nova conversa';
  }
  const withoutGreeting = clean
    .replace(
      /^(?:(?:oi+|ol[aá]+|eae|e\s+a[ií]|tudo\s+(?:bem|bom)|td\s+bem|como\s+vai|bom\s+dia|boa\s+tarde|boa\s+noite|salve|opa|fala|ei|gearon|nexus|por\s+favor|pfv)\b[\s,!:.-]*)+/i,
      ''
    )
    .replace(
      /^(?:me\s+(?:diz|diga|fala|fale|explica|explique|conta|conte|ajuda\s+com|ajuda\s+a|mostra|mostre|d[aá]|passa|resume|resuma)|pode\s+(?:me\s+)?(?:dizer|falar|explicar|buscar|pesquisar|ver|ajudar\s+com)|quero\s+(?:saber|entender|ver|aprender|fazer)\s*(?:sobre|como)?|busca(?:r)?\s+(?:sobre|por|na\s+internet)?|pesquisa(?:r)?\s+(?:sobre|por|na\s+internet)?|o\s+que\s+(?:[eé]|eh|s[aã]o|significa)|quais\s+(?:s[aã]o|foram)|qual\s+(?:[eé]|o|a)|quanto\s+(?:[eé]|custa|t[aá]|vale)|como\s+(?:est[aá]|t[aá]|fazer|funciona|resolver|criar|evitar)|por\s*qu[eê]|quem\s+(?:[eé]|foi)|onde\s+(?:fica|est[aá]))\b[\s,?:.-]*/i,
      ''
    )
    .replace(/[.…,:;!?\-]+$/g, '')
    .replace(/\?+/g, '')
    .trim();

  const candidate = withoutGreeting.length >= 3 ? withoutGreeting : clean.replace(/\?+/g, '');
  const capitalized = candidate.charAt(0).toUpperCase() + candidate.slice(1);
  const words = capitalized.split(/\s+/).filter(Boolean).slice(0, 4).join(' ');
  let fitted = fitWordsLocal(words, 36).replace(/[.…,:;!?\-]+$/, '').trim();
  const danglingRegex =
    /\s+(?:a|o|as|os|e|ou|de|da|do|das|dos|em|na|no|nas|nos|para|pra|pro|por|pelo|pela|com|sem|que|como|se|ao|aos|à|às|um|uma|uns|umas)$/i;
  while (danglingRegex.test(fitted) && fitted.includes(' ')) {
    fitted = fitted.replace(danglingRegex, '').trim();
  }
  return fitted || 'Nova conversa';
}

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>(() =>
    safeParseConversations(safeGetItem(STORAGE_KEY))
  );

  const [projects, setProjects] = useState<Project[]>(() =>
    safeParseProjects(safeGetItem(PROJECTS_KEY))
  );

  const [userProfile, setUserProfile] = useState<UserProfile>(() =>
    safeParseProfile(safeGetItem(PROFILE_KEY))
  );

  const [activeId, setActiveId] = useState<string | null>(() => {
    try {
      const savedProfile = safeParseProfile(safeGetItem(PROFILE_KEY));
      if (savedProfile.email && savedProfile.email.trim()) {
        return null;
      }
      return safeGetItem(ACTIVE_CONV_KEY);
    } catch {
      return null;
    }
  });

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAccountOpen, setIsAccountOpen] = useState(false);
  const [reminders, setReminders] = useState<Reminder[]>(() => safeParseReminders(safeGetItem(REMINDERS_KEY)));
  const [isRemindersOpen, setIsRemindersOpen] = useState(false);
  const [dueBannerReminders, setDueBannerReminders] = useState<Reminder[]>([]);
  const [alarmQueue, setAlarmQueue] = useState<Reminder[]>([]);
  const [alarmSpeaking, setAlarmSpeaking] = useState(false);
  const [alarmMuted, setAlarmMuted] = useState(false);
  const [memorizeToast, setMemorizeToast] = useState<string | null>(null);
  const memorizeToastTimerRef = useRef<number | null>(null);
  const [studySourceContent, setStudySourceContent] = useState<string>('');
  const [isStudyOpen, setIsStudyOpen] = useState(false);
  const [focusSession, setFocusSession] = useState<FocusSessionState>({
    running: false,
    mode: 'focus',
    totalSec: 25 * 60,
    remainingSec: 25 * 60,
    reminderId: null,
  });

  const [thinkingConvIds, setThinkingConvIds] = useState<Set<string>>(() => new Set());
  const [thinkingStatuses, setThinkingStatuses] = useState<
    Record<string, { text: string; progress?: number }>
  >({});
  const [streamingMsgIds, setStreamingMsgIds] = useState<Set<string>>(() => new Set());
  const isThinking = activeId ? thinkingConvIds.has(activeId) : false;
  const [useSearch, setUseSearch] = useState<boolean>(() => {
    return safeGetItem(USE_SEARCH_KEY) === 'true';
  });
  const [persona, setPersona] = useState<PersonaMode>(() => {
    const saved = safeGetItem(PERSONA_KEY);
    if (saved === 'standard' || saved === 'cyber' || saved === 'code' || saved === 'concise') {
      return saved;
    }
    return 'standard';
  });
  const [responsePrefs, setResponsePrefs] = useState<ResponseCustomization>(() =>
    safeParseResponsePrefs(safeGetItem(RESPONSE_PREFS_KEY))
  );
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = safeGetItem(THEME_KEY);
      if (saved === 'simple' || saved === 'cyber' || saved === 'nebula' || saved === 'ultron') {
        return saved;
      }
    } catch {}
    return 'cyber';
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isLiveVoiceOpen, setIsLiveVoiceOpen] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [assistantInitialMode, setAssistantInitialMode] = useState<'voice' | 'text'>('voice');
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const VISIBLE_MSG_STEP = 30;
  const [visibleMsgCount, setVisibleMsgCount] = useState<number>(VISIBLE_MSG_STEP);
  const [locationEnabled, setLocationEnabled] = useState<boolean>(() => {
    return safeGetItem(LOCATION_ENABLED_KEY) === 'true';
  });
  const [clientLocation, setClientLocation] = useState<ClientLocation | null>(() => {
    if (safeGetItem(LOCATION_ENABLED_KEY) !== 'true') return null;
    return safeParseCachedLocation(safeGetItem(LOCATION_CACHE_KEY));
  });
  const [locationStatus, setLocationStatus] = useState<'idle' | 'loading' | 'active' | 'error'>(() => {
    if (safeGetItem(LOCATION_ENABLED_KEY) !== 'true') return 'idle';
    const cached = safeParseCachedLocation(safeGetItem(LOCATION_CACHE_KEY));
    return cached ? 'active' : 'loading';
  });
  const [locationError, setLocationError] = useState<string | null>(null);
  const locationEnabledRef = useRef(locationEnabled);
  locationEnabledRef.current = locationEnabled;

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const hasRegisteredEmail = Boolean(authUser?.email || (userProfile.email && userProfile.email.trim()));
  const [allowSiteWhenSignedIn, setAllowSiteWhenSignedIn] = useState(false);
  const [viewMode, setViewMode] = useState<'site' | 'chat' | 'admin'>(() => {
    const savedProfile = safeParseProfile(safeGetItem(PROFILE_KEY));
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
      return 'admin';
    }
    if (savedProfile.email && savedProfile.email.trim()) {
      return 'chat';
    }
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/chat')) {
      return 'chat';
    }
    return 'site';
  });

  const [viewportBox, setViewportBox] = useState<{
    height: number | null;
    offsetTop: number;
    isKeyboardOpen: boolean;
  }>(() => {
    if (typeof window === 'undefined') {
      return { height: null, offsetTop: 0, isKeyboardOpen: false };
    }
    const vv = window.visualViewport;
    const height = vv ? Math.round(vv.height) : window.innerHeight;
    const offsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
    return { height, offsetTop, isKeyboardOpen: false };
  });

  const appShellRef = useRef<HTMLDivElement>(null);
  const mainColRef = useRef<HTMLDivElement>(null);
  const baselineHeightRef = useRef<number>(
    typeof window !== 'undefined'
      ? Math.round(window.visualViewport?.height || window.innerHeight)
      : 0
  );
  const lastWidthRef = useRef<number>(
    typeof window !== 'undefined' ? window.innerWidth : 0
  );
  const pendingScrollToBottomRef = useRef(false);
  const syncViewportRef = useRef<(() => void) | null>(null);
  const userInteractedWithConvRef = useRef(false);
  const hasActiveChatContentRef = useRef(false);

  useEffect(() => {
    if (hasRegisteredEmail && viewMode !== 'chat' && viewMode !== 'admin' && !allowSiteWhenSignedIn) {
      setViewMode('chat');
      if (typeof window !== 'undefined' && window.location.pathname !== '/chat') {
        window.history.replaceState({}, '', '/chat');
      }
    }
  }, [hasRegisteredEmail, viewMode, allowSiteWhenSignedIn]);

  useEffect(() => {
    const handlePopState = () => {
      if (window.location.pathname.startsWith('/admin') && isNexusAdminUser(authUser)) {
        setViewMode('admin');
      } else if ((hasRegisteredEmail && !allowSiteWhenSignedIn) || window.location.pathname.startsWith('/chat')) {
        setViewMode('chat');
      } else {
        setViewMode('site');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [hasRegisteredEmail, allowSiteWhenSignedIn, authUser]);

  // Dynamically bind app height & top to window.visualViewport so mobile virtual keyboard never clips Navbar
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId: number | null = null;
    let lastHeight = Math.round(window.visualViewport?.height || window.innerHeight);
    const timers: number[] = [];

    const resetAncestorScrolls = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
      if (document.documentElement.scrollTop !== 0 || document.documentElement.scrollLeft !== 0) {
        document.documentElement.scrollTop = 0;
        document.documentElement.scrollLeft = 0;
      }
      if (document.body.scrollTop !== 0 || document.body.scrollLeft !== 0) {
        document.body.scrollTop = 0;
        document.body.scrollLeft = 0;
      }
      const rootEl = document.getElementById('root');
      if (rootEl && (rootEl.scrollTop !== 0 || rootEl.scrollLeft !== 0)) {
        rootEl.scrollTop = 0;
        rootEl.scrollLeft = 0;
      }
      if (appShellRef.current && (appShellRef.current.scrollTop !== 0 || appShellRef.current.scrollLeft !== 0)) {
        appShellRef.current.scrollTop = 0;
        appShellRef.current.scrollLeft = 0;
      }
      if (mainColRef.current && (mainColRef.current.scrollTop !== 0 || mainColRef.current.scrollLeft !== 0)) {
        mainColRef.current.scrollTop = 0;
        mainColRef.current.scrollLeft = 0;
      }
    };

    const isTextInputFocused = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'TEXTAREA' || tag === 'INPUT' || el.isContentEditable;
    };

    const syncViewportMetrics = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        const vv = window.visualViewport;
        const height = Math.round(vv ? vv.height : window.innerHeight);
        const offsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
        const width = window.innerWidth;

        if (Math.abs(width - lastWidthRef.current) > 40) {
          lastWidthRef.current = width;
          baselineHeightRef.current = height;
        } else if (!isTextInputFocused() || height >= baselineHeightRef.current) {
          baselineHeightRef.current = height;
        }

        const isKeyboardOpen = baselineHeightRef.current - height > 110;

        // Track if user was near bottom right as the keyboard shrinks the messages pane
        if (height < lastHeight - 80 && hasActiveChatContentRef.current) {
          const scroller = scrollContainerRef.current;
          if (scroller) {
            const dist = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
            if (dist < 220) {
              pendingScrollToBottomRef.current = true;
            }
          }
        }
        lastHeight = height;

        setViewportBox((prev) =>
          prev.height === height &&
          prev.offsetTop === offsetTop &&
          prev.isKeyboardOpen === isKeyboardOpen
            ? prev
            : { height, offsetTop, isKeyboardOpen }
        );

        resetAncestorScrolls();
      });
    };

    const scheduleDelayedSync = () => {
      syncViewportMetrics();
      [80, 220, 420].forEach((delay) => {
        const id = window.setTimeout(syncViewportMetrics, delay);
        timers.push(id);
      });
    };

    syncViewportRef.current = scheduleDelayedSync;

    const handleCaptureScroll = (e: Event) => {
      const target = e.target;
      const rootEl = document.getElementById('root');
      if (
        target === document ||
        target === document.documentElement ||
        target === document.body ||
        target === rootEl ||
        target === appShellRef.current ||
        target === mainColRef.current
      ) {
        resetAncestorScrolls();
        syncViewportMetrics();
      }
    };

    const handleFocusOut = () => {
      // Allow baseline to restore cleanly once keyboard closes
      scheduleDelayedSync();
    };

    syncViewportMetrics();

    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', syncViewportMetrics);
      vv.addEventListener('scroll', syncViewportMetrics);
    }
    window.addEventListener('resize', syncViewportMetrics);
    window.addEventListener('orientationchange', scheduleDelayedSync);
    window.addEventListener('focusin', scheduleDelayedSync);
    window.addEventListener('focusout', handleFocusOut);
    document.addEventListener('scroll', handleCaptureScroll, true);

    return () => {
      syncViewportRef.current = null;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      timers.forEach((id) => window.clearTimeout(id));
      if (vv) {
        vv.removeEventListener('resize', syncViewportMetrics);
        vv.removeEventListener('scroll', syncViewportMetrics);
      }
      window.removeEventListener('resize', syncViewportMetrics);
      window.removeEventListener('orientationchange', scheduleDelayedSync);
      window.removeEventListener('focusin', scheduleDelayedSync);
      window.removeEventListener('focusout', handleFocusOut);
      document.removeEventListener('scroll', handleCaptureScroll, true);
    };
  }, []);

  useEffect(() => {
    let retryTimer: number | null = null;
    void prefetchVoicePreviews().then((complete) => {
      if (!complete) {
        retryTimer = window.setTimeout(() => {
          void prefetchVoicePreviews();
        }, 4500);
      }
    });
    return () => {
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, []);

  useEffect(() => {
    if (!pendingScrollToBottomRef.current) return;
    pendingScrollToBottomRef.current = false;
    const scroller = scrollContainerRef.current;
    if (!scroller) return;
    if (!hasActiveChatContentRef.current) {
      scroller.scrollTop = 0;
    }
  }, [viewportBox.height]);

  const navigateToView = (nextView: 'site' | 'chat' | 'admin') => {
    setViewMode(nextView);
    if (typeof window !== 'undefined') {
      const targetPath =
        nextView === 'admin' ? '/admin' : nextView === 'chat' ? '/chat' : '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const latestConversationsRef = useRef<Conversation[]>(conversations);
  latestConversationsRef.current = conversations;
  const latestRemindersRef = useRef<Reminder[]>(reminders);
  latestRemindersRef.current = reminders;
  const syncedUidRef = useRef<string | null>(null);
  const cloudProfileLoadedRef = useRef<string | null>(null);
  const profileSyncTimerRef = useRef<number | null>(null);
  const visitorBackfilledRef = useRef(false);
  const dismissedAlarmKeysRef = useRef<Set<string>>(loadDismissedAlarmKeys());
  const bannerAudioReminderIdRef = useRef<string | null>(null);

  // Subscribe to Firebase Auth state & sync cloud memory, settings & reminders for logged-in email
  useEffect(() => {
    const unsub = subscribeToAuth(async (user) => {
      setAuthUser(user);
      if (!user) {
        syncedUidRef.current = null;
        cloudProfileLoadedRef.current = null;
        setViewMode((prev) => (prev === 'admin' ? 'chat' : prev));
        if (!visitorBackfilledRef.current) {
          visitorBackfilledRef.current = true;
          const localNonEmpty = latestConversationsRef.current
            .filter((c) => c.messages && c.messages.length > 0)
            .slice(0, 8);
          if (localNonEmpty.length > 0) {
            void ensureVisitorSessionRegistered().then((id) => {
              if (!id) return;
              localNonEmpty.forEach((c) => {
                void syncVisitorConversation(c).catch(() => {});
              });
            });
          }
        }
        return;
      }
      if (!isNexusAdminUser(user)) {
        setViewMode((prev) => (prev === 'admin' ? 'chat' : prev));
      }

      if (syncedUidRef.current === user.uid) return;
      syncedUidRef.current = user.uid;

      if (!userInteractedWithConvRef.current && user.email) {
        setActiveId(null);
      }

      try {
        const [cloudProfile, cloudConvs, cloudProjs, cloudReminders] = await Promise.all([
          loadCloudUserProfile(user.uid).catch(() => null),
          loadCloudConversations(user.uid).catch(() => [] as Conversation[]),
          loadCloudProjects(user.uid).catch(() => [] as Project[]),
          loadCloudReminders(user.uid).catch(() => [] as Reminder[]),
          registerCloudUserDirectory(user).catch(() => {}),
        ]);

        const { accountSettings, ...cloudProfileFields } = cloudProfile || {};

        setUserProfile((local) => ({
          ...local,
          ...cloudProfileFields,
          email: user.email || cloudProfileFields?.email || local.email,
          name: cloudProfileFields?.name || local.name || user.displayName || undefined,
          city: cloudProfileFields?.city || local.city,
          likedTopics: mergeStringArrays(cloudProfileFields?.likedTopics, local.likedTopics, 30),
          dislikedTopics: mergeStringArrays(cloudProfileFields?.dislikedTopics, local.dislikedTopics, 30),
          notes: mergeStringArrays(cloudProfileFields?.notes, local.notes, 50),
          slangTerms: mergeStringArrays(cloudProfileFields?.slangTerms, local.slangTerms, 25),
          memorizedConversations: mergeMemorizedConversations(
            cloudProfileFields?.memorizedConversations,
            local.memorizedConversations,
            40
          ),
          totalLikes: Math.max(cloudProfileFields?.totalLikes || 0, local.totalLikes || 0),
          totalDislikes: Math.max(cloudProfileFields?.totalDislikes || 0, local.totalDislikes || 0),
        }));

        if (accountSettings) {
          if (accountSettings.theme) {
            setTheme(accountSettings.theme);
          }
          if (accountSettings.persona) {
            setPersona(accountSettings.persona);
          }
          if (typeof accountSettings.useSearch === 'boolean') {
            setUseSearch(accountSettings.useSearch);
          }
          if (accountSettings.responsePrefs) {
            setResponsePrefs((local) => ({
              ...local,
              ...accountSettings.responsePrefs,
            }));
          }
        }

        const cloudIds = new Set(cloudConvs.map((c) => c.id));
        const localOnlyConvs = latestConversationsRef.current.filter((c) => !cloudIds.has(c.id));
        if (localOnlyConvs.length > 0) {
          localOnlyConvs.forEach((c) => saveCloudConversation(user.uid, c).catch(() => {}));
        }

        if (cloudConvs.length > 0) {
          setConversations((local) => {
            const byId = new Map<string, Conversation>();
            for (const c of local) byId.set(c.id, c);
            for (const c of cloudConvs) {
              const existing = byId.get(c.id);
              if (!existing || c.updatedAt >= existing.updatedAt) {
                byId.set(c.id, {
                  ...c,
                  ...(existing?.isCustomTitle ? { isCustomTitle: true, title: existing.title } : {}),
                });
              }
            }
            return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
          });
        }

        if (cloudProjs.length > 0) {
          setProjects((local) => {
            const byId = new Map<string, Project>();
            for (const p of local) byId.set(p.id, p);
            for (const p of cloudProjs) byId.set(p.id, p);
            return Array.from(byId.values());
          });
        }

        const cloudRemIds = new Set(cloudReminders.map((r) => r.id));
        const localOnlyReminders = latestRemindersRef.current.filter((r) => !cloudRemIds.has(r.id));
        if (localOnlyReminders.length > 0) {
          localOnlyReminders.forEach((r) => saveCloudReminder(user.uid, r).catch(() => {}));
        }
        if (cloudReminders.length > 0) {
          setReminders((local) => {
            const byId = new Map<string, Reminder>();
            for (const r of local) byId.set(r.id, r);
            for (const r of cloudReminders) {
              const existing = byId.get(r.id);
              if (!existing || r.updatedAt >= existing.updatedAt) {
                byId.set(r.id, { ...r, notifiedAt: existing?.notifiedAt });
              }
            }
            return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
          });
        }

        cloudProfileLoadedRef.current = user.uid;
      } catch (err) {
        console.warn('Cloud sync load warning:', err);
        cloudProfileLoadedRef.current = user.uid;
      }
    });

    return () => unsub();
  }, []);

  // Debounced cloud profile & account preferences save when signed in
  useEffect(() => {
    safeSetItem(PROFILE_KEY, JSON.stringify(userProfile));
    if (!authUser || cloudProfileLoadedRef.current !== authUser.uid) return;

    if (profileSyncTimerRef.current) {
      window.clearTimeout(profileSyncTimerRef.current);
    }
    profileSyncTimerRef.current = window.setTimeout(() => {
      saveCloudUserProfile(authUser, userProfile, {
        theme,
        persona,
        useSearch,
        responsePrefs,
      }).catch(() => {});
    }, 600);

    return () => {
      if (profileSyncTimerRef.current) {
        window.clearTimeout(profileSyncTimerRef.current);
      }
    };
  }, [userProfile, theme, persona, useSearch, responsePrefs, authUser]);

  // Persist reminders locally & sync with server Web Push scheduler (fast keepalive + self-heal)
  useEffect(() => {
    safeSetItem(REMINDERS_KEY, JSON.stringify(reminders));
    const t = window.setTimeout(() => {
      void syncRemindersWithPushServer(reminders);
    }, 150);
    return () => window.clearTimeout(t);
  }, [reminders]);

  useEffect(() => {
    const syncNow = () => {
      if (document.visibilityState === 'visible') {
        void syncRemindersWithPushServer(latestRemindersRef.current);
      }
    };
    window.addEventListener('focus', syncNow);
    document.addEventListener('visibilitychange', syncNow);
    return () => {
      window.removeEventListener('focus', syncNow);
      document.removeEventListener('visibilitychange', syncNow);
    };
  }, []);

  // Handle closed-app Web Push notification click opened via query string
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const remId = params.get('reminder');
    if (!remId) return;
    const action = params.get('action') || 'alarm';
    const titleParam = params.get('title') || '';
    const notesParam = params.get('notes') || '';
    const repeatParam = params.get('repeat') as ReminderRepeat | null;
    const dueAtParam = Number(params.get('dueAt')) || Date.now();

    params.delete('reminder');
    params.delete('action');
    params.delete('title');
    params.delete('notes');
    params.delete('repeat');
    params.delete('dueAt');
    const cleanQuery = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`);

    if (action === 'dismiss') {
      handleDismissReminder(remId, dueAtParam);
      return;
    }
    if (action === 'done') {
      handleToggleReminder(remId);
      return;
    }
    if (action === 'snooze') {
      handleSnoozeReminder(remId, 10);
      return;
    }
    const existing = latestRemindersRef.current.find((r) => r.id === remId);
    const validRepeat: ReminderRepeat =
      repeatParam === 'daily' || repeatParam === 'weekdays' || repeatParam === 'weekly'
        ? repeatParam
        : existing?.repeat || 'none';
    const alarmItem: Reminder = existing || {
      id: remId,
      title: titleParam || 'Lembrete GearOn',
      notes: notesParam || undefined,
      dueAt: dueAtParam,
      repeat: validRepeat,
      completed: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setDueBannerReminders((prev) => prev.filter((r) => r.id !== alarmItem.id));
    setAlarmMuted(false);
    setAlarmQueue((prev) => [alarmItem, ...prev.filter((r) => r.id !== alarmItem.id)]);
  }, []);

  // Global one-time audio unlock so reminder ringtones & neural voice play immediately when due
  useEffect(() => {
    const unlockOnce = () => {
      cyberAudio.unlock();
      unlockAudioContextSync();
    };
    window.addEventListener('pointerdown', unlockOnce, { once: true, passive: true });
    window.addEventListener('touchstart', unlockOnce, { once: true, passive: true });
    window.addEventListener('keydown', unlockOnce, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('touchstart', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, []);

  const activeAlarm = alarmQueue[0] || null;
  const activeAlarmId = activeAlarm?.id || null;

  // Handle PWA App Shortcut launch (/?assistant=voice or /?assistant=text)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const assistantParam = params.get('assistant');
    if (assistantParam !== 'voice' && assistantParam !== 'text') return;
    params.delete('assistant');
    const cleanQuery = params.toString();
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`
    );
    setAssistantInitialMode(assistantParam);
    setIsAssistantOpen(true);
  }, []);


  // Drive continuous looping ringtone + vibration + chosen neural voice while an alarm is on screen
  useEffect(() => {
    if (!activeAlarm) {
      stopContinuousReminderAlarm();
      setAlarmSpeaking(false);
      setAlarmMuted(false);
      return;
    }

    if (alarmMuted) {
      stopContinuousReminderAlarm();
      setAlarmSpeaking(false);
      return;
    }

    startContinuousReminderAlarm(activeAlarm, {
      voiceName: responsePrefs.voiceName || 'Kore',
      onSpeakingChange: setAlarmSpeaking,
      onAutoStop: () => {
        setAlarmMuted(true);
        setAlarmSpeaking(false);
      },
    });

    return () => {
      stopContinuousReminderAlarm();
    };
  }, [activeAlarmId, alarmMuted, responsePrefs.voiceName]);

  const markAlarmOccurrenceDismissed = (id: string, dueAt?: number | null) => {
    const key = dueAt ? `${id}:${dueAt}` : '';
    if (key) {
      dismissedAlarmKeysRef.current.add(key);
      persistDismissedAlarmKeys(dismissedAlarmKeysRef.current);
    }
  };

  const isAlarmOccurrenceDismissed = (id: string, dueAt?: number | null): boolean => {
    if (!dueAt) return false;
    return dismissedAlarmKeysRef.current.has(`${id}:${dueAt}`);
  };

  const triggerSubtleTopReminder = (item: Reminder) => {
    setDueBannerReminders((prev) => [item, ...prev.filter((r) => r.id !== item.id)].slice(0, 3));
    bannerAudioReminderIdRef.current = item.id;
    cyberAudio.unlock();
    unlockAudioContextSync();
    playReminderSoundAndVoice(item, {
      voiceName: responsePrefs.voiceName || 'Kore',
      forceSound: true,
      useAlarmToneBurst: false,
    });
  };

  useEffect(() => {
    const checkDueReminders = () => {
      const now = Date.now();
      const dueNow = latestRemindersRef.current.filter(
        (r) =>
          !r.completed &&
          typeof r.dueAt === 'number' &&
          r.dueAt <= now &&
          !r.notifiedAt &&
          !isAlarmOccurrenceDismissed(r.id, r.dueAt)
      );
      if (dueNow.length === 0) return;

      const dueIds = new Set(dueNow.map((r) => r.id));

      setReminders((prev) =>
        prev.map((r) => (dueIds.has(r.id) ? { ...r, notifiedAt: now } : r))
      );

      const isAppOpenVisible =
        typeof document !== 'undefined' && document.visibilityState === 'visible';

      if (isAppOpenVisible) {
        // App is OPEN: show only a subtle reminder banner at the top with sound + chosen voice
        setDueBannerReminders((prev) => {
          const existingIds = new Set(prev.map((x) => x.id));
          const additions = dueNow.filter((d) => !existingIds.has(d.id));
          return additions.length > 0 ? [...additions, ...prev].slice(0, 3) : prev;
        });
        const first = dueNow[0];
        if (first) {
          bannerAudioReminderIdRef.current = first.id;
          cyberAudio.unlock();
          unlockAudioContextSync();
          playReminderSoundAndVoice(first, {
            voiceName: responsePrefs.voiceName || 'Kore',
            forceSound: true,
            useAlarmToneBurst: false,
          });
        }
      } else {
        // App is in background/minimized: fire high-priority alarm notification & queue fullscreen alarm
        setAlarmMuted(false);
        setAlarmQueue((prev) => {
          const existingIds = new Set(prev.map((x) => x.id));
          const additions = dueNow.filter((d) => !existingIds.has(d.id));
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });

        dueNow.slice(0, 3).forEach((r) => {
          void showMobileReminderNotification(r);
        });
      }
    };

    checkDueReminders();
    const timer = window.setInterval(checkDueReminders, 5000);
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        checkDueReminders();
      }
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onResume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onResume);
    };
  }, [responsePrefs.voiceName]);

  // Listen to Service Worker push delivery & notification actions (mobile & desktop)
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data) return;

      if (data.type === 'NEXUS_PUSH_DELIVERED') {
        const remId = data.reminderId;
        if (!remId) return;
        const dueAt = Number(data.dueAt) || Date.now();
        if (isAlarmOccurrenceDismissed(remId, dueAt)) return;

        const existing = latestRemindersRef.current.find((r) => r.id === remId);
        if (existing?.completed) return;

        const item: Reminder = existing || {
          id: remId,
          title: data.title || 'Lembrete GearOn',
          notes: data.notes || undefined,
          dueAt,
          repeat: data.repeat || 'none',
          completed: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };

        const alreadyHandledInUi =
          dueBannerReminders.some((b) => b.id === remId) ||
          alarmQueue.some((a) => a.id === remId);
        if (alreadyHandledInUi) return;

        setReminders((prev) =>
          prev.map((r) => (r.id === remId ? { ...r, notifiedAt: Date.now() } : r))
        );

        if (document.visibilityState === 'visible') {
          triggerSubtleTopReminder(item);
        } else {
          setAlarmMuted(false);
          setAlarmQueue((prev) => [item, ...prev.filter((r) => r.id !== item.id)]);
        }
        return;
      }

      if (data.type !== 'NEXUS_REMINDER_ACTION') return;
      const { action, reminderId, title, notes, repeat, dueAt } = data;
      if (action === 'dismiss' && reminderId) {
        handleDismissReminder(reminderId, dueAt);
      } else if (action === 'done' && reminderId) {
        handleToggleReminder(reminderId);
      } else if (action === 'snooze' && reminderId) {
        handleSnoozeReminder(reminderId, 10);
      } else if (reminderId) {
        const existing = latestRemindersRef.current.find((r) => r.id === reminderId);
        const alarmItem: Reminder = existing || {
          id: reminderId,
          title: title || 'Lembrete GearOn',
          notes: notes || undefined,
          dueAt: Number(dueAt) || Date.now(),
          repeat: repeat || 'none',
          completed: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        setDueBannerReminders((prev) => prev.filter((r) => r.id !== reminderId));
        setAlarmMuted(false);
        setAlarmQueue((prev) => [alarmItem, ...prev.filter((r) => r.id !== alarmItem.id)]);
      } else {
        setIsRemindersOpen(true);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  });

  // Focus Mode background countdown timer (continues ticking when RemindersModal is closed)
  useEffect(() => {
    if (!focusSession.running) return;
    const interval = window.setInterval(() => {
      setFocusSession((prev) => {
        if (!prev.running) return prev;
        if (prev.remainingSec <= 1) {
          return { ...prev, running: false, remainingSec: 0 };
        }
        return { ...prev, remainingSec: prev.remainingSec - 1 };
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [focusSession.running]);

  // Trigger subtle top reminder when open, or fullscreen alarm + push notification when hidden
  const lastFocusNotifiedRef = useRef<number>(0);
  useEffect(() => {
    if (focusSession.running || focusSession.remainingSec !== 0 || focusSession.totalSec <= 0) return;
    const now = Date.now();
    if (now - lastFocusNotifiedRef.current < 2500) return;
    lastFocusNotifiedRef.current = now;

    const linkedReminder = focusSession.reminderId
      ? latestRemindersRef.current.find((r) => r.id === focusSession.reminderId)
      : latestRemindersRef.current.find((r) => !r.completed);
    const doneTitle =
      focusSession.mode === 'break'
        ? 'Pausa concluída! Hora de voltar ao foco.'
        : linkedReminder
        ? `Tempo de foco concluído: ${linkedReminder.title}`
        : 'Tempo de foco concluído!';
    const doneNotes =
      focusSession.mode === 'break'
        ? 'Retome seu lembrete quando estiver pronto.'
        : 'Que tal uma pausa curta de 5 min?';

    const focusAlarm: Reminder = {
      id: `focus-${now}`,
      title: doneTitle,
      notes: doneNotes,
      dueAt: now,
      completed: false,
      createdAt: now,
      updatedAt: now,
    };

    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      triggerSubtleTopReminder(focusAlarm);
    } else {
      setAlarmMuted(false);
      setAlarmQueue((prev) => [focusAlarm, ...prev]);
      void showMobileReminderNotification({
        id: focusAlarm.id,
        title: doneTitle,
        notes: doneNotes,
        dueAt: now,
      });
    }
  }, [focusSession.running, focusSession.remainingSec, focusSession.totalSec, focusSession.mode, focusSession.reminderId, responsePrefs.voiceName]);

  // Instantaneous, zero-lag theme switching across all themes
  const handleThemeChange = (nextTheme: ThemeMode) => {
    if (nextTheme === theme) return;
    setTheme(nextTheme);
  };

  useEffect(() => {
    safeSetItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    safeSetItem(USE_SEARCH_KEY, useSearch ? 'true' : 'false');
  }, [useSearch]);

  useEffect(() => {
    safeSetItem(PERSONA_KEY, persona);
  }, [persona]);

  useEffect(() => {
    safeSetItem(RESPONSE_PREFS_KEY, JSON.stringify(responsePrefs));
  }, [responsePrefs]);

  useEffect(() => {
    safeSetItem(LOCATION_ENABLED_KEY, locationEnabled ? 'true' : 'false');
    if (!locationEnabled) {
      safeRemoveItem(LOCATION_CACHE_KEY);
    }
  }, [locationEnabled]);

  useEffect(() => {
    safeSetItem(PROJECTS_KEY, JSON.stringify(projects));
  }, [projects]);

  useEffect(() => {
    if (streamingMsgIds.size > 0) return;
    try {
      const cleanConvs = conversations.map((c) => ({
        ...c,
        messages: c.messages.map((m) => ({
          ...m,
          attachments: m.attachments?.map((att) => ({
            id: att.id,
            name: att.name,
            type: att.type,
            mimeType: att.mimeType,
            size: att.size,
            durationSec: att.durationSec,
            source: att.source,
            textContent: att.textContent,
            dataUrl: att.dataUrl && att.dataUrl.length > 50000 ? '' : att.dataUrl,
            base64Data: '',
          })),
        })),
      }));
      safeSetItem(STORAGE_KEY, JSON.stringify(cleanConvs));
    } catch (e) {
      console.error('Failed to save conversations:', e);
    }
  }, [conversations, streamingMsgIds]);

  useEffect(() => {
    if (activeId) {
      safeSetItem(ACTIVE_CONV_KEY, activeId);
    } else {
      safeRemoveItem(ACTIVE_CONV_KEY);
    }
  }, [activeId]);

  const isNearBottomRef = useRef(true);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current;
    if (el) {
      if (behavior === 'auto') {
        el.scrollTop = el.scrollHeight;
      } else {
        el.scrollTo({ top: el.scrollHeight, behavior });
      }
    }
    isNearBottomRef.current = true;
    setShowScrollBottom(false);
  };

  const handleMessagesScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (!hasActiveChatContentRef.current) {
      isNearBottomRef.current = false;
      setShowScrollBottom(false);
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 180;
    setShowScrollBottom(distanceFromBottom > 160);
  };

  const activeConversation = conversations.find((c) => c.id === activeId) || null;
  const activeMessageCount = activeConversation?.messages.length ?? 0;
  const activeLastMessage = activeConversation?.messages[activeMessageCount - 1];
  const activeLastContentLength = activeLastMessage?.content.length ?? 0;
  const isLastMsgStreaming = Boolean(activeLastMessage && streamingMsgIds.has(activeLastMessage.id));
  hasActiveChatContentRef.current = activeMessageCount > 0 || isThinking;

  const prevActiveIdRef = useRef<string | null>(activeId);
  useEffect(() => {
    const switchedConversation = prevActiveIdRef.current !== activeId;
    prevActiveIdRef.current = activeId;

    if (activeMessageCount > 0 || isThinking) {
      // Only update the manual scroll-down indicator; never yank the viewport down during AI replies
      const el = scrollContainerRef.current;
      if (el) {
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        isNearBottomRef.current = distanceFromBottom < 180;
        setShowScrollBottom(distanceFromBottom > 160);
      }
      if (switchedConversation) {
        // Keep viewport steady at top/current position when changing chat
        pendingScrollToBottomRef.current = false;
      }
    } else {
      pendingScrollToBottomRef.current = false;
      isNearBottomRef.current = false;
      setShowScrollBottom(false);
      const resetTop = () => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
        }
      };
      resetTop();
      const rafId = window.requestAnimationFrame(resetTop);
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [activeId, activeMessageCount, isThinking]);

  // Keep viewport completely still while assistant text streams; avoid forced layout thrash per chunk
  useEffect(() => {
    if (!isLastMsgStreaming) return;
    const rafId = window.requestAnimationFrame(() => {
      const el = scrollContainerRef.current;
      if (!el) return;
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      const shouldShow = distanceFromBottom > 160;
      setShowScrollBottom((prev) => (prev === shouldShow ? prev : shouldShow));
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeLastContentLength, isLastMsgStreaming]);

  const handleSignInAccount = async () => {
    setIsAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithEmailAccount();
    } catch (err: any) {
      setAuthError(err?.message || 'Não foi possível entrar com sua conta Google.');
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleSignOutAccount = async () => {
    try {
      await signOutEmailAccount();
      setUserProfile((prev) => ({ ...prev, email: undefined }));
    } catch (err: any) {
      setAuthError(err?.message || 'Erro ao sair da conta.');
    }
  };

  const syncConvToCloud = (conv: Conversation) => {
    if (authUser) {
      saveCloudConversation(authUser.uid, conv).catch(() => {});
    } else if (conv.messages && conv.messages.length > 0) {
      syncVisitorConversation(conv, userProfile.name).catch(() => {});
    }
  };

  // Real Location detection: GPS first -> reverse geocode -> automatic GeoIP fallback
  const resolveViaIpFallback = async (): Promise<ClientLocation | null> => {
    try {
      const res = await fetch('/api/location/ip');
      if (!res.ok) return null;
      const data = await res.json();
      if (typeof data.lat === 'number' && typeof data.lon === 'number') {
        return {
          lat: data.lat,
          lon: data.lon,
          city: data.city,
          state: data.state,
          country: data.country,
          label:
            data.label ||
            `${data.city || 'Local'}, ${data.state || data.country || ''}`.replace(/,\s*$/, ''),
          source: 'ip',
        };
      }
    } catch {}
    return null;
  };

  const resolveCoordinates = async (
    lat: number,
    lon: number,
    accuracy?: number
  ): Promise<ClientLocation> => {
    try {
      const res = await fetch(`/api/location/reverse?lat=${lat}&lon=${lon}`);
      if (res.ok) {
        const data = await res.json();
        return {
          lat,
          lon,
          accuracy,
          city: data.city,
          state: data.state,
          country: data.country,
          label: data.label || `${lat.toFixed(2)}, ${lon.toFixed(2)}`,
          source: 'gps',
        };
      }
    } catch {}
    return {
      lat,
      lon,
      accuracy,
      label: `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
      source: 'gps',
    };
  };

  const applyResolvedLocation = (loc: ClientLocation) => {
    if (!locationEnabledRef.current) return;
    setClientLocation(loc);
    setLocationStatus('active');
    setLocationError(null);
    safeSetItem(LOCATION_CACHE_KEY, JSON.stringify(loc));
    if (loc.city) {
      setUserProfile((prev) => (prev.city === loc.city ? prev : { ...prev, city: loc.city }));
    }
  };

  const detectAndStoreLocation = async (silent = false) => {
    if (!silent) {
      setLocationStatus('loading');
      setLocationError(null);
    }

    const fallbackToIp = async () => {
      const ipLoc = await resolveViaIpFallback();
      if (!locationEnabledRef.current) return;
      if (ipLoc) {
        applyResolvedLocation(ipLoc);
      } else if (!silent) {
        setLocationStatus('error');
        setLocationError(
          'Não foi possível detectar sua localização automaticamente. Permita o GPS ou informe sua cidade no chat.'
        );
      }
    };

    // On silent startup restore, avoid triggering an unrequested browser GPS permission prompt
    let canQueryGps = 'geolocation' in navigator;
    if (silent && canQueryGps && navigator.permissions?.query) {
      try {
        const perm = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
        if (perm.state !== 'granted') {
          canQueryGps = false;
        }
      } catch {
        canQueryGps = false;
      }
    } else if (silent) {
      canQueryGps = false;
    }

    if (canQueryGps) {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          if (!locationEnabledRef.current) return;
          const resolved = await resolveCoordinates(
            Number(pos.coords.latitude.toFixed(5)),
            Number(pos.coords.longitude.toFixed(5)),
            Math.round(pos.coords.accuracy)
          );
          applyResolvedLocation(resolved);
        },
        fallbackToIp,
        { enableHighAccuracy: !silent, timeout: silent ? 3000 : 4500 }
      );
    } else {
      await fallbackToIp();
    }
  };

  // Auto-restore location on mount if user left it active previously
  useEffect(() => {
    if (locationEnabled) {
      detectAndStoreLocation(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggleLocation = async () => {
    if (locationEnabled || clientLocation || locationStatus === 'active' || locationStatus === 'loading') {
      locationEnabledRef.current = false;
      setLocationEnabled(false);
      setClientLocation(null);
      setLocationStatus('idle');
      setLocationError(null);
      safeSetItem(LOCATION_ENABLED_KEY, 'false');
      safeRemoveItem(LOCATION_CACHE_KEY);
      return;
    }

    locationEnabledRef.current = true;
    setLocationEnabled(true);
    safeSetItem(LOCATION_ENABLED_KEY, 'true');
    await detectAndStoreLocation(false);
  };

  const handleNewConversation = () => {
    userInteractedWithConvRef.current = true;
    pendingScrollToBottomRef.current = false;
    isNearBottomRef.current = false;
    setShowScrollBottom(false);
    setActiveId(null);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
    window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    });
  };

  const handleSelectConversationWithSearch = (id: string, targetMessageId?: string) => {
    userInteractedWithConvRef.current = true;
    setActiveId(id);

    if (highlightTimerRef.current) {
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }

    if (targetMessageId) {
      const targetConv = conversations.find((c) => c.id === id);
      if (targetConv) {
        const targetIdx = targetConv.messages.findIndex((m) => m.id === targetMessageId);
        if (targetIdx >= 0) {
          const needed = targetConv.messages.length - targetIdx + 2;
          setVisibleMsgCount(Math.max(VISIBLE_MSG_STEP, needed));
        } else {
          setVisibleMsgCount(VISIBLE_MSG_STEP);
        }
      } else {
        setVisibleMsgCount(VISIBLE_MSG_STEP);
      }
      setHighlightedMsgId(targetMessageId);
      window.setTimeout(() => {
        const el = document.getElementById(`msg-${targetMessageId}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 90);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedMsgId(null);
      }, 2800);
    } else {
      setVisibleMsgCount(VISIBLE_MSG_STEP);
      setHighlightedMsgId(null);
    }
  };

  const showMemorizeToast = (message: string) => {
    setMemorizeToast(message);
    if (memorizeToastTimerRef.current) {
      window.clearTimeout(memorizeToastTimerRef.current);
    }
    memorizeToastTimerRef.current = window.setTimeout(() => {
      setMemorizeToast(null);
      memorizeToastTimerRef.current = null;
    }, 3400);
  };

  const upsertMemorizedSnapshot = (conv: Conversation, baseProfile?: UserProfile): UserProfile => {
    const existing = (baseProfile?.memorizedConversations || userProfile.memorizedConversations || []).find(
      (m) => m.sourceConvId === conv.id
    );
    const snapshot = buildMemorizedConversationSnapshot(conv, existing?.id);
    const nextList = mergeMemorizedConversations(
      [snapshot],
      baseProfile?.memorizedConversations || userProfile.memorizedConversations || [],
      40
    );
    if (baseProfile) {
      return { ...baseProfile, memorizedConversations: nextList };
    }
    setUserProfile((prev) => ({
      ...prev,
      memorizedConversations: mergeMemorizedConversations([snapshot], prev.memorizedConversations || [], 40),
    }));
    return { ...userProfile, memorizedConversations: nextList };
  };

  const handleCloseLiveVoice = (savedTurns?: LiveTranscriptTurn[], shouldMemorize = false) => {
    setIsLiveVoiceOpen(false);
    if (!savedTurns || savedTurns.length === 0) return;

    const autoMemorize =
      shouldMemorize || savedTurns.some((t) => t.role === 'user' && isMemorizeCommand(t.text));
    const now = Date.now();
    const newMsgs: Message[] = savedTurns.map((t, idx) => ({
      id: `live-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      role: t.role,
      content: t.text,
      timestamp: now + idx,
      ...(autoMemorize ? { memorized: true } : {}),
    }));

    const existingConv = activeId
      ? latestConversationsRef.current.find((c) => c.id === activeId)
      : undefined;

    if (existingConv) {
      const updatedMessages = [...existingConv.messages, ...newMsgs];
      const updatedConv: Conversation = {
        ...existingConv,
        messages: updatedMessages,
        updatedAt: now,
        ...(autoMemorize ? { isMemorized: true, memorizedAt: now } : {}),
      };
      setConversations((prev) =>
        prev.map((c) => (c.id === existingConv.id ? updatedConv : c))
      );
      syncConvToCloud(updatedConv);
      if (autoMemorize) {
        upsertMemorizedSnapshot(updatedConv);
        showMemorizeToast('Informação memorizada');
      }

      void fetch('/api/chat/title', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentTitle: existingConv.title,
          messages: (updatedMessages.length <= 16
            ? updatedMessages
            : [...updatedMessages.slice(0, 2), ...updatedMessages.slice(-14)]
          ).map((m) => ({ role: m.role, content: m.content })),
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const smartTitle = typeof data?.title === 'string' ? data.title.trim() : '';
          if (!smartTitle || smartTitle.length < 2) return;
          setConversations((prev) =>
            prev.map((c) => {
              if (c.id !== existingConv.id || c.title === smartTitle) return c;
              const renamed = { ...c, title: smartTitle, isCustomTitle: false };
              syncConvToCloud(renamed);
              return renamed;
            })
          );
        })
        .catch(() => {});
    } else {
      const newId = 'conv-' + now + '-' + Math.random().toString(36).slice(2, 5);
      const firstUserText = savedTurns.find((t) => t.role === 'user')?.text || savedTurns[0].text;
      const newConv: Conversation = {
        id: newId,
        title: buildConciseLocalTitle(firstUserText),
        messages: newMsgs,
        createdAt: now,
        updatedAt: now,
        ...(autoMemorize ? { isMemorized: true, memorizedAt: now } : {}),
      };
      setConversations((prev) => [newConv, ...prev]);
      setActiveId(newId);
      syncConvToCloud(newConv);
      if (autoMemorize) {
        upsertMemorizedSnapshot(newConv);
        showMemorizeToast('Informação memorizada');
      }

      void fetch('/api/chat/title', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentTitle: newConv.title,
          messages: newMsgs.slice(-14).map((m) => ({ role: m.role, content: m.content })),
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const smartTitle = typeof data?.title === 'string' ? data.title.trim() : '';
          if (smartTitle) {
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== newId || c.title === smartTitle) return c;
                const renamed = { ...c, title: smartTitle, isCustomTitle: false };
                syncConvToCloud(renamed);
                return renamed;
              })
            );
          }
        })
        .catch(() => {});
    }
  };

  const handleDeleteConversation = (id: string) => {
    const targetConv = latestConversationsRef.current.find((c) => c.id === id);
    if (targetConv?.isMemorized && targetConv.messages?.length > 0) {
      // Preserve the latest snapshot permanently even after deleting the chat
      upsertMemorizedSnapshot(targetConv);
    }
    const controller = abortControllersRef.current.get(id);
    if (controller) {
      controller.abort();
      abortControllersRef.current.delete(id);
      setThinkingConvIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setThinkingStatuses((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) {
      setActiveId(null);
    }
    if (authUser) {
      deleteCloudConversation(authUser.uid, id).catch(() => {});
    }
  };

  const handleToggleFavorite = (id: string) => {
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const updated = { ...c, isFavorite: !c.isFavorite, updatedAt: Date.now() };
        syncConvToCloud(updated);
        return updated;
      })
    );
  };

  const handleToggleArchive = (id: string) => {
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const updated = { ...c, isArchived: !c.isArchived, updatedAt: Date.now() };
        syncConvToCloud(updated);
        return updated;
      })
    );
  };

  const handleSetProject = (id: string, projectId?: string) => {
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const updated = { ...c, projectId, updatedAt: Date.now() };
        syncConvToCloud(updated);
        return updated;
      })
    );
  };

  const handleCreateProject = (name: string, color: string, conversationIds?: string[]) => {
    const newProj: Project = {
      id: 'proj-' + Date.now(),
      name,
      color,
      createdAt: Date.now(),
    };
    setProjects((prev) => [...prev, newProj]);
    if (authUser) {
      saveCloudProject(authUser.uid, newProj).catch(() => {});
    }
    if (conversationIds && conversationIds.length > 0) {
      setConversations((prev) =>
        prev.map((c) => {
          if (!conversationIds.includes(c.id)) return c;
          const updated = { ...c, projectId: newProj.id, updatedAt: Date.now() };
          syncConvToCloud(updated);
          return updated;
        })
      );
    }
  };

  const handleDeleteProject = (id: string) => {
    setProjects((prev) => prev.filter((p) => p.id !== id));
    if (authUser) {
      deleteCloudProject(authUser.uid, id).catch(() => {});
    }
    setConversations((prev) =>
      prev.map((c) => {
        if (c.projectId !== id) return c;
        const updated = { ...c, projectId: undefined };
        syncConvToCloud(updated);
        return updated;
      })
    );
  };

  const handleAddReminder = (input: {
    title: string;
    dueAt?: number | null;
    notes?: string;
    repeat?: ReminderRepeat;
    sourceConvId?: string;
  }) => {
    const cleanTitle = (input.title || '').trim().slice(0, 200);
    if (!cleanTitle) return;

    const existing = latestRemindersRef.current.find(
      (r) => !r.completed && r.title.trim().toLowerCase() === cleanTitle.toLowerCase()
    );
    if (existing) return;

    const now = Date.now();
    const newRem: Reminder = {
      id: 'rem-' + now + '-' + Math.random().toString(36).slice(2, 6),
      title: cleanTitle,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 500) : undefined,
      dueAt: typeof input.dueAt === 'number' ? input.dueAt : null,
      repeat: input.repeat && input.repeat !== 'none' ? input.repeat : undefined,
      completed: false,
      sourceConvId: input.sourceConvId,
      createdAt: now,
      updatedAt: now,
    };

    setReminders((prev) => [newRem, ...prev]);
    if (authUser) {
      saveCloudReminder(authUser.uid, newRem).catch(() => {});
    }
  };

  const advanceRecurringReminder = (r: Reminder): Reminder | null => {
    if (!r.repeat || r.repeat === 'none') return null;
    const nextDue = computeNextReminderDue(r.dueAt, r.repeat, Date.now());
    if (!nextDue) return null;
    return {
      ...r,
      dueAt: nextDue,
      notifiedAt: undefined,
      completed: false,
      updatedAt: Date.now(),
    };
  };

  const stopAllAudioForReminder = (id: string) => {
    stopContinuousReminderAlarm();
    if (bannerAudioReminderIdRef.current === id) {
      bannerAudioReminderIdRef.current = null;
    }
    setAlarmSpeaking(false);
    setAlarmMuted(false);
    void closeReminderNotifications(id);
  };

  const handleDismissReminder = (id: string, fallbackDueAt?: number | null) => {
    stopAllAudioForReminder(id);
    const target = latestRemindersRef.current.find((r) => r.id === id);
    const dueAtToDismiss = target?.dueAt ?? fallbackDueAt ?? null;
    markAlarmOccurrenceDismissed(id, dueAtToDismiss);

    const now = Date.now();
    if (target) {
      setReminders((prev) =>
        prev.map((r) => {
          if (r.id !== id) return r;
          if (r.repeat && r.repeat !== 'none') {
            const next = advanceRecurringReminder(r);
            if (next) {
              if (authUser) {
                saveCloudReminder(authUser.uid, next).catch(() => {});
              }
              return next;
            }
          }
          const updated: Reminder = { ...r, notifiedAt: now };
          if (authUser) {
            saveCloudReminder(authUser.uid, updated).catch(() => {});
          }
          return updated;
        })
      );
    }

    setDueBannerReminders((prev) => prev.filter((r) => r.id !== id));
    setAlarmQueue((prev) => prev.filter((r) => r.id !== id));
    void ackReminderOnPushServer(id, 'dismiss');
  };

  const handleToggleReminder = (id: string) => {
    stopAllAudioForReminder(id);
    const target = latestRemindersRef.current.find((r) => r.id === id);
    if (target?.dueAt) {
      markAlarmOccurrenceDismissed(id, target.dueAt);
    }
    setReminders((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const nextRecurring = !r.completed ? advanceRecurringReminder(r) : null;
        const updated: Reminder =
          nextRecurring || {
            ...r,
            completed: !r.completed,
            notifiedAt: !r.completed ? Date.now() : undefined,
            updatedAt: Date.now(),
          };
        if (authUser) {
          saveCloudReminder(authUser.uid, updated).catch(() => {});
        }
        return updated;
      })
    );
    setDueBannerReminders((prev) => prev.filter((r) => r.id !== id));
    setAlarmQueue((prev) => prev.filter((r) => r.id !== id));
    void ackReminderOnPushServer(id, 'done');
  };

  const handleSnoozeReminder = (id: string, minutes = 10) => {
    stopAllAudioForReminder(id);
    const target = latestRemindersRef.current.find((r) => r.id === id);
    if (target?.dueAt) {
      markAlarmOccurrenceDismissed(id, target.dueAt);
    }
    const newDueAt = Date.now() + minutes * 60_000;
    setReminders((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const updated: Reminder = {
          ...r,
          dueAt: newDueAt,
          notifiedAt: undefined,
          completed: false,
          updatedAt: Date.now(),
        };
        if (authUser) {
          saveCloudReminder(authUser.uid, updated).catch(() => {});
        }
        return updated;
      })
    );
    setDueBannerReminders((prev) => prev.filter((r) => r.id !== id));
    setAlarmQueue((prev) => prev.filter((r) => r.id !== id));
    void ackReminderOnPushServer(id, 'snooze', minutes);
  };

  const handleDeleteReminder = (id: string) => {
    stopAllAudioForReminder(id);
    setReminders((prev) => prev.filter((r) => r.id !== id));
    setDueBannerReminders((prev) => prev.filter((r) => r.id !== id));
    setAlarmQueue((prev) => prev.filter((r) => r.id !== id));
    if (authUser) {
      deleteCloudReminder(authUser.uid, id).catch(() => {});
    }
    void ackReminderOnPushServer(id, 'done');
  };

  const handleClearCompletedReminders = () => {
    const completedIds = reminders.filter((r) => r.completed).map((r) => r.id);
    if (completedIds.length === 0) return;
    setReminders((prev) => prev.filter((r) => !r.completed));
    if (authUser) {
      completedIds.forEach((id) => deleteCloudReminder(authUser.uid, id).catch(() => {}));
    }
  };

  const handleClearAll = (type: 'all' | 'archived' = 'all') => {
    if (type === 'archived') {
      const toDelete = conversations.filter((c) => c.isArchived);
      const memorizedSnapshots = toDelete
        .filter((c) => c.isMemorized && c.messages?.length > 0)
        .map((c) => buildMemorizedConversationSnapshot(c));
      if (memorizedSnapshots.length > 0) {
        setUserProfile((prev) => ({
          ...prev,
          memorizedConversations: mergeMemorizedConversations(
            memorizedSnapshots,
            prev.memorizedConversations || [],
            40
          ),
        }));
      }
      toDelete.forEach((c) => {
        abortControllersRef.current.get(c.id)?.abort();
        abortControllersRef.current.delete(c.id);
      });
      setThinkingConvIds((prev) => {
        const next = new Set(prev);
        toDelete.forEach((c) => next.delete(c.id));
        return next;
      });
      setThinkingStatuses((prev) => {
        const next = { ...prev };
        toDelete.forEach((c) => {
          delete next[c.id];
        });
        return next;
      });
      setConversations((prev) => prev.filter((c) => !c.isArchived));
      if (activeConversation?.isArchived) {
        setActiveId(null);
      }
      if (authUser) {
        toDelete.forEach((c) => deleteCloudConversation(authUser.uid, c.id).catch(() => {}));
      }
    } else {
      const toDelete = [...conversations];
      const memorizedSnapshots = toDelete
        .filter((c) => c.isMemorized && c.messages?.length > 0)
        .map((c) => buildMemorizedConversationSnapshot(c));
      if (memorizedSnapshots.length > 0) {
        setUserProfile((prev) => ({
          ...prev,
          memorizedConversations: mergeMemorizedConversations(
            memorizedSnapshots,
            prev.memorizedConversations || [],
            40
          ),
        }));
      }
      abortControllersRef.current.forEach((ctrl) => ctrl.abort());
      abortControllersRef.current.clear();
      setThinkingConvIds(new Set());
      setThinkingStatuses({});
      setConversations([]);
      setActiveId(null);
      if (authUser) {
        toDelete.forEach((c) => deleteCloudConversation(authUser.uid, c.id).catch(() => {}));
      }
    }
  };

  const handleFeedback = (messageId: string, feedback: 'like' | 'dislike' | null) => {
    let targetMsg: Message | undefined;
    let prevFeedback: 'like' | 'dislike' | null | undefined;
    let precedingUserMsg: Message | undefined;

    for (const conv of conversations) {
      const idx = conv.messages.findIndex((m) => m.id === messageId);
      if (idx !== -1) {
        targetMsg = conv.messages[idx];
        prevFeedback = targetMsg.feedback;
        for (let j = idx - 1; j >= 0; j--) {
          if (conv.messages[j].role === 'user') {
            precedingUserMsg = conv.messages[j];
            break;
          }
        }
        break;
      }
    }

    setConversations((prev) =>
      prev.map((conv) => {
        if (!conv.messages.some((m) => m.id === messageId)) return conv;
        const updatedConv: Conversation = {
          ...conv,
          messages: conv.messages.map((m) => (m.id === messageId ? { ...m, feedback } : m)),
        };
        syncConvToCloud(updatedConv);
        return updatedConv;
      })
    );

    if (targetMsg) {
      setUserProfile((prev) =>
        learnFromFeedback(targetMsg!.content, precedingUserMsg?.content, feedback, prevFeedback, prev)
      );
    }
  };

  const handleExportChat = () => {
    if (!activeConversation || activeConversation.messages.length === 0) return;

    let md = `# Conversa com GearOn (NexusBye) - ${activeConversation.title}\n`;
    md += `Data: ${new Date(activeConversation.createdAt).toLocaleString()}\n\n---\n\n`;

    activeConversation.messages.forEach((m) => {
      const sender = m.role === 'user' ? '👤 Usuário' : '⚡ GearOn';
      const time = new Date(m.timestamp).toLocaleTimeString();
      md += `### ${sender} (${time})\n\n${m.content}\n\n`;
      if (m.groundingSources && m.groundingSources.length > 0) {
        md += `#### Fontes Pesquisadas:\n`;
        m.groundingSources.forEach((s) => {
          md += `- [${s.title}](${s.uri})\n`;
        });
        md += `\n`;
      }
      md += `---\n\n`;
    });

    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `nexus-ai-${activeConversation.title.slice(0, 20).replace(/\s+/g, '_')}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPdf = () => {
    if (!activeConversation || activeConversation.messages.length === 0) return;
    const conv = activeConversation;
    void import('./utils/pdfExport').then(({ exportConversationToPdf }) => {
      exportConversationToPdf(conv);
    });
  };

  const handleSendMessage = async (
    content: string,
    attachments?: Attachment[],
    searchOverride?: boolean,
    personaOverride?: PersonaMode,
    forceNewConv?: boolean,
    retryTarget?: { convId: string; baseMessages: Message[] }
  ) => {
    const hasAttachments = Boolean(attachments && attachments.length > 0);
    const trimmed = content.trim();
    if (!trimmed && !hasAttachments) return;

    const effectiveTargetId = retryTarget?.convId || (forceNewConv ? null : activeId);
    if (effectiveTargetId && thinkingConvIds.has(effectiveTargetId)) return;

    const effectiveSearch = searchOverride !== undefined ? searchOverride : useSearch;
    const effectivePersona = personaOverride || persona;

    const fallbackText = hasAttachments
      ? attachments![0].type === 'audio'
        ? 'Mensagem de áudio enviada'
        : attachments![0].type === 'image'
        ? 'Analise esta imagem'
        : 'Analise este arquivo'
      : '';

    const finalContent = trimmed || fallbackText;

    // Automatically learn user facts & preferences from message
    const updatedProfile = extractUserKnowledge(finalContent, {
      ...userProfile,
      email: authUser?.email || userProfile.email,
    });
    if (updatedProfile !== userProfile) {
      setUserProfile(updatedProfile);
    }

    const requestedMemorize = isMemorizeCommand(finalContent);
    const memorizeNow = Date.now();

    const userMsg: Message = {
      id: 'msg-' + memorizeNow + '-' + Math.random().toString(36).slice(2, 7),
      role: 'user',
      content: finalContent,
      timestamp: memorizeNow,
      attachments: hasAttachments ? attachments : undefined,
      ...(requestedMemorize ? { memorized: true } : {}),
    };

    userInteractedWithConvRef.current = true;

    let targetConvId = effectiveTargetId;
    let currentMessages: Message[] = [];
    let convSnapshot: Conversation | null = null;

    if (!targetConvId || !latestConversationsRef.current.some((c) => c.id === targetConvId)) {
      const newId = 'conv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5);
      const newTitle = buildConciseLocalTitle(trimmed, attachments);
      const newConv: Conversation = {
        id: newId,
        title: newTitle,
        messages: [userMsg],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...(requestedMemorize ? { isMemorized: true, memorizedAt: memorizeNow } : {}),
      };

      setConversations((prev) => [newConv, ...prev]);
      setActiveId(newId);
      targetConvId = newId;
      currentMessages = [userMsg];
      convSnapshot = newConv;
    } else {
      const existingConv = latestConversationsRef.current.find((c) => c.id === targetConvId);
      const baseMessages = retryTarget ? retryTarget.baseMessages : existingConv?.messages || [];
      currentMessages = [...baseMessages, userMsg];
      if (existingConv) {
        convSnapshot = {
          ...existingConv,
          messages: currentMessages,
          updatedAt: Date.now(),
          ...(requestedMemorize ? { isMemorized: true, memorizedAt: memorizeNow } : {}),
        };
      }
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== targetConvId) return c;
          return {
            ...c,
            messages: currentMessages,
            updatedAt: Date.now(),
            ...(requestedMemorize ? { isMemorized: true, memorizedAt: memorizeNow } : {}),
          };
        })
      );
    }

    if (convSnapshot) {
      syncConvToCloud(convSnapshot);
    }

    const activeConvKey = targetConvId!;
    let resolvedUserContentForTitle = userMsg.content;

    const applyAudioTranscriptUpdates = (
      items: Array<{ attachmentId?: string; status?: string; text?: string }>
    ) => {
      if (!Array.isArray(items) || items.length === 0) return;

      const directOkTexts = items
        .filter((it) => it?.status === 'ok' && typeof it.text === 'string' && it.text.trim())
        .map((it) => it.text!.trim());

      if (directOkTexts.length > 0) {
        if (resolvedUserContentForTitle === 'Mensagem de áudio enviada') {
          resolvedUserContentForTitle = directOkTexts.join('\n');
        }
        const transcriptJoined = directOkTexts.join(' ');
        if (transcriptJoined.length > 10 || /\d|\b(?:sou|moro|meu|minha|prefiro|gosto)\b/i.test(transcriptJoined)) {
          setUserProfile((prevProfile) =>
            extractUserKnowledge(transcriptJoined, {
              ...prevProfile,
              email: authUser?.email || prevProfile.email,
            })
          );
        }
      }

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== activeConvKey) return c;
          let convChanged = false;
          const nextMessages = c.messages.map((m) => {
            if (m.id !== userMsg.id || !m.attachments || m.attachments.length === 0) return m;

            let audioIdx = 0;
            const okTexts: string[] = [];
            let hasAnyStatus = false;
            let msgChanged = false;

            const nextAttachments = m.attachments.map((att) => {
              const isAudio = att.type === 'audio' || att.mimeType?.startsWith('audio/');
              if (!isAudio) return att;

              const match =
                items.find((it) => it.attachmentId && att.id && it.attachmentId === att.id) ||
                items[audioIdx];
              audioIdx += 1;
              if (!match) return att;

              hasAnyStatus = true;
              const cleanText = typeof match.text === 'string' ? match.text.trim() : '';
              const nextTextContent =
                match.status === 'ok' && cleanText
                  ? cleanText
                  : match.status === 'empty_or_inaudible'
                  ? '[Áudio vazio ou inaudível]'
                  : '[Áudio não compreendido]';

              if (match.status === 'ok' && cleanText) {
                okTexts.push(cleanText);
              }

              if (att.textContent !== nextTextContent) {
                msgChanged = true;
                return { ...att, textContent: nextTextContent };
              }
              return att;
            });

            if (!hasAnyStatus) return m;

            let nextContent = m.content;
            if (m.content === 'Mensagem de áudio enviada') {
              nextContent =
                okTexts.length > 0 ? okTexts.join('\n') : 'Mensagem de áudio (sem fala detectada)';
              if (nextContent !== m.content) {
                msgChanged = true;
              }
            }

            if (!msgChanged) return m;
            convChanged = true;
            return {
              ...m,
              content: nextContent,
              attachments: nextAttachments,
            };
          });

          if (!convChanged) return c;
          const updatedConv: Conversation = {
            ...c,
            messages: nextMessages,
            updatedAt: Date.now(),
          };
          syncConvToCloud(updatedConv);
          return updatedConv;
        })
      );
    };

    const streamingMsgId = 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    let targetBuffer = '';
    let revealedLength = 0;
    let placeholderInserted = false;
    let revealTimerId: number | null = null;

    const markStreamingActive = (active: boolean) => {
      setStreamingMsgIds((prev) => {
        const has = prev.has(streamingMsgId);
        if (active && has) return prev;
        if (!active && !has) return prev;
        const next = new Set(prev);
        if (active) next.add(streamingMsgId);
        else next.delete(streamingMsgId);
        return next;
      });
    };

    const upsertStreamingVisuals = (items: VisualSearchItem[]) => {
      if (!Array.isArray(items) || items.length === 0) return;
      placeholderInserted = true;
      const capped = items.slice(0, 8);
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== activeConvKey) return c;
          const exists = c.messages.some((m) => m.id === streamingMsgId);
          const nextMessages = exists
            ? c.messages.map((m) => (m.id === streamingMsgId ? { ...m, visualResults: capped } : m))
            : [
                ...c.messages,
                {
                  id: streamingMsgId,
                  role: 'model' as const,
                  content: '',
                  visualResults: capped,
                  timestamp: Date.now(),
                },
              ];
          return {
            ...c,
            messages: nextMessages,
            updatedAt: Date.now(),
          };
        })
      );
    };

    const clearStreamingMessage = () => {
      if (!placeholderInserted) return;
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== activeConvKey) return c;
          return {
            ...c,
            messages: c.messages.map((m) =>
              m.id === streamingMsgId ? { ...m, content: '' } : m
            ),
            updatedAt: Date.now(),
          };
        })
      );
    };

    const upsertStreamingMessage = (textValue: string) => {
      if (!textValue) return;
      placeholderInserted = true;
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== activeConvKey) return c;
          const exists = c.messages.some((m) => m.id === streamingMsgId);
          const nextMessages = exists
            ? c.messages.map((m) => (m.id === streamingMsgId ? { ...m, content: textValue } : m))
            : [
                ...c.messages,
                {
                  id: streamingMsgId,
                  role: 'model' as const,
                  content: textValue,
                  timestamp: Date.now(),
                },
              ];
          return {
            ...c,
            messages: nextMessages,
            updatedAt: Date.now(),
          };
        })
      );
    };

    let lastPaintAt = 0;

    const stopRevealLoop = () => {
      if (revealTimerId !== null) {
        window.clearTimeout(revealTimerId);
        revealTimerId = null;
      }
    };

    const enqueueStreamText = (fullAccumulated: string) => {
      targetBuffer = fullAccumulated;
      if (!targetBuffer) return;
      markStreamingActive(true);
      const nowMs = Date.now();
      // Paint the very first token immediately without waiting
      if (!placeholderInserted) {
        revealedLength = targetBuffer.length;
        lastPaintAt = nowMs;
        upsertStreamingMessage(targetBuffer);
        return;
      }
      // Adaptive repaint throttle so long tables/code blocks never freeze the main thread mid-stream
      const intervalMs =
        targetBuffer.length > 2500 ? 140 : targetBuffer.length > 900 ? 85 : 45;
      const waitMs = Math.max(0, intervalMs - (nowMs - lastPaintAt));
      if (waitMs === 0 && revealTimerId === null) {
        revealedLength = targetBuffer.length;
        lastPaintAt = nowMs;
        upsertStreamingMessage(targetBuffer);
        return;
      }
      if (revealTimerId === null) {
        revealTimerId = window.setTimeout(() => {
          revealTimerId = null;
          if (targetBuffer.length > revealedLength) {
            revealedLength = targetBuffer.length;
            lastPaintAt = Date.now();
            upsertStreamingMessage(targetBuffer);
          }
        }, waitMs);
      }
    };

    const flushRemainingWords = async (finalFullText: string, signal: AbortSignal) => {
      targetBuffer = finalFullText;
      stopRevealLoop();
      if (signal.aborted || !targetBuffer) return;
      if (revealedLength < targetBuffer.length) {
        revealedLength = targetBuffer.length;
        upsertStreamingMessage(targetBuffer);
      }
    };

    const initialTopic = buildConciseLocalTopic(finalContent, 20);
    const hasAudioAtt = Boolean(attachments?.some((a) => a.type === 'audio' || a.mimeType?.startsWith('audio/')));
    const hasImageAtt = Boolean(attachments?.some((a) => a.type === 'image'));
    const initialStatusText = hasAudioAtt
      ? 'Convertendo áudio em texto'
      : hasImageAtt
      ? 'Escaneando matriz visual'
      : effectiveSearch
      ? initialTopic
        ? `Varrendo rede: ${initialTopic}`
        : 'Abrindo varredura neural'
      : effectivePersona === 'code'
      ? 'Mapeando arquitetura lógica'
      : 'Ativando núcleo neural';

    setThinkingConvIds((prev) => {
      const next = new Set(prev);
      next.add(activeConvKey);
      return next;
    });
    setThinkingStatuses((prev) => ({
      ...prev,
      [activeConvKey]: { text: initialStatusText, progress: 22 },
    }));
    cyberAudio.playNeuralPulse();

    abortControllersRef.current.get(activeConvKey)?.abort();
    const controller = new AbortController();
    abortControllersRef.current.set(activeConvKey, controller);

    try {
      const now = new Date();
      const days = [
        'domingo',
        'segunda-feira',
        'terça-feira',
        'quarta-feira',
        'quinta-feira',
        'sexta-feira',
        'sábado',
      ];
      const clientTime = {
        iso: now.toISOString(),
        formatted: now.toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'medium' }),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo',
        dayOfWeek: days[now.getDay()],
      };

      const memorizedList = updatedProfile.memorizedConversations || [];
      const hasPastConversations =
        latestConversationsRef.current.some(
          (c) => c.id !== activeConvKey && c.messages && c.messages.length > 0
        ) || memorizedList.length > 0;
      const trimmedQueryForMem = finalContent.trim();
      const isTrivialAckClient =
        trimmedQueryForMem.length <= 42 &&
        !/\b(pesquis|busqu|procur|explic|como\s+(?:fazer|funciona|criar|usar|resolver)|por\s*qu[eê]|qual|quais|quem|quando|onde|quanto|clima|tempo|not[ií]cia|c[oó]digo|erro|bug|sobre|lembr|conversa|falamos|conversamos|assunto|continuando)\b/i.test(
          trimmedQueryForMem
        ) &&
        /^(?:oi+|ol[aá]+|e\s*a[ií]+|eae+|opa+|salve+|fala+|bom\s+dia+|boa\s+tarde+|boa\s+noite+|ok+|okay|blz+|beleza|valeu+|vlw+|obrigad[oa]|brigad[oa]|sim|n[aã]o|entendi|show+|top+|legal|perfeito|tudo\s+(?:bem|bom|certo|tranquilo)|tchau+|flw+|tmj+|k{2,}|ha(?:ha)+|rs(?:rs)+)(?:\s+[\p{L}~-]+){0,4}[!?.,\s]*$/iu.test(
          trimmedQueryForMem
        );

      // Build global cross-conversation memory (includes explicitly memorized snapshots even if deleted)
      const globalMemoryContext =
        hasPastConversations && !isTrivialAckClient
          ? buildCrossConversationMemory(
              finalContent,
              latestConversationsRef.current,
              activeConvKey,
              memorizedList
            )
          : '';

      const recentMessages = currentMessages.slice(-16);
      const formattedHistory = recentMessages.map((m, idx) => {
        const isRecentTail = idx >= recentMessages.length - 6;
        const keepBinaryData = idx >= recentMessages.length - 2;
        const rawText = String(m.content || '');
        const optimizedContent = isRecentTail
          ? rawText
          : m.role === 'model' && rawText.length > 950
          ? `${rawText.slice(0, 900)}\n... [resumido]`
          : rawText.length > 2600
          ? `${rawText.slice(0, 2500)}\n... [resumido]`
          : rawText;
        return {
          role: m.role,
          content: optimizedContent,
          attachments: m.attachments?.map((att) => ({
            id: att.id,
            name: att.name,
            type: att.type,
            mimeType: att.mimeType,
            base64Data: keepBinaryData ? att.base64Data : undefined,
            textContent:
              att.textContent ||
              (!keepBinaryData && att.base64Data
                ? att.type === 'audio'
                  ? '[Áudio enviado anteriormente]'
                  : att.type === 'image'
                  ? '[Imagem enviada anteriormente]'
                  : '[Arquivo enviado anteriormente]'
                : undefined),
          })),
        };
      });

      const activeRemindersPayload = latestRemindersRef.current
        .filter((r) => !r.completed)
        .slice(0, 15)
        .map((r) => ({
          title: r.title,
          dueAt: r.dueAt || null,
          dueFormatted: r.dueAt ? formatReminderDue(r.dueAt) : undefined,
        }));

      // Continuous lightweight style learning persisted locally across conversations
      let stylePrefsPayload: { brevity?: 'concise' | 'detailed'; techLevel?: 'simple' | 'technical'; playfulBias?: boolean } | undefined;
      try {
        const STYLE_KEY = 'gearon_style_prefs_v1';
        const rawStyle = safeGetItem(STYLE_KEY);
        const counts = rawStyle ? JSON.parse(rawStyle) : { concise: 0, detailed: 0, technical: 0, simple: 0, playful: 0 };
        const txt = String(finalContent || '');
        if (/\b(resum[ao]|curt[ao]|diret[ao]|rapidinh[ao]|sem\s+enrola[çc][aã]o|bem\s+brevemente)\b/i.test(txt)) {
          counts.concise = (counts.concise || 0) + 1;
        }
        if (/\b(detalhad[ao]|complet[ao]|aprofundad[ao]|passo\s+a\s+passo|explica\s+tudo|bem\s+explicado)\b/i.test(txt)) {
          counts.detailed = (counts.detailed || 0) + 1;
        }
        if (/(?:```|\b(c[oó]digo|api|sql|typescript|javascript|python|react|node\.?js|arquitetura|docker|algoritmo|debug)\b)/i.test(txt)) {
          counts.technical = (counts.technical || 0) + 1;
        }
        if (/\b(explica\s+f[aá]cil|como\s+se\s+eu\s+tivesse|linguagem\s+simples|bem\s+simples|leigo)\b/i.test(txt)) {
          counts.simple = (counts.simple || 0) + 1;
        }
        if (/(?:k{3,}|hahaha|rsrs|[😂🤣🤪😜😆]|piada|zoeira|abuebe|xablau)/i.test(txt)) {
          counts.playful = (counts.playful || 0) + 1;
        }
        safeSetItem(STYLE_KEY, JSON.stringify(counts));
        const derived: { brevity?: 'concise' | 'detailed'; techLevel?: 'simple' | 'technical'; playfulBias?: boolean } = {};
        if ((counts.concise || 0) >= 2 && (counts.concise || 0) > (counts.detailed || 0)) derived.brevity = 'concise';
        else if ((counts.detailed || 0) >= 2 && (counts.detailed || 0) > (counts.concise || 0)) derived.brevity = 'detailed';
        if ((counts.technical || 0) >= 3 && (counts.technical || 0) > (counts.simple || 0)) derived.techLevel = 'technical';
        else if ((counts.simple || 0) >= 2 && (counts.simple || 0) > (counts.technical || 0)) derived.techLevel = 'simple';
        if ((counts.playful || 0) >= 2) derived.playfulBias = true;
        if (Object.keys(derived).length > 0) stylePrefsPayload = derived;
      } catch {}

      const requestBody = JSON.stringify({
        messages: formattedHistory,
        useSearch: effectiveSearch,
        systemPersona: effectivePersona,
        turboMode: true,
        clientTime,
        clientLocation,
        userProfile: updatedProfile,
        responsePrefs,
        stylePrefs: stylePrefsPayload,
        reminders: activeRemindersPayload,
        globalMemoryContext,
        hasPastConversations,
      });

      const fetchFallbackJsonChat = async () => {
        const jsonRes = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: requestBody,
        });
        if (!jsonRes.ok) {
          const errJson = await jsonRes.json().catch(() => ({}));
          throw new Error(errJson.error || errJson.details || `Erro do servidor (${jsonRes.status})`);
        }
        return jsonRes.json();
      };

      let finalText = '';
      let finalSources: any[] = [];
      let finalVisualResults: VisualSearchItem[] = [];
      let finalQueries: string[] = [];
      let finalVerification: any = undefined;
      let finalModelMeta: Message['modelMeta'] = undefined;
      let finalDurationMs: number | undefined;
      let streamAccumulated = '';
      let needJsonFallback = false;
      let streamErrorMsg: string | null = null;
      let streamErrorRetryable = true;

      try {
        const res = await fetch('/api/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: requestBody,
        });

        if (!res.ok) {
          const errorData = await res.json().catch(() => ({}));
          streamErrorMsg = errorData.error || errorData.details || `Erro do servidor (${res.status})`;
          if ([400, 401, 403, 413, 429].includes(res.status)) {
            streamErrorRetryable = false;
            needJsonFallback = false;
          } else {
            needJsonFallback = true;
          }
        } else {
          const contentType = res.headers.get('content-type') || '';
          if (!contentType.includes('text/event-stream') || !res.body) {
            const data = await res.json();
            if (Array.isArray(data.audioTranscripts)) {
              applyAudioTranscriptUpdates(data.audioTranscripts);
            }
            finalText = data.text || '';
            finalSources = data.groundingSources || [];
            finalVisualResults = Array.isArray(data.visualResults) ? data.visualResults : [];
            finalQueries = data.webSearchQueries || [];
            finalVerification = data.verification;
            if (data.model && data.provider) {
              finalModelMeta = {
                provider: data.provider,
                providerLabel: data.providerLabel,
                model: data.model,
                failoverUsed: Boolean(data.failoverUsed),
                failoverReason: data.failoverReason,
              };
            }
            finalDurationMs = data.durationMs;
            if (!finalText.trim()) {
              needJsonFallback = true;
            }
          } else {
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let sseBuffer = '';
            let finalMeta: any = null;

            const processSseEvent = (rawEvent: string) => {
              const dataLines = rawEvent
                .split(/\r?\n/)
                .filter((l) => l.startsWith('data:'))
                .map((l) => l.slice(5).trim());

              for (const rawJson of dataLines) {
                if (!rawJson) continue;
                try {
                  const parsed = JSON.parse(rawJson);
                  if (parsed.type === 'status' && typeof parsed.text === 'string' && parsed.text.trim()) {
                    setThinkingStatuses((prev) => ({
                      ...prev,
                      [activeConvKey]: {
                        text: parsed.text.trim(),
                        progress: typeof parsed.progress === 'number' ? parsed.progress : prev[activeConvKey]?.progress,
                      },
                    }));
                  } else if (parsed.type === 'audio_transcripts' && Array.isArray(parsed.items)) {
                    applyAudioTranscriptUpdates(parsed.items);
                  } else if (parsed.type === 'visual_results' && Array.isArray(parsed.items) && parsed.items.length > 0) {
                    finalVisualResults = parsed.items;
                    upsertStreamingVisuals(parsed.items);
                  } else if (parsed.type === 'reset') {
                    stopRevealLoop();
                    streamAccumulated = '';
                    targetBuffer = '';
                    revealedLength = 0;
                    streamErrorMsg = null;
                    if (placeholderInserted) {
                      clearStreamingMessage();
                    }
                  } else if (parsed.type === 'chunk' && typeof parsed.text === 'string' && parsed.text.length > 0) {
                    streamAccumulated += parsed.text;
                    enqueueStreamText(streamAccumulated);
                  } else if (parsed.type === 'done') {
                    finalMeta = parsed;
                  } else if (parsed.type === 'error') {
                    streamErrorMsg = parsed.error || 'Erro ao processar transmissão neural.';
                    if (parsed.retryable === false) {
                      streamErrorRetryable = false;
                    }
                  }
                } catch {}
              }
            };

            const readWithIdleTimeout = (idleMs: number) =>
              new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
                const timer = window.setTimeout(() => {
                  reject(Object.assign(new Error('STREAM_IDLE_TIMEOUT'), { code: 'STREAM_IDLE_TIMEOUT' }));
                }, idleMs);
                reader.read().then(
                  (resChunk) => {
                    window.clearTimeout(timer);
                    resolve(resChunk);
                  },
                  (err) => {
                    window.clearTimeout(timer);
                    reject(err);
                  }
                );
              });

            let streamStalledMidway = false;
            while (true) {
              const idleLimitMs = streamAccumulated.length > 0 ? 12000 : 22000;
              let readResult: ReadableStreamReadResult<Uint8Array>;
              try {
                readResult = await readWithIdleTimeout(idleLimitMs);
              } catch (readErr: any) {
                if (readErr?.code === 'STREAM_IDLE_TIMEOUT') {
                  streamStalledMidway = true;
                  reader.cancel().catch(() => {});
                  break;
                }
                throw readErr;
              }
              const { done, value } = readResult;
              if (done) break;

              sseBuffer += decoder.decode(value, { stream: true });
              const rawEvents = sseBuffer.split(/\r?\n\r?\n/);
              sseBuffer = rawEvents.pop() || '';
              for (const rawEvent of rawEvents) {
                processSseEvent(rawEvent);
              }
            }
            if (!streamStalledMidway && sseBuffer.trim()) {
              processSseEvent(sseBuffer);
            }

            if ((streamErrorMsg && !streamAccumulated.trim()) || (!finalMeta?.text?.trim() && !streamAccumulated.trim())) {
              // Avoid double-hitting /api/chat when the server already exhausted quota/attempts with a terminal error
              needJsonFallback = streamErrorRetryable && !String(streamErrorMsg || '').includes('429');
            } else {
              finalText = (finalMeta?.text && finalMeta.text.trim()) || streamAccumulated;
              finalSources = finalMeta?.groundingSources || [];
              if (Array.isArray(finalMeta?.visualResults) && finalMeta.visualResults.length > 0) {
                finalVisualResults = finalMeta.visualResults;
              }
              finalQueries = finalMeta?.webSearchQueries || [];
              finalVerification = finalMeta?.verification;
              if (finalMeta?.model && finalMeta?.provider) {
                finalModelMeta = {
                  provider: finalMeta.provider,
                  providerLabel: finalMeta.providerLabel,
                  model: finalMeta.model,
                  failoverUsed: Boolean(finalMeta.failoverUsed),
                  failoverReason: finalMeta.failoverReason,
                };
              }
              finalDurationMs = finalMeta?.durationMs;
            }
          }
        }
      } catch (streamErr: any) {
        if (streamErr?.name === 'AbortError') {
          throw streamErr;
        }
        streamErrorMsg = streamErr?.message || null;
        if (!streamAccumulated.trim()) {
          needJsonFallback = true;
        } else {
          finalText = streamAccumulated;
        }
      }

      if (needJsonFallback) {
        try {
          const data = await fetchFallbackJsonChat();
          if (Array.isArray(data.audioTranscripts)) {
            applyAudioTranscriptUpdates(data.audioTranscripts);
          }
          finalText = data.text || '';
          finalSources = data.groundingSources || [];
          finalVisualResults = Array.isArray(data.visualResults) ? data.visualResults : [];
          finalQueries = data.webSearchQueries || [];
          finalVerification = data.verification;
          if (data.model && data.provider) {
            finalModelMeta = {
              provider: data.provider,
              providerLabel: data.providerLabel,
              model: data.model,
              failoverUsed: Boolean(data.failoverUsed),
              failoverReason: data.failoverReason,
            };
          }
          finalDurationMs = data.durationMs;
        } catch (fallbackErr: any) {
          if (fallbackErr?.name === 'AbortError') throw fallbackErr;
          throw new Error(fallbackErr?.message || streamErrorMsg || 'Erro temporário de conexão com o GearOn.');
        }
      }

      if (!finalText.trim()) {
        throw new Error(streamErrorMsg || 'Nenhuma resposta recebida do núcleo neural.');
      }

      // Smoothly flush any remaining buffered words word-by-word before finalizing card
      await flushRemainingWords(finalText, controller.signal);
      if (controller.signal.aborted) {
        throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
      }

      const modelMsg: Message = {
        id: streamingMsgId,
        role: 'model',
        content: finalText,
        timestamp: Date.now(),
        groundingSources: finalSources,
        ...(finalVisualResults.length > 0 ? { visualResults: finalVisualResults.slice(0, 8) } : {}),
        ...(requestedMemorize ? { memorized: true } : {}),
        searchQueries: finalQueries,
        ...(finalVerification ? { verification: finalVerification } : {}),
        ...(finalModelMeta ? { modelMeta: finalModelMeta } : {}),
        durationMs: finalDurationMs,
      };

      markStreamingActive(false);
      cyberAudio.playReceive();

      // Auto-sync reminder cards when user explicitly asked NEXUS AI to set a reminder
      if (/\b(me\s+lembr[ae]|cri[ae]\s+(?:um\s+)?lembrete|anot[ae]\s+(?:um\s+)?lembrete|agenda(?:r)?\s+(?:um\s+)?lembrete|avisa(?:r)?\s+(?:eu|me))\b/i.test(finalContent)) {
        const reminderMatches = Array.from(
          finalText.matchAll(/```(?:reminder|lembrete)\r?\n([\s\S]*?)```/gi)
        );
        for (const rm of reminderMatches) {
          const parsedItems = parseReminderBlockItems(rm[1] || '');
          for (const item of parsedItems.slice(0, 5)) {
            handleAddReminder({
              title: item.title,
              dueAt: item.dueAt,
              notes: item.notes,
              sourceConvId: activeConvKey,
            });
          }
        }
      }

      const latestConvBeforeModel = latestConversationsRef.current.find((c) => c.id === activeConvKey);
      const currentTitleForSummary = latestConvBeforeModel?.title || convSnapshot?.title || '';
      const baseMsgsForTitle = currentMessages.map((m) =>
        m.id === userMsg.id
          ? { role: m.role, content: resolvedUserContentForTitle }
          : { role: m.role, content: m.content }
      );
      const allMsgsForTitle = [
        ...baseMsgsForTitle,
        { role: modelMsg.role, content: modelMsg.content },
      ];
      // Preserve opening main topic + newest evolving questions so titles never lose context
      const msgsForTitleSummary =
        allMsgsForTitle.length <= 16
          ? allMsgsForTitle
          : [...allMsgsForTitle.slice(0, 2), ...allMsgsForTitle.slice(-14)];

      let savedConvForMemory: Conversation | null = null;
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== activeConvKey) return c;
          const exists = c.messages.some((m) => m.id === streamingMsgId);
          const nextMessages = exists
            ? c.messages.map((m) => (m.id === streamingMsgId ? modelMsg : m))
            : [...c.messages, modelMsg];
          const shouldBeMemorized = Boolean(c.isMemorized || requestedMemorize);
          const updated: Conversation = {
            ...c,
            messages: nextMessages,
            updatedAt: Date.now(),
            ...(shouldBeMemorized ? { isMemorized: true, memorizedAt: c.memorizedAt || Date.now() } : {}),
          };
          if (shouldBeMemorized) {
            savedConvForMemory = updated;
          }
          syncConvToCloud(updated);
          return updated;
        })
      );

      if (savedConvForMemory || requestedMemorize) {
        const snapshotTarget =
          savedConvForMemory ||
          ({
            ...(latestConvBeforeModel || convSnapshot || {
              id: activeConvKey,
              title: currentTitleForSummary || 'Conversa memorizada',
              createdAt: Date.now(),
            }),
            messages: [...currentMessages, modelMsg],
            updatedAt: Date.now(),
            isMemorized: true,
            memorizedAt: Date.now(),
          } as Conversation);
        upsertMemorizedSnapshot(snapshotTarget);
        if (requestedMemorize) {
          showMemorizeToast('Informação memorizada');
        }
      }

      const trimmedCurrTitle = currentTitleForSummary.trim();
      const hasMeaningfulTitle =
        Boolean(trimmedCurrTitle) &&
        !/^(?:Nova conversa|An[áa]lise de [áa]udio|An[áa]lise de arquivo|An[áa]lise de imagem)$/i.test(
          trimmedCurrTitle
        );
      const isTrivialUserTurnForTitle =
        resolvedUserContentForTitle === 'Mensagem de áudio (sem fala detectada)' ||
        /^(?:oi+|ol[aá]+|e\s*a[ií]|eae|opa|salve|ok+|okay|blz|beleza|valeu|vlw|obrigad[oa]|brigado|brigada|sim|n[aã]o|entendi|show|top|legal|perfeito|tudo\s+bem|tchau|flw|tmj)[!?.,\s]*$/i.test(
          resolvedUserContentForTitle.trim()
        );

      if (msgsForTitleSummary.length > 0 && !(isTrivialUserTurnForTitle && hasMeaningfulTitle)) {
        const reqStamp = Date.now();
        (window as any).__gearonTitleSeq = (window as any).__gearonTitleSeq || {};
        (window as any).__gearonTitleSeq[activeConvKey] = reqStamp;
        void (async () => {
          try {
            const titleRes = await fetch('/api/chat/title', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                currentTitle: currentTitleForSummary,
                messages: msgsForTitleSummary,
              }),
            });
            if (!titleRes.ok) return;
            const titleData = await titleRes.json();
            // Drop stale response if a newer message already triggered a newer title summary
            if ((window as any).__gearonTitleSeq?.[activeConvKey] !== reqStamp) return;
            const smartTitle = typeof titleData?.title === 'string' ? titleData.title.trim() : '';
            if (!smartTitle || smartTitle.length < 2) return;
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== activeConvKey) return c;
                if (c.title === smartTitle && !c.isCustomTitle) return c;
                const updated = { ...c, title: smartTitle, isCustomTitle: false };
                syncConvToCloud(updated);
                return updated;
              })
            );
          } catch {}
        })();
      }
    } catch (err: any) {
      stopRevealLoop();
      markStreamingActive(false);

      if (err?.name === 'AbortError') {
        if (placeholderInserted && revealedLength > 0) {
          const partialText = targetBuffer.slice(0, revealedLength);
          if (partialText.trim().length > 0) {
            upsertStreamingMessage(partialText);
            const targetConv = latestConversationsRef.current.find((c) => c.id === activeConvKey);
            if (targetConv) {
              syncConvToCloud(targetConv);
            }
          }
        }
        return;
      }
      console.error('Chat error:', err);
      cyberAudio.playError();
      const rawErrMessage = String(err?.message || '');
      const friendlyErrMessage = /failed to fetch|networkerror|load failed/i.test(rawErrMessage)
        ? 'Sem conexão com o servidor no momento. Verifique sua internet e tente novamente.'
        : rawErrMessage ||
          'Não foi possível estabelecer contato com os servidores neurais do GearOn. Tente novamente em alguns segundos.';
      const errorMsg: Message = {
        id: placeholderInserted ? streamingMsgId : 'msg-err-' + Date.now(),
        role: 'model',
        content: friendlyErrMessage,
        timestamp: Date.now(),
        error: true,
      };

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== activeConvKey) return c;
          const exists = placeholderInserted && c.messages.some((m) => m.id === streamingMsgId);
          const nextMessages = exists
            ? c.messages.map((m) => (m.id === streamingMsgId ? errorMsg : m))
            : [...c.messages, errorMsg];
          const updated = {
            ...c,
            messages: nextMessages,
            updatedAt: Date.now(),
          };
          syncConvToCloud(updated);
          return updated;
        })
      );
    } finally {
      stopRevealLoop();
      markStreamingActive(false);
      if (abortControllersRef.current.get(activeConvKey) === controller) {
        abortControllersRef.current.delete(activeConvKey);
        setThinkingConvIds((prev) => {
          if (!prev.has(activeConvKey)) return prev;
          const next = new Set(prev);
          next.delete(activeConvKey);
          return next;
        });
        setThinkingStatuses((prev) => {
          if (!(activeConvKey in prev)) return prev;
          const next = { ...prev };
          delete next[activeConvKey];
          return next;
        });
      }
    }
  };

  const handleStopGeneration = () => {
    if (!activeId) return;
    const controller = abortControllersRef.current.get(activeId);
    if (controller) {
      controller.abort();
      abortControllersRef.current.delete(activeId);
    }
    setThinkingConvIds((prev) => {
      if (!prev.has(activeId)) return prev;
      const next = new Set(prev);
      next.delete(activeId);
      return next;
    });
    setThinkingStatuses((prev) => {
      if (!(activeId in prev)) return prev;
      const next = { ...prev };
      delete next[activeId];
      return next;
    });
  };

  const handlePollVote = (question: string, option: string) => {
    handleSendMessage(`Minha escolha na enquete ("${question}"): **${option}**`);
  };

  const handleRetryLast = () => {
    if (!activeConversation || isThinking) return;
    const msgs = [...activeConversation.messages];
    while (msgs.length > 0 && msgs[msgs.length - 1].error) {
      msgs.pop();
    }
    const lastUserIdx = [...msgs].reverse().findIndex((m) => m.role === 'user');
    if (lastUserIdx === -1) return;
    const actualIdx = msgs.length - 1 - lastUserIdx;
    const lastUserMsg = msgs[actualIdx];
    const baseMessages = msgs.slice(0, actualIdx);
    handleSendMessage(
      lastUserMsg.content,
      lastUserMsg.attachments,
      undefined,
      undefined,
      false,
      { convId: activeConversation.id, baseMessages }
    );
  };

  const handleEditMessage = (messageId: string, newContent: string) => {
    if (!activeConversation || isThinking) return;
    const idx = activeConversation.messages.findIndex((m) => m.id === messageId && m.role === 'user');
    if (idx === -1) return;
    const targetMsg = activeConversation.messages[idx];
    const baseMessages = activeConversation.messages.slice(0, idx);
    handleSendMessage(
      newContent,
      targetMsg.attachments,
      undefined,
      undefined,
      false,
      { convId: activeConversation.id, baseMessages }
    );
  };

  const handleRegenerateMessage = (messageId: string) => {
    if (!activeConversation || isThinking) return;
    const idx = activeConversation.messages.findIndex((m) => m.id === messageId && m.role === 'model');
    if (idx === -1) return;
    let userIdx = -1;
    for (let i = idx - 1; i >= 0; i--) {
      if (activeConversation.messages[i].role === 'user') {
        userIdx = i;
        break;
      }
    }
    if (userIdx === -1) return;
    const userMsg = activeConversation.messages[userIdx];
    const baseMessages = activeConversation.messages.slice(0, userIdx);
    handleSendMessage(
      userMsg.content,
      userMsg.attachments,
      undefined,
      undefined,
      false,
      { convId: activeConversation.id, baseMessages }
    );
  };

  const handleEnterChatFromSite = (initialPrompt?: string, selectedPersona?: PersonaMode) => {
    if (selectedPersona) {
      setPersona(selectedPersona);
    }
    setAllowSiteWhenSignedIn(false);
    navigateToView('chat');
    if (initialPrompt && initialPrompt.trim()) {
      handleSendMessage(initialPrompt.trim(), undefined, undefined, selectedPersona, true);
    }
  };

  const viewportStyle: React.CSSProperties = {
    position: 'fixed',
    left: 0,
    right: 0,
    top: `${viewportBox.offsetTop}px`,
    height: viewportBox.height ? `${viewportBox.height}px` : '100dvh',
  };

  const handleSaveEmailFromSite = (email: string) => {
    setUserProfile((prev) => ({ ...prev, email }));
    setActiveId(null);
    setAllowSiteWhenSignedIn(false);
    navigateToView('chat');
  };

  const handleSignInFromSite = async () => {
    setIsAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithEmailAccount();
      setActiveId(null);
      setAllowSiteWhenSignedIn(false);
      navigateToView('chat');
    } catch (err: any) {
      setAuthError(err?.message || 'Não foi possível entrar com sua conta Google.');
    } finally {
      setIsAuthLoading(false);
    }
  };

  if (viewMode === 'admin' && isNexusAdminUser(authUser)) {
    return (
      <>
        <OfflineIndicator />
        <Suspense fallback={<div className="min-h-screen w-full bg-[#050810]" />}>
          <AdminPanelView
            authUser={authUser}
            theme={theme}
            viewportStyle={viewportStyle}
            onBackToChat={() => {
              setAllowSiteWhenSignedIn(false);
              navigateToView('chat');
            }}
            onGoHome={() => {
              setAllowSiteWhenSignedIn(true);
              navigateToView('site');
            }}
          />
        </Suspense>
      </>
    );
  }

  if (viewMode === 'site' && (!hasRegisteredEmail || allowSiteWhenSignedIn)) {
    return (
      <>
        <OfflineIndicator />
        <Suspense fallback={<div className="min-h-screen w-full bg-[#050810]" />}>
          <NexusSite
            theme={theme}
            onEnterChat={handleEnterChatFromSite}
            onSaveEmail={handleSaveEmailFromSite}
            onSignInWithGoogle={handleSignInFromSite}
            isReturningAccount={hasRegisteredEmail}
            isAuthLoading={isAuthLoading}
            authError={authError}
            viewportStyle={viewportStyle}
          />
        </Suspense>
      </>
    );
  }

  const lastMessage = activeConversation?.messages[activeConversation.messages.length - 1];
  const isActivelyStreamingText = Boolean(
    isThinking &&
      lastMessage &&
      lastMessage.role === 'model' &&
      !lastMessage.error &&
      (streamingMsgIds.has(lastMessage.id) || lastMessage.content.length > 0)
  );

  return (
    <div
      ref={appShellRef}
      style={viewportStyle}
      className={`flex w-full max-w-full overflow-clip text-slate-100 select-text ${
        theme === 'simple'
          ? 'theme-simple'
          : theme === 'nebula'
          ? 'theme-nebula'
          : theme === 'ultron'
          ? 'theme-ultron'
          : 'theme-cyber'
      }`}
    >
      <OfflineIndicator />
      {/* Luxury Minimalist Pearl & Velvet Graphite Ambience */}
      {theme === 'simple' && (
        <>
          <div className="simple-grain absolute inset-0 pointer-events-none opacity-65" />
          <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[44rem] h-[22rem] bg-slate-200/[0.045] rounded-full blur-[130px] pointer-events-none" />
          <div className="absolute top-0 inset-x-0 h-[1px] bg-gradient-to-r from-transparent via-white/[0.18] to-transparent pointer-events-none" />
        </>
      )}

      {/* Ultra-Futuristic Cyber Holographic Ambience */}
      {theme === 'cyber' && (
        <>
          <div className="cyber-grid absolute inset-0 pointer-events-none opacity-65" />
          <div className="absolute -top-24 left-1/4 w-[28rem] h-[28rem] bg-cyan-500/15 rounded-full blur-[130px] pointer-events-none animate-cyber-sweep" />
          <div className="absolute -bottom-24 right-1/4 w-[30rem] h-[30rem] bg-blue-600/18 rounded-full blur-[150px] pointer-events-none" />
          <div className="absolute top-0 inset-x-0 h-[1px] bg-gradient-to-r from-transparent via-cyan-300/60 to-transparent pointer-events-none" />
          <div className="scanlines absolute inset-0 z-10 pointer-events-none opacity-35" />
        </>
      )}

      {theme === 'nebula' && (
        <>
          <div className="nebula-grid absolute inset-0 pointer-events-none opacity-85" />
          <div className="nebula-stars-soft absolute inset-0 pointer-events-none animate-nebula-twinkle" />
          <div className="nebula-dust absolute -inset-16 pointer-events-none opacity-90" />
          <div className="absolute -top-24 left-[12%] w-[30rem] h-[26rem] bg-violet-600/20 rounded-full blur-[135px] pointer-events-none animate-nebula-aura" />
          <div className="absolute top-[10%] right-[8%] w-[26rem] h-[22rem] bg-sky-500/14 rounded-full blur-[135px] pointer-events-none animate-nebula-aura" style={{ animationDelay: '2.5s' }} />
          <div className="absolute -bottom-24 right-[18%] w-[32rem] h-[26rem] bg-fuchsia-500/18 rounded-full blur-[150px] pointer-events-none animate-nebula-aura" style={{ animationDelay: '4s' }} />
          <div className="absolute top-0 inset-x-0 h-[1.5px] bg-gradient-to-r from-transparent via-fuchsia-300/65 to-transparent pointer-events-none" />
          <div className="absolute bottom-0 inset-x-0 h-[1px] bg-gradient-to-r from-transparent via-sky-300/35 to-transparent pointer-events-none" />
        </>
      )}

      {/* Ultron Forged Obsidian & Crimson Optical Ambience */}
      {theme === 'ultron' && (
        <>
          <div className="ultron-grid absolute inset-0 pointer-events-none opacity-60" />
          <div className="ultron-armor-lines absolute inset-0 pointer-events-none opacity-90" />
          <div className="absolute -top-28 left-1/2 -translate-x-1/2 w-[38rem] h-[22rem] bg-red-600/20 rounded-full blur-[140px] pointer-events-none animate-ultron-core" />
          <div className="absolute -bottom-28 right-1/4 w-[30rem] h-[24rem] bg-rose-900/22 rounded-full blur-[145px] pointer-events-none" />
          <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-red-500/80 to-transparent pointer-events-none overflow-hidden">
            <div className="w-1/2 h-full bg-gradient-to-r from-transparent via-rose-200 to-transparent animate-ultron-sweep" />
          </div>
          <div className="absolute bottom-0 inset-x-0 h-[1px] bg-gradient-to-r from-transparent via-red-600/60 to-transparent pointer-events-none" />
        </>
      )}

      {isAccountOpen && (
        <Suspense fallback={null}>
          <AccountModal
            isOpen={isAccountOpen}
            onClose={() => setIsAccountOpen(false)}
            onGoHome={() => {
              setIsAccountOpen(false);
              setAllowSiteWhenSignedIn(true);
              navigateToView('site');
            }}
            onOpenAdmin={
              isNexusAdminUser(authUser)
                ? () => {
                    setIsAccountOpen(false);
                    navigateToView('admin');
                  }
                : undefined
            }
            authUser={authUser}
            isAuthLoading={isAuthLoading}
            authError={authError}
            onSignIn={handleSignInAccount}
            onSignOut={handleSignOutAccount}
            userProfile={userProfile}
            onUpdateProfile={(updater) => setUserProfile((prev) => updater(prev))}
            responsePrefs={responsePrefs}
            onUpdateResponsePrefs={(updater) => setResponsePrefs((prev) => updater(prev))}
            onResetResponsePrefs={() => setResponsePrefs(DEFAULT_RESPONSE_PREFS)}
            theme={theme}
            onThemeChange={handleThemeChange}
          />
        </Suspense>
      )}

      {isRemindersOpen && (
        <Suspense fallback={null}>
          <RemindersModal
            isOpen={isRemindersOpen}
            onClose={() => setIsRemindersOpen(false)}
            reminders={reminders}
            onAddReminder={handleAddReminder}
            onToggleReminder={handleToggleReminder}
            onSnoozeReminder={handleSnoozeReminder}
            onDeleteReminder={handleDeleteReminder}
            onClearCompleted={handleClearCompletedReminders}
            theme={theme}
            isSynced={Boolean(authUser)}
            voiceName={responsePrefs.voiceName}
            focusSession={focusSession}
            onFocusAction={(patch) => setFocusSession((prev) => ({ ...prev, ...patch }))}
            onTestAlarm={() => {
              const now = Date.now();
              const demo: Reminder = {
                id: 'test-preview',
                title: 'Teste de alarme do GearOn',
                notes: 'Toque corrente e voz personalizada funcionando!',
                dueAt: now,
                completed: false,
                createdAt: now,
                updatedAt: now,
              };
              setAlarmMuted(false);
              setAlarmQueue((prev) => [demo, ...prev.filter((r) => r.id !== 'test-preview')]);
            }}
          />
        </Suspense>
      )}

      {activeAlarm && (
        <Suspense fallback={null}>
          <ReminderAlarmOverlay
            reminder={activeAlarm}
            queueCount={alarmQueue.length}
            theme={theme}
            voiceName={responsePrefs.voiceName || 'Kore'}
            isSpeaking={alarmSpeaking}
            isMuted={alarmMuted}
            onDismiss={() => {
              if (!activeAlarm) return;
              cyberAudio.playClick();
              handleDismissReminder(activeAlarm.id, activeAlarm.dueAt);
            }}
            onComplete={() => {
              if (!activeAlarm) return;
              cyberAudio.playLike();
              if (activeAlarm.id.startsWith('focus-') || activeAlarm.id === 'test-preview') {
                stopAllAudioForReminder(activeAlarm.id);
                setAlarmQueue((prev) => prev.filter((r) => r.id !== activeAlarm.id));
              } else {
                handleToggleReminder(activeAlarm.id);
              }
            }}
            onSnooze={(minutes) => {
              if (!activeAlarm) return;
              cyberAudio.playClick();
              stopAllAudioForReminder(activeAlarm.id);
              if (activeAlarm.id.startsWith('focus-') || activeAlarm.id === 'test-preview') {
                handleAddReminder({
                  title: activeAlarm.title,
                  notes: activeAlarm.notes,
                  dueAt: Date.now() + minutes * 60_000,
                });
                setAlarmQueue((prev) => prev.filter((r) => r.id !== activeAlarm.id));
              } else {
                handleSnoozeReminder(activeAlarm.id, minutes);
              }
            }}
            onReplayVoice={() => {
              if (!activeAlarm) return;
              cyberAudio.unlock();
              unlockAudioContextSync();
              void speakReminderAlert(
                activeAlarm.title,
                activeAlarm.notes,
                responsePrefs.voiceName || 'Kore',
                {
                  onStart: () => setAlarmSpeaking(true),
                  onEnd: () => setAlarmSpeaking(false),
                }
              );
            }}
            onToggleMute={() => {
              cyberAudio.playClick();
              setAlarmMuted((prev) => !prev);
            }}
          />
        </Suspense>
      )}

      {isStudyOpen && (
        <Suspense fallback={null}>
          <FlashcardsModal
            isOpen={isStudyOpen}
            onClose={() => setIsStudyOpen(false)}
            sourceContent={studySourceContent}
            theme={theme}
          />
        </Suspense>
      )}

      {focusSession.running && !isRemindersOpen && (
        <button
          type="button"
          onClick={() => {
            cyberAudio.playTab();
            setIsRemindersOpen(true);
          }}
          className="fixed bottom-20 right-3 sm:right-5 z-40 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-white/20 bg-black/80 backdrop-blur-xl text-xs font-mono text-white shadow-lg hover:bg-black/95 transition-colors cursor-pointer"
          title="Abrir Modo Foco"
        >
          <Timer
            className={`w-3.5 h-3.5 animate-pulse ${
              theme === 'ultron'
                ? 'text-red-400'
                : theme === 'nebula'
                ? 'text-fuchsia-300'
                : theme === 'simple'
                ? 'text-slate-100'
                : 'text-cyan-300'
            }`}
          />
          <span className="tabular-nums">
            {focusSession.mode === 'break' ? 'Pausa' : 'Foco'} ·{' '}
            {String(Math.floor(focusSession.remainingSec / 60)).padStart(2, '0')}:
            {String(focusSession.remainingSec % 60).padStart(2, '0')}
          </span>
        </button>
      )}

      {dueBannerReminders.length > 0 && !activeAlarm && (
        <div className="fixed top-14 sm:top-[62px] left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md space-y-2 animate-fadeIn pointer-events-none">
          {dueBannerReminders.map((rem) => {
            const subtleCard =
              theme === 'ultron'
                ? 'border-red-500/45 bg-[#120406]/92 shadow-[0_10px_32px_rgba(220,38,38,0.22)]'
                : theme === 'nebula'
                ? 'border-fuchsia-400/45 bg-[#120624]/92 shadow-[0_10px_32px_rgba(192,132,252,0.22)]'
                : theme === 'simple'
                ? 'border-white/20 bg-[#111318]/92 shadow-[0_10px_30px_rgba(0,0,0,0.4)]'
                : 'border-cyan-400/45 bg-[#041022]/92 shadow-[0_10px_32px_rgba(6,182,212,0.22)]';
            const bellColor =
              theme === 'ultron'
                ? 'text-red-400'
                : theme === 'nebula'
                ? 'text-fuchsia-300'
                : theme === 'simple'
                ? 'text-slate-100'
                : 'text-cyan-300';
            const dismissStyle =
              theme === 'ultron'
                ? 'bg-red-600/85 hover:bg-red-500 text-white border-red-400/40'
                : theme === 'nebula'
                ? 'bg-rose-600/85 hover:bg-rose-500 text-white border-pink-400/40'
                : 'bg-rose-600/85 hover:bg-rose-500 text-white border-rose-400/40';
            return (
              <div
                key={rem.id}
                role="status"
                aria-live="polite"
                className={`pointer-events-auto rounded-2xl border backdrop-blur-xl px-3.5 py-2.5 transition-all ${subtleCard}`}
              >
                <div className="flex items-start gap-2.5">
                  <BellRing className={`w-4 h-4 shrink-0 mt-0.5 animate-pulse ${bellColor}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-white truncate">
                        {rem.title}
                      </p>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            bannerAudioReminderIdRef.current = rem.id;
                            cyberAudio.unlock();
                            unlockAudioContextSync();
                            void speakReminderAlert(rem.title, rem.notes, responsePrefs.voiceName || 'Kore');
                          }}
                          className="p-1 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer"
                          title="Ouvir lembrete"
                          aria-label="Ouvir lembrete"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            stopAllAudioForReminder(rem.id);
                            setDueBannerReminders((prev) => prev.filter((x) => x.id !== rem.id));
                            setAlarmMuted(false);
                            setAlarmQueue((prev) => [rem, ...prev.filter((r) => r.id !== rem.id)]);
                          }}
                          className="p-1 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer"
                          title="Abrir tela de alarme"
                          aria-label="Abrir tela de alarme"
                        >
                          <Maximize2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    {rem.notes && (
                      <p className="text-[11px] font-mono text-slate-300/85 truncate mt-0.5">
                        {rem.notes}
                      </p>
                    )}
                    <div className="flex items-center gap-1.5 mt-2 text-[10px] font-mono">
                      <button
                        type="button"
                        onClick={() => {
                          cyberAudio.playClick();
                          handleDismissReminder(rem.id, rem.dueAt);
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border font-semibold transition-colors cursor-pointer ${dismissStyle}`}
                        title="Desligar som e fechar lembrete"
                      >
                        <BellOff className="w-3 h-3" />
                        <span>Desligar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          cyberAudio.playClick();
                          handleSnoozeReminder(rem.id, 10);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-slate-200 transition-colors cursor-pointer"
                        title="Adiar 10 minutos"
                      >
                        <TimerReset className="w-3 h-3" />
                        <span>+10 min</span>
                      </button>
                      {!rem.id.startsWith('focus-') && (
                        <button
                          type="button"
                          onClick={() => {
                            cyberAudio.playLike();
                            handleToggleReminder(rem.id);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/35 transition-colors cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>Concluir</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {memorizeToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[120] flex items-center gap-2 px-3.5 py-2 rounded-full bg-emerald-950/95 border border-emerald-400/50 text-emerald-100 text-xs font-medium shadow-lg backdrop-blur-md pointer-events-none"
        >
          <BookmarkCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{memorizeToast}</span>
        </div>
      )}

      {isLiveVoiceOpen && (
        <Suspense fallback={null}>
          <LiveVoiceModal
            isOpen={isLiveVoiceOpen}
            onClose={handleCloseLiveVoice}
            voiceName={responsePrefs.voiceName}
            userName={userProfile.name || authUser?.displayName || undefined}
            persona={persona}
            slangTerms={userProfile.slangTerms}
            theme={theme}
          />
        </Suspense>
      )}

      {isAssistantOpen && (
        <Suspense fallback={null}>
          <NexusAssistantOverlay
            isOpen={isAssistantOpen}
            initialMode={assistantInitialMode}
            theme={theme}
            voiceName={responsePrefs.voiceName}
            userName={userProfile.name || authUser?.displayName || undefined}
            persona={persona}
            slangTerms={userProfile.slangTerms}
            onClose={(savedTurns) => {
              setIsAssistantOpen(false);
              if (savedTurns && savedTurns.length > 0) {
                handleCloseLiveVoice(savedTurns);
              }
            }}
            onOpenFullApp={(savedTurns) => {
              setIsAssistantOpen(false);
              if (savedTurns && savedTurns.length > 0) {
                handleCloseLiveVoice(savedTurns);
              }
              navigateToView('chat');
            }}
            onSendText={(text) => {
              setIsAssistantOpen(false);
              navigateToView('chat');
              void handleSendMessage(text);
            }}
          />
        </Suspense>
      )}

      <Sidebar
        conversations={conversations}
        activeId={activeId}
        onSelectConversation={handleSelectConversationWithSearch}
        onNewConversation={handleNewConversation}
        onDeleteConversation={handleDeleteConversation}
        onToggleFavorite={handleToggleFavorite}
        onToggleArchive={handleToggleArchive}
        onSetProject={handleSetProject}
        projects={projects}
        onCreateProject={handleCreateProject}
        onDeleteProject={handleDeleteProject}
        onClearAll={handleClearAll}
        onExportChat={handleExportChat}
        onExportPdf={handleExportPdf}
        hasActiveMessages={Boolean(activeConversation && activeConversation.messages.length > 0)}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        persona={persona}
        onPersonaChange={setPersona}
        theme={theme}
        onThemeChange={handleThemeChange}
        userProfile={userProfile}
        authUser={authUser}
        onOpenAccount={() => setIsAccountOpen(true)}
        onOpenReminders={() => setIsRemindersOpen(true)}
        pendingRemindersCount={reminders.filter((r) => !r.completed).length}
        overdueRemindersCount={reminders.filter((r) => !r.completed && r.dueAt && r.dueAt <= Date.now()).length}
      />

      <div
        ref={mainColRef}
        className="flex-1 flex flex-col min-w-0 min-h-0 w-full max-w-full overflow-clip h-full relative z-20"
      >
        <Navbar
          onOpenSidebar={() => setSidebarOpen(true)}
          onNewConversation={handleNewConversation}
          onExportChat={handleExportChat}
          onExportPdf={handleExportPdf}
          hasActiveMessages={Boolean(activeConversation && activeConversation.messages.length > 0)}
          useSearch={useSearch}
          onToggleSearch={() => setUseSearch(!useSearch)}
          theme={theme}
          onThemeChange={handleThemeChange}
          onOpenSite={hasRegisteredEmail ? undefined : () => navigateToView('site')}
          isActiveMemorized={Boolean(activeConversation?.isMemorized)}
        />

        <div className="relative flex-1 min-h-0 flex flex-col min-w-0 overflow-clip">
          <div
            ref={scrollContainerRef}
            onScroll={handleMessagesScroll}
            className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-y-contain px-3 sm:px-6 md:px-8 scrollbar-thin min-w-0 ${
              !activeConversation || activeConversation.messages.length === 0
                ? 'py-0'
                : 'py-4 space-y-4'
            }`}
          >
            {!activeConversation || activeConversation.messages.length === 0 ? (
              <WelcomeHero
                onSelectPrompt={(prompt, enableSearch) => {
                  handleSendMessage(prompt, undefined, enableSearch ? true : undefined);
                }}
                theme={theme}
              />
            ) : (
              <div className="max-w-4xl mx-auto space-y-2 min-w-0 w-full">
                {activeConversation.messages.length > visibleMsgCount && (() => {
                  const hiddenCount = activeConversation.messages.length - visibleMsgCount;
                  return (
                    <div className="flex justify-center pb-2">
                      <button
                        type="button"
                        onClick={() => {
                          const container = scrollContainerRef.current;
                          const prevHeight = container ? container.scrollHeight : 0;
                          const prevTop = container ? container.scrollTop : 0;
                          setVisibleMsgCount((prev) => prev + VISIBLE_MSG_STEP);
                          window.requestAnimationFrame(() => {
                            if (container) {
                              container.scrollTop = prevTop + (container.scrollHeight - prevHeight);
                            }
                          });
                        }}
                        className="px-3.5 py-1.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-[12px] font-medium text-slate-300 transition-colors cursor-pointer"
                      >
                        Mostrar {Math.min(VISIBLE_MSG_STEP, hiddenCount)} mensagens anteriores ({hiddenCount} ocultas)
                      </button>
                    </div>
                  );
                })()}
                {(() => {
                  const allMsgs = activeConversation.messages;
                  const startIdx = Math.max(0, allMsgs.length - visibleMsgCount);
                  return allMsgs.slice(startIdx).map((message, relIdx) => {
                    const idx = startIdx + relIdx;
                    let previousUserPrompt: string | undefined;
                    if (message.role === 'model') {
                      for (let j = idx - 1; j >= 0; j--) {
                        if (allMsgs[j]?.role === 'user') {
                          previousUserPrompt = allMsgs[j].content;
                          break;
                        }
                      }
                    }
                    return (
                  <ChatMessage
                    key={message.id}
                    message={message}
                    previousUserPrompt={previousUserPrompt}
                    onRetry={message.error ? handleRetryLast : undefined}
                    onRegenerate={!message.error && message.role === 'model' ? handleRegenerateMessage : undefined}
                    onEditMessage={message.role === 'user' ? handleEditMessage : undefined}
                    onFeedback={handleFeedback}
                    onPollVote={handlePollVote}
                    onAddReminder={handleAddReminder}
                    onSaveMemory={(note, kind = 'permanent') => {
                      const clean = String(note || '').trim().slice(0, 140);
                      if (!clean) return;
                      setUserProfile((prev) => ({
                        ...prev,
                        notes: [clean, ...prev.notes.filter((n) => n !== clean)].slice(0, 50),
                        memoryMeta: {
                          ...(prev.memoryMeta || {}),
                          [clean]: {
                            kind,
                            updatedAt: Date.now(),
                            expiresAt: kind === 'temporary' ? Date.now() + 7 * 24 * 60 * 60 * 1000 : null,
                          },
                        },
                      }));
                    }}
                    onQuickFollowUp={
                      !message.error && message.role === 'model'
                        ? (prompt) => handleSendMessage(prompt)
                        : undefined
                    }
                    onStudyMessage={
                      !message.error && message.role === 'model'
                        ? (content) => {
                            setStudySourceContent(content);
                            setIsStudyOpen(true);
                          }
                        : undefined
                    }
                    reminders={reminders}
                    isBusy={isThinking}
                    isStreaming={streamingMsgIds.has(message.id)}
                    isHighlighted={highlightedMsgId === message.id}
                    textSize={responsePrefs.fontSize}
                    fontFamily={responsePrefs.fontFamily}
                    lineSpacing={responsePrefs.lineSpacing}
                    showReadingMeta={responsePrefs.showReadingMeta}
                    voiceName={responsePrefs.voiceName}
                    theme={theme}
                  />
                    );
                  });
                })()}

                {isThinking && !isActivelyStreamingText && (
                  <ThinkingIndicator
                    useSearch={useSearch}
                    persona={persona}
                    theme={theme}
                    statusText={activeId ? thinkingStatuses[activeId]?.text : undefined}
                    progressPct={activeId ? thinkingStatuses[activeId]?.progress : undefined}
                  />
                )}

                <div ref={messagesEndRef} className="h-4" />
              </div>
            )}
          </div>

          {showScrollBottom && activeConversation && activeConversation.messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                cyberAudio.playTab();
                scrollToBottom('smooth');
              }}
              title="Ir para o final da conversa"
              className={`absolute bottom-3 right-4 sm:right-6 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium shadow-lg border backdrop-blur-md transition-all cursor-pointer animate-fadeIn ${
                theme === 'nebula'
                  ? 'bg-[#19073a]/92 hover:bg-[#240a52]/95 border-fuchsia-300/45 text-fuchsia-50 shadow-[0_6px_22px_rgba(217,70,239,0.28)]'
                  : theme === 'ultron'
                  ? 'bg-[#1a0307]/95 hover:bg-red-950/95 border-red-500/55 text-rose-100 shadow-[0_0_18px_rgba(255,30,56,0.28)]'
                  : theme === 'simple'
                  ? 'bg-slate-900/95 hover:bg-slate-800 border-slate-700 text-slate-100'
                  : 'bg-slate-900/90 hover:bg-slate-800 border-cyan-500/40 text-cyan-200 shadow-cyan-500/15'
              }`}
            >
              <ArrowDown className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Ir para o final</span>
            </button>
          )}
        </div>

        <ChatInput
          onSendMessage={handleSendMessage}
          onStopGeneration={handleStopGeneration}
          isLoading={isThinking}
          useSearch={useSearch}
          onToggleSearch={() => setUseSearch(!useSearch)}
          locationStatus={locationStatus}
          locationLabel={clientLocation?.label}
          locationError={locationError}
          onToggleLocation={handleToggleLocation}
          onDismissLocationError={() => {
            setLocationError(null);
            if (locationStatus === 'error') setLocationStatus('idle');
          }}
          onInputFocus={() => syncViewportRef.current?.()}
          onOpenLiveVoice={() => setIsLiveVoiceOpen(true)}
          isKeyboardOpen={viewportBox.isKeyboardOpen}
          theme={theme}
        />
      </div>
    </div>
  );
}
