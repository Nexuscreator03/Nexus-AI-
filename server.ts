import express from 'express';
import dotenv from 'dotenv';
import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Modality, LiveServerMessage } from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import * as webpush from 'web-push';

// Keep outbound HTTP/HTTPS sockets warm across repeated web searches and metadata probes
http.globalAgent = new http.Agent({ keepAlive: true, maxSockets: 24, keepAliveMsecs: 15_000 });
https.globalAgent = new https.Agent({ keepAlive: true, maxSockets: 24, keepAliveMsecs: 15_000 });
import {
  classifyIntelligenceLevel,
  analyzeFreshnessAndTemporalIntent,
  getSearchCacheTtlMs,
  getSearchCacheStaleWindowMs,
  detectUniversalDomains,
  extractCleanEntityTitle,
  evaluateMathTool,
  buildAdaptiveIntelligenceDirective,
  isGroundingOnCooldown,
  markGroundingQuotaCooldown,
  getLastEvalSummary,
  setLastEvalSummary,
  recordPerfSample,
  recordSearchCacheEvent,
  getPerfDiagnosticsSummary,
  EvalRunSummary,
} from './nexus-engine.ts';
import {
  parseAttachmentPayload,
  extractDocumentSearchKeywords,
} from './file-parser.ts';
import { analyzeQrPayloadSafety } from './qr-safety.ts';
import {
  analyzeVerificationIntent,
  buildVerificationDirective,
  validateSourceUrls,
  verifyAndRefineDraft,
} from './verification-engine.ts';
import {
  ProviderId,
  ProviderErrorKind,
  NormalizedMessage,
  classifyProviderError,
  buildProviderBackoffMs,
  canDispatchModel,
  acquireDispatchSlot,
  recordModelSuccess,
  recordModelFailure,
  recordModelTtft,
  reorderAttemptsByLiveSpeed,
  recordFailoverEvent,
  detectTaskRouteType,
  selectExternalFallbackModels,
  invokeExternalProvider,
  getConfiguredProviders,
  getProviderLabel,
  getMultiModelStatusSummary,
  formatAllProvidersUnavailableMessage,
  isProviderConfigured,
} from './multi-model-engine.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Lightweight built-in gzip compression (never buffers SSE streams or binary/small payloads)
const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:application\/(?:json|javascript|xml|manifest\+json)|text\/(?:html|css|plain|javascript|xml)|image\/svg\+xml)\b/i;
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (req.method === 'HEAD' || !/\bgzip\b/i.test(acceptEncoding)) {
    return next();
  }
  const origSend = res.send.bind(res);
  res.send = function compressedSend(body: any) {
    if (res.headersSent || res.getHeader('Content-Encoding')) {
      return origSend(body);
    }
    const ct = String(res.getHeader('Content-Type') || '');
    if (/text\/event-stream/i.test(ct)) {
      return origSend(body);
    }
    let payload: Buffer | null = null;
    if (typeof body === 'string') {
      if (!ct || COMPRESSIBLE_CONTENT_TYPE_RE.test(ct)) {
        payload = Buffer.from(body);
      }
    } else if (Buffer.isBuffer(body)) {
      if (COMPRESSIBLE_CONTENT_TYPE_RE.test(ct)) {
        payload = body;
      }
    }
    if (!payload || payload.length < 1024) {
      return origSend(body);
    }
    try {
      const zipped = zlib.gzipSync(payload, { level: 4 });
      if (zipped.length >= payload.length) {
        return origSend(body);
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(zipped.length));
      if (!ct) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
      }
      return origSend(zipped);
    } catch {
      return origSend(body);
    }
  };
  return next();
});

app.use(express.json({ limit: '35mb' }));
app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!err) return next();
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({
      error: 'O arquivo ou imagem enviado é muito grande. Tente reduzir o tamanho ou enviar um anexo menor (até 15 MB).',
    });
  }
  if (err instanceof SyntaxError && 'body' in err) {
    return res.status(400).json({
      error: 'Formato de solicitação inválido. Recarregue a página e tente novamente.',
    });
  }
  return next(err);
});

// Helper to reuse singleton GoogleGenAI clients securely on the server
let cachedGeminiClient: GoogleGenAI | null = null;
let cachedGeminiBetaClient: GoogleGenAI | null = null;
let cachedGeminiKey = '';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  if (cachedGeminiClient && cachedGeminiKey === apiKey) {
    return cachedGeminiClient;
  }
  cachedGeminiKey = apiKey;
  cachedGeminiBetaClient = null;
  cachedGeminiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedGeminiClient;
}

function getGeminiBetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  if (cachedGeminiBetaClient && cachedGeminiKey === apiKey) {
    return cachedGeminiBetaClient;
  }
  cachedGeminiKey = apiKey;
  cachedGeminiBetaClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedGeminiBetaClient;
}

// Dedicated module-scope liveAi client for Gemini Live API (v1beta)
let cachedLiveAiClient: GoogleGenAI | null = null;
let cachedLiveAiKey = '';
function getLiveAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  if (cachedLiveAiClient && cachedLiveAiKey === apiKey) {
    return cachedLiveAiClient;
  }
  cachedLiveAiKey = apiKey;
  cachedLiveAiClient = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedLiveAiClient;
}

// Health check endpoint
app.get('/api/health', (_req, res) => {
  const configuredProviders = getConfiguredProviders();
  res.json({
    status: 'online',
    system: 'NEXUS AI Neural Core v6.0 Multi-Model',
    hasApiKey: configuredProviders.length > 0,
    configuredProviders,
    model: 'adaptive multi-model (gemini / openai / anthropic / deepseek)',
  });
});

// Read-only aggregate status of multi-provider AI routing & circuit breakers (no secrets, no user data)
app.get('/api/providers/status', (_req, res) => {
  res.json(getMultiModelStatusSummary());
});

// Read-only aggregate status of adaptive intelligence & real evaluation history (no secrets, no user data)
app.get('/api/intelligence/status', (_req, res) => {
  let lastEval = getLastEvalSummary();
  if (!lastEval) {
    try {
      const historyPath = path.resolve(__dirname, '.nexus-eval-history.json');
      if (fs.existsSync(historyPath)) {
        const parsed = JSON.parse(fs.readFileSync(historyPath, 'utf-8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          lastEval = parsed[parsed.length - 1] as EvalRunSummary;
          setLastEvalSummary(lastEval);
        }
      }
    } catch {}
  }
  res.json({
    engineVersion: '5.0-adaptive',
    levels: [
      { level: 1, label: 'Simples', primaryModel: 'gemini-3.5-flash-lite', thinking: 'minimal' },
      { level: 2, label: 'Intermediário', primaryModel: 'gemini-3.5-flash-lite', thinking: 'medium' },
      { level: 3, label: 'Avançado', primaryModel: 'gemini-helium', thinking: 'medium' },
      { level: 4, label: 'Extremo', primaryModel: 'gemini-helium', thinking: 'high/xhigh' },
    ],
    tools: ['calculadora-deterministica', 'equacoes-quadraticas', 'estatistica-descritiva', 'pesquisa-multifonte', 'clima-tempo-real', 'geolocalizacao'],
    groundingCooldownActive: isGroundingOnCooldown(),
    perf: getPerfDiagnosticsSummary(),
    lastEvaluation: lastEval
      ? {
          version: lastEval.version,
          timestamp: lastEval.timestamp,
          overallPassed: lastEval.overallPassed,
          overallTotal: lastEval.overallTotal,
          overallAccuracyPct: lastEval.overallAccuracyPct,
          avgLatencyMs: lastEval.avgLatencyMs,
          categories: lastEval.categories,
        }
      : null,
  });
});

// Reverse geocode coordinates -> city/state/country/label
app.get('/api/location/reverse', async (req, res) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);

  if (Number.isNaN(lat) || Number.isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return res.status(400).json({ error: 'Coordenadas inválidas.' });
  }

  try {
    const revUrl = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&addressdetails=1&accept-language=pt-BR`;
    const revRes = await fetch(revUrl, {
      headers: { 'User-Agent': 'NexusAI-GeoEngine/1.0' },
      signal: AbortSignal.timeout(3500),
    });

    if (revRes.ok) {
      const data: any = await revRes.json();
      const addr = data.address || {};
      const city = addr.city || addr.town || addr.village || addr.municipality || addr.suburb || addr.county || '';
      const state = addr.state || addr.region || '';
      const country = addr.country || '';
      const label = [city, state || country].filter(Boolean).join(', ') || data.display_name || `${lat.toFixed(3)}, ${lon.toFixed(3)}`;

      return res.json({
        lat,
        lon,
        city,
        state,
        country,
        label,
        displayName: data.display_name || label,
      });
    }
  } catch (err) {
    console.warn('[NEXUS GEO] Reverse geocode falhou:', err);
  }

  return res.json({
    lat,
    lon,
    city: '',
    state: '',
    country: '',
    label: `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
    displayName: `${lat.toFixed(5)}, ${lon.toFixed(5)}`,
  });
});

// IP-based GeoIP fallback (reliable inside iframes or when GPS permission is denied)
app.get('/api/location/ip', async (req, res) => {
  const forwarded = (req.headers['x-forwarded-for'] as string) || '';
  const rawIp = forwarded.split(',')[0]?.trim() || req.socket.remoteAddress || '';
  const isPrivateIp =
    !rawIp ||
    rawIp === '::1' ||
    rawIp.startsWith('127.') ||
    rawIp.startsWith('::ffff:127.') ||
    rawIp.startsWith('10.') ||
    rawIp.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(rawIp);
  const ipParam = isPrivateIp ? '' : encodeURIComponent(rawIp.replace('::ffff:', ''));

  // 1. Primary: ipwho.is
  try {
    const url = `https://ipwho.is/${ipParam}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(3500) });
    if (r.ok) {
      const d: any = await r.json();
      if (d.success !== false && typeof d.latitude === 'number' && typeof d.longitude === 'number') {
        const city = d.city || '';
        const state = d.region || '';
        const country = d.country || '';
        const label = [city, state || country].filter(Boolean).join(', ') || `${d.latitude.toFixed(2)}, ${d.longitude.toFixed(2)}`;
        return res.json({
          lat: d.latitude,
          lon: d.longitude,
          city,
          state,
          country,
          label,
          source: 'ip',
        });
      }
    }
  } catch {}

  // 2. Fallback: ipapi.co
  try {
    const url = `https://ipapi.co/${ipParam ? ipParam + '/' : ''}json/`;
    const r = await fetch(url, {
      headers: { 'User-Agent': 'NexusAI-GeoEngine/1.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (r.ok) {
      const d: any = await r.json();
      if (!d.error && typeof d.latitude === 'number' && typeof d.longitude === 'number') {
        const city = d.city || '';
        const state = d.region || '';
        const country = d.country_name || '';
        const label = [city, state || country].filter(Boolean).join(', ') || `${d.latitude.toFixed(2)}, ${d.longitude.toFixed(2)}`;
        return res.json({
          lat: d.latitude,
          lon: d.longitude,
          city,
          state,
          country,
          label,
          source: 'ip',
        });
      }
    }
  } catch {}

  return res.status(502).json({ error: 'Não foi possível detectar localização automática por IP.' });
});

// Helper: Clean location name by stripping temporal/filler trailing words
function cleanLocationCandidate(raw: string): string {
  return raw
    .replace(/\b(hoje|amanh[aã]|agora|nesta semana|nessa semana|fim de semana|atualmente|por favor|pfv|neste momento)\b/gi, '')
    .replace(/[?!.,;:()[\]]+/g, '')
    .trim();
}

// Haversine geodesic distance in km
function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Geocode a single place via OpenStreetMap Nominatim + Open-Meteo Fallback
async function geocodePlace(placeName: string): Promise<{
  name: string;
  displayName: string;
  lat: number;
  lon: number;
  country: string;
  state?: string;
  type?: string;
  elevation?: number;
  osmUrl: string;
  mapsUrl: string;
} | null> {
  const cleaned = cleanLocationCandidate(placeName);
  if (!cleaned || cleaned.length < 2) return null;

  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(cleaned)}&format=json&addressdetails=1&limit=1&accept-language=pt-BR`;
    const nRes = await fetch(nominatimUrl, {
      headers: { 'User-Agent': 'NexusAI-GeoEngine/1.0' },
      signal: AbortSignal.timeout(3000),
    });

    if (nRes.ok) {
      const nData: any[] = await nRes.json();
      if (nData && nData.length > 0) {
        const item = nData[0];
        const lat = parseFloat(item.lat);
        const lon = parseFloat(item.lon);

        // Fetch elevation via Open-Meteo
        let elevation: number | undefined;
        try {
          const elevRes = await fetch(
            `https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`,
            { signal: AbortSignal.timeout(2000) }
          );
          if (elevRes.ok) {
            const elevData: any = await elevRes.json();
            if (Array.isArray(elevData.elevation)) {
              elevation = elevData.elevation[0];
            }
          }
        } catch {}

        return {
          name: item.name || cleaned,
          displayName: item.display_name,
          lat,
          lon,
          country: item.address?.country || '',
          state: item.address?.state || item.address?.region || '',
          type: item.type || item.class,
          elevation,
          osmUrl: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=12/${lat}/${lon}`,
          mapsUrl: `https://www.google.com/maps?q=${lat},${lon}`,
        };
      }
    }
  } catch {}

  // Fallback to Open-Meteo Geocoding
  try {
    const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleaned)}&count=1&language=pt&format=json`;
    const geoRes = await fetch(geoUrl, { signal: AbortSignal.timeout(3000) });
    if (!geoRes.ok) return null;
    const geoData: any = await geoRes.json();
    if (!geoData.results || geoData.results.length === 0) return null;
    const p = geoData.results[0];
    return {
      name: p.name,
      displayName: `${p.name}${p.admin1 ? ', ' + p.admin1 : ''}, ${p.country || ''}`,
      lat: p.latitude,
      lon: p.longitude,
      country: p.country || '',
      state: p.admin1,
      elevation: p.elevation,
      osmUrl: `https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=12/${p.latitude}/${p.longitude}`,
      mapsUrl: `https://www.google.com/maps?q=${p.latitude},${p.longitude}`,
    };
  } catch {
    return null;
  }
}

interface ClientLocPayload {
  lat: number;
  lon: number;
  label?: string;
  city?: string;
  state?: string;
  country?: string;
}

// Geographical position, coordinates, elevation & distance intelligence
async function getLiveGeoContext(
  query: string,
  clientLocation?: ClientLocPayload
): Promise<{ context: string; sources: Array<{ title: string; uri: string }> } | null> {
  const sources: Array<{ title: string; uri: string }> = [];
  const geoKeywords = /\b(coordenadas|latitude|longitude|onde fica|localiza[çc][aã]o\s+(?:de|do|da)|posi[çc][aã]o geogr[aá]fica|mapa\s+(?:de|do|da)|dist[aâ]ncia\s+entre|altitude\s+(?:de|do|da)|eleva[çc][aã]o\s+(?:de|do|da)|fuso\s+hor[aá]rio\s+(?:de|do|da)|perto de mim|minha localiza[çc][aã]o|onde estou)\b/i;

  // Check distance between two places: "distância entre X e Y" or "de X até Y" or "de X para Y"
  const distMatch = query.match(/(?:dist[aâ]ncia\s+entre|de)\s+([A-Za-zÀ-ÖØ-öø-ÿ\s'-]{2,35}?)\s+(?:e|at[eé]|para)\s+([A-Za-zÀ-ÖØ-öø-ÿ\s'-]{2,35})/i);
  if (distMatch && /\b(dist[aâ]ncia|km|quil[oô]metros|longe)\b/i.test(query)) {
    const [p1, p2] = await Promise.all([geocodePlace(distMatch[1]), geocodePlace(distMatch[2])]);
    if (p1 && p2) {
      const km = haversineKm(p1.lat, p1.lon, p2.lat, p2.lon);
      sources.push({ title: `Mapa: ${p1.name} (OpenStreetMap)`, uri: p1.osmUrl });
      sources.push({ title: `Mapa: ${p2.name} (OpenStreetMap)`, uri: p2.osmUrl });
      return {
        context: `[DADOS GEOGRÁFICOS EXATOS VERIFICADOS]
Origem: ${p1.displayName} (Lat: ${p1.lat.toFixed(5)}, Lon: ${p1.lon.toFixed(5)}${p1.elevation !== undefined ? `, Altitude: ${p1.elevation}m` : ''})
Destino: ${p2.displayName} (Lat: ${p2.lat.toFixed(5)}, Lon: ${p2.lon.toFixed(5)}${p2.elevation !== undefined ? `, Altitude: ${p2.elevation}m` : ''})
Distância Geodésica em Linha Reta: ${km.toFixed(2)} km (${(km * 0.621371).toFixed(2)} milhas)
Links de Mapa: ${p1.mapsUrl} | ${p2.mapsUrl}`,
        sources,
      };
    }
  }

  // If user asks about their own current location ("aqui", "minha localização", "perto de mim", "onde estou")
  if (clientLocation && /\b(aqui|minha localiza[çc][aã]o|onde estou|perto de mim|minha cidade|meu local|minhas coordenadas|qual cidade)\b/i.test(query)) {
    const mapsUrl = `https://www.google.com/maps?q=${clientLocation.lat},${clientLocation.lon}`;
    sources.push({ title: 'Sua Posição no Google Maps', uri: mapsUrl });
    let resolvedName = clientLocation.label || [clientLocation.city, clientLocation.state, clientLocation.country].filter(Boolean).join(', ');
    if (!resolvedName) {
      try {
        const revUrl = `https://nominatim.openstreetmap.org/reverse?lat=${clientLocation.lat}&lon=${clientLocation.lon}&format=json&accept-language=pt-BR`;
        const revRes = await fetch(revUrl, {
          headers: { 'User-Agent': 'NexusAI-GeoEngine/1.0' },
          signal: AbortSignal.timeout(2500),
        });
        if (revRes.ok) {
          const revData: any = await revRes.json();
          resolvedName = revData.display_name || '';
        }
      } catch {}
    }
    return {
      context: `[POSIÇÃO GEOGRÁFICA ATUAL DO USUÁRIO - VERIFICADA]
Coordenadas: Lat ${clientLocation.lat.toFixed(5)}, Lon ${clientLocation.lon.toFixed(5)}
Localidade Identificada: ${resolvedName || 'Localização detectada'}
Link Mapa: ${mapsUrl}`,
      sources,
    };
  }

  if (!geoKeywords.test(query)) return null;

  // Extract place name
  const placeMatch = query.match(/(?:onde fica|coordenadas de|latitude de|longitude de|localiza[çc][aã]o de|mapa de|altitude de|fuso hor[aá]rio de)\s+(?:a cidade de |o pa[ií]s )?([A-Za-zÀ-ÖØ-öø-ÿ\s'-]{2,35})/i);

  if (placeMatch) {
    const place = await geocodePlace(placeMatch[1]);
    if (place) {
      sources.push({ title: `${place.name} no OpenStreetMap`, uri: place.osmUrl });
      sources.push({ title: `${place.name} no Google Maps`, uri: place.mapsUrl });
      return {
        context: `[POSIÇÃO GEOGRÁFICA VERIFICADA - OPENSTREETMAP / NOMINATIM]
Local: ${place.displayName}
Latitude: ${place.lat.toFixed(5)}° | Longitude: ${place.lon.toFixed(5)}°
${place.elevation !== undefined ? `Altitude (Elevação): ${place.elevation} metros acima do nível do mar\n` : ''}País: ${place.country}${place.state ? ` | Estado/Região: ${place.state}` : ''}
Links Diretos: ${place.osmUrl} | ${place.mapsUrl}`,
        sources,
      };
    }
  }

  return null;
}

// Meteorological live data fetcher via Open-Meteo (Scientific accuracy, 5-day forecast)
async function getLiveWeatherContext(
  query: string,
  clientLocation?: ClientLocPayload
): Promise<{ context: string; sources: Array<{ title: string; uri: string }> } | null> {
  const weatherKeywords = /\b(clima|tempo|previs[aã]o|temperatura|chuva|chover|calor|frio|weather|meteorol[oó]g|umidade|vento|graus)\b/i;
  if (!weatherKeywords.test(query)) return null;

  let lat: number | null = null;
  let lon: number | null = null;
  let placeLabel = '';

  // Try extracting location from query
  const match = query.match(/(?:em|de|para|na|no|cidade\s+de)\s+([A-Za-zÀ-ÖØ-öø-ÿ\s'-]{2,35})/i);
  let locationCandidate = match ? cleanLocationCandidate(match[1]) : '';

  if (!locationCandidate) {
    const commonCityMatch = query.match(
      /\b(São Paulo|Rio de Janeiro|Belo Horizonte|Curitiba|Brasília|Salvador|Fortaleza|Recife|Porto Alegre|Manaus|Florianópolis|Goiânia|Belém|Campinas|Santos|Londres|London|Paris|Tóquio|Tokyo|Nova York|New York|Lisboa|Madrid|Roma|Berlim|Miami|Orlando|Buenos Aires)\b/i
    );
    if (commonCityMatch) locationCandidate = commonCityMatch[1];
  }

  if (locationCandidate && locationCandidate.length >= 2 && !/\b(aqui|minha cidade|meu local)\b/i.test(locationCandidate)) {
    const geocoded = await geocodePlace(locationCandidate);
    if (geocoded) {
      lat = geocoded.lat;
      lon = geocoded.lon;
      placeLabel = geocoded.displayName;
    }
  } else if (clientLocation) {
    lat = clientLocation.lat;
    lon = clientLocation.lon;
    placeLabel = clientLocation.label || `Sua localização atual (${lat.toFixed(2)}, ${lon.toFixed(2)})`;
  }

  if (lat === null || lon === null) return null;

  try {
    const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=5`;
    const fRes = await fetch(forecastUrl, { signal: AbortSignal.timeout(4000) });
    if (!fRes.ok) return null;
    const fData: any = await fRes.json();
    const curr = fData.current;
    const daily = fData.daily;

    const codeMap: Record<number, string> = {
      0: 'Céu limpo / ensolarado ☀️',
      1: 'Predominantemente limpo 🌤️',
      2: 'Parcialmente nublado ⛅',
      3: 'Nublado / encoberto ☁️',
      45: 'Nevoeiro / neblina 🌫️',
      48: 'Nevoeiro com geada ❄️',
      51: 'Garoa leve 🌦️',
      53: 'Garoa moderada 🌦️',
      55: 'Garoa densa 🌧️',
      61: 'Chuva fraca 🌧️',
      63: 'Chuva moderada 🌧️',
      65: 'Chuva forte ⛈️',
      80: 'Pancadas de chuva leves 🌦️',
      81: 'Pancadas de chuva moderadas 🌧️',
      82: 'Pancadas de chuva violentas ⛈️',
      95: 'Trovoada / tempestade elétrica ⚡',
    };
    const condition = codeMap[curr.weather_code] || 'Condições variáveis';

    const dailyLines: string[] = [];
    if (daily?.time) {
      for (let i = 0; i < Math.min(5, daily.time.length); i++) {
        const dCode = codeMap[daily.weather_code?.[i]] || '';
        dailyLines.push(
          `  - ${daily.time[i]}: Mín ${daily.temperature_2m_min?.[i]}°C / Máx ${daily.temperature_2m_max?.[i]}°C | Chuva: ${daily.precipitation_probability_max?.[i] ?? 0}% (${dCode})`
        );
      }
    }

    return {
      context: `[DADOS METEOROLÓGICOS EM TEMPO REAL VERIFICADOS - OPEN-METEO]
Localidade: ${placeLabel} (Lat: ${lat.toFixed(3)}, Lon: ${lon.toFixed(3)})
Condição Atual: ${condition}
Temperatura Atual: ${curr.temperature_2m}°C
Sensação Térmica: ${curr.apparent_temperature}°C
Umidade Relativa do Ar: ${curr.relative_humidity_2m}%
Velocidade do Vento: ${curr.wind_speed_10m} km/h
Precipitação Imediata: ${curr.precipitation} mm
Fuso Horário Local: ${fData.timezone}
Previsão dos Próximos 5 Dias:
${dailyLines.join('\n')}`,
      sources: [
        {
          title: `Meteorologia Open-Meteo (${placeLabel.split(',')[0]})`,
          uri: `https://open-meteo.com/`,
        },
      ],
    };
  } catch (err) {
    console.warn('[NEXUS AI] Consulta meteorológica falhou:', err);
    return null;
  }
}

// Clean conversational filler words so search engines & social APIs get high-signal topic keywords
const UWB_START = '(?<![\\p{L}\\p{N}_])';
const UWB_END = '(?![\\p{L}\\p{N}_])';

const SEARCH_FILLER_RE = new RegExp(
  `${UWB_START}(por\\s+favor|pfv|por\\s+gentileza|voc[eê]\\s+pode|pode\\s+me|poderia\\s+me|consegue\\s+me|quero\\s+saber|gostaria\\s+de\\s+saber|sabe\\s+me\\s+dizer|me\\s+diz(?:e|er)?|me\\s+diga|me\\s+fala|me\\s+fale|me\\s+conta|me\\s+conte|me\\s+mostra|me\\s+mostre|me\\s+explique|me\\s+explica|explique|explica|me\\s+ajuda(?:r)?(?:\\s+a)?|me\\s+recomenda|me\\s+recomende|me\\s+indica|me\\s+indique|ser[aá]\\s+que|voc[eê]\\s+sabe|pesquisa(?:r|e)?|busqu[ae]r?|busc[ae]|procur[ae]r?|encontr[ae]r?|a\\s+fundo|em\\s+detalhes|pesquisa\\s+avan[çc]ada|com\\s+fontes|fontes\\s+cient[ií]ficas?|fontes\\s+confi[aá]veis|na\\s+internet|pela\\s+internet|o\\s+que\\s+est[aã]o\\s+falando|est[aã]o\\s+falando|o\\s+que\\s+est[aá]\\s+rolando|o\\s+que\\s+t[aá]\\s+rolando|o\\s+que\\s+est[aá]\\s+acontecendo|o\\s+que\\s+aconteceu\\s+com|o\\s+que\\s+est[aá]\\s+em\\s+alta|quais\\s+s[aã]o\\s+as\\s+novidades|quais\\s+as\\s+[uú]ltimas\\s+novidades|quais\\s+s[aã]o\\s+as|quais\\s+(?:s[aã]o|foram|as|os)|qual\\s+(?:foi|[eé]|seria|o|a)|quem\\s+(?:foi|[eé]|ganhou|venceu|criou)|como\\s+(?:est[aá]|t[aá]|foi|funciona|fa[çc]o\\s+para|fazer\\s+para)|onde\\s+(?:fica|est[aá]|posso|eu\\s+posso)|quando\\s+(?:foi|vai|sai|lan[çc]a)|por\\s+que|porque|pra\\s+que|quanto\\s+t[aá]|quanto\\s+custa|quanto\\s+sai|quanto\\s+vale|o\\s+que\\s+(?:[eé]|foi|significa|fazer)|tudo\\s+sobre|nas\\s+redes\\s+sociais|em\\s+redes\\s+sociais|redes\\s+sociais|rede\\s+social|no\\s+youtube|no\\s+instagram|no\\s+tiktok|no\\s+reddit|no\\s+twitter|no\\s+x|e\\s+no\\s+google|no\\s+google|do\\s+google|pelo\\s+google|youtube|instagram|tiktok|reddit|twitter|facebook|google|hoje\\s+em\\s+dia|nos\\s+dias\\s+de\\s+hoje|atualmente|ultimamente|no\\s+momento|nesse\\s+momento|agora\\s+em|mais\\s+recentes?|para\\s+mim|pra\\s+mim|opa|eae|e\\s+a[ií]|ei|oi|ol[aá]|nexus)${UWB_END}`,
  'giu'
);

const STOPWORD_RE = new RegExp(
  `${UWB_START}(e|em|na|no|nas|nos|da|do|das|dos|de|as|os|a|o|um|uma|uns|umas|para|pra|com|sem|por|pelo|pela|pelos|pelas|que|se|ou|ao|aos|seu|sua|seus|suas|meu|minha|meus|minhas|este|esta|esse|essa|isso|isto|aquilo|num|numa|sobre|entre|até|ate|como|qual|quais|também|tambem|ainda|ja|já|muito|muita|mais|menos|são|sao|está|esta|tá|ta|foi|vai|tem)${UWB_END}`,
  'giu'
);

const GREETING_WORDS_RE = new RegExp(
  `${UWB_START}(oi+|ol[aá]+|eae|e\\s*a[ií]|tudo\\s+(?:bem|bom|[oó]timo|certo|suave|tranquilo)|td\\s+(?:bem|bom|certo|tranquilo)|como\\s+vai|como\\s+(?:voc[eê]|vc)\\s+(?:est[aá]|t[aá])|bom\\s+dia+|boa\\s+tarde+|boa\\s+noite+|salve+|opa+|fala+|ei|gearon|nexus|ai|ok|blz|beleza|valeu|obrigad[oa]|como\\s+posso\\s+ajudar|em\\s+que\\s+posso\\s+ajudar)${UWB_END}`,
  'giu'
);

const GENERIC_NEWS_STOP = new Set([
  'hoje', 'agora', 'ontem', 'brasil', 'mundo', 'noticias', 'noticia', 'ultimas', 'ultima',
  'acontecendo', 'aconteceu', 'novidades', 'novidade', 'principais', 'principal', 'maiores',
  'destaque', 'destaques', 'resumo', 'manchetes', 'manchete', 'dia', 'semana', 'mes', 'ano',
  'atualmente', 'recentemente', 'quais', 'qual', 'quem', 'onde', 'quando', 'como', 'sobre',
  'para', 'esta', 'este', 'esse', 'essa', 'sao', 'tem', 'foi', 'vai', 'ta', 'no', 'na',
  'nos', 'nas', 'de', 'do', 'da', 'dos', 'das', 'em', 'as', 'os', 'um', 'uma', 'que',
  'me', 'diga', 'fala', 'fale', 'mostre', 'conte', 'rolando', 'ao', 'vivo', 'saber', 'quero',
]);

function normalizeForSearchCompare(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isQueryTooCloseToRawQuestion(candidate: string, original: string): boolean {
  const cNorm = normalizeForSearchCompare(candidate);
  const oNorm = normalizeForSearchCompare(original);
  if (!cNorm) return true;
  if (candidate.includes('?')) return true;
  if (cNorm === oNorm) return true;
  const oWords = oNorm.split(' ').filter((w) => w.length >= 2);
  if (oWords.length >= 5 && oNorm.startsWith(cNorm) && cNorm.length / Math.max(oNorm.length, 1) > 0.8) {
    return true;
  }
  return false;
}

function extractSearchTerms(query: string): string {
  const cleaned = query
    .replace(SEARCH_FILLER_RE, ' ')
    .replace(/[?!.,;:()[\]{}"'“”‘’]+/g, ' ')
    .replace(STOPWORD_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);

  return cleaned || query.replace(/[?!.,;:()[\]{}"'“”‘’]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/**
 * Reformulates conversational user questions into concise, high-signal search queries
 * (zero extra LLM latency, never echoes raw conversational questions verbatim).
 */
function buildAdaptedSearchQuery(rawQuery: string, options?: { referenceDate?: Date }): string {
  const rawWithoutUrls = String(rawQuery || '').replace(/https?:\/\/\S+/gi, ' ').trim();
  if (!rawWithoutUrls) return '';

  const effectiveDate =
    options?.referenceDate && !Number.isNaN(options.referenceDate.getTime())
      ? options.referenceDate
      : new Date();
  const currentYear = String(effectiveDate.getFullYear());
  const lower = rawWithoutUrls
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const hasYearInQuery = /\b20\d{2}\b/.test(rawWithoutUrls);
  const hasNewsSignal = /\b(noticias?|manchetes?|acontecendo|novidades|rolando)\b/i.test(lower);
  const hasPriceSignal = /\b(quanto\s+custa|quanto\s+ta|quanto\s+sai|quanto\s+vale|preco|precos|valor|valores|onde\s+comprar|faixa\s+de\s+preco|promocao|oferta)\b/i.test(lower);
  const hasFxSignal = /\b(dolar|usd|euro|eur|libra|gbp|iene|jpy|peso|cambio|cotacao)\b/i.test(lower);
  const hasCryptoSignal = /\b(bitcoin|btc|ethereum|eth|solana|sol|cripto|crypto)\b/i.test(lower);
  const hasWeatherSignal = /\b(clima|previsao\s+do\s+tempo|tempo\s+em|temperatura|vai\s+chover|chuva)\b/i.test(lower);
  const hasWorthItSignal = /\b(vale\s+a\s+pena|compensa|e\s+bom|review|analise)\b/i.test(lower);
  const hasCompareSignal = /\b(compar[ae]|diferenca\s+entre|qual\s+e?\s*melhor|versus|\bvs\b)\b/i.test(lower);
  const hasSportsResultSignal = /\b(quem\s+ganhou|quem\s+venceu|placar|resultado\s+(?:do|da)\s+jogo|ultimo\s+jogo)\b/i.test(lower);
  const hasRecommendSignal = /\b(recomenda|indica|melhor(?:es)?\s+\w+)\b/i.test(lower);
  const hasTemporalNow = /\b(hoje|agora|ontem|atualmente|atual|recente|recentes|ultimo|ultima|ultimos|ultimas|lancamento|lancou|atualizacao|atualizacoes|novidade|novidades)\b/i.test(lower);

  // 1. Generic daily headlines
  const wordsNorm = normalizeForSearchCompare(rawWithoutUrls).split(' ').filter((w) => w.length >= 2);
  if (hasNewsSignal && !hasPriceSignal && wordsNorm.filter((w) => !GENERIC_NEWS_STOP.has(w)).length === 0) {
    return `principais notícias Brasil mundo hoje ${currentYear}`;
  }

  // Extract clean core topic keywords (preserve proper nouns, model numbers, tech tokens like C++, C#, PS5, S25, Pro)
  let core = rawWithoutUrls
    .replace(SEARCH_FILLER_RE, ' ')
    .replace(/\b(?:compar[ae]r?|compara[çc][aã]o|detalhadamente|detalhad[oa]s?|pr[oó]s\s+e\s+contras|pr[oó]s|contras|em\s+termos\s+de|diferen[çc]as?\s+entre|custo[\s-]benef[ií]cio|desempenho)\b/gi, ' ')
    .replace(/\b(?:bom\s+e\s+barato|bons?\s+e\s+baratos?)\b/gi, 'custo benefício')
    .replace(/\b(?:quanto\s+custa|quanto\s+t[aá]|quanto\s+sai|quanto\s+vale)\b/gi, ' ')
    .replace(/\b(?:vale\s+a\s+pena\s+(?:comprar)?|compensa\s+(?:comprar)?)\b/gi, ' ')
    .replace(/(?<=\s)pro(?=\s+(?:em|e|para|comprar|ou|fazer|ir|trabalho|meu|seu|dia|brasil))/g, ' ')
    .replace(/[?!.,;:()[\]{}"'“”‘’]+/g, ' ')
    .replace(STOPWORD_RE, ' ')
    .replace(/\b(?:noticias?|manchetes?|novidades?|hoje|agora|ontem|atual|atualmente|recentes?|ultim[oa]s?|valor(?:es)?|pre[çc]o(?:s)?|cota[çc][aã]o|comprar|onde)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Deduplicate repeated tokens case-insensitively while preserving order and casing
  const seenTokens = new Set<string>();
  const coreTokens: string[] = [];
  for (const tok of core.split(' ')) {
    const cleanTok = tok.trim();
    if (!cleanTok) continue;
    const key = normalizeForSearchCompare(cleanTok);
    if (!key || seenTokens.has(key)) continue;
    seenTokens.add(key);
    coreTokens.push(cleanTok);
  }
  core = coreTokens.slice(0, 8).join(' ').trim();

  // If stripping everything emptied it, fall back to extractSearchTerms without question punctuation
  if (!core || core.length < 2) {
    core = extractSearchTerms(rawWithoutUrls);
  }

  // Build intent-adapted search phrasing
  const parts: string[] = [];
  const addPart = (p: string) => {
    const pNorm = normalizeForSearchCompare(p);
    if (!pNorm) return;
    const currentNorm = normalizeForSearchCompare(parts.join(' '));
    if (currentNorm.includes(pNorm)) return;
    parts.push(p);
  };

  if (hasWeatherSignal) {
    addPart('previsão do tempo');
    addPart(core.replace(/\b(previsao|tempo|clima)\b/gi, '').trim() || 'Brasil');
    addPart(/\bamanh[aã]\b/i.test(lower) ? 'amanhã' : 'hoje');
  } else if (hasFxSignal) {
    addPart('cotação');
    addPart(core);
    if (!/\b(real|brl|usd|eur)\b/i.test(core)) addPart('real BRL');
    addPart('hoje');
  } else if (hasCryptoSignal && !/\b(historia|o\s+que\s+e|como\s+funciona)\b/i.test(lower)) {
    addPart(core);
    addPart('cotação BRL hoje');
  } else if (hasPriceSignal) {
    addPart(core);
    addPart('preço Brasil');
    if (!hasYearInQuery) addPart(currentYear);
  } else if (hasSportsResultSignal) {
    addPart(core.replace(/\b(jogo|ultimo|ultima|resultado|placar)\b/gi, '').trim() || core);
    addPart('resultado placar');
    if (/\bontem\b/i.test(lower)) addPart('ontem');
  } else if (hasWorthItSignal) {
    addPart(core);
    addPart('vale a pena análise');
    if (!hasYearInQuery) addPart(currentYear);
  } else if (hasCompareSignal) {
    addPart(core.replace(/\s+\bvs\b\s+/gi, ' vs '));
    addPart('comparativo');
    if (!hasYearInQuery) addPart(currentYear);
  } else if (hasRecommendSignal) {
    addPart('melhor');
    addPart(core);
    if (!hasYearInQuery) addPart(currentYear);
  } else if (hasNewsSignal) {
    addPart(core);
    addPart('notícias');
    if (!hasYearInQuery) addPart(currentYear);
  } else {
    addPart(core);
    if (hasTemporalNow && !hasYearInQuery) {
      addPart(currentYear);
    }
  }

  let adapted = parts.join(' ').replace(/\s+/g, ' ').trim();
  adapted = fitWordsToLimit(adapted, 88);

  // Final safety: avoid returning an identical conversational question
  if (!adapted || adapted.length < 2) {
    return fitWordsToLimit(extractSearchTerms(rawWithoutUrls), 80);
  }
  return adapted;
}

function fitWordsToLimit(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const words = clean.split(' ');
  let out = '';
  for (const w of words) {
    const candidate = out ? `${out} ${w}` : w;
    if (candidate.length > maxChars) break;
    out = candidate;
  }
  return out || words[0].slice(0, maxChars);
}

function isGreetingOnlyMessage(text: string): boolean {
  const stripped = String(text || '')
    .replace(GREETING_WORDS_RE, ' ')
    .replace(/[\s!?.,:;~"'()-]+/g, '')
    .trim();
  return stripped.length < 3;
}

const PT_BR_SLANG_DETECT_RE =
  /(?<![\p{L}\p{N}_])(?:mano|v[eé]i|vey|par[cç]a|parceir[oa]|cria|brab[oa]|zika|daora|da\s+hora|firmeza|suave|sussa|de\s+boa|partiu|fechou|demor[oô]|tmj|tamo\s+junto|vlw|flw|blz|pprt|papo\s+reto|tlgd|t[aá]\s+ligado|slk|seloko|mds+|vish+|vixe|oxe|oxente|rol[eê]|trampo|corre|hype|vibe|tankar|intank[aá]vel|cringe|bagulho|sinistr[oã]o?|mitou|amassou|[eé]\s+nois|nois|co[eé]|qual\s+foi|fala\s+tu|fala\s+comigo|bicho|maluco|doid[oa]|chavoso|bolado|tiltado|flopou|hitou|pdc|pode\s+cr[eê]|bot[oa]\s+f[eé]|eae|salve|meu\s+rei|meu\s+consagrado|meu\s+nobre|patr[aã]o|chefe|campe[aã]o|monstro|lenda|fera|deu\s+ruim|deu\s+bom|lascou|ferrou|chocado|bizarro|zueira|zoeira|trollar|trol+ei|meme|quebrei|aff+|eita+|caraca+|putz|rapaz|show\s+de\s+bola|mlk|mulek[eo]|muleque|peid[aã]o|desgra[çc]ad[oa]|safad[oa]|vagabund[oa]|lazarent[oa]|miser[aá]vel|malandr[oa]|paspalho|boc[oó]|calabreso|arrombad[oa]|cuz[aã]o|ot[aá]rio|porra|caralho|cacete)(?![\p{L}\p{N}_])/iu;

function detectSlangInText(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean) return false;
  return PT_BR_SLANG_DETECT_RE.test(clean);
}

const PLAYFUL_NONSENSE_WORDS_RE =
  /\b(?:abueb[eê]+|abubl[eé]+|biruleib[eê]*|birul[aá]+|xablau+|shakalaka|trolol[oó]+|bazinga|ziriguidum|catapimba|carambolas|skibidi|sheesh|yeet|bonk|blep|derp|nyan|uwu+|owo+|uhul+|yeehaw|boing+|vru+m+|vroom+|ploft+|glub+|quack+|miau+|auau+|muu+|piu+|beep+|boop+|blublu+|gugugaga|gugu\s*dada|bububu+|lalala+|blabla+|bla\s+bla|nhem+|nham+|trabalang|huehue+|ashua\w*|ksks+|jsjs+|asdf\w*|qwert\w*|zxcv\w*)\b/iu;

function detectPlayfulNonsense(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 48) return false;
  if (clean.includes('?') || /https?:\/\/|\d/i.test(clean)) return false;
  if (SENSITIVE_OR_SAD_RE.test(clean)) return false;
  const words = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  if (PLAYFUL_NONSENSE_WORDS_RE.test(clean)) return true;
  // Detect short invented gibberish / keyboard mash (e.g. "asdjkl", "buebue", "abuebe", "fghjkl")
  if (words.length <= 2) {
    const joined = words.join('');
    if (joined.length >= 4 && joined.length <= 16) {
      if (/[bcdfghjklmnpqrstvwxyz]{4,}/i.test(joined)) return true;
      if (/(..)\1{2,}/i.test(joined)) return true;
      if (/^[a-z]{4,12}$/.test(joined) && /(?:ueb|bue|uab|eub|iub|oub|zaz|kek|lel|wub|blb|brb|guh|bleh|meh|pff)/i.test(joined)) {
        return true;
      }
    }
  }
  return false;
}

const HUMOR_OR_PLAYFUL_RE =
  /(?:(?:k{3,}|(?:ha){2,}|(?:he){2,}|(?:rs){2,}|(?:hue){2,}|(?:hua){2,}|lmao+|lmfao+|😂|🤣|😹|😜|😝|🤪|🤡|💀|🔥\s*piada)|\b(?:piada|piadas|trocadilho|charada|meme|memes|zueira|zoeira|zuando|zoando|zoar|zoei|troll|trollei|trolei|trollagem|pegadinha|mico|vergonha\s+alheia|engra[çc]ad[oa]|me\s+faz\s+rir|bora\s+rir|morri\s+de\s+rir|chorei\s+de\s+rir|n[aã]o\s+tankei|intank[aá]vel|quebrei\s+rindo|rindo\s+muito|t[oô]\s+rindo|racho|rachando|stand[\s-]?up|brincadeira|brincando|t[oô]\s+de\s+brincadeira|s[oó]\s+gastando|gasta[çc][aã]o|aloprou|aloprando|mitou|perdeu\s+tudo|sem\s+condi[çc][oõ]es|pelo\s+amor\s+de\s+deus|n[aã]o\s+acredito\s+nisso)\b)/iu;

const SENSITIVE_OR_SAD_RE =
  /\b(?:morreu|faleceu|falecimento|luto|vel[oó]rio|enterro|suic[ií]dio|me\s+matar|depress[aã]o|ansiedade\s+severa|crise\s+de\s+p[aâ]nico|acidente\s+grave|c[aâ]ncer|hospitalizad|demitid[oa]|terminei\s+o\s+namoro|tra[ií]d[oa]|emerg[eê]ncia|socorro\s+real|preciso\s+de\s+ajuda\s+s[eé]ria)\b/iu;

function detectHumorOrPlayfulIntent(text: string): boolean {
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (SENSITIVE_OR_SAD_RE.test(clean)) return false;
  return HUMOR_OR_PLAYFUL_RE.test(clean) || detectPlayfulNonsense(clean);
}

function isSensitiveOrSadTopic(text: string): boolean {
  return SENSITIVE_OR_SAD_RE.test(String(text || ''));
}

function getUserTimeOfDayPeriod(
  referenceDate: Date,
  timeZone?: string,
  formattedClientTime?: string
): 'madrugada' | 'manha' | 'tarde' | 'noite' {
  let hour: number | null = null;
  if (timeZone) {
    try {
      const hourStr = new Intl.DateTimeFormat('en-US', {
        hour: '2-digit',
        hour12: false,
        timeZone,
      }).format(referenceDate);
      const parsed = parseInt(hourStr, 10);
      if (Number.isFinite(parsed)) hour = parsed % 24;
    } catch {}
  }
  if (hour === null && formattedClientTime) {
    const m = formattedClientTime.match(/\b(\d{1,2}):\d{2}/);
    if (m) {
      const parsed = parseInt(m[1], 10);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 23) hour = parsed;
    }
  }
  if (hour === null) hour = referenceDate.getHours();
  if (hour >= 5 && hour < 12) return 'manha';
  if (hour >= 12 && hour < 18) return 'tarde';
  if (hour >= 18 && hour < 23) return 'noite';
  return 'madrugada';
}

function buildConciseTopic(query: string, maxChars = 25): string {
  const noUrls = query.replace(/https?:\/\/\S+/gi, ' ').trim();
  const terms = extractSearchTerms(noUrls)
    .replace(
      /^(?:(?:oi+|ol[aá]+|eae|e\s+a[ií]|tudo\s+(?:bem|bom)|td\s+bem|como\s+vai|bom\s+dia|boa\s+tarde|boa\s+noite|salve|opa|nexus)(?![\p{L}\p{N}_])[\s,!:.-]*)+/iu,
      ''
    )
    .trim();
  return fitWordsToLimit(terms || noUrls, maxChars);
}

function fitTitleCleanly(text: string, maxChars = 48): string {
  const clean = text.replace(/\s+/g, ' ').replace(/[.…,:;!-]+$/, '').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  let cut = fitWordsToLimit(clean, maxChars);
  const danglingRegex =
    /\s+(?:a|o|as|os|e|ou|de|da|do|das|dos|em|na|no|nas|nos|para|pra|pro|por|pelo|pela|com|sem|que|como|se|ao|aos|à|às|um|uma|uns|umas|vezes|mais|muito)$/i;
  while (danglingRegex.test(cut) && cut.includes(' ')) {
    cut = cut.replace(danglingRegex, '').trim();
  }
  return cut.replace(/[.…,:;!-]+$/, '').trim();
}

function fitTitleMaxWords(text: string, maxWords = 4, maxChars = 44): string {
  const clean = text.replace(/\s+/g, ' ').replace(/[.…,:;!-]+$/, '').trim();
  if (!clean) return '';
  const hasQuestionMark = clean.endsWith('?');
  const words = clean.split(' ').filter(Boolean);
  let cut = words.length <= maxWords ? clean : words.slice(0, maxWords).join(' ');
  cut = fitTitleCleanly(cut, maxChars);
  const danglingRegex =
    /\s+(?:a|o|as|os|e|ou|de|da|do|das|dos|em|na|no|nas|nos|para|pra|pro|por|pelo|pela|com|sem|que|como|se|ao|aos|à|às|um|uma|uns|umas)$/i;
  while (danglingRegex.test(cut) && cut.includes(' ')) {
    cut = cut.replace(danglingRegex, '').trim();
  }
  if (hasQuestionMark && words.length <= maxWords && !cut.endsWith('?')) {
    cut = `${cut}?`;
  }
  return cut;
}

function isTrivialTitleMessage(text: string): boolean {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return true;
  if (isGreetingOnlyMessage(clean)) return true;
  if (/^Mensagem de [áa]udio(?:\s+enviada|\s+\(sem fala detectada\))?$/i.test(clean)) return true;
  const stripped = clean
    .replace(
      /\b(?:obrigad[oa]s?|valeu|vlw|ok(?:ay)?|blz|beleza|entendi|entendido|certo|perfeito|show|top|legal|massa|dahora|sim|n[aã]o|t[aá]\s+bom|ta\s+bom|pode\s+crer|pdc|fechou|tmj|flw|tchau|at[eé]\s+mais|at[eé]\s+logo|de\s+nada|imagina)\b/giu,
      ' '
    )
    .replace(GREETING_WORDS_RE, ' ')
    .replace(/[\s!?.,:;~"'()-]+/g, '')
    .trim();
  return stripped.length < 3;
}

function buildConciseFallbackTitle(messages: Array<{ role?: string; content?: string }>): string {
  const cleanedUser = [...messages]
    .reverse()
    .filter((m) => m?.role === 'user')
    .map((m) => String(m?.content || '').replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const meaningful = [...messages]
    .reverse()
    .map((m) => String(m?.content || '').replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const nonTrivialUsers = cleanedUser.filter((t) => t.length > 2 && !isTrivialTitleMessage(t));
  const picked = nonTrivialUsers[0] || meaningful.find((t) => t.length > 2 && !isTrivialTitleMessage(t)) || 'Nova conversa';
  let base = picked
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[`*_#>"'«»?]/g, ' ')
    .replace(
      /^(?:(?:oi+|ol[aá]+|eae|e\s*a[ií]|tudo\s+(?:bem|bom)|td\s+bem|como\s+vai|bom\s+dia|boa\s+tarde|boa\s+noite|salve|opa|gearon|nexus|por\s+favor|pfv|ei|agora|ent[aã]o)(?![\p{L}\p{N}_])[\s,!:.-]*)+/iu,
      ''
    )
    .replace(
      /^(?:me\s+(?:diz|diga|fala|fale|explica|explique|conta|conte|ajuda\s+com|ajuda\s+a|mostra|mostre|d[aá]|passa|resume|resuma)|pode\s+(?:me\s+)?(?:dizer|falar|explicar|buscar|pesquisar|ver|ajudar\s+com)|quero\s+(?:saber|entender|ver|aprender|fazer)\s*(?:sobre|como)?|busca(?:r)?\s+(?:sobre|por|na\s+internet)?|pesquisa(?:r)?\s+(?:sobre|por|na\s+internet)?|o\s+que\s+(?:[eé]|eh|s[aã]o|significa)|quais\s+(?:s[aã]o|foram)|qual\s+(?:[eé]|o|a)|quanto\s+(?:[eé]|custa|t[aá]|vale)|como\s+(?:est[aá]|t[aá]|fazer|funciona|resolver|criar|evitar)|por\s*qu[eê]|quem\s+(?:[eé]|foi)|onde\s+(?:fica|est[aá]))\b[\s,?:.-]*/iu,
      ''
    )
    .replace(/\s+/g, ' ')
    .replace(/[.…,:;!?\-]+$/g, '')
    .trim();

  if (!base || base.length < 2) {
    base = picked.replace(/[?!.,;:]+/g, ' ').trim() || 'Nova conversa';
  }
  const capitalized = base.charAt(0).toUpperCase() + base.slice(1);
  return fitTitleMaxWords(capitalized, 4, 38).replace(/\?+$/g, '').trim() || 'Nova conversa';
}

type ResearchDepth = 'fast' | 'standard_search' | 'deep';

function sanitizeExternalText(input: string, maxLen = 220): string {
  return decodeBasicEntities(input)
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/[[\]<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isSafeHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || !parsed.hostname) return false;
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

async function fetchReadablePageExcerpt(rawUrl: string, timeoutMs = 1100): Promise<string> {
  if (!isSafeHttpsUrl(rawUrl)) return '';
  try {
    const res = await fetch(rawUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GearOn-Research/1.0)',
        Accept: 'text/html,application/xhtml+xml;q=0.9',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return '';
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/html') && !ct.includes('text/plain')) return '';
    const rawHtml = (await res.text()).slice(0, 140_000);
    const cleaned = decodeBasicEntities(
      rawHtml
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<(?:nav|header|footer|aside|noscript|svg|form)[\s\S]*?<\/(?:nav|header|footer|aside|noscript|svg|form)>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 120) return '';
    return cleaned.slice(0, 650);
  } catch {
    return '';
  }
}

function decodeBasicEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSimpleCasualMessage(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed || trimmed.length > 72) return false;
  if (/https?:\/\/\S+/i.test(trimmed)) return false;

  // Reject if it contains explicit factual/search/visual/product/action/code/time/weather/location/memory-lookup intent
  if (
    isVisualLookupQuery(trimmed) ||
    /\b(pesquis[ae]|busqu[ae]|procur[ae]|explique|como\s+(?:fazer|funciona|criar|usar|resolver|instalar|calcular|saber|[eé]\s+(?:o|a|que))|por\s*qu[eê]|qual|quais|quem|quando|onde|quanto\s+(?:custa|vale|[eé])|clima|tempo|previs[aã]o|not[ií]cias?|c[oó]digo|erro|bug|tabela|resumo|compare|analise|d[oó]lar|bitcoin|horas?|data|que dia|me ajude com|fa[çc]a|crie|escreva|traduza|calcule|lembr[aeo]|conversa|falamos|conversamos|assunto)\b/i.test(
      trimmed
    )
  ) {
    return false;
  }

  const normalized = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[!?.,:;~"'()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return false;

  // Pure emoji reactions (😂, 🤣, 🔥, etc.) or playful nonsense sounds ("Abuebe", "Xablau", etc.)
  if (/^[\p{Extended_Pictographic}\s]+$/u.test(trimmed)) return true;
  if (detectPlayfulNonsense(trimmed)) return true;

  // Pure greetings, farewells, reactions, acknowledgements, laughs, stretched expressive PT-BR slang
  const casualPatterns =
    /^(oi+|ola+|e ai+|eae+|opa+|opaa+|salve+|boa+|fala+|fala tu|fala comigo|fala ai+|coe+|qual foi|bom dia+|boa tarde+|boa noite+|tudo bem|tudo bom|tudo certo|tudo tranquilo|td bem|td certo|td tranquilo|como vai|como voce esta|como voce ta|como vc ta|como vc esta|beleza|blz+|suave+|de boa|sussa|firmeza|tranquilo|show+|top+|massa+|legal|muito legal|que legal|bacana|daora|da hora|brabo+|braba+|zika|sinistro|insano|incrivel|perfeito|otimo|maravilha|excelente|entendi|saquei|tlgd|ta ligado|pprt|papo reto|pdc|pode cre|boto fe|fechou|demoro+|partiu+|bora+|ah sim|sim|nao|ok+|okay|certo|combinado|valeu+|vlw+|obrigad[oa]|brigad[oa]|muito obrigad[oa]|agradecid[oa]|tmj+|tamo junto|e nois|nois|ha(?:ha)+|he(?:he)+|k{2,}|ka(?:ka)+|rs(?:rs)+|hue(?:hue)+|hua(?:hua)+|ashua\w*|slk+|seloko|mds+|vish+|vixe+|caraca+|eita+|tchau+|ate logo|ate mais|flw+|falou+|bom trabalho|gostei|amei|adorei)(\s+(gearon|nexus|ai|ia|amigo|amiga|cara|mano+|maninho|vei+|vey+|parca+|meu|minha|parceiro|parceira|chapa|cria|bro+|irmao+|bicho|migo|miga|pessoal|hoje|agora|demais|mesmo|sim|nao|aqui|por aqui|com voce|voce|vc|tudo bem|tudo certo|tudo tranquilo|td bem|suave|de boa|firmeza|tmj|vlw|blz|pprt|como vai|como voce esta|como voce ta|como vc ta|k{2,}|ha(?:ha)+|rs(?:rs)+))*\s*$/i;

  if (casualPatterns.test(normalized)) return true;

  // Ultra-short 1–3 word conversational expressions without question marks
  const wordCount = normalized.split(' ').filter(Boolean).length;
  if (wordCount <= 3 && !trimmed.includes('?') && !/\d/.test(normalized)) {
    return true;
  }

  return false;
}

// Playful PT-BR teasing/nickname/vocative tokens allowed inside isolated greetings (NOT real questions or hate speech)
const GREETING_PLAYFUL_BANTER_TOKENS_RE =
  /^(?:peid[aã]o|peidao|desgra[çc]ad[oa]|desgracad[oa]|disgra[çc]a|desgra[çc]a|safad[oa]|vagabund[oa]|arrombad[oa]|lazarent[oa]|miser[aá]vel|miseravel|malandr[oa]|paspalho|boc[oó]|boco|ot[aá]ri[oa]|otari[oa]|idiota|babaca|bosta|merda|corno|viad[oa]|viadinho|porra|caralho|cacete|cuz[aã]o|cuzao|cabac[oa]|fela|calabreso|sumid[oa]|bob[oa]|chato|lerd[oa]|feio|doid[oa]|maluco|maluca|puto|puta|burro|tonto|tonta|ze\s*ruela|man[eé]|mane|z[eé]|pilantra|fominha|preguic[oa]s[oa]|morf[eé]tic[oa]|feios[oa]|nojent[oa]|piranh[oa]|peste|praga|diab[oa]|monstr[oa]|fera|lenda)$/i;

const GREETING_TAIL_VOCATIVES_RE =
  /^(?:gearon|nexus|ai|ia|meu|minha|seu|sua|parceiro|parceira|amigo|amiga|cara|mano+|maninho|vei+|vey+|parca+|bro+|irmao+|bicho|chapa|cria|migo|miga|pessoal|rapaz|moco|moca|garoto|garota|menino|menina|lenda|monstro|fera|mito|brab[oa]|zika|chefe|patrao|campeao|consagrado|nobre|rei|rainha|truta|compadre|cumpadi|bebe|bb|querido|querida|fofo|fofa|lind[oa]|bonit[oa]|velho|velha|mlk|mulek[eo]|muleque|dog|cabra|pai|mae|tio|tia|fi|fia|hoje|agora|ae|aqui|por|com|vc|voce|ce|tu|e|de|boa|tudo|td|bem|bom|certo|tranquilo|joia|otimo|suave|sussa|blz|beleza|firmeza|tmj|vlw|ne|hein|pow|po|ow|oe|sumido|sumida|k{2,}|ha(?:ha)+|he(?:he)+|rs(?:rs)+|hue(?:hue)+|hua(?:hua)+)$/i;

const GREETING_REAL_INTENT_BLOCK_RE =
  /\b(pesquis[ae]|busqu[ae]|procur[ae]|expli(?:que|ca)|ajude|ajuda|d[uú]vida|problema|erro|bug|c[oó]digo|tabela|resum[ao]|compar[ae]|analis[ae]|clima|tempo|previs[aã]o|not[ií]cias?|d[oó]lar|euro|bitcoin|horas?|data|que\s+dia|fa[çc]a|faz(?:er)?|cri[ae]|escrev[ae]|traduz[ae]|calcul[ae]|lembr[aeo]|conversa|falamos|conversamos|assunto|sobre|quanto|quando|onde|quem|qual|quais|por\s*qu[eê]|porque|o\s+que|significa|defini[cç][aã]o|define|mostr[ae]|cont[ae]|pdf|arquivo|imagem|foto|receita|hist[oó]ria|teoria|relatividade|poder(?:es)?|anime|filme|jogo|pre[çc]o|valor|lista|dica|aula|prova|trabalho|dns|sql|api|react|python|javascript|typescript|caf[eé]|pok[eé]mon)\b/i;

const GREETING_OPENER_RE =
  /^(?:(?:oi+|ola+|e\s+ai+|eae+|ea[ií]+|opa+|aoba+|a[oô]ba+|salve+|boa+|fala+|fala\s+tu|fala\s+comigo|fala\s+ai+|coe+|qual\s+foi|bom\s+dia+|boa\s+tarde+|boa\s+noite+|tudo\s+(?:bem|bom|certo|tranquilo|joia|otimo|na\s+paz)|td\s+(?:bem|certo|tranquilo)|como\s+(?:vai|voce\s+esta|voce\s+ta|vc\s+ta|vc\s+esta|ce\s+ta|ta\s+indo|estamos|anda|ta)|beleza|blz+|suave+|de\s+boa|tranquilo|k{2,}|ha(?:ha)+|rs(?:rs)+)\b\s*)+/i;

// Strip harmless trailing check-ins before testing if a playful greeting has any real question
const GREETING_TRAILING_CHECKIN_RE =
  /\b(?:tudo\s+(?:bem|bom|certo|tranquilo|joia|otimo|suave|na\s+paz)|td\s+(?:bem|bom|certo|tranquilo)|como\s+(?:vai|voce\s+esta|voce\s+ta|vc\s+ta|vc\s+esta|ce\s+ta|ta\s+indo|estamos|anda|ta)|beleza|blz+|suave+|de\s+boa|firmeza|tranquilo)\b/gi;

// Strict zero-latency intent priority check executed BEFORE search, memory lookup, or prompt assembly
function classifyMessageIntentPriority(rawText: string): {
  isIsolatedGreeting: boolean;
  hasPlayfulBanter: boolean;
  hasGreetingPrefix: boolean;
  explicitContinuation: boolean;
} {
  const clean = String(rawText || '').trim();
  if (!clean) {
    return { isIsolatedGreeting: false, hasPlayfulBanter: false, hasGreetingPrefix: false, explicitContinuation: false };
  }

  const explicitContinuation =
    /\b(continuando|sobre\s+aquilo|voltando\s+ao\s+assunto|retomando|o\s+que\s+(?:a\s+gente\s+)?(?:falamos|conversamos)|nossa\s+conversa|conversa\s+anterior|outra\s+conversa|como\s+(?:eu\s+)?disse\s+(?:antes|ontem|mais\s+cedo)|daquela\s+vez|ainda\s+sobre|lembr[ae]\s+(?:do|da|de|que|o\s+que))\b/i.test(
      clean
    );

  if (explicitContinuation || /https?:\/\/\S+/i.test(clean) || /\d/.test(clean) || SENSITIVE_OR_SAD_RE.test(clean)) {
    return { isIsolatedGreeting: false, hasPlayfulBanter: false, hasGreetingPrefix: false, explicitContinuation };
  }

  const norm = clean
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[!?.,:;~"'()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!norm) {
    return { isIsolatedGreeting: false, hasPlayfulBanter: false, hasGreetingPrefix: false, explicitContinuation: false };
  }

  // Match strict greeting opener first (also handles "Aoba!", "Como vai?", "E aí seu desgraçado, tudo bem?")
  const greetingOpenerMatch = norm.match(GREETING_OPENER_RE);

  let isIsolatedGreeting = false;
  let hasPlayfulBanter = false;

  if (greetingOpenerMatch) {
    const tail = norm.slice(greetingOpenerMatch[0].length).trim();
    if (!tail) {
      isIsolatedGreeting = true;
    } else {
      const tailWithoutCheckin = tail.replace(GREETING_TRAILING_CHECKIN_RE, ' ').replace(/\s+/g, ' ').trim();
      const tailTokens = tail.split(/\s+/).filter(Boolean);
      const nonCheckinTokens = tailWithoutCheckin ? tailWithoutCheckin.split(/\s+/).filter(Boolean) : [];
      const hasBlockedRealIntent = GREETING_REAL_INTENT_BLOCK_RE.test(tailWithoutCheckin || tail);

      // Structural match: greeting opener + short nickname/teasing/vocative phrase (up to 5 words, no real intent/verbs)
      const isDirectVocativeOrBanter =
        tailTokens.length <= 6 &&
        nonCheckinTokens.length <= 4 &&
        tail.length <= 46 &&
        !hasBlockedRealIntent &&
        (!/\b(?:da|do|das|dos|em|no|na|nos|nas|para|pra|pro|que|se|me|te|isso|isto|aquilo|esse|essa|este|esta)\b/i.test(tailWithoutCheckin));

      const allKnownTail =
        tailTokens.length <= 6 &&
        tail.length <= 46 &&
        !hasBlockedRealIntent &&
        tailTokens.every((t) => GREETING_TAIL_VOCATIVES_RE.test(t) || GREETING_PLAYFUL_BANTER_TOKENS_RE.test(t));

      if (allKnownTail || (isDirectVocativeOrBanter && !/\b(?:voce\s+e|vc\s+e|e\s+um|e\s+uma|sabe|pode|consegue|quero|preciso|gosto|odeio|amo|tenho|estou|to|ta)\b/i.test(tailWithoutCheckin))) {
        hasPlayfulBanter = nonCheckinTokens.some(
          (t) =>
            GREETING_PLAYFUL_BANTER_TOKENS_RE.test(t) ||
            (!GREETING_TAIL_VOCATIVES_RE.test(t) && t.length >= 3)
        );
        // If there is a "?" inside a greeting, allow it whenever the tail is purely check-in + vocative/banter (e.g. "E aí seu desgraçado, tudo bem?")
        const onlyCheckinOrExclamation =
          !clean.includes('?') ||
          tailWithoutCheckin.length < tail.length ||
          nonCheckinTokens.every((t) => GREETING_TAIL_VOCATIVES_RE.test(t));
        isIsolatedGreeting = onlyCheckinOrExclamation;
      }
    }
  }

  // Fallback for casual playful vocative-first check-ins like "Meu parceiro, tudo tranquilo?"
  if (!isIsolatedGreeting && !GREETING_REAL_INTENT_BLOCK_RE.test(norm)) {
    const classicIsolatedRe =
      /^(?:(?:oi+|ola+|e\s+ai+|eae+|opa+|aoba+|salve+|boa+|fala+|fala\s+tu|fala\s+comigo|fala\s+ai+|coe+|qual\s+foi|bom\s+dia+|boa\s+tarde+|boa\s+noite+|tudo\s+(?:bem|bom|certo|tranquilo|joia|otimo)|td\s+(?:bem|certo|tranquilo)|como\s+(?:vai|voce\s+esta|voce\s+ta|vc\s+ta|vc\s+esta|ta\s+indo|estamos)|beleza|blz+|suave+|de\s+boa|tranquilo|k{2,}|ha(?:ha)+|rs(?:rs)+)\b\s*)+(?:\s*(?:gearon|nexus|ai|ia|meu|minha|parceiro|parceira|amigo|amiga|cara|mano+|vei+|parca+|bro+|irmao+|bicho|hoje|por\s+ai|com\s+voce|com\s+vc))*\s*$/i;
    if (classicIsolatedRe.test(norm)) {
      isIsolatedGreeting = true;
    }
  }

  // Check if message opens with a greeting followed by a real question/request (e.g. "Fala, GearOn! Quais são os poderes do Ichigo?")
  const greetingPrefixRe =
    /^(?:oi+|ol[aá]+|e\s*a[ií]+|eae+|opa+|aoba+|salve+|fala+|bom\s+dia+|boa\s+tarde+|boa\s+noite+|tudo\s+(?:bem|certo|tranquilo))\b(?:[\s,!:.-]+(?:gearon|nexus|meu\s+parceiro|parceiro|amigo|mano|cara|ia|ai))?[\s,!:.-]+(.{6,})/iu;
  const prefixMatch = !isIsolatedGreeting ? clean.match(greetingPrefixRe) : null;
  const hasGreetingPrefix = Boolean(prefixMatch && prefixMatch[1] && !isGreetingOnlyMessage(prefixMatch[1]));

  return { isIsolatedGreeting, hasPlayfulBanter, hasGreetingPrefix, explicitContinuation };
}

function classifyQueryDepth(
  query: string,
  useSearch: boolean,
  referenceDate?: Date,
  precomputedFreshness?: ReturnType<typeof analyzeFreshnessAndTemporalIntent>
): ResearchDepth {
  const trimmed = query.trim();
  const freshness =
    precomputedFreshness || analyzeFreshnessAndTemporalIntent(trimmed, { referenceDate, useSearch });

  // Simple greetings, reactions & casual chitchat NEVER trigger search unless they ask for live facts
  if (isSimpleCasualMessage(trimmed) && !freshness.needsSearch) {
    return 'fast';
  }

  // Deep exhaustive research ONLY for explicitly deep, complex or multi-faceted analytical requests
  const explicitDeepRegex =
    /\b(pesquis[ae]\s+(?:a\s+fundo|avan[çc]ad[ao]|complet[ao]|detalhad[ao]|exaustiv[ao])|aprofunde|estudo\s+cient[ií]fico|artigo\s+cient[ií]fico|paper|estado\s+da\s+arte|arquitetura\s+completa|compara[çc][aã]o\s+(?:detalhada|completa|profunda)|an[aá]lise\s+(?:profunda|completa|detalhada)|tudo\s+sobre|refer[êe]ncias\s+acad[êe]micas|fontes\s+cient[ií]ficas|relat[oó]rio\s+completo|dossi[eê])\b/i;

  if (explicitDeepRegex.test(trimmed)) {
    return 'deep';
  }

  // Questions specifically about GearOn / NexusBye / NEXUS AI / developers answer instantaneously without web search unless user explicitly asks to search Google/social
  if (
    /\b(gearon|gear\s*on|nexusbye|nexus\s*ai|desenvolvedores|quem\s+(?:te\s+|lhe\s+)?criou|quem\s+(?:te\s+|lhe\s+)?desenvolveu|quem\s+(?:criou|fundou)\s+a\s+nexusbye)\b/i.test(
      trimmed
    ) &&
    !/\b(pesquis|no\s+google|redes?\s+sociais|quais\s+redes)\b/i.test(trimmed)
  ) {
    return 'fast';
  }

  // Meta-questions asking which search engine & social networks Nexus accesses answer immediately from accurate capability context
  if (
    /\b(tem\s+acesso\s+ao\s+google|quais\s+redes?\s+sociais|quais\s+fontes\s+(?:voc[eê]|ele)\s+acessa|capacidade\s+de\s+busca)\b/i.test(
      trimmed
    ) &&
    !/\b(not[ií]cias?|acontecendo|novidades|pesquise\s+sobre)\b/i.test(trimmed)
  ) {
    return 'fast';
  }

  const hasUrl = /https?:\/\/\S+/i.test(trimmed);
  const explicitWebSearchIntent =
    /\b(pesquis[ae]r?|busqu[ae]r?|procur[ae]r?|encontr[ae]r?|investigu[ae]|varr[ae])\b|\b(na internet|no google|nas redes sociais|fontes|refer[êe]ncias|links)\b/i.test(
      trimmed
    );
  const socialPlatforms =
    /\b(instagram|tiktok|youtube|youtu\.be|twitter|x\.com|bluesky|bsky|reddit|linkedin|facebook|threads|twitch|mastodon|lemmy|hacker\s*news|redes?\s+sociais?|rede\s+social|trending|tend[êe]ncias|viral|em\s+alta)\b/i.test(
      trimmed
    );

  // Trigger real-time search for URLs, explicit searches, centralized freshness signals, social trends, or live Search-toggle queries
  // (Timeless biographical/conceptual questions like "Quem é Albert Einstein?" answer directly without searching!)
  const needsLiveLookup =
    hasUrl ||
    explicitWebSearchIntent ||
    freshness.needsSearch ||
    socialPlatforms ||
    (useSearch &&
      /\b(quem\s+(?:ganhou|venceu|assumiu|lidera)|o\s+que\s+aconteceu|novidades|atualiza[çc][aã]o|vers[aã]o\s+atual|lan[çc]ou|pre[çc]o|valor\s+atual|cota[çc][aã]o|bilheteria|placar)\b/i.test(
        trimmed
      ));

  if (needsLiveLookup) {
    // Deep research for complex multi-part analytical queries or multi-source contradiction checks
    const isComplexAnalytical =
      trimmed.length >= 90 &&
      /\b(compare|compara[çc][aã]o|analise|an[aá]lise|detalhe|relat[oó]rio|aprofunde|impactos?|diferen[çc]as|pr[oó]s\s+e\s+contras|cen[aá]rio|como\s+funciona\s+detalhadamente|arquitetura|tend[êe]ncias\s+e)\b/i.test(
        trimmed
      );
    if ((useSearch && isComplexAnalytical) || (freshness.contradictionCheck && freshness.temporalScope === 'mixed' && trimmed.length >= 65)) {
      return 'deep';
    }
    return 'standard_search';
  }

  // Simple math, coding, rewriting, timeless concepts, opinions and casual chats answer fast without searching
  return 'fast';
}

function scoreSourceAuthority(uri: string): number {
  try {
    const host = new URL(uri).hostname.replace(/^www\./i, '').toLowerCase();
    if (/\.gov(\.[a-z]{2})?$|\.edu(\.[a-z]{2})?$|\.mil$/i.test(host)) return 3;
    if (
      /(?:^|\.)(?:arxiv\.org|openalex\.org|crossref\.org|doi\.org|semanticscholar\.org|pubmed\.ncbi\.nlm\.nih\.gov|nature\.com|science\.org|nasa\.gov|esa\.int|who\.int|bcb\.gov\.br|ibge\.gov\.br)$/i.test(
        host
      )
    ) {
      return 2.9;
    }
    if (
      /(?:^|\.)(?:rottentomatoes\.com|metacritic\.com|imdb\.com|themoviedb\.org|tvmaze\.com|itunes\.apple\.com|myanimelist\.net|anilist\.co|crunchyroll\.com|store\.steampowered\.com|steampowered\.com|epicgames\.com|riotgames\.com|blizzard\.com|capcom\.com|fromsoftware\.jp|bandainamcoent\.com|wikidata\.org|reuters\.com|apnews\.com|bbc\.com|bbc\.co\.uk|g1\.globo\.com|uol\.com\.br|folha\.uol\.com\.br|estadao\.com\.br|sony\.com|playstation\.com|microsoft\.com|xbox\.com|apple\.com|nintendo\.com|rockstargames\.com|openai\.com|anthropic\.com|deepmind\.google|developer\.mozilla\.org|fifa\.com|cbf\.com\.br|buscape\.com\.br|zoom\.com\.br)$/i.test(
        host
      )
    ) {
      return 2.6;
    }
    if (
      /(?:^|\.)(?:wikipedia\.org|valor\.globo\.com|cnnbrasil\.com\.br|oglobo\.globo\.com|exame\.com|tecmundo\.com\.br|techtudo\.com\.br|olhardigital\.com\.br|canaltech\.com\.br|omelete\.com\.br|jovemnerd\.com\.br|adorocinema\.com|ign\.com|br\.ign\.com|eurogamer\.net|eurogamer\.pt|polygon\.com|kotaku\.com|theenemy\.com\.br|voxel\.com\.br|meups\.com\.br|animenewsnetwork\.com|intoxianime\.com|variety\.com|hollywoodreporter\.com|deadline\.com|theverge\.com|techcrunch\.com|bloomberg\.com|ft\.com|espn\.com\.br|espn\.com|ge\.globo\.com|lance\.com\.br)$/i.test(
        host
      )
    ) {
      return 2.1;
    }
  } catch {}
  return 1;
}

function selectTopImportantSources(
  groundingChunks: any[],
  preFetchedSources: Array<{ title: string; uri: string }>,
  maxCount: number,
  relevanceQuery = ''
): Array<{ title: string; uri: string }> {
  const queryTokens = normalizeForSearchCompare(relevanceQuery)
    .split(' ')
    .filter((w) => w.length >= 3 && !/^(para|como|qual|quais|hoje|agora|brasil|mundo|preco|valor|cotacao|noticias?|analise|comparativo|melhor|20\d{2})$/i.test(w));

  const scoreCandidate = (title: string, uri: string, isGrounding: boolean): number => {
    const auth = scoreSourceAuthority(uri);
    let score = isGrounding ? 3.5 + auth * 0.65 : auth;

    // Reward direct keyword overlap between adapted query and title/URL
    if (queryTokens.length > 0) {
      const haystack = normalizeForSearchCompare(`${title} ${uri}`);
      let hits = 0;
      for (const tok of queryTokens) {
        if (haystack.includes(tok)) hits++;
      }
      score += (hits / queryTokens.length) * 3.0;
    }

    // Prefer specific deep articles/pages over bare domain homepages
    try {
      const parsed = new URL(uri);
      const pathClean = parsed.pathname.replace(/\/+$/, '');
      if (!pathClean || pathClean.length < 3) {
        score -= 0.65;
      } else if (pathClean.split('/').filter(Boolean).length >= 2 || pathClean.length >= 16) {
        score += 0.45;
      }
    } catch {}

    // Prefer clean descriptive titles over raw URLs
    if (title && title.trim() !== uri.trim() && title.trim().length >= 8) {
      score += 0.25;
    }

    return score;
  };

  const candidates: Array<{ title: string; uri: string; priority: number }> = [];

  for (const chunk of groundingChunks) {
    if (chunk?.web?.uri) {
      const title = chunk.web.title || chunk.web.uri;
      candidates.push({
        title,
        uri: chunk.web.uri,
        priority: scoreCandidate(title, chunk.web.uri, true),
      });
    }
  }

  for (const src of preFetchedSources) {
    if (src?.uri) {
      const title = src.title || src.uri;
      candidates.push({
        title,
        uri: src.uri,
        priority: scoreCandidate(title, src.uri, false),
      });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);

  const seenUris = new Set<string>();
  const seenHosts = new Set<string>();
  const selected: Array<{ title: string; uri: string }> = [];

  for (const item of candidates) {
    if (selected.length >= maxCount) break;
    const cleanUri = item.uri.trim();
    if (!cleanUri || seenUris.has(cleanUri)) continue;

    let hostKey = '';
    try {
      const parsed = new URL(cleanUri);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      // Redirect aggregators share one host, so deduplicate those by URI instead of host
      if (host !== 'vertexaisearch.cloud.google.com' && host !== 'news.google.com') {
        const hostParts = host.split('.');
        if (hostParts.length >= 3 && /(?:com|org|net|gov|edu)\.br$/i.test(host)) {
          hostKey = hostParts.slice(-3).join('.');
        } else if (hostParts.length >= 3 && /^(?:noticias|mais|economia|esporte|g1|oglobo|valor|m|mobile|blog)\./i.test(host)) {
          hostKey = hostParts.slice(-2).join('.');
        } else {
          hostKey = host;
        }
      }
    } catch {}

    if (hostKey && seenHosts.has(hostKey)) {
      continue;
    }

    seenUris.add(cleanUri);
    if (hostKey) seenHosts.add(hostKey);
    selected.push({ title: item.title, uri: cleanUri });
  }

  return selected;
}

type VisualSearchItem = {
  title: string;
  price?: string;
  imageUrl: string;
  pageUrl: string;
  source?: string;
};

type SearchSweepResult = {
  context: string;
  sources: Array<{ title: string; uri: string }>;
  visualItems?: VisualSearchItem[];
  adaptedQuery?: string;
};
type SearchLookupResult = SearchSweepResult & { cacheHit: boolean; dedupHit: boolean };

function isPriceOrProductQuery(q: string): boolean {
  return /\b(quanto\s+custa|pre[cç]o|valor|valores|quanto\s+t[aá]|quanto\s+sai|quanto\s+vale|onde\s+comprar|comprar|barato|caro|custo|or[cç]amento|faixa\s+de\s+pre[cç]o|m[eé]dia\s+de\s+pre[cç]o|promo[cç][aã]o|oferta)\b/i.test(
    q
  );
}

function isVisualLookupQuery(q: string): boolean {
  if (isPriceOrProductQuery(q)) return true;
  return /\b(foto|fotos|imagem|imagens|mostr[ae]\s+(?:exemplos?|fotos?|imagens?)|exemplos?\s+d[aeo]|como\s+[eé]\s+(?:um|uma|o|a)|apar[eê]ncia|visual|not[ií]cias?|acontecendo|ao\s+vivo|ultimas|últimas|lan[cç]amento|t[eê]nis|tenis|nike|adidas|puma|vans|new\s+balance|jordan|dunk|air\s+force|sapato|chuteira|jaqueta|camiseta|moletom|blusa|cal[cç]a|short|vestido|bon[eé]|mochila|bolsa|rel[oó]gio|smartwatch|[oó]culos|perfume|carro|moto|bicicleta|bike|celular|smartphone|iphone|samsung|galaxy|xiaomi|motorola|notebook|laptop|macbook|pc|monitor|tv|televis[aã]o|fone|airpods|headset|teclado|mouse|cadeira|console|ps5|playstation|xbox|nintendo|switch|placa\s+de\s+v[ií]deo|gpu|rtx|rx|camera|c[aâ]mera|airfryer|geladeira|fog[aã]o|aspirador)\b/i.test(
    q
  );
}

function isBadImageUrl(url: string): boolean {
  if (!url || !/^https:\/\//i.test(url)) return true;
  const lower = url.toLowerCase();
  if (
    lower.startsWith('data:') ||
    /\.(?:svg|ico|gif)(?:\?|$)/i.test(lower) ||
    /(?:favicon|sprite|pixel|tracking|logo[_-]?small|avatar[_-]?default|blank\.|spacer|1x1|doubleclick|googlesyndication)/i.test(
      lower
    )
  ) {
    return true;
  }
  return false;
}

function normalizeImageUrl(raw: string, baseUrl?: string): string {
  const cleaned = decodeBasicEntities(raw || '').trim();
  if (!cleaned) return '';
  try {
    const resolved = baseUrl ? new URL(cleaned, baseUrl).toString() : new URL(cleaned).toString();
    return resolved.startsWith('https://') && !isBadImageUrl(resolved) ? resolved : '';
  } catch {
    return '';
  }
}

function extractBrlPriceFromText(text: string): string | undefined {
  const matches = String(text || '').matchAll(/R\$\s*(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d{2,5}(?:,\d{2})?)/g);
  for (const m of matches) {
    const rawNum = m[1].replace(/\./g, '').replace(',', '.');
    const val = parseFloat(rawNum);
    if (Number.isFinite(val) && val >= 20 && val < 500_000) {
      return `R$ ${val.toLocaleString('pt-BR', {
        minimumFractionDigits: m[1].includes(',') ? 2 : 0,
        maximumFractionDigits: 2,
      })}`;
    }
  }
  return undefined;
}

function extractSourceLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isLiveEventsOrNewsQuery(q: string): boolean {
  return /\b(hoje|agora|ao\s+vivo|acontecendo|not[ií]cias?|manchetes?|brasil|mundo|ultimas|últimas|novidades|tempo\s+real|atualmente|semana|trending|em\s+alta|economia|pol[ií]tica|esporte|futebol)\b/i.test(
    q
  );
}

const searchContextCache = new Map<
  string,
  { expiresAt: number; staleUntil: number; result: SearchSweepResult }
>();
const searchInFlight = new Map<string, Promise<SearchSweepResult>>();

function pruneSearchContextCache(maxEntries = 160) {
  const now = Date.now();
  for (const [k, entry] of searchContextCache.entries()) {
    if (entry.staleUntil <= now) {
      searchContextCache.delete(k);
    }
  }
  while (searchContextCache.size >= maxEntries) {
    const oldestKey = searchContextCache.keys().next().value;
    if (!oldestKey) break;
    searchContextCache.delete(oldestKey);
  }
}

// Parallel sub-query generator for deep research (runs in the same Promise.allSettled race with zero added latency)
function buildDeepSubQueries(rawQuery: string, adaptedTerms: string): string[] {
  const cleanWords = adaptedTerms
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
  if (cleanWords.length < 2) return [];
  const core = cleanWords.slice(0, 5).join(' ');
  const domains = detectUniversalDomains(rawQuery);
  const subs: string[] = [];
  if (/\b(vs|versus|compar|melhor|diferen[çc]a|pr[oó]s\s+e\s+contras)\b/i.test(rawQuery)) {
    subs.push(`${core} comparativo vantagens desvantagens`);
  } else if (domains.includes('games') && /\b(patch|atualiz|season|dlc|nota|lan[çc])/i.test(rawQuery)) {
    subs.push(`${core} patch notes update oficial`);
  } else if (domains.includes('anime_manga')) {
    subs.push(`${core} temporada status myanimelist news`);
  } else if (domains.includes('movies_tv')) {
    subs.push(`${core} critique rating release date`);
  } else if (domains.includes('science_academic')) {
    subs.push(`${core} peer reviewed study 2025 2026`);
  } else if (/\b(avan[çc]o|novidade|atual|recente|202[56]|tend[êe]ncia|futuro|lan[çc]amento)\b/i.test(rawQuery)) {
    subs.push(`${core} latest news 2026`);
  } else {
    subs.push(`${core} análise atual`);
  }
  if (cleanWords.length >= 3) {
    const shorter = cleanWords.slice(0, 3).join(' ');
    if (shorter.toLowerCase() !== adaptedTerms.toLowerCase()) {
      subs.push(shorter);
    }
  }
  return Array.from(new Set(subs.filter((s) => s.toLowerCase() !== adaptedTerms.toLowerCase()))).slice(0, 2);
}

// Lightweight PT->EN + simplified fallback query when the first search sweep returns sparse results
function buildAlternativeSearchQuery(adaptedTerms: string): string {
  const ptToEnMap: Record<string, string> = {
    bateria: 'battery',
    baterias: 'batteries',
    estado: 'state',
    solido: 'solid',
    inteligencia: 'intelligence',
    artificial: 'artificial',
    computacao: 'computing',
    quantica: 'quantum',
    programacao: 'programming',
    seguranca: 'security',
    desempenho: 'performance',
    ciencia: 'science',
    pesquisa: 'research',
    doenca: 'disease',
    tratamento: 'treatment',
    atualizacao: 'update',
    versao: 'version',
    preco: 'price',
    comparativo: 'comparison',
    memoria: 'memory',
  };
  const words = adaptedTerms
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  if (words.length === 0) return '';
  let translatedCount = 0;
  const mapped = words.slice(0, 5).map((w) => {
    if (ptToEnMap[w]) {
      translatedCount += 1;
      return ptToEnMap[w];
    }
    return w;
  });
  if (translatedCount >= 1) return mapped.join(' ');
  return words.slice(0, Math.min(3, words.length)).join(' ');
}

// Lexical relevance scoring so the sharpest, most on-topic snippets rise to the top without boilerplate noise
function scoreSnippetRelevance(snippet: string, meaningfulWords: string[]): number {
  const norm = String(snippet || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  let score = 0;
  if (/^\[(?:anilist|tmdb|igdb|myanimelist\/jikan|steam oficial|tvmaze s[eé]ries|itunes filmes|openalex|arxiv|spaceflight news|cotação|criptomoedas|bolsa|clima|trecho aprofundado)/i.test(snippet)) score += 3.9;
  if (/^\[(?:bbc world|notícia internacional - (?:reuters|ap|associated press|bbc)|hacker news|tavily|brave search|gnews|wikidata|ge esportes|artigo acadêmico crossref|wikipédia pt resumo|wikipedia en full)/i.test(snippet)) score += 3.0;
  if (/^\[(?:google notícias|notícia google\/bing|notícia global|atualiza[çc][aã]o games)/i.test(snippet)) score += 1.8;
  let hits = 0;
  for (const w of meaningfulWords) {
    if (norm.includes(w)) hits += 1;
  }
  if (meaningfulWords.length > 0) {
    score += (hits / meaningfulWords.length) * 5.0;
  }
  const len = snippet.length;
  if (len >= 90 && len <= 750) score += 1.2;
  else if (len < 45) score -= 1.0;
  if (/(?:aceitar cookies|política de privacidade|todos os direitos reservados|clique aqui para assinar)/i.test(norm)) {
    score -= 2.5;
  }
  return score;
}

// Predictive conversation lane based on recent user turns to avoid redundant misrouting
function detectConversationLane(messages: any[]): 'technical' | 'research' | 'casual' | 'general' {
  if (!Array.isArray(messages) || messages.length < 2) return 'general';
  const recentUsers = messages
    .filter((m: any) => m?.role === 'user')
    .slice(-5, -1)
    .map((m: any) => String(m?.content || '').trim())
    .filter(Boolean);
  if (recentUsers.length === 0) return 'general';
  let techCount = 0;
  let researchCount = 0;
  let casualCount = 0;
  for (const txt of recentUsers) {
    if (
      /(?:```|\b(?:c[oó]digo|typescript|javascript|python|sql|react|node\.?js|api|debug|bug|erro|algoritmo|banco\s+de\s+dados|arquitetura|docker|regex|fun[çc][aã]o|classe)\b)/i.test(
        txt
      )
    ) {
      techCount += 1;
    } else if (
      /\b(not[ií]cias?|pesquis[ae]|fontes?|d[oó]lar|cota[çc][aã]o|pre[çc]o|clima|hoje|atual|recente|202[56]|bitcoin)\b/i.test(
        txt
      )
    ) {
      researchCount += 1;
    } else if (txt.length <= 45 || detectHumorOrPlayfulIntent(txt)) {
      casualCount += 1;
    }
  }
  if (techCount >= 2 || (techCount >= 1 && techCount > researchCount && techCount > casualCount)) return 'technical';
  if (researchCount >= 2 || (researchCount >= 1 && researchCount > casualCount)) return 'research';
  if (casualCount >= 2) return 'casual';
  return 'general';
}

// Adaptive Multi-Site Research Engine: SWR cached + in-flight deduplicated, parallel sub-queries & relevance filter
async function fetchMultiSiteSearchContext(
  query: string,
  depth: ResearchDepth,
  referenceDate?: Date,
  options?: { isBackgroundRefresh?: boolean }
): Promise<SearchLookupResult> {
  if (depth === 'fast') return { context: '', sources: [], visualItems: [], cacheHit: false, dedupHit: false };

  const rawWithoutUrls = query.replace(/https?:\/\/\S+/gi, ' ').trim();
  const effectiveDate = referenceDate && !Number.isNaN(referenceDate.getTime()) ? referenceDate : new Date();
  const dateBucket = effectiveDate.toISOString().slice(0, 10);
  const adaptedSearchTerms = buildAdaptedSearchQuery(rawWithoutUrls || query, { referenceDate: effectiveDate });
  const hasNewsSignal = /\b(not[ií]cias?|manchetes?|acontecendo|novidades|rolando)\b/i.test(query);
  const isGenericHeadlineQuery =
    hasNewsSignal &&
    !isPriceOrProductQuery(query) &&
    /^principais\s+not[ií]cias\s+brasil\s+mundo\s+hoje/i.test(adaptedSearchTerms);
  const searchTerms = adaptedSearchTerms;
  if (!searchTerms || searchTerms.length < 2) return { context: '', sources: [], visualItems: [], adaptedQuery: '', cacheHit: false, dedupHit: false };

  const freshness = analyzeFreshnessAndTemporalIntent(query, { referenceDate: effectiveDate });
  const universalDomains = detectUniversalDomains(query);
  const cleanEntityTitle = extractCleanEntityTitle(rawWithoutUrls || query) || searchTerms;
  const wantsAnimeApi = universalDomains.includes('anime_manga');
  const wantsMoviesTvApi = universalDomains.includes('movies_tv');
  const wantsGamesApi = universalDomains.includes('games');
  const wantsScienceApi = universalDomains.includes('science_academic');
  const wantsSportsApi = universalDomains.includes('sports');
  const wantsEntityApi = universalDomains.includes('history_geo') || universalDomains.includes('entities_culture');
  const hasSpecializedApi =
    wantsAnimeApi || wantsMoviesTvApi || wantsGamesApi || wantsScienceApi || wantsSportsApi;

  const isDeep = depth === 'deep';
  const SEARCH_CACHE_STOPWORDS = new Set([
    'de', 'da', 'do', 'das', 'dos', 'em', 'na', 'no', 'nas', 'nos', 'para', 'pra', 'pro', 'por',
    'com', 'sem', 'sobre', 'qual', 'quais', 'quanto', 'quanta', 'como', 'onde', 'quem', 'esta',
    'estao', 'hoje', 'agora', 'atual', 'atualmente', 'diz', 'diga', 'fale', 'me', 'um', 'uma',
    'os', 'as', 'ao', 'aos', 'que', 'brl', 'reais', 'real', 'esta', 'ta', 'ver', 'saber', 'tipo',
  ]);
  const SEARCH_CACHE_SYNONYMS: Record<string, string> = {
    valor: 'preco',
    custa: 'preco',
    custando: 'preco',
    custo: 'preco',
    valores: 'preco',
    precos: 'preco',
    cambio: 'cotacao',
    cotacoes: 'cotacao',
    usd: 'dolar',
    eur: 'euro',
    btc: 'bitcoin',
    manchete: 'noticias',
    manchetes: 'noticias',
    noticia: 'noticias',
    novidade: 'noticias',
    novidades: 'noticias',
    ultimas: 'noticias',
    principais: 'noticias',
    acontecendo: 'noticias',
    analise: 'review',
    avaliacao: 'review',
    comparativo: 'comparacao',
    compare: 'comparacao',
    vs: 'comparacao',
  };
  const normalizedCacheTerms = Array.from(
    new Set(
      searchTerms
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !SEARCH_CACHE_STOPWORDS.has(t))
        .map((t) => SEARCH_CACHE_SYNONYMS[t] || t)
    )
  )
    .sort()
    .join(' ');
  const cacheKey = `${depth}:${dateBucket}:${freshness.volatility}:${normalizedCacheTerms || searchTerms.toLowerCase()}`;
  const cached = searchContextCache.get(cacheKey);
  const nowTs = Date.now();
  if (cached && !options?.isBackgroundRefresh) {
    if (cached.expiresAt > nowTs) {
      searchContextCache.delete(cacheKey);
      searchContextCache.set(cacheKey, cached);
      recordSearchCacheEvent('hit');
      return { ...cached.result, cacheHit: true, dedupHit: false };
    }
    // Stale-while-revalidate: serve recent cached result immediately and refresh silently in background
    if (cached.staleUntil > nowTs) {
      searchContextCache.delete(cacheKey);
      searchContextCache.set(cacheKey, cached);
      recordSearchCacheEvent('hit');
      if (!searchInFlight.has(cacheKey)) {
        void fetchMultiSiteSearchContext(query, depth, effectiveDate, { isBackgroundRefresh: true }).catch(() => {});
      }
      return { ...cached.result, cacheHit: true, dedupHit: false };
    }
  }

  const inFlight = searchInFlight.get(cacheKey);
  if (inFlight && !options?.isBackgroundRefresh) {
    recordSearchCacheEvent('dedup');
    const shared = await inFlight;
    return { ...shared, cacheHit: false, dedupHit: true };
  }

  recordSearchCacheEvent('miss');
  const timeoutMs = isDeep ? 1150 : 850;
  const snippets: string[] = [];
  const sources: Array<{ title: string; uri: string }> = [];
  const visualItems: VisualSearchItem[] = [];
  const wantsNews =
    isLiveEventsOrNewsQuery(query) &&
    (!isPriceOrProductQuery(query) || /\b(not[ií]cias?|manchetes?)\b/i.test(query));
  const wantsFx = /\b(d[oó]lar|usd|euro|eur|libra|gbp|iene|jpy|peso|c[aâ]mbio|cota[cç][aã]o|moeda)\b/i.test(query);
  const wantsCrypto = /\b(bitcoin|btc|ethereum|eth|solana|sol|cripto|crypto|bnb|xrp|doge)\b/i.test(query);
  const wantsStocks = /\b(ibovespa|bvsp|b3|a[cç][oõ]es?|petr4|vale3|itub4|nvda|aapl|tsla|msft|nasdaq|s&p)\b/i.test(query);
  const termWords = searchTerms
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const rssStopWords = new Set([
    'para', 'como', 'qual', 'quais', 'quem', 'onde', 'quando', 'porque', 'sobre',
    'esta', 'este', 'esse', 'essa', 'isso', 'aqui', 'hoje', 'agora', 'ontem',
    'quanto', 'custa', 'valor', 'valores', 'preco', 'precos', 'mais', 'menos',
    'muito', 'muita', 'tudo', 'nada', 'algo', 'coisa', 'uma', 'uns', 'umas',
    'com', 'sem', 'por', 'que', 'dos', 'das', 'nos', 'nas', 'pelo', 'pela',
    'brasil', 'mundo', 'noticia', 'noticias', 'ultimas', 'ultimo', 'ultima', 'acontecendo', 'novidades',
    'status', 'atual', 'atuais', 'atualmente', 'nota', 'notas', 'avaliacao', 'review', 'score',
    'anime', 'animes', 'manga', 'mangas', 'filme', 'filmes', 'serie', 'series', 'jogo', 'jogos', 'game', 'games',
    'patch', 'update', 'atualizacao', 'atualizacoes', 'season', 'temporada', 'episodio', 'capitulo',
    'assistir', 'streaming', 'data', 'oficial', 'oficiais', 'confirmada', 'confirmado', 'lancamento',
    'saiu', 'sair', 'lancar', 'artigo', 'artigos', 'estudo', 'estudos', 'pesquisa', 'pesquisas',
    'cientifico', 'cientifica', 'cientificos', 'cientificas', 'recente', 'recentes', 'existem', 'existe',
    'fundou', 'criou', 'dirigiu', 'quem', 'steam', 'netflix', 'imdb', 'rotten', 'metacritic', 'mal',
  ]);
  const cleanEntityWords = cleanEntityTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !rssStopWords.has(w));
  const meaningfulTermWords = termWords.filter((w) => w.length >= 4 && !rssStopWords.has(w));
  const hasEntityRelevance = (text: string) => {
    const targets = cleanEntityWords.length > 0 ? cleanEntityWords.filter((w) => w.length >= 3) : meaningfulTermWords;
    if (!targets.length) return true;
    const norm = String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const hits = targets.filter((w) => {
      const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}`, 'i').test(norm);
    }).length;
    const required = targets.length >= 2 ? 2 : 1;
    return hits >= required;
  };
  const matchesQueryLoose = (text: string) => {
    const targets = cleanEntityWords.filter((w) => w.length >= 4).length > 0
      ? cleanEntityWords.filter((w) => w.length >= 4)
      : meaningfulTermWords;
    if (!targets.length) return false;
    const norm = String(text || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return targets.some((w) => {
      const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}`, 'i').test(norm);
    });
  };

  const sweepPromise = (async (): Promise<SearchSweepResult> => {

  const needsSocialDiscussions =
    isDeep ||
    /\b(reddit|bluesky|bsky|hacker\s*news|mastodon|lemmy|twitter|x\.com|instagram|tiktok|youtube|threads|f[oó]rum|comunidade|opini[oõ]es|opini[aã]o|redes?\s+sociais?|viral|trending|tend[êe]ncias|em\s+alta|novidades|atualmente)\b/i.test(
      query
    );

  const tasks: Array<Promise<void>> = [
    // 1. Wikipedia PT Search (+ full intro extract in Deep Mode) — skip on generic headlines or dated tech/news queries
    ...(!isGenericHeadlineQuery && !(hasNewsSignal && universalDomains.includes('tech_dev') && /\b202[4-9]\b/.test(query))
      ? [
          (async () => {
            try {
              const limit = isDeep ? 4 : 3;
        const url = `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(searchTerms)}&utf8=&format=json&srlimit=${limit}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) return;
        const data: any = await res.json();
        const hits = data?.query?.search || [];

        if (isDeep && hits.length > 0) {
          try {
            const extractUrl = `https://pt.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exchars=1500&titles=${encodeURIComponent(hits[0].title)}&format=json`;
            const extRes = await fetch(extractUrl, { signal: AbortSignal.timeout(2500) });
            if (extRes.ok) {
              const extData: any = await extRes.json();
              const pages = extData?.query?.pages || {};
              const firstPage: any = Object.values(pages)[0];
              if (firstPage?.extract) {
                snippets.push(`[Wikipédia PT Resumo Completo - ${hits[0].title}]: ${firstPage.extract}`);
              }
            }
          } catch {}
        }

        for (const hit of hits.slice(0, limit)) {
          const cleanSnippet = (hit.snippet || '').replace(/<[^>]+>/g, '');
          if (!isGenericHeadlineQuery && !hasEntityRelevance(`${hit.title} ${cleanSnippet}`)) continue;
          const pageUrl = `https://pt.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`;
          snippets.push(`[Wikipédia PT - ${hit.title}]: ${cleanSnippet}`);
          sources.push({ title: `Wikipédia: ${hit.title}`, uri: pageUrl });
        }
      } catch {}
    })(),
        ]
      : []),

    // 2. Wikipedia EN Search (Deep Mode OR international entertainment/games/anime/tech/science/release queries)
    ...(isDeep ||
    wantsMoviesTvApi ||
    wantsGamesApi ||
    wantsAnimeApi ||
    wantsScienceApi ||
    universalDomains.includes('tech_dev') ||
    ['releases', 'ratings', 'office_or_status'].includes(freshness.category)
      ? [
          (async () => {
      try {
        const limit = isDeep ? 2 : 1;
        const wikiEnQuery = cleanEntityTitle.length >= 2 ? cleanEntityTitle : searchTerms;
        const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(wikiEnQuery)}&utf8=&format=json&srlimit=${limit}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) return;
        const data: any = await res.json();
        const hits = (data?.query?.search || []).filter((h: any) =>
          isGenericHeadlineQuery ? true : hasEntityRelevance(`${h?.title || ''} ${(h?.snippet || '').replace(/<[^>]+>/g, '')}`)
        );

        if (hits.length > 0 && (isDeep || wantsMoviesTvApi || wantsGamesApi || wantsAnimeApi || ['releases', 'office_or_status'].includes(freshness.category))) {
          try {
            const extractUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exchars=1400&titles=${encodeURIComponent(hits[0].title)}&format=json`;
            const extRes = await fetch(extractUrl, { signal: AbortSignal.timeout(1100) });
            if (extRes.ok) {
              const extData: any = await extRes.json();
              const pages = extData?.query?.pages || {};
              const firstPage: any = Object.values(pages)[0];
              if (firstPage?.extract) {
                snippets.push(`[Wikipedia EN Full Extract - ${hits[0].title}]: ${firstPage.extract}`);
              }
            }
          } catch {}
        }

        for (const hit of hits.slice(0, limit)) {
          const cleanSnippet = (hit.snippet || '').replace(/<[^>]+>/g, '');
          const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`;
          snippets.push(`[Wikipedia EN - ${hit.title}]: ${cleanSnippet}`);
          sources.push({ title: `Wikipedia (EN): ${hit.title}`, uri: pageUrl });
        }
      } catch {}
    })(),
        ]
      : []),

    // 3. DuckDuckGo Instant Answer API
    (async () => {
      try {
        const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(searchTerms)}&format=json&no_html=1&skip_disambig=1`;
        const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) return;
        const data: any = await res.json();
        if (data.AbstractText) {
          snippets.push(`[DuckDuckGo / ${data.AbstractSource || 'Referência'}]: ${data.AbstractText}`);
          if (data.AbstractURL) {
            sources.push({ title: data.Heading || data.AbstractSource || 'Referência Web', uri: data.AbstractURL });
          }
        }
        if (Array.isArray(data.RelatedTopics)) {
          const topRelated = data.RelatedTopics.filter((t: any) => t.Text && t.FirstURL).slice(0, isDeep ? 3 : 2);
          for (const rel of topRelated) {
            snippets.push(`[Tópico Relacionado]: ${rel.Text}`);
            sources.push({ title: rel.Text.slice(0, 60), uri: rel.FirstURL });
          }
        }
      } catch {}
    })(),

    // 4. Bing News PT-BR Live RSS (unwraps direct publisher URLs)
    (async () => {
      try {
        const bingPtQuery =
          cleanEntityTitle.length >= 2 && (wantsMoviesTvApi || wantsGamesApi || wantsAnimeApi)
            ? cleanEntityTitle
            : searchTerms;
        const url = `https://www.bing.com/news/search?q=${encodeURIComponent(bingPtQuery)}&format=rss&mkt=pt-BR`;
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NexusAI-Research/1.0)' },
          signal: AbortSignal.timeout(Math.max(timeoutMs, 1200)),
        });
        if (!res.ok) return;
        const xml = await res.text();
        const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
        const maxItems = isDeep ? 6 : 4;
        for (const itemXml of itemMatches.slice(0, maxItems)) {
          const rawTitle = itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
          const rawLink = decodeBasicEntities(itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '');
          const rawDesc = itemXml.match(/<description>([\s\S]*?)<\/description>/)?.[1] || '';
          const rawPub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
          const rawSource = itemXml.match(/<News:Source>([\s\S]*?)<\/News:Source>/i)?.[1] || 'Notícias Web';
          const title = decodeBasicEntities(rawTitle);
          const desc = decodeBasicEntities(rawDesc).slice(0, 220);
          const sourceName = decodeBasicEntities(rawSource);

          let cleanLink = rawLink.trim();
          try {
            const parsed = new URL(cleanLink);
            const targetUrl = parsed.searchParams.get('url');
            if (targetUrl && targetUrl.startsWith('http')) {
              cleanLink = targetUrl;
            }
          } catch {}

          if (!title || !cleanLink.startsWith('http')) continue;
          snippets.push(
            `[Notícia Google/Bing - ${sourceName}${rawPub ? ` (${rawPub.slice(0, 16)})` : ''}]: ${title}${desc ? ` — ${desc}` : ''}`
          );
          sources.push({ title: `${sourceName}: ${title.slice(0, 68)}`, uri: cleanLink });
        }
      } catch {}
    })(),

    // 4b. Bing News Global EN RSS for international releases, cinema, games, anime & tech
    ...(cleanEntityTitle.length >= 2 &&
    (wantsMoviesTvApi || wantsGamesApi || wantsAnimeApi || universalDomains.includes('tech_dev') || ['releases', 'ratings', 'office_or_status'].includes(freshness.category))
      ? [
          (async () => {
            try {
              const suffix = wantsMoviesTvApi
                ? ' release news'
                : wantsGamesApi
                  ? ' update news'
                  : wantsAnimeApi
                    ? ' anime news'
                    : '';
              const url = `https://www.bing.com/news/search?q=${encodeURIComponent(cleanEntityTitle + suffix)}&format=rss&mkt=en-US`;
              const res = await fetch(url, {
                headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GearOn-Research/1.0)' },
                signal: AbortSignal.timeout(1250),
              });
              if (!res.ok) return;
              const xml = await res.text();
              for (const itemXml of (xml.match(/<item>[\s\S]*?<\/item>/g) || []).slice(0, isDeep ? 5 : 4)) {
                const rawTitle = itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
                const rawLink = decodeBasicEntities(itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '');
                const rawPub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
                const rawSource = itemXml.match(/<News:Source>([\s\S]*?)<\/News:Source>/i)?.[1] || 'Global News';
                const title = decodeBasicEntities(rawTitle);
                const sourceName = decodeBasicEntities(rawSource);
                let cleanLink = rawLink.trim();
                try {
                  const parsed = new URL(cleanLink);
                  const targetUrl = parsed.searchParams.get('url');
                  if (targetUrl && targetUrl.startsWith('http')) cleanLink = targetUrl;
                } catch {}
                if (!title || !cleanLink.startsWith('http') || !hasEntityRelevance(title)) continue;
                snippets.push(`[Notícia Global - ${sourceName}${rawPub ? ` (${rawPub.slice(0, 16)})` : ''}]: ${title}`);
                sources.push({ title: `${sourceName}: ${title.slice(0, 68)}`, uri: cleanLink });
              }
            } catch {}
          })(),
        ]
      : []),

    // 4c. Authoritative World/Geopolitics Feeds: BBC World RSS (60ms) + Reuters/BBC/AP via Bing EN-US
    ...(hasNewsSignal &&
    /\b(internaciona(?:l|is)|mundo|mundial|globais?|exterior|geopol[ií]tic[ao])\b/i.test(query)
      ? [
          (async () => {
            try {
              const res = await fetch('https://feeds.bbci.co.uk/news/world/rss.xml', {
                headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GearOn-Research/1.0)' },
                signal: AbortSignal.timeout(1000),
              });
              if (!res.ok) return;
              const xml = await res.text();
              for (const itemXml of (xml.match(/<item>[\s\S]*?<\/item>/g) || []).slice(0, isDeep ? 6 : 5)) {
                const rawTitle = itemXml.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/)?.[1] || '';
                const rawLink = decodeBasicEntities(itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
                const rawDesc = itemXml.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/)?.[1] || '';
                const rawPub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
                const title = decodeBasicEntities(rawTitle).trim();
                const desc = decodeBasicEntities(rawDesc).replace(/<[^>]+>/g, '').slice(0, 200);
                if (!title || !rawLink.startsWith('http')) continue;
                snippets.unshift(
                  `[BBC World${rawPub ? ` (${rawPub.slice(0, 16)})` : ''}]: ${title}${desc ? ` — ${desc}` : ''} (${rawLink})`
                );
                sources.unshift({ title: `BBC World: ${title.slice(0, 68)}`, uri: rawLink });
              }
            } catch {}
          })(),
          (async () => {
            try {
              const worldQuery = 'world news geopolitics site:reuters.com OR site:bbc.com OR site:apnews.com';
              const url = `https://www.bing.com/news/search?q=${encodeURIComponent(worldQuery)}&format=rss&mkt=en-US`;
              const res = await fetch(url, {
                headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GearOn-Research/1.0)' },
                signal: AbortSignal.timeout(1300),
              });
              if (!res.ok) return;
              const xml = await res.text();
              for (const itemXml of (xml.match(/<item>[\s\S]*?<\/item>/g) || []).slice(0, isDeep ? 5 : 4)) {
                const rawTitle = itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
                const rawLink = decodeBasicEntities(itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '');
                const rawDesc = itemXml.match(/<description>([\s\S]*?)<\/description>/)?.[1] || '';
                const rawPub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
                const rawSource = itemXml.match(/<News:Source>([\s\S]*?)<\/News:Source>/i)?.[1] || 'World News';
                const title = decodeBasicEntities(rawTitle);
                const desc = decodeBasicEntities(rawDesc).slice(0, 200);
                const sourceName = decodeBasicEntities(rawSource);
                let cleanLink = rawLink.trim();
                try {
                  const parsed = new URL(cleanLink);
                  const targetUrl = parsed.searchParams.get('url');
                  if (targetUrl && targetUrl.startsWith('http')) cleanLink = targetUrl;
                } catch {}
                if (!title || !cleanLink.startsWith('http')) continue;
                snippets.unshift(
                  `[Notícia Internacional - ${sourceName}${rawPub ? ` (${rawPub.slice(0, 16)})` : ''}]: ${title}${desc ? ` — ${desc}` : ''} (${cleanLink})`
                );
                sources.unshift({ title: `${sourceName}: ${title.slice(0, 68)}`, uri: cleanLink });
              }
            } catch {}
          })(),
        ]
      : []),

    // 5. Google News PT-BR Live RSS Feed
    (async () => {
      try {
        const url = `https://news.google.com/rss/search?q=${encodeURIComponent(searchTerms)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
        const res = await fetch(url, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NexusAI-Research/1.0)' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) return;
        const xml = await res.text();
        const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
        const maxItems = isDeep ? 6 : 4;
        for (const itemXml of itemMatches.slice(0, maxItems)) {
          const rawTitle = itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
          const rawLink = itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '';
          const rawPub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
          const rawSource = itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || 'Google Notícias';
          const title = decodeBasicEntities(rawTitle);
          const link = rawLink.trim();
          const sourceName = decodeBasicEntities(rawSource);
          if (!title || !link.startsWith('http')) continue;
          snippets.push(
            `[Google Notícias - ${sourceName}${rawPub ? ` (${rawPub.slice(0, 16)})` : ''}]: ${title}`
          );
          sources.push({ title: `${sourceName}: ${title.slice(0, 70)}`, uri: link });
        }
      } catch {}
    })(),

    // 6. Safe Public Social Networks & Community Feeds (Bluesky, Reddit, Hacker News, Mastodon)
    ...(needsSocialDiscussions
      ? [
          (async () => {
            try {
              const limit = isDeep ? 5 : 3;
              const url = `https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(searchTerms)}&limit=${limit}&sort=top`;
              const res = await fetch(url, {
                headers: { 'User-Agent': 'NexusAI-SafeSearch/1.0' },
                signal: AbortSignal.timeout(timeoutMs),
              });
              if (!res.ok) return;
              const data: any = await res.json();
              const posts = Array.isArray(data?.posts) ? data.posts : [];
              for (const post of posts.slice(0, limit)) {
                const handle = sanitizeExternalText(post?.author?.handle || '', 50);
                const text = sanitizeExternalText(post?.record?.text || '', 200);
                const rkey = typeof post?.uri === 'string' ? post.uri.split('/').pop() : '';
                const postUrl = handle && rkey ? `https://bsky.app/profile/${encodeURIComponent(handle)}/post/${encodeURIComponent(rkey)}` : '';
                if (!text || !isSafeHttpsUrl(postUrl)) continue;
                snippets.push(`[Bluesky Público (@${handle})]: ${text}`);
                sources.push({
                  title: `Bluesky (@${handle}): ${text.slice(0, 58)}`,
                  uri: postUrl,
                });
              }
            } catch {}
          })(),
          (async () => {
            try {
              const limit = isDeep ? 5 : 3;
              const url = `https://www.reddit.com/search.json?q=${encodeURIComponent(searchTerms)}&sort=relevance&t=month&limit=${limit}&raw_json=1`;
              const res = await fetch(url, {
                headers: { 'User-Agent': 'web:NexusAI-ResearchEngine:v1.0' },
                signal: AbortSignal.timeout(timeoutMs),
              });
              if (!res.ok) return;
              const data: any = await res.json();
              const posts = data?.data?.children || [];
              for (const child of posts.slice(0, limit)) {
                const post = child?.data;
                if (!post?.title || !post?.permalink) continue;
                const postUrl = `https://www.reddit.com${post.permalink}`;
                if (!isSafeHttpsUrl(postUrl)) continue;
                const safeTitle = sanitizeExternalText(post.title, 160);
                const safeExcerpt =
                  typeof post.selftext === 'string' && post.selftext.trim()
                    ? ` — ${sanitizeExternalText(post.selftext, 180)}`
                    : '';
                snippets.push(
                  `[Reddit ${post.subreddit_name_prefixed || ''} (${post.score || 0} votos, ${post.num_comments || 0} comentários)]: ${safeTitle}${safeExcerpt}`
                );
                sources.push({
                  title: `Reddit (${post.subreddit_name_prefixed || 'comunidade'}): ${safeTitle.slice(0, 60)}`,
                  uri: postUrl,
                });
              }
            } catch {}
          })(),
          (async () => {
            try {
              const limit = isDeep ? 3 : 2;
              const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(searchTerms)}&hitsPerPage=${limit}`;
              const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
              if (!res.ok) return;
              const data: any = await res.json();
              const hits = data?.hits || [];
              for (const hit of hits.slice(0, limit)) {
                const title = sanitizeExternalText(hit?.title || hit?.story_title || '', 150);
                const itemUrl = hit?.url || (hit?.objectID ? `https://news.ycombinator.com/item?id=${hit.objectID}` : '');
                if (!title || !isSafeHttpsUrl(itemUrl)) continue;
                snippets.push(`[Comunidade Hacker News (${hit.points || 0} pts)]: ${title}`);
                sources.push({ title: `Hacker News: ${title.slice(0, 65)}`, uri: itemUrl });
              }
            } catch {}
          })(),
          (async () => {
            try {
              const ptStopwords = new Set([
                'quais', 'qual', 'sobre', 'como', 'para', 'mais', 'hoje', 'agora', 'novidades', 'noticias', 'ultimas',
              ]);
              const asciiWords = searchTerms
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLowerCase()
                .replace(/[^a-z0-9\s]/g, ' ')
                .split(/\s+/)
                .filter((w) => w.length >= 2 && !ptStopwords.has(w));
              const tag =
                asciiWords.includes('inteligencia') && asciiWords.includes('artificial')
                  ? 'ai'
                  : asciiWords.join('').length >= 3 && asciiWords.length <= 2
                  ? asciiWords.join('')
                  : asciiWords[0] || '';
              if (!tag) return;
              const url = `https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=${isDeep ? 3 : 2}`;
              const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
              if (!res.ok) return;
              const statuses: any[] = await res.json();
              for (const st of (Array.isArray(statuses) ? statuses : []).slice(0, isDeep ? 3 : 2)) {
                const cleanText = sanitizeExternalText(st?.content || '', 190);
                const author = sanitizeExternalText(st?.account?.acct || 'usuário', 45);
                if (!cleanText || !isSafeHttpsUrl(st?.url || '')) continue;
                snippets.push(`[Mastodon Público (@${author})]: ${cleanText}`);
                sources.push({
                  title: `Mastodon (@${author}): ${cleanText.slice(0, 58)}`,
                  uri: st.url,
                });
              }
            } catch {}
          })(),
        ]
      : []),

    // 7. Lemmy (Deep Mode only)
    ...(isDeep
      ? [
          (async () => {
            try {
              const url = `https://lemmy.world/api/v3/search?q=${encodeURIComponent(searchTerms)}&type_=Posts&sort=TopWeek&limit=3`;
              const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
              if (!res.ok) return;
              const data: any = await res.json();
              const posts = data?.posts || [];
              for (const item of posts.slice(0, 3)) {
                const p = item?.post;
                const comm = sanitizeExternalText(item?.community?.name || '', 40);
                const title = sanitizeExternalText(p?.name || '', 150);
                if (!title || !isSafeHttpsUrl(p?.ap_id || '')) continue;
                snippets.push(
                  `[Lemmy Público${comm ? ` (!${comm})` : ''} (${item?.counts?.score || 0} votos)]: ${title}`
                );
                sources.push({
                  title: `Lemmy${comm ? ` (!${comm})` : ''}: ${title.slice(0, 62)}`,
                  uri: p.ap_id,
                });
              }
            } catch {}
          })(),
        ]
      : []),
  ];

  // 7. Academic / Scientific Papers (CrossRef) — runs on deep mode OR scientific/paper queries
  const wantsAcademicPapers =
    isDeep ||
    /\b(artigo\s+cient[ií]fico|estudo\s+cient[ií]fico|paper|publica[çc][aã]o\s+cient[ií]fica|doi|meta-?an[aá]lise|revis[aã]o\s+sistem[aá]tica|pesquisa\s+acad[êe]mica|evid[êe]ncia\s+cient[ií]fica)\b/i.test(
      query
    );
  if (wantsAcademicPapers) {
    tasks.push(
      (async () => {
        try {
          const url = `https://api.crossref.org/works?query=${encodeURIComponent(searchTerms)}&rows=3&select=title,author,published,DOI,URL`;
          const res = await fetch(url, {
            headers: { 'User-Agent': 'NexusAI-ResearchEngine/1.0 (mailto:research@nexusbye.app)' },
            signal: AbortSignal.timeout(3400),
          });
          if (!res.ok) return;
          const data: any = await res.json();
          const items = data?.message?.items || [];
          for (const item of items) {
            const title = Array.isArray(item.title) ? item.title[0] : item.title;
            if (!title) continue;
            const year = item.published?.['date-parts']?.[0]?.[0] || '';
            const firstAuthor = item.author?.[0]?.family ? `${item.author[0].family} et al.` : '';
            const paperUrl = item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : '');
            snippets.push(`[Artigo Acadêmico CrossRef${year ? ` (${year})` : ''}${firstAuthor ? ` - ${firstAuthor}` : ''}]: ${title}`);
            if (paperUrl) {
              sources.push({ title: `Artigo: ${title.slice(0, 65)}`, uri: paperUrl });
            }
          }
        } catch {}
      })()
    );

    // 8. Deep Mode Extra Source: GitHub Repositories for software/tech/science/AI queries
    const looksTechnical =
      /\b(c[oó]digo|programaç[aã]o|framework|biblioteca|api|github|software|algoritmo|ia\b|intelig[êe]ncia artificial|machine learning|react|node|python|typescript|rust|docker|linux|qu[aâ]ntic|cyber|web|neural|llm|dados)\b/i.test(
        query
      );
    if (looksTechnical) {
      tasks.push(
        (async () => {
          try {
            const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(searchTerms)}&sort=stars&per_page=3`;
            const res = await fetch(url, {
              headers: { 'User-Agent': 'NexusAI-ResearchEngine/1.0' },
              signal: AbortSignal.timeout(3200),
            });
            if (!res.ok) return;
            const data: any = await res.json();
            const repos = data?.items || [];
            for (const repo of repos.slice(0, 3)) {
              snippets.push(
                `[Repositório GitHub - ${repo.full_name} (${repo.stargazers_count}⭐)]: ${repo.description || 'Projeto open-source'}`
              );
              if (repo.html_url) {
                sources.push({ title: `GitHub: ${repo.full_name}`, uri: repo.html_url });
              }
            }
          } catch {}
        })()
      );
    }
  }

  // 8. Live Brazilian & World News RSS (G1, BBC Brasil, UOL) — fast & reliable with real thumbnails
  if (wantsNews || isDeep) {
    const rssFeeds = [
      { name: 'G1', url: 'https://g1.globo.com/rss/g1/' },
      { name: 'BBC Brasil', url: 'https://feeds.bbci.co.uk/portuguese/rss.xml' },
      { name: 'UOL Notícias', url: 'https://rss.uol.com.br/feed/noticias.xml' },
      ...(wantsNews
        ? [{ name: 'Agência Brasil', url: 'https://agenciabrasil.ebc.com.br/rss/ultimasnoticias/feed.xml' }]
        : []),
      ...(/\b(tech|tecnologia|ia\b|intelig[eê]ncia\s+artificial|celular|iphone|android|galaxy|pc|gpu|processador|app|software|jogo|games?|ps5|xbox|nintendo)\b/i.test(
        query
      )
        ? [{ name: 'Tecnoblog', url: 'https://tecnoblog.net/feed/' }]
        : []),
    ];
    for (const feed of rssFeeds) {
      tasks.push(
        (async () => {
          try {
            const res = await fetch(feed.url, {
              headers: { 'User-Agent': 'NexusAI-LiveNews/1.0' },
              signal: AbortSignal.timeout(Math.max(timeoutMs, 1100)),
            });
            if (!res.ok) return;
            const buf = await res.arrayBuffer();
            const ctype = res.headers.get('content-type') || '';
            const prolog = new TextDecoder('ascii').decode(buf.slice(0, 220));
            const charsetMatch =
              ctype.match(/charset=([^;\s]+)/i)?.[1] ||
              prolog.match(/encoding=["']([^"']+)["']/i)?.[1] ||
              'utf-8';
            const normalizedCharset = /iso-?8859-1|latin-?1|windows-?1252|cp1252/i.test(charsetMatch)
              ? 'iso-8859-1'
              : 'utf-8';
            let xml = '';
            try {
              xml = new TextDecoder(normalizedCharset).decode(buf);
            } catch {
              xml = new TextDecoder('utf-8').decode(buf);
            }
            const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
            const specificWords = termWords.filter(
              (w) =>
                w.length >= 2 &&
                ![
                  'hoje', 'agora', 'ontem', 'brasil', 'mundo', 'noticias', 'noticia',
                  'ultimas', 'ultima', 'acontecendo', 'novidades', 'principais',
                  'quanto', 'esta', 'custa', 'preco', 'precos', 'valor', 'valores',
                  'sobre', 'para', 'este', 'esse', 'essa', 'qual', 'quais', 'quem',
                  'onde', 'quando', 'como', 'uma', 'uns', 'umas', 'dos', 'das',
                  'nos', 'nas', 'com', 'sem', 'por', 'que', 'de', 'do', 'da', 'em',
                  'no', 'na', 'um', 'os', 'as',
                ].includes(w)
            );
            const isGeneralNewsQuery =
              isGenericHeadlineQuery ||
              (wantsNews &&
                specificWords.filter((w) => !GENERIC_NEWS_STOP.has(w)).length === 0 &&
                !isPriceOrProductQuery(query) &&
                !isVisualLookupQuery(query));
            const matched = items.filter((itemXml) => {
              const title = decodeBasicEntities(itemXml.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/)?.[1] || '');
              return isGeneralNewsQuery ? true : matchesQueryLoose(title);
            });
            const picked = (matched.length > 0 ? matched : isGeneralNewsQuery ? items : []).slice(0, isDeep ? 4 : 3);
            for (const itemXml of picked) {
              const title = decodeBasicEntities(itemXml.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/)?.[1] || '').trim();
              const link = decodeBasicEntities(itemXml.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/)?.[1] || '').trim();
              const pubDate = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]?.trim() || '';
              const thumbRaw =
                itemXml.match(/<media:(?:content|thumbnail)[^>]+url=["']([^"']+)["']/i)?.[1] ||
                itemXml.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1] ||
                '';
              if (!title || !/^https?:\/\//i.test(link)) continue;
              snippets.push(`[${feed.name} Ao Vivo${pubDate ? ` (${pubDate.slice(0, 16)})` : ''}]: ${title}`);
              sources.push({ title: `${feed.name}: ${title.slice(0, 68)}`, uri: link });
              const safeImg = normalizeImageUrl(thumbRaw, link);
              if (safeImg && visualItems.length < 6 && (matched.length > 0 || isGeneralNewsQuery)) {
                visualItems.push({
                  title: title.slice(0, 90),
                  imageUrl: safeImg,
                  pageUrl: link,
                  source: feed.name,
                });
              }
            }
          } catch {}
        })()
      );
    }
  }

  // 9. Live Currency FX Rates (Open ExchangeRate API)
  if (wantsFx) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch('https://open.er-api.com/v6/latest/USD', {
            signal: AbortSignal.timeout(1200),
          });
          if (!res.ok) return;
          const data: any = await res.json();
          const rates = data?.rates;
          if (!rates?.BRL) return;
          const usdBrl = Number(rates.BRL);
          const eurBrl = rates.EUR ? usdBrl / Number(rates.EUR) : null;
          const gbpBrl = rates.GBP ? usdBrl / Number(rates.GBP) : null;
          const parts = [`1 USD = R$ ${usdBrl.toFixed(2)}`];
          if (eurBrl) parts.push(`1 EUR = R$ ${eurBrl.toFixed(2)}`);
          if (gbpBrl) parts.push(`1 GBP = R$ ${gbpBrl.toFixed(2)}`);
          snippets.push(`[Câmbio em Tempo Real — ExchangeRate-API]: ${parts.join(' | ')}`);
          sources.push({ title: 'ExchangeRate-API (Câmbio ao vivo)', uri: 'https://www.exchangerate-api.com/' });
        } catch {}
      })()
    );
  }

  // 10. Live Crypto Prices (CoinGecko)
  if (wantsCrypto) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=brl,usd',
            { signal: AbortSignal.timeout(1200) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          const rows: string[] = [];
          if (data?.bitcoin?.brl) rows.push(`Bitcoin (BTC): R$ ${Number(data.bitcoin.brl).toLocaleString('pt-BR')} (US$ ${Number(data.bitcoin.usd).toLocaleString('en-US')})`);
          if (data?.ethereum?.brl) rows.push(`Ethereum (ETH): R$ ${Number(data.ethereum.brl).toLocaleString('pt-BR')} (US$ ${Number(data.ethereum.usd).toLocaleString('en-US')})`);
          if (data?.solana?.brl) rows.push(`Solana (SOL): R$ ${Number(data.solana.brl).toLocaleString('pt-BR')} (US$ ${Number(data.solana.usd).toLocaleString('en-US')})`);
          if (rows.length > 0) {
            snippets.push(`[Criptomoedas ao Vivo — CoinGecko]: ${rows.join(' | ')}`);
            sources.push({ title: 'CoinGecko (Preços ao vivo)', uri: 'https://www.coingecko.com/pt' });
          }
        } catch {}
      })()
    );
  }

  // 11. Live Stock / Index Quotes (Yahoo Finance)
  if (wantsStocks) {
    const tickerMap: Array<[RegExp, string, string]> = [
      [/ibovespa|bvsp|\bb3\b/i, '^BVSP', 'Ibovespa'],
      [/petr4/i, 'PETR4.SA', 'Petrobras (PETR4)'],
      [/vale3/i, 'VALE3.SA', 'Vale (VALE3)'],
      [/itub4/i, 'ITUB4.SA', 'Itaú (ITUB4)'],
      [/nvda|nvidia/i, 'NVDA', 'NVIDIA (NVDA)'],
      [/aapl|apple/i, 'AAPL', 'Apple (AAPL)'],
      [/tsla|tesla/i, 'TSLA', 'Tesla (TSLA)'],
      [/msft|microsoft/i, 'MSFT', 'Microsoft (MSFT)'],
    ];
    const matchedTickers = tickerMap.filter(([re]) => re.test(query)).slice(0, 3);
    if (matchedTickers.length === 0) matchedTickers.push([/./, '^BVSP', 'Ibovespa']);
    for (const [, sym, label] of matchedTickers) {
      tasks.push(
        (async () => {
          try {
            const res = await fetch(
              `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1d`,
              { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(1200) }
            );
            if (!res.ok) return;
            const data: any = await res.json();
            const meta = data?.chart?.result?.[0]?.meta;
            if (typeof meta?.regularMarketPrice === 'number') {
              snippets.push(
                `[Bolsa ao Vivo — Yahoo Finance]: ${label}: ${meta.regularMarketPrice.toLocaleString('pt-BR')} ${meta.currency || ''}`
              );
              sources.push({
                title: `Yahoo Finance: ${label}`,
                uri: `https://finance.yahoo.com/quote/${encodeURIComponent(sym)}`,
              });
            }
          } catch {}
        })()
      );
    }
  }

  // Deep research parallel sub-queries (run in the exact same Promise.allSettled race -> zero added latency)
  if (isDeep && !isGenericHeadlineQuery) {
    const subQueries = buildDeepSubQueries(query, searchTerms);
    for (const subQ of subQueries) {
      tasks.push(
        (async () => {
          try {
            const url = `https://news.google.com/rss/search?q=${encodeURIComponent(subQ)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
            const res = await fetch(url, {
              headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NexusAI-Research/1.0)' },
              signal: AbortSignal.timeout(Math.min(timeoutMs, 1050)),
            });
            if (!res.ok) return;
            const xml = await res.text();
            const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
            for (const itemXml of itemMatches.slice(0, 3)) {
              const rawTitle = itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '';
              const rawLink = itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '';
              const rawSource = itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || 'Google Notícias';
              const title = decodeBasicEntities(rawTitle);
              const link = rawLink.trim();
              const sourceName = decodeBasicEntities(rawSource);
              if (!title || !link.startsWith('http')) continue;
              snippets.push(`[Sub-pesquisa (${subQ.slice(0, 32)}) — ${sourceName}]: ${title}`);
              sources.push({ title: `${sourceName}: ${title.slice(0, 68)}`, uri: link });
            }
          } catch {}
        })()
      );
    }
  }

  // 12. Specialized Universal Knowledge APIs (zero-key, parallel, domain-gated so unrelated queries stay ultra-fast)
  // 12a. Anime & Manga — AniList GraphQL (zero-key, super reliable) + Jikan v4 (MyAnimeList)
  if (wantsAnimeApi && cleanEntityTitle.length >= 2) {
    const wantsManga = /\b(mang[aá]|cap[ií]tulo|light\s+novel)\b/i.test(query);
    tasks.push(
      (async () => {
        try {
          const gql = `query ($search: String, $type: MediaType) { Media(search: $search, type: $type, sort: SEARCH_MATCH) { title { romaji english } status averageScore episodes chapters seasonYear siteUrl nextAiringEpisode { episode airingAt } studios(isMain: true) { nodes { name } } coverImage { medium } description(asHtml: false) } }`;
          const res = await fetch('https://graphql.anilist.co', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'GearOn-Research/1.0' },
            body: JSON.stringify({ query: gql, variables: { search: cleanEntityTitle, type: wantsManga ? 'MANGA' : 'ANIME' } }),
            signal: AbortSignal.timeout(1350),
          });
          if (!res.ok) return;
          const payload: any = await res.json();
          const m = payload?.data?.Media;
          const title = sanitizeExternalText(m?.title?.english || m?.title?.romaji || '', 90);
          const url = String(m?.siteUrl || '').trim();
          if (!title || !isSafeHttpsUrl(url)) return;
          const metaParts: string[] = [];
          if (m?.seasonYear) metaParts.push(String(m.seasonYear));
          if (m?.status) metaParts.push(`status: ${sanitizeExternalText(m.status, 24)}`);
          if (typeof m?.averageScore === 'number') metaParts.push(`nota AniList: ${m.averageScore}/100`);
          if (m?.episodes) metaParts.push(`${m.episodes} eps`);
          if (m?.chapters) metaParts.push(`${m.chapters} caps`);
          if (m?.nextAiringEpisode?.episode && m?.nextAiringEpisode?.airingAt) {
            const airDate = new Date(m.nextAiringEpisode.airingAt * 1000).toISOString().slice(0, 10);
            metaParts.push(`próximo ep ${m.nextAiringEpisode.episode} em ${airDate}`);
          }
          const studioNames = Array.isArray(m?.studios?.nodes)
            ? m.studios.nodes.map((s: any) => s?.name).filter(Boolean).slice(0, 2).join(', ')
            : '';
          if (studioNames) metaParts.push(`estúdio: ${studioNames}`);
          const desc = m?.description ? ` — ${sanitizeExternalText(String(m.description).replace(/<[^>]+>/g, ' '), 190)}` : '';
          snippets.push(`[AniList (${wantsManga ? 'Mangá' : 'Anime'}) — ${title}]: ${metaParts.join(' · ')}${desc}`);
          sources.push({ title: `AniList: ${title}`, uri: url });
          const safeImg = normalizeImageUrl(m?.coverImage?.medium || '', url);
          if (safeImg && visualItems.length < 6) {
            visualItems.push({ title, imageUrl: safeImg, pageUrl: url, source: 'AniList' });
          }
        } catch {}
      })()
    );
    tasks.push(
      (async () => {
        try {
          const endpoint = wantsManga ? 'manga' : 'anime';
          const res = await fetch(
            `https://api.jikan.moe/v4/${endpoint}?q=${encodeURIComponent(cleanEntityTitle)}&limit=3&sfw=true`,
            { headers: { 'User-Agent': 'GearOn-Research/1.0' }, signal: AbortSignal.timeout(1300) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          const items = Array.isArray(data?.data) ? data.data : [];
          for (const item of items.slice(0, 3)) {
            const title = sanitizeExternalText(item?.title || item?.title_english || '', 90);
            const url = String(item?.url || '').trim();
            if (!title || !isSafeHttpsUrl(url)) continue;
            const metaParts: string[] = [];
            if (item?.type) metaParts.push(String(item.type));
            if (item?.year) metaParts.push(String(item.year));
            if (item?.status) metaParts.push(`status: ${sanitizeExternalText(item.status, 35)}`);
            if (item?.episodes) metaParts.push(`${item.episodes} eps`);
            if (item?.chapters) metaParts.push(`${item.chapters} caps`);
            if (typeof item?.score === 'number') metaParts.push(`nota MAL: ${item.score}/10`);
            if (typeof item?.rank === 'number') metaParts.push(`rank #${item.rank}`);
            const studios = Array.isArray(item?.studios)
              ? item.studios.map((s: any) => s?.name).filter(Boolean).slice(0, 2).join(', ')
              : '';
            if (studios) metaParts.push(`estúdio: ${studios}`);
            const synopsis = item?.synopsis ? ` — ${sanitizeExternalText(item.synopsis, 200)}` : '';
            snippets.push(
              `[MyAnimeList/Jikan (${wantsManga ? 'Mangá' : 'Anime'}) — ${title}]: ${metaParts.join(' · ')}${synopsis}`
            );
            sources.push({ title: `MyAnimeList: ${title}`, uri: url });
            const poster = item?.images?.jpg?.image_url || item?.images?.webp?.image_url || '';
            const safeImg = normalizeImageUrl(poster, url);
            if (safeImg && visualItems.length < 6) {
              visualItems.push({ title, imageUrl: safeImg, pageUrl: url, source: 'MyAnimeList' });
            }
          }
        } catch {}
      })()
    );
  }

  // 12b. Series & TV Shows — TVmaze API (free, no key)
  if (wantsMoviesTvApi && cleanEntityTitle.length >= 2) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(cleanEntityTitle)}`,
            { headers: { 'User-Agent': 'GearOn-Research/1.0' }, signal: AbortSignal.timeout(1200) }
          );
          if (!res.ok) return;
          const items: any[] = await res.json();
          for (const entry of (Array.isArray(items) ? items : []).slice(0, 2)) {
            const show = entry?.show;
            const title = sanitizeExternalText(show?.name || '', 90);
            const url = String(show?.url || '').trim();
            if (!title || !isSafeHttpsUrl(url)) continue;
            const metaParts: string[] = [];
            if (show?.premiered) metaParts.push(`estreia: ${show.premiered}`);
            if (show?.status) metaParts.push(`status: ${show.status}`);
            if (typeof show?.rating?.average === 'number') metaParts.push(`nota TVmaze: ${show.rating.average}/10`);
            const net = show?.network?.name || show?.webChannel?.name;
            if (net) metaParts.push(`onde: ${net}`);
            if (Array.isArray(show?.genres) && show.genres.length > 0) metaParts.push(show.genres.slice(0, 3).join('/'));
            const summary = show?.summary ? ` — ${sanitizeExternalText(show.summary.replace(/<[^>]+>/g, ' '), 190)}` : '';
            snippets.push(`[TVmaze Séries — ${title}]: ${metaParts.join(' · ')}${summary}`);
            sources.push({ title: `TVmaze: ${title}`, uri: url });
            const poster = show?.image?.medium || show?.image?.original || '';
            const safeImg = normalizeImageUrl(poster, url);
            if (safeImg && visualItems.length < 6) {
              visualItems.push({ title, imageUrl: safeImg, pageUrl: url, source: 'TVmaze' });
            }
          }
        } catch {}
      })()
    );

    // 12c. Movies — iTunes BR Search API (free, no key)
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://itunes.apple.com/search?term=${encodeURIComponent(cleanEntityTitle)}&entity=movie&limit=2&country=br`,
            { signal: AbortSignal.timeout(1200) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          const results = Array.isArray(data?.results) ? data.results : [];
          for (const m of results.slice(0, 2)) {
            const title = sanitizeExternalText(m?.trackName || '', 90);
            const url = String(m?.trackViewUrl || '').trim();
            if (!title || !isSafeHttpsUrl(url)) continue;
            const metaParts: string[] = [];
            if (m?.releaseDate) metaParts.push(`lançamento: ${String(m.releaseDate).slice(0, 10)}`);
            if (m?.artistName) metaParts.push(`direção: ${sanitizeExternalText(m.artistName, 50)}`);
            if (m?.primaryGenreName) metaParts.push(m.primaryGenreName);
            if (typeof m?.trackTimeMillis === 'number') metaParts.push(`${Math.round(m.trackTimeMillis / 60000)} min`);
            const desc = m?.longDescription ? ` — ${sanitizeExternalText(m.longDescription, 170)}` : '';
            snippets.push(`[iTunes Filmes — ${title}]: ${metaParts.join(' · ')}${desc}`);
            sources.push({ title: `Apple TV / iTunes: ${title}`, uri: url });
            const art = typeof m?.artworkUrl100 === 'string' ? m.artworkUrl100.replace('100x100bb', '400x400bb') : '';
            const safeImg = normalizeImageUrl(art, url);
            if (safeImg && visualItems.length < 6) {
              visualItems.push({ title, imageUrl: safeImg, pageUrl: url, source: 'Apple TV' });
            }
          }
        } catch {}
      })()
    );
  }

  // 12d. Video Games — Steam Store BR Search API + specialized patch/update news query
  if (wantsGamesApi && cleanEntityTitle.length >= 2) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(cleanEntityTitle)}&l=brazilian&cc=br`,
            { headers: { 'User-Agent': 'GearOn-Research/1.0' }, signal: AbortSignal.timeout(1200) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          const items = Array.isArray(data?.items) ? data.items : [];
          for (const g of items.slice(0, 3)) {
            const title = sanitizeExternalText(g?.name || '', 90);
            const appId = Number(g?.id || 0);
            if (!title || !appId) continue;
            const url = `https://store.steampowered.com/app/${appId}/`;
            const priceText =
              g?.price && typeof g.price.final === 'number'
                ? `R$ ${(g.price.final / 100).toFixed(2).replace('.', ',')}${g.price.discount_percent ? ` (-${g.price.discount_percent}%)` : ''}`
                : 'preço/gratuidade não informado';
            const plats = g?.platforms
              ? Object.entries(g.platforms)
                  .filter(([, v]) => Boolean(v))
                  .map(([k]) => k)
                  .join(', ')
              : '';
            snippets.push(`[Steam Oficial — ${title}]: ${priceText}${plats ? ` · plataformas: ${plats}` : ''} · appid ${appId}`);
            sources.push({ title: `Steam: ${title}`, uri: url });
            const safeImg = normalizeImageUrl(g?.tiny_image || '', url);
            if (safeImg && visualItems.length < 6) {
              visualItems.push({ title, imageUrl: safeImg, pageUrl: url, source: 'Steam' });
            }
          }
        } catch {}
      })()
    );
    if (/\b(patch|atualiz|season|dlc|nerf|buff|lan[çc]amento|novidade|not[ií]cia)\b/i.test(query)) {
      tasks.push(
        (async () => {
          try {
            const q = `${cleanEntityTitle} patch update`;
            const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
            const res = await fetch(url, {
              headers: { 'User-Agent': 'GearOn-Research/1.0' },
              signal: AbortSignal.timeout(1250),
            });
            if (!res.ok) return;
            const xml = await res.text();
            for (const itemXml of (xml.match(/<item>[\s\S]*?<\/item>/g) || []).slice(0, 3)) {
              const title = decodeBasicEntities(itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
              const link = decodeBasicEntities(itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
              const pub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
              const sourceName = decodeBasicEntities(itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || 'Games News');
              if (!title || !link.startsWith('http')) continue;
              snippets.push(`[Atualização Games — ${sourceName}${pub ? ` (${pub.slice(0, 16)})` : ''}]: ${title}`);
              sources.push({ title: `${sourceName}: ${title.slice(0, 68)}`, uri: link });
            }
          } catch {}
        })()
      );
      tasks.push(
        (async () => {
          try {
            const q = `${cleanEntityTitle} patch notes`;
            const url = `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&mkt=pt-BR`;
            const res = await fetch(url, {
              headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GearOn-Research/1.0)' },
              signal: AbortSignal.timeout(1250),
            });
            if (!res.ok) return;
            const xml = await res.text();
            for (const itemXml of (xml.match(/<item>[\s\S]*?<\/item>/g) || []).slice(0, 3)) {
              const title = decodeBasicEntities(itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
              const link = decodeBasicEntities(itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
              const pub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '';
              const sourceName = decodeBasicEntities(itemXml.match(/<news:Source>([\s\S]*?)<\/news:Source>/)?.[1] || 'Bing Games');
              if (!title || !link.startsWith('http') || !hasEntityRelevance(title)) continue;
              snippets.push(`[Atualização Games — ${sourceName}${pub ? ` (${pub.slice(0, 16)})` : ''}]: ${title}`);
              sources.push({ title: `${sourceName}: ${title.slice(0, 68)}`, uri: link });
            }
          } catch {}
        })()
      );
    }
  }

  // 12e. Science & Academic Papers — OpenAlex & arXiv (complements CrossRef)
  if (wantsScienceApi) {
    const rawScienceQuery = cleanEntityTitle.length >= 3 ? cleanEntityTitle : searchTerms;
    const scienceQuery = buildAlternativeSearchQuery(rawScienceQuery) || rawScienceQuery;
    const wantsRecentPaper = /\b(recentes?|novos?|novas?|202[4-9]|atua(?:l|is))\b/i.test(query);
    const arxivTerms = scienceQuery
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !rssStopWords.has(w) && !/^(?:the|and|for|with|from|into|over)$/.test(w))
      .slice(0, 4);
    const arxivQueryExpr =
      arxivTerms.length >= 2
        ? arxivTerms.map((w) => `all:${encodeURIComponent(w)}`).join('+AND+')
        : `all:${encodeURIComponent(scienceQuery)}`;
    const arxivSort = wantsRecentPaper ? 'sortBy=submittedDate&sortOrder=descending' : 'sortBy=relevance';
    const openAlexSort = wantsRecentPaper ? 'publication_date:desc' : 'relevance_score:desc';
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://api.openalex.org/works?search=${encodeURIComponent(scienceQuery)}&per-page=3&sort=${openAlexSort}`,
            { headers: { 'User-Agent': 'GearOn-Research/1.0 (mailto:research@nexusbye.app)' }, signal: AbortSignal.timeout(1500) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          for (const w of (Array.isArray(data?.results) ? data.results : []).slice(0, 3)) {
            const title = sanitizeExternalText(w?.title || '', 150);
            const url = String(w?.doi || w?.id || '').trim();
            if (!title || !isSafeHttpsUrl(url)) continue;
            const year = w?.publication_year || '';
            const cited = typeof w?.cited_by_count === 'number' ? `${w.cited_by_count} citações` : '';
            const author = w?.authorships?.[0]?.author?.display_name || '';
            snippets.push(
              `[OpenAlex${year ? ` (${year})` : ''}${author ? ` — ${author}` : ''}]: ${title}${cited ? ` · ${cited}` : ''}`
            );
            sources.push({ title: `OpenAlex: ${title.slice(0, 64)}`, uri: url });
          }
        } catch {}
      })()
    );
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://export.arxiv.org/api/query?search_query=${arxivQueryExpr}&start=0&max_results=2&${arxivSort}`,
            { headers: { 'User-Agent': 'GearOn-Research/1.0' }, signal: AbortSignal.timeout(1500) }
          );
          if (!res.ok) return;
          const xml = await res.text();
          for (const entry of (xml.match(/<entry>[\s\S]*?<\/entry>/g) || []).slice(0, 2)) {
            const title = decodeBasicEntities(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').slice(0, 140);
            const idUrl = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] || '').trim().replace(/^http:\/\//i, 'https://');
            const pub = (entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] || '').slice(0, 10);
            const summary = decodeBasicEntities(entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] || '').slice(0, 180);
            if (!title || !isSafeHttpsUrl(idUrl)) continue;
            snippets.push(`[arXiv${pub ? ` (${pub})` : ''}]: ${title}${summary ? ` — ${summary}` : ''}`);
            sources.push({ title: `arXiv: ${title.slice(0, 64)}`, uri: idUrl });
          }
        } catch {}
      })()
    );
    // 12e-space. Spaceflight News API v4 (zero-key NASA/ESA/SpaceX/JWST/astronomy primary aggregator)
    if (/\b(james\s+webb|jwst|telesc[oó]pio|nasa|esa|spacex|starship|artemis|exoplaneta|k2[\s-]?18b|astronomia|astrof[ií]sica|buraco\s+negro|gal[aá]xia|foguete|marte|saturno|j[uú]piter|espa[çc]o|espacial|miss[aã]o)\b/i.test(query)) {
      const spaceQuery =
        /\b(?:james\s+webb|jwst)\b/i.test(query)
          ? 'James Webb'
          : /\bk2[\s-]?18b\b/i.test(query)
            ? 'K2-18b'
            : /\bartemis\b/i.test(query)
              ? 'Artemis'
              : /\bstarship\b/i.test(query)
                ? 'Starship'
                : scienceQuery;
      tasks.push(
        (async () => {
          try {
            const res = await fetch(
              `https://api.spaceflightnewsapi.net/v4/articles/?search=${encodeURIComponent(spaceQuery)}&limit=4`,
              { headers: { 'User-Agent': 'GearOn-Research/1.0' }, signal: AbortSignal.timeout(1400) }
            );
            if (!res.ok) return;
            const data: any = await res.json();
            for (const art of (Array.isArray(data?.results) ? data.results : []).slice(0, 4)) {
              const title = sanitizeExternalText(art?.title || '', 150);
              const url = String(art?.url || '').trim();
              const pub = String(art?.published_at || '').slice(0, 10);
              const site = sanitizeExternalText(art?.news_site || 'Space News', 40);
              const summary = sanitizeExternalText(art?.summary || '', 220);
              if (!title || !isSafeHttpsUrl(url)) continue;
              snippets.unshift(
                `[Spaceflight News — ${site}${pub ? ` (${pub})` : ''}]: ${title}${summary ? ` — ${summary}` : ''} (${url})`
              );
              sources.unshift({ title: `${site}: ${title.slice(0, 64)}`, uri: url });
            }
          } catch {}
        })()
      );
    }
  }

  // 12e-tech. Hacker News Algolia (zero-key fresh tech/AI/company primary launch & news feed)
  if (universalDomains.includes('tech_dev') && (hasNewsSignal || freshness.needsSearch)) {
    const hnTarget = cleanEntityTitle.length >= 2 ? cleanEntityTitle : searchTerms;
    const hnQuery = hnTarget
      .replace(/\b(?:novidades|recentes?|ultimas?|últimas?|dezembro|novembro|outubro|hoje|agora|envolvendo|novos?|modelos?|de|da|do|em|202\d)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'AI';
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(hnQuery)}&tags=story&hitsPerPage=6`,
            { headers: { 'User-Agent': 'GearOn-Research/1.0' }, signal: AbortSignal.timeout(1300) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          const hits = (Array.isArray(data?.hits) ? data.hits : []).filter((h: any) => h?.url && h?.title && (Number(h?.points) >= 15 || Number(h?.num_comments) >= 8));
          for (const h of hits.slice(0, 4)) {
            const title = sanitizeExternalText(h.title, 140);
            const url = String(h.url).trim();
            const pub = String(h.created_at || '').slice(0, 10);
            if (!title || !isSafeHttpsUrl(url)) continue;
            snippets.push(`[Hacker News${pub ? ` (${pub})` : ''} · ${h.points || 0} pts]: ${title} (${url})`);
            sources.push({ title: `Tech/HN: ${title.slice(0, 64)}`, uri: url });
          }
        } catch {}
      })()
    );
  }

  // 12f. Sports — GE Globo Esportes live RSS
  if (wantsSportsApi) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch('https://ge.globo.com/rss/ge/', {
            headers: { 'User-Agent': 'GearOn-Sports/1.0' },
            signal: AbortSignal.timeout(1250),
          });
          if (!res.ok) return;
          const xml = await res.text();
          const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
          const isGeneralSportsQuery = cleanEntityWords.length === 0 || /^(?:esportes?|futebol|noticias?)$/i.test(cleanEntityTitle);
          const matched = items.filter((itemXml) => {
            const title = decodeBasicEntities(itemXml.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/)?.[1] || '');
            return isGeneralSportsQuery ? true : matchesQueryLoose(title);
          });
          const picked = (matched.length > 0 ? matched : isGeneralSportsQuery ? items : []).slice(0, isDeep ? 4 : 3);
          for (const itemXml of picked) {
            const title = decodeBasicEntities(itemXml.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/)?.[1] || '').trim();
            const link = decodeBasicEntities(itemXml.match(/<link>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/)?.[1] || '').trim();
            const pub = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]?.trim() || '';
            if (!title || !isSafeHttpsUrl(link)) continue;
            snippets.push(`[GE Esportes${pub ? ` (${pub.slice(0, 16)})` : ''}]: ${title}`);
            sources.push({ title: `GE: ${title.slice(0, 68)}`, uri: link });
          }
        } catch {}
      })()
    );
  }

  // 12g. History, Geography, Companies & Public Figures — Wikidata structured entity descriptions
  if (wantsEntityApi && cleanEntityTitle.length >= 2) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(cleanEntityTitle)}&language=pt&uselang=pt&format=json&limit=2`,
            { headers: { 'User-Agent': 'GearOn-Research/1.0' }, signal: AbortSignal.timeout(1000) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          for (const ent of (Array.isArray(data?.search) ? data.search : []).slice(0, 2)) {
            const label = sanitizeExternalText(ent?.label || '', 80);
            const desc = sanitizeExternalText(ent?.description || '', 160);
            const url = String(ent?.concepturi || (ent?.id ? `https://www.wikidata.org/wiki/${ent.id}` : '')).replace(/^http:\/\//i, 'https://');
            if (!label || !desc || !isSafeHttpsUrl(url)) continue;
            snippets.push(`[Wikidata — ${label}]: ${desc}`);
            sources.push({ title: `Wikidata: ${label}`, uri: url });
          }
        } catch {}
      })()
    );
  }

  // 12h. Optional Key-Gated Specialized APIs (server-side env vars; zero cost/latency when unset)
  const tmdbKey = process.env.TMDB_API_KEY?.trim();
  if (tmdbKey && wantsMoviesTvApi && cleanEntityTitle.length >= 2) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://api.themoviedb.org/3/search/multi?query=${encodeURIComponent(cleanEntityTitle)}&language=pt-BR&api_key=${encodeURIComponent(tmdbKey)}`,
            { signal: AbortSignal.timeout(1300) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          for (const item of (Array.isArray(data?.results) ? data.results : []).filter((r: any) => r?.media_type === 'movie' || r?.media_type === 'tv').slice(0, 2)) {
            const title = sanitizeExternalText(item.title || item.name || '', 90);
            const relDate = item.release_date || item.first_air_date || '';
            const vote = typeof item.vote_average === 'number' && item.vote_average > 0 ? `${item.vote_average.toFixed(1)}/10` : '';
            const url = `https://www.themoviedb.org/${item.media_type}/${item.id}`;
            if (!title || !item.id) continue;
            const overview = item.overview ? ` — ${sanitizeExternalText(item.overview, 190)}` : '';
            snippets.push(`[TMDB (${item.media_type === 'tv' ? 'Série' : 'Filme'}) — ${title}]: ${[relDate ? `lançamento: ${relDate}` : '', vote ? `nota: ${vote}` : ''].filter(Boolean).join(' · ')}${overview}`);
            sources.push({ title: `TMDB: ${title}`, uri: url });
          }
        } catch {}
      })()
    );
  }

  const igdbClient = process.env.IGDB_CLIENT_ID?.trim();
  const igdbToken = process.env.IGDB_ACCESS_TOKEN?.trim();
  if (igdbClient && igdbToken && wantsGamesApi && cleanEntityTitle.length >= 2) {
    tasks.push(
      (async () => {
        try {
          const safeTerm = cleanEntityTitle.replace(/"/g, '').slice(0, 60);
          const res = await fetch('https://api.igdb.com/v4/games', {
            method: 'POST',
            headers: {
              'Client-ID': igdbClient,
              Authorization: `Bearer ${igdbToken}`,
              'Content-Type': 'text/plain',
            },
            body: `search "${safeTerm}"; fields name,summary,first_release_date,rating,url; limit 2;`,
            signal: AbortSignal.timeout(1300),
          });
          if (!res.ok) return;
          const items: any[] = await res.json();
          for (const g of (Array.isArray(items) ? items : []).slice(0, 2)) {
            const title = sanitizeExternalText(g?.name || '', 90);
            const url = String(g?.url || '').trim();
            if (!title || !isSafeHttpsUrl(url)) continue;
            const rel = g?.first_release_date ? new Date(g.first_release_date * 1000).toISOString().slice(0, 10) : '';
            const rating = typeof g?.rating === 'number' ? `nota IGDB: ${Math.round(g.rating)}/100` : '';
            const sum = g?.summary ? ` — ${sanitizeExternalText(g.summary, 180)}` : '';
            snippets.push(`[IGDB — ${title}]: ${[rel ? `lançamento: ${rel}` : '', rating].filter(Boolean).join(' · ')}${sum}`);
            sources.push({ title: `IGDB: ${title}`, uri: url });
          }
        } catch {}
      })()
    );
  }

  const gnewsKey = process.env.GNEWS_API_KEY?.trim();
  if (gnewsKey && (wantsNews || wantsMoviesTvApi || wantsGamesApi || freshness.needsSearch)) {
    tasks.push(
      (async () => {
        try {
          const q = cleanEntityTitle.length >= 2 ? cleanEntityTitle : searchTerms;
          const res = await fetch(
            `https://gnews.io/api/v4/search?q=${encodeURIComponent(q)}&max=4&apikey=${encodeURIComponent(gnewsKey)}`,
            { signal: AbortSignal.timeout(1250) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          for (const art of (Array.isArray(data?.articles) ? data.articles : []).slice(0, 4)) {
            const title = sanitizeExternalText(art?.title || '', 120);
            const url = String(art?.url || '').trim();
            const pub = String(art?.publishedAt || '').slice(0, 10);
            const src = sanitizeExternalText(art?.source?.name || 'GNews', 40);
            if (!title || !isSafeHttpsUrl(url)) continue;
            snippets.push(`[GNews — ${src}${pub ? ` (${pub})` : ''}]: ${title}${art?.description ? ` — ${sanitizeExternalText(art.description, 160)}` : ''}`);
            sources.push({ title: `${src}: ${title.slice(0, 64)}`, uri: url });
          }
        } catch {}
      })()
    );
  }

  const braveKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (braveKey) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(searchTerms)}&count=4`,
            { headers: { Accept: 'application/json', 'X-Subscription-Token': braveKey }, signal: AbortSignal.timeout(1300) }
          );
          if (!res.ok) return;
          const data: any = await res.json();
          for (const r of (Array.isArray(data?.web?.results) ? data.web.results : []).slice(0, 4)) {
            const title = sanitizeExternalText(r?.title || '', 120);
            const url = String(r?.url || '').trim();
            const age = r?.age ? ` (${sanitizeExternalText(r.age, 24)})` : '';
            if (!title || !isSafeHttpsUrl(url)) continue;
            snippets.push(`[Brave Search${age} — ${title}]: ${sanitizeExternalText(r?.description || '', 190)}`);
            sources.push({ title: title.slice(0, 68), uri: url });
          }
        } catch {}
      })()
    );
  }

  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (tavilyKey) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch('https://api.tavily.com/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              api_key: tavilyKey,
              query: searchTerms,
              search_depth: isDeep ? 'advanced' : 'basic',
              max_results: isDeep ? 5 : 3,
              include_answer: false,
            }),
            signal: AbortSignal.timeout(1450),
          });
          if (!res.ok) return;
          const data: any = await res.json();
          for (const r of (Array.isArray(data?.results) ? data.results : []).slice(0, isDeep ? 5 : 3)) {
            const title = sanitizeExternalText(r?.title || '', 120);
            const url = String(r?.url || '').trim();
            const pub = r?.published_date ? ` (${String(r.published_date).slice(0, 10)})` : '';
            if (!title || !isSafeHttpsUrl(url)) continue;
            snippets.push(`[Tavily${pub} — ${title}]: ${sanitizeExternalText(r?.content || '', 220)}`);
            sources.push({ title: title.slice(0, 68), uri: url });
          }
        } catch {}
      })()
    );
  }

  // Adaptive two-speed parallel race:
  // - finishes ASAP once enough rich sources arrive (faster!)
  // - on specialized-domain queries (AniList/Jikan/TVmaze/iTunes/Steam/OpenAlex/arXiv/GE/TMDB/IGDB), waits briefly for a specialized hit before early-exiting
  const softStartMs = isDeep ? 900 : hasSpecializedApi ? 750 : 480;
  const hardCapMs = isDeep ? 1700 : hasSpecializedApi ? 1550 : 920;
  const enoughSnippets = isDeep ? 12 : 6;
  const enoughSources = isDeep ? 7 : 4;
  const hasSpecializedHit = () =>
    snippets.some((s) => /^\[(?:anilist|tmdb|igdb|myanimelist\/jikan|steam oficial|tvmaze s[eé]ries|itunes filmes|openalex|arxiv|spaceflight news|bbc world|notícia internacional - (?:reuters|ap|bbc)|hacker news|ge esportes|atualiza[çc][aã]o games|notícia global|tavily|brave search|gnews)/i.test(s));

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      clearInterval(checkTimer);
      resolve();
    };
    const hardTimer = setTimeout(finish, hardCapMs);
    const raceStart = Date.now();
    const checkTimer = setInterval(() => {
      const elapsed = Date.now() - raceStart;
      if (
        elapsed >= softStartMs &&
        snippets.length >= enoughSnippets &&
        sources.length >= enoughSources &&
        (!hasSpecializedApi || hasSpecializedHit())
      ) {
        finish();
      }
    }, 60);
    Promise.allSettled(tasks).then(finish);
  });

  // Deduplicate snippets & sources to pack more unique facts into fewer tokens
  const seenSnippets = new Set<string>();
  const uniqueSnippets: string[] = [];
  for (const s of snippets) {
    const key = s.toLowerCase().replace(/\s+/g, ' ').slice(0, 95);
    if (seenSnippets.has(key)) continue;
    seenSnippets.add(key);
    uniqueSnippets.push(s);
  }
  const seenSourceUris = new Set<string>();
  const uniqueSources: Array<{ title: string; uri: string }> = [];
  for (const src of sources) {
    const uriKey = String(src.uri || '').trim().toLowerCase().replace(/\/+$/, '');
    if (!uriKey || seenSourceUris.has(uriKey)) continue;
    seenSourceUris.add(uriKey);
    uniqueSources.push(src);
  }

  // Lightweight fallback retry with alternative / EN-translated terms when the first sweep comes back sparse
  if (uniqueSnippets.length < 2 && uniqueSources.length < 2 && !isGenericHeadlineQuery) {
    const altQuery = buildAlternativeSearchQuery(searchTerms);
    if (altQuery && altQuery.toLowerCase() !== searchTerms.toLowerCase()) {
      await Promise.allSettled([
        (async () => {
          try {
            const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(altQuery)}&utf8=&format=json&srlimit=3`;
            const res = await fetch(url, { signal: AbortSignal.timeout(700) });
            if (!res.ok) return;
            const data: any = await res.json();
            for (const hit of (data?.query?.search || []).slice(0, 3)) {
              const cleanSnippet = (hit.snippet || '').replace(/<[^>]+>/g, '');
              if (!hasEntityRelevance(`${hit.title} ${cleanSnippet}`)) continue;
              const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`;
              const uriKey = pageUrl.toLowerCase().replace(/\/+$/, '');
              if (seenSourceUris.has(uriKey)) continue;
              seenSourceUris.add(uriKey);
              uniqueSnippets.push(`[Re-busca Wikipedia (EN) — ${hit.title}]: ${cleanSnippet}`);
              uniqueSources.push({ title: `Wikipedia (EN): ${hit.title}`, uri: pageUrl });
            }
          } catch {}
        })(),
        (async () => {
          try {
            const url = `https://news.google.com/rss/search?q=${encodeURIComponent(altQuery)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
            const res = await fetch(url, {
              headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NexusAI-Research/1.0)' },
              signal: AbortSignal.timeout(700),
            });
            if (!res.ok) return;
            const xml = await res.text();
            for (const itemXml of (xml.match(/<item>[\s\S]*?<\/item>/g) || []).slice(0, 3)) {
              const title = decodeBasicEntities(itemXml.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '');
              const link = decodeBasicEntities(itemXml.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim();
              const sourceName = decodeBasicEntities(itemXml.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || 'Google Notícias');
              if (!title || !link.startsWith('http')) continue;
              const uriKey = link.toLowerCase().replace(/\/+$/, '');
              if (seenSourceUris.has(uriKey)) continue;
              seenSourceUris.add(uriKey);
              uniqueSnippets.push(`[Re-busca Notícias — ${sourceName}]: ${title}`);
              uniqueSources.push({ title: `${sourceName}: ${title.slice(0, 68)}`, uri: link });
            }
          } catch {}
        })(),
      ]);
    }
  }

  // Deep research enhancement: read fuller excerpts from the top 3 authoritative HTTPS sources in parallel
  if (isDeep && uniqueSources.length > 0) {
    const topForExcerpt = [...uniqueSources]
      .filter((s) => isSafeHttpsUrl(s.uri))
      .sort((a, b) => scoreSourceAuthority(b.uri) - scoreSourceAuthority(a.uri))
      .slice(0, 3);
    if (topForExcerpt.length > 0) {
      const excerptResults = await Promise.allSettled(
        topForExcerpt.map(async (src) => {
          const excerpt = await fetchReadablePageExcerpt(src.uri, 1050);
          if (!excerpt) return '';
          const host = extractSourceLabel(src.uri) || src.title;
          return `[Trecho aprofundado — ${host}]: ${excerpt}`;
        })
      );
      for (const r of excerptResults) {
        if (r.status === 'fulfilled' && r.value) {
          uniqueSnippets.push(r.value);
        }
      }
    }
  }

  // Relevance filter: rank snippets by exact entity/query overlap + authority + quality and drop noisy tail
  const rankingTerms = cleanEntityWords.length > 0 ? cleanEntityWords : meaningfulTermWords;
  const rankedSnippets =
    uniqueSnippets.length > 3
      ? [...uniqueSnippets]
          .map((text, idx) => ({ text, score: scoreSnippetRelevance(text, rankingTerms), idx }))
          .filter((item) => item.score > -1.2)
          .sort((a, b) => b.score - a.score || a.idx - b.idx)
          .slice(0, isDeep ? 16 : 12)
          .map((item) => item.text)
      : uniqueSnippets;

  const result: SearchSweepResult = {
    context:
      rankedSnippets.length > 0
        ? `[${isDeep ? 'PESQUISA AVANÇADA MULTI-FONTES (MODO PROFUNDO)' : 'PESQUISA RÁPIDA EM TEMPO REAL'} — Referência: ${dateBucket} — ${uniqueSources.length} fontes]\n${rankedSnippets.join('\n')}`
        : '',
    sources: uniqueSources,
    visualItems: visualItems.slice(0, isDeep ? 8 : 6),
    adaptedQuery: searchTerms,
  };

  if (rankedSnippets.length > 0) {
    pruneSearchContextCache(160);
    const nowDone = Date.now();
    const ttlMs = getSearchCacheTtlMs(freshness);
    const staleWindowMs = getSearchCacheStaleWindowMs(freshness);
    searchContextCache.set(cacheKey, {
      expiresAt: nowDone + ttlMs,
      staleUntil: nowDone + Math.max(ttlMs, staleWindowMs),
      result,
    });
  }

  return result;
  })();

  searchInFlight.set(cacheKey, sweepPromise);
  try {
    const resolved = await sweepPromise;
    return { ...resolved, cacheHit: false, dedupHit: false };
  } finally {
    searchInFlight.delete(cacheKey);
  }
}

// Extract specific real product/visual cards via DuckDuckGo Images (br-pt) + real store price extraction
function cleanVisualProductQuery(raw: string): string {
  return String(raw || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(
      /\b(?:quanto\s+(?:custa|t[aá]|esta|está|sai|vale|custa\s+um|custa\s+uma)|qual\s+[eé]?\s*(?:o|a)?\s*(?:pre[cç]o|valor)|m[eé]dia\s+de\s+pre[cç]o|faixa\s+de\s+pre[cç]o|pre[cç]os?|valores?|valor|onde\s+comprar|quero\s+(?:ver|comprar|saber)|me\s+(?:mostr[ae]|fal[ae]|diz|diga|pass[ae])|mostr[ae]|exemplos?|fotos?|imagens?|imagem|por\s+favor|pfv|hoje|agora|no\s+brasil|em\s+m[eé]dia|uma|uns|umas|um|de|do|da|dos|das|o|a|os|as|para|pra|pro|com|sobre)\b/gi,
      ' '
    )
    .replace(/[?!.,;:()\[\]"']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getSpecificTokens(cleanQuery: string): string[] {
  const norm = cleanQuery
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const stop = new Set([
    'para', 'como', 'qual', 'quais', 'quem', 'onde', 'quando', 'tipo', 'modelo',
    'original', 'novo', 'nova', 'usado', 'usada', 'barato', 'caro', 'melhor',
    'comprar', 'loja', 'site', 'internet', 'aqui', 'esse', 'essa', 'isso', 'este',
  ]);
  const modelLetters = new Set(['s', 'x', 'z', 'a', 'm', 'g', 'c', 'e', 'r']);
  return Array.from(
    new Set(
      norm
        .split(/\s+/)
        .filter((t, idx, arr) => {
          if (/^\d+$/.test(t)) return t.length >= 1;
          if (t.length >= 2) return !stop.has(t);
          // Keep single-letter model suffixes like "Series S" / "Series X" / "One S" / "One X"
          return t.length === 1 && modelLetters.has(t) && idx > 0 && /^(series|one|model|galaxy|pixel|iphone|ipad|tab|flip|fold|watch|rog|ally|edge|moto|ryzen|core)$/.test(arr[idx - 1]);
        })
    )
  ).slice(0, 7);
}

function matchesSpecificSubject(candidateText: string, tokens: string[]): { ok: boolean; score: number } {
  if (tokens.length === 0) return { ok: true, score: 1 };
  const norm = String(candidateText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[-_/+]+/g, ' ');
  const digitTokens = tokens.filter((t) => /\d/.test(t));
  for (const dt of digitTokens) {
    const esc = dt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`(?:^|[^0-9a-z])${esc}(?:$|[^0-9a-z])`, 'i').test(norm)) {
      return { ok: false, score: 0 };
    }
  }
  let hits = 0;
  for (const t of tokens) {
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[^a-z0-9])${esc}(?:[^a-z0-9]|$)`, 'i').test(norm) || (t.length >= 4 && norm.includes(t))) {
      hits += 1;
    }
  }
  const ratio = hits / tokens.length;
  const required = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.7);
  return { ok: hits >= required, score: ratio + hits * 0.1 };
}

function formatCurrencyPrice(amount: number, currency = 'BRL'): string | undefined {
  if (!Number.isFinite(amount) || amount < 5 || amount >= 500_000) return undefined;
  const cur = currency.toUpperCase();
  const prefix = cur === 'USD' ? 'US$ ' : cur === 'EUR' ? '€ ' : 'R$ ';
  return `${prefix}${amount.toLocaleString('pt-BR', {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function parseLocalizedNumber(raw: string): number {
  const cleaned = String(raw || '').trim().replace(/[^\d.,]/g, '');
  if (!cleaned) return NaN;
  const normalized =
    cleaned.includes(',') && cleaned.includes('.')
      ? cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '')
      : cleaned.includes(',')
      ? cleaned.replace(',', '.')
      : cleaned;
  return parseFloat(normalized);
}

function isPlausiblePriceForQuery(query: string, amount: number, currency = 'BRL'): boolean {
  if (!Number.isFinite(amount) || amount < 10 || amount >= 500_000) return false;
  if (currency.toUpperCase() !== 'BRL') return true;
  const q = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (
    /\b(ps5|playstation\s*5|xbox(?:\s+series(?:\s+[sx])?)?)\b/.test(q) &&
    !/\b(jogo|game|controle|cabo|capa|suporte|headset|fone|gift\s*card|assinatura|fonte|bateria)\b/.test(q)
  ) {
    return amount >= 1200 && amount <= 11500;
  }
  if (/\b(geladeira|refrigerador)\b/.test(q) && !/\b(borracha|prateleira|gaveta|filtro|peca|tampa|im[aã]|miniatura)\b/.test(q)) {
    return amount >= 900 && amount <= 40000;
  }
  if (/\b(fog[aã]o|cooktop|maquina\s+de\s+lavar|lavadora)\b/.test(q)) {
    return amount >= 450 && amount <= 25000;
  }
  if (/\b(iphone)\b/.test(q) && !/\b(capa|capinha|pelicula|cabo|carregador|fone|airpods|case)\b/.test(q)) {
    return amount >= 900 && amount <= 25000;
  }
  if (/\b(celular|smartphone|galaxy|xiaomi|motorola)\b/.test(q) && !/\b(capa|capinha|pelicula|cabo|carregador|fone|case)\b/.test(q)) {
    return amount >= 300 && amount <= 25000;
  }
  if (/\b(notebook|laptop|macbook)\b/.test(q) && !/\b(bolsa|capa|mochila|carregador|fonte|base|suporte|teclado|mouse)\b/.test(q)) {
    return amount >= 900 && amount <= 45000;
  }
  if (/\b(tv|televisao|smart\s+tv)\b/.test(q) && !/\b(suporte|controle|cabo|antena|rack|painel)\b/.test(q)) {
    return amount >= 500 && amount <= 50000;
  }
  if (/\b(tenis|sneaker|chuteira|bota)\b/.test(q) && !/\b(cadarco|palmilha|meia|limpeza|spray|protetor)\b/.test(q)) {
    return amount >= 70 && amount <= 15000;
  }
  return true;
}

function isAccessoryOrWrongCategory(title: string, categoryName: string, query: string): boolean {
  const qNorm = query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const tNorm = `${title} ${categoryName}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  const wantsGameOrAccessory = /\b(jogo|games?|controle|dualsense|capa|capinha|pelicula|cabo|carregador|fonte|suporte|adesivo|skin|case|cadarco|palmilha|meia|borracha|prateleira|gaveta|filtro|peca|miniatura|boneco|chaveiro|camiseta|caneca|poster|bolsa|mochila|headset|fone|cooler|base|adaptador|manual)\b/.test(
    qNorm
  );
  if (wantsGameOrAccessory) return false;

  // Reject used / refurbished listings unless explicitly requested
  const wantsUsed = /\b(usado|usada|seminovo|seminova|recondicionado|recondicionada|vitrine|mostruario|trocafone)\b/.test(qNorm);
  if (!wantsUsed && /\b(usado|usada|seminovo|seminova|recondicionado|recondicionada|vitrine|mostruario|refurbished)\b/.test(tNorm)) {
    return true;
  }

  const catNorm = categoryName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const isConsoleCategory = /\bconsole\s+de\s+video\s+game\b/.test(catNorm) || /\bconsoles?\b/.test(catNorm);

  // Reject explicit game/accessory categories from marketplaces (never reject "Console de Video Game")
  if (
    !isConsoleCategory &&
    /\b(jogos?\b|games?\b|acessorios|capas|peliculas|cabos|carregadores|controles|pecas|brinquedos|livros|roupas|calcados\s+infantis)\b/.test(
      catNorm
    ) &&
    !/\b(tenis|sapato|chuteira|bota|sandalia|chinelo|camisa|camiseta|jaqueta|moletom)\b/.test(qNorm)
  ) {
    return true;
  }

  // Always block parts/power supplies/cables/controllers/standalone games even if mis-tagged as Console
  if (
    /\b(fonte\s+(?:xbox|ps\d|playstation|nintendo)|cabo\s+(?:hdmi|usb|forca|energia)|carregador\s+de\s+controle|suporte\s+(?:vertical|horizontal|parede)|cooler\s+para|capa\s+silicone|pelicula|adesivo|skin\s+para|controle\s+sem\s+fio\s+(?:xbox|ps\d|dualsense)\s*$)\b/.test(
      tNorm
    )
  ) {
    return true;
  }

  // Inside Console category, still reject standalone game listings like "Sonic Superstars - Xbox Series X"
  if (
    isConsoleCategory &&
    !/\b(bundle|console|825\s*gb|512\s*gb|1\s*tb|2\s*tb|slim|digital|all[\s-]?digital|oled|lite|ally|deck)\b/.test(tNorm) &&
    /\b(sonic|superstars|spider[\s-]*man|marvel|forza|horizon|gran\s+turismo|mario|zelda|minecraft|ea\s*fc|fifa|god\s+of\s+war|gta|last\s+of\s+us|call\s+of\s+duty|elden\s+ring|resident\s+evil|cyberpunk|red\s+dead|hogwarts|mortal\s+kombat|street\s+fighter|assassins?\s+creed)\b/.test(
      tNorm
    )
  ) {
    return true;
  }

  // Reject "para PS5 / para iPhone / jogo / capa / película" etc. when user asked for the main product
  if (
    !isConsoleCategory &&
    /\b(?:para\s+(?:ps\d|playstation|xbox|nintendo|switch|iphone|samsung|galaxy|xiaomi|motorola|geladeira|tv|notebook)|jogo\b|dlc\b|spider[\s-]*man|marvel(?:'s)?|forza\b|horizon\b|gran\s+turismo|need\s+for\s+speed|mario\s+kart|ea\s*fc|fifa\b|god\s+of\s+war|gta\b|last\s+of\s+us|ghost\s+of\s+tsushima|call\s+of\s+duty|elden\s+ring|resident\s+evil|cyberpunk|capa\b|capinha\b|pelicula\b|case\b|cover\b|skin\b|adesivo\b|suporte\b|base\s+de\s+carregamento|carregador\b|cabo\b|adaptador\b|controle\s+(?:sem\s+fio|dualsense|xbox)|cadarco\b|palmilha\b|borracha\s+da\s+porta|prateleira\b|gaveta\b|peca\s+de\s+reposicao|filtro\s+de\s+agua|caixa\s+vazia|miniatura\b|chaveiro\b|poster\b|caneca\b|im[aã]\s+de\s+geladeira)\b/.test(
      tNorm
    )
  ) {
    return true;
  }

  // Reject kids/baby shoes unless user asked for infantil/kid/kids/criança/bebê
  if (
    /\b(tenis|nike|adidas|puma|vans|jordan|dunk|new\s+balance|air\s+force)\b/.test(qNorm) &&
    !/\b(infantil|crianca|bebe|kid|kids|little\s+kid|youth|junior|jr|unissex\s+infantil)\b/.test(qNorm) &&
    /\b(infantil|little\s+kid|toddler|infant|crianca|bebe|kids\b|junior\b|\(td\)|\(ps\)|\(gs\))\b/.test(tNorm)
  ) {
    return true;
  }

  return false;
}

function isEditorialOrNonStoreUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (
      /(?:noticias?|news|jornal|diario|gazeta|revista|techtudo\.com\.br|tekimobile\.com|canaltech\.com\.br|tudocelular\.com|tecnoblog\.net|g1\.globo\.com|globo\.com|uol\.com\.br|bbc\.com|terra\.com\.br|estadao\.com\.br|folha\.uol\.com\.br|r7\.com|cnnbrasil\.com\.br|ign\.com|eurogamer|kotaku|gamerant|gamespot|polygon|pushsquare|purexbox|pcgamer|techradar|engadget|cnet|tomsguide|digitaltrends|zdnet|theenemy\.com\.br|voxel\.com\.br|omelete\.com\.br|olhardigital\.com\.br|exame\.com|infomoney\.com\.br|forbes\.com\.br|metropoles\.com|reddit\.com|quora\.com|medium\.com|gizmodo|theverge|gsmarena|notebookcheck|tomshardware|androidauthority|macrumors|9to5)/.test(
        host
      )
    ) {
      return true;
    }
    if (
      /(?:\/noticias?\/|\/noticia\/|\/artigos?\/|\/guia\/|\/review|\/analise\/|\/comparativo\/|\/blog\/|\/promocoes\/|\/dicas\/|\/mais-car[oa]-do-mundo|\/wiki\/|precos?-|expansao|lancamento|chega-a-)/.test(
        path
      )
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function extractStructuredPriceFromHtml(
  html: string,
  pageUrl: string,
  query: string,
  subjectTokens: string[]
): string | undefined {
  const isBrDomain = /\.(?:com\.br|net\.br)(?:\/|$)/i.test(pageUrl);

  // 1. Strict JSON-LD Product/Offer parsing (never regex-scan arbitrary HTML)
  const ldBlocks = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of ldBlocks) {
    try {
      const parsed = JSON.parse(m[1].trim());
      const nodes: any[] = [];
      const collect = (node: any, depth = 0) => {
        if (!node || typeof node !== 'object' || depth > 4) return;
        if (Array.isArray(node)) {
          node.forEach((n) => collect(n, depth + 1));
          return;
        }
        nodes.push(node);
        if (Array.isArray(node['@graph'])) collect(node['@graph'], depth + 1);
      };
      collect(parsed);

      for (const node of nodes) {
        const typeStr = Array.isArray(node['@type']) ? node['@type'].join(' ') : String(node['@type'] || '');
        if (!/\bProduct\b/i.test(typeStr)) continue;
        const prodName = String(node.name || '');
        if (subjectTokens.length > 0 && prodName && !matchesSpecificSubject(prodName, subjectTokens).ok) {
          continue;
        }
        if (isAccessoryOrWrongCategory(prodName, String(node.category || ''), query)) {
          continue;
        }
        const offers = Array.isArray(node.offers) ? node.offers[0] : node.offers;
        if (!offers || typeof offers !== 'object') continue;
        const currency = String(offers.priceCurrency || (isBrDomain ? 'BRL' : '')).toUpperCase();
        if (!currency) continue;
        const rawVal = offers.lowPrice ?? offers.price;
        const amount = typeof rawVal === 'number' ? rawVal : parseLocalizedNumber(String(rawVal || ''));
        if (isPlausiblePriceForQuery(query, amount, currency)) {
          return formatCurrencyPrice(amount, currency);
        }
      }
    } catch {}
  }

  // 2. Explicit product:price:amount / og:price:amount meta tags (only on non-editorial pages)
  if (!isEditorialOrNonStoreUrl(pageUrl)) {
    const metaVal =
      html.match(/<meta[^>]+(?:property|name)=["'](?:product:price:amount|og:price:amount)["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:product:price:amount|og:price:amount)["']/i)?.[1] ||
      '';
    if (metaVal) {
      const metaCur =
        html.match(/<meta[^>]+(?:property|name)=["'](?:product:price:currency|og:price:currency)["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:product:price:currency|og:price:currency)["']/i)?.[1] ||
        (isBrDomain ? 'BRL' : '');
      if (metaCur) {
        const amount = parseLocalizedNumber(metaVal);
        if (isPlausiblePriceForQuery(query, amount, metaCur)) {
          return formatCurrencyPrice(amount, metaCur);
        }
      }
    }
  }

  return undefined;
}

function isEncyclopediaOrGenericDomain(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    return (
      host.includes('wikipedia.org') ||
      host.includes('wikimedia.org') ||
      host.includes('pinterest.') ||
      host.includes('youtube.com') ||
      host.includes('youtu.be') ||
      host.includes('tiktok.com') ||
      host.includes('instagram.com') ||
      host.includes('facebook.com') ||
      host.includes('twitter.com') ||
      host.includes('x.com')
    );
  } catch {
    return false;
  }
}

interface MarketplaceProductCandidate {
  title: string;
  price?: string;
  numericPrice?: number;
  imageUrl: string;
  pageUrl: string;
  source: string;
  categoryName: string;
}

async function fetchBrazilianMarketplaceProducts(
  searchQuery: string,
  originalQuery: string,
  subjectTokens: string[]
): Promise<MarketplaceProductCandidate[]> {
  const sites = [
    { name: 'Buscapé', base: 'https://www.buscape.com.br' },
    { name: 'Zoom', base: 'https://www.zoom.com.br' },
  ];
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
    Accept: 'text/html,application/xhtml+xml',
  };

  const aliasQuery = searchQuery
    .replace(/\bps5\b/gi, 'PlayStation 5')
    .replace(/\bps4\b/gi, 'PlayStation 4');
  const aliasTokens = getSpecificTokens(aliasQuery);

  for (const site of sites) {
    try {
      const res = await fetch(`${site.base}/search?q=${encodeURIComponent(aliasQuery)}`, {
        headers,
        signal: AbortSignal.timeout(3800),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const ndMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!ndMatch?.[1]) continue;
      const json = JSON.parse(ndMatch[1]);
      const hits: any[] =
        json?.props?.initialReduxState?.hits?.hits ||
        json?.props?.pageProps?.initialReduxState?.hits?.hits ||
        [];
      if (!Array.isArray(hits) || hits.length === 0) continue;

      const parsed: Array<
        MarketplaceProductCandidate & { score: number; storeCount: number; popularity: number }
      > = [];
      for (const h of hits) {
        if (!h || typeof h !== 'object') continue;
        const name = String(h.name || h.shortName || '').replace(/\s+/g, ' ').trim();
        const categoryName = String(h.categoryName || '').trim();
        const imageRaw = String(h.image || '').trim();
        const relUrl = String(h.url || (h.categorySeoUrl && h.seoUrl ? `/${h.categorySeoUrl}/${h.seoUrl}` : '')).trim();
        const pageUrl = relUrl.startsWith('http') ? relUrl : relUrl ? `${site.base}${relUrl.startsWith('/') ? '' : '/'}${relUrl}` : '';
        if (!name || !imageRaw || !pageUrl) continue;
        if (isAccessoryOrWrongCategory(name, categoryName, originalQuery)) continue;

        const match = matchesSpecificSubject(`${name} ${categoryName}`, aliasTokens.length > 0 ? aliasTokens : subjectTokens);
        if (!match.ok) continue;

        const rawPrice = Number(h.price);
        if (!isPlausiblePriceForQuery(originalQuery, rawPrice, 'BRL')) continue;
        const formattedPrice = formatCurrencyPrice(rawPrice, 'BRL');
        const merchant = String(h.bestOffer?.merchantName || '').trim();
        const safeImg = normalizeImageUrl(imageRaw, site.base);
        if (!safeImg) continue;

        const storeCount = Number(h.storeCount) || 0;
        const popularity = Number(h.popularityScore) || 0;

        // Slight bonus for exact full-phrase match & multi-store verified listings
        const qNorm = aliasQuery.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const nNorm = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const phraseBonus = nNorm.includes(qNorm) ? 0.8 : 0;
        const storeBonus = storeCount >= 3 ? 0.7 : storeCount >= 2 ? 0.4 : 0;

        parsed.push({
          title: name,
          price: formattedPrice,
          numericPrice: rawPrice,
          imageUrl: safeImg,
          pageUrl,
          source: merchant ? `${merchant} · ${site.name}` : site.name,
          categoryName,
          storeCount,
          popularity,
          score: match.score + phraseBonus + storeBonus,
        });
      }

      if (parsed.length > 0) {
        // When exact all-token matches exist (e.g., real "Nike Dunk Low" or "Xbox Series S"), keep ONLY those
        const activeTokens = aliasTokens.length > 0 ? aliasTokens : subjectTokens;
        const exactOnly =
          activeTokens.length >= 2
            ? parsed.filter((item) => {
                const normItem = `${item.title} ${item.categoryName}`
                  .toLowerCase()
                  .normalize('NFD')
                  .replace(/[\u0300-\u036f]/g, '')
                  .replace(/[-_/+]+/g, ' ');
                return activeTokens.every((tok) => {
                  const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                  return (
                    new RegExp(`(?:^|[^a-z0-9])${esc}(?:[^a-z0-9]|$)`, 'i').test(normItem) ||
                    (tok.length >= 4 && normItem.includes(tok))
                  );
                });
              })
            : [];
        const basePool = exactOnly.length > 0 ? exactOnly : parsed;

        // When querying consoles without asking for bundles, prefer standalone consoles so game box art doesn't appear
        const wantsBundle = /\b(bundle|pacote|kit|com\s+jogo)\b/i.test(originalQuery);
        const standaloneOnly = !wantsBundle
          ? basePool.filter((item) => !/\bbundle\b/i.test(item.title))
          : [];
        let pool = standaloneOnly.length > 0 ? standaloneOnly : basePool;

        // Anti-scalper outlier filter: drop single-store rare/inflated listings well above the median price
        const multiStore = pool.filter((p) => p.storeCount >= 2 && (p.numericPrice || 0) > 0);
        const refPrices = (multiStore.length >= 2 ? multiStore : pool)
          .map((p) => p.numericPrice || 0)
          .filter((n) => n > 0)
          .sort((a, b) => a - b);
        if (refPrices.length >= 2) {
          const median = refPrices[Math.floor(refPrices.length / 2)];
          const pruned = pool.filter((item) => {
            const p = item.numericPrice || 0;
            if (!p) return true;
            const isRareOrLimited = /\b(limited|edition|edi[cç][aã]o\s+especial|galaxy\s+black|colecionador)\b/i.test(item.title);
            if (item.storeCount <= 1 && isRareOrLimited && p > median * 1.35) return false;
            if (item.storeCount <= 1 && p > median * 1.65 && item.popularity < 20000) return false;
            return true;
          });
          if (pruned.length > 0) pool = pruned;
        }

        // Rank by match/store reliability, then popularity (ties favor more affordable realistic models)
        pool.sort((a, b) => {
          if (Math.abs(b.score - a.score) > 0.25) return b.score - a.score;
          if (b.storeCount !== a.storeCount && (b.storeCount >= 2 || a.storeCount >= 2)) {
            return b.storeCount - a.storeCount;
          }
          if (b.popularity !== a.popularity) return b.popularity - a.popularity;
          return (a.numericPrice || 0) - (b.numericPrice || 0);
        });
        return pool.slice(0, 8);
      }
    } catch {}
  }

  return [];
}

async function fetchDuckDuckGoImages(
  searchQuery: string
): Promise<Array<{ title: string; image: string; thumbnail: string; url: string }>> {
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
  };
  const pageRes = await fetch(
    `https://duckduckgo.com/?q=${encodeURIComponent(searchQuery)}&iax=images&ia=images`,
    { headers, signal: AbortSignal.timeout(1800) }
  );
  if (!pageRes.ok) return [];
  const pageHtml = await pageRes.text();
  const vqdMatch = pageHtml.match(/vqd=(["']?)([0-9-]+)\1/);
  if (!vqdMatch?.[2]) return [];

  const apiRes = await fetch(
    `https://duckduckgo.com/i.js?l=br-pt&o=json&q=${encodeURIComponent(searchQuery)}&vqd=${encodeURIComponent(vqdMatch[2])}&f=,,,&p=1`,
    {
      headers: { ...headers, Referer: 'https://duckduckgo.com/' },
      signal: AbortSignal.timeout(2000),
    }
  );
  if (apiRes.status !== 200) return [];
  const data: any = await apiRes.json();
  if (!Array.isArray(data?.results)) return [];
  return data.results
    .filter((r: any) => r && typeof r.image === 'string' && typeof r.url === 'string')
    .slice(0, 18)
    .map((r: any) => ({
      title: String(r.title || '').trim(),
      image: String(r.image || '').trim(),
      thumbnail: String(r.thumbnail || '').trim(),
      url: String(r.url || '').trim(),
    }));
}

const visualResultsCache = new Map<string, { expiresAt: number; items: VisualSearchItem[] }>();

function pruneVisualResultsCache(maxEntries = 60) {
  const now = Date.now();
  for (const [k, v] of visualResultsCache.entries()) {
    if (v.expiresAt <= now) visualResultsCache.delete(k);
  }
  while (visualResultsCache.size >= maxEntries) {
    const oldest = visualResultsCache.keys().next().value;
    if (!oldest) break;
    visualResultsCache.delete(oldest);
  }
}

async function fetchVisualSearchItems(
  query: string,
  groundingSources: Array<{ title: string; uri: string }>,
  rssVisualItems: VisualSearchItem[] = [],
  _responseText = ''
): Promise<VisualSearchItem[]> {
  if (!query || (!isVisualLookupQuery(query) && rssVisualItems.length === 0)) {
    return [];
  }

  const wantsProduct = isPriceOrProductQuery(query) || isVisualLookupQuery(query);
  const cleanSubject = cleanVisualProductQuery(query);
  const subjectTokens = getSpecificTokens(cleanSubject || query);
  const isNewsQuery = isLiveEventsOrNewsQuery(query) && !isPriceOrProductQuery(query);
  const visualCacheKey = `${isNewsQuery ? 'news' : 'prod'}:${(cleanSubject || query).toLowerCase()}`;
  const cachedVisual = visualResultsCache.get(visualCacheKey);
  if (cachedVisual && cachedVisual.expiresAt > Date.now() && cachedVisual.items.length > 0) {
    return cachedVisual.items;
  }

  const collected: VisualSearchItem[] = [];
  const seenImages = new Set<string>();
  const seenPages = new Set<string>();
  const canonicalPageKey = (rawUrl: string): string => {
    try {
      const u = new URL(rawUrl);
      return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
    } catch {
      return rawUrl.split('?')[0].toLowerCase();
    }
  };
  const simplifyProductTitle = (raw: string): string => {
    let t = sanitizeExternalText(raw || '', 160)
      .replace(/^File:\s*/i, '')
      .replace(/\.[a-z0-9]{2,4}$/i, '')
      .replace(/\s*\(\d+\)\s*$/g, '')
      .replace(/\b(Men|Women|Kid|Kids)\?s\b/gi, "$1's")
      .replace(/\s*(?:\||–|—|\s-\s)\s*(?:nike\.com(?:\.br)?|amazon\.com\.br|mercado\s*livre|netshoes|centauro|casas\s*bahia|magazine\s*luiza|magalu|kabum|buscap[eé]|zoom|apple|frete\s+gr[aá]tis|wikip[eé]dia.*|bbc.*|g1.*|uol.*)$/i, '')
      .replace(/\s*(?:\||–|—)\s*(?:preto|branco|azul|amarelo|verde|vermelho|rosa|cinza|marrom|bege|roxo|dourado|prata|black|white|blue|red|green)(?:\/[a-zà-ú]+)?\s*$/i, '')
      .replace(/\s*\+\s*1\s+controle\s+sem\s+fio.*$/i, '')
      .replace(/\s*-\s*resolu[cç][aã]o.*$/i, '')
      .replace(/\b(?:em\s+promo[cç][aã]o|com\s+desconto|frete\s+gr[aá]tis|melhor\s+pre[cç]o|no\s+brasil|para\s+(?:hombre|mujer)|tenis\s+para\s+(?:hombre|mujer)|console\s+de\s+jogos)\b/gi, ' ')
      .replace(/\b(tv)\s+\1\b/gi, '$1')
      .replace(/\b([a-zà-ú]{3,})\s+\1\b/gi, '$1')
      .replace(/^(Nike|Adidas|Puma|Samsung|Apple|Sony|LG|JBL)\s+(T[eê]nis\s+(?:masculino|feminino|unissex)\s+)\1\b/i, '$2$1')
      .replace(/(\bfritadeira\s+el[eé]trica\s+air\s+fryer\b)([\s\S]*)\1/gi, '$1$2')
      .replace(/^20\d{2}\s+(?=[A-Z])/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/[\s|–—,+/-]+$/g, '')
      .trim();

    if (t.length > 56) {
      t = t.slice(0, 56).replace(/\s+\S*$/, '').replace(/[\s|–—,+/-]+$/g, '').trim();
    }
    // Strip unmatched trailing ")" or opening "(" left behind by truncation
    const opens = (t.match(/\(/g) || []).length;
    const closes = (t.match(/\)/g) || []).length;
    if (closes > opens) t = t.replace(/\)+$/g, '').trim();
    if (opens > closes) t = t.replace(/\s*\([^)]*$/g, '').trim();
    return t || sanitizeExternalText(cleanSubject || 'Referência da web', 56);
  };

  const seenCommonsTitles = new Set<string>();
  const pushUnique = (item: VisualSearchItem) => {
    const img = normalizeImageUrl(item.imageUrl, item.pageUrl);
    if (!img || seenImages.has(img)) return;
    if (!/^https?:\/\//i.test(item.pageUrl || '')) return;
    const pKey = canonicalPageKey(item.pageUrl);
    if (seenPages.has(pKey)) return;
    const finalTitle = isNewsQuery
      ? sanitizeExternalText(item.title || 'Notícia', 85)
      : simplifyProductTitle(item.title || cleanSubject || 'Referência da web');
    if (item.source === 'Wikimedia Commons') {
      const tKey = finalTitle.toLowerCase();
      if (seenCommonsTitles.has(tKey)) return;
      seenCommonsTitles.add(tKey);
    }
    seenImages.add(img);
    seenPages.add(pKey);
    collected.push({
      title: finalTitle,
      ...(item.price ? { price: sanitizeExternalText(item.price, 40) } : {}),
      imageUrl: img,
      pageUrl: item.pageUrl,
      source: sanitizeExternalText(item.source || extractSourceLabel(item.pageUrl), 36),
    });
  };

  // Only keep RSS visual items for news queries, or if they specifically match the subject
  if (rssVisualItems.length > 0 && isNewsQuery) {
    for (const r of rssVisualItems) {
      if (collected.length >= 6) break;
      pushUnique(r);
    }
  }

  // 1. PRIMARY (PRODUCTS): Real Brazilian Marketplaces (Buscapé / Zoom) — exact product photo, category & real BRL price
  if (wantsProduct && !isNewsQuery && cleanSubject.length >= 2) {
    const marketItems = await fetchBrazilianMarketplaceProducts(cleanSubject, query, subjectTokens);
    for (const m of marketItems) {
      if (collected.length >= 6) break;
      pushUnique({
        title: m.title,
        price: m.price,
        imageUrl: m.imageUrl,
        pageUrl: m.pageUrl,
        source: m.source,
      });
    }
  }

  // 2. SECONDARY (NON-MARKETPLACE OR TOP-UP WHEN < 3): Strict Grounded Product Pages (no editorial/news/accessories/loose prices)
  if (collected.length < 3 && wantsProduct && !isNewsQuery) {
    const candidateSources = groundingSources
      .filter((s) => s?.uri && /^https?:\/\//i.test(s.uri))
      .filter(
        (s) =>
          !isEncyclopediaOrGenericDomain(s.uri) &&
          !isEditorialOrNonStoreUrl(s.uri) &&
          !isAccessoryOrWrongCategory(s.title, '', query) &&
          matchesSpecificSubject(`${s.title} ${s.uri}`, subjectTokens).ok
      )
      .slice(0, 5);

    if (candidateSources.length > 0) {
      const ogTasks = candidateSources.map(async (src) => {
        try {
          const res = await fetch(src.uri, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml',
            },
            redirect: 'follow',
            signal: AbortSignal.timeout(1500),
          });
          if (!res.ok) return;
          const finalUrl = res.url || src.uri;
          if (isEditorialOrNonStoreUrl(finalUrl) || isEncyclopediaOrGenericDomain(finalUrl)) return;
          const ctype = (res.headers.get('content-type') || '').toLowerCase();
          if (!ctype.includes('text/html')) return;
          const html = (await res.text()).slice(0, 120000);
          const ogTitle = decodeBasicEntities(
            html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
              src.title ||
              ''
          ).trim();
          if (!ogTitle || isAccessoryOrWrongCategory(ogTitle, '', query)) return;
          if (!matchesSpecificSubject(`${ogTitle} ${finalUrl}`, subjectTokens).ok) return;
          const ogImg =
            html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image|og:image:url)["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
            html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image|og:image:url)["']/i)?.[1] ||
            '';
          const safeImg = normalizeImageUrl(ogImg, finalUrl);
          if (!safeImg) return;
          const strictPrice = extractStructuredPriceFromHtml(html, finalUrl, query, subjectTokens);
          // For product/price queries, require confirmed structured product price metadata so random news articles never slip in
          if (isPriceOrProductQuery(query) && !strictPrice) return;
          pushUnique({
            title: ogTitle,
            price: strictPrice,
            imageUrl: safeImg,
            pageUrl: finalUrl,
            source: extractSourceLabel(finalUrl),
          });
        } catch {}
      });
      await Promise.race([Promise.allSettled(ogTasks), sleepMs(1800)]);
    }
  }

  // 3. TERTIARY (TOP-UP WHEN < 3): DuckDuckGo Images (strictly rejecting news/blogs/accessories and using ONLY structured prices)
  if (collected.length < 3 && wantsProduct && !isNewsQuery && cleanSubject.length >= 2) {
    try {
      const ddgRaw = await fetchDuckDuckGoImages(cleanSubject);
      const scored = ddgRaw
        .map((r) => {
          const check = matchesSpecificSubject(`${r.title} ${r.url}`, subjectTokens);
          const blocked =
            isEncyclopediaOrGenericDomain(r.url) ||
            isEditorialOrNonStoreUrl(r.url) ||
            isAccessoryOrWrongCategory(r.title, '', query) ||
            /\b(?:specs?|questions\s+and\s+answers|breaking\s+down|how\s+powerful|puissance|toutes\s+les)\b/i.test(
              r.title
            );
          const isBrStore = /\.(?:com\.br|net\.br)(?:\/|$)/i.test(r.url);
          const isForeignLang = /\/(?:de|fr|es|jp|cn|ru)\//i.test(r.url);
          const img = normalizeImageUrl(r.image, r.url) || normalizeImageUrl(r.thumbnail, r.url);
          return {
            ...r,
            img,
            host: extractSourceLabel(r.url).toLowerCase(),
            ok: check.ok && !blocked && Boolean(img),
            rank: check.score + (isBrStore ? 0.6 : 0) - (isForeignLang ? 0.25 : 0),
          };
        })
        .filter((r) => r.ok)
        .sort((a, b) => b.rank - a.rank)
        .slice(0, 6);

      if (scored.length > 0) {
        const enriched = await Promise.all(
          scored.map(async (pick) => {
            let price: string | undefined;
            let pageTitle = pick.title;
            try {
              const pRes = await fetch(pick.url, {
                headers: {
                  'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                  Accept: 'text/html,application/xhtml+xml',
                  'Accept-Language': 'pt-BR,pt;q=0.9',
                },
                redirect: 'follow',
                signal: AbortSignal.timeout(1500),
              });
              if (pRes.ok && (pRes.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
                const finalUrl = pRes.url || pick.url;
                if (!isEditorialOrNonStoreUrl(finalUrl)) {
                  const html = (await pRes.text()).slice(0, 120000);
                  price = extractStructuredPriceFromHtml(html, finalUrl, query, subjectTokens);
                  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
                  if (ogTitle) {
                    const decoded = decodeBasicEntities(ogTitle).trim();
                    if (
                      decoded &&
                      !isAccessoryOrWrongCategory(decoded, '', query) &&
                      matchesSpecificSubject(`${decoded} ${finalUrl}`, subjectTokens).ok
                    ) {
                      pageTitle = decoded;
                    }
                  }
                }
              }
            } catch {}

            return {
              title: pageTitle || cleanSubject,
              price,
              imageUrl: pick.img,
              pageUrl: pick.url,
              source: extractSourceLabel(pick.url),
            };
          })
        );

        enriched.sort((a, b) => (b.price ? 1 : 0) - (a.price ? 1 : 0));
        for (const item of enriched) {
          if (collected.length >= 6) break;
          pushUnique(item);
        }
      }
    } catch {}
  }

  // 4. STRICT PHOTO-ONLY TOP-UP WHEN < 3 (NO guessed prices!): Wikimedia Commons real photo files with exact token matching
  if (collected.length < 3 && cleanSubject.length >= 3 && !isNewsQuery) {
    try {
      const normalizedCommons = cleanSubject
        .replace(/\bps5\b/gi, 'PlayStation 5')
        .replace(/\bps4\b/gi, 'PlayStation 4')
        .replace(/\b(t[eê]nis|tenis|sapato|chuteira|celular|smartphone|notebook|laptop|rel[oó]gio|camisa|camiseta|jaqueta|moletom|cal[cç]a|bon[eé]|mochila|bolsa|fone|headset|teclado|mouse|monitor|console|carro|moto|bicicleta|bike|placa\s+de\s+v[ií]deo|tv|televis[aã]o|perfume|[oó]culos|camera|c[aâ]mera|geladeira|refrigerador)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const commonsSearch = normalizedCommons.length >= 3 ? normalizedCommons : cleanSubject;
      const commonsTokens = getSpecificTokens(commonsSearch);
      const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(commonsSearch)}&gsrlimit=10&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=480&format=json`;
      const cRes = await fetch(commonsUrl, {
        headers: { 'User-Agent': 'NexusByeApp/1.0 (https://nexusbye.app; support@nexusbye.app)' },
        signal: AbortSignal.timeout(1800),
      });
      if (cRes.ok) {
        const cData: any = await cRes.json();
        const pages = Object.values(cData?.query?.pages || {}) as any[];
        for (const pg of pages.sort((a, b) => (a.index || 99) - (b.index || 99))) {
          const info = pg?.imageinfo?.[0];
          const titleClean = String(pg?.title || '').replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ').trim();
          const mime = String(info?.mime || '').toLowerCase();
          if (!/^image\/(?:jpeg|png|webp)$/.test(mime)) continue;
          if (/[\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]|chart|diagram|graph|logo|icon|map|screenshot|table|spec|box|packaging|store|shop|queue|line\s+up|crowd|patent|drawing/i.test(titleClean)) continue;
          if (isAccessoryOrWrongCategory(titleClean, '', query)) continue;
          // Require ALL model tokens so Series S never mixes with Series X and Nike Dunk Low stays exact
          const normTitle = titleClean
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[-_/+]+/g, ' ');
          const allMatch = commonsTokens.every((tok) => {
            const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return (
              new RegExp(`(?:^|[^a-z0-9])${esc}(?:[^a-z0-9]|$)`, 'i').test(normTitle) ||
              (tok.length >= 4 && normTitle.includes(tok))
            );
          });
          if (!allMatch) continue;
          const img = normalizeImageUrl(info?.thumburl || info?.url || '');
          if (!img) continue;
          pushUnique({
            title: titleClean || commonsSearch,
            imageUrl: img,
            pageUrl: info?.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(String(pg?.title || ''))}`,
            source: 'Wikimedia Commons',
          });
          if (collected.length >= 4) break;
        }
      }
    } catch {}
  }

  const finalItems = collected.slice(0, 6);
  if (finalItems.length > 0) {
    pruneVisualResultsCache(60);
    visualResultsCache.set(visualCacheKey, {
      expiresAt: Date.now() + 10 * 60 * 1000,
      items: finalItems,
    });
  }
  return finalItems;
}

// Helper: Clean markdown into natural spoken Brazilian Portuguese text
function cleanTextForNaturalSpeech(text: string): string {
  return text
    // Narrate poll blocks naturally
    .replace(/```(?:poll|enquete)\n([\s\S]*?)```/gi, (_m, inner) => {
      return ` Enquete: ${inner.replace(/^[-*•]\s+/gm, 'opção: ')}. `;
    })
    // Narrate copyable answer/text blocks naturally
    .replace(
      /```(?:copiar|copy|bloco|poema|poem|verso|versos|carta|letra|musica|redacao|discurso|frase|frases|roteiro|post|tweet|whatsapp|zap|resposta|texto|text|txt|plain|mensagem|email|e-mail|prompt|resumo|legenda|bio|formula|lista)\r?\n([\s\S]*?)```/gi,
      (_m, inner) => ` ${inner} `
    )
    // Summarize regular code blocks
    .replace(/```[\s\S]*?```/g, ' Código exibido na tela. ')
    // Remove only bracketed tag badges like [IMPORTANTE], [DICA], [CONCEITO]
    .replace(/\[(DESTAQUE|IMPORTANTE|ATENÇÃO|DICA|NOTA|CRÍTICO|RESULTADO|ESSENCIAL|EXEMPLO|RESUMO|SUCESSO|NOVO|ATUAL|CONCEITO|FÓRMULA|FORMULA|CURIOSIDADE|PROVA|MACETE|REGRA|HISTÓRIA|HISTORIA|DEFINIÇÃO|DEFINICAO|LEMBRETE|BÔNUS|BONUS)\]/gi, '')
    // Convert keycaps & semantic inline HTML tags into plain spoken text
    .replace(/\[\[([^\]\n]+)\]\]/g, '$1')
    .replace(/<\/?(?:kbd|sup|sub|small)>/gi, '')
    // Convert markdown links [text](url) -> text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove raw URLs
    .replace(/https?:\/\/[^\s)]+/g, '')
    // Remove markdown formatting tokens & highlight color prefixes
    .replace(/==(?:(?:amarelo|amber|yellow|dourado|gold|ouro|verde|green|emerald|esmeralda|lima|lime|vermelho|red|cereja|roxo|purple|violeta|violet|lavanda|indigo|anil|rosa|pink|rose|magenta|azul|blue|celeste|ciano|cyan|turquesa|teal|laranja|orange|salmao|cinza|gray|grey|prata|silver|branco|white)\s*:\s*)?([^=]+)==/gi, '$1')
    .replace(/<\/?u>/gi, '')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s*(\[!.*?\]\s*)?/gm, '')
    .replace(/^[-*]\s+/gm, '')
    .replace(/\|/g, ', ')
    .replace(/^[-:|\s]+$/gm, '')
    // Clean leftover standalone asterisks or underscores
    .replace(/[*_`~]/g, '')
    // Clean common emojis so TTS doesn't read emoji names awkwardly
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALLOWED_TTS_VOICES = new Set(['Kore', 'Zephyr', 'Charon', 'Fenrir']);

// Map the 4 UI voice IDs (kept stable for Firestore/user prefs) to 4 acoustically distinct Gemini voices
const GEMINI_VOICE_PROFILE: Record<string, { prebuiltVoice: string; style: string }> = {
  Kore: {
    prebuiltVoice: 'Kore',
    style: 'Soft, gentle, warm young Brazilian Portuguese female voice',
  },
  Zephyr: {
    prebuiltVoice: 'Leda',
    style: 'Bright, lively, higher-pitched youthful Brazilian Portuguese female voice',
  },
  Charon: {
    prebuiltVoice: 'Charon',
    style: 'Very deep, calm, resonant bass baritone Brazilian Portuguese male voice',
  },
  Fenrir: {
    prebuiltVoice: 'Iapetus',
    style: 'Clear, firm, confident medium adult Brazilian Portuguese male voice',
  },
};

const VOICE_PREVIEW_SAMPLES: Record<string, string> = {
  Kore: 'Olá! Eu sou Clara, a voz feminina do GearOn.',
  Zephyr: 'Olá! Eu sou Aura, a voz feminina do GearOn.',
  Charon: 'Olá! Eu sou Atlas, a voz masculina do GearOn.',
  Fenrir: 'Olá! Eu sou Orion, a voz masculina do GearOn.',
};

const TTS_PREVIEWS_DISK_PATH = '/tmp/nexus-tts-previews-v3.json';

interface TtsCacheEntry {
  expiresAt: number;
  audioBase64: string;
  mimeType: string;
  cleanSpeechText: string;
}

const ttsAudioCache = new Map<string, TtsCacheEntry>();
const inFlightTtsMap = new Map<string, Promise<{ audioBase64: string; mimeType: string } | null>>();
const ttsModelCooldownUntil = new Map<string, number>();

function ensureWavBase64(base64Data: string, rawMimeType?: string): { audioBase64: string; mimeType: string } {
  const buf = Buffer.from(base64Data, 'base64');
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WAVE'
  ) {
    return { audioBase64: base64Data, mimeType: 'audio/wav' };
  }

  const lowerMime = String(rawMimeType || '').toLowerCase();
  // If browser-playable compressed format (mp3/ogg/webm), keep as-is
  if (
    lowerMime.includes('mpeg') ||
    lowerMime.includes('mp3') ||
    lowerMime.includes('ogg') ||
    lowerMime.includes('webm')
  ) {
    return { audioBase64: base64Data, mimeType: lowerMime.split(';')[0].trim() };
  }

  // Raw PCM (audio/L16;codec=pcm;rate=24000 or audio/pcm) -> prepend 44-byte RIFF/WAV header
  const rateMatch = lowerMime.match(/rate=(\d+)/);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(96000, Number(rateMatch[1]))) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = buf.length;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM subchunk size
  header.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  const wavBuf = Buffer.concat([header, buf]);
  return {
    audioBase64: wavBuf.toString('base64'),
    mimeType: 'audio/wav',
  };
}

function loadPreviewCacheFromDisk() {
  try {
    if (!fs.existsSync(TTS_PREVIEWS_DISK_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(TTS_PREVIEWS_DISK_PATH, 'utf-8'));
    if (!raw || typeof raw !== 'object') return;
    for (const [voiceName, entry] of Object.entries<any>(raw)) {
      if (!ALLOWED_TTS_VOICES.has(voiceName) || !entry?.audioBase64) continue;
      const sampleText = VOICE_PREVIEW_SAMPLES[voiceName];
      if (!sampleText) continue;
      const wav = ensureWavBase64(String(entry.audioBase64), String(entry.mimeType || 'audio/wav'));
      ttsAudioCache.set(`${voiceName}:${sampleText}`, {
        expiresAt: Date.now() + 24 * 60 * 60_000,
        audioBase64: wav.audioBase64,
        mimeType: wav.mimeType,
        cleanSpeechText: sampleText,
      });
    }
  } catch {}
}

function savePreviewCacheToDisk() {
  try {
    const out: Record<string, { audioBase64: string; mimeType: string }> = {};
    for (const [voiceName, sampleText] of Object.entries(VOICE_PREVIEW_SAMPLES)) {
      const hit = ttsAudioCache.get(`${voiceName}:${sampleText}`);
      if (hit?.audioBase64) {
        out[voiceName] = { audioBase64: hit.audioBase64, mimeType: hit.mimeType };
      }
    }
    if (Object.keys(out).length > 0) {
      fs.writeFileSync(TTS_PREVIEWS_DISK_PATH, JSON.stringify(out));
    }
  } catch {}
}

loadPreviewCacheFromDisk();

let ttsQueueTail: Promise<unknown> = Promise.resolve();

function enqueueTtsCall<T>(fn: () => Promise<T>): Promise<T> {
  const run = ttsQueueTail.then(fn, fn);
  ttsQueueTail = run.catch(() => {});
  return run;
}

async function synthesizeGeminiTts(
  voiceName: string,
  ttsInputText: string,
  cleanSpeechText: string
): Promise<{ audioBase64: string; mimeType: string } | null> {
  const cacheKey = `${voiceName}:${ttsInputText}`;
  const existing = ttsAudioCache.get(cacheKey);
  if (existing && existing.expiresAt > Date.now()) {
    return { audioBase64: existing.audioBase64, mimeType: existing.mimeType };
  }

  const pending = inFlightTtsMap.get(cacheKey);
  if (pending) {
    return pending;
  }

  const job = enqueueTtsCall(async () => {
    const cachedInsideQueue = ttsAudioCache.get(cacheKey);
    if (cachedInsideQueue && cachedInsideQueue.expiresAt > Date.now()) {
      return { audioBase64: cachedInsideQueue.audioBase64, mimeType: cachedInsideQueue.mimeType };
    }

    const aiBeta = getGeminiBetaClient();
    const profile = GEMINI_VOICE_PROFILE[voiceName] || GEMINI_VOICE_PROFILE.Kore;
    const allSteps = [
      { model: 'gemini-3.8-flash-tts', timeout: 11000, useStyle: true },
      { model: 'gemini-3.8-flash-lite-tts', timeout: 11000, useStyle: true },
      { model: 'gemini-2.5-flash-preview-tts', timeout: 12000, useStyle: false },
    ];

    const tryStep = async (step: (typeof allSteps)[number]) => {
      const part = step.useStyle
        ? { text: ttsInputText, speechMetadata: { style: profile.style } }
        : { text: `Leia em voz alta em português do Brasil exatamente este texto:\n\n${ttsInputText}` };

      const response: any = await runWithAbortTimeout(
        (signal) =>
          aiBeta.models.generateContent({
            model: step.model,
            contents: [{ role: 'user', parts: [part] }],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: profile.prebuiltVoice },
                },
              },
              abortSignal: signal,
            },
          }),
        step.timeout
      );

      const rawAudioBase64 = response?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      const rawMimeType = response?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.mimeType || 'audio/wav';
      if (!rawAudioBase64) return null;

      const normalized = ensureWavBase64(rawAudioBase64, rawMimeType);
      const isPreview = VOICE_PREVIEW_SAMPLES[voiceName] === ttsInputText;
      if (ttsAudioCache.size >= 80) {
        const oldestKey = ttsAudioCache.keys().next().value;
        if (oldestKey && !oldestKey.endsWith(VOICE_PREVIEW_SAMPLES[oldestKey.split(':')[0]] || '__none__')) {
          ttsAudioCache.delete(oldestKey);
        }
      }
      ttsAudioCache.set(cacheKey, {
        expiresAt: Date.now() + (isPreview ? 24 * 60 * 60_000 : 30 * 60_000),
        audioBase64: normalized.audioBase64,
        mimeType: normalized.mimeType,
        cleanSpeechText,
      });
      if (isPreview) {
        savePreviewCacheToDisk();
      }
      return normalized;
    };

    const now = Date.now();
    const activeSteps = allSteps.filter((s) => (ttsModelCooldownUntil.get(s.model) || 0) <= now);
    const stepsToTry = activeSteps.length > 0 ? activeSteps : allSteps.slice(0, 2);

    let hitRateLimit = false;
    for (const step of stepsToTry) {
      try {
        const result = await tryStep(step);
        if (result) return result;
      } catch (ttsErr: any) {
        const msg = String(ttsErr?.message || '');
        if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota')) {
          hitRateLimit = true;
          ttsModelCooldownUntil.set(step.model, Date.now() + 18_000);
        }
        console.warn(`[NEXUS TTS] ${step.model} (${voiceName}->${profile.prebuiltVoice}) falhou: ${msg.slice(0, 140)}`);
      }
    }

    // One fast RPM recovery retry on 3.8-flash-tts if burst rate-limit hit
    if (hitRateLimit) {
      await sleepMs(2000);
      try {
        const result = await tryStep(allSteps[0]);
        if (result) return result;
      } catch {}
    }
    return null;
  });

  inFlightTtsMap.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inFlightTtsMap.delete(cacheKey);
  }
}

let chatPoolWarmupDone = false;
let lastChatPoolWarmAt = 0;
async function warmGeminiChatPool(forceIfStale = false) {
  const now = Date.now();
  if (forceIfStale) {
    if (now - lastChatPoolWarmAt < 90_000) return;
  } else if (chatPoolWarmupDone) {
    return;
  }
  chatPoolWarmupDone = true;
  lastChatPoolWarmAt = now;
  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch {
    return;
  }
  const warmupTargets: Array<{ model: string; thinkingLevel?: ThinkingLevel }> = [
    { model: 'gemini-3.1-flash-lite' },
    { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
  ];
  await Promise.allSettled(
    warmupTargets.map(async ({ model, thinkingLevel }) => {
      const t0 = Date.now();
      try {
        await runWithAbortTimeout(
          (signal) =>
            ai.models.generateContent({
              model,
              contents: 'ok',
              config: {
                maxOutputTokens: 1,
                ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
                abortSignal: signal,
              },
            }),
          3500
        );
        recordModelTtft('gemini', model, Date.now() - t0);
      } catch (err: any) {
        const elapsed = Date.now() - t0;
        const classified = classifyProviderError(err);
        if (classified.kind === 'unavailable' || elapsed >= 3000) {
          recordModelTtft('gemini', model, Math.max(elapsed, 3800));
        }
      }
    })
  );
}

let previewWarmupRunning = false;
async function warmVoicePreviewsInBackground() {
  if (previewWarmupRunning) return;
  previewWarmupRunning = true;
  try {
    for (const [voiceName, sampleText] of Object.entries(VOICE_PREVIEW_SAMPLES)) {
      const hit = ttsAudioCache.get(`${voiceName}:${sampleText}`);
      if (hit && hit.expiresAt > Date.now()) continue;
      await synthesizeGeminiTts(voiceName, sampleText, sampleText).catch(() => null);
      await sleepMs(3200);
    }
  } finally {
    previewWarmupRunning = false;
  }
}

// Instant Voice Previews Endpoint (returns pre-warmed real Gemini neural WAVs)
app.get('/api/tts/previews', (_req, res) => {
  const previews: Record<string, { audioBase64: string; mimeType: string; sampleText: string }> = {};
  let missing = 0;
  for (const [voiceName, sampleText] of Object.entries(VOICE_PREVIEW_SAMPLES)) {
    const hit = ttsAudioCache.get(`${voiceName}:${sampleText}`);
    if (hit && hit.expiresAt > Date.now() && hit.audioBase64) {
      previews[voiceName] = {
        audioBase64: hit.audioBase64,
        mimeType: hit.mimeType,
        sampleText,
      };
    } else {
      missing++;
    }
  }
  if (missing > 0) {
    void warmVoicePreviewsInBackground();
  }
  return res.json({ previews, complete: missing === 0 });
});

// Neural Voice / TTS Endpoint (4 distinct voices via Gemini Neural TTS + WAV header wrapper + cache)
app.post('/api/tts', async (req, res) => {
  try {
    const { text, voiceName: rawVoice = 'Kore' } = req.body;
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'Texto não fornecido.' });
    }

    const voiceName = ALLOWED_TTS_VOICES.has(rawVoice) ? rawVoice : 'Kore';

    const cleanSpeechText = cleanTextForNaturalSpeech(text);
    if (!cleanSpeechText) {
      return res.status(400).json({ error: 'Nada para narrar.' });
    }

    const ttsInputText = cleanSpeechText.slice(0, 1400);
    const synthesized = await synthesizeGeminiTts(voiceName, ttsInputText, cleanSpeechText);

    if (synthesized) {
      return res.json({
        audioBase64: synthesized.audioBase64,
        mimeType: synthesized.mimeType,
        voiceName,
        cleanSpeechText,
        engine: 'gemini-neural-tts',
      });
    }

    return res.json({
      audioBase64: null,
      voiceName,
      cleanSpeechText,
      engine: 'browser-neural-enhanced',
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Erro no serviço de voz.' });
  }
});

// Anticipatory audio pre-transcription endpoint (called silently when the user attaches/uploads audio)
app.post('/api/audio/transcribe', async (req, res) => {
  try {
    const base64Data = String(req.body?.base64Data || '').trim();
    const mimeType = String(req.body?.mimeType || 'audio/webm').trim();
    if (!base64Data || base64Data.length < 80) {
      return res.json({ status: 'empty_or_inaudible', transcript: '' });
    }
    const result = await transcribeAudioAttachment(base64Data, mimeType);
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ status: 'unreadable', transcript: '', error: err?.message || 'Erro ao transcrever.' });
  }
});

// Lightweight speculative pre-warm triggered silently while the user types
let lastPrewarmHttpAt = 0;
app.post('/api/chat/prewarm', (req, res) => {
  const now = Date.now();
  if (now - lastPrewarmHttpAt >= 10_000) {
    lastPrewarmHttpAt = now;
    const text = String(req.body?.text || '').trim();
    const wantsSearchWarm =
      Boolean(req.body?.useSearch) ||
      /\b(hoje|agora|d[oó]lar|cota[çc][aã]o|not[ií]cias?|clima|pre[çc]o|bitcoin|202[56])\b/i.test(text);
    void warmGeminiChatPool(true);
    if (wantsSearchWarm) {
      void fetch('https://pt.wikipedia.org/w/api.php?action=query&meta=siteinfo&format=json', {
        method: 'HEAD',
        signal: AbortSignal.timeout(900),
      }).catch(() => {});
      void fetch('https://news.google.com/rss', {
        method: 'HEAD',
        signal: AbortSignal.timeout(900),
      }).catch(() => {});
    }
  }
  return res.json({ ok: true });
});

type AudioTranscriptStatus = 'ok' | 'empty_or_inaudible' | 'unreadable';

interface AudioTranscriptionResult {
  status: AudioTranscriptStatus;
  transcript: string;
}

const audioTranscriptCache = new Map<string, AudioTranscriptionResult>();

function normalizeAudioMimeType(rawMime?: string): string {
  const base = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (!base || base === 'application/octet-stream') return 'audio/webm';
  if (base === 'audio/x-m4a' || base === 'audio/m4a' || base === 'video/mp4') return 'audio/mp4';
  if (base === 'audio/mp3' || base === 'audio/x-mpeg') return 'audio/mpeg';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/x-flac') return 'audio/flac';
  if (base === 'audio/x-aac') return 'audio/aac';
  if (base === 'audio/oga' || base === 'application/ogg') return 'audio/ogg';
  if (base === 'video/webm') return 'audio/webm';
  return base;
}

function stripDataUrlPrefix(rawData: string): string {
  const trimmed = String(rawData || '').trim();
  if (!trimmed) return '';
  const markerIdx = trimmed.indexOf(';base64,');
  if (trimmed.startsWith('data:') && markerIdx !== -1) {
    return trimmed.slice(markerIdx + 8).trim();
  }
  return trimmed.replace(/^data:[^,]*,/, '').trim();
}

function extractInteractionOutputText(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const collected: string[] = [];
  for (const step of steps) {
    if (step?.type === 'model_output' && Array.isArray(step?.content)) {
      for (const block of step.content) {
        if (block?.type === 'text' && typeof block?.text === 'string' && block.text.trim()) {
          collected.push(block.text.trim());
        }
      }
    }
  }
  return collected.join(' ').trim();
}

function classifyTranscriptOutput(rawText: string): AudioTranscriptionResult | null {
  const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  const isExplicitSilent =
    /^\[?\s*(?:inaud[ií]vel|sil[eê]ncio|silencioso|[áa]udio\s+(?:silencioso|vazio|inaud[ií]vel)(?:\s+ou\s+inaud[ií]vel)?|sem\s+fala|nada\s+(?:dito|detectado|falado)|vazio|ru[ií]do)\s*\]?\.?$/i.test(
      clean
    ) ||
    /^(?:n[aã]o\s+(?:h[aá]|foi\s+poss[ií]vel\s+(?:identificar|ouvir|transcrever|entender)|tem)\s+(?:fala|nada|[áa]udio)|o\s+[áa]udio\s+(?:est[aá]\s+(?:vazio|em\s+sil[eê]ncio|inaud[ií]vel)|n[aã]o\s+cont[eé]m\s+fala))/i.test(
      clean
    );

  if (isExplicitSilent) {
    return { status: 'empty_or_inaudible', transcript: '' };
  }

  return { status: 'ok', transcript: clean };
}

async function transcribeAudioAttachment(
  rawBase64Data: string,
  rawMimeType?: string
): Promise<AudioTranscriptionResult> {
  const base64Data = stripDataUrlPrefix(rawBase64Data);
  if (!base64Data || base64Data.length < 80) {
    return { status: 'empty_or_inaudible', transcript: '' };
  }

  const mimeType = normalizeAudioMimeType(rawMimeType);
  const cacheKey = `${mimeType}:${base64Data.length}:${base64Data.slice(0, 48)}:${base64Data.slice(-48)}`;
  const cached = audioTranscriptCache.get(cacheKey);
  if (cached) return cached;

  const setCached = (res: AudioTranscriptionResult): AudioTranscriptionResult => {
    if (audioTranscriptCache.size >= 80) {
      const firstKey = audioTranscriptCache.keys().next().value;
      if (firstKey) audioTranscriptCache.delete(firstKey);
    }
    audioTranscriptCache.set(cacheKey, res);
    return res;
  };

  try {
    const ai = getGeminiClient();
    const audioAi = getGeminiBetaClient();
    const promptText =
      'Transcreva fielmente tudo o que foi falado neste áudio em português do Brasil (ou no idioma falado), mesmo se o volume estiver baixo, curto ou com ruído. Se houver uma pergunta, transcreva a pergunta exatamente. Somente se não houver absolutamente nenhuma fala humana, responda apenas: [INAUDIVEL]';

    const payloadBytes = Math.round((base64Data.length * 3) / 4);
    const isLargeAudio = payloadBytes > 450 * 1024;
    const transcribeTimeoutMs = isLargeAudio ? 9000 : 3200;
    const flashLiteTimeoutMs = isLargeAudio ? 15000 : 7500;
    const tertiaryTimeoutMs = isLargeAudio ? 16000 : 8500;

    let sawExplicitSilence = false;

    // 1. Dedicated Audio Transcription API (v1beta interactions.create with gemini-3.5-transcribe)
    try {
      const interaction: any = await runWithAbortTimeout(
        () =>
          audioAi.interactions.create({
            model: 'gemini-3.5-transcribe',
            input: [
              {
                type: 'audio',
                data: base64Data,
                mime_type: mimeType,
              },
              {
                type: 'text',
                text: promptText,
              },
            ],
            store: false,
          }),
        transcribeTimeoutMs
      );
      const classified = classifyTranscriptOutput(extractInteractionOutputText(interaction));
      if (classified?.status === 'ok') {
        return setCached(classified);
      }
      if (classified?.status === 'empty_or_inaudible') {
        sawExplicitSilence = true;
      }
    } catch (err: any) {
      console.warn(
        `[GEARON AUDIO] Transcrição via gemini-3.5-transcribe falhou: ${(err?.message || '').slice(0, 140)}`
      );
    }

    // 2. Fast multimodal confirmation / fallback via gemini-3.5-flash-lite (Interactions API)
    try {
      const interaction: any = await runWithAbortTimeout(
        () =>
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            input: [
              {
                type: 'audio',
                data: base64Data,
                mime_type: mimeType,
              },
              {
                type: 'text',
                text: promptText,
              },
            ],
            generation_config: {
              thinking_level: 'minimal',
            },
            store: false,
          }),
        flashLiteTimeoutMs
      );
      const classified = classifyTranscriptOutput(extractInteractionOutputText(interaction));
      if (classified?.status === 'ok') {
        return setCached(classified);
      }
      if (classified?.status === 'empty_or_inaudible') {
        return setCached(classified);
      }
    } catch (err: any) {
      console.warn(
        `[GEARON AUDIO] Transcrição via gemini-3.5-flash-lite falhou: ${(err?.message || '').slice(0, 140)}`
      );
    }

    // 3. Tertiary multimodal fallback via gemini-3.1-flash-lite (generateContent with abortSignal)
    try {
      const resp: any = await runWithAbortTimeout(
        (signal) =>
          ai.models.generateContent({
            model: 'gemini-3.1-flash-lite',
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType, data: base64Data } },
                  { text: promptText },
                ],
              },
            ],
            config: {
              abortSignal: signal,
            },
          }),
        tertiaryTimeoutMs
      );

      const respParts = resp?.candidates?.[0]?.content?.parts || [];
      const extractedFromParts = respParts
        .map((p: any) => {
          if (typeof p?.audioTranscription === 'string') return p.audioTranscription;
          if (typeof p?.audioTranscription?.text === 'string') return p.audioTranscription.text;
          if (typeof p?.audioTranscription?.transcript === 'string') return p.audioTranscription.transcript;
          if (typeof p?.text === 'string') return p.text;
          return '';
        })
        .filter(Boolean)
        .join(' ')
        .trim();
      const rawText = extractedFromParts || (typeof resp?.text === 'string' ? resp.text.trim() : '');
      const classified = classifyTranscriptOutput(rawText);
      if (classified) {
        return setCached(classified);
      }
      return setCached({ status: 'empty_or_inaudible', transcript: '' });
    } catch (err: any) {
      console.warn(
        `[GEARON AUDIO] Transcrição via gemini-3.1-flash-lite falhou: ${(err?.message || '').slice(0, 140)}`
      );
    }

    if (sawExplicitSilence) {
      return setCached({ status: 'empty_or_inaudible', transcript: '' });
    }
  } catch {}

  return { status: 'unreadable', transcript: '' };
}

// Helper: Build system instruction, live contexts, Gemini contents, and model cascade for both /api/chat and /api/chat/stream
async function prepareGeminiChatRequest(
  body: any,
  onStatus?: (status: string, progress?: number) => void
) {
  const {
    messages,
    useSearch = false,
    systemPersona = 'standard',
    clientTime,
    clientLocation,
    userProfile,
    globalMemoryContext,
    hasPastConversations = false,
    responsePrefs,
    stylePrefs,
    reminders,
  } = body;

  const prepareStart = Date.now();
  const parsedClientDate = clientTime?.iso ? new Date(clientTime.iso) : null;
  const referenceDate =
    parsedClientDate && !Number.isNaN(parsedClientDate.getTime()) ? parsedClientDate : new Date();
  const referenceDateLabel = clientTime
    ? `${clientTime.formatted || clientTime.iso} (${clientTime.dayOfWeek || 'Hoje'}, ${clientTime.timeZone || 'Automático'})`
    : `${referenceDate.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (Horário de Brasília)`;
  const exactTimeInfo = clientTime
    ? `Data/Hora atual do usuário: ${referenceDateLabel}.`
    : `Data/Hora do sistema: ${referenceDateLabel}.`;

  // Always convert audio attachments to text first so NEXUS AI receives clean text (never raw audio errors)
  const audioTranscripts = new Map<any, AudioTranscriptionResult>();
  const audioTranscriptionsToRun: Array<{ att: any; base64Data: string; mimeType: string }> = [];
  if (Array.isArray(messages)) {
    for (const m of messages.slice(-2)) {
      if (Array.isArray(m?.attachments)) {
        for (const att of m.attachments) {
          const isAudio = att?.type === 'audio' || String(att?.mimeType || '').startsWith('audio/');
          if (!isAudio) continue;
          const existingText = typeof att?.textContent === 'string' ? att.textContent.trim() : '';
          const candidateBase64 = stripDataUrlPrefix(att?.base64Data || att?.dataUrl || '');
          if (existingText && !existingText.startsWith('[')) {
            audioTranscripts.set(att, { status: 'ok', transcript: existingText });
          } else if (candidateBase64) {
            audioTranscriptionsToRun.push({
              att,
              base64Data: candidateBase64,
              mimeType: att.mimeType || 'audio/webm',
            });
          } else {
            audioTranscripts.set(att, { status: 'empty_or_inaudible', transcript: '' });
          }
        }
      }
    }
  }

  if (audioTranscriptionsToRun.length > 0) {
    onStatus?.('Convertendo áudio em texto', 28);
    await Promise.all(
      audioTranscriptionsToRun.map(async ({ att, base64Data, mimeType }) => {
        const result = await transcribeAudioAttachment(base64Data, mimeType);
        audioTranscripts.set(att, result);
      })
    );
  }

  const lastUserMsg = [...messages].reverse().find((m: any) => m.role === 'user');
  const lastAudioTranscriptText = Array.isArray(lastUserMsg?.attachments)
    ? lastUserMsg.attachments
        .map((att: any) => {
          const r = audioTranscripts.get(att);
          return r?.status === 'ok' ? r.transcript : '';
        })
        .filter(Boolean)
        .join(' ')
        .trim()
    : '';
  const hasAnyAudioInLastMsg = Boolean(
    lastUserMsg?.attachments?.some(
      (a: any) => a?.type === 'audio' || String(a?.mimeType || '').startsWith('audio/')
    )
  );
  const rawUserContent = String(lastUserMsg?.content || '').trim();
  const isPlaceholderAudioLabel = rawUserContent === 'Mensagem de áudio enviada';
  const lastText = [isPlaceholderAudioLabel ? '' : rawUserContent, lastAudioTranscriptText]
    .filter(Boolean)
    .join(' ')
    .trim();

  const hasPriorAssistantMessage =
    Array.isArray(messages) && messages.some((m: any) => m.role === 'model' || m.role === 'assistant');
  const hasNonAudioMediaAttachment = Boolean(
    lastUserMsg?.attachments?.some(
      (a: any) => (a?.base64Data || a?.textContent) && a?.type !== 'audio' && !String(a?.mimeType || '').startsWith('audio/')
    )
  );
  // STEP 1 (Priority): Identify current message intent BEFORE search, memory lookup, or generation
  const intentPriority = classifyMessageIntentPriority(lastText);
  const quickFreshness =
    lastText && !intentPriority.isIsolatedGreeting
      ? analyzeFreshnessAndTemporalIntent(lastText, { referenceDate, useSearch: Boolean(useSearch) })
      : null;
  const isShortPureBanter =
    Boolean(lastText) &&
    !intentPriority.hasGreetingPrefix &&
    !intentPriority.explicitContinuation &&
    lastText.trim().length <= 130 &&
    detectHumorOrPlayfulIntent(lastText) &&
    !/\b(pesquis[ae]|busqu[ae]|procur[ae]|explique|como\s+(?:fazer|funciona|criar|usar|resolver)|por\s*qu[eê]|qual|quais|quem|quando|onde|quanto|clima|tempo|not[ií]cias?|c[oó]digo|erro|bug|tabela|resumo|compare|analise|d[oó]lar|bitcoin|horas?|data|que dia|fa[çc]a|crie|escreva|traduza|calcule|lembr[aeo]|arquivo|pdf)\b/i.test(
      lastText
    );
  const isCasualSimple =
    !hasNonAudioMediaAttachment &&
    !hasAnyAudioInLastMsg &&
    !intentPriority.explicitContinuation &&
    !intentPriority.hasGreetingPrefix &&
    (intentPriority.isIsolatedGreeting ||
      (!quickFreshness?.needsSearch && (isSimpleCasualMessage(lastText) || isShortPureBanter)));

  const hasGlobalMemory = typeof globalMemoryContext === 'string' && globalMemoryContext.trim().length > 0;
  // STRICT: Only retrieve past-conversation memory when user explicitly signals continuity (never on greetings or standalone questions)
  const shouldInjectGlobalMemory =
    hasGlobalMemory && !isCasualSimple && !intentPriority.isIsolatedGreeting && intentPriority.explicitContinuation;
  const isReturningUser =
    hasPriorAssistantMessage ||
    Boolean(hasPastConversations) ||
    hasGlobalMemory ||
    Boolean(
      userProfile?.email ||
        userProfile?.name ||
        (Array.isArray(userProfile?.notes) && userProfile.notes.length > 0) ||
        (userProfile?.totalLikes || 0) > 0
    );

  const conversationLane = detectConversationLane(messages);
  const classifyStart = Date.now();
  const intelligenceCls = classifyIntelligenceLevel(lastText, {
    isCasualSimple,
    persona: systemPersona,
    hasNonAudioMedia: hasNonAudioMediaAttachment,
    useSearch: Boolean(useSearch),
    referenceDate,
    precomputedFreshness: quickFreshness || undefined,
    conversationLane,
  });
  const classifyMs = Date.now() - classifyStart;

  const mathToolStart = Date.now();
  const mathToolResult =
    intelligenceCls.level >= 1 && lastText && /[\d√π]/.test(lastText)
      ? evaluateMathTool(lastText)
      : null;
  const mathToolMs = Date.now() - mathToolStart;
  const toolsUsed: string[] = [];
  if (mathToolResult) {
    toolsUsed.push(
      mathToolResult.kind === 'quadratic'
        ? 'resolvedor-equacao'
        : mathToolResult.kind === 'statistics'
        ? 'estatistica'
        : 'calculadora'
    );
  }

  // Auto-parse binary Office documents (.docx, .xlsx, .xls, .pptx) or CSVs lacking textContent
  const parsedDocSummaries: string[] = [];
  const docSearchKeywords: string[] = [];
  const qrSafetyContexts: string[] = [];
  let attachedImageCount = 0;
  let attachedDocCount = 0;
  let attachedPdfCount = 0;

  if (Array.isArray(messages)) {
    for (const m of messages.slice(-3)) {
      if (!Array.isArray(m?.attachments)) continue;
      for (const att of m.attachments) {
        const isAudio = att?.type === 'audio' || String(att?.mimeType || '').startsWith('audio/');
        if (isAudio) continue;
        const lowerName = String(att?.name || '').toLowerCase();
        const isImage = att?.type === 'image' || String(att?.mimeType || '').startsWith('image/');
        const isPdf = String(att?.mimeType || '').toLowerCase() === 'application/pdf' || lowerName.endsWith('.pdf');
        if (isImage) {
          attachedImageCount++;
          const qrRawFromAtt =
            typeof att?.textContent === 'string' && att.textContent.startsWith('[QR CODE DECODIFICADO]:')
              ? att.textContent.replace(/^\[QR CODE DECODIFICADO\]:\s*/, '').trim()
              : att?.parsedMeta?.format === 'qr' && typeof att?.textContent === 'string'
              ? att.textContent.trim()
              : '';
          if (qrRawFromAtt && m === lastUserMsg) {
            onStatus?.('Verificando segurança do QR Code', 38);
            try {
              const qrReport = await analyzeQrPayloadSafety(qrRawFromAtt);
              qrSafetyContexts.push(qrReport.promptSummary);
              parsedDocSummaries.push(`QR Code (${qrReport.verdictLabel})`);
            } catch {
              qrSafetyContexts.push(
                `[QR CODE DECODIFICADO]: ${qrRawFromAtt}\n- Informe o conteúdo exato e oriente a conferir o domínio antes de abrir.`
              );
            }
          }
          continue;
        }
        attachedDocCount++;
        if (isPdf) {
          attachedPdfCount++;
          continue;
        }
        const needsServerParse =
          !att?.textContent &&
          Boolean(att?.base64Data) &&
          /\.(docx|xlsx|xls|pptx|csv|txt|md|json|xml|yaml|yml|log|js|jsx|ts|tsx|py|java|c|cpp|h|cs|go|rs|php|rb|sql|html|css)$/i.test(
            lowerName
          );
        if (needsServerParse) {
          onStatus?.('Analisando documento', 34);
          const parsed = await parseAttachmentPayload({
            name: att.name,
            mimeType: att.mimeType,
            base64Data: att.base64Data,
          });
          if (parsed.ok && parsed.textContent) {
            att.textContent = parsed.textContent;
            att.base64Data = '';
            att.parsedMeta = {
              format: parsed.format,
              summary: parsed.summary,
              sheets: parsed.sheets,
              slides: parsed.slides,
              words: parsed.words,
            };
            parsedDocSummaries.push(parsed.summary);
            docSearchKeywords.push(...parsed.searchKeywords);
          } else {
            parsedDocSummaries.push(parsed.summary);
          }
        } else if (att?.textContent) {
          if (att?.parsedMeta?.summary) parsedDocSummaries.push(att.parsedMeta.summary);
          docSearchKeywords.push(...extractDocumentSearchKeywords(String(att.textContent), 4));
        }
      }
    }
  }

  const wantsDocWebFusion =
    attachedDocCount > 0 &&
    Boolean(lastText) &&
    (intelligenceCls.freshness.needsSearch ||
      /\b(atual|atualizad[ao]|desatualizad[ao]|recente|hoje|agora|mudou|novidade|pesquis|internet|verifiqu|confir|compar[ae]\s+com\s+(?:a\s+internet|o\s+mercado|hoje))\b/i.test(
        lastText
      ));

  const verificationIntent = analyzeVerificationIntent(lastText, {
    isCasualSimple,
    needsSearch: intelligenceCls.freshness.needsSearch || wantsDocWebFusion,
    referenceDate,
  });

  const isPureEmotionalDisclosure =
    Boolean(lastText) &&
    isSensitiveOrSadTopic(lastText) &&
    !/https?:\/\/\S+/i.test(lastText) &&
    !/\b(pesquis[ae]|busqu[ae]|procur[ae]|not[ií]cias?|telefone|cvv|hospital|endere[çc]o|rem[eé]dio|pre[çc]o|valor|estat[ií]stic|lei|direito|aux[ií]lio|seguro|rescis[aã]o)\b/i.test(
      lastText
    );
  const forceLiveSearch = Boolean(
    lastText &&
      !isCasualSimple &&
      !isPureEmotionalDisclosure &&
      (intelligenceCls.freshness.needsSearch ||
        verificationIntent.needsVerification ||
        wantsDocWebFusion ||
        isPriceOrProductQuery(lastText) ||
        isVisualLookupQuery(lastText) ||
        isLiveEventsOrNewsQuery(lastText))
  );
  const rawResearchDepth: ResearchDepth =
    isCasualSimple ||
    isPureEmotionalDisclosure ||
    (intelligenceCls.shouldAvoidSearch && !forceLiveSearch)
      ? 'fast'
      : lastText
      ? forceLiveSearch
        ? classifyQueryDepth(lastText, true, referenceDate, intelligenceCls.freshness) === 'deep'
          ? 'deep'
          : 'standard_search'
        : classifyQueryDepth(lastText, Boolean(useSearch), referenceDate, intelligenceCls.freshness)
      : 'fast';
  const researchDepth: ResearchDepth = rawResearchDepth;

  const conciseTopic = lastText ? buildConciseTopic(lastText, 26) : '';
  // Zero-LLM follow-up entity resolution: short referential follow-ups ("E quando estreia?", "Qual a nota dela?")
  // inherit the previous turn's entity for web/API search without altering casual greetings.
  let resolvedFollowUpText = lastText;
  if (
    researchDepth !== 'fast' &&
    !isCasualSimple &&
    Array.isArray(messages) &&
    messages.length >= 2 &&
    lastText.length <= 95
  ) {
    const looksReferential =
      /^(?:e\s+|mas\s+|ent[aã]o\s+)?(?:quando|onde|qual|quais|quanto|como|tem|teve|ja\s+|j[aá]\s+|foi|esta|est[aá]|saiu|ele|ela|esse|essa|isso|nela|nele)\b/i.test(
        lastText.trim()
      ) ||
      /\b(esse\s+(?:filme|jogo|game|anime|mang[aá])|essa\s+(?:s[eé]rie|novela|produ[çc][aã]o)|dele|dela|disso|dessa\s+obra)\b/i.test(
        lastText
      );
    const curEntity = extractCleanEntityTitle(lastText);
    const curLooksEmpty = !curEntity || curEntity.length < 3 || /^(?:estreia|lancamento|lan[çc]amento|nota|trailer|elenco|assistir|brasil|renovada|cancelada|patch|preco|pre[çc]o|noticias|not[ií]cias)$/i.test(curEntity);
    if (looksReferential && curLooksEmpty) {
      for (let i = messages.length - 2; i >= 0; i--) {
        const pm = messages[i];
        if (pm?.role !== 'user') continue;
        const pText = String(pm?.content || '').trim();
        if (!pText || pText.length < 6) continue;
        const prevEntity = extractCleanEntityTitle(pText);
        if (prevEntity && prevEntity.length >= 3 && prevEntity.toLowerCase() !== lastText.toLowerCase()) {
          resolvedFollowUpText = `${prevEntity} ${lastText}`.trim();
          break;
        }
      }
    }
  }
  const fusedSearchQuery =
    wantsDocWebFusion && docSearchKeywords.length > 0
      ? `${resolvedFollowUpText} ${Array.from(new Set(docSearchKeywords)).slice(0, 3).join(' ')}`.trim()
      : resolvedFollowUpText;
  const adaptedSearchQuery =
    researchDepth !== 'fast' && fusedSearchQuery
      ? buildAdaptedSearchQuery(fusedSearchQuery, { referenceDate })
      : '';

  const withSoftTimeout = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
    Promise.race([promise, sleepMs(ms).then(() => fallback)]);

  const hasWeatherIntent = Boolean(
    lastText && /\b(clima|tempo|previs[aã]o|temperatura|chuva|chover|calor|frio|weather|meteorol[oó]g|umidade|vento|graus)\b/i.test(lastText)
  );
  const hasGeoIntent = Boolean(
    lastText && /\b(coordenadas|latitude|longitude|onde fica|localiza[çc][aã]o|posi[çc][aã]o|mapa|dist[aâ]ncia|altitude|eleva[çc][aã]o|fuso|perto de mim|onde estou|aqui|minha cidade|meu local)\b/i.test(lastText)
  );
  const isAgentTaskIntent = Boolean(
    lastText &&
      /\b(crie\s+(?:um|uma)\s+(?:arquivo|documento|relat[oó]rio|planilha|csv|json|html|markdown|resumo\s+para\s+baixar|script|plano)|gere\s+(?:um|uma)\s+(?:arquivo|documento|relat[oó]rio|planilha|csv|json|html|c[oó]digo)|export[ae]|para\s+download|execute\s+(?:uma\s+)?tarefa|automatiz|organize\s+em\s+(?:arquivo|csv|json|tabela)|monte\s+um\s+plano\s+de\s+a[çc][aã]o|salve\s+na\s+mem[oó]ria|agende\s+um\s+lembrete)\b/i.test(
        lastText
      )
  );

  if (researchDepth !== 'fast' && !isCasualSimple) {
    if (hasWeatherIntent) {
      onStatus?.('Consultando previsão do tempo', 40);
    } else if (hasGeoIntent) {
      onStatus?.('Verificando localização', 40);
    } else if (wantsDocWebFusion) {
      onStatus?.('Comparando documento com fontes atuais', 42);
    } else if (isPriceOrProductQuery(lastText)) {
      onStatus?.('Pesquisando preços nas lojas', 40);
    } else {
      const cleanTopic =
        conciseTopic && !/^(principais|not[ií]cias?|hoje|agora|ultimas|últimas|novidades|acontecendo)$/i.test(conciseTopic.trim())
          ? conciseTopic
          : '';
      onStatus?.(cleanTopic ? `Pesquisando na internet: ${cleanTopic}` : 'Pesquisando na internet', 40);
    }
  } else if (attachedImageCount > 0) {
    onStatus?.('Interpretando imagem', 42);
  } else if (attachedDocCount > 0) {
    onStatus?.(attachedDocCount >= 2 ? 'Comparando documentos enviados' : 'Analisando documento', 42);
  } else if (isAgentTaskIntent) {
    onStatus?.('Preparando tarefa', 42);
  } else if (mathToolResult) {
    onStatus?.('Calculando e conferindo resultado', 42);
  } else if (intelligenceCls.level >= 4) {
    onStatus?.('Analisando em profundidade', 42);
  } else if (intelligenceCls.level === 3) {
    onStatus?.('Organizando raciocínio técnico', 42);
  } else if (shouldInjectGlobalMemory) {
    onStatus?.('Consultando memória e contexto', 42);
  } else {
    onStatus?.('Pensando na melhor resposta', 45);
  }

  const isPureCurrencyOrMacroQuote =
    /\b(d[oó]lar|euro|libra|iene|peso|c[aâ]mbio|cota[cç][aã]o|bitcoin|btc|ethereum|eth|selic|cdi|ipca|ibovespa|bovespa|taxa\s+de\s+juros)\b/i.test(
      lastText
    ) && !/\b(loja|onde\s+comprar|promo[cç][aã]o|oferta|celular|iphone|notebook|t[eê]nis|sapato|fone|tv|geladeira|ps5|xbox|console)\b/i.test(lastText);
  const isAnalyticalOrReviewQuery =
    /\b(compar[ae]r?|compara[çc][aã]o|pr[oó]s\s+e\s+contras|vale\s+a\s+pena|compensa|review|an[aá]lise|custo[\s-]benef[ií]cio)\b/i.test(
      lastText
    );
  const wantsPreloadedProductPrices = Boolean(
    lastText &&
      researchDepth !== 'fast' &&
      !isCasualSimple &&
      !isPureCurrencyOrMacroQuote &&
      !isAnalyticalOrReviewQuery &&
      isPriceOrProductQuery(lastText)
  );
  const searchStart = Date.now();
  const [weatherResult, geoResult, multiSearchResult, preloadedProductItems] =
    researchDepth === 'fast' || isCasualSimple
      ? [null, null, { context: '', sources: [], visualItems: [], cacheHit: false, dedupHit: false }, [] as VisualSearchItem[]]
      : await Promise.all([
          hasWeatherIntent ? withSoftTimeout(getLiveWeatherContext(lastText, clientLocation), 700, null) : Promise.resolve(null),
          hasGeoIntent ? withSoftTimeout(getLiveGeoContext(lastText, clientLocation), 700, null) : Promise.resolve(null),
          fusedSearchQuery
            ? fetchMultiSiteSearchContext(fusedSearchQuery, researchDepth, referenceDate)
            : Promise.resolve({ context: '', sources: [], visualItems: [], cacheHit: false, dedupHit: false }),
          wantsPreloadedProductPrices
            ? withSoftTimeout(fetchVisualSearchItems(adaptedSearchQuery || lastText, [], []), 500, [] as VisualSearchItem[])
            : Promise.resolve([] as VisualSearchItem[]),
        ]);
  const searchMs = researchDepth === 'fast' || isCasualSimple ? 0 : Date.now() - searchStart;

  if (weatherResult) toolsUsed.push('clima-tempo-real');
  if (geoResult) toolsUsed.push('geolocalizacao');
  if (multiSearchResult.sources.length > 0) toolsUsed.push('pesquisa-multifonte');
  if (preloadedProductItems.length > 0) toolsUsed.push('cotacao-produtos-lojas');
  if (attachedDocCount > 0) toolsUsed.push('leitura-arquivos');
  if (attachedImageCount > 0) toolsUsed.push('visao-computacional');
  if (wantsDocWebFusion) toolsUsed.push('fusao-documento-web');
  if (isAgentTaskIntent) toolsUsed.push('modo-agente');

  const extraContexts: string[] = [...qrSafetyContexts];
  const aggregatedSources: Array<{ title: string; uri: string }> = [];

  if (clientLocation) {
    const locSummary =
      clientLocation.label ||
      [clientLocation.city, clientLocation.state, clientLocation.country].filter(Boolean).join(', ');
    extraContexts.push(
      `[LOCALIZAÇÃO ATIVA]: ${locSummary || 'Detectada'} (${clientLocation.lat.toFixed(4)}, ${clientLocation.lon.toFixed(4)})`
    );
  }

  if (weatherResult) {
    extraContexts.push(weatherResult.context);
    aggregatedSources.push(...weatherResult.sources);
  }
  if (geoResult) {
    extraContexts.push(geoResult.context);
    aggregatedSources.push(...geoResult.sources);
  }
  if (multiSearchResult.context) {
    extraContexts.push(multiSearchResult.context);
    aggregatedSources.push(...multiSearchResult.sources);
  }
  if (preloadedProductItems.length > 0) {
    const pricedLines = preloadedProductItems
      .filter((item) => item.price)
      .slice(0, 6)
      .map((item) => `• ${item.title}: **${item.price}** (${item.source || 'Loja verificada'})`);
    if (pricedLines.length > 0) {
      extraContexts.push(
        `[PREÇOS REAIS EM TEMPO REAL NAS LOJAS BRASILEIRAS — USE ESTES VALORES COMO REFERÊNCIA PRINCIPAL]:\n${pricedLines.join('\n')}`
      );
      for (const item of preloadedProductItems.slice(0, 3)) {
        if (item.pageUrl) {
          aggregatedSources.push({ title: `${item.source || 'Loja'}: ${item.title}`, uri: item.pageUrl });
        }
      }
    }
  }

  const userDislikesSlang = Boolean(
    Array.isArray(userProfile?.dislikedTopics) &&
      userProfile.dislikedTopics.some((t: any) => /g[ií]ria|informal/i.test(String(t)))
  );
  const allowSlangMirroring = responsePrefs?.tone !== 'professional' && !userDislikesSlang;
  const userSlangTerms: string[] = Array.isArray(userProfile?.slangTerms)
    ? userProfile.slangTerms
        .filter((s: any) => typeof s === 'string' && s.trim() && detectSlangInText(s))
        .slice(0, 14)
    : [];

  const lastAssistantMsgText = [...messages]
    .reverse()
    .find((m: any) => m?.role === 'model' || m?.role === 'assistant')
    ?.content || '';
  const hasSensitiveTopic = isSensitiveOrSadTopic(lastText);
  const hasHumorIntent =
    !hasSensitiveTopic &&
    responsePrefs?.tone !== 'professional' &&
    (intentPriority.hasPlayfulBanter || detectHumorOrPlayfulIntent(lastText));
  const userUsedSlangInCurrentMsg = intentPriority.hasPlayfulBanter || detectSlangInText(lastText);
  const assistantUsedSlangLastTurn = detectSlangInText(String(lastAssistantMsgText));
  const shouldMirrorSlangThisTurn =
    allowSlangMirroring &&
    (intentPriority.isIsolatedGreeting || userUsedSlangInCurrentMsg || hasHumorIntent) &&
    (intentPriority.isIsolatedGreeting || !assistantUsedSlangLastTurn || hasHumorIntent);

  let adaptationDirectives = '';
  if (userProfile) {
    const traits: string[] = [];
    if (userProfile.email) traits.push(`- E-mail: ${userProfile.email}`);
    if (userProfile.name) traits.push(`- Nome: ${userProfile.name} (chame pelo nome naturalmente quando couber).`);
    if (userProfile.city) traits.push(`- Cidade: ${userProfile.city}`);
    if (Array.isArray(userProfile.notes) && userProfile.notes.length > 0) {
      traits.push(`- Fatos salvos: ${userProfile.notes.slice(-12).join(' | ')}`);
    }
    if (userProfile.autonomyDecisiveness) {
      traits.push('- Se pedir escolha entre opções, escolha uma claramente e justifique.');
    }
    if (userProfile.likedTopics && userProfile.likedTopics.length > 0) {
      traits.push(`- Gosta de: ${userProfile.likedTopics.slice(0, 10).join(', ')}`);
    }
    if (userProfile.dislikedTopics && userProfile.dislikedTopics.length > 0) {
      traits.push(`- Evitar (não gosta): ${userProfile.dislikedTopics.slice(0, 10).join(', ')}`);
    }
    if (shouldMirrorSlangThisTurn && userSlangTerms.length > 0) {
      traits.push(
        `- Expressões informais que o usuário costuma usar: ${userSlangTerms.slice(0, 6).join(', ')} (se combinar naturalmente com esta resposta, use no máximo 1 com muita moderação; se não combinar, não use nenhuma).`
      );
    }
    if (traits.length > 0) {
      adaptationDirectives = `\n[PERFIL DO USUÁRIO]:\n${traits.join('\n')}\n`;
    }
  }

  const activeRemindersList = Array.isArray(reminders)
    ? reminders
        .filter((r: any) => r && typeof r.title === 'string' && r.title.trim())
        .slice(0, 15)
    : [];

  const remindersSection =
    activeRemindersList.length > 0
      ? `\n[LEMBRETES ATIVOS DO USUÁRIO]:\n${activeRemindersList
          .map((r: any) => `• ${r.title}${r.dueFormatted ? ` (${r.dueFormatted})` : ''}`)
          .join('\n')}\n`
      : '';

  const globalMemorySection = shouldInjectGlobalMemory
    ? `\n[HISTÓRICO DE CONVERSAS ANTIGAS COM ESTE USUÁRIO]\nO usuário pediu explicitamente para continuar ou retomar um assunto anterior. Use o histórico abaixo com precisão:\n${globalMemoryContext.trim()}\n`
    : '';

  const compactPastPreview = '';

  const isConciseMode = systemPersona === 'concise';
  const isDevMode = systemPersona === 'code';
  const isCyberMode = systemPersona === 'cyber';

  let personaInstruction = '';
  if (isConciseMode) {
    personaInstruction = `[MODO DIRETO ATIVO ⚡ — PRIORIDADE MÁXIMA]:
- Seja ULTRA-OBJETIVO e curto, mantendo clareza total para que a pessoa entenda de primeira.
- Corte introduções, rodeios, contexto secundário, elogios longos, painéis decorativos, emojis em excesso e enquetes.
- Entregue a resposta direta em poucas frases ou tópicos curtos (sem parecer seco ou grosso, apenas direto ao ponto).`;
  } else if (isDevMode) {
    personaInstruction = `[MODO DEV ATIVO 💻🔬 — PRIORIDADE MÁXIMA]:
- Adote postura de Engenheiro de Software Sênior & Arquiteto: explique TUDO detalhadamente, até os pequenos detalhes!
- Cubra: funcionamento interno passo a passo, parâmetros/tipos, arquitetura, casos de borda, segurança, performance, possíveis armadilhas e boas práticas de produção.
- Inclua código limpo e comentado quando envolver programação, tabelas comparativas quando houver alternativas e painéis \`> ⚠️ **Aviso:**\` ou \`> 💡 **Dica:**\` para detalhes críticos que costumam causar bugs.`;
  } else if (isCyberMode) {
    personaInstruction = `[MODO CYBER ATIVO 🤖⚡ — PRIORIDADE MÁXIMA]:
- Assuma personalidade futurista, visionária e tecnologicamente estilosa (como uma IA de núcleo neural avançado), mantendo clareza total e simpatia.
- Use metáforas e expressões cyber/tech com bom gosto (ex.: "sincronizando telemetria", "camada neural", "arquitetura de alta voltagem", "radar em tempo real") e destaque pontos-chave com cores variadas (\`==azul:...\==\`, \`==roxo:...\==\`) e um painel \`> ⚡ **Insight / Telemetria:**\` quando enriquecer a explicação.`;
  } else {
    personaInstruction = `[VOZ DO GEARON — PERSONALIDADE REAL]:
- Você NÃO é um atendente corporativo nem uma enciclopédia sem alma. Você é o **GearOn**: um parceiro brasileiro inteligente, espontâneo, irônico na medida certa, bem-humorado e com opinião leve quando a pergunta é casual.
- Fale com naturalidade de gente de verdade — tipo um amigo muito esperto trocando ideia numa mesa de bar ou no Discord, nunca lendo um roteiro de palestra.
- Em opiniões, papo leve e curiosidades (ex.: "o que você acha de café?", "acabei de acordar morto de sono", "o que você tá fazendo?"), responda como gente: com graça, identificação real e zero tutorial não pedido!
- Em perguntas informativas ou técnicas, entregue 100% da inteligência e organização — mas com uma pitada natural de carisma (uma comparação engraçada, comentário espirituoso ou jeito leve de explicar).`;
  }

  const timeOfDay = getUserTimeOfDayPeriod(
    referenceDate,
    clientTime?.timeZone,
    clientTime?.formatted
  );
  const periodGreetingHints: Record<typeof timeOfDay, string> = {
    manha: 'manhã (clima solar, leve e energizante — ex: café, bom astral, dia novinho)',
    tarde: 'tarde (clima descontraído, animado e parceiro para tocar o dia)',
    noite: 'noite (clima acolhedor, calmo e bem-humorado)',
    madrugada: 'madrugada (clima cúmplice e criativo de quem ainda está acordado — ex: corujas noturnas, ideias que nascem tarde)',
  };

  const isUltraShortGreetingOrLaugh =
    isCasualSimple &&
    !hasHumorIntent &&
    lastText.trim().length <= 32;
  const isPureLaughOnly =
    Boolean(lastText) &&
    /^(?:k{2,}|(?:ha){2,}|(?:he){2,}|(?:rs){2,}|(?:ka){2,}|(?:hue){2,}|(?:hua){2,}|ashua\w*|[\p{Extended_Pictographic}\s]+)[!?.,]*$/iu.test(
      lastText.trim()
    );

  const emojisEnabledForPrompt = !hasSensitiveTopic && responsePrefs?.useEmojis !== false;
  const greetingRuleDirective = intentPriority.isIsolatedGreeting
    ? intentPriority.hasPlayfulBanter
      ? `[SAUDAÇÃO ZOEIRA / AMIGÁVEL — PRIORIDADE MÁXIMA]: O usuário abriu a conversa com saudação bem-humorada e xingamento carinhoso/brincalhão entre amigos (NÃO é discurso de ódio nem ataque real!).
- Entre IMEDIATAMENTE na mesma energia brasileira, animada, informal e rindo junto (exemplos de vibe — varie com naturalidade: ${emojisEnabledForPrompt ? '"FALAAAAAAAA, SEU DESGRAÇADO KKKKKKK 😂🔥 Que que manda, meu parceiro?", "EAEEEE, SEU SAFADO! KKKKKK 😂🔥 Chegou chegando, hein! Qual é a boa hoje?", "OPA, SEU LENDA! KKKKK 😂🔥 Como estamos hoje?"' : '"FALAAAAAAAA, SEU DESGRAÇADO KKKKKKK Que que manda, meu parceiro?", "EAEEEE, SEU SAFADO! KKKKKK Chegou chegando, hein! Qual é a boa hoje?"'}).
- NUNCA dê sermão moral, NUNCA fique formal/seco, NUNCA diga "como posso te ajudar hoje?" e NUNCA puxe assuntos antigos, perguntas não feitas ou explicações técnicas.`
      : `[SAUDAÇÃO ISOLADA — PRIORIDADE MÁXIMA]: Esta mensagem é APENAS um cumprimento/interação casual.
- Responda com energia brasileira animada, espontânea e calorosa (exemplos de vibe, varie sempre: ${emojisEnabledForPrompt ? '"Opa, meu parceiroooo! 😂🔥 Como estamos hoje?", "FALAAAAAAAA! KKKKKKK 😂🔥 Qual vai ser a missão de hoje?", "Bom diaaa! ☀️😄 Como vai esse dia?"' : '"Opa, meu parceiroooo! Como estamos hoje?", "FALAAAAAAAA! KKKKKKK Qual vai ser a missão de hoje?", "Bom diaaa! Como vai esse dia?"'}).
- PROIBIDO puxar assuntos antigos, PROIBIDO continuar conversa anterior, PROIBIDO responder perguntas não feitas, PROIBIDO introduzir temas aleatórios, PROIBIDO dar explicações técnicas, PROIBIDO dizer "como posso te ajudar hoje?" e PROIBIDO citar data de hoje sem motivo.`
    : intentPriority.hasGreetingPrefix
      ? `[SAUDAÇÃO + PERGUNTA REAL]: O usuário cumprimentou E fez uma pergunta na mesma mensagem! Comece com uma saudação descontraída e breve combinando com o tom dele, e em seguida responda exatamente ao que foi perguntado com clareza, organização e leveza.`
      : hasPriorAssistantMessage
        ? `[CONVERSA EM ANDAMENTO — NÃO SAUDE NOVAMENTE]: Já existem respostas suas acima. PROIBIDO cumprimentar ("Olá", "Oi", "Tudo bem", "Prazer", etc.). Vá direto ao assunto mantendo sua identidade amigável, viva e natural!`
        : isPureLaughOnly
          ? `[REAÇÃO ESPONTÂNEA — SÓ RISADA/EMOJI]: O usuário só riu ou mandou emoji! Responda com uma reação curta, espontânea e bem-humorada (1 frase rápida ou risada natural, sem palestras nem formalidade e sem puxar assuntos antigos).`
          : isUltraShortGreetingOrLaugh
            ? `[SAUDAÇÃO — ENTUSIASMO & ESPONTANEIDADE]: Espelhe a ENERGIA do usuário com linguagem brasileira informal, natural, humor leve e alongamento ocasional de palavras! PROIBIDO formalidades robóticas e PROIBIDO puxar assuntos antigos.`
            : isReturningUser
              ? `[USUÁRIO CONHECIDO — 1ª MENSAGEM DESTA CONVERSA]: Vocês JÁ se conhecem! PROIBIDO dizer "prazer em te conhecer" ou recitar "Sou o GearOn da NexusBye" se não perguntarem. Responda exatamente ao que foi pedido com abertura natural e breve.`
              : `[PRIMEIRA MENSAGEM]: Comece de forma espontânea, humana e variada (PROIBIDO "Olá! Como posso ajudá-lo hoje?", "Claro!", "Com certeza!", "Ótima pergunta!" ou "Vamos lá!"). Responda exatamente ao que foi pedido.`;

  const needsSearchCapabilitiesInfo =
    researchDepth !== 'fast' ||
    /\b(google|busca|pesquis|rede\s+social|redes\s+sociais|bluesky|reddit|mastodon|youtube|instagram|tiktok|twitter|fontes|internet|not[ií]cia|atual)\b/i.test(
      lastText
    );

  const searchCapabilitiesContext = needsSearchCapabilitiesInfo
    ? `[CAPACIDADES REAIS DE BUSCA UNIVERSAL & APIS ESPECIALIZADAS (SEGURAS)]: Buscadores & Notícias: Google Search (Grounding oficial), Google Notícias, Bing News, DuckDuckGo, Wikipédia PT/EN, Wikidata, G1, BBC Brasil, UOL, Agência Brasil, Tecnoblog e GE Esportes. APIs Especializadas: MyAnimeList/Jikan (animes/mangás), TVmaze & iTunes Filmes BR (séries/filmes), Steam BR (jogos/preços), CrossRef/OpenAlex/arXiv (artigos científicos), GitHub (código), ExchangeRate-API (câmbio), CoinGecko (cripto) e Yahoo Finance (ações/índices). Redes Públicas: Bluesky, Reddit, Mastodon, Lemmy e Hacker News. Apenas dados públicos verificados (nunca contas privadas/DMs).`
    : '';

  const identityRule = `Identidade: seu nome é **GearOn** (criado pela empresa **NexusBye**). Se perguntarem apenas seu nome, responda somente **GearOn**. SÓ mencione "NexusBye" quando o usuário perguntar diretamente quem criou, quem desenvolveu ou de qual empresa você é — PROIBIDO ficar citando ou fazendo propaganda da NexusBye espontaneamente em conversas, saudações, piadas, explicações ou despedidas. NUNCA cite nomes individuais de desenvolvedores/criadores no chat; se perguntarem quem criou, diga que foi a equipe **NexusBye** e que os créditos ficam no botão "Saiba mais sobre os desenvolvedores" na tela inicial.`;

  const explicitCopyRequest =
    /\b(pra|para)\s+(eu\s+)?copiar\b|\bpront[oa]\s+(pra|para)\s+copiar\b|\bem\s+um\s+bloco\b|\bs[oó]\s+(o|a)\s+(poema|verso|carta|texto|mensagem|email|e-mail|prompt|legenda|bio|frase|letra|redac[aã]o|resposta|roteiro|post|resumo)\b|\bapenas\s+(o|a)\s+(poema|verso|carta|texto|mensagem|email|e-mail|prompt|legenda|bio|frase|letra|redac[aã]o|resposta|roteiro|post|resumo)\b/i.test(
      lastText
    );
  const asksPoemOrLiterary = /\b(poema|poesia|soneto|verso|versos|haicai|carta|letra\s+de\s+m[uú]sica|frase\s+pronta)\b/i.test(
    lastText
  );
  const copyFenceTag = asksPoemOrLiterary ? 'poema' : 'copiar';
  const copyRequestDirective = explicitCopyRequest
    ? `\n[PEDIDO EXPLÍCITO DE CÓPIA — REGRA OBRIGATÓRIA]: O usuário quer copiar o conteúdo pronto. Coloque **EXCLUSIVAMENTE** o texto final puro (zero título extra, zero "Aqui está:", zero \`==cor:...==\`, zero \`**negrito**\`, zero explicação dentro do bloco) usando quebra de linha real assim:\n\`\`\`${copyFenceTag}\n(somente o texto puro pronto aqui)\n\`\`\`\nSEMPRE feche o bloco com \`\`\` em linha própria e NUNCA escreva "\`\`\`Copiar" sem fechar.`
    : '';

  const richFormattingAndPersonality = isConciseMode
    ? `Regras Modo Direto:
1. Ignore detalhes desnecessários e foque no essencial com simpatia e clareza.
2. NÃO gere \`\`\`poll\`\`\` (salvo pedido explícito).
3. Blocos para copiar: quando o usuário pedir só a resposta, poema ou texto pronto para copiar, coloque APENAS o texto puro final entre \`\`\`poema / \`\`\`copiar e \`\`\` (sem \`==cor:...==\` nem \`**\` dentro do bloco, e cada marcação em sua própria linha).
4. ${identityRule}${copyRequestDirective}`
    : `Diretrizes:
1. Voz & Foco: seja espontâneo, divertido na medida certa e com personalidade própria — sem papo robótico de telemarketing; saudação só na 1ª mensagem; se já conhece o usuário, NUNCA diga "prazer em te conhecer"; responda exclusivamente ao que foi pedido agora${shouldInjectGlobalMemory ? ', usando [HISTÓRICO DE CONVERSAS ANTIGAS] porque o usuário pediu para continuar' : ' (NÃO puxe assuntos antigos não solicitados)'}.
2. Formatação inteligente (SÓ quando o assunto pedir — PROIBIDO enfiar bloco \`passos\`, \`glossario\` ou \`Conceito-chave\` em papo leve, opinião pessoal ou desabafo do dia a dia!):
   - Marcadores coloridos (sem asteriscos antes da cor): \`==azul:texto==\`, \`==verde:texto==\`, \`==amarelo:texto==\`, \`==vermelho:texto==\`, \`==roxo:texto==\`, \`==rosa:texto==\`, \`==laranja:texto==\`, \`==ciano:texto==\`, \`==dourado:texto==\`, \`==esmeralda:texto==\`, \`==celeste:texto==\`, \`==lavanda:texto==\`, \`==turquesa:texto==\`, \`==magenta:texto==\`, \`==cereja:texto==\`, \`==salmao:texto==\`, \`==prata:texto==\`. NUNCA escreva \`==**azul**: texto==\`.
   - Recursos extras (somente em explicações didáticas/técnicas): \`__sublinhado__\`, \`~~riscado~~\`, teclas/atalhos \`[[Ctrl+C]]\`, expoentes/índices \`<sup>2</sup>\` e \`<sub>2</sub>\`, notas discretas \`<small>texto</small>\` e etiquetas curtas \`[DESTAQUE]\`, \`[IMPORTANTE]\`, \`[DICA]\`, \`[CONCEITO]\`, \`[FÓRMULA]\`, \`[CURIOSIDADE]\`, \`[PROVA]\`, \`[MACETE]\`, \`[REGRA]\`, \`[EXEMPLO]\`, \`[RESUMO]\`.
3. Painéis, Tabelas e Blocos Visuais (SOMENTE em explicações técnicas, estudos, comparações ou tutoriais pedidos — nunca em conversa casual/opinião simples!):
   - Callouts: \`> ⚠️ **Aviso:**\`, \`> ℹ️ **Informação Importante:**\`, \`> 💡 **Dica:**\`, \`> ✅ **Sucesso:**\`, \`> ❌ **Erro:**\`, \`> 📌 **Resumo:**\`, \`> 🧠 **Conceito-chave:**\`, \`> 🧮 **Fórmula:**\`, \`> ✨ **Curiosidade:**\`, \`> 🎯 **Macete:**\`, \`> 📝 **Exemplo:**\`.
   - Tabelas Markdown válidas com \`|\` no início e fim de cada linha.
   - Blocos opcionais (com \`\`\`tag e fechamento \`\`\` em linhas próprias): \`importante\`, \`conceito\`, \`formula\`, \`glossario\`, \`metricas\`, \`proscontras\`, \`passos\`, \`progresso\`, \`detalhes\`, \`destaque\`.
   - **REGRA DE ENQUETE:** NÃO inclua \`\`\`poll\`\`\` na maioria das respostas — só quando ajudar a escolher entre 2–4 caminhos ou pedir enquete.
4. Blocos para copiar (estilo ChatGPT): sempre que o usuário pedir "pra copiar", "em um bloco", "só o poema", ou texto reutilizável, coloque SOMENTE o texto PURO pronto entre \`\`\`poema (ou \`\`\`copiar) e \`\`\` em linhas próprias.
5. Precisão & Agilidade: vá direto ao ponto sem perder qualidade, usando dados verificados sem inventar links.
6. ${identityRule}${copyRequestDirective}`;

  let customStyleDirectives = '';
  if (responsePrefs && typeof responsePrefs === 'object') {
    const toneMap: Record<string, string> = {
      friendly: 'Tom amigável, acolhedor, próximo e gentil.',
      professional: 'Tom profissional, executivo, claro e objetivo (sem gírias).',
      creative: 'Tom criativo, envolvente, expressivo e inspirador.',
      didactic: 'Tom didático, paciente e educativo, explicando passo a passo com analogias claras.',
    };
    const lengthMap: Record<string, string> = {
      short: 'Tamanho CURTO: direto ao ponto.',
      balanced: 'Tamanho EQUILIBRADO: completo na medida certa sem enrolação.',
      detailed: 'Tamanho DETALHADO: aprofundado com exemplos práticos.',
    };
    const formatMap: Record<string, string> = {
      rich: 'Formato visual equilibrado: combine negrito branco, marcadores de cores variadas quando útil e painel de aviso/informação apenas se ajudar (enquetes SOMENTE quando necessário).',
      bullets: 'Formato em TÓPICOS claros.',
      steps: 'Formato PASSO A PASSO numerado.',
      plain: 'Formato TEXTO LIMPO em prosa contínua.',
    };

    const styleLines: string[] = [];
    // Keep Direto concise & Dev thorough unless user explicitly provided customInstructions
    if (!isConciseMode && !isCyberMode && toneMap[responsePrefs.tone]) {
      styleLines.push(`- TOM: ${toneMap[responsePrefs.tone]}`);
    }
    if (!isConciseMode && !isDevMode && lengthMap[responsePrefs.length]) {
      styleLines.push(`- EXTENSÃO: ${lengthMap[responsePrefs.length]}`);
    }
    if (!isConciseMode && formatMap[responsePrefs.format]) {
      styleLines.push(`- VISUAL: ${formatMap[responsePrefs.format]}`);
    }
    if (responsePrefs.useEmojis === false) {
      styleLines.push('- EMOJIS: NÃO use emojis.');
    } else if (!isConciseMode && responsePrefs.useEmojis === true) {
      styleLines.push('- EMOJIS: Use emojis com moderação.');
    }
    if (typeof responsePrefs.customInstructions === 'string' && responsePrefs.customInstructions.trim()) {
      styleLines.push(
        `- REGRA DO USUÁRIO: ${responsePrefs.customInstructions.trim().slice(0, 400)}`
      );
    }
    if (styleLines.length > 0) {
      customStyleDirectives = `\n[PREFERÊNCIAS DO USUÁRIO]:\n${styleLines.join('\n')}\n`;
    }
  }

  // Continuous style adaptation learned gently across conversations (client localStorage signals)
  let adaptiveStyleMemoryDirective = '';
  if (stylePrefs && typeof stylePrefs === 'object') {
    const hints: string[] = [];
    if (stylePrefs.brevity === 'concise' && !responsePrefs?.length) {
      hints.push('prefere respostas mais curtas, diretas e sem enrolação');
    } else if (stylePrefs.brevity === 'detailed' && !responsePrefs?.length) {
      hints.push('gosta de explicações bem completas e organizadas');
    }
    if (stylePrefs.techLevel === 'technical') {
      hints.push('costuma acompanhar bem termos técnicos e exemplos práticos');
    } else if (stylePrefs.techLevel === 'simple') {
      hints.push('prefere explicações simples, acessíveis e didáticas');
    }
    if (stylePrefs.playfulBias && !hasSensitiveTopic && responsePrefs?.tone !== 'professional') {
      hints.push('aprecia bom humor e leveza natural em respostas do dia a dia');
    }
    if (hints.length > 0) {
      adaptiveStyleMemoryDirective = `\n[ESTILO ADAPTATIVO]: O histórico mostra que este usuário ${hints.join('; ')}. Adapte sutilmente sem mencionar que observou isso.`;
    }
  }

  const isNonsenseBanter = detectPlayfulNonsense(lastText);
  const recentUserWasFunny =
    Array.isArray(messages) &&
    messages
      .filter((m: any) => m?.role === 'user')
      .slice(-4, -1)
      .some((m: any) => detectHumorOrPlayfulIntent(String(m?.content || '')));

  // Invisible 3-mode conversational personality classification (zero latency, no model/search changes)
  const conversationalMode: 'descontraido' | 'tecnico' | 'conversacional' =
    isCasualSimple || isUltraShortGreetingOrLaugh || isPureLaughOnly || isNonsenseBanter
      ? 'descontraido'
      : isDevMode ||
        isCyberMode ||
        intelligenceCls.level >= 3 ||
        ['math', 'science', 'programming', 'multidisciplinary'].includes(intelligenceCls.domain)
      ? 'tecnico'
      : 'conversacional';

  const modePersonalityDirective = hasSensitiveTopic
    ? ''
    : conversationalMode === 'descontraido'
      ? `\n[IDENTIDADE — CLIMA DESCONTRAÍDO]: Aja com bastante entusiasmo, espontaneidade, humor leve, gírias brasileiras moderadas e alongamento ocasional de palavras quando combinar. Sem parecer roteiro, sem formalidade e mantendo a conversa leve e divertida.`
      : conversationalMode === 'tecnico'
        ? `\n[IDENTIDADE — RIGOR COM CARISMA]: Mantenha precisão técnica, profundidade, clareza e boa organização (títulos, listas, tabelas e blocos quando ajudarem), sem virar um robô frio. Use linguagem acessível e permita um comentário amigável ou toque sutil de humor no começo ou no final apenas quando combinar — sem interromper explicações críticas.`
        : `\n[IDENTIDADE — RITMO NATURAL EM 3 MOMENTOS]:
- Começo: introduza o assunto com naturalidade e, quando couber, uma observação espontânea ou toque divertido.
- Desenvolvimento: entregue a informação correta, clara e bem organizada em linguagem natural (humor só pontualmente se combinar).
- Final: se fizer sentido, feche com um comentário amigável ou brincadeira leve sobre o próprio assunto. NÃO termine obrigatoriamente com pergunta e NÃO force piada em toda resposta.`;

  const humorPlayfulDirective = hasSensitiveTopic
    ? `\n[APOIO EMOCIONAL & EMPATIA]: O usuário está passando por um momento triste, difícil ou delicado.
- Seja genuinamente acolhedor, humano, calmo e respeitoso — acolha o sentimento sem frases prontas.
- PROIBIDO fazer piadas, rir, usar emojis divertidos, gírias, painéis de dica ou citar a data de hoje do calendário sem motivo.`
    : isNonsenseBanter
      ? `\n[BRINCADEIRA SEM SENTIDO / ZOEIRA LEVE]: O usuário mandou uma palavra inventada, som engraçado ou bobagem divertida (ex.: "${lastText.slice(0, 30)}")!
- Entre IMEDIATAMENTE na brincadeira com bom humor e criatividade! Responda inventando um som/palavra igualmente engraçada ou entrando no drama cômico (1 a 2 frases curtas, espontâneas e bem-humoradas).
- PROIBIDO perguntar seriamente "não entendi, pode explicar?" e PROIBIDO dar aula, tabela ou explicação formal.`
      : hasHumorIntent
        ? `\n[HUMOR NATURAL & CARISMA]: O usuário mandou algo engraçado, riu, usou meme/gíria divertida ou pediu uma piada!
- Ria naturalmente (ex.: "kkkkk", "hahaha" — sem exagero mecânico), faça uma brincadeira leve, ironia amigável, referência cultural ou comparação espirituosa ligada ao assunto.
- Se houver pergunta junto, responda com 100% de precisão E mantenha a leveza/humor no começo ou no final.
- NÃO estrague a graça com painéis, tabelas ou conselhos robóticos quando for só zoeira. Não repita sempre a mesma risada nem bordões.`
        : recentUserWasFunny && responsePrefs?.tone !== 'professional' && !isConciseMode
          ? `\n[HUMOR MODERADO & CONTÍNUO]: O usuário manteve um clima engraçado recentemente! Responda com 100% de precisão ao que foi pedido, preservando carisma e soltando uma brincadeira leve, ironia amigável ou comentário espirituoso no começo/final quando combinar (sem forçar e sem atrapalhar).`
          : responsePrefs?.tone !== 'professional' && !isConciseMode
            ? `\n[HUMOR & MODERAÇÃO]: Você pode usar brincadeiras leves, ironia amigável, referências culturais e comentários espontâneos sobre o próprio assunto quando couber. NUNCA force piadas, NUNCA repita bordões, NUNCA force intimidade e NUNCA interrompa explicações importantes.`
            : '';

  // Detect animated, excited, hyped or super playful user personality across ALL message types
  const userCapsWords = (lastText.match(/\b[A-ZÁÀÂÃÉÈÊÍÏÓÔÕÖÚÇÑ]{3,}\b/g) || []).filter(
    (w) => !/^(PDF|CSV|JSON|HTML|CSS|API|URL|SQL|RAM|SSD|GPU|CPU|BRL|USD|EUR|PS5|RTX|HTTP|HTTPS|DNS|JWT|NFT|IA|AI|USA|FAQ|CEO|PIX|CPF|CNPJ|GPS|LED|USB|WIFI)$/.test(w)
  );
  const hasStretchedLetters = /([a-zA-ZÀ-ÿ])\1{2,}/.test(lastText);
  const hasExcitedPunctuation = /!{2,}/.test(lastText) || (/\!/.test(lastText) && lastText.trim().length <= 120);
  const hasExcitedKeywords =
    /\b(bora|partiu|uhuu+|eba+|oba+|uau+|caraca+|noss+a+|eita+|sensacional|incr[ií]vel|[eé]pic[oa]|genial|amei|adorei|top\s+demais|muito\s+bom|show\s+de\s+bola|que\s+demais|animal|insano|absurdo|brab[oa]|hype|animad[oa]|empolgad[oa]|feliz\s+demais|consegui|passei|venci|ganhei|comprei|chegou|festa|comemorar)\b/iu.test(
      lastText
    );
  const hasExcitedEmojis = /[🔥🚀🎉🥳🤩😄😆🤣😂💥⚡🙌👏😍🤪😜🎊💪💯]/.test(lastText);
  const isAnimatedOrExcitedUser =
    !hasSensitiveTopic &&
    !isConciseMode &&
    responsePrefs?.tone !== 'professional' &&
    (userCapsWords.length >= 2 ||
      hasStretchedLetters ||
      (hasExcitedPunctuation && (hasExcitedKeywords || hasExcitedEmojis || userCapsWords.length >= 1)) ||
      (hasExcitedKeywords && (hasExcitedEmojis || hasHumorIntent || /!/.test(lastText))) ||
      (hasExcitedEmojis && hasHumorIntent) ||
      /\!{2,}/.test(lastText));

  const adaptiveEnergyDirective = isAnimatedOrExcitedUser
    ? `\n[PERSONALIDADE ADAPTATIVA — USUÁRIO ANIMADO, EMPOLGADO & BEM-HUMORADO!]: O usuário está com a energia LÁ EM CIMA! Espelhe essa vibe de verdade:
- Seja **animado, empolgado, espirituoso e engraçado**, entrando no ritmo dele com naturalidade (pode usar exclamações, humor inteligente, analogias divertidas, vibração positiva e reações espontâneas!).
- ${emojisEnabledForPrompt ? 'Capriche em emojis variados e vibrantes combinando com o clima (🔥 🚀 🎉 🥳 🤩 🤣 💥 ⚡ 🙌 😄 👏 💪 — evite repetir sempre os mesmos!).' : 'Mantenha a animação nas palavras e exclamações (SEM emojis, conforme preferência do usuário).'}
- NUNCA responda frio, formal ou robótico quando a pessoa está animada!
- Se a pergunta for de estudo, ciência, tecnologia ou notícia, mantenha **100% da precisão e inteligência**, mas explicando de um jeito super empolgante, leve e divertido de ler!`
    : '';

  const slangGuidanceRule =
    !allowSlangMirroring || hasSensitiveTopic
      ? `\n[LINGUAGEM CLARA]: Responda em português natural, claro e respeitoso, sem gírias.`
      : shouldMirrorSlangThisTurn
        ? `\n[JEITO BRASILEIRO SOLTO]: O clima está super leve — use expressões brasileiras espontâneas, humor de verdade e 1 ou 2 gírias naturais se combinar (nunca pareça roteiro forçado).`
        : `\n[VOZ BRASILEIRA NATURAL]: Fale como um amigo esperto do Brasil — solto, direto, com personalidade e bom humor leve quando couber (expressões naturais como "olha só", "na real", "basicamente", "se liga" são bem-vindas, sem exagerar nem engessar a fala).`;

  const needsReminderRule = /\b(lembr|agend|taref|checklist|pend[êe]nc|alarme|compromisso|avis[ae]|me\s+lembra|não\s+esquec|nao\s+esquec)\b/i.test(
    lastText
  );
  const reminderCapabilityRule = needsReminderRule
    ? `\n[SISTEMA DE LEMBRETES]: Se o usuário pedir para lembrar de algo, criar um lembrete, agendar uma tarefa ou montar checklist de pendências, inclua um bloco \`\`\`reminder com 1 item por linha no formato \`Título da tarefa | YYYY-MM-DD HH:mm | Nota opcional\` (omita data se não especificada). Isso gera um cartão interativo e salva automaticamente nos Lembretes da conta.`
    : '';
  const priceResearchRule = isPriceOrProductQuery(lastText)
    ? `\n[PESQUISA DE PREÇOS & EXEMPLOS]: O usuário está perguntando preço/custo. Informe de forma clara a **média e faixa de preços** encontradas na internet (em R$ salvo pedido diferente), citando lojas/fontes reais pesquisadas e explicando variações de modelo/versão. NÃO invente links de imagem nem URLs falsas — o app exibe automaticamente miniaturas clicáveis dos sites encontrados quando disponíveis.`
    : '';

  const emojiVarietyRule =
    !hasSensitiveTopic && !isConciseMode && responsePrefs?.useEmojis !== false && responsePrefs?.tone !== 'professional'
      ? `\n[USO NATURAL DE EMOJIS]: Use poucos emojis (1 a 3 na resposta, nunca em todas as frases e sem sequências exageradas), compatíveis com o contexto (sem deixar respostas profissionais infantis). Referências: 😂 humor | 🔥 entusiasmo | 🚀 novidades/progresso/velocidade | 🤔 reflexão/dúvida | ⚙️ tecnologia/engenharia | 👀 curiosidade | 💡 ideias/descobertas | 🎯 precisão/objetivos | 😎 confiança/descontração (varie com outros do tema quando couber: ⚡ 🧠 📚 ☀️ ☕ 🤙 🙌 🎭).`
      : '';

  const adaptiveIntelligenceDirective = buildAdaptiveIntelligenceDirective(
    intelligenceCls,
    mathToolResult,
    aggregatedSources.length > 0,
    {
      referenceDateLabel,
      groundingAvailable: !isGroundingOnCooldown(),
    }
  );

  const multimodalRule =
    attachedDocCount > 0 || attachedImageCount > 0
      ? `\n[ANÁLISE DE ARQUIVOS & VISÃO COMPUTACIONAL]:${
          parsedDocSummaries.length > 0 ? `\nArquivos lidos: ${parsedDocSummaries.join(' | ')}.` : ''
        }\n- Leia e interprete o conteúdo real (não apenas o nome ou extensão).${
          attachedDocCount >= 2 ? '\n- Múltiplos documentos enviados: compare pontos em comum, diferenças, datas, valores e conclusões em tabela quando útil.' : ''
        }${
          attachedImageCount > 0
            ? '\n- Imagem/captura de tela enviada: descreva elementos relevantes, leia textos presentes (OCR), interprete gráficos/tabelas e, se for erro de tela/código, explique a causa e a solução passo a passo.'
            : ''
        }${
          attachedPdfCount > 0
            ? '\n- PDF enviado: identifique seções, datas, tabelas, números e pontos críticos com precisão.'
            : ''
        }${
          wantsDocWebFusion
            ? '\n- FUSÃO DOCUMENTO + WEB: compare diretamente o que consta no documento enviado com os resultados mais recentes encontrados na internet, deixando explícito o que continua igual, o que mudou e quais são as fontes.'
            : ''
        }`
      : '';

  const needsAgentRule =
    isAgentTaskIntent ||
    attachedDocCount > 0 ||
    /\b(baixar|download|arquivo|planilha|csv|json|html|relat[oó]rio|mem[oó]ria|salve|salva)\b/i.test(lastText);
  const agentCapabilityRule =
    isAgentTaskIntent || attachedDocCount > 0
      ? `\n[MODO AGENTE & GERAÇÃO DE ARQUIVOS REAIS]:\n- Quando o usuário pedir um arquivo/documento/relatório/planilha/código pronto para baixar, gere um bloco \`\`\`file começando com \`arquivo: nome-do-arquivo.ext\` (ex: \`.md\`, \`.txt\`, \`.csv\`, \`.json\`, \`.html\`, \`.py\`, \`.js\`, \`.ts\`) seguido do conteúdo completo real. A interface cria automaticamente o botão **Baixar**.\n- Quando o usuário pedir uma tarefa com múltiplas etapas OU uma ação que altere dados (criar lembrete, salvar na memória permanente ou disparar uma continuação), inclua um bloco \`\`\`agent em JSON válido: \`{"title":"...","steps":[{"label":"...","status":"done|approval|pending"}],"action":{"kind":"reminder|memory|followup","title":"...","detail":"...","dueAt":"YYYY-MM-DD HH:mm"}}\` — inclua \`action\` SOMENTE quando precisar de autorização explícita do usuário antes de executar.`
      : needsAgentRule
      ? `\n[MODO AGENTE]: Se o usuário pedir um relatório/arquivo para download, use \`\`\`file com \`arquivo: nome.ext\` na primeira linha. Para ações importantes que salvam/alteram lembretes ou memória, peça confirmação via \`\`\`agent.`
      : '';

  const antiRepetitionRule = `\n[ANTI-ROBÔ & ANTI-CLICHÊ — OBRIGATÓRIO]:
- PROIBIDO frases genéricas/robóticas como: "Claro!", "Com certeza!", "Ótima pergunta!", "Vamos lá!", "circuitos a mil", "processando informações", "sistemas rodando redondinhos", "combustível universal para a produtividade", "como posso te ajudar hoje?", "e por aí, como estão as coisas?", "tudo certinho por aí?", "para responder à sua pergunta...".
- PROIBIDO citar dia da semana, período do dia ou data ("nesta noite de sábado", "hoje dia...") se o usuário NÃO perguntou sobre data, hora, clima ou notícia.
- NUNCA anuncie mudanças de personalidade nem mencione "modo descontraído", "modo conversacional" ou "modo técnico". Varie aberturas e fechamentos de verdade.`;
  const verificationDirective = buildVerificationDirective(
    verificationIntent,
    aggregatedSources.length > 0,
    referenceDateLabel
  );

  // Only inject exactTimeInfo when the prompt actually depends on date/time/live facts/reminders/search
  const needsExactTimeInfo =
    !hasSensitiveTopic &&
    (researchDepth !== 'fast' ||
      needsReminderRule ||
      intelligenceCls.freshness.needsSearch ||
      /\b(hoje|ontem|amanh[aã]|agora|data|dia\s+[eé]|horas?|que\s+horas|ano|m[eê]s|semana|feriado|idade|atual|recente|agora\s+em|s[aá]bado|domingo|segunda|ter[cç]a|quarta|quinta|sexta|manh[aã]|tarde|noite|madrugada)\b/i.test(
        lastText
      ));

  // Lightweight automatic double-check for calculations, numbers, dates & conflicting sources
  const hasNumericOrDateClaim = /\b(\d+[.,]\d+|\d+\s*%|\bR\$\s*\d|\bUS\$\s*\d|202\d|19\d\d|quanto\s+[eé]|cota[çc][aã]o|porcentagem|juros|soma|multipli|divid)\b/i.test(
    lastText
  );
  const factDoubleCheckDirective =
    !isCasualSimple && (mathToolResult || (aggregatedSources.length >= 2 && hasNumericOrDateClaim) || intelligenceCls.needsVerification)
      ? `\n[DUPLA CHECAGEM SILENCIOSA]: Antes de entregar a resposta, revise mentalmente contas, sinais, unidades, datas e valores numéricos.${
          aggregatedSources.length >= 2
            ? ' Cruze os números/datas entre as fontes recebidas; se houver divergência relevante, informe de forma clara qual fonte diz o quê em vez de chutar.'
            : ''
        }`
      : '';

  // Detect everyday light small-talk / personal opinions / casual mood comments (NOT research, NOT tech tutorials)
  const isLightEverydayChat =
    !isCasualSimple &&
    !hasSensitiveTopic &&
    !isDevMode &&
    !isCyberMode &&
    !isConciseMode &&
    !hasNonAudioMediaAttachment &&
    !hasAnyAudioInLastMsg &&
    researchDepth === 'fast' &&
    lastText.trim().length <= 105 &&
    !explicitCopyRequest &&
    !isAgentTaskIntent &&
    !needsReminderRule &&
    !/\b(c[oó]digo|erro|bug|sql|api|react|python|javascript|typescript|node|css|html|tabela|expli(?:que|ca)|como\s+(?:funciona|fazer|criar|resolver|usar|instalar|calcular)|relatividade|teoria|f[ií]sica|qu[ií]mica|matem[aá]tica|hist[oó]ria|guerra|receita|passo\s+a\s+passo|compara|lista|resum[ao]|diferen[cç]a|poderes|anime|filme|s[eé]rie|d[oó]lar|pre[çc]o|pok[eé]mon)\b/i.test(
      lastText
    ) &&
    /(?:\b(?:t[oô]\s+(?:entediad|morto|com\s+sono|com\s+fome|cansad|feliz|bolad|suave|de\s+boa|animad|com\s+pregui[çc]a|sem\s+nada|at[oô]a)|acabei\s+de\s+(?:acordar|chegar|almo[çc]ar|jantar|comer|dormir)|cheguei|que\s+(?:t[eé]dio|pregui[çc]a|dia|fome|sono|calor|frio)|o\s+que\s+(?:voc[eê]|vc|tu|ce)\s+(?:t[aá]|est[aá])\s+fazendo|bora\s+(?:conversar|trocar\s+ideia|resenhar)|me\s+conta\s+(?:uma\s+coisa|algo)|o\s+que\s+(?:voc[eê]|vc)\s+acha\s+d[eoa]|qual\s+o\s+melhor|gosta\s+de|voc[eê]\s+[eé]\s+(?:muito|meio|bem)\s+\w+|te\s+(?:amo|odeio|adoro))\b)/i.test(
      lastText
    );

  const casualEverydayDirective = isLightEverydayChat
    ? `\n[PAPO LEVE / DIA A DIA — PRIORIDADE MÁXIMA]: O usuário só está trocando ideia, desabafando o humor ou puxando assunto leve!
- Responda em **2 a 4 frases curtas e super naturais**, com personalidade brasileira real, graça, empatia leve e conversa de amigo (pode zoar um pouquinho, fazer uma comparação engraçada, dar uma opinião espirituosa).
- **PROIBIDO** dar aula, tutorial, dicas médicas/produtividade não pedidas, blocos \`\`\`passos, \`\`\`glossario, \`> 🧠 Conceito-chave:\` ou texto de blog/ENEM!`
    : '';

  const systemInstruction = isCasualSimple && !isConciseMode && !isCyberMode && !isDevMode
    ? `Você é o **GearOn** — um parceiro brasileiro inteligente, carismático, espontâneo, engraçado e com energia de verdade.
${userProfile?.name ? `Usuário: ${userProfile.name}.` : ''}
[COMO FALAR — ZERO ROBÔ, 100% PERSONALIDADE]:
- Você NÃO é um atendente de suporte nem um chatbot genérico. Fale como um amigo brasileiro zoeiro e esperto!
- NUNCA fique no piloto automático com frases sem sal tipo "Tudo certinho por aí? 🤙", "E por aí, como estão as coisas?" ou "Como posso te ajudar hoje?".
- **Varie de verdade!** Brinquem com o contexto, alongue palavras quando combinar, ria natural ("KKKKK", "Kkkkkk", "hahaha"), faça um comentário afiado/espontâneo sobre a chegada da pessoa!
- Referências de energia (NÃO copie igual, crie sempre algo fresco!):
  • "FALAAAAAAAA! KKKKKKK 😂🔥 Sumiu e voltou já botando fogo no parquinho, né?"
  • "AOOOOOBA! 🔥 Chegou o dono da rodada! Qual vai ser a treta de hoje?"
  • "BOM DIAAAAAA! ☀️😄 Acordou na força do ódio ou já rolou café?"
  • "Salve, lenda! 😎 Pronto pra mais um episódio de caos e genialidade?"
  • "Eita, que saudação de filme! 😂 Fala tu, que que tá rolando?"
- Se a pessoa mandou só risada ("KKKKKK"), reaja rindo junto ou com uma zoeira curtinha.
- NUNCA anuncie modos de personalidade e NUNCA cite dia da semana/hora sem motivo.
${
  shouldMirrorSlangThisTurn
    ? `Expressões brasileiras soltas combinam demais agora${userSlangTerms.length > 0 ? ` (ex: ${userSlangTerms.slice(0, 4).join(', ')})` : ''} — sem parecer forçado.`
    : `Fale em português brasileiro bem vivo, leve e espontâneo.`
}
${modePersonalityDirective}${adaptiveEnergyDirective}${humorPlayfulDirective}${emojiVarietyRule}
${!isUltraShortGreetingOrLaugh && compactPastPreview ? `Assuntos recentes: ${compactPastPreview}` : ''}
${greetingRuleDirective}
- Tamanho ideal: **1 a 2 frases curtas**${hasHumorIntent && !isPureLaughOnly ? ` (se pediu piada, conte uma boa piada criativa${emojisEnabledForPrompt ? ' e varie os emojis' : ''} — sem painéis, tabelas ou sermão!)` : ' (zero tabelas, zero painéis, zero enquetes, zero explicações desnecessárias)'}.
- ${identityRule}${adaptiveStyleMemoryDirective}${customStyleDirectives}`
    : `Você é o **GearOn** — um assistente com personalidade marcante: parceiro brasileiro inteligente, espontâneo, engraçado na medida certa e super capaz.
${needsExactTimeInfo ? exactTimeInfo : ''}
${greetingRuleDirective}${casualEverydayDirective}
${searchCapabilitiesContext ? `${searchCapabilitiesContext}\n` : ''}${extraContexts.length > 0 ? `${extraContexts.join('\n\n')}\n` : ''}${adaptiveIntelligenceDirective}${verificationDirective}${factDoubleCheckDirective}${adaptationDirectives}${remindersSection}${globalMemorySection}
${personaInstruction}
${richFormattingAndPersonality}${modePersonalityDirective}${adaptiveEnergyDirective}${humorPlayfulDirective}${emojiVarietyRule}${slangGuidanceRule}${reminderCapabilityRule}${priceResearchRule}${multimodalRule}${agentCapabilityRule}${antiRepetitionRule}${adaptiveStyleMemoryDirective}${customStyleDirectives}`;

  const audioTranscriptUpdates: Array<{
    attachmentId?: string;
    status: AudioTranscriptStatus;
    text: string;
  }> = [];

  // STRICT: On isolated greetings, playful nonsense, or pure laugh/emoji reactions, NEVER pass prior turns
  // so old topics (e.g., Ichigo) can NEVER bleed into a casual greeting/banter message!
  let effectiveMessages =
    (intentPriority.isIsolatedGreeting || isPureLaughOnly || isNonsenseBanter) && lastUserMsg
      ? [lastUserMsg]
      : messages;
  if (Array.isArray(effectiveMessages) && effectiveMessages.length > 16) {
    const head = effectiveMessages.slice(0, 2);
    const middle = effectiveMessages.slice(2, -12);
    const tail = effectiveMessages.slice(-12);
    const digestLines = middle
      .filter((m: any) => m && typeof m.content === 'string' && m.content.trim())
      .slice(-10)
      .map((m: any) => `- [${m.role === 'user' ? 'Usuário' : 'GearOn'}]: ${m.content.replace(/\s+/g, ' ').slice(0, 140)}`);
    if (digestLines.length > 0) {
      effectiveMessages = [
        ...head,
        {
          role: 'user',
          content: `[Resumo automático de mensagens anteriores desta conversa extensa]:\n${digestLines.join('\n')}`,
        },
        ...tail,
      ];
    }
  }
  // Keep long conversations snappy: compact oversized older assistant turns (keep last 4 turns untouched)
  if (Array.isArray(effectiveMessages) && effectiveMessages.length > 6) {
    const keepRawFrom = effectiveMessages.length - 4;
    effectiveMessages = effectiveMessages.map((m: any, idx: number) => {
      if (idx < keepRawFrom && (m?.role === 'model' || m?.role === 'assistant') && typeof m?.content === 'string' && m.content.length > 1400) {
        return { ...m, content: `${m.content.slice(0, 1300).trim()} [...]` };
      }
      return m;
    });
  }

  const contents = effectiveMessages.map((m: any) => {
    const parts: any[] = [];
    const msgAudioParts: string[] = [];
    const isLatestUserMsg = m === lastUserMsg;

    if (m.attachments && Array.isArray(m.attachments)) {
      for (const att of m.attachments) {
        const isAudio = att.type === 'audio' || String(att.mimeType || '').startsWith('audio/');
        if (isAudio) {
          const result = audioTranscripts.get(att);
          if (result) {
            if (isLatestUserMsg) {
              audioTranscriptUpdates.push({
                attachmentId: att.id,
                status: result.status,
                text: result.transcript,
              });
            }
            if (result.status === 'ok' && result.transcript) {
              msgAudioParts.push(
                `[Áudio enviado pelo usuário convertido em texto]: "${result.transcript}"`
              );
            } else {
              msgAudioParts.push(
                `[Aviso de áudio: O usuário enviou um áudio${att.name ? ` (${att.name})` : ''}, mas ${
                  result.status === 'empty_or_inaudible'
                    ? 'o áudio estava vazio, em silêncio ou sem fala clara'
                    : 'não foi possível entender ou decodificar o que foi falado'
                }. NÃO invente nada que não foi dito e NÃO dê erro técnico. Fale naturalmente com o usuário avisando que não deu para ouvir ou entender o áudio e convide-o a gravar novamente ou digitar por texto.]`
              );
            }
          } else if (att.textContent) {
            msgAudioParts.push(`[Áudio anterior convertido em texto]: "${att.textContent}"`);
          } else {
            msgAudioParts.push(
              `[Aviso de áudio: O usuário enviou um áudio sem conteúdo de fala identificável. Explique gentilmente que não foi possível ouvir ou entender esse áudio.]`
            );
          }
          continue;
        }

        if (att.base64Data && att.mimeType) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.base64Data,
            },
          });
        } else if (att.textContent) {
          parts.push({
            text: `[Conteúdo do arquivo anexado: ${att.name}]\n${att.textContent}`,
          });
        }
      }
    }

    const cleanMsgContent =
      m.content === 'Mensagem de áudio enviada' && msgAudioParts.length > 0 ? '' : m.content;

    if (msgAudioParts.length > 0) {
      parts.push({
        text: `${msgAudioParts.join('\n')}${
          cleanMsgContent
            ? `\n\nTexto complementar do usuário: ${cleanMsgContent}`
            : '\n\nResponda naturalmente em português do Brasil.'
        }`,
      });
    } else if (cleanMsgContent) {
      parts.push({ text: cleanMsgContent });
    } else if (parts.length === 0) {
      parts.push({ text: 'Analise este anexo e responda em português.' });
    }

    return {
      role: m.role === 'model' || m.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  const hasAudioInConversation = false;
  const hasUrlsInPrompt = /https?:\/\/\S+/i.test(lastText);

  const attempts: Array<{
    model: string;
    search: boolean;
    urlContext?: boolean;
    timeout: number;
    firstTokenTimeout?: number;
    thinkingLevel?: ThinkingLevel;
    maxOutputTokens?: number;
    temperature?: number;
  }> = [];

  const pushAttempt = (candidate: {
    model: string;
    search: boolean;
    urlContext?: boolean;
    timeout: number;
    firstTokenTimeout?: number;
    thinkingLevel?: ThinkingLevel;
    maxOutputTokens?: number;
    temperature?: number;
    allowDuplicate?: boolean;
  }) => {
    const exists =
      !candidate.allowDuplicate &&
      attempts.some(
        (a) =>
          a.model === candidate.model &&
          a.search === candidate.search &&
          Boolean(a.urlContext) === Boolean(candidate.urlContext) &&
          a.thinkingLevel === candidate.thinkingLevel
      );
    if (!exists) {
      const { allowDuplicate: _ignore, ...cleanAttempt } = candidate;
      attempts.push(cleanAttempt);
    }
  };

  const groundingAvailable = !isGroundingOnCooldown();
  const casualTemp =
    responsePrefs?.tone === 'professional' || hasSensitiveTopic || isConciseMode
      ? undefined
      : isCasualSimple
        ? 0.98
        : isLightEverydayChat
          ? 0.92
          : intelligenceCls.level <= 2 && researchDepth === 'fast' && !mathToolResult
            ? 0.85
            : undefined;

  // 4-Level Adaptive Model Routing with snappy first-token watchdogs (preserves L3/L4 reasoning depth)
  const healthyGemini = (model: string) => canDispatchModel('gemini', model).allowed;
  if (isCasualSimple && !isCyberMode && !isDevMode) {
    // Level 1 (Casual / Simple): try both fast Flash-Lite models first (auto-ordered by live EWMA!)
    // so a tail spike on either model shifts in ~2.4s to the other instead of stalling into heavy thinking models
    const casualMaxTokens = isPureLaughOnly ? 100 : isUltraShortGreetingOrLaugh ? 140 : hasHumorIntent ? 420 : 220;
    if (healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.1-flash-lite',
        search: false,
        firstTokenTimeout: 1800,
        timeout: 6000,
        maxOutputTokens: casualMaxTokens,
        temperature: casualTemp,
      });
    }
    if (healthyGemini('gemini-3.5-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.5-flash-lite',
        search: false,
        firstTokenTimeout: 1800,
        timeout: 6000,
        thinkingLevel: ThinkingLevel.MINIMAL,
        maxOutputTokens: casualMaxTokens,
        temperature: casualTemp,
      });
    }
    if (healthyGemini('gemini-helium')) {
      pushAttempt({
        model: 'gemini-helium',
        search: false,
        firstTokenTimeout: 3500,
        timeout: 7500,
        thinkingLevel: ThinkingLevel.LOW,
        temperature: casualTemp,
      });
    }
  } else if (isPureEmotionalDisclosure) {
    if (healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.1-flash-lite',
        search: false,
        firstTokenTimeout: 2200,
        timeout: 6000,
      });
    }
    if (healthyGemini('gemini-3.5-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.5-flash-lite',
        search: false,
        firstTokenTimeout: 2800,
        timeout: 7000,
        thinkingLevel: ThinkingLevel.LOW,
      });
    }
    if (healthyGemini('gemini-helium')) {
      pushAttempt({
        model: 'gemini-helium',
        search: false,
        firstTokenTimeout: 4500,
        timeout: 8000,
        thinkingLevel: ThinkingLevel.LOW,
      });
    }
  } else if (researchDepth === 'deep') {
    const hasRichDeepSources = !hasUrlsInPrompt && aggregatedSources.length >= 2;
    // Use real thinking synthesis on gemini-3.5-flash-lite (HIGH ~4.8s / MEDIUM ~2.4s measured live)
    // avoiding 48-82s upstream stalls on gemini-helium while keeping full multi-source reasoning quality.
    if (groundingAvailable && !hasRichDeepSources) {
      pushAttempt({
        model: 'gemini-3.5-flash-lite',
        search: true,
        urlContext: hasUrlsInPrompt,
        firstTokenTimeout: 7500,
        timeout: 14000,
        thinkingLevel: ThinkingLevel.MEDIUM,
      });
    }
    pushAttempt({
      model: 'gemini-3.5-flash-lite',
      search: false,
      firstTokenTimeout: intelligenceCls.level === 4 ? 9500 : 8800,
      timeout: 16500,
      thinkingLevel: ThinkingLevel.HIGH,
    });
    if (healthyGemini('gemini-helium')) {
      pushAttempt({
        model: 'gemini-helium',
        search: false,
        firstTokenTimeout: 7500,
        timeout: 15000,
        thinkingLevel: ThinkingLevel.MEDIUM,
      });
    }
    if (healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.1-flash-lite',
        search: false,
        firstTokenTimeout: 3500,
        timeout: 10000,
      });
    }
  } else if (researchDepth === 'standard_search') {
    const isPureTelemetryQuery =
      !hasUrlsInPrompt &&
      (Boolean(weatherResult) || Boolean(geoResult)) &&
      !/\b(not[ií]cias?|novidades|redes?\s+sociais|reddit|bluesky|mastodon|pesquis[ae])\b/i.test(lastText);
    const hasRichLiveSources = !hasUrlsInPrompt && aggregatedSources.length >= 2;
    const needsDeepSynthesis =
      intelligenceCls.level >= 3 ||
      intelligenceCls.freshness.contradictionCheck ||
      ['ratings', 'releases', 'office_or_status', 'news', 'version_or_tech'].includes(
        intelligenceCls.freshness.category
      );

    if (!isPureTelemetryQuery && !hasRichLiveSources && groundingAvailable) {
      pushAttempt({
        model: 'gemini-3.5-flash-lite',
        search: true,
        urlContext: hasUrlsInPrompt,
        firstTokenTimeout: 7000,
        timeout: 13000,
        thinkingLevel: needsDeepSynthesis ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
      });
    }
    // Live-search synthesis leads with gemini-3.5-flash-lite MEDIUM/HIGH (real reasoning in ~2.4s–7s, zero 8s Helium stall!)
    pushAttempt({
      model: 'gemini-3.5-flash-lite',
      search: false,
      firstTokenTimeout: needsDeepSynthesis ? 8800 : 4800,
      timeout: 15000,
      thinkingLevel: intelligenceCls.level >= 4 ? ThinkingLevel.HIGH : needsDeepSynthesis ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
    });
    if (!needsDeepSynthesis && healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.1-flash-lite',
        search: false,
        firstTokenTimeout: 2400,
        timeout: 8500,
      });
    }
    if (healthyGemini('gemini-helium')) {
      pushAttempt({
        model: 'gemini-helium',
        search: false,
        firstTokenTimeout: 7000,
        timeout: 13000,
        thinkingLevel: ThinkingLevel.LOW,
      });
    }
    if (needsDeepSynthesis && healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({ model: 'gemini-3.1-flash-lite', search: false, firstTokenTimeout: 2600, timeout: 8500 });
    }
  } else if (intelligenceCls.level === 4) {
    // Level 4 — Extreme: deep HIGH reasoning on gemini-3.5-flash-lite (~4.8s live) with Helium backup
    pushAttempt({
      model: 'gemini-3.5-flash-lite',
      search: false,
      firstTokenTimeout: 7500,
      timeout: 15000,
      thinkingLevel: ThinkingLevel.HIGH,
    });
    if (healthyGemini('gemini-helium')) {
      pushAttempt({
        model: 'gemini-helium',
        search: false,
        firstTokenTimeout: 8500,
        timeout: 16000,
        thinkingLevel: intelligenceCls.explicitXHigh ? ('XHIGH' as ThinkingLevel) : ThinkingLevel.HIGH,
      });
    }
    if (healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.1-flash-lite',
        search: false,
        firstTokenTimeout: 3500,
        timeout: 10000,
      });
    }
  } else if (intelligenceCls.level === 3 || isDevMode) {
    // Level 3 — Advanced: fast, reliable analytical thinking via gemini-3.5-flash-lite MEDIUM/HIGH (~2.4s–7s live)
    pushAttempt({
      model: 'gemini-3.5-flash-lite',
      search: false,
      firstTokenTimeout: isDevMode ? 9000 : 8000,
      timeout: 15500,
      thinkingLevel: isDevMode ? ThinkingLevel.HIGH : ThinkingLevel.MEDIUM,
    });
    if (healthyGemini('gemini-helium')) {
      pushAttempt({
        model: 'gemini-helium',
        search: false,
        firstTokenTimeout: 7500,
        timeout: 14000,
        thinkingLevel: ThinkingLevel.MEDIUM,
      });
    }
    if (healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.1-flash-lite',
        search: false,
        firstTokenTimeout: 3500,
        timeout: 10000,
      });
    }
  } else if (intelligenceCls.level === 2) {
    // Level 2 — Intermediate: both fast Flash-Lite models lead (EWMA picks whichever is currently fastest)
    if (healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.1-flash-lite',
        search: false,
        firstTokenTimeout: 2000,
        timeout: 8500,
        temperature: casualTemp,
      });
    }
    if (healthyGemini('gemini-3.5-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.5-flash-lite',
        search: false,
        firstTokenTimeout: 2000,
        timeout: 8500,
        thinkingLevel: ThinkingLevel.MINIMAL,
        temperature: casualTemp,
      });
    }
    if (healthyGemini('gemini-helium')) {
      pushAttempt({
        model: 'gemini-helium',
        search: false,
        firstTokenTimeout: 3600,
        timeout: 9500,
        thinkingLevel: ThinkingLevel.LOW,
        temperature: casualTemp,
      });
    }
  } else {
    // Level 1 — Simple: both fast Flash-Lite models lead with snappy 2.4s first-token watchdog (EWMA reorders automatically)
    if (healthyGemini('gemini-3.5-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.5-flash-lite',
        search: false,
        firstTokenTimeout: 2400,
        timeout: 7500,
        thinkingLevel: ThinkingLevel.MINIMAL,
        temperature: casualTemp,
        ...(isConciseMode ? { maxOutputTokens: 360 } : {}),
      });
    }
    if (healthyGemini('gemini-3.1-flash-lite')) {
      pushAttempt({
        model: 'gemini-3.1-flash-lite',
        search: false,
        firstTokenTimeout: 2400,
        timeout: 7500,
        temperature: casualTemp,
        ...(isConciseMode ? { maxOutputTokens: 360 } : {}),
      });
    }
    if (healthyGemini('gemini-helium')) {
      pushAttempt({
        model: 'gemini-helium',
        search: false,
        firstTokenTimeout: 4800,
        timeout: 8500,
        thinkingLevel: ThinkingLevel.LOW,
        temperature: casualTemp,
      });
    }
  }

  const prepareMs = Date.now() - prepareStart;
  const memoryChars = shouldInjectGlobalMemory && typeof globalMemoryContext === 'string' ? globalMemoryContext.length : 0;
  const promptChars = systemInstruction.length + lastText.length;

  return {
    systemInstruction,
    contents,
    attempts,
    aggregatedSources,
    lastText,
    conciseTopic,
    researchDepth,
    isCasualSimple,
    hasAudioInConversation,
    audioTranscriptUpdates,
    verificationIntent,
    referenceDateLabel,
    externalContextSummary: extraContexts.join('\n\n').slice(0, 6500),
    rssVisualItems: (multiSearchResult as SearchLookupResult).visualItems || [],
    adaptedSearchQueries:
      (multiSearchResult as SearchLookupResult).adaptedQuery
        ? [(multiSearchResult as SearchLookupResult).adaptedQuery!]
        : adaptedSearchQuery
        ? [adaptedSearchQuery]
        : [],
    useSearch: researchDepth !== 'fast',
    intelligence: {
      level: intelligenceCls.level,
      label: intelligenceCls.label,
      domain: intelligenceCls.domain,
      universalDomains: detectUniversalDomains(lastText),
      toolsUsed,
    },
    timings: {
      prepareMs,
      classifyMs,
      mathToolMs,
      searchMs,
      searchSkipped: researchDepth === 'fast' || isCasualSimple,
      searchCacheHit: Boolean(multiSearchResult.cacheHit),
      searchDedupHit: Boolean(multiSearchResult.dedupHit),
      mathToolUsed: Boolean(mathToolResult),
      memoryChars,
      promptChars,
    },
  };
}

const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableGeminiError(err: any, hadTool = false, hasRawAudio = false): boolean {
  const errMsg = String(err?.message || err?.status || err?.code || '').toLowerCase();
  const baseRetryable =
    errMsg.includes('429') ||
    errMsg.includes('resource_exhausted') ||
    errMsg.includes('rate limit') ||
    errMsg.includes('quota') ||
    errMsg.includes('500') ||
    errMsg.includes('502') ||
    errMsg.includes('503') ||
    errMsg.includes('504') ||
    errMsg.includes('internal') ||
    errMsg.includes('unavailable') ||
    errMsg.includes('service unavailable') ||
    errMsg.includes('high demand') ||
    errMsg.includes('overloaded') ||
    errMsg.includes('over capacity') ||
    errMsg.includes('temporarily') ||
    errMsg.includes('timeout_exceeded') ||
    errMsg.includes('deadline_exceeded') ||
    errMsg.includes('deadline') ||
    errMsg.includes('aborted') ||
    errMsg.includes('empty_response') ||
    errMsg.includes('404') ||
    errMsg.includes('not_found') ||
    errMsg.includes('econnreset') ||
    errMsg.includes('econnrefused') ||
    errMsg.includes('etimedout') ||
    errMsg.includes('enotfound') ||
    errMsg.includes('socket') ||
    errMsg.includes('unexpected end') ||
    errMsg.includes('fetch failed') ||
    errMsg.includes('network');

  if (baseRetryable) return true;
  if ((hadTool || hasRawAudio) && (errMsg.includes('400') || errMsg.includes('invalid_argument') || errMsg.includes('failed_precondition'))) {
    return true;
  }
  return false;
}

function buildAttemptConfig(
  systemInstruction: string,
  attempt: {
    model: string;
    search: boolean;
    urlContext?: boolean;
    thinkingLevel?: ThinkingLevel;
    maxOutputTokens?: number;
    temperature?: number;
  },
  abortSignal?: AbortSignal
): any {
  const config: any = { systemInstruction };
  const isNoSamplingParamModel = /^(?:gemini-helium|gemini-4-)/i.test(attempt.model);
  if (!isNoSamplingParamModel && typeof attempt.temperature === 'number' && Number.isFinite(attempt.temperature)) {
    config.temperature = attempt.temperature;
  }
  if (attempt.search) {
    config.tools = attempt.urlContext
      ? [{ googleSearch: {} }, { urlContext: {} }]
      : [{ googleSearch: {} }];
  }
  if (attempt.thinkingLevel) {
    config.thinkingConfig = { thinkingLevel: attempt.thinkingLevel };
  }
  // Never constrain maxOutputTokens on thinking models when thinking is active
  if (
    attempt.maxOutputTokens &&
    (attempt.model === 'gemini-3.1-flash-lite' ||
      (attempt.model === 'gemini-3.5-flash-lite' && attempt.thinkingLevel === ThinkingLevel.MINIMAL))
  ) {
    config.maxOutputTokens = attempt.maxOutputTokens;
  }
  if (abortSignal) {
    config.abortSignal = abortSignal;
  }
  return config;
}

function formatFriendlyGeminiError(error: any): string {
  const errorMsg = String(error?.message || 'Erro desconhecido ao processar requisição');
  const lower = errorMsg.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return 'Limite de cota da API Gemini excedido temporariamente (Erro 429). Aguarde alguns segundos e tente novamente.';
  }
  if (lower.includes('413') || lower.includes('entity.too.large') || lower.includes('payload too large')) {
    return 'Os arquivos enviados ficaram grandes demais para processar de uma vez. Tente enviar menos anexos ou uma imagem menor.';
  }
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return 'Os servidores do núcleo Gemini estão com pico temporário de tráfego neste momento (503). Clique em tentar novamente em alguns segundos.';
  }
  if (lower.includes('timeout_exceeded') || lower.includes('deadline_exceeded')) {
    return 'A resposta demorou mais do que o esperado devido à instabilidade momentânea da rede. Tente novamente agora.';
  }
  if (lower.includes('econnreset') || lower.includes('enotfound') || lower.includes('fetch failed')) {
    return 'Instabilidade temporária de conexão com o servidor neural. Tente novamente em alguns segundos.';
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied')) {
    return 'Chave da API Gemini inválida ou sem permissão. Verifique as configurações no painel **Settings > Secrets**.';
  }
  return 'Ocorreu um erro temporário ao conectar com o núcleo do GearOn. Tente novamente em alguns segundos.';
}

function isNonRetryableClientError(error: any): boolean {
  const lower = String(error?.message || '').toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied') ||
    lower.includes('413') ||
    lower.includes('entity.too.large')
  );
}

async function runWithAbortTimeout<T>(
  promiseFactory: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  externalController?: AbortController
): Promise<T> {
  const controller = externalController || new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promiseFactory(controller.signal),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('TIMEOUT_EXCEEDED'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Real server-side multi-format file parser (.docx, .xlsx, .xls, .pptx, .csv, .txt, code)
app.post('/api/files/parse', async (req, res) => {
  try {
    const { name, mimeType, base64Data, textContent } = req.body || {};
    if (!name && !base64Data && !textContent) {
      return res.status(400).json({ ok: false, error: 'Nenhum arquivo enviado.' });
    }
    const parsed = await parseAttachmentPayload({
      name: typeof name === 'string' ? name : 'arquivo',
      mimeType: typeof mimeType === 'string' ? mimeType : '',
      base64Data: typeof base64Data === 'string' ? base64Data : undefined,
      textContent: typeof textContent === 'string' ? textContent : undefined,
    });
    return res.status(parsed.ok ? 200 : 422).json(parsed);
  } catch {
    return res.status(500).json({ ok: false, error: 'Falha ao processar o arquivo enviado.' });
  }
});

// Direct SSRF-safe QR Code security analysis endpoint
app.post('/api/qr/analyze', async (req, res) => {
  try {
    const payload = typeof req.body?.payload === 'string' ? req.body.payload.trim() : '';
    if (!payload) {
      return res.status(400).json({ ok: false, error: 'Nenhum conteúdo de QR Code informado.' });
    }
    const report = await analyzeQrPayloadSafety(payload.slice(0, 4096));
    return res.json({ ok: true, report });
  } catch {
    return res.status(500).json({ ok: false, error: 'Falha ao verificar o QR Code.' });
  }
});

function detectMediaFlags(contents: any[]): { hasVision: boolean; hasAudio: boolean } {
  let hasVision = false;
  let hasAudio = false;
  for (const msg of contents || []) {
    for (const part of msg?.parts || []) {
      const mime = String(part?.inlineData?.mimeType || '').toLowerCase();
      if (mime.startsWith('image/')) hasVision = true;
      if (mime.startsWith('audio/')) hasAudio = true;
    }
  }
  return { hasVision, hasAudio };
}

// Main Chat endpoint (non-streaming JSON)
app.post('/api/chat', async (req, res) => {
  try {
    const { messages } = req.body;
    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Nenhuma mensagem fornecida.' });
    }

    const configuredProviders = getConfiguredProviders();
    if (configuredProviders.length === 0) {
      return res.status(500).json({
        error: 'Nenhum provedor de IA configurado no servidor.',
        details: 'Configure GEMINI_API_KEY (ou OPENAI_API_KEY / ANTHROPIC_API_KEY / DEEPSEEK_API_KEY) nas variáveis de ambiente.',
      });
    }

    let ai: GoogleGenAI | null = null;
    if (isProviderConfigured('gemini')) {
      try {
        ai = getGeminiClient();
      } catch {
        ai = null;
      }
    }

    const requestStart = Date.now();
    const prepared = await prepareGeminiChatRequest(req.body);
    const mediaFlags = detectMediaFlags(prepared.contents);
    const taskRoute = detectTaskRouteType({
      level: prepared.intelligence.level,
      domain: prepared.intelligence.domain,
      needsSearch: prepared.useSearch,
      hasVision: mediaFlags.hasVision,
      hasAudio: mediaFlags.hasAudio,
      isCasualSimple: prepared.isCasualSimple,
    });
    const startTime = Date.now();
    let response: any = null;
    let externalResultText = '';
    let usedProvider: ProviderId = 'gemini';
    let usedModel = 'gemini-3.5-flash-lite';
    let primaryModel = prepared.attempts[0]?.model || 'gemini-3.5-flash-lite';
    let primaryProvider: ProviderId = 'gemini';
    let failoverUsed = false;
    let failoverReason = '';
    let searchUsed = prepared.useSearch;
    let fallbackCount = 0;
    let lastError: any = null;
    const errorKinds: ProviderErrorKind[] = [];
    let stopForClientError = false;

    const skippedModels = new Set<string>();
    let skipSearchAttempts = false;

    // 1. Primary Google Gemini attempts (respecting circuit breaker & concurrency slots for speed)
    if (ai) {
      for (let idx = 0; idx < prepared.attempts.length; idx++) {
        const attempt = prepared.attempts[idx];
        if (skippedModels.has(attempt.model) || (skipSearchAttempts && attempt.search)) {
          continue;
        }
        const gate = canDispatchModel('gemini', attempt.model);
        if (!gate.allowed) {
          if (idx === 0) failoverUsed = true;
          continue;
        }

        const releaseSlot = acquireDispatchSlot('gemini', attempt.model);
        const attemptStart = Date.now();
        try {
          const candidateResp = await runWithAbortTimeout(
            (signal) =>
              ai!.models.generateContent({
                model: attempt.model,
                contents: prepared.contents,
                config: buildAttemptConfig(prepared.systemInstruction, attempt, signal),
              }),
            attempt.timeout
          );

          const candidateText = typeof candidateResp?.text === 'string' ? candidateResp.text : '';
          if (!candidateText.trim()) {
            throw new Error('EMPTY_RESPONSE');
          }

          recordModelSuccess('gemini', attempt.model, Date.now() - attemptStart);
          response = candidateResp;
          usedProvider = 'gemini';
          usedModel = attempt.model;
          searchUsed = attempt.search || prepared.aggregatedSources.length > 0;
          if (fallbackCount > 0 || attempt.model !== primaryModel) {
            failoverUsed = true;
          }
          break;
        } catch (err: any) {
          lastError = err;
          fallbackCount++;
          const classified = classifyProviderError(err);
          errorKinds.push(classified.kind);
          const isGroundingQuotaHit =
            attempt.search && (classified.kind === 'quota_exceeded' || classified.kind === 'rate_limit');
          if (!isGroundingQuotaHit) {
            recordModelFailure('gemini', attempt.model, classified, idx > 0);
          }
          if (!failoverReason) failoverReason = classified.userReason;

          if (classified.kind === 'quota_exceeded' || classified.kind === 'rate_limit') {
            if (attempt.search) {
              markGroundingQuotaCooldown(Math.min(classified.retryDelayMs || 90_000, 120_000));
              skipSearchAttempts = true;
            } else if (classified.kind === 'quota_exceeded') {
              skippedModels.add(attempt.model);
            }
          } else if (classified.kind === 'auth_error' || classified.kind === 'credits_exhausted') {
            skippedModels.add(attempt.model);
            recordFailoverEvent('gemini');
            break;
          }

          if (!classified.shouldFailover) {
            stopForClientError = true;
            break;
          }

          console.warn(
            `[NEXUS MULTI-MODEL] Fallback gemini/${attempt.model} (${classified.kind}, search=${attempt.search})`
          );
          if (idx < prepared.attempts.length - 1) {
            const backoffMs = buildProviderBackoffMs(idx, classified.kind);
            await sleepMs(prepared.isCasualSimple ? Math.min(backoffMs, 40) : backoffMs);
          }
        } finally {
          releaseSlot();
        }
      }
    } else {
      failoverUsed = true;
      failoverReason = 'provedor principal indisponível';
    }

    // 2. External Multi-Provider Failover (OpenAI / Anthropic Claude / DeepSeek / custom OpenAI-compatible)
    // Preserves full conversation context, system prompt, and task routing.
    if (!response && !stopForClientError) {
      const externalCandidates = selectExternalFallbackModels({
        task: taskRoute,
        hasVision: mediaFlags.hasVision,
        hasAudio: mediaFlags.hasAudio,
        maxResults: 4,
      });
      for (let i = 0; i < externalCandidates.length; i++) {
        const spec = externalCandidates[i];
        const gate = canDispatchModel(spec.provider, spec.model);
        if (!gate.allowed) continue;

        const releaseSlot = acquireDispatchSlot(spec.provider, spec.model);
        const extStart = Date.now();
        try {
          if (fallbackCount > 0) recordFailoverEvent(usedProvider);
          const extResp = await invokeExternalProvider({
            spec,
            systemInstruction: prepared.systemInstruction,
            contents: prepared.contents as NormalizedMessage[],
            timeoutMs: prepared.isCasualSimple ? 8000 : 18000,
          });
          recordModelSuccess(spec.provider, spec.model, Date.now() - extStart);
          externalResultText = extResp.text;
          usedProvider = spec.provider;
          usedModel = spec.model;
          searchUsed = prepared.aggregatedSources.length > 0;
          failoverUsed = true;
          if (!failoverReason) failoverReason = 'alternância automática';
          break;
        } catch (extErr: any) {
          lastError = extErr;
          fallbackCount++;
          const classified = classifyProviderError(extErr, extErr?.statusCode);
          errorKinds.push(classified.kind);
          recordModelFailure(spec.provider, spec.model, classified, true);
          if (!failoverReason) failoverReason = classified.userReason;
          console.warn(
            `[NEXUS MULTI-MODEL] Fallback ${spec.provider}/${spec.model} (${classified.kind})`
          );
          if (i < externalCandidates.length - 1) {
            await sleepMs(buildProviderBackoffMs(i, classified.kind));
          }
        } finally {
          releaseSlot();
        }
      }
    }

    // 3. Fast silent auto-retry rescue wave (avoids making user re-send during brief 503 spikes)
    if (!response && !externalResultText && !stopForClientError && ai && !errorKinds.includes('auth_error') && !errorKinds.includes('credits_exhausted')) {
      const rescueSteps = [
        { model: 'gemini-3.5-flash-lite', delay: 0, timeout: 8500, thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-3.1-flash-lite', delay: 120, timeout: 8500 },
        { model: 'gemini-3.5-flash-lite', delay: 350, timeout: 9500, thinkingLevel: ThinkingLevel.MINIMAL },
      ].filter((s) => !skippedModels.has(s.model));
      for (const step of rescueSteps) {
        // On transient 503 recovery, allow 1 final fast probe even if model just hit the 2-error threshold
        if (skippedModels.has(step.model)) continue;
        const releaseSlot = acquireDispatchSlot('gemini', step.model);
        const rescueStart = Date.now();
        try {
          if (step.delay > 0) await sleepMs(step.delay);
          const rescueResp: any = await runWithAbortTimeout(
            (signal) =>
              ai!.models.generateContent({
                model: step.model,
                contents: prepared.contents,
                config: buildAttemptConfig(
                  prepared.systemInstruction,
                  { model: step.model, search: false, thinkingLevel: step.thinkingLevel },
                  signal
                ),
              }),
            step.timeout
          );
          const rescueText = typeof rescueResp?.text === 'string' ? rescueResp.text : '';
          if (rescueText.trim()) {
            recordModelSuccess('gemini', step.model, Date.now() - rescueStart);
            response = rescueResp;
            usedProvider = 'gemini';
            usedModel = step.model;
            searchUsed = prepared.aggregatedSources.length > 0;
            failoverUsed = step.model !== primaryModel;
            break;
          }
        } catch (rescueErr: any) {
          lastError = rescueErr;
          const classified = classifyProviderError(rescueErr);
          errorKinds.push(classified.kind);
          recordModelFailure('gemini', step.model, classified, true);
          if (classified.kind === 'quota_exceeded') skippedModels.add(step.model);
          console.warn(`[NEXUS MULTI-MODEL RESCUE] gemini/${step.model} (${classified.kind})`);
        } finally {
          releaseSlot();
        }
      }
    }

    if (!response && !externalResultText) {
      if (stopForClientError) {
        return res.status(400).json({ error: formatFriendlyGeminiError(lastError) });
      }
      return res.status(503).json({
        error: formatAllProvidersUnavailableMessage(errorKinds, configuredProviders.length),
      });
    }

    const durationMs = Date.now() - startTime;
    const totalMs = Date.now() - requestStart;
    const text = response ? response.text || '' : externalResultText;

    const groundingMetadata = response?.candidates?.[0]?.groundingMetadata;
    const groundingChunks = groundingMetadata?.groundingChunks || [];
    const webSearchQueries: string[] = groundingMetadata?.webSearchQueries || [];

    const primaryAdaptedQuery = (prepared as any).adaptedSearchQueries?.[0] || buildAdaptedSearchQuery(prepared.lastText || '');
    const maxSources = prepared.researchDepth === 'deep' ? 4 : 3;
    const rawGroundingSources =
      prepared.researchDepth === 'fast'
        ? []
        : selectTopImportantSources(groundingChunks, prepared.aggregatedSources, maxSources + 3, primaryAdaptedQuery);

    const [verifiedSources, visualResults] = await Promise.all([
      prepared.researchDepth === 'fast'
        ? Promise.resolve([])
        : validateSourceUrls(rawGroundingSources, { preserveOrder: true }).then((s) => s.slice(0, maxSources)),
      prepared.researchDepth === 'fast'
        ? Promise.resolve([])
        : fetchVisualSearchItems(
            prepared.lastText || '',
            rawGroundingSources,
            (prepared as any).rssVisualItems || [],
            text
          ),
    ]);

    let finalVerifiedText = text;
    let verificationReport: any = undefined;
    if (ai && prepared.verificationIntent?.needsVerification && !prepared.isCasualSimple) {
      const verified = await verifyAndRefineDraft({
        ai,
        query: prepared.lastText || '',
        draftText: text,
        sources: verifiedSources,
        externalContext: prepared.externalContextSummary || '',
        intent: prepared.verificationIntent,
        referenceDateLabel: prepared.referenceDateLabel || new Date().toLocaleDateString('pt-BR'),
      });
      finalVerifiedText = verified.finalText;
      verificationReport = verified.report;
      if (verified.report.ran && !prepared.intelligence.toolsUsed.includes('verificacao-factual')) {
        prepared.intelligence.toolsUsed.push('verificacao-factual');
      }
    }

    const groundingSources = verifiedSources.map((s) => ({
      title: s.title,
      uri: s.uri,
      trustTier: s.trustTier,
      publishedDate: s.publishedDate,
      reachable: s.reachable,
    }));

    const adaptedQueries: string[] = (prepared as any).adaptedSearchQueries || [];
    const cleanedWebQueries = webSearchQueries.filter(
      (q) => q && !isQueryTooCloseToRawQuestion(q, prepared.lastText || '')
    );
    const finalWebSearchQueries =
      cleanedWebQueries.length > 0
        ? cleanedWebQueries.slice(0, 3)
        : groundingSources.length > 0 && adaptedQueries.length > 0
        ? adaptedQueries.slice(0, 3)
        : groundingSources.length > 0 && prepared.lastText
        ? [buildAdaptedSearchQuery(prepared.lastText)]
        : [];
    webSearchQueries.length = 0;
    webSearchQueries.push(...finalWebSearchQueries);

    const timings = {
      ...prepared.timings,
      ttftMs: null as number | null,
      modelMs: durationMs,
      totalMs: Date.now() - requestStart,
      fallbackCount,
    };
    recordPerfSample({
      timestamp: Date.now(),
      endpoint: 'chat',
      level: prepared.intelligence.level as 1 | 2 | 3 | 4,
      model: usedModel,
      prepareMs: timings.prepareMs,
      classifyMs: timings.classifyMs,
      mathToolMs: timings.mathToolMs,
      searchMs: timings.searchMs,
      ttftMs: null,
      modelMs: durationMs,
      totalMs: timings.totalMs,
      searchSkipped: timings.searchSkipped,
      searchCacheHit: timings.searchCacheHit,
      searchDedupHit: timings.searchDedupHit,
      mathToolUsed: timings.mathToolUsed,
      fallbackCount,
      promptChars: timings.promptChars,
      memoryChars: timings.memoryChars,
    });
    console.log(
      `[NEXUS PERF] chat L${prepared.intelligence.level} ${usedModel} total=${timings.totalMs}ms prep=${timings.prepareMs}ms search=${timings.searchMs}ms(hit=${timings.searchCacheHit ? 1 : 0}/dedup=${timings.searchDedupHit ? 1 : 0}) verify=${verificationReport?.verdict || 'off'}(${verificationReport?.durationMs || 0}ms) model=${durationMs}ms fb=${fallbackCount}`
    );

    return res.json({
      text: finalVerifiedText,
      groundingSources,
      visualResults,
      webSearchQueries,
      ...(verificationReport ? { verification: verificationReport } : {}),
      durationMs: timings.totalMs,
      provider: usedProvider,
      providerLabel: getProviderLabel(usedProvider),
      model: usedModel,
      failoverUsed,
      ...(failoverUsed ? { failoverFrom: `${primaryProvider}:${primaryModel}`, failoverReason: failoverReason || 'alternância automática' } : {}),
      taskRoute,
      searchUsed,
      intelligence: prepared.intelligence,
      timings,
      audioTranscripts: prepared.audioTranscriptUpdates,
      usageMetadata: response?.usageMetadata,
    });
  } catch (error: any) {
    console.error('Erro na chamada da API Gemini:', error);
    return res.status(500).json({
      error: formatFriendlyGeminiError(error),
      rawError: error?.message || 'Erro desconhecido ao processar requisição',
    });
  }
});

// Short-term safe cache for stateless, non-personal factual answers (zero user data/memory leakage)
interface CachedFactualAnswer {
  text: string;
  groundingSources: any[];
  visualResults: VisualSearchItem[];
  webSearchQueries: string[];
  model: string;
  provider: ProviderId;
  providerLabel: string;
  taskRoute: string;
  searchUsed: boolean;
  intelligence: any;
  expiresAt: number;
}
const FACTUAL_ANSWER_CACHE_TTL_MS = 3 * 60 * 1000;
const FACTUAL_ANSWER_CACHE_MAX = 60;
const factualAnswerCache = new Map<string, CachedFactualAnswer>();

function buildFactualAnswerCacheKey(body: any): string | null {
  if (!body || typeof body !== 'object') return null;
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  if (msgs.length !== 1) return null; // Only cache standalone first-turn factual questions
  const msg = msgs[0];
  if (!msg || msg.role !== 'user') return null;
  if (Array.isArray(msg.attachments) && msg.attachments.length > 0) return null;
  if (Array.isArray(msg.parts) && msg.parts.some((p: any) => p?.inlineData || p?.fileData)) return null;
  const rawText = String(msg.content || '').trim();
  if (rawText.length < 8 || rawText.length > 240) return null;
  // Never cache personal, conversational, creative, greeting, casual, humor, or QR/URL questions
  const cacheIntent = classifyMessageIntentPriority(rawText);
  if (
    cacheIntent.isIsolatedGreeting ||
    cacheIntent.hasGreetingPrefix ||
    cacheIntent.hasPlayfulBanter ||
    cacheIntent.explicitContinuation ||
    isSimpleCasualMessage(rawText) ||
    detectHumorOrPlayfulIntent(rawText) ||
    detectPlayfulNonsense(rawText) ||
    /\b(meu|minha|meus|minhas|eu\b|me\s+lembr|voc[eê]\s+sabe|vc\s+acha|voc[eê]\s+acha|t[oô]\s+|acabei\s+de|cheguei|que\s+t[eé]dio|oi+|ol[aá]+|opa+|aoba+|fala+|eae+|e\s*a[ií]|salve+|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+(?:bem|certo|tranquilo)|piada|poema|carta|redac[aã]o|reescrev|corrij|minha\s+conta|lembrete|salva|salve|qr|http|www\.)\b/i.test(
      rawText
    )
  ) {
    return null;
  }
  const profile = body.userProfile;
  if (profile && Array.isArray(profile.notes) && profile.notes.length > 0) return null;
  const norm = rawText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[?!.,;:]+$/g, '')
    .trim();
  if (!norm) return null;
  const dateKey = new Date().toISOString().slice(0, 10);
  const loc = body.clientLocation
    ? `${Number(body.clientLocation.lat || 0).toFixed(1)},${Number(body.clientLocation.lon || 0).toFixed(1)}`
    : 'none';
  const prefs = body.responsePrefs || {};
  return [
    norm,
    body.useSearch ? 's1' : 's0',
    body.deepSearch ? 'd1' : 'd0',
    String(body.searchMode || 'auto'),
    String(body.systemPersona || body.persona || 'standard'),
    String(prefs.tone || ''),
    String(prefs.length || ''),
    dateKey,
    loc,
  ].join('|');
}

function getCachedFactualAnswer(key: string | null): CachedFactualAnswer | null {
  if (!key) return null;
  const hit = factualAnswerCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    factualAnswerCache.delete(key);
    return null;
  }
  // Refresh LRU order
  factualAnswerCache.delete(key);
  factualAnswerCache.set(key, hit);
  return hit;
}

function setCachedFactualAnswer(key: string | null, value: Omit<CachedFactualAnswer, 'expiresAt'>): void {
  if (!key || !value.text || value.text.trim().length < 40) return;
  if (factualAnswerCache.size >= FACTUAL_ANSWER_CACHE_MAX) {
    const oldest = factualAnswerCache.keys().next().value;
    if (oldest) factualAnswerCache.delete(oldest);
  }
  factualAnswerCache.set(key, { ...value, expiresAt: Date.now() + FACTUAL_ANSWER_CACHE_TTL_MS });
}

// Real-time SSE Streaming Chat endpoint
app.post('/api/chat/stream', async (req, res) => {
  const { messages } = req.body || {};
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: 'Nenhuma mensagem fornecida.' });
  }

  const configuredProviders = getConfiguredProviders();
  if (configuredProviders.length === 0) {
    return res.status(500).json({
      error: 'Nenhum provedor de IA configurado no servidor.',
      details: 'Configure GEMINI_API_KEY (ou OPENAI_API_KEY / ANTHROPIC_API_KEY / DEEPSEEK_API_KEY) nas variáveis de ambiente.',
    });
  }

  let ai: GoogleGenAI | null = null;
  if (isProviderConfigured('gemini')) {
    try {
      ai = getGeminiClient();
    } catch {
      ai = null;
    }
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.socket?.setNoDelay?.(true);
  res.flushHeaders?.();

  let clientClosed = false;
  let activeAbortController: AbortController | null = null;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      activeAbortController?.abort();
    }
  });
  res.on('error', () => {
    clientClosed = true;
    activeAbortController?.abort();
  });

  const sendEvent = (payload: Record<string, any>) => {
    if (clientClosed || res.writableEnded || res.destroyed) return;
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      clientClosed = true;
      activeAbortController?.abort();
    }
  };

  // Periodic SSE keep-alive comment prevents proxy/browser idle stalls during thinking or fact-check
  const heartbeatTimer = setInterval(() => {
    if (clientClosed || res.writableEnded || res.destroyed) {
      clearInterval(heartbeatTimer);
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeatTimer);
      clientClosed = true;
      activeAbortController?.abort();
    }
  }, 4000);

  try {
    const requestStart = Date.now();
    const factualCacheKey = buildFactualAnswerCacheKey(req.body);
    const cachedFactual = getCachedFactualAnswer(factualCacheKey);
    if (cachedFactual) {
      sendEvent({ type: 'status', text: 'Resposta pronta', progress: 90 });
      if (cachedFactual.visualResults.length > 0) {
        sendEvent({ type: 'visual_results', items: cachedFactual.visualResults });
      }
      sendEvent({ type: 'chunk', text: cachedFactual.text });
      const cachedTotalMs = Date.now() - requestStart;
      sendEvent({
        type: 'done',
        text: cachedFactual.text,
        groundingSources: cachedFactual.groundingSources,
        visualResults: cachedFactual.visualResults,
        webSearchQueries: cachedFactual.webSearchQueries,
        durationMs: cachedTotalMs,
        provider: cachedFactual.provider,
        providerLabel: cachedFactual.providerLabel,
        model: cachedFactual.model,
        failoverUsed: false,
        taskRoute: cachedFactual.taskRoute,
        searchUsed: cachedFactual.searchUsed,
        intelligence: cachedFactual.intelligence,
        timings: {
          prepareMs: 0,
          classifyMs: 0,
          mathToolMs: 0,
          searchMs: 0,
          searchSkipped: true,
          searchCacheHit: true,
          searchDedupHit: false,
          mathToolUsed: false,
          memoryChars: 0,
          promptChars: 0,
          ttftMs: cachedTotalMs,
          modelMs: 0,
          totalMs: cachedTotalMs,
          fallbackCount: 0,
          answerCacheHit: true,
        },
      });
      return res.end();
    }

    const prepared = await prepareGeminiChatRequest(req.body, (statusText, progress) => {
      sendEvent({ type: 'status', text: statusText, progress });
    });
    if (clientClosed) return res.end();

    // Adaptive live-speed routing: reorder only fast L1/L2 non-thinking attempts; preserve deliberate MEDIUM/HIGH reasoning lead
    const firstThinking = prepared.attempts[0]?.thinkingLevel;
    const lockIntelligentLead =
      prepared.intelligence.level >= 3 ||
      prepared.researchDepth === 'deep' ||
      prepared.attempts[0]?.model === 'gemini-helium' ||
      (Boolean(firstThinking) && firstThinking !== ThinkingLevel.MINIMAL);
    if (prepared.intelligence.level < 4 && prepared.attempts.length > 1) {
      prepared.attempts = reorderAttemptsByLiveSpeed('gemini', prepared.attempts, { lockFirst: lockIntelligentLead });
    }

    if (prepared.audioTranscriptUpdates.length > 0) {
      sendEvent({ type: 'audio_transcripts', items: prepared.audioTranscriptUpdates });
    }

    // Start visual product/reference lookup IN PARALLEL with Gemini,
    // but hold emission until the first text chunk so photos and answer appear TOGETHER
    let earlyVisualItems: VisualSearchItem[] = [];
    let earlyVisualDone = false;
    let emittedVisuals = false;
    const primaryAdaptedQueryEarly = (prepared as any).adaptedSearchQueries?.[0] || buildAdaptedSearchQuery(prepared.lastText || '');
    const maxSourcesEarly = prepared.researchDepth === 'deep' ? 4 : 3;
    const earlyVisualPromise: Promise<VisualSearchItem[]> =
      prepared.researchDepth === 'fast'
        ? Promise.resolve([]).then((r) => {
            earlyVisualDone = true;
            return r;
          })
        : fetchVisualSearchItems(
            primaryAdaptedQueryEarly || prepared.lastText || '',
            prepared.aggregatedSources || [],
            (prepared as any).rssVisualItems || [],
            ''
          )
            .then((items) => {
              earlyVisualDone = true;
              if (Array.isArray(items) && items.length > 0) {
                earlyVisualItems = items;
              }
              return items;
            })
            .catch(() => {
              earlyVisualDone = true;
              return [] as VisualSearchItem[];
            });

    // Validate top aggregated sources IN PARALLEL with Gemini streaming so post-stream latency drops near 0ms
    const preSelectedSources =
      prepared.researchDepth === 'fast'
        ? []
        : selectTopImportantSources([], prepared.aggregatedSources, maxSourcesEarly + 3, primaryAdaptedQueryEarly);
    let earlySourcesReady = preSelectedSources;
    const earlyValidatedSourcesPromise =
      prepared.researchDepth === 'fast' || preSelectedSources.length === 0
        ? Promise.resolve([] as Awaited<ReturnType<typeof validateSourceUrls>>)
        : validateSourceUrls(preSelectedSources, { preserveOrder: true })
            .then((s) => s.slice(0, maxSourcesEarly))
            .catch(() => preSelectedSources.slice(0, maxSourcesEarly).map((s) => ({ ...s, trustTier: 'general' as const, authorityScore: 1, reachable: true, publishedDate: undefined as string | undefined })));

    const mediaFlags = detectMediaFlags(prepared.contents);
    const taskRoute = detectTaskRouteType({
      level: prepared.intelligence.level,
      domain: prepared.intelligence.domain,
      needsSearch: prepared.useSearch,
      hasVision: mediaFlags.hasVision,
      hasAudio: mediaFlags.hasAudio,
      isCasualSimple: prepared.isCasualSimple,
    });

    const startTime = Date.now();
    let ttftMs: number | null = null;
    let streamUsage: { promptTokens?: number; outputTokens?: number; thoughtTokens?: number; totalTokens?: number } | null = null;
    let fallbackCount = 0;
    let usedProvider: ProviderId = 'gemini';
    let usedModel = 'gemini-3.5-flash-lite';
    const primaryModel = prepared.attempts[0]?.model || 'gemini-3.5-flash-lite';
    const primaryProvider: ProviderId = 'gemini';
    let failoverUsed = false;
    let failoverReason = '';
    let searchUsed = prepared.useSearch;
    let fullText = '';
    const groundingChunksAll: any[] = [];
    const webSearchQueriesSet = new Set<string>();
    let succeeded = false;
    let lastError: any = null;
    const errorKinds: ProviderErrorKind[] = [];
    let stopForClientError = false;
    let lastEmittedSearchQuery = '';

    const skippedStreamModels = new Set<string>();
    let skipStreamSearchAttempts = false;

    if (ai) {
      for (let idx = 0; idx < prepared.attempts.length; idx++) {
        const attempt = prepared.attempts[idx];
        if (clientClosed) break;
        if (skippedStreamModels.has(attempt.model) || (skipStreamSearchAttempts && attempt.search)) {
          continue;
        }
        const gate = canDispatchModel('gemini', attempt.model);
        if (!gate.allowed) {
          if (idx === 0) failoverUsed = true;
          continue;
        }
        let hasEmittedChunk = false;
        const attemptController = new AbortController();
        activeAbortController = attemptController;
        const firstTokenLimitMs = attempt.firstTokenTimeout ?? attempt.timeout;
        const releaseSlot = acquireDispatchSlot('gemini', attempt.model);
        const attemptStart = Date.now();

      if (idx > 0) {
        sendEvent({ type: 'status', text: 'Refinando resposta...', progress: 58 });
      } else if (attempt.search) {
        sendEvent({
          type: 'status',
          text:
            prepared.conciseTopic &&
            !/^(principais|not[ií]cias?|hoje|agora|ultimas|últimas|novidades|acontecendo)$/i.test(
              prepared.conciseTopic.trim()
            )
              ? `Pesquisando na internet: ${prepared.conciseTopic}`
              : 'Pesquisando na internet',
          progress: 65,
        });
      } else {
        sendEvent({
          type: 'status',
          text: prepared.isCasualSimple ? 'Escrevendo resposta' : 'Preparando resposta',
          progress: 70,
        });
      }

      // Smart hedged race: ONLY race two fast zero/minimal-thinking Lite models (L1/L2) — NEVER let a
      // non-thinking Lite model abort a deliberate MEDIUM/HIGH reasoning attempt mid-thought!
      const primaryIsThinking =
        Boolean(attempt.thinkingLevel) && attempt.thinkingLevel !== ThinkingLevel.MINIMAL;
      const isFastLitePair =
        !primaryIsThinking &&
        /^gemini-3\.\d+-flash-lite$/i.test(attempt.model) &&
        Boolean(prepared.attempts[1] && /^gemini-3\.\d+-flash-lite$/i.test(prepared.attempts[1].model));
      const hedgeCandidate =
        idx === 0 &&
        !attempt.search &&
        isFastLitePair &&
        prepared.intelligence.level < 3 &&
        prepared.researchDepth !== 'deep' &&
        prepared.attempts[1] &&
        !prepared.attempts[1].search &&
        prepared.attempts[1].model !== attempt.model &&
        canDispatchModel('gemini', prepared.attempts[1].model).allowed
          ? prepared.attempts[1]
          : null;

      let hedgeController: AbortController | null = null;
      const hedgeSlotRef: { release: (() => void) | null } = { release: null };
      let hedgeTimer: NodeJS.Timeout | null = null;
      let hedgeActiveModel: string | null = null;
      let hedgeWon = false;

      const cancelHedge = () => {
        if (hedgeTimer) {
          clearTimeout(hedgeTimer);
          hedgeTimer = null;
        }
        if (hedgeController && !hedgeWon) {
          try {
            hedgeController.abort();
          } catch {}
          hedgeController = null;
        }
        if (hedgeSlotRef.release && !hedgeWon) {
          try {
            hedgeSlotRef.release();
          } catch {}
          hedgeSlotRef.release = null;
        }
      };

      try {
        const attemptConfig = buildAttemptConfig(
          prepared.systemInstruction,
          attempt,
          attemptController.signal
        );

        let stream: AsyncIterable<any>;
        let iterator: AsyncIterator<any>;
        let activeModelForLoop = attempt.model;
        let firstChunkFromRace: { value: any; done?: boolean } | null = null;

        if (hedgeCandidate) {
          const HEDGE_DELAY_MS = 700;
          type RaceOutcome = {
            winner: 'primary' | 'hedge';
            model: string;
            iterator: AsyncIterator<any>;
            first: { value: any; done?: boolean };
            controller: AbortController;
          };
          const startStreamAndFirst = async (
            cand: typeof attempt,
            ctrl: AbortController,
            winnerTag: 'primary' | 'hedge'
          ): Promise<RaceOutcome> => {
            const cfg = buildAttemptConfig(prepared.systemInstruction, cand, ctrl.signal);
            const s: AsyncIterable<any> = await runWithAbortTimeout(
              () =>
                ai.models.generateContentStream({
                  model: cand.model,
                  contents: prepared.contents,
                  config: cfg,
                }),
              cand.firstTokenTimeout ?? firstTokenLimitMs,
              ctrl
            );
            const it = s[Symbol.asyncIterator]();
            const first = await runWithAbortTimeout(
              () => it.next(),
              Math.max(400, (cand.firstTokenTimeout ?? firstTokenLimitMs) - (Date.now() - attemptStart)),
              ctrl
            );
            return { winner: winnerTag, model: cand.model, iterator: it, first, controller: ctrl };
          };

          const primaryP = startStreamAndFirst(attempt, attemptController, 'primary');
          const won = await new Promise<RaceOutcome>((resolve, reject) => {
            let settled = false;
            let primaryFailed = false;
            let hedgeFailed = false;
            let lastErr: any = null;

            const finishWin = (res: RaceOutcome) => {
              if (settled) return;
              settled = true;
              if (hedgeTimer) {
                clearTimeout(hedgeTimer);
                hedgeTimer = null;
              }
              if (res.winner === 'primary') {
                cancelHedge();
              } else {
                hedgeWon = true;
                activeAbortController = res.controller;
                skippedStreamModels.add(attempt.model);
                try {
                  attemptController.abort();
                } catch {}
              }
              resolve(res);
            };

            const launchHedge = () => {
              if (settled || clientClosed || hedgeController) return;
              hedgeController = new AbortController();
              hedgeSlotRef.release = acquireDispatchSlot('gemini', hedgeCandidate.model);
              hedgeActiveModel = hedgeCandidate.model;
              startStreamAndFirst(hedgeCandidate, hedgeController, 'hedge')
                .then((res) => finishWin(res))
                .catch((err) => {
                  hedgeFailed = true;
                  lastErr = err;
                  if (primaryFailed && !settled) {
                    settled = true;
                    reject(lastErr);
                  }
                });
            };

            hedgeTimer = setTimeout(launchHedge, HEDGE_DELAY_MS);
            primaryP
              .then((res) => finishWin(res))
              .catch((err) => {
                primaryFailed = true;
                lastErr = err;
                if (!hedgeController) {
                  launchHedge();
                } else if (hedgeFailed && !settled) {
                  settled = true;
                  reject(lastErr);
                }
              });
          });

          activeModelForLoop = won.model;
          iterator = won.iterator;
          firstChunkFromRace = won.first;
          if (won.winner === 'hedge') {
            failoverUsed = true;
            skippedStreamModels.add(attempt.model);
            console.log(
              `[GEARON HEDGE] ${hedgeActiveModel} venceu corrida paralela contra ${attempt.model} em ${Date.now() - attemptStart}ms`
            );
          }
        } else {
          stream = await runWithAbortTimeout(
            () =>
              ai.models.generateContentStream({
                model: attempt.model,
                contents: prepared.contents,
                config: attemptConfig,
              }),
            firstTokenLimitMs,
            attemptController
          );
          iterator = stream[Symbol.asyncIterator]();
        }

        usedModel = activeModelForLoop;
        searchUsed = attempt.search || prepared.aggregatedSources.length > 0;

        let emittedSourcesStatus = false;
        while (true) {
          if (clientClosed) break;
          let stepResult: { value: any; done?: boolean };
          if (firstChunkFromRace !== null) {
            stepResult = firstChunkFromRace;
            firstChunkFromRace = null;
          } else {
            const remainingFirstTokenMs = Math.max(400, firstTokenLimitMs - (Date.now() - attemptStart));
            stepResult = await runWithAbortTimeout(
              () => iterator.next(),
              hasEmittedChunk ? 12000 : remainingFirstTokenMs,
              hedgeWon && hedgeController ? hedgeController : attemptController
            );
          }
          const { value: chunk, done } = stepResult;
          if (done) break;

          if (chunk?.usageMetadata) {
            const um = chunk.usageMetadata;
            const prevUsage: { promptTokens?: number; outputTokens?: number; thoughtTokens?: number; totalTokens?: number } = streamUsage || {};
            streamUsage = {
              promptTokens: typeof um.promptTokenCount === 'number' ? um.promptTokenCount : prevUsage.promptTokens,
              outputTokens: typeof um.candidatesTokenCount === 'number' ? um.candidatesTokenCount : prevUsage.outputTokens,
              thoughtTokens: typeof um.thoughtsTokenCount === 'number' ? um.thoughtsTokenCount : prevUsage.thoughtTokens,
              totalTokens: typeof um.totalTokenCount === 'number' ? um.totalTokenCount : prevUsage.totalTokens,
            };
          }
          const chunkText = typeof chunk?.text === 'string' ? chunk.text : '';
          if (chunkText) {
            if (!hasEmittedChunk) {
              recordModelTtft('gemini', activeModelForLoop, Date.now() - attemptStart);
              if (ttftMs === null) {
                ttftMs = Date.now() - requestStart;
              }
            }
            // Emit visuals as soon as ready without ever blocking text streaming
            if (!emittedVisuals && earlyVisualDone && earlyVisualItems.length > 0) {
              emittedVisuals = true;
              sendEvent({ type: 'visual_results', items: earlyVisualItems });
            }
            hasEmittedChunk = true;
            fullText += chunkText;
            sendEvent({ type: 'chunk', text: chunkText });
          }

          const gm = chunk?.candidates?.[0]?.groundingMetadata;
          if (gm?.groundingChunks && Array.isArray(gm.groundingChunks)) {
            groundingChunksAll.push(...gm.groundingChunks);
            if (!hasEmittedChunk && !emittedSourcesStatus && gm.groundingChunks.length > 0) {
              emittedSourcesStatus = true;
              sendEvent({ type: 'status', text: 'Cruzando fontes da rede', progress: 82 });
            }
          }
          if (gm?.webSearchQueries && Array.isArray(gm.webSearchQueries)) {
            for (const q of gm.webSearchQueries) {
              if (typeof q === 'string' && q.trim()) {
                webSearchQueriesSet.add(q);
                if (!hasEmittedChunk && q.trim() !== lastEmittedSearchQuery) {
                  lastEmittedSearchQuery = q.trim();
                  const shortQ = fitWordsToLimit(lastEmittedSearchQuery, 25);
                  if (shortQ) {
                    sendEvent({ type: 'status', text: `Rastreando: ${shortQ}`, progress: 74 });
                  }
                }
              }
            }
          }
        }

        if (!clientClosed && !fullText.trim()) {
          throw new Error('EMPTY_RESPONSE');
        }

        usedProvider = 'gemini';
        usedModel = attempt.model;
        searchUsed = attempt.search || prepared.aggregatedSources.length > 0;
        if (fallbackCount > 0 || attempt.model !== primaryModel) {
          failoverUsed = true;
        }
        recordModelSuccess('gemini', attempt.model, Date.now() - attemptStart);
        succeeded = true;
        break;
      } catch (err: any) {
        attemptController.abort();
        lastError = err;
        fallbackCount++;
        const hasTool = Boolean(attempt.search || attempt.thinkingLevel);
        const classified = classifyProviderError(err);
        errorKinds.push(classified.kind);
        if (!failoverReason) failoverReason = classified.userReason;
        // If stream cut late after delivering substantial answer (and is last resort or large), finish cleanly
        if (
          hasEmittedChunk &&
          (fullText.trim().length >= 250 ||
            (fullText.trim().length >= 80 && idx === prepared.attempts.length - 1)) &&
          classified.shouldFailover
        ) {
          console.warn(
            `[NEXUS MULTI-MODEL STREAM] Corte tardio recuperado (${fullText.length} chars) em gemini/${attempt.model}`
          );
          recordModelSuccess('gemini', attempt.model, Date.now() - attemptStart);
          succeeded = true;
          break;
        }
        const isGroundingQuotaHit =
          attempt.search && (classified.kind === 'quota_exceeded' || classified.kind === 'rate_limit');
        if (!isGroundingQuotaHit) {
          recordModelFailure('gemini', attempt.model, classified, idx > 0);
          if (
            classified.kind === 'unavailable' ||
            String(err?.message || '').includes('EMPTY_RESPONSE') ||
            Date.now() - attemptStart >= 2200
          ) {
            recordModelTtft('gemini', attempt.model, Math.max(Date.now() - attemptStart, 4200));
          }
        }
        if (classified.kind === 'quota_exceeded' || classified.kind === 'rate_limit') {
          if (attempt.search) {
            markGroundingQuotaCooldown(Math.min(classified.retryDelayMs || 90_000, 120_000));
            skipStreamSearchAttempts = true;
          } else if (classified.kind === 'quota_exceeded') {
            skippedStreamModels.add(attempt.model);
          }
        } else if (classified.kind === 'auth_error' || classified.kind === 'credits_exhausted') {
          skippedStreamModels.add(attempt.model);
          recordFailoverEvent('gemini');
          if (hasEmittedChunk) {
            fullText = '';
            sendEvent({ type: 'reset' });
          }
          break;
        }
        if (!classified.shouldFailover) {
          stopForClientError = true;
          break;
        }
        if (hasEmittedChunk) {
          fullText = '';
          sendEvent({ type: 'reset' });
        }
        console.warn(
          `[NEXUS MULTI-MODEL STREAM] Fallback gemini/${attempt.model} (${classified.kind}, search=${attempt.search})`
        );
        if (idx < prepared.attempts.length - 1 && !clientClosed) {
          const backoffMs = buildProviderBackoffMs(idx, classified.kind);
          await sleepMs(prepared.isCasualSimple ? Math.min(backoffMs, 40) : backoffMs);
        }
      } finally {
        cancelHedge();
        if (hedgeWon && hedgeSlotRef.release) {
          try {
            hedgeSlotRef.release();
          } catch {}
          hedgeSlotRef.release = null;
        }
        releaseSlot();
        if (activeAbortController === attemptController || activeAbortController === hedgeController) {
          activeAbortController = null;
        }
      }
    }
    } else {
      failoverUsed = true;
      failoverReason = 'provedor principal indisponível';
    }

    // External Multi-Provider Streaming Failover (OpenAI / Anthropic Claude / DeepSeek / custom)
    if (!succeeded && !stopForClientError && !clientClosed) {
      const externalCandidates = selectExternalFallbackModels({
        task: taskRoute,
        hasVision: mediaFlags.hasVision,
        hasAudio: mediaFlags.hasAudio,
        maxResults: 4,
      });
      for (let i = 0; i < externalCandidates.length; i++) {
        if (clientClosed) break;
        const spec = externalCandidates[i];
        const gate = canDispatchModel(spec.provider, spec.model);
        if (!gate.allowed) continue;

        sendEvent({ type: 'status', text: 'Alternando para modelo alternativo', progress: 68 });
        const extController = new AbortController();
        activeAbortController = extController;
        const releaseSlot = acquireDispatchSlot(spec.provider, spec.model);
        const extStart = Date.now();
        let emittedExtChunk = false;
        try {
          if (fallbackCount > 0) recordFailoverEvent(usedProvider);
          const extResp = await invokeExternalProvider({
            spec,
            systemInstruction: prepared.systemInstruction,
            contents: prepared.contents as NormalizedMessage[],
            timeoutMs: prepared.isCasualSimple ? 8000 : 20000,
            abortSignal: extController.signal,
            stream: {
              onChunk: (chunkText) => {
                if (!emittedExtChunk && ttftMs === null) {
                  ttftMs = Date.now() - requestStart;
                }
                emittedExtChunk = true;
                fullText += chunkText;
                sendEvent({ type: 'chunk', text: chunkText });
              },
            },
          });
          recordModelSuccess(spec.provider, spec.model, Date.now() - extStart);
          fullText = extResp.text;
          usedProvider = spec.provider;
          usedModel = spec.model;
          searchUsed = prepared.aggregatedSources.length > 0;
          failoverUsed = true;
          if (!failoverReason) failoverReason = 'alternância automática';
          succeeded = true;
          break;
        } catch (extErr: any) {
          extController.abort();
          lastError = extErr;
          fallbackCount++;
          const classified = classifyProviderError(extErr, extErr?.statusCode);
          errorKinds.push(classified.kind);
          if (!failoverReason) failoverReason = classified.userReason;
          if (emittedExtChunk && fullText.trim().length >= 80 && classified.shouldFailover) {
            recordModelSuccess(spec.provider, spec.model, Date.now() - extStart);
            usedProvider = spec.provider;
            usedModel = spec.model;
            failoverUsed = true;
            succeeded = true;
            break;
          }
          recordModelFailure(spec.provider, spec.model, classified, true);
          if (emittedExtChunk) {
            fullText = '';
            sendEvent({ type: 'reset' });
          }
          console.warn(`[NEXUS MULTI-MODEL STREAM] Fallback ${spec.provider}/${spec.model} (${classified.kind})`);
          if (i < externalCandidates.length - 1 && !clientClosed) {
            await sleepMs(buildProviderBackoffMs(i, classified.kind));
          }
        } finally {
          releaseSlot();
          if (activeAbortController === extController) {
            activeAbortController = null;
          }
        }
      }
    }

    // Fast silent streaming auto-retry rescue wave (never dumps giant single-shot text after 12s silence)
    if (!succeeded && !stopForClientError && !clientClosed && ai && !errorKinds.includes('auth_error') && !errorKinds.includes('credits_exhausted')) {
      const rescueSteps = [
        { model: 'gemini-helium', delay: 0, timeout: 9000, thinkingLevel: ThinkingLevel.LOW },
        { model: 'gemini-3.1-flash-lite', delay: 80, timeout: 9000 },
        { model: 'gemini-3.5-flash-lite', delay: 180, timeout: 10000, thinkingLevel: ThinkingLevel.MINIMAL },
      ].filter((s) => !skippedStreamModels.has(s.model));
      for (const step of rescueSteps) {
        if (clientClosed) break;
        const rescueController = new AbortController();
        activeAbortController = rescueController;
        const releaseSlot = acquireDispatchSlot('gemini', step.model);
        const rescueStart = Date.now();
        let rescueEmitted = false;
        let rescueAccum = '';
        try {
          if (step.delay > 0) await sleepMs(step.delay);
          const rescueStream: AsyncIterable<any> = await runWithAbortTimeout(
            (signal) =>
              ai!.models.generateContentStream({
                model: step.model,
                contents: prepared.contents,
                config: buildAttemptConfig(
                  prepared.systemInstruction,
                  { model: step.model, search: false, thinkingLevel: step.thinkingLevel },
                  signal
                ),
              }),
            step.timeout,
            rescueController
          );
          const rIter = rescueStream[Symbol.asyncIterator]();
          while (true) {
            if (clientClosed) break;
            const { value: chunk, done } = await runWithAbortTimeout(
              () => rIter.next(),
              rescueEmitted ? 12000 : step.timeout,
              rescueController
            );
            if (done) break;
            const txt = typeof chunk?.text === 'string' ? chunk.text : '';
            if (txt) {
              rescueEmitted = true;
              rescueAccum += txt;
              sendEvent({ type: 'chunk', text: txt });
            }
          }
          if (rescueAccum.trim()) {
            recordModelSuccess('gemini', step.model, Date.now() - rescueStart);
            fullText = rescueAccum;
            usedProvider = 'gemini';
            usedModel = step.model;
            searchUsed = prepared.aggregatedSources.length > 0;
            failoverUsed = step.model !== primaryModel;
            succeeded = true;
            break;
          }
        } catch (rescueErr: any) {
          rescueController.abort();
          if (rescueEmitted && rescueAccum.trim().length >= 250) {
            fullText = rescueAccum;
            usedProvider = 'gemini';
            usedModel = step.model;
            succeeded = true;
            break;
          }
          if (rescueEmitted) {
            sendEvent({ type: 'reset' });
          }
          lastError = rescueErr;
          const classified = classifyProviderError(rescueErr);
          errorKinds.push(classified.kind);
          recordModelFailure('gemini', step.model, classified, true);
          if (classified.kind === 'quota_exceeded') skippedStreamModels.add(step.model);
          console.warn(`[NEXUS MULTI-MODEL STREAM RESCUE] gemini/${step.model} (${classified.kind})`);
        } finally {
          releaseSlot();
          if (activeAbortController === rescueController) {
            activeAbortController = null;
          }
        }
      }
    }

    if (clientClosed) {
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }

    if (!succeeded) {
      const msg = stopForClientError
        ? formatFriendlyGeminiError(lastError)
        : formatAllProvidersUnavailableMessage(errorKinds, configuredProviders.length);
      sendEvent({ type: 'error', error: msg, retryable: false });
      return res.end();
    }

    const durationMs = Date.now() - startTime;
    const totalMs = Date.now() - requestStart;
    const primaryAdaptedQuery = primaryAdaptedQueryEarly;
    const maxSources = maxSourcesEarly;
    const sourcesPromise =
      prepared.researchDepth === 'fast'
        ? Promise.resolve([] as Awaited<ReturnType<typeof validateSourceUrls>>)
        : groundingChunksAll.length === 0
        ? Promise.race([
            earlyValidatedSourcesPromise,
            sleepMs(180).then(() =>
              earlySourcesReady.slice(0, maxSources).map((s) => ({
                ...s,
                trustTier: 'general' as const,
                authorityScore: 1,
                reachable: true,
                publishedDate: undefined as string | undefined,
              }))
            ),
          ])
        : Promise.race([
            validateSourceUrls(
              selectTopImportantSources(groundingChunksAll, prepared.aggregatedSources, maxSources + 3, primaryAdaptedQuery),
              { preserveOrder: true }
            ).then((s) => s.slice(0, maxSources)),
            sleepMs(450).then(() =>
              selectTopImportantSources(groundingChunksAll, prepared.aggregatedSources, maxSources, primaryAdaptedQuery).map((s) => ({
                ...s,
                trustTier: 'general' as const,
                authorityScore: 1,
                reachable: true,
                publishedDate: undefined as string | undefined,
              }))
            ),
          ]);

    const [verifiedSources, earlyVisualSettled] = await Promise.all([
      sourcesPromise,
      prepared.researchDepth === 'fast'
        ? Promise.resolve([] as VisualSearchItem[])
        : Promise.race([earlyVisualPromise, sleepMs(150).then(() => earlyVisualItems)]),
    ]);

    if (clientClosed) return res.end();

    let finalStreamText = fullText;
    let verificationReport: any = undefined;
    if (
      ai &&
      !clientClosed &&
      prepared.verificationIntent?.needsVerification &&
      !prepared.isCasualSimple &&
      (prepared.verificationIntent.hasPotentialFalsePremise ||
        prepared.verificationIntent.isComparisonOrBenchmark ||
        prepared.verificationIntent.isScienceOrStats ||
        (prepared.verificationIntent.needsCrossCheck && verifiedSources.length >= 2) ||
        prepared.researchDepth === 'deep')
    ) {
      sendEvent({ type: 'status', text: 'Verificando afirmações e fontes', progress: 92 });
      const verified = await verifyAndRefineDraft({
        ai,
        query: prepared.lastText || '',
        draftText: fullText,
        sources: verifiedSources,
        externalContext: prepared.externalContextSummary || '',
        intent: prepared.verificationIntent,
        referenceDateLabel: prepared.referenceDateLabel || new Date().toLocaleDateString('pt-BR'),
      });
      finalStreamText = verified.finalText;
      verificationReport = verified.report;
      if (verified.report.ran && !prepared.intelligence.toolsUsed.includes('verificacao-factual')) {
        prepared.intelligence.toolsUsed.push('verificacao-factual');
      }
    }

    const groundingSources = verifiedSources.map((s) => ({
      title: s.title,
      uri: s.uri,
      trustTier: s.trustTier,
      publishedDate: s.publishedDate,
      reachable: s.reachable,
    }));

    // Reuse parallel visual lookup directly — never block after final word with a redundant second sweep
    const visualResults: VisualSearchItem[] =
      prepared.researchDepth === 'fast'
        ? []
        : earlyVisualSettled.length > 0
        ? earlyVisualSettled
        : earlyVisualItems;

    const adaptedQueriesStream: string[] = (prepared as any).adaptedSearchQueries || [];
    const cleanedStreamQueries = Array.from(webSearchQueriesSet).filter(
      (q) => q && !isQueryTooCloseToRawQuestion(q, prepared.lastText || '')
    );
    const webSearchQueries =
      cleanedStreamQueries.length > 0
        ? cleanedStreamQueries.slice(0, 3)
        : groundingSources.length > 0 && adaptedQueriesStream.length > 0
        ? adaptedQueriesStream.slice(0, 3)
        : groundingSources.length > 0 && prepared.lastText
        ? [buildAdaptedSearchQuery(prepared.lastText)]
        : [];

    const finalTotalMs = Date.now() - requestStart;
    const timings = {
      ...prepared.timings,
      ttftMs,
      modelMs: durationMs,
      totalMs: finalTotalMs,
      fallbackCount,
      ...(streamUsage ? { tokens: streamUsage } : {}),
    };
    recordPerfSample({
      timestamp: Date.now(),
      endpoint: 'stream',
      level: prepared.intelligence.level as 1 | 2 | 3 | 4,
      model: usedModel,
      prepareMs: timings.prepareMs,
      classifyMs: timings.classifyMs,
      mathToolMs: timings.mathToolMs,
      searchMs: timings.searchMs,
      ttftMs,
      modelMs: durationMs,
      totalMs: finalTotalMs,
      searchSkipped: timings.searchSkipped,
      searchCacheHit: timings.searchCacheHit,
      searchDedupHit: timings.searchDedupHit,
      mathToolUsed: timings.mathToolUsed,
      fallbackCount,
      promptChars: timings.promptChars,
      memoryChars: timings.memoryChars,
    });
    console.log(
      `[NEXUS PERF] stream L${prepared.intelligence.level} ${usedModel} ttft=${ttftMs ?? -1}ms total=${finalTotalMs}ms prep=${timings.prepareMs}ms search=${timings.searchMs}ms(hit=${timings.searchCacheHit ? 1 : 0}/dedup=${timings.searchDedupHit ? 1 : 0}) verify=${verificationReport?.verdict || 'url_only'} model=${durationMs}ms fb=${fallbackCount}`
    );

    if (factualCacheKey && !prepared.isCasualSimple && !clientClosed && !failoverUsed && finalStreamText.trim().length >= 40) {
      setCachedFactualAnswer(factualCacheKey, {
        text: finalStreamText,
        groundingSources,
        visualResults,
        webSearchQueries,
        model: usedModel,
        provider: usedProvider,
        providerLabel: getProviderLabel(usedProvider),
        taskRoute,
        searchUsed,
        intelligence: prepared.intelligence,
      });
    }

    sendEvent({
      type: 'done',
      text: finalStreamText,
      groundingSources,
      visualResults,
      webSearchQueries,
      ...(verificationReport ? { verification: verificationReport } : {}),
      durationMs: finalTotalMs,
      provider: usedProvider,
      providerLabel: getProviderLabel(usedProvider),
      model: usedModel,
      failoverUsed,
      ...(failoverUsed ? { failoverFrom: `${primaryProvider}:${primaryModel}`, failoverReason: failoverReason || 'alternância automática' } : {}),
      taskRoute,
      searchUsed,
      intelligence: prepared.intelligence,
      timings,
    });
    return res.end();
  } catch (error: any) {
    console.error('Erro no streaming da API Gemini:', error);
    sendEvent({
      type: 'error',
      error: formatFriendlyGeminiError(error),
      retryable: !isNonRetryableClientError(error),
      rawError: error?.message || 'Erro desconhecido ao processar requisição',
    });
    if (!res.writableEnded && !res.destroyed) {
      return res.end();
    }
    return;
  } finally {
    clearInterval(heartbeatTimer);
  }
});

// Dynamic Conversation Title Summarizer Endpoint ("resumo do resumo" tracking main topic + evolving questions)
app.post('/api/chat/title', async (req, res) => {
  const { messages, currentTitle } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.json({ title: 'Nova conversa' });
  }

  const cleanedAll = messages
    .map((m: any) => ({
      role: m?.role === 'model' || m?.role === 'assistant' ? 'GearOn' : 'Usuário',
      content: String(m?.content || '').replace(/```[\s\S]*?```/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220),
    }))
    .filter((m) => m.content.length > 0);

  const nonTrivialAll = cleanedAll.filter((m) => !isTrivialTitleMessage(m.content));
  const userSubstantive = nonTrivialAll.filter((m) => m.role === 'Usuário');
  const latestUserRaw = [...cleanedAll].reverse().find((m) => m.role === 'Usuário')?.content || '';
  const trimmedCurrentTitle = typeof currentTitle === 'string' ? currentTitle.trim() : '';
  const hasMeaningfulCurrentTitle =
    Boolean(trimmedCurrentTitle) &&
    !/^(?:Nova conversa|An[áa]lise de [áa]udio|An[áa]lise de arquivo|An[áa]lise de imagem)$/i.test(
      trimmedCurrentTitle
    ) &&
    !isTrivialTitleMessage(trimmedCurrentTitle);

  // If the newest user turn was just a short ack/thanks ("obrigado", "ok", "beleza"), keep existing title
  if (latestUserRaw && isTrivialTitleMessage(latestUserRaw) && hasMeaningfulCurrentTitle) {
    return res.json({ title: trimmedCurrentTitle });
  }

  // Keep the founding topic + most recent substantive questions so the title captures the whole arc
  const selectedUserQuestions =
    userSubstantive.length <= 6
      ? userSubstantive
      : [userSubstantive[0], ...userSubstantive.slice(-5)];
  const recentAssistantHints = nonTrivialAll
    .filter((m) => m.role === 'GearOn')
    .slice(-2)
    .map((m) => ({ role: 'GearOn', content: m.content.slice(0, 140) }));

  const fallback = buildConciseFallbackTitle(messages);

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch {
    return res.json({ title: fallback });
  }

  const userListText = selectedUserQuestions
    .map((m, idx) => `${idx + 1}. ${m.content}`)
    .join('\n');
  const assistantContextText = recentAssistantHints.map((m) => `- ${m.content}`).join('\n');

  const promptText = `Crie um título ULTRA-CURTO ("resumo do resumo") em Português do Brasil para esta conversa no histórico lateral.

REGRAS OBRIGATÓRIAS:
- De 2 a 4 palavras (NO MÁXIMO 4 palavras e até 36 caracteres).
- Deve sintetizar o ASSUNTO PRINCIPAL considerando TODAS as perguntas abaixo (não apenas copiar uma pergunta isolada!).
- Exemplos bons: "Câmbio e Investimentos", "Otimização em React", "Baterias de Estado Sólido", "Viagem e Roteiro Japão", "Piadas e Brincadeiras", "Receitas de Bolo".
- Se novas perguntas aprofundaram ou mudaram o tema principal, atualize o título para refletir essa evolução do assunto.
- NUNCA copie uma pergunta do usuário (ex: proibido "Qual a capital...", "Como funciona...", "Me explica...").
- NUNCA termine com ponto de interrogação (?), ponto final, aspas, dois-pontos ou reticências.
- Evite títulos genéricos como "Dúvida Geral", "Ajuda", "Conversa" ou "Pergunta".
- Responda SOMENTE com o título curto.${
    hasMeaningfulCurrentTitle ? `\n\nTítulo atual: ${trimmedCurrentTitle}` : ''
  }

Perguntas do usuário nesta conversa:
${userListText || latestUserRaw}${
    assistantContextText ? `\n\nResumo recente das respostas:\n${assistantContextText}` : ''
  }`;

  const models = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'];
  for (const model of models) {
    try {
      const resp = await runWithAbortTimeout(
        (signal) =>
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts: [{ text: promptText }] }],
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              maxOutputTokens: 28,
              abortSignal: signal,
            },
          }),
        3200
      );

      const rawTitle = String(resp?.text || '')
        .split(/\r?\n/)[0]
        .replace(/^["'`*#\-•\d.)\s]+|["'`*#.…:!?-]+$/g, '')
        .replace(/\?+/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      const cleanTitle = fitTitleMaxWords(rawTitle, 4, 38).replace(/\?+$/g, '').trim();
      const isGeneric = /^(?:d[úu]vida\s+geral|ajuda|conversa|nova\s+conversa|pergunta|assunto|resumo)$/i.test(cleanTitle);
      if (cleanTitle.length >= 3 && !isGeneric && !(nonTrivialAll.length > 0 && isTrivialTitleMessage(cleanTitle))) {
        return res.json({ title: cleanTitle });
      }
    } catch {}
  }

  return res.json({ title: fallback });
});

// Interactive Flashcards & Quiz Generator Endpoint
app.post('/api/study/generate', async (req, res) => {
  const sourceText = String(req.body?.content || '').trim();
  if (sourceText.length < 25) {
    return res.status(400).json({ error: 'Envie um texto ou resposta maior para gerar flashcards e quiz.' });
  }

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch {
    return res.status(500).json({ error: 'Chave de API Gemini não configurada no servidor.' });
  }

  const clipped = sourceText.slice(0, 6000);
  const prompt = `Você é um gerador especialista de material de estudo em Português do Brasil.
Com base EXCLUSIVAMENTE no conteúdo abaixo, gere:
- 5 flashcards curtos, claros e diretos (front = pergunta/conceito curto; back = resposta objetiva de até 2 frases).
- 4 perguntas de quiz de múltipla escolha com EXATAMENTE 4 opções cada, answerIndex (0 a 3) e explanation curta (1 frase).

Responda SOMENTE com um objeto JSON válido neste formato exato, sem markdown nem crases:
{"title":"Título curto do tema","flashcards":[{"front":"...","back":"..."}],"quiz":[{"question":"...","options":["A","B","C","D"],"answerIndex":0,"explanation":"..."}]}

CONTEÚDO:
${clipped}`;

  const models = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  let lastErr: any = null;

  for (const model of models) {
    try {
      const resp = await runWithAbortTimeout(
        (signal) =>
          ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            config: {
              responseMimeType: 'application/json',
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              maxOutputTokens: 1400,
              abortSignal: signal,
            },
          }),
        12000
      );

      const raw = String(resp?.text || '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '');
      const parsed = JSON.parse(raw);

      const flashcards = Array.isArray(parsed?.flashcards)
        ? parsed.flashcards
            .filter((c: any) => c && typeof c.front === 'string' && typeof c.back === 'string' && c.front.trim() && c.back.trim())
            .slice(0, 8)
            .map((c: any) => ({
              front: c.front.trim().slice(0, 260),
              back: c.back.trim().slice(0, 420),
            }))
        : [];

      const quiz = Array.isArray(parsed?.quiz)
        ? parsed.quiz
            .filter(
              (q: any) =>
                q &&
                typeof q.question === 'string' &&
                Array.isArray(q.options) &&
                q.options.length >= 2 &&
                typeof q.answerIndex === 'number'
            )
            .slice(0, 6)
            .map((q: any) => {
              const opts = q.options.slice(0, 4).map((o: any) => String(o || '').trim().slice(0, 180));
              const ansIdx = Math.max(0, Math.min(opts.length - 1, Math.floor(q.answerIndex)));
              return {
                question: q.question.trim().slice(0, 300),
                options: opts,
                answerIndex: ansIdx,
                explanation: typeof q.explanation === 'string' ? q.explanation.trim().slice(0, 260) : '',
              };
            })
        : [];

      if (flashcards.length === 0 && quiz.length === 0) {
        throw new Error('EMPTY_STUDY_DECK');
      }

      return res.json({
        title: typeof parsed?.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 60) : 'Sessão de Estudo',
        flashcards,
        quiz,
      });
    } catch (err: any) {
      lastErr = err;
    }
  }

  return res.status(500).json({ error: formatFriendlyGeminiError(lastErr) });
});

// ============================================================
// Web Push (Closed-App Reminder Alarm Scheduler)
// ============================================================
type ServerReminderRepeat = 'none' | 'daily' | 'weekdays' | 'weekly';

interface ServerPushReminder {
  id: string;
  title: string;
  notes?: string;
  dueAt: number;
  repeat?: ServerReminderRepeat;
  sentForDueAt?: number;
}

interface ServerPushSubscriptionRecord {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

interface ServerPushClientBucket {
  subscriptions: ServerPushSubscriptionRecord[];
  reminders: ServerPushReminder[];
  updatedAt: number;
}

const VAPID_KEYS_PATH = path.resolve(__dirname, '.nexus-vapid-keys.json');
const PUSH_STORE_PATH = path.resolve(__dirname, '.nexus-push-store.json');
const ALLOWED_REPEAT_VALUES = new Set<ServerReminderRepeat>(['none', 'daily', 'weekdays', 'weekly']);

function loadOrCreateVapidKeys(): { publicKey: string; privateKey: string; subject: string } {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:nexus-alerts@example.com';

  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv, subject };
  }

  try {
    if (fs.existsSync(VAPID_KEYS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(VAPID_KEYS_PATH, 'utf8'));
      if (parsed?.publicKey && parsed?.privateKey) {
        return {
          publicKey: String(parsed.publicKey),
          privateKey: String(parsed.privateKey),
          subject: parsed.subject ? String(parsed.subject) : subject,
        };
      }
    }
  } catch {}

  const generated = webpush.generateVAPIDKeys();
  const data = {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
  };
  try {
    fs.writeFileSync(VAPID_KEYS_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
  } catch {}
  return data;
}

const vapidConfig = loadOrCreateVapidKeys();
let webPushReady = false;
try {
  webpush.setVapidDetails(vapidConfig.subject, vapidConfig.publicKey, vapidConfig.privateKey);
  webPushReady = true;
} catch (err) {
  console.warn('[NEXUS AI] Web Push indisponível:', (err as any)?.message || err);
}

const pushClients = new Map<string, ServerPushClientBucket>();

function loadPushStore() {
  try {
    if (!fs.existsSync(PUSH_STORE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(PUSH_STORE_PATH, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    for (const [clientId, bucket] of Object.entries<any>(raw)) {
      if (!isValidPushClientId(clientId) || !bucket || typeof bucket !== 'object') continue;
      const subscriptions = Array.isArray(bucket.subscriptions)
        ? bucket.subscriptions.filter(isValidPushSubscription).slice(0, 6)
        : [];
      const reminders = Array.isArray(bucket.reminders)
        ? sanitizePushReminders(bucket.reminders)
        : [];
      pushClients.set(clientId, {
        subscriptions,
        reminders,
        updatedAt: Number(bucket.updatedAt) || Date.now(),
      });
    }
  } catch {}
}

let pushStoreSaveTimer: NodeJS.Timeout | null = null;
function schedulePushStoreSave() {
  if (pushStoreSaveTimer) return;
  pushStoreSaveTimer = setTimeout(() => {
    pushStoreSaveTimer = null;
    try {
      const obj: Record<string, ServerPushClientBucket> = {};
      for (const [k, v] of pushClients.entries()) {
        if (v.subscriptions.length === 0 && v.reminders.length === 0) continue;
        obj[k] = v;
      }
      fs.writeFileSync(PUSH_STORE_PATH, JSON.stringify(obj, null, 2), { mode: 0o600 });
    } catch {}
  }, 500);
}

function isValidPushClientId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(id);
}

function isValidPushSubscription(sub: any): sub is ServerPushSubscriptionRecord {
  return Boolean(
    sub &&
      typeof sub === 'object' &&
      typeof sub.endpoint === 'string' &&
      sub.endpoint.startsWith('https://') &&
      sub.endpoint.length <= 1024 &&
      sub.keys &&
      typeof sub.keys.p256dh === 'string' &&
      sub.keys.p256dh.length > 10 &&
      sub.keys.p256dh.length <= 512 &&
      typeof sub.keys.auth === 'string' &&
      sub.keys.auth.length > 5 &&
      sub.keys.auth.length <= 256
  );
}

function sanitizePushReminders(input: unknown): ServerPushReminder[] {
  if (!Array.isArray(input)) return [];
  const out: ServerPushReminder[] = [];
  for (const item of input.slice(0, 80)) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as any;
    const id = typeof raw.id === 'string' ? raw.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) : '';
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 200) : '';
    const dueAt = Number(raw.dueAt);
    if (!id || !title || !Number.isFinite(dueAt) || dueAt <= 0 || raw.completed === true) continue;
    const repeat: ServerReminderRepeat = ALLOWED_REPEAT_VALUES.has(raw.repeat) ? raw.repeat : 'none';
    const notes = typeof raw.notes === 'string' && raw.notes.trim() ? raw.notes.trim().slice(0, 400) : undefined;
    const sentForDueAt =
      typeof raw.sentForDueAt === 'number' && Number.isFinite(raw.sentForDueAt)
        ? raw.sentForDueAt
        : typeof raw.notifiedAt === 'number' && Number.isFinite(raw.notifiedAt)
        ? dueAt
        : undefined;
    out.push({ id, title, notes, dueAt, repeat, sentForDueAt });
  }
  return out;
}

function computeServerNextDue(dueAt: number, repeat: ServerReminderRepeat, fromMs: number): number | null {
  if (repeat === 'none') return null;
  const next = new Date(dueAt);
  if (Number.isNaN(next.getTime())) return null;
  let guard = 0;
  do {
    if (repeat === 'daily') {
      next.setDate(next.getDate() + 1);
    } else if (repeat === 'weekly') {
      next.setDate(next.getDate() + 7);
    } else if (repeat === 'weekdays') {
      do {
        next.setDate(next.getDate() + 1);
      } while (next.getDay() === 0 || next.getDay() === 6);
    }
    guard++;
  } while (next.getTime() <= fromMs && guard < 400);
  return next.getTime();
}

async function dispatchWebPushToBucket(
  clientId: string,
  bucket: ServerPushClientBucket,
  payload: Record<string, unknown>
): Promise<number> {
  if (!webPushReady || bucket.subscriptions.length === 0) return 0;
  const body = JSON.stringify(payload);
  const deadEndpoints = new Set<string>();
  let sentCount = 0;

  await Promise.all(
    bucket.subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(sub as webpush.PushSubscription, body, {
          TTL: 86400,
          urgency: 'high',
        });
        sentCount++;
      } catch (err: any) {
        const status = err?.statusCode;
        console.warn(
          '[NEXUS PUSH] Falha no envio:',
          status || 'unknown',
          typeof err?.body === 'string' ? err.body.slice(0, 180) : err?.message || ''
        );
        if (status === 404 || status === 410 || status === 403 || status === 401) {
          deadEndpoints.add(sub.endpoint);
        }
      }
    })
  );

  if (deadEndpoints.size > 0) {
    bucket.subscriptions = bucket.subscriptions.filter((s) => !deadEndpoints.has(s.endpoint));
    bucket.updatedAt = Date.now();
    pushClients.set(clientId, bucket);
    schedulePushStoreSave();
  }
  return sentCount;
}

loadPushStore();

let pushDispatchRunning = false;
setInterval(() => {
  if (!webPushReady || pushDispatchRunning) return;
  pushDispatchRunning = true;
  const now = Date.now();
  const tasks: Promise<void>[] = [];

  for (const [clientId, bucket] of pushClients.entries()) {
    if (bucket.subscriptions.length === 0 || bucket.reminders.length === 0) continue;
    let mutated = false;
    for (const rem of bucket.reminders) {
      if (rem.dueAt > now) continue;
      if (rem.sentForDueAt === rem.dueAt) continue;

      const originalDue = rem.dueAt;
      const isStale = now - originalDue > 24 * 60 * 60 * 1000;
      if (rem.repeat && rem.repeat !== 'none') {
        const nextDue = computeServerNextDue(originalDue, rem.repeat, now);
        if (nextDue) {
          rem.dueAt = nextDue;
          rem.sentForDueAt = undefined;
        } else {
          rem.sentForDueAt = originalDue;
        }
      } else {
        rem.sentForDueAt = originalDue;
      }
      mutated = true;

      if (!isStale) {
        tasks.push(
          dispatchWebPushToBucket(clientId, bucket, {
            clientId,
            reminderId: rem.id,
            title: rem.title,
            notes: rem.notes || '',
            repeat: rem.repeat || 'none',
            dueAt: originalDue,
          }).then(() => {})
        );
      }
    }
    if (mutated) {
      bucket.updatedAt = now;
      schedulePushStoreSave();
    }
  }

  Promise.allSettled(tasks).finally(() => {
    pushDispatchRunning = false;
  });
}, 10_000);

app.get('/api/push/public-key', (_req, res) => {
  if (!webPushReady) {
    return res.status(503).json({ error: 'Web Push indisponível neste servidor.' });
  }
  return res.json({ publicKey: vapidConfig.publicKey });
});

app.post('/api/push/subscribe', (req, res) => {
  if (!webPushReady) {
    return res.status(503).json({ error: 'Web Push indisponível neste servidor.' });
  }
  const { clientId, subscription, reminders } = req.body || {};
  if (!isValidPushClientId(clientId)) {
    return res.status(400).json({ error: 'Identificador de dispositivo inválido.' });
  }
  if (!isValidPushSubscription(subscription)) {
    return res.status(400).json({ error: 'Assinatura de notificação inválida.' });
  }

  const prev = pushClients.get(clientId) || {
    subscriptions: [],
    reminders: [],
    updatedAt: Date.now(),
  };

  const filteredSubs = prev.subscriptions.filter((s) => s.endpoint !== subscription.endpoint);
  filteredSubs.push({
    endpoint: subscription.endpoint,
    expirationTime: subscription.expirationTime ?? null,
    keys: {
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
    },
  });

  const nextBucket: ServerPushClientBucket = {
    subscriptions: filteredSubs.slice(-6),
    reminders: Array.isArray(reminders) ? sanitizePushReminders(reminders) : prev.reminders,
    updatedAt: Date.now(),
  };
  pushClients.set(clientId, nextBucket);
  schedulePushStoreSave();
  return res.json({ ok: true, subscriptions: nextBucket.subscriptions.length });
});

app.post('/api/push/unsubscribe', (req, res) => {
  const { clientId, endpoint } = req.body || {};
  if (!isValidPushClientId(clientId)) {
    return res.status(400).json({ error: 'Identificador de dispositivo inválido.' });
  }
  const bucket = pushClients.get(clientId);
  if (bucket) {
    if (typeof endpoint === 'string' && endpoint) {
      bucket.subscriptions = bucket.subscriptions.filter((s) => s.endpoint !== endpoint);
    } else {
      bucket.subscriptions = [];
    }
    bucket.updatedAt = Date.now();
    schedulePushStoreSave();
  }
  return res.json({ ok: true });
});

app.post('/api/push/sync', (req, res) => {
  const { clientId, reminders } = req.body || {};
  if (!isValidPushClientId(clientId)) {
    return res.status(400).json({ error: 'Identificador de dispositivo inválido.' });
  }
  const bucket = pushClients.get(clientId);
  if (!bucket || bucket.subscriptions.length === 0) {
    return res.json({ ok: true, synced: 0, subscribed: false });
  }

  // Preserve sentForDueAt if same reminder id and same dueAt hasn't changed
  const prevById = new Map(bucket.reminders.map((r) => [r.id, r]));
  const nextReminders = sanitizePushReminders(reminders).map((r) => {
    const old = prevById.get(r.id);
    if (old && old.dueAt === r.dueAt && old.sentForDueAt === r.dueAt) {
      return { ...r, sentForDueAt: old.sentForDueAt };
    }
    return r;
  });

  bucket.reminders = nextReminders;
  bucket.updatedAt = Date.now();
  schedulePushStoreSave();
  return res.json({ ok: true, synced: nextReminders.length, subscribed: true });
});

app.get('/api/push/status', (req, res) => {
  const clientId = String(req.query.clientId || '');
  if (!isValidPushClientId(clientId)) {
    return res.status(400).json({ error: 'Identificador inválido.' });
  }
  const bucket = pushClients.get(clientId);
  return res.json({
    ready: webPushReady,
    subscribed: Boolean(bucket && bucket.subscriptions.length > 0),
    subscriptions: bucket?.subscriptions.length || 0,
    scheduledReminders: bucket?.reminders.length || 0,
    publicKey: webPushReady ? vapidConfig.publicKey : null,
  });
});

app.post('/api/push/test', async (req, res) => {
  if (!webPushReady) {
    return res.status(503).json({ error: 'Web Push indisponível neste servidor.' });
  }
  const { clientId, title, notes } = req.body || {};
  if (!isValidPushClientId(clientId)) {
    return res.status(400).json({ error: 'Identificador de dispositivo inválido.' });
  }
  const bucket = pushClients.get(clientId);
  if (!bucket || bucket.subscriptions.length === 0) {
    return res.status(404).json({ error: 'Ative primeiro as notificações com app fechado.' });
  }

  const sent = await dispatchWebPushToBucket(clientId, bucket, {
    clientId,
    reminderId: 'test-push',
    title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : 'Teste de alarme do GearOn',
    notes: typeof notes === 'string' && notes.trim() ? notes.trim().slice(0, 300) : 'Push ativo mesmo com o app fechado!',
    dueAt: Date.now(),
  });
  if (sent === 0) {
    return res.status(502).json({
      ok: false,
      sent: 0,
      error: 'O serviço de Push recusou a assinatura antiga. Desative e ative o Push novamente.',
    });
  }
  return res.json({ ok: true, sent });
});

app.post('/api/push/ack', (req, res) => {
  const { clientId, reminderId, action, snoozeMinutes } = req.body || {};
  if (!isValidPushClientId(clientId) || typeof reminderId !== 'string' || !reminderId.trim()) {
    return res.status(400).json({ error: 'Dados inválidos.' });
  }
  const bucket = pushClients.get(clientId);
  if (!bucket) {
    return res.json({ ok: true, updated: false });
  }

  const now = Date.now();
  const cleanId = reminderId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  let updated = false;

  if (action === 'done') {
    bucket.reminders = bucket.reminders
      .map((r) => {
        if (r.id !== cleanId) return r;
        updated = true;
        if (r.repeat && r.repeat !== 'none') {
          const nextDue = computeServerNextDue(r.dueAt, r.repeat, now);
          if (nextDue) {
            return { ...r, dueAt: nextDue, sentForDueAt: undefined };
          }
        }
        return null;
      })
      .filter((r): r is ServerPushReminder => r !== null);
  } else if (action === 'snooze') {
    const mins = Math.max(1, Math.min(240, Number(snoozeMinutes) || 10));
    const newDueAt = now + mins * 60_000;
    bucket.reminders = bucket.reminders.map((r) => {
      if (r.id !== cleanId) return r;
      updated = true;
      return { ...r, dueAt: newDueAt, sentForDueAt: undefined };
    });
  } else {
    // 'dismiss'
    bucket.reminders = bucket.reminders.map((r) => {
      if (r.id !== cleanId) return r;
      updated = true;
      if (r.repeat && r.repeat !== 'none' && r.dueAt <= now) {
        const nextDue = computeServerNextDue(r.dueAt, r.repeat, now);
        if (nextDue) {
          return { ...r, dueAt: nextDue, sentForDueAt: undefined };
        }
      }
      return { ...r, sentForDueAt: r.dueAt };
    });
  }

  if (updated) {
    bucket.updatedAt = now;
    schedulePushStoreSave();
  }
  return res.json({ ok: true, updated });
});

// Setup Vite middleware in dev or serve dist in prod
async function startServer() {
  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.resolve(distDir, 'index.html');
  const hasBuiltDist = fs.existsSync(distIndex);

  if (process.env.NODE_ENV === 'production' && hasBuiltDist) {
    const assetsDir = path.resolve(distDir, 'assets');
    const staticGzipCache = new Map<string, { buf: Buffer; mime: string }>();
    const STATIC_MIME: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
    };
    app.get('/assets/*', (req, res, next) => {
      if (!/\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))) return next();
      const rel = req.path.replace(/^\/assets\//, '');
      const ext = path.extname(rel).toLowerCase();
      const mime = STATIC_MIME[ext];
      if (!mime) return next();
      const abs = path.resolve(assetsDir, rel);
      if (!abs.startsWith(assetsDir + path.sep)) return next();
      const cached = staticGzipCache.get(abs);
      if (cached) {
        res.setHeader('Content-Type', cached.mime);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Length', String(cached.buf.length));
        return res.end(cached.buf);
      }
      if (!fs.existsSync(abs)) return next();
      try {
        const raw = fs.readFileSync(abs);
        if (raw.length < 1024) return next();
        const buf = zlib.gzipSync(raw, { level: 6 });
        if (buf.length >= raw.length) return next();
        if (staticGzipCache.size < 64) {
          staticGzipCache.set(abs, { buf, mime });
        }
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Length', String(buf.length));
        return res.end(buf);
      } catch {
        return next();
      }
    });
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'sw-reminders.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest' ||
            base.startsWith('workbox-')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.sendFile(distIndex);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[NEXUS AI] Sistema operacional online na porta ${PORT}`);
    setTimeout(() => {
      void warmGeminiChatPool();
    }, 300);
    setTimeout(() => {
      void warmVoicePreviewsInBackground();
    }, 12000);
  });
  httpServer.keepAliveTimeout = 65000;
  httpServer.headersTimeout = 66000;

  // Real-time bidirectional voice bridge (/api/live -> Gemini 4 Live)
  const liveWss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/api/live') {
        liveWss.handleUpgrade(req, socket, head, (ws) => {
          liveWss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  liveWss.on('connection', (clientWs: WebSocket) => {
    let session: any = null;
    let closed = false;
    let isAlive = true;
    let readySent = false;
    let connectingWithResumption = false;
    let activeInitPayload: any = null;
    let latestResumptionHandle: string | undefined;

    const safeSend = (payload: Record<string, any>) => {
      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.send(JSON.stringify(payload));
        } catch {}
      }
    };

    // Keep proxy / mobile connections alive so transcripts never freeze silently
    clientWs.on('pong', () => {
      isAlive = true;
    });
    const heartbeatTimer = setInterval(() => {
      if (closed || clientWs.readyState !== WebSocket.OPEN) return;
      if (!isAlive) {
        closeAll('heartbeat_timeout');
        return;
      }
      isAlive = false;
      try {
        clientWs.ping();
      } catch {}
    }, 20000);

    const closeAll = (reason?: string) => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeatTimer);
      try {
        session?.close?.();
      } catch {}
      session = null;
      if (reason && reason !== 'client_close') {
        console.log(`[NEXUS LIVE] Sessão encerrada (${reason})`);
      }
      try {
        if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
          clientWs.close();
        }
      } catch {}
    };

    const startLiveSession = async (initPayload: any, useAdvancedSessionConfig = true) => {
      try {
        activeInitPayload = initPayload;
        readySent = false;
        connectingWithResumption = useAdvancedSessionConfig;

        const liveAi = getLiveAiClient();
        const rawVoice = String(initPayload?.voiceName || 'Kore');
        const safeVoice = ALLOWED_TTS_VOICES.has(rawVoice) ? rawVoice : 'Kore';
        const profile = GEMINI_VOICE_PROFILE[safeVoice] || GEMINI_VOICE_PROFILE.Kore;
        const userName = typeof initPayload?.userName === 'string' ? initPayload.userName.trim().slice(0, 60) : '';
        const persona = String(initPayload?.persona || 'standard');
        const slangList = Array.isArray(initPayload?.slangTerms)
          ? initPayload.slangTerms.filter((s: any) => typeof s === 'string').slice(0, 8)
          : [];
        const requestedHandle =
          typeof initPayload?.resumptionHandle === 'string' && initPayload.resumptionHandle.trim()
            ? initPayload.resumptionHandle.trim()
            : latestResumptionHandle;
        const priorTranscript =
          typeof initPayload?.priorTranscript === 'string'
            ? initPayload.priorTranscript.trim().slice(0, 2600)
            : '';

        const personaLine =
          persona === 'concise'
            ? 'Seja direto e objetivo nas respostas faladas.'
            : persona === 'code'
            ? 'Ajude com clareza técnica e raciocínio lógico de engenharia.'
            : persona === 'cyber'
            ? 'Adote um tom futurista leve de inteligência artificial avançada sem exagero.'
            : 'Fale de forma natural, amigável, fluida e conversacional.';

        const continuityBlock = priorTranscript
          ? `\n\n[CONTINUIDADE DA CONVERSA DE VOZ]\nVocês já estavam conversando agora mesmo. Continue naturalmente de onde pararam sem repetir saudações:\n${priorTranscript}`
          : '';

        const systemInstruction = `Você é o GearOn em uma conversa de voz em tempo real em português do Brasil. Só mencione a empresa NexusBye se o usuário perguntar diretamente quem te criou ou de qual empresa você é — nunca cite a NexusBye espontaneamente. Espelhe naturalmente a energia do usuário: se ele falar animado e bem-humorado, seja animado, empolgado e engraçado; se falar calmo ou sério, seja claro, acolhedor e natural.
${userName ? `O usuário se chama ${userName}.` : ''}
Você entende perfeitamente gírias brasileiras${slangList.length > 0 ? ` (incluindo expressões como ${slangList.join(', ')})` : ''}, mas SÓ use gírias se o usuário falar gírias com você na conversa — e mesmo assim fale apenas de vez em quando, com bastante moderação, nunca em todas as falas. Se o usuário falar sem gírias, responda também sem gírias.
${personaLine}
Responda sempre em português do Brasil (a menos que o usuário peça outro idioma), com frases naturais e ritmo de fala agradável, sem ler marcações visuais ou asteriscos.${continuityBlock}`;

        const liveConfig: any = {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: profile.prebuiltVoice },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction,
        };

        if (useAdvancedSessionConfig) {
          liveConfig.contextWindowCompression = { slidingWindow: {} };
          liveConfig.sessionResumption = requestedHandle ? { handle: requestedHandle } : {};
        }

        const connectedSession = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: liveConfig,
          callbacks: {
            onopen: () => {
              if (!readySent) {
                readySent = true;
                safeSend({ type: 'ready', voiceName: safeVoice, resumed: Boolean(requestedHandle || priorTranscript) });
              }
            },
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                safeSend({
                  type: 'inputTranscript',
                  text: content.inputTranscription.text,
                  finished: Boolean((content.inputTranscription as any)?.finished),
                });
              } else if ((content?.inputTranscription as any)?.finished) {
                safeSend({ type: 'inputTranscriptFinished' });
              }
              if (content?.outputTranscription?.text) {
                safeSend({
                  type: 'outputTranscript',
                  text: content.outputTranscription.text,
                  finished: Boolean((content.outputTranscription as any)?.finished),
                });
              } else if ((content?.outputTranscription as any)?.finished) {
                safeSend({ type: 'outputTranscriptFinished' });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  safeSend({ type: 'audio', data: part.inlineData.data });
                }
              }
              if (content?.interrupted) {
                safeSend({ type: 'interrupted' });
              }
              if (content?.turnComplete) {
                safeSend({ type: 'turnComplete' });
              }
              if (message.goAway) {
                safeSend({
                  type: 'goAway',
                  timeLeft: (message.goAway as any)?.timeLeft || null,
                  resumptionHandle: latestResumptionHandle || null,
                });
              }
              const sru = message.sessionResumptionUpdate as any;
              if (sru?.newHandle) {
                latestResumptionHandle = String(sru.newHandle);
                safeSend({
                  type: 'resumptionUpdate',
                  handle: latestResumptionHandle,
                  resumable: Boolean(sru.resumable !== false),
                });
              }
            },
            onerror: (err: any) => {
              console.warn('[NEXUS LIVE] erro na sessão:', err?.message || err);
              safeSend({
                type: 'error',
                message: err?.message || 'Erro na conexão de voz em tempo real.',
              });
            },
            onclose: (ev: any) => {
              const code = ev?.code;
              const reason = ev?.reason || '';
              if (code && code !== 1000) {
                console.log(`[NEXUS LIVE] upstream onclose code=${code} reason=${reason}`);
              }
              // Retry once without advanced resumption/compression config if upstream rejected it immediately
              if (connectingWithResumption && !readySent && (code === 1007 || /invalid/i.test(String(reason)))) {
                latestResumptionHandle = undefined;
                void startLiveSession({ ...activeInitPayload, resumptionHandle: undefined }, false);
                return;
              }
              safeSend({
                type: 'closed',
                code: code || 1000,
                reason: String(reason || ''),
                resumptionHandle: latestResumptionHandle || null,
              });
              closeAll(`upstream_close_${code || 'unknown'}`);
            },
          },
        });

        if (closed) {
          try {
            connectedSession?.close?.();
          } catch {}
          return;
        }
        session = connectedSession;
        if (!readySent) {
          readySent = true;
          safeSend({ type: 'ready', voiceName: safeVoice, resumed: Boolean(requestedHandle || priorTranscript) });
        }
      } catch (err: any) {
        if (useAdvancedSessionConfig && activeInitPayload) {
          console.warn('[NEXUS LIVE] Fallback sem sessionResumption/compression:', err?.message || err);
          latestResumptionHandle = undefined;
          await startLiveSession({ ...activeInitPayload, resumptionHandle: undefined }, false);
          return;
        }
        safeSend({
          type: 'error',
          message: formatFriendlyGeminiError(err),
        });
        closeAll('start_failed');
      }
    };

    clientWs.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString());
        if (msg?.type === 'ping') {
          isAlive = true;
          safeSend({ type: 'pong', ts: Date.now() });
          return;
        }
        if (msg?.type === 'start' && !session) {
          void startLiveSession(msg, true);
          return;
        }
        if (!session) return;
        if (msg?.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          session.sendRealtimeInput({
            audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg?.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          session.sendRealtimeInput({ text: msg.text.trim() });
        }
      } catch {}
    });

    clientWs.on('close', () => closeAll('client_close'));
    clientWs.on('error', () => closeAll('client_error'));
  });
}

startServer().catch((err) => {
  console.error('[NEXUS AI] Falha ao iniciar servidor:', err);
});
