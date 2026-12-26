export type ProviderId = 'gemini' | 'openai' | 'anthropic' | 'deepseek' | 'custom_openai';

export type ProviderErrorKind =
  | 'rate_limit'
  | 'quota_exceeded'
  | 'credits_exhausted'
  | 'auth_error'
  | 'unavailable'
  | 'model_not_found'
  | 'invalid_request'
  | 'unknown';

export type TaskRouteType = 'simple' | 'complex' | 'code' | 'search' | 'files_vision' | 'general';

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface ProviderModelSpec {
  provider: ProviderId;
  model: string;
  label: string;
  costTier: 1 | 2 | 3; // 1 = ultra-low/free, 2 = balanced, 3 = high-capability
  speedScore: number; // higher = faster
  reasoningScore: number; // higher = stronger reasoning
  codeScore: number; // higher = stronger coding
  supportsVision: boolean;
  supportsAudio: boolean;
  supportsNativeSearch: boolean;
}

export interface ProviderConfigStatus {
  id: ProviderId;
  label: string;
  configured: boolean;
  endpointType: 'sdk' | 'openai_compatible' | 'anthropic';
  models: string[];
  circuitState: CircuitState;
  openUntil: number | null;
  inFlight: number;
  maxConcurrent: number;
  requests: number;
  successes: number;
  errors: number;
  failovers: number;
  lastErrorKind: ProviderErrorKind | null;
  avgLatencyMs: number | null;
  note?: string;
}

export interface ClassifiedError {
  kind: ProviderErrorKind;
  shouldFailover: boolean;
  retryDelayMs?: number;
  userReason: string;
  rawSummary: string;
}

export interface NormalizedContentPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
}

export interface NormalizedMessage {
  role: 'user' | 'model';
  parts: NormalizedContentPart[];
}

export interface ProviderCallResult {
  text: string;
  provider: ProviderId;
  model: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface StreamChunkCallback {
  onChunk: (text: string) => void;
}

interface CircuitEntry {
  state: CircuitState;
  consecutiveFailures: number;
  openUntil: number;
  lastErrorKind: ProviderErrorKind | null;
  lastFailureAt: number;
  halfOpenInFlight: boolean;
}

interface ProviderMetrics {
  requests: number;
  successes: number;
  errors: number;
  failovers: number;
  inFlight: number;
  totalLatencyMs: number;
  latencySamples: number;
  lastErrorKind: ProviderErrorKind | null;
}

const PROVIDER_LABELS: Record<ProviderId, string> = {
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic Claude',
  deepseek: 'DeepSeek',
  custom_openai: 'Provedor Compatível',
};

const MAX_CONCURRENT_BY_PROVIDER: Record<ProviderId, number> = {
  gemini: 8,
  openai: 6,
  anthropic: 5,
  deepseek: 6,
  custom_openai: 5,
};

// Official, real models only — never invented aliases.
export const MODEL_CATALOG: ProviderModelSpec[] = [
  // Google Gemini (existing @google/genai integration)
  {
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    costTier: 1,
    speedScore: 95,
    reasoningScore: 76,
    codeScore: 76,
    supportsVision: true,
    supportsAudio: true,
    supportsNativeSearch: true,
  },
  {
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    costTier: 1,
    speedScore: 93,
    reasoningScore: 70,
    codeScore: 70,
    supportsVision: true,
    supportsAudio: true,
    supportsNativeSearch: false,
  },
  {
    provider: 'gemini',
    model: 'gemini-helium',
    label: 'Gemini Helium',
    costTier: 2,
    speedScore: 78,
    reasoningScore: 90,
    codeScore: 88,
    supportsVision: true,
    supportsAudio: true,
    supportsNativeSearch: true,
  },
  {
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    costTier: 3,
    speedScore: 70,
    reasoningScore: 92,
    codeScore: 90,
    supportsVision: true,
    supportsAudio: true,
    supportsNativeSearch: false,
  },
  // OpenAI (official Chat Completions API)
  {
    provider: 'openai',
    model: 'gpt-4o-mini',
    label: 'GPT-4o mini',
    costTier: 1,
    speedScore: 92,
    reasoningScore: 80,
    codeScore: 82,
    supportsVision: true,
    supportsAudio: false,
    supportsNativeSearch: false,
  },
  {
    provider: 'openai',
    model: 'gpt-4o',
    label: 'GPT-4o',
    costTier: 3,
    speedScore: 80,
    reasoningScore: 91,
    codeScore: 91,
    supportsVision: true,
    supportsAudio: false,
    supportsNativeSearch: false,
  },
  // Anthropic Claude (official Messages API)
  {
    provider: 'anthropic',
    model: 'claude-3-5-haiku-latest',
    label: 'Claude 3.5 Haiku',
    costTier: 1,
    speedScore: 90,
    reasoningScore: 81,
    codeScore: 84,
    supportsVision: true,
    supportsAudio: false,
    supportsNativeSearch: false,
  },
  {
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-latest',
    label: 'Claude 3.5 Sonnet',
    costTier: 3,
    speedScore: 79,
    reasoningScore: 93,
    codeScore: 95,
    supportsVision: true,
    supportsAudio: false,
    supportsNativeSearch: false,
  },
  // DeepSeek (official Chat Completions API — text/code/reasoning)
  {
    provider: 'deepseek',
    model: 'deepseek-chat',
    label: 'DeepSeek Chat',
    costTier: 1,
    speedScore: 86,
    reasoningScore: 86,
    codeScore: 90,
    supportsVision: false,
    supportsAudio: false,
    supportsNativeSearch: false,
  },
  {
    provider: 'deepseek',
    model: 'deepseek-reasoner',
    label: 'DeepSeek Reasoner',
    costTier: 2,
    speedScore: 68,
    reasoningScore: 94,
    codeScore: 92,
    supportsVision: false,
    supportsAudio: false,
    supportsNativeSearch: false,
  },
];

// Circuit state keyed by "provider:model" and provider-level "provider:*"
const circuits = new Map<string, CircuitEntry>();
const metricsByProvider = new Map<ProviderId, ProviderMetrics>();

function getMetrics(provider: ProviderId): ProviderMetrics {
  let m = metricsByProvider.get(provider);
  if (!m) {
    m = {
      requests: 0,
      successes: 0,
      errors: 0,
      failovers: 0,
      inFlight: 0,
      totalLatencyMs: 0,
      latencySamples: 0,
      lastErrorKind: null,
    };
    metricsByProvider.set(provider, m);
  }
  return m;
}

function getCircuit(key: string): CircuitEntry {
  let c = circuits.get(key);
  if (!c) {
    c = {
      state: 'closed',
      consecutiveFailures: 0,
      openUntil: 0,
      lastErrorKind: null,
      lastFailureAt: 0,
      halfOpenInFlight: false,
    };
    circuits.set(key, c);
  }
  return c;
}

export function resetAllCircuits(): void {
  circuits.clear();
  metricsByProvider.clear();
}

function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^\[?(?:fc|fd|fe80)/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getCustomOpenAiConfig(): {
  apiKey: string;
  baseUrl: string;
  model: string;
  label: string;
} | null {
  const apiKey = (process.env.CUSTOM_AI_API_KEY || '').trim();
  const baseUrl = (process.env.CUSTOM_AI_BASE_URL || '').trim().replace(/\/+$/, '');
  const model = (process.env.CUSTOM_AI_MODEL || '').trim();
  if (!apiKey || !baseUrl || !model || !isSafeExternalHttpsUrl(baseUrl)) {
    return null;
  }
  const label = (process.env.CUSTOM_AI_LABEL || 'Provedor Compatível').trim().slice(0, 40);
  return { apiKey, baseUrl, model, label };
}

export function getProviderApiKey(provider: ProviderId): string {
  switch (provider) {
    case 'gemini':
      return (process.env.GEMINI_API_KEY || '').trim();
    case 'openai':
      return (process.env.OPENAI_API_KEY || '').trim();
    case 'anthropic':
      return (process.env.ANTHROPIC_API_KEY || '').trim();
    case 'deepseek':
      return (process.env.DEEPSEEK_API_KEY || '').trim();
    case 'custom_openai':
      return getCustomOpenAiConfig()?.apiKey || '';
  }
}

export function isProviderConfigured(provider: ProviderId): boolean {
  if (provider === 'custom_openai') return Boolean(getCustomOpenAiConfig());
  return getProviderApiKey(provider).length > 0;
}

export function getConfiguredProviders(): ProviderId[] {
  const all: ProviderId[] = ['gemini', 'openai', 'anthropic', 'deepseek', 'custom_openai'];
  return all.filter((p) => isProviderConfigured(p));
}

export function getProviderLabel(provider: ProviderId): string {
  if (provider === 'custom_openai') {
    return getCustomOpenAiConfig()?.label || PROVIDER_LABELS.custom_openai;
  }
  return PROVIDER_LABELS[provider];
}

export function getAvailableModelsForProvider(provider: ProviderId): ProviderModelSpec[] {
  if (!isProviderConfigured(provider)) return [];
  if (provider === 'custom_openai') {
    const cfg = getCustomOpenAiConfig();
    if (!cfg) return [];
    return [
      {
        provider: 'custom_openai',
        model: cfg.model,
        label: cfg.label,
        costTier: 1,
        speedScore: 84,
        reasoningScore: 80,
        codeScore: 80,
        supportsVision: false,
        supportsAudio: false,
        supportsNativeSearch: false,
      },
    ];
  }
  return MODEL_CATALOG.filter((m) => m.provider === provider);
}

/**
 * Classifies provider errors accurately so auth failures, credit exhaustion,
 * daily quotas, rate limits, bad requests, and transient outages are handled distinctly.
 */
export function classifyProviderError(err: any, statusCode?: number): ClassifiedError {
  const raw = String(err?.message || err?.status || err?.code || '').trim();
  const lower = raw.toLowerCase();
  const code = Number(statusCode || err?.statusCode || err?.status || 0);

  // Extract optional retryDelay hint from JSON error payloads (e.g. "61590s" or "12s")
  let retryDelayMs: number | undefined;
  const retryMatch = raw.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i);
  if (retryMatch) {
    const secs = parseFloat(retryMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      retryDelayMs = Math.min(secs * 1000, 15 * 60 * 1000);
    }
  }

  // 1. Explicit lack of credits / hard billing block (never match Gemini's generic "check your plan and billing details" in 429 quota errors)
  if (
    code === 402 ||
    lower.includes('credit balance is too low') ||
    lower.includes('insufficient balance') ||
    lower.includes('insufficient_balance') ||
    lower.includes('no credits') ||
    lower.includes('payment required') ||
    lower.includes('out of credits') ||
    lower.includes('billing_hard_limit_reached') ||
    lower.includes('billing_not_active') ||
    lower.includes('account_deactivated')
  ) {
    return {
      kind: 'credits_exhausted',
      shouldFailover: true,
      retryDelayMs: 10 * 60 * 1000,
      userReason: 'créditos esgotados',
      rawSummary: raw.slice(0, 180),
    };
  }

  // 2. Authentication / invalid key / forbidden
  if (
    code === 401 ||
    code === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid_api_key') ||
    lower.includes('incorrect api key') ||
    lower.includes('authentication_error') ||
    lower.includes('unauthorized') ||
    lower.includes('permission_denied') ||
    lower.includes('missing_api_key') ||
    lower.includes('api key not valid')
  ) {
    return {
      kind: 'auth_error',
      shouldFailover: true,
      retryDelayMs: 10 * 60 * 1000,
      userReason: 'falha de autenticação',
      rawSummary: raw.slice(0, 180),
    };
  }

  // 3. Hard quota exceeded (daily/monthly quota vs. short burst rate limit)
  if (
    lower.includes('quota_exceeded') ||
    lower.includes('insufficient_quota') ||
    lower.includes('exceeded your current quota') ||
    lower.includes('requests per day') ||
    lower.includes('perday') ||
    (lower.includes('resource_exhausted') && lower.includes('quota'))
  ) {
    return {
      kind: 'quota_exceeded',
      shouldFailover: true,
      retryDelayMs: retryDelayMs || 10 * 60 * 1000,
      userReason: 'limite de cota atingido',
      rawSummary: raw.slice(0, 180),
    };
  }

  // 4. Short-term rate limit (HTTP 429)
  if (
    code === 429 ||
    lower.includes('429') ||
    lower.includes('rate_limit') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('resource_exhausted')
  ) {
    return {
      kind: 'rate_limit',
      shouldFailover: true,
      retryDelayMs: retryDelayMs || 35_000,
      userReason: 'limite temporário de uso',
      rawSummary: raw.slice(0, 180),
    };
  }

  // 5. Model not found (wrong model ID / deprecated)
  if (
    code === 404 ||
    lower.includes('model_not_found') ||
    lower.includes('not_found') ||
    lower.includes('does not exist')
  ) {
    return {
      kind: 'model_not_found',
      shouldFailover: true,
      retryDelayMs: 5 * 60 * 1000,
      userReason: 'modelo indisponível',
      rawSummary: raw.slice(0, 180),
    };
  }

  // 6. Client/payload error (do NOT treat as quota/limit)
  if (
    code === 400 ||
    code === 413 ||
    lower.includes('invalid_argument') ||
    lower.includes('payload too large') ||
    lower.includes('entity.too.large') ||
    lower.includes('context_length_exceeded')
  ) {
    return {
      kind: 'invalid_request',
      shouldFailover: false,
      userReason: 'conteúdo incompatível com a solicitação',
      rawSummary: raw.slice(0, 180),
    };
  }

  // 7. Temporary outage / timeout / network failure
  if (
    code === 500 ||
    code === 502 ||
    code === 503 ||
    code === 504 ||
    lower.includes('500') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('over capacity') ||
    lower.includes('unavailable') ||
    lower.includes('timeout_exceeded') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('deadline') ||
    lower.includes('aborted') ||
    lower.includes('empty_response') ||
    lower.includes('econnreset') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout') ||
    lower.includes('enotfound') ||
    lower.includes('socket') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return {
      kind: 'unavailable',
      shouldFailover: true,
      retryDelayMs: 20_000,
      userReason: 'indisponibilidade temporária',
      rawSummary: raw.slice(0, 180),
    };
  }

  return {
    kind: 'unknown',
    shouldFailover: true,
    userReason: 'falha temporária do provedor',
    rawSummary: raw.slice(0, 180),
  };
}

export function buildProviderBackoffMs(attemptIndex: number, kind: ProviderErrorKind): number {
  // Instant 0ms failover when switching away from exhausted, rate-limited, auth-failed, or missing models
  if (
    kind === 'auth_error' ||
    kind === 'credits_exhausted' ||
    kind === 'quota_exceeded' ||
    kind === 'model_not_found' ||
    kind === 'rate_limit'
  ) {
    return 0;
  }
  // Tiny backoff only for repeated transient 503/network outages
  if (attemptIndex === 0) return 0;
  const exp = Math.min(45 * Math.pow(1.8, attemptIndex - 1), 450);
  const jitter = Math.floor(Math.random() * 35);
  return Math.round(exp + jitter);
}

/**
 * Checks if a provider:model pair is allowed to run right now (circuit breaker + concurrency).
 */
export function canDispatchModel(provider: ProviderId, model: string): {
  allowed: boolean;
  reason?: string;
} {
  if (!isProviderConfigured(provider)) {
    return { allowed: false, reason: 'not_configured' };
  }
  const metrics = getMetrics(provider);
  const maxConc = MAX_CONCURRENT_BY_PROVIDER[provider] || 5;
  if (metrics.inFlight >= maxConc) {
    return { allowed: false, reason: 'concurrency_limit' };
  }

  const now = Date.now();
  const providerCircuit = getCircuit(`${provider}:*`);
  if (providerCircuit.state === 'open') {
    if (now < providerCircuit.openUntil) {
      return { allowed: false, reason: 'provider_circuit_open' };
    }
    providerCircuit.state = 'half_open';
    providerCircuit.halfOpenInFlight = false;
  }
  if (providerCircuit.state === 'half_open' && providerCircuit.halfOpenInFlight) {
    return { allowed: false, reason: 'provider_half_open_busy' };
  }

  const modelCircuit = getCircuit(`${provider}:${model}`);
  if (modelCircuit.state === 'open') {
    if (now < modelCircuit.openUntil) {
      return { allowed: false, reason: 'model_circuit_open' };
    }
    modelCircuit.state = 'half_open';
    modelCircuit.halfOpenInFlight = false;
  }
  if (modelCircuit.state === 'half_open' && modelCircuit.halfOpenInFlight) {
    return { allowed: false, reason: 'model_half_open_busy' };
  }

  return { allowed: true };
}

export function acquireDispatchSlot(provider: ProviderId, model: string): () => void {
  const m = getMetrics(provider);
  m.inFlight += 1;
  m.requests += 1;
  const pCircuit = getCircuit(`${provider}:*`);
  const mCircuit = getCircuit(`${provider}:${model}`);
  if (pCircuit.state === 'half_open') pCircuit.halfOpenInFlight = true;
  if (mCircuit.state === 'half_open') mCircuit.halfOpenInFlight = true;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    m.inFlight = Math.max(0, m.inFlight - 1);
    if (pCircuit.state === 'half_open') pCircuit.halfOpenInFlight = false;
    if (mCircuit.state === 'half_open') mCircuit.halfOpenInFlight = false;
  };
}

interface LiveLatencyStat {
  ewmaMs: number;
  samples: number;
  updatedAt: number;
}

const modelLiveLatency = new Map<string, LiveLatencyStat>();
const LIVE_LATENCY_STALE_MS = 10 * 60 * 1000;

export function recordModelTtft(provider: ProviderId, model: string, ttftMs: number): void {
  if (!Number.isFinite(ttftMs) || ttftMs <= 0 || ttftMs > 30_000) return;
  const key = `${provider}:${model}`;
  const now = Date.now();
  const prev = modelLiveLatency.get(key);
  if (!prev || now - prev.updatedAt > LIVE_LATENCY_STALE_MS) {
    modelLiveLatency.set(key, { ewmaMs: ttftMs, samples: 1, updatedAt: now });
    return;
  }
  const alpha = 0.45;
  modelLiveLatency.set(key, {
    ewmaMs: prev.ewmaMs * (1 - alpha) + ttftMs * alpha,
    samples: Math.min(prev.samples + 1, 50),
    updatedAt: now,
  });
}

export function getModelEwmaTtft(provider: ProviderId, model: string): { ewmaMs: number; samples: number } | null {
  const entry = modelLiveLatency.get(`${provider}:${model}`);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > LIVE_LATENCY_STALE_MS) return null;
  return { ewmaMs: Math.round(entry.ewmaMs), samples: entry.samples };
}

export function reorderAttemptsByLiveSpeed<T extends { model: string; search?: boolean; thinkingLevel?: any }>(
  provider: ProviderId,
  attempts: T[],
  options?: { lockFirst?: boolean }
): T[] {
  if (attempts.length <= 1) return attempts;
  const startIdx = options?.lockFirst ? 1 : 0;
  // Only reorder contiguous non-search synthesis candidates with matching thinking weight (so quality tier never drops)
  const head = attempts.slice(0, startIdx);
  const rest = attempts.slice(startIdx);
  const searchGroup: T[] = [];
  const synthGroup: T[] = [];
  for (const a of rest) {
    if (a.search) searchGroup.push(a);
    else synthGroup.push(a);
  }
  const score = (a: T): number => {
    const stat = getModelEwmaTtft(provider, a.model);
    if (!stat || stat.samples < 1) return Number.POSITIVE_INFINITY;
    return stat.ewmaMs;
  };
  // Sort light-tier synthesis candidates by live EWMA whenever at least 2 models have recent samples
  // (never requires unmeasured fallback models like helium to also have samples, never downgrades HIGH/XHIGH)
  if (synthGroup.length >= 2) {
    const firstNonSearch = synthGroup[0];
    const hasHeavyThinking = (a: T) => {
      const lv = String(a.thinkingLevel || '').toUpperCase();
      return lv === 'HIGH' || lv === 'XHIGH';
    };
    if (!hasHeavyThinking(firstNonSearch)) {
      const lightTier = synthGroup.filter((a) => !hasHeavyThinking(a));
      const heavyTier = synthGroup.filter((a) => hasHeavyThinking(a));
      const measuredCount = lightTier.filter((a) => Number.isFinite(score(a))).length;
      if (measuredCount >= 2) {
        const originalFirst = lightTier[0];
        const originalFirstScore = score(originalFirst);
        // Keep unmeasured fast Flash-Lite models competitive (1900ms) while keeping unmeasured heavier
        // fallback models (e.g., gemini-helium, gemini-4-hydrogen) behind healthy Flash-Lite models (4500ms)
        const unmeasuredSentinel = (a: T): number =>
          /flash-lite/i.test(String(a.model || '')) ? 1900 : 4500;
        const effScore = (a: T): number => {
          const s = score(a);
          return Number.isFinite(s) ? s : unmeasuredSentinel(a);
        };
        const sorted = [...lightTier].sort((a, b) => effScore(a) - effScore(b));
        const bestScore = effScore(sorted[0]);
        if (sorted[0] !== originalFirst && bestScore < (Number.isFinite(originalFirstScore) ? originalFirstScore : unmeasuredSentinel(originalFirst)) - 200) {
          return [...head, ...searchGroup, ...sorted, ...heavyTier];
        }
      }
    }
  }
  return attempts;
}

export function recordModelSuccess(provider: ProviderId, model: string, latencyMs: number): void {
  const m = getMetrics(provider);
  m.successes += 1;
  if (Number.isFinite(latencyMs) && latencyMs >= 0) {
    m.totalLatencyMs += latencyMs;
    m.latencySamples += 1;
  }
  const pCircuit = getCircuit(`${provider}:*`);
  pCircuit.state = 'closed';
  pCircuit.consecutiveFailures = 0;
  pCircuit.openUntil = 0;
  pCircuit.halfOpenInFlight = false;

  const mCircuit = getCircuit(`${provider}:${model}`);
  mCircuit.state = 'closed';
  mCircuit.consecutiveFailures = 0;
  mCircuit.openUntil = 0;
  mCircuit.halfOpenInFlight = false;
}

export function recordModelFailure(
  provider: ProviderId,
  model: string,
  classified: ClassifiedError,
  isFailoverAttempt = false
): void {
  const m = getMetrics(provider);
  m.errors += 1;
  m.lastErrorKind = classified.kind;
  if (isFailoverAttempt) m.failovers += 1;

  if (classified.kind === 'invalid_request') return;

  const now = Date.now();
  const pCircuit = getCircuit(`${provider}:*`);
  const mCircuit = getCircuit(`${provider}:${model}`);
  pCircuit.lastErrorKind = classified.kind;
  mCircuit.lastErrorKind = classified.kind;
  pCircuit.lastFailureAt = now;
  mCircuit.lastFailureAt = now;

  // Provider-wide circuit trip for auth / credit exhaustion
  if (classified.kind === 'auth_error' || classified.kind === 'credits_exhausted') {
    pCircuit.state = 'open';
    pCircuit.consecutiveFailures += 1;
    pCircuit.openUntil = now + (classified.retryDelayMs || 10 * 60 * 1000);
    return;
  }

  // Model-level circuit trip for quota / model_not_found (keep quota cooldown bounded so bursts self-heal)
  if (classified.kind === 'model_not_found') {
    mCircuit.state = 'open';
    mCircuit.consecutiveFailures += 1;
    mCircuit.openUntil = now + 15 * 60 * 1000;
    return;
  }
  if (classified.kind === 'quota_exceeded') {
    mCircuit.state = 'open';
    mCircuit.consecutiveFailures += 1;
    mCircuit.openUntil = now + Math.min(classified.retryDelayMs || 90_000, 2 * 60 * 1000);
    return;
  }

  // Short burst rate-limit uses a brief cooldown so healthy models recover fast
  if (classified.kind === 'rate_limit') {
    mCircuit.state = 'open';
    mCircuit.consecutiveFailures += 1;
    const cooldownMs = Math.min(classified.retryDelayMs || 12_000, 25_000);
    mCircuit.openUntil = now + cooldownMs;
    return;
  }

  // Transient 503/timeout trips after 3 consecutive failures with short recovery window
  // so two brief tail-latency spikes never lock out the fastest healthy model
  mCircuit.consecutiveFailures += 1;
  const threshold = 3;
  if (mCircuit.consecutiveFailures >= threshold || mCircuit.state === 'half_open') {
    const cooldownMs = Math.min(
      8_000 * Math.pow(1.5, Math.max(0, mCircuit.consecutiveFailures - threshold)),
      30_000
    );
    mCircuit.state = 'open';
    mCircuit.openUntil = now + cooldownMs;
  }
}

export function recordFailoverEvent(fromProvider: ProviderId): void {
  const m = getMetrics(fromProvider);
  m.failovers += 1;
}

export function detectTaskRouteType(params: {
  level: number;
  domain?: string;
  needsSearch?: boolean;
  hasVision?: boolean;
  hasAudio?: boolean;
  isCasualSimple?: boolean;
}): TaskRouteType {
  if (params.hasVision || params.hasAudio) return 'files_vision';
  if (params.isCasualSimple || params.level <= 1) return 'simple';
  if (params.needsSearch) return 'search';
  if (params.domain === 'code') return 'code';
  if (params.level >= 3) return 'complex';
  return 'general';
}

/**
 * Ranks available real external provider models (OpenAI / Anthropic / DeepSeek / custom)
 * according to task type, capabilities (vision/audio), cost tier, speed, and circuit health.
 */
export function selectExternalFallbackModels(params: {
  task: TaskRouteType;
  hasVision: boolean;
  hasAudio: boolean;
  maxResults?: number;
}): ProviderModelSpec[] {
  const candidates: ProviderModelSpec[] = [];
  for (const provider of ['openai', 'anthropic', 'deepseek', 'custom_openai'] as ProviderId[]) {
    if (!isProviderConfigured(provider)) continue;
    for (const spec of getAvailableModelsForProvider(provider)) {
      if (params.hasVision && !spec.supportsVision) continue;
      if (params.hasAudio && !spec.supportsAudio) continue;
      if (!canDispatchModel(spec.provider, spec.model).allowed) continue;
      candidates.push(spec);
    }
  }

  const scoreSpec = (s: ProviderModelSpec): number => {
    switch (params.task) {
      case 'simple':
        return s.speedScore * 1.4 - s.costTier * 20;
      case 'code':
        return s.codeScore * 1.5 + s.reasoningScore * 0.4 - s.costTier * 4;
      case 'complex':
        return s.reasoningScore * 1.6 + s.codeScore * 0.3 - s.costTier * 3;
      case 'files_vision':
        return (s.supportsVision ? 50 : -100) + s.reasoningScore * 0.9 + s.speedScore * 0.4;
      case 'search':
        return s.reasoningScore * 1.0 + s.speedScore * 0.8 - s.costTier * 8;
      default:
        return s.reasoningScore * 0.8 + s.speedScore * 0.8 - s.costTier * 6;
    }
  };

  candidates.sort((a, b) => scoreSpec(b) - scoreSpec(a));
  return candidates.slice(0, params.maxResults ?? 4);
}

/**
 * Returns safe read-only aggregate provider status (zero API keys, zero user content).
 */
export function getMultiModelStatusSummary(): {
  engineVersion: string;
  configuredProviders: ProviderId[];
  providers: ProviderConfigStatus[];
} {
  const all: ProviderId[] = ['gemini', 'openai', 'anthropic', 'deepseek', 'custom_openai'];
  const providers: ProviderConfigStatus[] = all.map((id) => {
    const configured = isProviderConfigured(id);
    const m = getMetrics(id);
    const pCircuit = getCircuit(`${id}:*`);
    const models = getAvailableModelsForProvider(id).map((s) => s.model);
    const now = Date.now();
    let circuitState: CircuitState = pCircuit.state;
    let openUntil: number | null = pCircuit.openUntil > now ? pCircuit.openUntil : null;
    if (circuitState === 'open' && !openUntil) circuitState = 'half_open';

    return {
      id,
      label: getProviderLabel(id),
      configured,
      endpointType:
        id === 'gemini' ? 'sdk' : id === 'anthropic' ? 'anthropic' : 'openai_compatible',
      models,
      circuitState,
      openUntil,
      inFlight: m.inFlight,
      maxConcurrent: MAX_CONCURRENT_BY_PROVIDER[id] || 5,
      requests: m.requests,
      successes: m.successes,
      errors: m.errors,
      failovers: m.failovers,
      lastErrorKind: m.lastErrorKind,
      avgLatencyMs: m.latencySamples > 0 ? Math.round(m.totalLatencyMs / m.latencySamples) : null,
      ...(configured ? {} : { note: 'Aguardando configuração da chave no servidor' }),
    };
  });

  return {
    engineVersion: '6.0-multi-model',
    configuredProviders: providers.filter((p) => p.configured).map((p) => p.id),
    providers,
  };
}

// Convert normalized conversation messages to OpenAI-compatible format
function toOpenAiMessages(
  systemInstruction: string,
  contents: NormalizedMessage[],
  allowVision: boolean
): Array<{ role: 'system' | 'user' | 'assistant'; content: any }> {
  const out: Array<{ role: 'system' | 'user' | 'assistant'; content: any }> = [];
  if (systemInstruction.trim()) {
    out.push({ role: 'system', content: systemInstruction });
  }
  for (const msg of contents) {
    const role = msg.role === 'model' ? 'assistant' : 'user';
    const textParts: string[] = [];
    const imageParts: Array<{ type: 'image_url'; image_url: { url: string } }> = [];
    for (const part of msg.parts || []) {
      if (typeof part.text === 'string' && part.text.trim()) {
        textParts.push(part.text);
      } else if (
        allowVision &&
        part.inlineData?.data &&
        part.inlineData?.mimeType?.startsWith('image/')
      ) {
        imageParts.push({
          type: 'image_url',
          image_url: {
            url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`,
          },
        });
      }
    }
    if (imageParts.length > 0 && role === 'user') {
      const contentArr: any[] = [];
      if (textParts.length > 0) {
        contentArr.push({ type: 'text', text: textParts.join('\n') });
      }
      contentArr.push(...imageParts);
      out.push({ role, content: contentArr });
    } else if (textParts.length > 0) {
      out.push({ role, content: textParts.join('\n') });
    }
  }
  return out;
}

// Convert normalized conversation messages to Anthropic Messages API format
function toAnthropicMessages(
  contents: NormalizedMessage[],
  allowVision: boolean
): Array<{ role: 'user' | 'assistant'; content: any }> {
  const out: Array<{ role: 'user' | 'assistant'; content: any }> = [];
  for (const msg of contents) {
    const role: 'user' | 'assistant' = msg.role === 'model' ? 'assistant' : 'user';
    const blocks: any[] = [];
    for (const part of msg.parts || []) {
      if (typeof part.text === 'string' && part.text.trim()) {
        blocks.push({ type: 'text', text: part.text });
      } else if (
        allowVision &&
        role === 'user' &&
        part.inlineData?.data &&
        part.inlineData?.mimeType?.startsWith('image/')
      ) {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: part.inlineData.mimeType,
            data: part.inlineData.data,
          },
        });
      }
    }
    if (blocks.length === 0) continue;
    // Anthropic requires alternating roles; merge consecutive messages of same role safely
    const prev = out[out.length - 1];
    if (prev && prev.role === role) {
      prev.content = [...prev.content, ...blocks];
    } else {
      out.push({ role, content: blocks });
    }
  }
  // Ensure conversation starts with user message
  if (out.length > 0 && out[0].role !== 'user') {
    out.unshift({ role: 'user', content: [{ type: 'text', text: 'Continue.' }] });
  }
  return out;
}

function resolveOpenAiCompatibleEndpoint(provider: ProviderId): {
  url: string;
  apiKey: string;
} {
  if (provider === 'openai') {
    return {
      url: 'https://api.openai.com/v1/chat/completions',
      apiKey: getProviderApiKey('openai'),
    };
  }
  if (provider === 'deepseek') {
    return {
      url: 'https://api.deepseek.com/chat/completions',
      apiKey: getProviderApiKey('deepseek'),
    };
  }
  if (provider === 'custom_openai') {
    const cfg = getCustomOpenAiConfig();
    if (!cfg) throw new Error('MISSING_API_KEY: custom_openai');
    return {
      url: `${cfg.baseUrl}/chat/completions`,
      apiKey: cfg.apiKey,
    };
  }
  throw new Error(`UNSUPPORTED_OPENAI_COMPAT_PROVIDER: ${provider}`);
}

/**
 * Calls an external configured AI provider (OpenAI, Anthropic, DeepSeek, or custom OpenAI-compatible)
 * using its official API. Supports optional SSE streaming.
 */
export async function invokeExternalProvider(params: {
  spec: ProviderModelSpec;
  systemInstruction: string;
  contents: NormalizedMessage[];
  timeoutMs: number;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
  stream?: StreamChunkCallback;
}): Promise<ProviderCallResult> {
  const { spec, systemInstruction, contents, timeoutMs, maxOutputTokens, abortSignal, stream } = params;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (abortSignal) {
    if (abortSignal.aborted) controller.abort();
    else abortSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (spec.provider === 'anthropic') {
      const apiKey = getProviderApiKey('anthropic');
      if (!apiKey) throw new Error('MISSING_API_KEY: anthropic');

      const body: Record<string, any> = {
        model: spec.model,
        max_tokens: maxOutputTokens || 4096,
        messages: toAnthropicMessages(contents, spec.supportsVision),
        stream: Boolean(stream),
      };
      if (systemInstruction.trim()) {
        body.system = systemInstruction;
      }

      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const err: any = new Error(`HTTP ${res.status}: ${errBody.slice(0, 350)}`);
        err.statusCode = res.status;
        throw err;
      }

      if (stream && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const raw = line.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              const ev = JSON.parse(raw);
              if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
                fullText += ev.delta.text;
                stream.onChunk(ev.delta.text);
              }
            } catch {}
          }
        }
        if (!fullText.trim()) throw new Error('EMPTY_RESPONSE');
        return { text: fullText, provider: spec.provider, model: spec.model };
      }

      const data: any = await res.json();
      const text = Array.isArray(data?.content)
        ? data.content
            .filter((b: any) => b?.type === 'text' && typeof b?.text === 'string')
            .map((b: any) => b.text)
            .join('')
        : '';
      if (!text.trim()) throw new Error('EMPTY_RESPONSE');
      return {
        text,
        provider: spec.provider,
        model: spec.model,
        usage: data?.usage
          ? {
              promptTokens: data.usage.input_tokens,
              completionTokens: data.usage.output_tokens,
            }
          : undefined,
      };
    }

    // OpenAI / DeepSeek / custom OpenAI-compatible
    const { url, apiKey } = resolveOpenAiCompatibleEndpoint(spec.provider);
    if (!apiKey) throw new Error(`MISSING_API_KEY: ${spec.provider}`);

    const body: Record<string, any> = {
      model: spec.model,
      messages: toOpenAiMessages(systemInstruction, contents, spec.supportsVision),
      stream: Boolean(stream),
    };
    if (maxOutputTokens && spec.model !== 'deepseek-reasoner') {
      body.max_tokens = maxOutputTokens;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const err: any = new Error(`HTTP ${res.status}: ${errBody.slice(0, 350)}`);
      err.statusCode = res.status;
      throw err;
    }

    if (stream && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;
          try {
            const ev = JSON.parse(raw);
            const deltaText = ev?.choices?.[0]?.delta?.content;
            if (typeof deltaText === 'string' && deltaText.length > 0) {
              fullText += deltaText;
              stream.onChunk(deltaText);
            }
          } catch {}
        }
      }
      if (!fullText.trim()) throw new Error('EMPTY_RESPONSE');
      return { text: fullText, provider: spec.provider, model: spec.model };
    }

    const data: any = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('EMPTY_RESPONSE');
    return {
      text,
      provider: spec.provider,
      model: spec.model,
      usage: data?.usage
        ? {
            promptTokens: data.usage.prompt_tokens,
            completionTokens: data.usage.completion_tokens,
            totalTokens: data.usage.total_tokens,
          }
        : undefined,
    };
  } finally {
    clearTimeout(timer);
    if (abortSignal) {
      abortSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function formatAllProvidersUnavailableMessage(
  reasons: ProviderErrorKind[],
  configuredCount: number
): string {
  if (configuredCount <= 1) {
    if (reasons.includes('auth_error')) {
      return 'A chave de API configurada no servidor foi recusada ou está inválida. Verifique a configuração em **Settings > Secrets**.';
    }
    if (reasons.includes('credits_exhausted')) {
      return 'Os créditos do provedor de IA configurado foram esgotados no momento. Recarregue a conta ou configure um provedor alternativo no servidor.';
    }
    if (reasons.includes('quota_exceeded') || reasons.includes('rate_limit')) {
      return 'O limite de utilização da API de IA foi atingido temporariamente. Aguarde alguns instantes ou configure provedores alternativos no servidor (OpenAI, Claude ou DeepSeek).';
    }
  }
  return 'Todos os provedores de IA disponíveis estão temporariamente indisponíveis ou atingiram seus limites de uso. Tente novamente em alguns instantes.';
}
