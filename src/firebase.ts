import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  deleteDoc,
  collection,
  collectionGroup,
  query,
  where,
  limit,
  getDocs,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  CloudAccountSettings,
  Conversation,
  Project,
  Reminder,
  UserProfile,
} from './types/chat';

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const ADMIN_EMAIL = 'matheus.lima.brito05@gmail.com';

export function isNexusAdminUser(user: User | null | undefined): boolean {
  return Boolean(
    user &&
      user.email &&
      user.emailVerified &&
      user.email.toLowerCase() === ADMIN_EMAIL
  );
}

const accountProvider = new GoogleAuthProvider();
accountProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

export function subscribeToAuth(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

function formatFirebaseAuthError(err: any, fallback: string): string {
  const code = err?.code || '';
  if (code === 'auth/popup-blocked') {
    return 'O pop-up de login foi bloqueado pelo navegador. Libere pop-ups para este site e tente novamente.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Login cancelado antes da conclusão.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Este domínio ainda não está autorizado no Firebase Auth.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Falha de rede ao conectar com sua conta Google. Verifique sua conexão.';
  }
  return err?.message || fallback;
}

export async function signInWithEmailAccount(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, accountProvider);
    return result.user;
  } catch (err: any) {
    throw new Error(formatFirebaseAuthError(err, 'Não foi possível entrar com sua conta Google.'));
  }
}

export async function signOutEmailAccount(): Promise<void> {
  await signOut(auth);
}

export async function saveCloudUserProfile(
  user: User,
  profile: UserProfile,
  settings?: CloudAccountSettings
): Promise<void> {
  if (!user.uid || !user.email) return;
  const profilePath = `users/${user.uid}/private/profile`;

  const allowedDepth = ['high', 'balanced', 'simple'].includes(profile.technicalDepth)
    ? profile.technicalDepth
    : 'high';
  const allowedVibe = ['humorous', 'technical', 'direct', 'balanced'].includes(profile.userVibe)
    ? profile.userVibe
    : 'humorous';

  const payload: Record<string, any> = {
    uid: user.uid,
    email: user.email.slice(0, 254),
    humorPreference: Boolean(profile.humorPreference),
    technicalDepth: allowedDepth,
    autonomyDecisiveness: Boolean(profile.autonomyDecisiveness),
    likedTopics: (profile.likedTopics || []).filter(Boolean).map((s) => s.slice(0, 120)).slice(0, 30),
    dislikedTopics: (profile.dislikedTopics || []).filter(Boolean).map((s) => s.slice(0, 120)).slice(0, 30),
    userVibe: allowedVibe,
    totalLikes: Math.max(0, Number(profile.totalLikes) || 0),
    totalDislikes: Math.max(0, Number(profile.totalDislikes) || 0),
    notes: (profile.notes || []).filter(Boolean).map((s) => s.slice(0, 200)).slice(0, 50),
    memorizedConversations: (profile.memorizedConversations || []).slice(0, 40).map((mc) => ({
      id: String(mc.id || '').slice(0, 80),
      sourceConvId: mc.sourceConvId ? String(mc.sourceConvId).slice(0, 128) : '',
      title: String(mc.title || 'Conversa memorizada').slice(0, 120),
      summary: String(mc.summary || '').slice(0, 600),
      keyPoints: Array.isArray(mc.keyPoints)
        ? mc.keyPoints.filter((k) => typeof k === 'string' && k.trim()).map((k) => k.slice(0, 220)).slice(0, 6)
        : [],
      messageCount: Math.max(0, Number(mc.messageCount) || 0),
      memorizedAt: Number(mc.memorizedAt) || Date.now(),
    })),
    slangTerms: (profile.slangTerms || []).filter(Boolean).map((s) => s.slice(0, 40)).slice(0, 25),
    updatedAt: serverTimestamp(),
  };

  const cleanName = (profile.name || user.displayName || '').trim();
  if (cleanName) payload.name = cleanName.slice(0, 100);

  const cleanCity = (profile.city || '').trim();
  if (cleanCity) payload.city = cleanCity.slice(0, 100);

  if (settings) {
    if (settings.theme && ['simple', 'cyber', 'nebula', 'ultron'].includes(settings.theme)) {
      payload.preferredTheme = settings.theme;
    }
    if (settings.persona && ['standard', 'cyber', 'code', 'concise'].includes(settings.persona)) {
      payload.preferredPersona = settings.persona;
    }
    if (typeof settings.useSearch === 'boolean') {
      payload.preferredUseSearch = settings.useSearch;
    }
    const rp = settings.responsePrefs;
    if (rp) {
      if (rp.voiceName && ['Kore', 'Zephyr', 'Charon', 'Fenrir'].includes(rp.voiceName)) {
        payload.voiceName = rp.voiceName;
      }
      if (rp.tone && ['friendly', 'professional', 'creative', 'didactic'].includes(rp.tone)) {
        payload.responseTone = rp.tone;
      }
      if (rp.length && ['short', 'balanced', 'detailed'].includes(rp.length)) {
        payload.responseLength = rp.length;
      }
      if (rp.format && ['rich', 'bullets', 'steps', 'plain'].includes(rp.format)) {
        payload.responseFormat = rp.format;
      }
      if (typeof rp.useEmojis === 'boolean') {
        payload.responseUseEmojis = rp.useEmojis;
      }
      if (rp.fontSize && ['small', 'medium', 'large'].includes(rp.fontSize)) {
        payload.responseFontSize = rp.fontSize;
      }
      if (typeof rp.customInstructions === 'string') {
        payload.customInstructions = rp.customInstructions.slice(0, 240);
      }
    }
  }

  try {
    await setDoc(doc(db, 'users', user.uid, 'private', 'profile'), payload);
    await registerCloudUserDirectory(user, cleanName);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export async function registerCloudUserDirectory(user: User, overrideName?: string): Promise<void> {
  if (!user.uid || !user.email) return;
  const dirPath = `users/${user.uid}`;
  const payload: Record<string, any> = {
    uid: user.uid,
    email: user.email.slice(0, 254),
    lastLoginAt: Date.now(),
    updatedAt: serverTimestamp(),
  };
  const cleanName = (overrideName || user.displayName || '').trim();
  if (cleanName) payload.name = cleanName.slice(0, 100);
  if (user.photoURL && typeof user.photoURL === 'string') {
    payload.photoURL = user.photoURL.slice(0, 500);
  }
  try {
    await setDoc(doc(db, 'users', user.uid), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, dirPath);
  }
}

export async function loadCloudUserProfile(
  uid: string
): Promise<(Partial<UserProfile> & { accountSettings?: CloudAccountSettings }) | null> {
  const profilePath = `users/${uid}/private/profile`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'profile'));
    if (!snap.exists()) return null;
    const data = snap.data();

    const accountSettings: CloudAccountSettings = {};
    if (
      data.preferredTheme === 'simple' ||
      data.preferredTheme === 'cyber' ||
      data.preferredTheme === 'nebula' ||
      data.preferredTheme === 'ultron'
    ) {
      accountSettings.theme = data.preferredTheme;
    }
    if (
      data.preferredPersona === 'standard' ||
      data.preferredPersona === 'cyber' ||
      data.preferredPersona === 'code' ||
      data.preferredPersona === 'concise'
    ) {
      accountSettings.persona = data.preferredPersona;
    }
    if (typeof data.preferredUseSearch === 'boolean') {
      accountSettings.useSearch = data.preferredUseSearch;
    }

    const syncedResponsePrefs: CloudAccountSettings['responsePrefs'] = {};
    if (data.voiceName === 'Kore' || data.voiceName === 'Zephyr' || data.voiceName === 'Charon' || data.voiceName === 'Fenrir') {
      syncedResponsePrefs.voiceName = data.voiceName;
    }
    if (data.responseTone === 'friendly' || data.responseTone === 'professional' || data.responseTone === 'creative' || data.responseTone === 'didactic') {
      syncedResponsePrefs.tone = data.responseTone;
    }
    if (data.responseLength === 'short' || data.responseLength === 'balanced' || data.responseLength === 'detailed') {
      syncedResponsePrefs.length = data.responseLength;
    }
    if (data.responseFormat === 'rich' || data.responseFormat === 'bullets' || data.responseFormat === 'steps' || data.responseFormat === 'plain') {
      syncedResponsePrefs.format = data.responseFormat;
    }
    if (typeof data.responseUseEmojis === 'boolean') {
      syncedResponsePrefs.useEmojis = data.responseUseEmojis;
    }
    if (data.responseFontSize === 'small' || data.responseFontSize === 'medium' || data.responseFontSize === 'large') {
      syncedResponsePrefs.fontSize = data.responseFontSize;
    }
    if (typeof data.customInstructions === 'string') {
      syncedResponsePrefs.customInstructions = data.customInstructions.slice(0, 240);
    }
    if (Object.keys(syncedResponsePrefs).length > 0) {
      accountSettings.responsePrefs = syncedResponsePrefs;
    }

    return {
      email: typeof data.email === 'string' ? data.email : undefined,
      name: typeof data.name === 'string' ? data.name : undefined,
      city: typeof data.city === 'string' ? data.city : undefined,
      humorPreference: typeof data.humorPreference === 'boolean' ? data.humorPreference : true,
      technicalDepth: data.technicalDepth || 'high',
      autonomyDecisiveness: typeof data.autonomyDecisiveness === 'boolean' ? data.autonomyDecisiveness : true,
      likedTopics: Array.isArray(data.likedTopics) ? data.likedTopics : [],
      dislikedTopics: Array.isArray(data.dislikedTopics) ? data.dislikedTopics : [],
      userVibe: data.userVibe || 'humorous',
      totalLikes: typeof data.totalLikes === 'number' ? data.totalLikes : 0,
      totalDislikes: typeof data.totalDislikes === 'number' ? data.totalDislikes : 0,
      notes: Array.isArray(data.notes) ? data.notes : [],
      memorizedConversations: Array.isArray(data.memorizedConversations)
        ? data.memorizedConversations
            .filter((mc: any) => mc && typeof mc.id === 'string' && typeof mc.summary === 'string')
            .slice(0, 40)
            .map((mc: any) => ({
              id: mc.id,
              sourceConvId: typeof mc.sourceConvId === 'string' && mc.sourceConvId ? mc.sourceConvId : undefined,
              title: typeof mc.title === 'string' ? mc.title : 'Conversa memorizada',
              summary: mc.summary,
              keyPoints: Array.isArray(mc.keyPoints) ? mc.keyPoints.filter((k: any) => typeof k === 'string') : [],
              messageCount: Number(mc.messageCount) || 0,
              memorizedAt: Number(mc.memorizedAt) || Date.now(),
            }))
        : [],
      slangTerms: Array.isArray(data.slangTerms) ? data.slangTerms.filter((s: any) => typeof s === 'string') : [],
      accountSettings: Object.keys(accountSettings).length > 0 ? accountSettings : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }
}

function sanitizeMessagesForCloud(messages: Conversation['messages']) {
  return (messages || []).slice(-120).map((m) => {
    const cleanMsg: Record<string, any> = {
      id: m.id,
      role: m.role,
      content: (m.content || '').slice(0, 18000),
      timestamp: Number(m.timestamp) || Date.now(),
    };
    if (m.error) cleanMsg.error = true;
    if (m.feedback) cleanMsg.feedback = m.feedback;
    if (m.memorized) cleanMsg.memorized = true;
    if (m.durationMs) cleanMsg.durationMs = m.durationMs;
    if (m.groundingSources && m.groundingSources.length > 0) {
      cleanMsg.groundingSources = m.groundingSources.slice(0, 12);
    }
    if (m.visualResults && m.visualResults.length > 0) {
      cleanMsg.visualResults = m.visualResults.slice(0, 8).map((v) => ({
        title: String(v.title || '').slice(0, 120),
        imageUrl: String(v.imageUrl || '').slice(0, 500),
        pageUrl: String(v.pageUrl || '').slice(0, 500),
        ...(v.price ? { price: String(v.price).slice(0, 60) } : {}),
        ...(v.source ? { source: String(v.source).slice(0, 60) } : {}),
      }));
    }
    if (m.attachments && m.attachments.length > 0) {
      cleanMsg.attachments = m.attachments.slice(0, 5).map((a) => ({
        id: a.id,
        name: a.name.slice(0, 120),
        type: a.type,
        mimeType: a.mimeType,
        size: a.size || 0,
        source: a.source || 'local',
        dataUrl: '',
        base64Data: '',
      }));
    }
    return cleanMsg;
  });
}

export async function saveCloudConversation(uid: string, conv: Conversation): Promise<void> {
  const safeId = conv.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `users/${uid}/conversations/${safeId}`;
  const payload: Record<string, any> = {
    id: safeId,
    ownerUid: uid,
    title: (conv.title || 'Conversa').slice(0, 200),
    messages: sanitizeMessagesForCloud(conv.messages),
    createdAt: Number(conv.createdAt) || Date.now(),
    updatedAt: Number(conv.updatedAt) || Date.now(),
  };
  if (typeof conv.isFavorite === 'boolean') payload.isFavorite = conv.isFavorite;
  if (typeof conv.isArchived === 'boolean') payload.isArchived = conv.isArchived;
  if (typeof conv.isMemorized === 'boolean') payload.isMemorized = conv.isMemorized;
  if (typeof conv.memorizedAt === 'number' && conv.memorizedAt >= 0) payload.memorizedAt = conv.memorizedAt;
  if (conv.projectId) payload.projectId = conv.projectId.slice(0, 128);

  try {
    await setDoc(doc(db, 'users', uid, 'conversations', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudConversation(uid: string, convId: string): Promise<void> {
  const safeId = convId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `users/${uid}/conversations/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'conversations', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadCloudConversations(uid: string): Promise<Conversation[]> {
  const path = `users/${uid}/conversations`;
  try {
    const q = query(collection(db, 'users', uid, 'conversations'), where('ownerUid', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id || d.id,
        title: data.title || 'Conversa',
        messages: Array.isArray(data.messages) ? data.messages : [],
        createdAt: Number(data.createdAt) || Date.now(),
        updatedAt: Number(data.updatedAt) || Date.now(),
        isFavorite: Boolean(data.isFavorite),
        isArchived: Boolean(data.isArchived),
        isMemorized: Boolean(data.isMemorized),
        memorizedAt: typeof data.memorizedAt === 'number' ? data.memorizedAt : undefined,
        projectId: data.projectId || undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCloudProject(uid: string, proj: Project): Promise<void> {
  const safeId = proj.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `users/${uid}/projects/${safeId}`;
  const payload = {
    id: safeId,
    ownerUid: uid,
    name: (proj.name || 'Projeto').slice(0, 100),
    color: (proj.color || '#06b6d4').slice(0, 30),
    createdAt: Number(proj.createdAt) || Date.now(),
  };
  try {
    await setDoc(doc(db, 'users', uid, 'projects', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudProject(uid: string, projId: string): Promise<void> {
  const safeId = projId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `users/${uid}/projects/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadCloudProjects(uid: string): Promise<Project[]> {
  const path = `users/${uid}/projects`;
  try {
    const q = query(collection(db, 'users', uid, 'projects'), where('ownerUid', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: data.id || d.id,
        name: data.name || 'Projeto',
        color: data.color || '#06b6d4',
        createdAt: Number(data.createdAt) || Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCloudReminder(uid: string, reminder: Reminder): Promise<void> {
  const safeId = reminder.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `users/${uid}/reminders/${safeId}`;
  const payload: Record<string, any> = {
    id: safeId,
    ownerUid: uid,
    title: (reminder.title || 'Lembrete').trim().slice(0, 200),
    completed: Boolean(reminder.completed),
    createdAt: Number(reminder.createdAt) || Date.now(),
    updatedAt: Number(reminder.updatedAt) || Date.now(),
  };
  if (typeof reminder.notes === 'string' && reminder.notes.trim()) {
    payload.notes = reminder.notes.trim().slice(0, 500);
  }
  if (typeof reminder.dueAt === 'number' && reminder.dueAt >= 0) {
    payload.dueAt = reminder.dueAt;
  } else if (reminder.dueAt === null) {
    payload.dueAt = null;
  }
  if (reminder.repeat && ['none', 'daily', 'weekdays', 'weekly'].includes(reminder.repeat)) {
    payload.repeat = reminder.repeat;
  }
  if (typeof reminder.sourceConvId === 'string' && reminder.sourceConvId.trim()) {
    payload.sourceConvId = reminder.sourceConvId.slice(0, 128);
  }

  try {
    await setDoc(doc(db, 'users', uid, 'reminders', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudReminder(uid: string, reminderId: string): Promise<void> {
  const safeId = reminderId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `users/${uid}/reminders/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'reminders', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadCloudReminders(uid: string): Promise<Reminder[]> {
  const path = `users/${uid}/reminders`;
  try {
    const q = query(collection(db, 'users', uid, 'reminders'), where('ownerUid', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const validRepeat = ['none', 'daily', 'weekdays', 'weekly'].includes(data.repeat)
        ? data.repeat
        : undefined;
      return {
        id: data.id || d.id,
        title: data.title || 'Lembrete',
        notes: typeof data.notes === 'string' ? data.notes : undefined,
        dueAt: typeof data.dueAt === 'number' ? data.dueAt : null,
        repeat: validRepeat,
        completed: Boolean(data.completed),
        sourceConvId: typeof data.sourceConvId === 'string' ? data.sourceConvId : undefined,
        createdAt: Number(data.createdAt) || Date.now(),
        updatedAt: Number(data.updatedAt) || Date.now(),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface AdminUserRecord {
  uid: string;
  accountType: 'google' | 'visitor';
  email: string;
  name?: string;
  deviceHint?: string;
  photoURL?: string;
  lastActiveAt: number;
  conversationCount?: number;
}

const VISITOR_IDENTITY_KEY = 'nexus_visitor_identity_v1';

interface LocalVisitorIdentity {
  visitorId: string;
  visitorToken: string;
  label: string;
  createdAt: number;
}

function generateSecureToken(prefix: string): string {
  try {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${prefix}-${hex}`;
  } catch {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

function detectDeviceHint(): string {
  if (typeof navigator === 'undefined') return 'Navegador';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone / iPad';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Mac/i.test(ua)) return 'Mac';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Navegador';
}

function getOrCreateVisitorIdentity(): LocalVisitorIdentity | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(VISITOR_IDENTITY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.visitorId === 'string' &&
        parsed.visitorId.length >= 12 &&
        typeof parsed.visitorToken === 'string' &&
        parsed.visitorToken.length >= 16
      ) {
        return {
          visitorId: parsed.visitorId,
          visitorToken: parsed.visitorToken,
          label: typeof parsed.label === 'string' ? parsed.label : `Visitante #${parsed.visitorId.slice(-4)}`,
          createdAt: Number(parsed.createdAt) || Date.now(),
        };
      }
    }
    const visitorId = generateSecureToken('vis');
    const visitorToken = generateSecureToken('tok');
    const identity: LocalVisitorIdentity = {
      visitorId,
      visitorToken,
      label: `Visitante #${visitorId.slice(-4).toUpperCase()}`,
      createdAt: Date.now(),
    };
    window.localStorage.setItem(VISITOR_IDENTITY_KEY, JSON.stringify(identity));
    return identity;
  } catch {
    return null;
  }
}

const registeredVisitorsInSession = new Set<string>();
let inFlightVisitorRegistration: Promise<LocalVisitorIdentity | null> | null = null;

export async function ensureVisitorSessionRegistered(
  customLabel?: string
): Promise<LocalVisitorIdentity | null> {
  const identity = getOrCreateVisitorIdentity();
  if (!identity) return null;

  if (inFlightVisitorRegistration) {
    return inFlightVisitorRegistration;
  }

  const deviceHint = detectDeviceHint();
  const payload: Record<string, any> = {
    visitorId: identity.visitorId,
    visitorToken: identity.visitorToken,
    label: (customLabel?.trim() || identity.label).slice(0, 100),
    deviceHint: deviceHint.slice(0, 80),
    createdAt: identity.createdAt,
    lastActiveAt: Date.now(),
    updatedAt: serverTimestamp(),
  };

  inFlightVisitorRegistration = (async () => {
    try {
      await setDoc(doc(db, 'visitors', identity.visitorId), payload, { merge: true });
      registeredVisitorsInSession.add(identity.visitorId);
      return identity;
    } catch (error) {
      console.warn('Visitor session sync warning:', error);
      return null;
    } finally {
      inFlightVisitorRegistration = null;
    }
  })();

  return inFlightVisitorRegistration;
}

export async function syncVisitorConversation(
  conv: Conversation,
  visitorName?: string
): Promise<void> {
  if (!conv || !conv.messages || conv.messages.length === 0) return;
  const localId = getOrCreateVisitorIdentity();
  if (!localId) return;

  const identity = registeredVisitorsInSession.has(localId.visitorId)
    ? localId
    : await ensureVisitorSessionRegistered(
        visitorName ? `Visitante · ${visitorName}` : undefined
      );
  if (!identity) return;

  if (visitorName?.trim()) {
    void setDoc(
      doc(db, 'visitors', identity.visitorId),
      {
        visitorId: identity.visitorId,
        visitorToken: identity.visitorToken,
        label: `Visitante · ${visitorName.trim()}`.slice(0, 100),
        deviceHint: detectDeviceHint().slice(0, 80),
        createdAt: identity.createdAt,
        lastActiveAt: Date.now(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => {});
  }

  const safeId = conv.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const payload = {
    id: safeId,
    visitorId: identity.visitorId,
    visitorToken: identity.visitorToken,
    title: (conv.title || 'Conversa de Visitante').slice(0, 200),
    messages: sanitizeMessagesForCloud(conv.messages),
    createdAt: Number(conv.createdAt) || Date.now(),
    updatedAt: Number(conv.updatedAt) || Date.now(),
  };

  try {
    await setDoc(doc(db, 'visitors', identity.visitorId, 'conversations', safeId), payload);
  } catch (error) {
    console.warn('Visitor conversation sync warning:', error);
  }
}

export async function fetchAdminUsers(currentUser: User | null): Promise<AdminUserRecord[]> {
  if (!isNexusAdminUser(currentUser)) {
    throw new Error('Acesso restrito ao administrador.');
  }

  const usersMap = new Map<string, AdminUserRecord>();

  const upsert = (key: string, accountType: 'google' | 'visitor', patch: Partial<AdminUserRecord>) => {
    if (!key) return;
    const mapKey = `${accountType}:${key}`;
    const prev = usersMap.get(mapKey) || {
      uid: key,
      accountType,
      email: patch.email || (accountType === 'visitor' ? `Visitante #${key.slice(-4).toUpperCase()}` : `uid:${key}`),
      lastActiveAt: 0,
    };
    usersMap.set(mapKey, {
      ...prev,
      ...patch,
      uid: key,
      accountType,
      email: patch.email || prev.email,
      name: patch.name || prev.name,
      deviceHint: patch.deviceHint || prev.deviceHint,
      photoURL: patch.photoURL || prev.photoURL,
      lastActiveAt: Math.max(prev.lastActiveAt || 0, patch.lastActiveAt || 0),
      conversationCount:
        typeof patch.conversationCount === 'number'
          ? patch.conversationCount
          : prev.conversationCount,
    });
  };

  // 1. User directory entries (Google Accounts)
  try {
    const dirSnap = await getDocs(query(collection(db, 'users'), limit(200)));
    dirSnap.forEach((d) => {
      const data = d.data();
      const uid = String(data.uid || d.id);
      upsert(uid, 'google', {
        email: typeof data.email === 'string' ? data.email : undefined,
        name: typeof data.name === 'string' ? data.name : undefined,
        photoURL: typeof data.photoURL === 'string' ? data.photoURL : undefined,
        lastActiveAt: Number(data.lastLoginAt) || 0,
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }

  // 2. Private profile docs (captures legacy Google accounts)
  try {
    const privSnap = await getDocs(query(collectionGroup(db, 'private'), limit(250)));
    privSnap.forEach((d) => {
      const data = d.data();
      const parentUid = d.ref.parent.parent?.id;
      const uid = String(data.uid || parentUid || '');
      if (!uid) return;
      const updatedMs =
        typeof data.updatedAt?.toMillis === 'function'
          ? data.updatedAt.toMillis()
          : Number(data.updatedAt) || 0;
      upsert(uid, 'google', {
        email: typeof data.email === 'string' ? data.email : undefined,
        name: typeof data.name === 'string' ? data.name : undefined,
        lastActiveAt: updatedMs,
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'private');
  }

  // 3. Visitor sessions
  try {
    const visSnap = await getDocs(query(collection(db, 'visitors'), limit(200)));
    visSnap.forEach((d) => {
      const data = d.data();
      const visitorId = String(data.visitorId || d.id);
      upsert(visitorId, 'visitor', {
        email: typeof data.label === 'string' ? data.label : `Visitante #${visitorId.slice(-4).toUpperCase()}`,
        deviceHint: typeof data.deviceHint === 'string' ? data.deviceHint : undefined,
        lastActiveAt: Number(data.lastActiveAt) || Number(data.createdAt) || 0,
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'visitors');
  }

  // 4. Conversation counts & latest timestamps across both Google users and visitors
  try {
    const convSnap = await getDocs(query(collectionGroup(db, 'conversations'), limit(600)));
    const countMap = new Map<string, { accountType: 'google' | 'visitor'; uid: string; count: number; latest: number }>();
    convSnap.forEach((d) => {
      const data = d.data();
      const rootCollection = d.ref.parent.parent?.parent?.id;
      const isVisitorDoc = rootCollection === 'visitors' || Boolean(data.visitorId);
      const accountType: 'google' | 'visitor' = isVisitorDoc ? 'visitor' : 'google';
      const id = String(
        isVisitorDoc
          ? data.visitorId || d.ref.parent.parent?.id || ''
          : data.ownerUid || d.ref.parent.parent?.id || ''
      );
      if (!id) return;
      const mapKey = `${accountType}:${id}`;
      const prev = countMap.get(mapKey) || { accountType, uid: id, count: 0, latest: 0 };
      const upd = Number(data.updatedAt) || Number(data.createdAt) || 0;
      countMap.set(mapKey, {
        accountType,
        uid: id,
        count: prev.count + 1,
        latest: Math.max(prev.latest, upd),
      });
    });
    for (const entry of countMap.values()) {
      upsert(entry.uid, entry.accountType, {
        conversationCount: entry.count,
        lastActiveAt: entry.latest,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'conversations');
  }

  return Array.from(usersMap.values()).sort(
    (a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0)
  );
}

export async function fetchAdminUserConversations(
  currentUser: User | null,
  targetUid: string,
  accountType: 'google' | 'visitor' = 'google'
): Promise<Conversation[]> {
  if (!isNexusAdminUser(currentUser)) {
    throw new Error('Acesso restrito ao administrador.');
  }
  const rootCol = accountType === 'visitor' ? 'visitors' : 'users';
  const path = `${rootCol}/${targetUid}/conversations`;
  try {
    const q = query(collection(db, rootCol, targetUid, 'conversations'), limit(120));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          title: data.title || 'Conversa sem título',
          messages: Array.isArray(data.messages) ? data.messages : [],
          createdAt: Number(data.createdAt) || Date.now(),
          updatedAt: Number(data.updatedAt) || Date.now(),
          isFavorite: Boolean(data.isFavorite),
          isArchived: Boolean(data.isArchived),
          projectId: data.projectId || undefined,
        };
      })
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface CloudAdminUpdate {
  id: string;
  title: string;
  summary: string;
  category: 'feature' | 'fix' | 'improvement' | 'security';
  createdAt: number;
}

export async function fetchAdminUpdates(currentUser: User | null): Promise<CloudAdminUpdate[]> {
  if (!isNexusAdminUser(currentUser)) return [];
  const path = 'appUpdates';
  try {
    const q = query(collection(db, 'appUpdates'), limit(80));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const cat = ['feature', 'fix', 'improvement', 'security'].includes(data.category)
          ? data.category
          : 'improvement';
        return {
          id: data.id || d.id,
          title: String(data.title || '').slice(0, 140),
          summary: String(data.summary || '').slice(0, 1000),
          category: cat as CloudAdminUpdate['category'],
          createdAt: Number(data.createdAt) || Date.now(),
        };
      })
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveAdminUpdate(
  currentUser: User | null,
  entry: CloudAdminUpdate
): Promise<void> {
  if (!isNexusAdminUser(currentUser)) {
    throw new Error('Acesso restrito ao administrador.');
  }
  const safeId = entry.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `appUpdates/${safeId}`;
  const payload = {
    id: safeId,
    title: entry.title.trim().slice(0, 140),
    summary: entry.summary.trim().slice(0, 1000),
    category: ['feature', 'fix', 'improvement', 'security'].includes(entry.category)
      ? entry.category
      : 'improvement',
    createdAt: Number(entry.createdAt) || Date.now(),
  };
  try {
    await setDoc(doc(db, 'appUpdates', safeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAdminUpdate(
  currentUser: User | null,
  updateId: string
): Promise<void> {
  if (!isNexusAdminUser(currentUser)) {
    throw new Error('Acesso restrito ao administrador.');
  }
  const safeId = updateId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  const path = `appUpdates/${safeId}`;
  try {
    await deleteDoc(doc(db, 'appUpdates', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
