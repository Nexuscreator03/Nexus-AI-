import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export type AuthorityTier = 'official' | 'academic' | 'independent' | 'general';

export interface VerifiedSource {
  title: string;
  uri: string;
  trustTier: AuthorityTier;
  authorityScore: number;
  reachable: boolean;
  httpStatus?: number;
  publishedDate?: string;
}

export interface VerificationIntent {
  needsVerification: boolean;
  needsCrossCheck: boolean;
  isComparisonOrBenchmark: boolean;
  hasPotentialFalsePremise: boolean;
  isScienceOrStats: boolean;
  reason: string;
}

export interface VerificationReport {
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
  cached?: boolean;
}

const urlCheckCache = new Map<
  string,
  { expiresAt: number; reachable: boolean; httpStatus?: number; lastModified?: string }
>();
const verificationCache = new Map<string, { expiresAt: number; report: VerificationReport }>();

const URL_CACHE_TTL_MS = 25 * 60 * 1000;
const VERIFY_CACHE_TTL_MS = 12 * 60 * 1000;
const MAX_CACHE_SIZE = 350;

function pruneCache<T extends { expiresAt: number }>(map: Map<string, T>) {
  const now = Date.now();
  for (const [k, v] of map.entries()) {
    if (v.expiresAt <= now) map.delete(k);
  }
  while (map.size >= MAX_CACHE_SIZE) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
}

export function classifySourceAuthority(uri: string): { tier: AuthorityTier; score: number } {
  try {
    const parsed = new URL(uri);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();

    if (/\.gov(\.[a-z]{2})?$|\.mil$/i.test(host)) {
      return { tier: 'official', score: 3.0 };
    }
    if (
      /\.edu(\.[a-z]{2})?$/i.test(host) ||
      /(?:^|\.)(?:arxiv\.org|doi\.org|crossref\.org|openalex\.org|semanticscholar\.org|orcid\.org|pubmed\.ncbi\.nlm\.nih\.gov|nature\.com|science\.org|ieee\.org|acm\.org|sciencedirect\.com|springer\.com|who\.int|nasa\.gov|esa\.int)$/i.test(
        host
      )
    ) {
      return { tier: 'academic', score: 2.85 };
    }
    if (
      /(?:^|\.)(?:openai\.com|anthropic\.com|deepmind\.google|ai\.google\.dev|developers\.google\.com|developer\.mozilla\.org|docs\.github\.com|github\.com|microsoft\.com|xbox\.com|playstation\.com|sony\.com|apple\.com|itunes\.apple\.com|nintendo\.com|nvidia\.com|amd\.com|intel\.com|meta\.com|rockstargames\.com|store\.steampowered\.com|steampowered\.com|epicgames\.com|riotgames\.com|blizzard\.com|capcom\.com|ea\.com|ubisoft\.com|fromsoftware\.jp|bandainamcoent\.com|fifa\.com|cbf\.com\.br|rottentomatoes\.com|metacritic\.com|imdb\.com|themoviedb\.org|tvmaze\.com|myanimelist\.net|anilist\.co|crunchyroll\.com|wikidata\.org|bcb\.gov\.br|ibge\.gov\.br|camara\.leg\.br|senado\.leg\.br|stf\.jus\.br|tse\.jus\.br|w3\.org|ietf\.org|python\.org|nodejs\.org|react\.dev|typescriptlang\.org)$/i.test(
        host
      )
    ) {
      return { tier: 'official', score: 2.7 };
    }
    if (
      /(?:^|\.)(?:reuters\.com|apnews\.com|bbc\.com|bbc\.co\.uk|g1\.globo\.com|uol\.com\.br|folha\.uol\.com\.br|estadao\.com\.br|valor\.globo\.com|oglobo\.globo\.com|cnnbrasil\.com\.br|bloomberg\.com|ft\.com|economist\.com|theverge\.com|techcrunch\.com|arstechnica\.com|wired\.com|variety\.com|hollywoodreporter\.com|deadline\.com|ign\.com|br\.ign\.com|eurogamer\.net|eurogamer\.pt|polygon\.com|kotaku\.com|animenewsnetwork\.com|intoxianime\.com|omelete\.com\.br|jovemnerd\.com\.br|adorocinema\.com|theenemy\.com\.br|voxel\.com\.br|meups\.com\.br|exame\.com|tecmundo\.com\.br|canaltech\.com\.br|techtudo\.com\.br|olhardigital\.com\.br|ge\.globo\.com|espn\.com\.br|espn\.com|lance\.com\.br|wikipedia\.org|buscape\.com\.br|zoom\.com\.br|lmarena\.ai|artificialanalysis\.ai|huggingface\.co|spacenews\.com|space\.com|phys\.org|quantamagazine\.org|scientificamerican\.com|newscientist\.com|nasa\.gov|esa\.int)$/i.test(
        host
      )
    ) {
      return { tier: 'independent', score: 2.3 };
    }
  } catch {}
  return { tier: 'general', score: 1.0 };
}

function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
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

function extractPublishedDateFromTitle(title: string, uri: string): string | undefined {
  const urlDate = uri.match(/\/(202[0-9])\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\b/);
  if (urlDate) return `${urlDate[3]}/${urlDate[2]}/${urlDate[1]}`;
  const titleDate = title.match(/\b(0?[1-9]|[12]\d|3[01])\s+de\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\s+de\s+(202\d)\b/i);
  if (titleDate) return titleDate[0];
  return undefined;
}

async function probeSingleUrl(uri: string): Promise<{ reachable: boolean; httpStatus?: number; lastModified?: string }> {
  // Google grounding redirect URLs share vertexaisearch redirect host; do not waste requests probing them
  try {
    const host = new URL(uri).hostname.toLowerCase();
    if (host === 'vertexaisearch.cloud.google.com') {
      return { reachable: true, httpStatus: 200 };
    }
  } catch {
    return { reachable: false };
  }

  if (!isSafePublicHttpUrl(uri)) return { reachable: false };

  const cached = urlCheckCache.get(uri);
  if (cached && cached.expiresAt > Date.now()) {
    return { reachable: cached.reachable, httpStatus: cached.httpStatus, lastModified: cached.lastModified };
  }

  let reachable = true;
  let httpStatus: number | undefined;
  let lastModified: string | undefined;

  try {
    const headRes = await fetch(uri, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NexusVerify/1.0)' },
      signal: AbortSignal.timeout(500),
    });
    httpStatus = headRes.status;
    lastModified = headRes.headers.get('last-modified') || undefined;

    if (headRes.status === 404 || headRes.status === 410 || headRes.status >= 500) {
      reachable = false;
    } else if (headRes.status === 405 || headRes.status === 403) {
      // Many news sites block HEAD with 403/405; try tiny ranged GET
      const getRes = await fetch(uri, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; NexusVerify/1.0)',
          Range: 'bytes=0-1024',
        },
        signal: AbortSignal.timeout(400),
      });
      httpStatus = getRes.status;
      lastModified = getRes.headers.get('last-modified') || lastModified;
      // Treat 403 bot-wall cautiously as potentially live (don't drop real Reuters/Bloomberg/WSJ pages)
      reachable = getRes.status !== 404 && getRes.status !== 410 && getRes.status < 500;
    }
  } catch {
    // Network timeout or strict TLS firewall: keep source without marking definitively dead
    reachable = true;
  }

  pruneCache(urlCheckCache);
  urlCheckCache.set(uri, {
    expiresAt: Date.now() + URL_CACHE_TTL_MS,
    reachable,
    httpStatus,
    lastModified,
  });
  return { reachable, httpStatus, lastModified };
}

/**
 * Validates URLs in parallel, removes confirmed dead links (404/410/5xx),
 * annotates authority tiers and publication/modification dates.
 */
export async function validateSourceUrls(
  sources: Array<{ title: string; uri: string }>,
  options?: { preserveOrder?: boolean }
): Promise<VerifiedSource[]> {
  if (!Array.isArray(sources) || sources.length === 0) return [];

  const unique: Array<{ title: string; uri: string }> = [];
  const seen = new Set<string>();
  for (const s of sources) {
    const clean = String(s?.uri || '').trim();
    if (!clean || seen.has(clean) || !isSafePublicHttpUrl(clean)) continue;
    seen.add(clean);
    unique.push({ title: String(s.title || clean), uri: clean });
  }

  const results = await Promise.all(
    unique.slice(0, 8).map(async (src) => {
      const auth = classifySourceAuthority(src.uri);
      const probe = await probeSingleUrl(src.uri);
      const pubFromTitle = extractPublishedDateFromTitle(src.title, src.uri);
      let formattedMod: string | undefined = pubFromTitle;
      if (!formattedMod && probe.lastModified) {
        const parsed = new Date(probe.lastModified);
        if (!Number.isNaN(parsed.getTime())) {
          formattedMod = parsed.toLocaleDateString('pt-BR');
        }
      }
      return {
        title: src.title,
        uri: src.uri,
        trustTier: auth.tier,
        authorityScore: auth.score,
        reachable: probe.reachable,
        httpStatus: probe.httpStatus,
        publishedDate: formattedMod,
      } satisfies VerifiedSource;
    })
  );

  // Filter out confirmed dead URLs (404/410/5xx) and rank highest-authority first (or preserve pre-ranked relevance+authority order)
  const alive = results.filter((r) => r.reachable);
  const finalSet = alive.length > 0 ? alive : results;
  if (!options?.preserveOrder) {
    finalSet.sort((a, b) => b.authorityScore - a.authorityScore);
  }
  return finalSet;
}

/**
 * Classifies whether a user query requires the Nexus Verification Engine
 * (cross-source checking, existence/false-premise scrutiny, benchmark rigor, or post-draft revision).
 */
export function analyzeVerificationIntent(
  query: string,
  options: { isCasualSimple?: boolean; needsSearch?: boolean; referenceDate?: Date } = {}
): VerificationIntent {
  const raw = String(query || '').trim();
  if (!raw || options.isCasualSimple) {
    return {
      needsVerification: false,
      needsCrossCheck: false,
      isComparisonOrBenchmark: false,
      hasPotentialFalsePremise: false,
      isScienceOrStats: false,
      reason: 'casual_or_empty',
    };
  }

  const isComparisonOrBenchmark =
    /\b(?:compar[ae]|compara[çc][aã]o|vs\.?|versus|melhor\s+entre|qual\s+(?:[eé]\s+)?melhor|diferen[çc]a\s+entre|benchmark|mmlu|gpqa|swe[\s-]?bench|humaneval|arena|leaderboard|desempenho\s+entre|pontua[çc][aã]o|ranking)\b/i.test(
      raw
    ) &&
    /\b(?:ia|llm|modelo|modelos|gpt|claude|gemini|llama|deepseek|qwen|grok|mistral|iphone|android|samsung|pixel|xbox|ps5|playstation|switch|gpu|rtx|cpu|ryzen|intel|m[1-9]|notebook|framework|react|vue|python|node|banco|servi[çc]o|plano|produto|tecnologia|chip|carro|tv)\b/i.test(
      raw
    );

  const hasPotentialFalsePremise =
    /\b(?:[eé]\s+(?:verdade|fato)\s+que|existe\s+(?:um|uma|o|a)|j[aá]\s+(?:existe|lan[çc]ou|saiu|anunciou|foi\s+confirmado|inventaram)|foi\s+(?:anunciad|confirmad)[oa]|cientistas?\s+confirmaram|nasa\s+(?:confirmou|descobriu)|descobriram\s+vida|realmente\s+(?:aconteceu|existe|lan[çc]ou)|fake\s+news|boato|rumor|mito|comprovado\s+que|cura\s+definitiva|desmentid[oa]|dizem\s+que|segundo\s+um\s+estudo|sempre\s+protege|sempre\s+funciona|garante\s+que)\b/i.test(
      raw
    ) ||
    /\b(?:gpt[\s-]?(?:[7-9]|\d{2})|iphone\s+(?:2\d|3\d)|playstation\s*[7-9]|ps[7-9]|windows\s+(?:1[3-9]|2\d)|gta\s*(?:7|8|9|vii|viii)|terra\s+plana|vacina\s+causa\s+autismo|chip\s+qu[aâ]ntico\s+de\s+bolso|vida\s+alien[ií]gena\s+inteligente)\b/i.test(
      raw
    );

  const isScienceOrStats =
    /\b(?:estudo\s+cient[ií]fico|artigo\s+cient[ií]fico|pesquisa\s+cient[ií]fica|evid[êe]ncia\s+cient[ií]fica|estat[ií]stica|estat[ií]sticas|porcentagem|taxa\s+de|mortalidade|efic[aá]cia|ensaio\s+cl[ií]nico|meta-?an[aá]lise|paper|descoberta(?:s)?\s+(?:mais\s+)?recente(?:s)?|nova\s+descoberta|aquecimento\s+global|ibge|oms|who|cpi|pib|infla[çc][aã]o|james\s+webb|jwst|exoplaneta|k2[\s-]?18b|artemis|supercondutor|lk[\s-]?99|fus[aã]o\s+nuclear|energia\s+escura|mat[eé]ria\s+escura)\b/i.test(
      raw
    ) ||
    (/\b(?:vacina|medicina|sa[uú]de|clima|f[ií]sica|astronomia|astrof[ií]sica|engenharia|nasa|esa|spacex|starship|buraco\s+negro)\b/i.test(raw) &&
      /\b(?:estudo|estudos|pesquisa|recente|recentes|atual|atualmente|202\d|dados|fonte|fontes|comprov|confirm|taxa|n[uú]meros?|descobert)\b/i.test(
        raw
      ));

  const needsCrossCheck =
    Boolean(options.needsSearch) || isComparisonOrBenchmark || hasPotentialFalsePremise || isScienceOrStats;

  const reason = hasPotentialFalsePremise
    ? 'false_premise_or_existence_check'
    : isComparisonOrBenchmark
    ? 'comparison_or_benchmark'
    : isScienceOrStats
    ? 'science_or_statistics'
    : options.needsSearch
    ? 'live_factual_verification'
    : 'none';

  return {
    needsVerification: needsCrossCheck,
    needsCrossCheck,
    isComparisonOrBenchmark,
    hasPotentialFalsePremise,
    isScienceOrStats,
    reason,
  };
}

/**
 * Builds strict prompt directives for the Nexus Verification Engine.
 */
export function buildVerificationDirective(
  intent: VerificationIntent,
  hasExternalSources: boolean,
  referenceDateLabel?: string
): string {
  if (!intent.needsVerification) return '';

  const lines: string[] = [
    `[NEXUS VERIFICATION ENGINE — PRECISÃO FACTUAL OBRIGATÓRIA]:`,
    `- Data de referência: ${referenceDateLabel || new Date().toLocaleDateString('pt-BR')}.`,
    `- Confirme se modelos, produtos, empresas, tecnologias e estudos mencionados **realmente existem** e foram anunciados oficialmente antes de afirmar detalhes.`,
    `- Diferencie claramente: **fato confirmado**, **estimativa/projeção**, **opinião** e **especulação/rumor**.`,
    `- Se NÃO conseguir confirmar um dado, número, data, benchmark ou existência, admita isso com transparência — NUNCA invente estatísticas, autores, artigos, links ou detalhes para preencher lacunas.`,
    `- NÃO afirme que consultou fontes ou páginas que não constam nos resultados pesquisados.`,
  ];

  if (intent.hasPotentialFalsePremise) {
    lines.push(
      `- [ALERTA DE PREMISSA POTENCIALMENTE FALSA]: Questione e verifique a premissa do usuário ANTES de responder. Se a tecnologia, modelo, produto, evento ou afirmação não existir, for falsa ou ainda não tiver sido confirmada oficialmente, **diga isso claramente logo no início**, sem concordar com a premissa errada.`
    );
  }
  if (intent.isComparisonOrBenchmark) {
    lines.push(
      `- [RIGOR EM COMPARAÇÕES & BENCHMARKS]: Use métricas verificáveis e condições equivalentes. Informe metodologia/escopo dos benchmarks citados (quando conhecidos), separe testes objetivos de avaliações subjetivas e NÃO atribua notas/scores inventados.`
    );
  }
  if (intent.isScienceOrStats) {
    lines.push(
      `- [RIGOR CIENTÍFICO & ESTATÍSTICO]: Priorize consenso científico, revisões sistemáticas e órgãos oficiais; diferencie correlação de causalidade e cite o ano/contexto dos dados.`
    );
  }
  if (hasExternalSources) {
    lines.push(
      `- [VERIFICAÇÃO CRUZADA & DATA]: Compare múltiplas fontes externas recebidas considerando a **data de publicação**. Se houver contradição entre fontes ou informação desatualizada, **sinalize explicitamente** e priorize fontes oficiais, especializadas e mais recentes. Diferencie confirmação oficial de rumor/vazamento.`
    );
  } else {
    lines.push(
      `- [FONTES INDISPONÍVEIS]: Não há fontes externas verificadas carregadas neste turno. Se a pergunta depender de confirmação recente, lançamento oficial ou estatística mutável, deixe clara a limitação e evite certezas absolutas.`
    );
  }

  return `\n${lines.join('\n')}\n`;
}

/**
 * Executes a real, lightweight post-generation verification & revision pass
 * on factual/comparison/false-premise queries when external context exists or premise is suspicious.
 * Skipped automatically on simple/casual queries and cached briefly to protect latency.
 */
export async function verifyAndRefineDraft(params: {
  ai: GoogleGenAI;
  query: string;
  draftText: string;
  sources: VerifiedSource[];
  externalContext: string;
  intent: VerificationIntent;
  referenceDateLabel: string;
}): Promise<{ finalText: string; report: VerificationReport }> {
  const start = Date.now();
  const sourcesChecked = params.sources.length;
  const sourcesReachable = params.sources.filter((s) => s.reachable).length;
  const officialSources = params.sources.filter(
    (s) => s.trustTier === 'official' || s.trustTier === 'academic'
  ).length;
  const independentSources = params.sources.filter((s) => s.trustTier === 'independent').length;

  if (!params.intent.needsVerification || !params.draftText.trim()) {
    return {
      finalText: params.draftText,
      report: {
        ran: false,
        verdict: 'skipped',
        confidence: 'medium',
        claimsChecked: 0,
        sourcesChecked,
        sourcesReachable,
        officialSources,
        independentSources,
        issuesFound: [],
        contradictions: [],
        durationMs: 0,
      },
    };
  }

  const cacheKey = `${params.referenceDateLabel.slice(0, 10)}:${params.query.toLowerCase().slice(0, 120)}:${params.draftText.length}`;
  const cached = verificationCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { finalText: params.draftText, report: { ...cached.report, cached: true } };
  }

  const sourceListText =
    params.sources.length > 0
      ? params.sources
          .map(
            (s, i) =>
              `${i + 1}. [${s.trustTier}${s.publishedDate ? ` · ${s.publishedDate}` : ''}] ${s.title} (${s.uri})`
          )
          .join('\n')
      : '(Nenhuma fonte externa confirmada retornada neste turno.)';

  const verifierPrompt = `Você é o **NEXUS VERIFICATION ENGINE**, auditor factual rigoroso.
Data de referência: ${params.referenceDateLabel}.

PERGUNTA DO USUÁRIO:
${params.query.slice(0, 700)}

FONTES REALMENTE CONSULTADAS:
${sourceListText}

CONTEXTO EXTERNO RECEBIDO:
${(params.externalContext || '(Sem snippets externos adicionais.)').slice(0, 6500)}

RASCUNHO DA RESPOSTA DO NEXUS:
${params.draftText.slice(0, 4800)}

Sua tarefa:
1. Identifique as principais afirmações factuais do rascunho (existência de produtos/modelos/empresas, datas, lançamentos, números, estatísticas, benchmarks, achados científicos, atribuições a fontes).
2. Verifique rigorosamente se o rascunho:
   - concordou com uma premissa falsa, mito, erro lógico ou tecnologia/evento inexistente/não confirmado;
   - inventou números, porcentagens, scores, autores, estudos, datas ou links;
   - afirmou ter consultado fontes ou páginas que não constam acima;
   - omitiu uma contradição relevante entre fontes ou divergência numérica/temporal;
   - citou uma data de referência antiga/incompatível com ${params.referenceDateLabel};
   - tratou **hipótese, teoria em aberto, previsão ou especulação/rumor** como **fato confirmado**.
   - extrapolou conclusões além das evidências disponíveis.
3. Responda SOMENTE com um JSON válido (sem markdown fora do JSON):
{
  "verdict": "verified" | "revised" | "uncertain" | "false_premise",
  "confidence": "high" | "medium" | "low",
  "claimsChecked": <inteiro>,
  "issuesFound": [<frases curtas em português, vazio se nenhum problema>],
  "contradictions": [<frases curtas se houver divergência entre fontes>],
  "revisedText": "<somente preencha com a resposta completa corrigida em português se verdict for revised, uncertain ou false_premise e houver erro concreto a corrigir; caso contrário string vazia>"
}`;

  try {
    let resp: any;
    let lastVerifyErr: any;
    const verifierModels = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
    for (const verifierModel of verifierModels) {
      const controller = new AbortController();
      const timeoutMs = verifierModel === 'gemini-3.5-flash-lite' ? 5500 : 3500;
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        resp = await params.ai.models.generateContent({
          model: verifierModel,
          contents: [{ role: 'user', parts: [{ text: verifierPrompt }] }],
          config: {
            ...(verifierModel === 'gemini-3.5-flash-lite'
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : { temperature: 0.1 }),
            responseMimeType: 'application/json',
            abortSignal: controller.signal,
          },
        });
        if (String(resp?.text || '').trim()) break;
      } catch (err: any) {
        lastVerifyErr = err;
      } finally {
        clearTimeout(timer);
      }
    }
    if (!resp || !String(resp?.text || '').trim()) {
      throw lastVerifyErr || new Error('EMPTY_VERIFIER_RESPONSE');
    }

    const rawJson = String(resp?.text || '').trim();
    const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned);

    const verdictRaw = String(parsed?.verdict || 'verified').toLowerCase();
    const verdict: VerificationReport['verdict'] =
      verdictRaw === 'revised' ||
      verdictRaw === 'uncertain' ||
      verdictRaw === 'false_premise' ||
      verdictRaw === 'verified'
        ? verdictRaw
        : 'verified';

    const confRaw = String(parsed?.confidence || 'medium').toLowerCase();
    let confidence: VerificationReport['confidence'] =
      confRaw === 'high' || confRaw === 'low' || confRaw === 'medium' ? confRaw : 'medium';
    // Never claim high confidence when no external sources were actually retrieved
    if (sourcesChecked === 0 && confidence === 'high') {
      confidence = params.intent.hasPotentialFalsePremise ? 'medium' : 'low';
    }

    const issuesFound = Array.isArray(parsed?.issuesFound)
      ? parsed.issuesFound.map((x: any) => String(x).slice(0, 180)).slice(0, 5)
      : [];
    const contradictions = Array.isArray(parsed?.contradictions)
      ? parsed.contradictions.map((x: any) => String(x).slice(0, 180)).slice(0, 4)
      : [];
    const claimsChecked = Math.max(1, Math.min(20, Number(parsed?.claimsChecked) || 1));

    const revisedCandidate =
      typeof parsed?.revisedText === 'string' ? parsed.revisedText.trim() : '';
    const shouldApplyRevision =
      (verdict === 'revised' || verdict === 'false_premise' || verdict === 'uncertain') &&
      revisedCandidate.length >= 60;

    const finalText = shouldApplyRevision ? revisedCandidate : params.draftText;
    const report: VerificationReport = {
      ran: true,
      verdict: shouldApplyRevision ? verdict : verdict === 'false_premise' ? 'false_premise' : issuesFound.length > 0 ? 'uncertain' : 'verified',
      confidence,
      claimsChecked,
      sourcesChecked,
      sourcesReachable,
      officialSources,
      independentSources,
      issuesFound,
      contradictions,
      durationMs: Date.now() - start,
    };

    if (report.verdict === 'verified' || report.verdict === 'uncertain') {
      pruneCache(verificationCache);
      verificationCache.set(cacheKey, { expiresAt: Date.now() + VERIFY_CACHE_TTL_MS, report });
    }
    return { finalText, report };
  } catch {
    // Graceful degradation: never break the user's answer if the verifier times out or hits quota
    return {
      finalText: params.draftText,
      report: {
        ran: false,
        verdict: 'skipped',
        confidence: sourcesChecked >= 2 ? 'medium' : 'low',
        claimsChecked: 0,
        sourcesChecked,
        sourcesReachable,
        officialSources,
        independentSources,
        issuesFound: [],
        contradictions: [],
        durationMs: Date.now() - start,
      },
    };
  }
}
