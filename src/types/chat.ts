export interface GroundingSource {
  title: string;
  uri: string;
  trustTier?: 'official' | 'academic' | 'independent' | 'general';
  publishedDate?: string;
  reachable?: boolean;
}

export interface VerificationSummary {
  ran: boolean;
  verdict: 'verified' | 'revised' | 'uncertain' | 'false_premise' | 'skipped';
  confidence: 'high' | 'medium' | 'low';
  claimsChecked: number;
  sourcesChecked: number;
  sourcesReachable: number;
  officialSources: number;
  independentSources: number;
  issuesFound: string[];
  contradictions: string[];
  durationMs: number;
}

export interface VisualSearchItem {
  title: string;
  price?: string;
  imageUrl: string;
  pageUrl: string;
  source?: string;
}

export interface MemorizedConversation {
  id: string;
  sourceConvId?: string;
  title: string;
  summary: string;
  keyPoints: string[];
  messageCount: number;
  memorizedAt: number;
}

export interface Attachment {
  id: string;
  name: string;
  type: 'image' | 'document' | 'audio';
  mimeType: string;
  size?: number;
  durationSec?: number;
  dataUrl: string; // for thumbnail/preview/audio playback: data:...
  base64Data: string; // clean base64 for Gemini inlineData
  textContent?: string; // if text-based or parsed document
  source?: 'local' | 'drive';
  parsedMeta?: {
    format?: string;
    summary?: string;
    sheets?: string[];
    slides?: number;
    words?: number;
  };
}

export interface Message {
  id: string;
  role: 'user' | 'model';
  content: string;
  timestamp: number;
  attachments?: Attachment[];
  groundingSources?: GroundingSource[];
  visualResults?: VisualSearchItem[];
  searchQueries?: string[];
  verification?: VerificationSummary;
  modelMeta?: {
    provider: string;
    providerLabel?: string;
    model: string;
    failoverUsed?: boolean;
    failoverReason?: string;
  };
  durationMs?: number;
  error?: boolean;
  feedback?: 'like' | 'dislike' | null;
  memorized?: boolean;
}

export interface Project {
  id: string;
  name: string;
  color: string;
  icon?: string;
  createdAt: number;
}

export interface Conversation {
  id: string;
  title: string;
  isCustomTitle?: boolean;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
  isFavorite?: boolean;
  isArchived?: boolean;
  isMemorized?: boolean;
  memorizedAt?: number;
  projectId?: string;
  tags?: string[];
}

export interface MemoryNoteMeta {
  kind: 'permanent' | 'temporary';
  updatedAt: number;
  expiresAt?: number | null;
}

export interface UserProfile {
  email?: string;
  name?: string;
  city?: string;
  humorPreference: boolean;
  technicalDepth: 'high' | 'balanced' | 'simple';
  autonomyDecisiveness: boolean;
  likedTopics: string[];
  dislikedTopics: string[];
  userVibe: 'humorous' | 'technical' | 'direct' | 'balanced';
  totalLikes: number;
  totalDislikes: number;
  notes: string[];
  memoryMeta?: Record<string, MemoryNoteMeta>;
  memorizedConversations?: MemorizedConversation[];
  slangTerms?: string[];
  slangCounts?: Record<string, number>;
}

export type ReminderRepeat = 'none' | 'daily' | 'weekdays' | 'weekly';

export interface Reminder {
  id: string;
  title: string;
  notes?: string;
  dueAt?: number | null;
  repeat?: ReminderRepeat;
  completed: boolean;
  notifiedAt?: number;
  sourceConvId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CloudAccountSettings {
  theme?: ThemeMode;
  persona?: PersonaMode;
  useSearch?: boolean;
  responsePrefs?: Partial<ResponseCustomization>;
}

export interface ClientLocation {
  lat: number;
  lon: number;
  accuracy?: number;
  label?: string;
  city?: string;
  state?: string;
  country?: string;
  source?: 'gps' | 'ip';
}

export type PersonaMode = 'standard' | 'cyber' | 'code' | 'concise';

export type ThemeMode = 'simple' | 'cyber' | 'nebula' | 'ultron';

export type AiVoiceId = 'Kore' | 'Zephyr' | 'Charon' | 'Fenrir';

export interface AiVoiceOption {
  id: AiVoiceId;
  label: string;
  gender: 'female' | 'male';
  genderLabel: string;
  style: string;
  fallbackPitch: number;
  fallbackRate: number;
}

export const AI_VOICE_OPTIONS: AiVoiceOption[] = [
  {
    id: 'Kore',
    label: 'Clara',
    gender: 'female',
    genderLabel: 'Feminina',
    style: 'Suave & natural',
    fallbackPitch: 1.06,
    fallbackRate: 1.03,
  },
  {
    id: 'Zephyr',
    label: 'Aura',
    gender: 'female',
    genderLabel: 'Feminina',
    style: 'Clara & expressiva',
    fallbackPitch: 1.15,
    fallbackRate: 1.06,
  },
  {
    id: 'Charon',
    label: 'Atlas',
    gender: 'male',
    genderLabel: 'Masculina',
    style: 'Grave & serena',
    fallbackPitch: 0.84,
    fallbackRate: 0.99,
  },
  {
    id: 'Fenrir',
    label: 'Orion',
    gender: 'male',
    genderLabel: 'Masculina',
    style: 'Firme & dinâmica',
    fallbackPitch: 0.94,
    fallbackRate: 1.05,
  },
];

export interface ResponseCustomization {
  tone: 'friendly' | 'professional' | 'creative' | 'didactic';
  length: 'short' | 'balanced' | 'detailed';
  format: 'rich' | 'bullets' | 'steps' | 'plain';
  useEmojis: boolean;
  fontSize: 'small' | 'medium' | 'large';
  fontFamily?: 'sans' | 'serif' | 'mono';
  lineSpacing?: 'compact' | 'comfortable';
  showReadingMeta?: boolean;
  voiceName?: AiVoiceId;
  customInstructions: string;
}

export interface SystemStatus {
  status: string;
  system: string;
  hasApiKey: boolean;
  model: string;
}
