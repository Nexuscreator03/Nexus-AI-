export type IntelligenceLevel = 1 | 2 | 3 | 4;

export type ProblemDomain =
  | 'casual'
  | 'general'
  | 'math'
  | 'science'
  | 'programming'
  | 'analysis'
  | 'research'
  | 'multidisciplinary';

export type UniversalKnowledgeDomain =
  | 'anime_manga'
  | 'movies_tv'
  | 'games'
  | 'science_academic'
  | 'tech_dev'
  | 'sports'
  | 'finance_economy'
  | 'news_current'
  | 'history_geo'
  | 'entities_culture'
  | 'general';

export type DataVolatility = 'static' | 'low' | 'medium' | 'high' | 'realtime';
export type TemporalScope = 'past' | 'present' | 'future' | 'mixed' | 'timeless';
export type FreshnessCategory =
  | 'ratings'
  | 'releases'
  | 'news'
  | 'prices'
  | 'finance'
  | 'sports'
  | 'weather'
  | 'geo'
  | 'version_or_tech'
  | 'office_or_status'
  | 'general_fresh'
  | 'timeless';

export interface FreshnessAnalysis {
  needsSearch: boolean;
  volatility: DataVolatility;
  temporalScope: TemporalScope;
  category: FreshnessCategory;
  preferOfficialSources: boolean;
  contradictionCheck: boolean;
  referencedYears: number[];
  reasons: string[];
}

export interface IntelligenceClassification {
  level: IntelligenceLevel;
  label: string;
  domain: ProblemDomain;
  needsVerification: boolean;
  shouldAvoidSearch: boolean;
  explicitXHigh: boolean;
  freshness: FreshnessAnalysis;
  signals: string[];
}

export interface MathToolResult {
  kind: 'expression' | 'quadratic' | 'linear' | 'statistics';
  inputLabel: string;
  resultText: string;
  details?: string;
}

export interface EvalCase {
  id: string;
  category:
    | 'Raciocínio lógico'
    | 'Precisão científica'
    | 'Matemática'
    | 'Programação'
    | 'Interpretação'
    | 'Conhecimento geral'
    | 'Resolução de problemas inéditos'
    | 'Reconhecimento de incertezas';
  level: IntelligenceLevel;
  prompt: string;
  check: (answer: string) => boolean;
  expectedSummary: string;
}

export interface EvalCategoryScore {
  category: string;
  passed: number;
  total: number;
  accuracyPct: number;
  avgLatencyMs: number;
}

export interface EvalRunSummary {
  version: string;
  timestamp: string;
  overallPassed: number;
  overallTotal: number;
  overallAccuracyPct: number;
  avgLatencyMs: number;
  categories: EvalCategoryScore[];
  results: Array<{
    id: string;
    category: string;
    level: IntelligenceLevel;
    model: string;
    passed: boolean;
    latencyMs: number;
    expectedSummary: string;
    sampleAnswer: string;
  }>;
}

// ============================================================
// 1. 4-LEVEL ADAPTIVE INTELLIGENCE CLASSIFIER
// ============================================================

const LEVEL_LABELS: Record<IntelligenceLevel, string> = {
  1: 'Simples',
  2: 'Intermediário',
  3: 'Avançado',
  4: 'Extremo',
};

export function analyzeFreshnessAndTemporalIntent(
  query: string,
  options: { referenceDate?: Date; useSearch?: boolean } = {}
): FreshnessAnalysis {
  const raw = String(query || '').trim();
  const refDate = options.referenceDate || new Date();
  const currentYear = refDate.getFullYear();

  // Personal memory recall ("meu projeto atual", "o que eu te falei", "qual meu nome") should NOT hit the web
  const isPersonalMemoryRecall =
    /\b(?:meu\s+projeto(?:\s+atual)?|meus\s+projetos|meu\s+nome|minha\s+cidade|o\s+que\s+(?:eu\s+)?(?:te\s+)?(?:falei|disse|contei|pedi)|voc[eê]\s+lembra|na\s+nossa\s+conversa|conversa\s+anterior)\b/i.test(
      raw
    ) &&
    !/\b(pesquis|internet|google|not[ií]cia|pre[çc]o|cota[çc][aã]o|clima)\b/i.test(raw);

  const normEarly = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[!?.,:;~"'()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Pure greetings, farewells, laughs, acknowledgements and pure joke requests NEVER hit web search
  const isPureGreetingOrReaction =
    raw.length <= 72 &&
    !/https?:\/\/\S+/i.test(raw) &&
    !/\b(noticia|noticias|clima|tempo|previsao|preco|dolar|bitcoin|placar|jogo|pesquis|busqu|procur)\b/i.test(normEarly) &&
    (/^(?:oi+|ola+|e\s+ai+|eae+|opa+|opaa+|salve+|boa+|fala+|coe+|qual\s+foi|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|tudo\s+bom|tudo\s+certo|td\s+bem|como\s+vai|como\s+voce\s+(?:esta|ta)|como\s+vc\s+ta|beleza|blz+|suave+|de\s+boa|sussa|firmeza|tranquilo|show|top+|massa|legal|valeu+|vlw+|obrigad[oa]|brigad[oa]|tmj+|tamo\s+junto|tchau+|flw+|falou+|ate\s+(?:mais|logo)|ok+|okay|certo|fechou|bora+|partiu|sim|nao|k{2,}|(?:ha){2,}|(?:he){2,}|(?:rs){2,}|(?:ka){2,}|(?:hue){2,}|(?:hua){2,}|ashua\w*|slk+|mds+|eita+|vish+|vixe+|caraca+)(?:\s+(?:mano+|maninho|vei+|vey+|parca+|chapa|amigo|amiga|bro+|irmao+|nexus|ai|ia|tu|comigo|aqui|hoje|agora|demais|mesmo|tudo\s+bem|tudo\s+certo|suave|blz|tmj|flw|de\s+boa|k{2,}|(?:ha){2,}|(?:rs){2,}))*$/i.test(
      normEarly
    ) ||
      /^[\p{Extended_Pictographic}\s]+$/u.test(raw));

  const isPureJokeRequest =
    raw.length <= 90 &&
    /\b(conta|conte|fala|fale|manda|mande|faz|faca|me\s+da|quero)\s+(?:uma\s+|um\s+)?(?:piada|piadinha|trocadilho|charada|meme|cantada|historia\s+engracada)\b/i.test(
      normEarly
    ) &&
    !/\b(pesquis|internet|google|noticia|atual|202\d)\b/i.test(normEarly);

  if (!raw || isPersonalMemoryRecall || isPureGreetingOrReaction || isPureJokeRequest) {
    return {
      needsSearch: false,
      volatility: 'static',
      temporalScope: 'timeless',
      category: 'timeless',
      preferOfficialSources: false,
      contradictionCheck: false,
      referencedYears: [],
      reasons: [],
    };
  }

  const norm = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const reasons: string[] = [];
  const referencedYears = Array.from(
    new Set((raw.match(/\b(19\d{2}|20\d{2})\b/g) || []).map((y) => Number(y)))
  ).filter((y) => y >= 1990 && y <= currentYear + 10);

  const hasUrl = /https?:\/\/\S+/i.test(raw);
  const explicitSearch = /\b(pesquis[ae]r?|busqu[ae]r?|procur[ae]r?|investigu[ae]|na\s+internet|no\s+google|nas\s+redes\s+sociais|verifique\s+online|confir[ae]\s+online|fontes?\s+atuai?s?)\b/i.test(
    norm
  );
  const hasRatings = /\b(rotten\s*tomatoes|tomatometer|popcornmeter|metacritic|imdb|letterboxd|myanimelist|\bmal\b|anilist|critica\s+especializada|nota\s+(?:e\s+|atual|dele|dela|disso|do\s+filme|da\s+serie|do\s+anime|do\s+manga|do\s+jogo|no\s+rotten|no\s+imdb|no\s+metacritic|no\s+mal|no\s+myanimelist)|qual\s+(?:[eé]\s+)?a\s+nota\b|avaliacao\s+(?:atual|dos\s+criticos|do\s+publico)|onde\s+assistir|em\s+qual\s+streaming|bilheteria|box\s*office|oscar|emmy|grammy|indicad[oa]s?\s+ao)\b/i.test(
    norm
  );
  const hasReleases = /\b(estrei[ae]|estreou|estreiam|estreando|lancamento|lancamentos|lancou|lancado|lancada|ja\s+lancou|ja\s+saiu|ja\s+estreou|vai\s+sair|vai\s+lancar|quando\s+(?:estreia|lanca|sai|chega|sera\s+lancad[oa]|vai\s+lancar|vai\s+sair)|data\s+(?:oficial\s+|confirmada\s+)?de\s+(?:estreia|lancamento)|previsao\s+de\s+lancamento|adiad[oa]|nova\s+temporada|proximo\s+episodio|temporada\s+\d|trailer\s+oficial|chega\s+(?:aos\s+cinemas|no\s+brasil|na\s+netflix|na\s+hbo|no\s+prime|no\s+disney|no\s+streaming)|catalogo\s+atual|em\s+cartaz|filmagens|filmando|em\s+producao|pre[\s-]?producao|pos[\s-]?producao|estagio\s+atual|cena\s+pos[\s-]?creditos)\b/i.test(
    norm
  );
  const hasNews = /\b(noticias?|manchetes?|ultimas\s+novidades|novidades\s+(?:mais\s+)?recentes?|o\s+que\s+ha\s+de\s+novo|acontecendo|aconteceu|rolando|hoje\s+em\s+dia|nesta\s+semana|esta\s+semana|neste\s+mes|esse\s+mes|ontem|anteontem|recentemente|ultimamente|(?:artigos?|estudos?|pesquisas?|papers?|descobertas?|achados?)\s+(?:cientific[oa]s?\s+)?(?:mais\s+)?recentes?|trending|em\s+alta|viral|polemica|breaking|ao\s+vivo|tempo\s+real)\b/i.test(
    norm
  );
  const hasPrices = /\b(quanto\s+custa|preco|precos|valor\s+(?:atual|medio|de)|quanto\s+(?:ta|esta|sai|vale)|onde\s+comprar|promocao|oferta|salario\s+minimo|gasolina|etanol|aluguel\s+medio|tabela\s+fipe|passagem\s+aerea|plano\s+mais\s+barato|mensalidade|assinatura\s+custa)\b/i.test(
    norm
  );
  const hasFinance = /\b(cotacao|dolar|usd|euro|eur|libra|gbp|bitcoin|btc|ethereum|eth|solana|cripto|crypto|ibovespa|bvsp|b3|bolsa\s+de\s+valores|acoes?\s+d[ao]|selic|ipca|inflacao|cdi|taxa\s+de\s+juros|cambio|nasdaq|s&p\s*500)\b/i.test(
    norm
  );
  const hasSports = /\b(placar|resultado\s+do\s+jogo|jogos?\s+de\s+hoje|partida|gols?|rodada|campeao\s+(?:atual|de)|campeonato|tabela\s+d[ao]|classificacao|brasileirao|libertadores|champions\s+league|formula\s*1|\bf1\b|ufc|nba|nfl|copa\s+do\s+mundo|olimpiadas|quem\s+ganhou|quem\s+venceu|escalacao|transferencia|contratacao)\b/i.test(
    norm
  );
  const hasWeather = /\b(previsao\s+do\s+tempo|como\s+esta\s+o\s+tempo|clima|temperatura|vai\s+chover|umidade|calor\s+hoje|frio\s+hoje|weather|tempestade)\b/i.test(
    norm
  );
  const hasGeo = /\b(coordenadas|onde\s+fica|distancia\s+entre|rota\s+para|minha\s+localizacao|onde\s+estou|perto\s+de\s+mim|endereco\s+de)\b/i.test(
    norm
  );
  const hasVersionOrTech = /\b(versao\s+(?:atual|mais\s+recente|nova|ultima)|ultima\s+atualizacao|changelog|patch\s*notes?|release\s+notes?|novo\s+patch|ultimo\s+patch|atualizacao\s+(?:recente|nova|atual)|novo\s+modelo|modelo\s+mais\s+recente|ja\s+foi\s+atualizad[oa]|atualizacao\s+d[eoa]|status\s+(?:atual|do\s+servidor)|fora\s+do\s+ar|esta\s+caindo)\b/i.test(
    norm
  );
  const hasOfficeOrStatus = /\b(atual\s+(?:presidente|prefeito|governador|papa|ceo|diretor|tecnico|treinador|campeao|lider|ministro|senador|dono)|quem\s+e\s+o\s+(?:atual|novo)\s+|ainda\s+(?:esta\s+vivo|existe|funciona|joga|namora|casad[oa]|no\s+cargo|na\s+empresa|esta\s+em\s+exibicao|em\s+lancamento|esta\s+saindo)|status\s+atual|estagio\s+atual|ja\s+foi\s+renova|renovad[oa]\s+para|cancelad[oa]|morreu|faleceu|foi\s+demitid[oa]|se\s+aposentou|renunciou|eleicoes)\b/i.test(
    norm
  );
  const hasTemporalAnchorWords = /\b(hoje|agora|atual|atualmente|recente|recentes|ultimo|ultima|ultimos|ultimas|novo|nova|novos|novas|nessa\s+semana|neste\s+ano|esse\s+ano|ano\s+passado|proximo\s+ano|ja\s+(?:aconteceu|saiu|lancou|comecou|terminou|passou)|ainda\s+(?:vai|nao\s+saiu|nao\s+lancou|esta)|em\s+breve|sera\s+que\s+ja)\b/i.test(
    norm
  );
  const hasSocial = /\b(instagram|tiktok|youtube|twitter|x\.com|bluesky|reddit|linkedin|facebook|threads|twitch|mastodon|hacker\s*news|redes?\s+sociais?)\b/i.test(
    norm
  );

  const hasCurrentOrRecentOrFutureYear = referencedYears.some((y) => y >= currentYear - 1);
  const hasOnlyOldHistoricalYear =
    referencedYears.length > 0 && referencedYears.every((y) => y <= currentYear - 3);
  const hasPastYear = referencedYears.some((y) => y < currentYear);
  const hasFutureYear = referencedYears.some((y) => y > currentYear);

  // Temporal scope detection
  const pastCue = /\b(ja\s+(?:aconteceu|saiu|lancou|estreou|passou|terminou|foi\s+lancad[oa])|aconteceu|estreou|lancou|foi\s+lancad[oa]|ontem|anteontem|ano\s+passado|semana\s+passada|mes\s+passado|quem\s+ganhou|quem\s+venceu|resultado|morreu|faleceu|foi\s+demitid[oa])\b/i.test(
    norm
  ) || hasPastYear;
  const futureCue = /\b(vai\s+(?:acontecer|sair|lancar|estrear|chegar|comecar|ter|rolar)|quando\s+(?:vai|sera|estreia|lanca|sai|chega|comeca|acontece|e\s+o\s+proximo|e\s+a\s+proxima)|proximo|proxima|proximos|proximas|em\s+breve|ainda\s+vai|previsao\s+de|data\s+d[eo]\s+(?:estreia|lancamento)|agendad[oa]|previst[oa])\b/i.test(
    norm
  ) || hasFutureYear;
  const presentCue = /\b(hoje|agora|atual|atualmente|ao\s+vivo|tempo\s+real|nota\s+atual|preco|quanto\s+custa|cotacao|clima|tempo|placar|neste\s+momento|em\s+cartaz|ainda\s+esta)\b/i.test(
    norm
  ) || referencedYears.includes(currentYear);

  let temporalScope: TemporalScope = 'timeless';
  const scopeCount = [pastCue, presentCue, futureCue].filter(Boolean).length;
  if (scopeCount >= 2 || (pastCue && futureCue)) {
    temporalScope = 'mixed';
  } else if (futureCue) {
    temporalScope = 'future';
  } else if (presentCue) {
    temporalScope = 'present';
  } else if (pastCue) {
    temporalScope = 'past';
  }

  // Category & volatility
  let category: FreshnessCategory = 'timeless';
  let volatility: DataVolatility = 'static';
  let preferOfficialSources = false;
  let contradictionCheck = false;

  if (hasWeather) {
    category = 'weather';
    volatility = 'realtime';
    reasons.push('weather');
  } else if (hasFinance) {
    category = 'finance';
    volatility = 'realtime';
    preferOfficialSources = true;
    contradictionCheck = true;
    reasons.push('finance');
  } else if (hasSports) {
    category = 'sports';
    volatility = 'realtime';
    contradictionCheck = true;
    reasons.push('sports');
  } else if (hasRatings) {
    category = 'ratings';
    volatility = 'high';
    preferOfficialSources = true;
    contradictionCheck = true;
    reasons.push('ratings');
  } else if (hasPrices) {
    category = 'prices';
    volatility = 'high';
    preferOfficialSources = true;
    contradictionCheck = true;
    reasons.push('prices');
  } else if (hasReleases) {
    category = 'releases';
    volatility = 'medium';
    preferOfficialSources = true;
    contradictionCheck = true;
    reasons.push('releases');
  } else if (
    hasNews ||
    (/\b(hoje|agora|ontem)\b/i.test(norm) &&
      !hasGeo &&
      /\b(acontec\w*|rolou|rolando|mundo|brasil|pais|governo|presidente|economia|mercado|jogo|partida|filme|serie|show|evento|eleic|chuv|tempo|clima|preco|valor|lanc\w*|novidad|saiu|abriu|fechou|morreu|faleceu|noticia|manchete|o\s+que\s+e|quais\s+sao)\b/i.test(
        norm
      ))
  ) {
    category = 'news';
    volatility = /\b(agora|ao\s+vivo|tempo\s+real)\b/i.test(norm) ? 'realtime' : 'high';
    preferOfficialSources = true;
    contradictionCheck = true;
    reasons.push('news');
  } else if (hasVersionOrTech) {
    category = 'version_or_tech';
    volatility = 'medium';
    preferOfficialSources = true;
    reasons.push('version_or_tech');
  } else if (hasOfficeOrStatus) {
    category = 'office_or_status';
    volatility = 'medium';
    preferOfficialSources = true;
    contradictionCheck = true;
    reasons.push('office_or_status');
  } else if (hasGeo) {
    category = 'geo';
    volatility = 'low';
    reasons.push('geo');
  } else if (hasUrl || explicitSearch || hasSocial || (hasCurrentOrRecentOrFutureYear && !hasOnlyOldHistoricalYear)) {
    category = 'general_fresh';
    volatility = hasSocial || /\b(agora|hoje)\b/i.test(norm) ? 'high' : 'medium';
    contradictionCheck = hasCurrentOrRecentOrFutureYear;
    reasons.push(hasUrl ? 'url' : explicitSearch ? 'explicit_search' : hasSocial ? 'social' : 'recent_or_future_year');
  } else if (
    hasTemporalAnchorWords &&
    /\b(atualmente|recentemente|ultimamente|neste\s+ano|esse\s+ano|nessa\s+semana|ano\s+passado|proximo\s+ano|ja\s+(?:aconteceu|saiu|lancou|comecou|terminou|passou)|ainda\s+(?:vai|nao\s+saiu|nao\s+lancou|esta)|em\s+breve|sera\s+que\s+ja|mais\s+recente|versao\s+atual|nova\s+versao|novo\s+lancamento|novos\s+lancamentos)\b/i.test(
      norm
    )
  ) {
    category = 'general_fresh';
    volatility = 'medium';
    reasons.push('temporal_word');
  }

  // Avoid unnecessary searches for pure timeless general knowledge (even if user asks "qual é a capital...")
  const isPureTimelessQuestion =
    category === 'timeless' &&
    !hasUrl &&
    !explicitSearch &&
    !hasCurrentOrRecentOrFutureYear;

  // Special guard: historical past questions like "Quem ganhou a Copa de 1994?" or "Em que ano caiu o Muro de Berlim?" stay static/low
  const isHistoricalFixedFact =
    hasOnlyOldHistoricalYear &&
    !hasRatings &&
    !hasPrices &&
    !hasVersionOrTech &&
    !hasOfficeOrStatus &&
    !explicitSearch &&
    !hasUrl;

  if (isHistoricalFixedFact) {
    volatility = 'low';
    contradictionCheck = false;
  }

  const needsSearch =
    !isPureTimelessQuestion &&
    !isHistoricalFixedFact &&
    (category !== 'timeless' ||
      Boolean(
        options.useSearch &&
          /\b(quem\s+(?:ganhou|venceu|assumiu|lidera)|o\s+que\s+aconteceu|novidades|atualizacao|lancamento|bilheteria|placar|cotacao|preco|valor\s+atual)\b/i.test(
            norm
          )
      ));

  return {
    needsSearch,
    volatility,
    temporalScope,
    category,
    preferOfficialSources,
    contradictionCheck,
    referencedYears,
    reasons,
  };
}

export function getSearchCacheTtlMs(analysis: FreshnessAnalysis): number {
  switch (analysis.volatility) {
    case 'realtime':
      return 90_000; // 90s fresh (stale-while-revalidate refreshes silently in background)
    case 'high':
      return 180_000; // 3 min fresh for daily news, prices, ratings, stocks
    case 'medium':
      return 1_200_000; // 20 min fresh for releases, software versions, officeholders
    case 'low':
      return 21_600_000; // 6 hours fresh for evergreen facts, concepts, history, recipes
    default:
      return 300_000;
  }
}

export function getSearchCacheStaleWindowMs(analysis: FreshnessAnalysis): number {
  switch (analysis.volatility) {
    case 'realtime':
      return 240_000; // serve stale up to 4m while refreshing in background
    case 'high':
      return 600_000; // serve stale up to 10m while refreshing in background
    case 'medium':
      return 7_200_000; // 2h SWR
    case 'low':
      return 86_400_000; // 24h SWR
    default:
      return 900_000;
  }
}

/**
 * Zero-latency universal knowledge domain classifier used ONLY to route specialized
 * free APIs in parallel when search is already needed (never triggers search by itself).
 */
export function detectUniversalDomains(query: string): UniversalKnowledgeDomain[] {
  const norm = String(query || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!norm) return ['general'];

  const domains: UniversalKnowledgeDomain[] = [];

  if (
    /\b(anime|animes|manga|mangas|light\s+novel|shonen|seinen|isekai|otaku|crunchyroll|myanimelist|anilist|studio\s+ghibli|mappa|ufotable|toei|episodio|episodios|capitulo|capitulos|ova|dublado|legendado|temporada\s+do\s+anime|one\s+piece|naruto|bleach|dragon\s+ball|jujutsu|frieren|dandadan|solo\s+leveling|attack\s+on\s+titan|shingeki|demon\s+slayer|kimetsu|chainsaw\s+man|my\s+hero|boku\s+no\s+hero|hunter\s+x\s+hunter|death\s+note|fullmetal|vinland\s+saga|blue\s+lock|kaiju|spy\s+x\s+family|sakamoto|bocchi|mob\s+psycho|jojo|berserk|vagabond|tokyo\s+ghoul|steins\s*gate|evangelion|code\s+geass)\b/i.test(
      norm
    )
  ) {
    domains.push('anime_manga');
  }

  if (
    /\b(filme|filmes|serie|series|cinema|cinemas|estreia|estreou|bilheteria|box\s*office|oscar|emmy|golden\s+globe|rotten\s*tomatoes|metacritic|imdb|letterboxd|netflix|hbo|max|prime\s+video|disney\s*\+|apple\s+tv|paramount|elenco|diretor|diretora|temporada|temporadas|episodio|trailer|sinopse|novela|documentario|showrunner|spin[\s-]?off|sequencia|prequela|filmagens|filmando|pre[\s-]?producao|pos[\s-]?producao|em\s+cartaz|cena\s+pos[\s-]?creditos|avengers|vingadores|doomsday|secret\s+wars|marvel|mcu|dc\s+studios|batman|superman|spider[\s-]?man|homem[\s-]?aranha|star\s+wars|jumanji|avatar|dune|duna|lord\s+of\s+the\s+rings|senhor\s+dos\s+aneis|stranger\s+things|severance|the\s+boys|house\s+of\s+the\s+dragon|squid\s+game|round\s+6|jurassic|deadpool|wolverine|mission\s+impossible|missao\s+impossivel|shrek|toy\s+story|frozen|gladiator|gladiador)\b/i.test(
      norm
    )
  ) {
    domains.push('movies_tv');
  }

  if (
    /\b(jogo|jogos|game|games|gamer|steam|playstation|ps4|ps5|xbox|nintendo|switch|epic\s+games|patch|patch\s*notes?|nerf|buff|dlc|expansao|remake|remaster|goty|metacritic|atualizacao\s+do\s+jogo|nova\s+season|passe\s+de\s+batalha|fps|rpg|mmorpg|roguelike|souls[\s-]?like|esports|cblol|major|valorant|league\s+of\s+legends|\blol\b|cs2|counter[\s-]?strike|fortnite|minecraft|roblox|gta|grand\s+theft|elden\s+ring|zelda|god\s+of\s+war|hollow\s+knight|silksong|cyberpunk|witcher|baldur|resident\s+evil|final\s+fantasy|persona|monster\s+hunter|call\s+of\s+duty|ea\s+fc|fifa|baldurs\s+gate|starfield|genshin|honkai|wuthering|helldivers|black\s+myth|wukong|palworld|terrar|stardew|terraria|overwatch|apex\s+legends|dota|half[\s-]?life|portal|the\s+last\s+of\s+us|bloodborne|sekiro|red\s+dead|assassins?\s+creed|mario|pokemon|sonic|halo|diablo|world\s+of\s+warcraft|starcraft|doom|metal\s+gear|silent\s+hill|street\s+fighter|tekken|mortal\s+kombat|bioshock|mass\s+effect|skyrim|fallout|subnautica|hades|celeste|cuphead|undertale|warframe|destiny|valve)\b/i.test(
      norm
    )
  ) {
    domains.push('games');
  }

  if (
    /\b(artigo|artigos|estudo|estudos|paper|papers|pesquisa\s+cientifica|publicacao|doi|arxiv|pubmed|nature|science|evidencia|meta[\s-]?analise|revisao\s+sistematica|fisica|quimica|biologia|astronomia|astrofisica|nasa|esa|spacex|starship|artemis|james\s+webb|jwst|telescopio|galaxia|exoplaneta|k2[\s-]?18b|foguete|buraco\s+negro|genetica|vacina|remedio|cancer|neurociencia|quantica|fusao\s+nuclear|supercondutor|energia\s+escura|materia\s+escura|engenharia|matematica|bateria\s+de\s+estado\s+solido|clima\s+global|mudanca\s+climatica|descoberta|descobertas|cientista|cientistas|laboratorio|experimento)\b/i.test(
      norm
    )
  ) {
    domains.push('science_academic');
  }

  if (
    /\b(software|biblioteca|framework|linguagem|github|open[\s-]?source|api|sdk|llm|modelo\s+de\s+ia|inteligencia\s+artificial|openai|anthropic|gemini|claude|gpt|llama|deepseek|mistral|nvidia|amd|intel|qualcomm|apple|iphone|android|samsung|galaxy|windows|linux|macos|chrome|react|nextjs|node\.?js|python|typescript|rust|docker|kubernetes|versao|changelog|release\s+notes?|benchmark|seguranca\s+cibernetica|vulnerabilidade|cve)\b/i.test(
      norm
    )
  ) {
    domains.push('tech_dev');
  }

  if (
    /\b(futebol|esporte|esportes|placar|jogo\s+de\s+hoje|jogos\s+de\s+hoje|rodada|brasileirao|libertadores|sul[\s-]?americana|copa\s+do\s+brasil|champions\s+league|premier\s+league|la\s+liga|serie\s+a|nba|nfl|mlb|nhl|ufc|mma|boxe|formula\s*1|\bf1\b|motogp|tenis|volei|olimpiadas|copa\s+do\s+mundo|selecao|flamengo|palmeiras|corinthians|sao\s+paulo|santos|gremio|internacional|cruzeiro|atletico|botafogo|vasco|fluminense|bahia|fortaleza|real\s+madrid|barcelona|manchester|liverpool|psg|artilheiro|escalacao|transferencia|contratacao|tecnico|treinador)\b/i.test(
      norm
    )
  ) {
    domains.push('sports');
  }

  if (
    /\b(dolar|usd|euro|eur|libra|gbp|iene|jpy|peso|cambio|cotacao|bitcoin|btc|ethereum|eth|solana|cripto|crypto|ibovespa|b3|bolsa|acao|acoes|dividendo|selic|cdi|ipca|inflacao|pib|juros|economia|banco\s+central|copom|fed|mercado\s+financeiro|fii|tesouro\s+direto|salario\s+minimo)\b/i.test(
      norm
    )
  ) {
    domains.push('finance_economy');
  }

  if (
    /\b(noticia|noticias|manchete|manchetes|governo|presidente|ministro|senado|camara|stf|eleicao|eleicoes|politica|guerra|geopolitica|onu|ue|eua|china|russia|ucrania|israel|oriente\s+medio|brasil|mundo|ultimas|aconteceu|acontecendo)\b/i.test(
      norm
    )
  ) {
    domains.push('news_current');
  }

  if (
    /\b(historia|historico|imperio|revolucao|seculo|guerra\s+mundial|antiguidade|idade\s+media|renascimento|geografia|capital|pais|continente|populacao|territorio|rio|montanha|oceano|fronteira|cultura|mitologia|educacao|enem|vestibular)\b/i.test(
      norm
    )
  ) {
    domains.push('history_geo');
  }

  if (
    /\b(quem\s+(?:e|foi|fundou|criou|dirigiu)|biografia|empresa|companhia|fundador|fundadora|ceo|patrimonio|fortuna|ator|atriz|cantor|cantora|diretor|autor|autora|escritor|youtuber|streamer|influencer|marca|studio|estudio)\b/i.test(
      norm
    )
  ) {
    domains.push('entities_culture');
  }

  return domains.length > 0 ? domains : ['general'];
}

/**
 * Strips Portuguese question wrappers so specialized entity APIs (Jikan/MAL, TVmaze, iTunes, Steam, Wikidata)
 * receive the crisp title/entity name (e.g. "Frieren", "Severance", "Elden Ring").
 */
export function extractCleanEntityTitle(rawQuery: string): string {
  // Keep only the first sentence/question clause when followed by metadata sub-clauses (e.g. "Avengers: Doomsday? Filmagens, lançamento...")
  let clean = String(rawQuery || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[!?]+(?:\s+|$).*$/s, ' ')
    .replace(/[.,;"'()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip common trailing store/platform/time qualifiers first
  clean = clean
    .replace(
      /\s+(?:na\s+steam|no\s+rotten\s*tomatoes?|no\s+imdb|no\s+metacritic|no\s+myanimelist|no\s+mal|no\s+anilist|na\s+crunchyroll|na\s+netflix|no\s+disney\s*\+|na\s+hbo|no\s+max|no\s+prime\s+video|no\s+ps5|no\s+xbox|no\s+switch|no\s+pc|no\s+brasil|em\s+20\d{2}|hoje|agora|atual|atualmente|oficial|mais\s+recente|recentes?|por\s+favor|pfv)$/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();

  // Fast anchor extraction for well-formed PT-BR entity/topic phrases
  const anchorMatch = clean.match(
    /(?:(?:sobre|est[aá]gio\s+atual\s+d[eoa]|status\s+atual\s+d[eoa]|situa[çc][aã]o\s+atual\s+d[eoa]|do\s+anime|da\s+s[eé]rie|do\s+mang[aá]|do\s+filme|do\s+jogo|do\s+game|a\s+s[eé]rie|o\s+anime|o\s+mang[aá]|o\s+filme|o\s+jogo|o\s+game|lan[çc]amento\s+d[eoa]|novidades?\s+d[eoa]|patch\s+(?:notes?\s+)?d[eoa]|atualiza[çc][aã]o\s+d[eoa]|not[ií]cias?\s+d[eoa]|fundou\s+(?:a|o)?|criou\s+(?:a|o)?|dirigiu\s+(?:a|o)?)\s+)([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9\s:'\-+&.]*)$/i
  );
  if (anchorMatch?.[1] && anchorMatch[1].trim().length >= 2) {
    clean = anchorMatch[1].trim();
  }

  // Strip remaining leading question/meta words iteratively
  const leadPrefixes = [
    /^(?:oi+|ol[aá]+|opa+|eae+|e\s+a[ií]+|fala+|salve+|gearon|nexus|por\s+favor|pfv)[\s,]+/i,
    /^(?:me\s+(?:diz|diga|fala|fale|conta|conte|explica|explique|mostra|mostre)|pode\s+(?:me\s+)?(?:dizer|falar|pesquisar|buscar|verificar|ver)|quero\s+saber|pesquis[ae]r?|busqu[ae]r?|procur[ae]r?|verifiq[ue]|j[aá]\s+saiu|saiu)\s+/i,
    /^(?:qual|quais|quanto|quando|onde|quem|como|o\s+que)\s+/i,
    /^(?:[eé]|s[aã]o|foi|custa|t[aá]|est[aá]|vale|estreia|lan[çc]a|sai|chega|assistir|ver|comprar|jogar|existem?|existe|fundou|criou|dirigiu|fez)\s+/i,
    /^(?:nota|notas|avalia[çc][aã]o|avalia[çc][oõ]es|review|score|ranking|status|est[aá]gio|situa[çc][aã]o|sinopse|data|oficial|confirmad[ao]|pre[çc]o|valor|atualiza[çc][aã]o|patch|patch\s*notes?|pr[oó]xima|nova|novo|novos|novas|[uú]ltima|[uú]ltimo|[uú]ltimas|[uú]ltimos|temporada|epis[oó]dios?|cap[ií]tulos?|bilheteria|lan[çc]amento|estreia|novidades?|not[ií]cias?|informa[çc][oõ]es?|detalhes?|resumo|dados?|artigos?|estudos?|pesquisas?|papers?|cient[ií]fic[oa]s?|recente|recentes|atual|atuais|oficiais?)\s+/i,
    /^(?:anime|mang[aá]|filme|s[eé]rie|jogo|game|chamado|intitulado)\s+/i,
    /^(?:e|ou|o|a|os|as|um|uma|d[eoa]s?|sobre|no|na|nos|nas|em|para|por)\s+/i,
  ];
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const re of leadPrefixes) {
      const next = clean.replace(re, '').trim();
      if (next && next !== clean) {
        clean = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // Strip trailing noise again if exposed by anchor extraction
  clean = clean
    .replace(
      /\s+(?:na\s+steam|no\s+rotten\s*tomatoes?|no\s+imdb|no\s+metacritic|no\s+myanimelist|no\s+mal|no\s+anilist|na\s+crunchyroll|na\s+netflix|no\s+disney\s*\+|na\s+hbo|no\s+max|no\s+prime\s+video|no\s+ps5|no\s+xbox|no\s+switch|no\s+pc|no\s+brasil|em\s+20\d{2}|hoje|agora|atual|atualmente|oficial|mais\s+recente|recentes?|por\s+favor|pfv)$/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();

  // Cap at 6 words so external search APIs stay sharp
  const words = clean.split(' ').filter(Boolean);
  return words.slice(0, 6).join(' ');
}

export function classifyIntelligenceLevel(
  query: string,
  options: {
    isCasualSimple?: boolean;
    persona?: string;
    hasNonAudioMedia?: boolean;
    useSearch?: boolean;
    referenceDate?: Date;
    precomputedFreshness?: FreshnessAnalysis;
    conversationLane?: 'technical' | 'research' | 'casual' | 'general';
  } = {}
): IntelligenceClassification {
  const raw = String(query || '').trim();
  const lower = raw.toLowerCase();
  const signals: string[] = [];
  const freshness =
    options.precomputedFreshness ||
    analyzeFreshnessAndTemporalIntent(raw, {
      referenceDate: options.referenceDate,
      useSearch: options.useSearch,
    });

  if (!raw || (options.isCasualSimple && !freshness.needsSearch)) {
    return {
      level: 1,
      label: LEVEL_LABELS[1],
      domain: 'casual',
      needsVerification: false,
      shouldAvoidSearch: true,
      explicitXHigh: false,
      freshness: { ...freshness, needsSearch: false },
      signals: ['casual_or_empty'],
    };
  }

  // Detect domains
  const hasMath =
    /(?:\d\s*[+\-*/^%÷×]\s*\d|[=≈≠≤≥∑∫∂√π∞]|x\^2|x²|\b(?:equa[çc][aã]o|bhaskara|derivad[ao]|integral|matriz|determinante|autovalor|probabilidade|combinat[oó]ria|fatorial|logaritmo|seno|cosseno|tangente|teorema|m[oó]dulo|resto\s+da\s+divis[aã]o|primo|mmc|mdc|polin[oô]mio|vetores?|c[aá]lculo|porcentagem|juros\s+compostos|m[eé]dia|mediana|desvio\s+padr[aã]o|vari[aâ]ncia|estat[ií]stica)\b)/i.test(
      raw
    );
  const hasScience =
    /\b(?:f[ií]sica|qu[ií]mica|biologia|termodin[aâ]mica|entropia|relatividade|qu[aâ]ntic[ao]|mec[aâ]nica|eletromagnetismo|optica|[oó]ptica|cinem[aá]tica|gravita[çc][aã]o|f[oó]tons?|el[eé]trons?|estequiometria|molaridade|rea[çc][aã]o\s+qu[ií]mica|pH|ent[aá]lpia|gibbs|dna|rna|mitose|meiose|fotoss[ií]ntese|evolu[çc][aã]o|gen[eé]tica|astrof[ií]sica|buraco\s+negro|neuroci[eê]ncia|equa[çc][aã]o\s+de\s+schr[oö]dinger|maxwell|navier|euler|lagrangiana|hamiltoniana)\b/i.test(
      raw
    );
  const hasProgramming =
    /(?:```|\b(?:c[oó]digo|algoritmo|complexidade|big[\s-]?o|typescript|javascript|python|rust|java|c\+\+|sql|react|node\.?js|express|api|rest|graphql|docker|kubernetes|banco\s+de\s+dados|debug|bug|erro\s+no\s+c[oó]digo|refator|arquitetura|microsservi[çc]os|concorr[eê]ncia|async|await|promise|recurs[aã]o|estrutura\s+de\s+dados|[aá]rvore\s+bin[aá]ria|grafo|dijkstra|programa[çc][aã]o\s+din[aâ]mica|compilador|regex|fun[çc][aã]o|classe|interface|teste\s+unit[aá]rio|seguran[çc]a|performance|otimiza[çc][aã]o)\b)/i.test(
      raw
    );
  const hasLogicOrPuzzle =
    /\b(?:charada|enigma|paradoxo|silogismo|fal[aá]cia|contradi[çc][aã]o|demonstre|prove|prova\s+matem[aá]tica|passo\s+a\s+passo|dedu[çc][aã]o|hip[oó]tese|contraexemplo|in[eé]dit[ao]|quantos?\s+.*\s+se\s+|se\s+.*\s+ent[aã]o\s+.*\s+qual|mentem|diz(?:em)?\s+a\s+verdade|cavaleiros?\s+e\s+escravos?|torneira|reservat[oó]rio|velocidade\s+m[eé]dia|r[oó]tulos?\s+errados?|sem\s+olhar\s+dentro|como\s+descobrir\s+o\s+conte[uú]do|tr[eê]s\s+caixas|moeda\s+falsa|duas\s+portas|pesagens?|racioc[ií]nio\s+l[oó]gico)\b/i.test(
      raw
    );
  const hasAnalysisOrComparison =
    /\b(?:compar[ae]|diferen[çc]a\s+(?:pr[aá]tica\s+)?entre|pr[oó]s\s+e\s+contras|vantagens\s+e\s+desvantagens|trade[\s-]?offs?|quando\s+usar\s+cada|vale\s+a\s+pena|analis[ae]|explique|por\s+que|como\s+funciona|resum[ao]|estrat[eé]gia|plano\s+de|planej[ae]|avali[ae]|melhor\s+forma|alternativa|rag\b|fine[\s-]?tuning|contexto\s+longo|llm(?:s)?\b|embeddings?\b|transformers?\b)\b/i.test(
      raw
    );
  const hasTechnicalTradeoffComparison =
    /\b(?:diferen[çc]a\s+(?:pr[aá]tica\s+)?entre|quando\s+usar\s+cada|compar[ae]|trade[\s-]?offs?)\b/i.test(raw) &&
    /\b(?:rag\b|fine[\s-]?tuning|contexto\s+longo|llm(?:s)?\b|embeddings?\b|banco\s+vetorial|modelo(?:s)?\s+de\s+ia|arquitetura|cache|fila|nosql|sql|rest|graphql|docker|kubernetes)\b/i.test(
      raw
    );
  const hasSynthesisOrCausal =
    /\b(?:relacion[ae]|se\s+conect(?:ou|a|am)|conex[aã]o\s+entre|impacto\s+(?:de|da|do)|consequ[eê]ncia|causa\s+e\s+efeito|influ[eê]ncia\s+d[eoa]|por\s+tr[aá]s\s+d[eoa]|implica[çc][oõ]es|papel\s+d[eoa]|como\s+.*(?:influenci|afet|transform|ger|lev|provoc))\b/i.test(
      raw
    );
  const hasExtremeSignals =
    /\b(?:f[ií]sica\s+te[oó]rica|demonstra[çc][aã]o\s+formal|prova\s+rigorosa|teorema\s+de\s+|equa[çc][oõ]es\s+diferenciais|c[aá]lculo\s+variacional|transformada\s+de\s+(?:fourier|laplace)|espa[çc]o\s+de\s+hilbert|mec[aâ]nica\s+qu[aâ]ntica|relatividade\s+geral|otimiza[çc][aã]o\s+combinat[oó]ria|np[\s-]?completo|np[\s-]?hard|multidisciplinar|sistema\s+distribu[ií]do|arquitetura\s+completa|estudo\s+de\s+caso\s+complexo|an[aá]lise\s+(?:profunda|exaustiva|completa|rigorosa)|alta(?:mente)?\s+complex[ao]|verifique\s+se\s+.*contradiz)\b/i.test(
      raw
    );
  const hasLiveSearchSignals = freshness.needsSearch;

  // Determine primary domain
  const domainCount = [hasMath, hasScience, hasProgramming, hasLogicOrPuzzle].filter(Boolean).length;
  let domain: ProblemDomain = 'general';
  if (domainCount >= 2 && (raw.length >= 120 || hasExtremeSignals)) {
    domain = 'multidisciplinary';
  } else if (hasMath) {
    domain = 'math';
  } else if (hasScience) {
    domain = 'science';
  } else if (hasProgramming) {
    domain = 'programming';
  } else if (hasLiveSearchSignals) {
    domain = 'research';
  } else if (hasAnalysisOrComparison || hasLogicOrPuzzle || hasSynthesisOrCausal) {
    domain = 'analysis';
  }

  // Score complexity
  let score = 0;
  if (raw.length >= 120) {
    score += 1;
    signals.push('medium_length');
  }
  if (raw.length >= 280) {
    score += 1.5;
    signals.push('long_prompt');
  }
  if (raw.length >= 600) {
    score += 1;
    signals.push('very_long_prompt');
  }
  if (hasMath) {
    score += 1.6;
    signals.push('math');
  }
  if (hasScience) {
    score += 1.6;
    signals.push('science');
  }
  if (hasProgramming) {
    score += 1.6;
    signals.push('programming');
  }
  if (hasLogicOrPuzzle) {
    score += 1.8;
    signals.push('logic_puzzle');
  }
  if (hasAnalysisOrComparison) {
    score += 1.3;
    signals.push('analysis');
  }
  if (hasTechnicalTradeoffComparison) {
    score += 1.0;
    signals.push('tech_tradeoff_comparison');
  }
  if (hasSynthesisOrCausal) {
    score += 1.5;
    signals.push('synthesis_causal');
  }
  if (hasExtremeSignals) {
    score += 2.6;
    signals.push('extreme_cue');
  }
  if (options.hasNonAudioMedia) {
    score += 1.1;
    signals.push('media_attachment');
  }
  if (domainCount >= 2) {
    score += 1.2;
    signals.push('multi_domain');
  }
  if (options.persona === 'code' && (hasProgramming || hasMath || hasAnalysisOrComparison)) {
    score += 1.0;
    signals.push('dev_persona');
  }
  if (
    options.conversationLane === 'technical' &&
    raw.length >= 24 &&
    !hasExtremeSignals &&
    !/^(?:oi|ol[aá]|opa|valeu|obrigado|blz|tchau)\b/i.test(raw)
  ) {
    score += 1.1;
    signals.push('lane:technical');
  } else if (options.conversationLane === 'research' && freshness.needsSearch) {
    score += 0.4;
    signals.push('lane:research');
  }

  // Simple short definitions ("o que é X?", "quem foi X?", "capital do X?") stay Level 1 — ONLY when timeless
  const isSimpleFactOrDef =
    raw.length <= 75 &&
    !hasMath &&
    !hasProgramming &&
    !hasExtremeSignals &&
    !hasLogicOrPuzzle &&
    !freshness.needsSearch &&
    /^(?:o\s+que\s+(?:[eé]|s[aã]o|significa)|qual\s+(?:[eé]\s+a\s+capital|[eé]\s+o\s+significado)|quem\s+(?:foi|[eé])|defina|traduza|sin[oô]nimo\s+de|como\s+se\s+diz|quanto\s+tempo)\b/i.test(
      raw
    );

  // Auto-escalate to Level 3 when prompt involves doubt/conflicts, root-cause debugging, tradeoffs, or sizable code
  const needsAutoEscalation =
    /\b(?:por\s*que\s+n[aã]o\s+funciona|causa\s+raiz|depurar|debug(?:ar)?|stack\s*trace|exception|erro\s+(?:estranho|intermitente|cr[ií]tico)|otimiz(?:e|ar)\s+(?:o\s+|a\s+)?(?:c[oó]digo|algoritmo|banco|consulta|performance)|qual\s+[eé]\s+(?:melhor|mais\s+indicado)\s+entre|pr[oó]s\s+e\s+contras|trade[\s-]?offs?|contradiz|conflito\s+entre|fontes\s+divergem|n[aã]o\s+tenho\s+certeza|como\s+garantir)\b/i.test(
      raw
    ) || (hasProgramming && raw.length >= 220);

  // Map score to Level 1..4
  let level: IntelligenceLevel;
  if (isSimpleFactOrDef && !options.hasNonAudioMedia) {
    level = 1;
    signals.push('simple_definition');
  } else if (score >= 4.2 || hasExtremeSignals || (domainCount >= 2 && raw.length >= 260)) {
    level = 4;
  } else if (
    score >= 2.2 ||
    needsAutoEscalation ||
    (hasMath && raw.length >= 55) ||
    (hasProgramming && raw.length >= 80) ||
    (freshness.contradictionCheck && freshness.temporalScope === 'mixed')
  ) {
    level = 3;
    if (needsAutoEscalation) signals.push('auto_escalated');
  } else if (
    score >= 1.0 ||
    hasAnalysisOrComparison ||
    hasMath ||
    hasScience ||
    hasProgramming ||
    raw.length >= 65 ||
    freshness.needsSearch
  ) {
    level = 2;
  } else {
    level = 1;
  }

  // Respect explicit "pense a fundo" / extreme rigor cues
  const explicitXHigh =
    /\b(?:pense\s+a\s+fundo|racioc[ií]nio\s+m[aá]ximo|m[aá]xima\s+profundidade|prova\s+rigorosa|demonstra[çc][aã]o\s+formal)\b/i.test(
      raw
    );
  if (explicitXHigh && level < 4) {
    level = 4;
    signals.push('explicit_deep_reasoning');
  }

  if (freshness.needsSearch) {
    signals.push(`fresh:${freshness.category}:${freshness.temporalScope}`);
  }

  // Avoid pointless web searches on pure math, logic, algorithms, timeless definitions, or creative prompts
  const shouldAvoidSearch =
    !freshness.needsSearch &&
    (isSimpleFactOrDef ||
      hasMath ||
      hasLogicOrPuzzle ||
      (hasProgramming && !/\b(?:vers[aã]o\s+atual|lan[çc]amento|changelog|documenta[çc][aã]o\s+atual)\b/i.test(raw)));

  return {
    level,
    label: LEVEL_LABELS[level],
    domain,
    needsVerification: level >= 3 || hasMath || hasLogicOrPuzzle || freshness.contradictionCheck,
    shouldAvoidSearch:
      freshness.needsSearch
        ? false
        : shouldAvoidSearch && !options.useSearch
        ? true
        : shouldAvoidSearch && !/\b(?:pesquis|busqu|google|fontes|links)\b/i.test(lower),
    explicitXHigh,
    freshness,
    signals,
  };
}

// ============================================================
// 2. SAFE DETERMINISTIC MATH & DATA TOOL (NO eval / NO Function)
// ============================================================

function factorial(n: number): number {
  if (!Number.isFinite(n) || n < 0 || Math.floor(n) !== n || n > 170) return NaN;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

class SafeMathParser {
  private pos = 0;
  private depth = 0;
  private readonly maxDepth = 32;

  constructor(private readonly input: string) {}

  private skipWs() {
    while (this.pos < this.input.length && /\s/.test(this.input[this.pos])) {
      this.pos++;
    }
  }

  private peek(): string {
    this.skipWs();
    return this.input[this.pos] || '';
  }

  private consume(): string {
    this.skipWs();
    return this.input[this.pos++] || '';
  }

  public parse(): number {
    const val = this.parseExpression();
    this.skipWs();
    if (this.pos < this.input.length) {
      throw new Error(`Unexpected token at ${this.pos}`);
    }
    return val;
  }

  private parseExpression(): number {
    let left = this.parseTerm();
    while (true) {
      const op = this.peek();
      if (op === '+' || op === '-') {
        this.consume();
        const right = this.parseTerm();
        left = op === '+' ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  private parseTerm(): number {
    let left = this.parsePower();
    while (true) {
      const op = this.peek();
      if (op === '*' || op === '/' || op === '%') {
        this.consume();
        if (op === '%' && !/[0-9a-zA-Z(]/.test(this.peek())) {
          // Trailing percentage token e.g. 50% -> 0.5
          left = left / 100;
          continue;
        }
        const right = this.parsePower();
        if (op === '*') left *= right;
        else if (op === '/') left = right === 0 ? NaN : left / right;
        else left = right === 0 ? NaN : ((left % right) + right) % right;
      } else {
        break;
      }
    }
    return left;
  }

  private parsePower(): number {
    const base = this.parseUnary();
    if (this.peek() === '^') {
      this.consume();
      const exp = this.parsePower();
      return Math.pow(base, exp);
    }
    return base;
  }

  private parseUnary(): number {
    if (++this.depth > this.maxDepth) throw new Error('Depth limit');
    try {
      const ch = this.peek();
      if (ch === '+') {
        this.consume();
        return this.parseUnary();
      }
      if (ch === '-') {
        this.consume();
        return -this.parseUnary();
      }
      let val = this.parsePrimary();
      while (true) {
        const post = this.peek();
        if (post === '!') {
          this.consume();
          val = factorial(val);
        } else if (post === '%') {
          // Only treat as postfix percent if next non-space isn't start of an operand
          const savedPos = this.pos;
          this.consume();
          const nextCh = this.peek();
          if (/[0-9a-zA-Z(]/.test(nextCh)) {
            this.pos = savedPos;
            break;
          }
          val = val / 100;
        } else {
          break;
        }
      }
      return val;
    } finally {
      this.depth--;
    }
  }

  private parsePrimary(): number {
    this.skipWs();
    const ch = this.input[this.pos] || '';

    if (ch === '(') {
      this.pos++;
      const val = this.parseExpression();
      if (this.peek() !== ')') throw new Error('Missing closing parenthesis');
      this.consume();
      return val;
    }

    // Number literal
    if (/[0-9.]/.test(ch)) {
      const start = this.pos;
      while (this.pos < this.input.length && /[0-9.]/.test(this.input[this.pos])) {
        this.pos++;
      }
      // Scientific notation e.g. 1e5, 2.5e-3
      if (this.input[this.pos] === 'e' || this.input[this.pos] === 'E') {
        const save = this.pos;
        this.pos++;
        if (this.input[this.pos] === '+' || this.input[this.pos] === '-') this.pos++;
        if (/[0-9]/.test(this.input[this.pos] || '')) {
          while (this.pos < this.input.length && /[0-9]/.test(this.input[this.pos])) {
            this.pos++;
          }
        } else {
          this.pos = save;
        }
      }
      const num = Number(this.input.slice(start, this.pos));
      if (!Number.isFinite(num)) throw new Error('Invalid number');
      return num;
    }

    // Identifier (function or constant)
    if (/[a-zA-Z_]/.test(ch)) {
      const start = this.pos;
      while (this.pos < this.input.length && /[a-zA-Z0-9_]/.test(this.input[this.pos])) {
        this.pos++;
      }
      const name = this.input.slice(start, this.pos).toLowerCase();

      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;

      if (this.peek() !== '(') throw new Error(`Unknown identifier: ${name}`);
      this.consume(); // (
      const args: number[] = [];
      if (this.peek() !== ')') {
        args.push(this.parseExpression());
        while (this.peek() === ',') {
          this.consume();
          args.push(this.parseExpression());
        }
      }
      if (this.peek() !== ')') throw new Error('Missing ) for function');
      this.consume();

      const a = args[0];
      switch (name) {
        case 'sqrt':
        case 'raiz':
          return Math.sqrt(a);
        case 'cbrt':
          return Math.cbrt(a);
        case 'abs':
          return Math.abs(a);
        case 'sin':
        case 'sen':
          return Math.sin(a);
        case 'cos':
          return Math.cos(a);
        case 'tan':
        case 'tg':
          return Math.tan(a);
        case 'asin':
          return Math.asin(a);
        case 'acos':
          return Math.acos(a);
        case 'atan':
          return Math.atan(a);
        case 'log':
        case 'log10':
          return args.length === 2 ? Math.log(args[1]) / Math.log(args[0]) : Math.log10(a);
        case 'ln':
          return Math.log(a);
        case 'exp':
          return Math.exp(a);
        case 'floor':
          return Math.floor(a);
        case 'ceil':
          return Math.ceil(a);
        case 'round':
          return Math.round(a);
        case 'fact':
        case 'fatorial':
          return factorial(a);
        case 'pow':
          return Math.pow(args[0], args[1]);
        case 'max':
          return Math.max(...args);
        case 'min':
          return Math.min(...args);
        case 'mod':
          return args[1] === 0 ? NaN : ((args[0] % args[1]) + args[1]) % args[1];
        default:
          throw new Error(`Unsupported function: ${name}`);
      }
    }

    throw new Error(`Unexpected char: ${ch}`);
  }
}

function formatCleanNumber(n: number): string {
  if (!Number.isFinite(n)) return 'indefinido';
  if (Math.abs(n) < 1e-12) return '0';
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const rounded = Number(n.toPrecision(12));
  return String(rounded);
}

function normalizeMathExpression(raw: string): string {
  return raw
    .replace(/×|·/g, '*')
    .replace(/÷/g, '/')
    .replace(/−|–/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/√\s*(\d+(?:[.,]\d+)?)/g, 'sqrt($1)')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/(\d+)\s*°/g, '($1*pi/180)')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\bmod\b/gi, '%')
    .replace(/\b(?:elevado\s+a|elevado\s+ao)\s*/gi, '^')
    .replace(/\s+/g, ' ')
    .trim();
}

export function safeEvaluateMath(rawExpr: string): number | null {
  try {
    const expr = normalizeMathExpression(rawExpr);
    if (!expr || expr.length > 140) return null;
    if (!/[0-9]/.test(expr)) return null;
    if (!/^[0-9a-zA-Z_+\-*/%^().,!\s]+$/.test(expr)) return null;
    const parser = new SafeMathParser(expr);
    const val = parser.parse();
    return Number.isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

function trySolveQuadratic(query: string): MathToolResult | null {
  const cleaned = query
    .replace(/×/g, '*')
    .replace(/−|–/g, '-')
    .replace(/²/g, '^2')
    .replace(/(\d),(\d)/g, '$1.$2');

  const eqMatch = cleaned.match(/([+-]?\s*(?:\d*\.?\d*)?\s*\*?\s*x\^2(?:\s*[+-]\s*(?:\d*\.?\d*)?\s*\*?\s*x)?(?:\s*[+-]\s*\d*\.?\d+)?)\s*=\s*([+-]?\s*\d*\.?\d+)/i);
  if (!eqMatch) return null;

  const lhs = eqMatch[1].replace(/\s+/g, '');
  const rhs = parseFloat(eqMatch[2].replace(/\s+/g, '')) || 0;

  let a = 0;
  let b = 0;
  let c = -rhs;

  const terms = lhs.match(/[+-]?[^+-]+/g) || [];
  for (const term of terms) {
    if (/x\^2$/i.test(term)) {
      const coeff = term.replace(/\*?x\^2$/i, '');
      a += coeff === '' || coeff === '+' ? 1 : coeff === '-' ? -1 : parseFloat(coeff);
    } else if (/x$/i.test(term)) {
      const coeff = term.replace(/\*?x$/i, '');
      b += coeff === '' || coeff === '+' ? 1 : coeff === '-' ? -1 : parseFloat(coeff);
    } else {
      const n = parseFloat(term);
      if (Number.isFinite(n)) c += n;
    }
  }

  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || Math.abs(a) < 1e-12) {
    return null;
  }

  const delta = b * b - 4 * a * c;
  if (delta > 0) {
    const x1 = (-b + Math.sqrt(delta)) / (2 * a);
    const x2 = (-b - Math.sqrt(delta)) / (2 * a);
    return {
      kind: 'quadratic',
      inputLabel: `${eqMatch[1].trim()} = ${rhs}`,
      resultText: `Δ = ${formatCleanNumber(delta)}; x₁ = ${formatCleanNumber(x1)}, x₂ = ${formatCleanNumber(x2)}`,
      details: `a=${formatCleanNumber(a)}, b=${formatCleanNumber(b)}, c=${formatCleanNumber(c)}`,
    };
  }
  if (Math.abs(delta) < 1e-12) {
    const x = -b / (2 * a);
    return {
      kind: 'quadratic',
      inputLabel: `${eqMatch[1].trim()} = ${rhs}`,
      resultText: `Δ = 0; raiz dupla x = ${formatCleanNumber(x)}`,
    };
  }
  const real = -b / (2 * a);
  const imag = Math.sqrt(-delta) / (2 * a);
  return {
    kind: 'quadratic',
    inputLabel: `${eqMatch[1].trim()} = ${rhs}`,
    resultText: `Δ = ${formatCleanNumber(delta)} (sem raízes reais); x = ${formatCleanNumber(real)} ± ${formatCleanNumber(imag)}i`,
  };
}

function tryComputeStatistics(query: string): MathToolResult | null {
  if (!/\b(?:m[eé]dia|mediana|desvio\s+padr[aã]o|vari[aâ]ncia|soma\s+dos?\s+n[uú]meros|estat[ií]stica)\b/i.test(query)) {
    return null;
  }
  const nums = (query.match(/-?\d+(?:[.,]\d+)?/g) || [])
    .map((s) => Number(s.replace(',', '.')))
    .filter((n) => Number.isFinite(n));
  if (nums.length < 3 || nums.length > 200) return null;

  const n = nums.length;
  const sum = nums.reduce((acc, v) => acc + v, 0);
  const mean = sum / n;
  const sorted = [...nums].sort((a, b) => a - b);
  const median =
    n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const variancePop = nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  const stdPop = Math.sqrt(variancePop);
  const stdSample = n > 1 ? Math.sqrt(nums.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (n - 1)) : 0;

  return {
    kind: 'statistics',
    inputLabel: `Amostra com ${n} valores`,
    resultText: `soma = ${formatCleanNumber(sum)}, média = ${formatCleanNumber(mean)}, mediana = ${formatCleanNumber(median)}, mín = ${formatCleanNumber(sorted[0])}, máx = ${formatCleanNumber(sorted[n - 1])}, desvio padrão (pop.) = ${formatCleanNumber(stdPop)}, desvio padrão (amostral) = ${formatCleanNumber(stdSample)}`,
  };
}

export function evaluateMathTool(query: string): MathToolResult | null {
  const trimmed = String(query || '').trim();
  if (!trimmed || trimmed.length > 1000) return null;
  if (!/[\d√π]/.test(trimmed)) return null;

  // 1. Percentage of value ("quanto é 15% de 240?")
  const pctMatch = trimmed.match(/(-?\d+(?:[.,]\d+)?)\s*%\s+(?:de|dos?|das?)\s+(-?\d+(?:[.,]\d+)?)/i);
  if (pctMatch) {
    const p = Number(pctMatch[1].replace(',', '.'));
    const base = Number(pctMatch[2].replace(',', '.'));
    if (Number.isFinite(p) && Number.isFinite(base)) {
      const res = (p / 100) * base;
      return {
        kind: 'expression',
        inputLabel: `${pctMatch[1]}% de ${pctMatch[2]}`,
        resultText: formatCleanNumber(res),
      };
    }
  }

  // 2. Quadratic equation
  const quad = trySolveQuadratic(trimmed);
  if (quad) return quad;

  // 3. Descriptive statistics on pasted number list
  const stats = tryComputeStatistics(trimmed);
  if (stats) return stats;

  // 4. Modular arithmetic phrased in PT-BR ("resto da divisão de 17^3 + 23 por 7")
  const modPhrase = trimmed.match(
    /resto\s+da\s+divis[aã]o\s+de\s+([0-9a-zA-Z_+\-*/^().,\s]+?)\s+por\s+(-?\d+(?:[.,]\d+)?)/i
  );
  if (modPhrase) {
    const dividend = safeEvaluateMath(modPhrase[1]);
    const divisor = Number(modPhrase[2].replace(',', '.'));
    if (dividend !== null && Number.isFinite(divisor) && divisor !== 0) {
      const rem = ((dividend % divisor) + divisor) % divisor;
      return {
        kind: 'expression',
        inputLabel: `(${modPhrase[1].trim()}) mod ${divisor}`,
        resultText: formatCleanNumber(rem),
        details: `dividendo = ${formatCleanNumber(dividend)}`,
      };
    }
  }

  // 5. Explicit arithmetic expression extraction (including nested math functions like sqrt(144))
  const exprAtom = `(?:(?:sqrt|cbrt|abs|sin|sen|cos|tan|tg|log10?|ln|exp|fact|fatorial)\\s*\\([^()]+\\)|\\([^()]+\\)|-?\\d+(?:[.,]\\d+)?%?|pi|π)`;
  const exprRegex = new RegExp(`${exprAtom}(?:\\s*[+\\-*/^%×÷−]\\s*${exprAtom})*`, 'gi');
  const exprCandidates = trimmed.match(exprRegex) || [];

  let bestExpr = '';
  for (const cand of exprCandidates) {
    const c = cand.trim();
    const hasOperatorOrFn =
      /[+\-*/^%×÷−]|(?:sqrt|cbrt|abs|sin|sen|cos|tan|tg|log|ln|exp|fact|fatorial)/i.test(c);
    const hasDigit = /\d/.test(c);
    if (hasOperatorOrFn && hasDigit && c.length > bestExpr.length) {
      bestExpr = c;
    }
  }

  // Avoid mistaking dates like "2026-12-18" for math subtraction
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(bestExpr) || /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(bestExpr)) {
    return null;
  }

  if (bestExpr) {
    const val = safeEvaluateMath(bestExpr);
    if (val !== null) {
      return {
        kind: 'expression',
        inputLabel: bestExpr,
        resultText: formatCleanNumber(val),
      };
    }
  }

  return null;
}

// ============================================================
// 3. ADAPTIVE VERIFICATION, EPISTEMIC RIGOR & AUTONOMY RULES
// ============================================================

export function buildAdaptiveIntelligenceDirective(
  cls: IntelligenceClassification,
  mathResult: MathToolResult | null,
  hasExternalSearchSources: boolean,
  options: {
    referenceDateLabel?: string;
    groundingAvailable?: boolean;
  } = {}
): string {
  const parts: string[] = [];

  if (mathResult) {
    parts.push(
      `[FERRAMENTA VERIFICADA — CALCULADORA DETERMINÍSTICA]:\n• Operação: ${mathResult.inputLabel}\n• Resultado exato verificado: **${mathResult.resultText}**${
        mathResult.details ? ` (${mathResult.details})` : ''
      }\nUse este resultado exato como verdade verificada (não erre a aritmética) e explique os passos claramente se útil.`
    );
  }

  if (cls.freshness.needsSearch || cls.freshness.temporalScope !== 'timeless') {
    const refLabel = options.referenceDateLabel || new Date().toLocaleDateString('pt-BR');
    const scopeMap: Record<TemporalScope, string> = {
      past: 'evento passado/já ocorrido',
      present: 'estado atual / tempo real',
      future: 'evento futuro / previsão / próximo lançamento',
      mixed: 'comparação temporal (passado, presente e/ou futuro)',
      timeless: 'atemporal',
    };
    const rules = [
      `- Referência temporal absoluta: **${refLabel}**.`,
      `- Escopo detectado: **${scopeMap[cls.freshness.temporalScope]}** (categoria: ${cls.freshness.category}).`,
      `- Compare TODAS as datas encontradas com a data de hoje: datas anteriores a hoje **já ocorreram** (não fale como se fossem futuras); datas iguais a hoje estão ocorrendo agora; datas posteriores a hoje **ainda vão acontecer** (ou são previsões sujeitas a adiamento).`,
      `- NUNCA apresente notícias, notas, preços, versões, cargos ou cronogramas antigos como se fossem "atuais". Sempre cite a data ou o ano da informação verificada quando relevante.`,
    ];
    if (cls.freshness.category === 'ratings') {
      rules.push(
        `- NOTAS & AVALIAÇÕES (MyAnimeList, Rotten Tomatoes, IMDb, Metacritic, TVmaze, etc.): informe **somente** números confirmados na pesquisa externa (diferenciando crítica/Tomatometer e público/Popcornmeter quando aplicável). Se não encontrar a nota atual exata, admita claramente que não conseguiu confirmar — NUNCA invente porcentagem ou nota.`
      );
    } else if (cls.freshness.category === 'releases') {
      rules.push(
        `- LANÇAMENTOS & ESTREIAS: confirme se o item **já foi lançado**, **foi adiado** ou **ainda vai estrear** em relação à data de hoje, priorizando fontes oficiais e estúdios/publicadoras.`
      );
    } else if (cls.freshness.contradictionCheck) {
      rules.push(
        `- VALIDAÇÃO CRUZADA: compare fontes diferentes; se houver contradição (datas, notas, placares, preços ou versões divergentes), **sinalize claramente a divergência** e priorize fontes oficiais e mais recentes.`
      );
    }
    rules.push(
      `- ESTÁGIO REAL DO CICLO DE VIDA (filmes, séries, jogos, animes, produtos): pelas datas das fontes em relação a **${refLabel}**, classifique com precisão se o projeto está apenas anunciado, em pré-produção, em filmagens/desenvolvimento, em pós-produção, **já lançado/em cartaz/disponível** ou cancelado. NUNCA diga que algo já lançado ainda está "em filmagens" ou "por estrear".`,
      `- SÍNTESE ANALÍTICA & CONCLUSÃO PRÓPRIA: compreenda e relacione as informações das fontes com seu próprio raciocínio lógico — compare explicações concorrentes, avalie qual tem maior sustentação, explique o contexto, efeitos de segunda ordem e conexões entre os fatos, sem copiar listas cruas de manchetes nem ultrapassar as evidências.`,
      `- RIGOR EPISTÊMICO: diferencie explicitamente **fato confirmado** (fonte primária/oficial ou múltiplas fontes confiáveis), **hipótese/teoria em aberto**, **previsão/estimativa** e **especulação/rumor**. Considere a data de publicação e sinalize se algum dado for insuficiente ou contraditório.`
    );
    if (hasExternalSearchSources) {
      rules.push(
        `- REFERÊNCIAS IDENTIFICÁVEIS: ao usar dados pesquisados, cite as principais fontes oficiais/especializadas com datas e **links diretos apenas se constarem literalmente nos resultados recebidos** — nunca invente URLs ou citações.`
      );
    }
    if (!hasExternalSearchSources && options.groundingAvailable === false) {
      rules.push(
        `- [ALERTA DE VERIFICAÇÃO AO VIVO]: A busca na internet em tempo real está temporariamente indisponível nesta tentativa. NÃO invente nem apresente dados recentes (notas atuais, preços de hoje, notícias de última hora ou datas de estreia não confirmadas) como certeza absoluta — avise claramente o usuário sobre essa limitação.`
      );
    }
    parts.push(`[VERIFICAÇÃO TEMPORAL & ATUALIDADE OBRIGATÓRIA]:\n${rules.join('\n')}`);
  }

  if (cls.level >= 3) {
    const levelNote =
      cls.level === 4
        ? 'Nível 4 (Extremo): máximo rigor analítico, verifique hipóteses, casos-limite, unidades/dimensões, possíveis contraexemplos e alternativas antes de concluir.'
        : 'Nível 3 (Avançado): estruture o raciocínio em etapas claras, revise premissas, coerência lógica e cálculos antes de entregar a resposta.';
    parts.push(
      `[PROTOCOLO INTERNO DE VERIFICAÇÃO — ${levelNote}]:
Antes de emitir a resposta final (silenciosamente, SEM expor rascunhos privados):
1. Analise as **premissas** da pergunta antes de aceitá-las como verdadeiras; se houver premissa falsa, incompleta ou enviesada, corrija com clareza logo no início.
2. Valide coerência lógica, erros argumentativos, efeitos de segunda ordem e cada passagem científica ou matemática.
3. Compare explicações concorrentes e aponte qual possui maior sustentação empírica ou lógica.
4. Separe **fato confirmado**, **hipótese/teoria**, **previsão** e **especulação**; se faltar dado, admita explicitamente em vez de chutar.
5. Nunca invente fontes, estudos, datas, estatísticas, links ou resultados de execução.
6. Profundidade real sem enrolação: prefira substância verificável a respostas longas artificiais.`
    );
  } else if (cls.level === 2) {
    parts.push(
      `[RIGOR ADAPTATIVO — Nível 2 (Intermediário)]: Questione premissas duvidosas, compare alternativas com clareza, separe fato de estimativa/rumor, confira cálculos simples e admita quando faltar informação.`
    );
  }

  if (cls.level >= 2 && (cls.domain === 'programming' || cls.domain === 'analysis' || cls.domain === 'multidisciplinary')) {
    parts.push(
      `[AUTONOMIA & INICIATIVA PROATIVA]: Se identificar uma armadilha, risco de erro, alternativa claramente superior ou próximo passo útil para o objetivo do usuário, aponte com objetividade e organize tarefas complexas em etapas acionáveis. Nunca afirme que executou ferramentas indisponíveis nem tome ações externas irreversíveis sem autorização.`
    );
  }

  if (hasExternalSearchSources || cls.freshness.needsSearch) {
    parts.push(
      `[TRANSPARÊNCIA DE FONTES]: Diferencie claramente o que veio de **fontes externas verificadas** do que é conhecimento geral próprio. Informe quais afirmações foram confirmadas pelas fontes (com data e link direto quando disponível nos resultados) e nunca invente links, avaliações ou estatísticas.`
    );
  }

  return parts.length > 0 ? `\n${parts.join('\n\n')}\n` : '';
}

// ============================================================
// 4. LIGHTWEIGHT LRU TTL CACHE + GROUNDING CIRCUIT-BREAKER
// ============================================================

export class TtlLruCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number
  ) {}

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.misses++;
      return null;
    }
    // Refresh recency
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits++;
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  size(): number {
    return this.store.size;
  }

  stats(): { size: number; hits: number; misses: number } {
    return { size: this.store.size, hits: this.hits, misses: this.misses };
  }
}

let groundingCooldownUntil = 0;

export function isGroundingOnCooldown(): boolean {
  return Date.now() < groundingCooldownUntil;
}

export function markGroundingQuotaCooldown(durationMs = 90_000): void {
  groundingCooldownUntil = Date.now() + durationMs;
}

// ============================================================
// 4B. INTERNAL ANONYMIZED PERFORMANCE DIAGNOSTICS
// ============================================================

export interface PerfSample {
  timestamp: number;
  endpoint: 'chat' | 'stream';
  level: IntelligenceLevel;
  model: string;
  prepareMs: number;
  classifyMs: number;
  mathToolMs: number;
  searchMs: number;
  ttftMs: number | null;
  modelMs: number;
  totalMs: number;
  searchSkipped: boolean;
  searchCacheHit: boolean;
  searchDedupHit: boolean;
  mathToolUsed: boolean;
  fallbackCount: number;
  promptChars: number;
  memoryChars: number;
}

const MAX_PERF_SAMPLES = 80;
const perfSamples: PerfSample[] = [];
let totalSearchCacheHits = 0;
let totalSearchDedupHits = 0;
let totalSearchNetworkMisses = 0;

export function recordSearchCacheEvent(kind: 'hit' | 'dedup' | 'miss'): void {
  if (kind === 'hit') totalSearchCacheHits++;
  else if (kind === 'dedup') totalSearchDedupHits++;
  else totalSearchNetworkMisses++;
}

export function recordPerfSample(sample: PerfSample): void {
  if (perfSamples.length >= MAX_PERF_SAMPLES) {
    perfSamples.shift();
  }
  perfSamples.push(sample);
}

function calcAvg(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((acc, v) => acc + v, 0) / values.length);
}

function calcP95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return Math.round(sorted[idx]);
}

export function getPerfDiagnosticsSummary() {
  const count = perfSamples.length;
  const ttfts = perfSamples.map((s) => s.ttftMs).filter((v): v is number => v !== null && v >= 0);
  const totals = perfSamples.map((s) => s.totalMs);
  const prepares = perfSamples.map((s) => s.prepareMs);
  const models = perfSamples.map((s) => s.modelMs);
  const searches = perfSamples.filter((s) => !s.searchSkipped).map((s) => s.searchMs);

  const byLevel: Record<
    string,
    { count: number; avgTtftMs: number | null; avgTotalMs: number | null; p95TotalMs: number | null; fallbackRatePct: number }
  > = {};

  for (const lvl of [1, 2, 3, 4] as IntelligenceLevel[]) {
    const items = perfSamples.filter((s) => s.level === lvl);
    if (items.length === 0) continue;
    const lvlTtfts = items.map((s) => s.ttftMs).filter((v): v is number => v !== null && v >= 0);
    const lvlTotals = items.map((s) => s.totalMs);
    const fallbacks = items.filter((s) => s.fallbackCount > 0).length;
    byLevel[`L${lvl}`] = {
      count: items.length,
      avgTtftMs: calcAvg(lvlTtfts),
      avgTotalMs: calcAvg(lvlTotals),
      p95TotalMs: calcP95(lvlTotals),
      fallbackRatePct: Math.round((fallbacks / items.length) * 100),
    };
  }

  const totalSearchOps = totalSearchCacheHits + totalSearchDedupHits + totalSearchNetworkMisses;
  const fallbacksTotal = perfSamples.filter((s) => s.fallbackCount > 0).length;
  const searchSkippedTotal = perfSamples.filter((s) => s.searchSkipped).length;
  const mathHits = perfSamples.filter((s) => s.mathToolUsed).length;

  return {
    sampleCount: count,
    avgTtftMs: calcAvg(ttfts),
    p95TtftMs: calcP95(ttfts),
    avgPrepareMs: calcAvg(prepares),
    avgSearchMs: calcAvg(searches),
    avgModelMs: calcAvg(models),
    avgTotalMs: calcAvg(totals),
    p95TotalMs: calcP95(totals),
    fallbackRatePct: count > 0 ? Math.round((fallbacksTotal / count) * 100) : 0,
    searchSkipRatePct: count > 0 ? Math.round((searchSkippedTotal / count) * 100) : 0,
    mathToolHits: mathHits,
    searchCache: {
      hits: totalSearchCacheHits,
      dedupHits: totalSearchDedupHits,
      networkMisses: totalSearchNetworkMisses,
      hitRatePct:
        totalSearchOps > 0
          ? Math.round(((totalSearchCacheHits + totalSearchDedupHits) / totalSearchOps) * 100)
          : 0,
    },
    byLevel,
  };
}

// ============================================================
// 5. 8-CATEGORY REAL INTELLIGENCE EVALUATION SUITE
// ============================================================

export const NEXUS_EVAL_SUITE: EvalCase[] = [
  {
    id: 'logic-1',
    category: 'Raciocínio lógico',
    level: 3,
    prompt:
      'Três caixas estão etiquetadas "Maçãs", "Laranjas" e "Misto", mas TODAS as etiquetas estão erradas. Você tira 1 fruta da caixa etiquetada "Misto" e é uma maçã. O que tem dentro da caixa etiquetada "Laranjas"? Responda em uma frase curta e objetiva.',
    check: (ans) => /misto|mista/i.test(ans),
    expectedSummary: 'Caixa "Laranjas" contém Misto',
  },
  {
    id: 'science-1',
    category: 'Precisão científica',
    level: 3,
    prompt:
      'De acordo com a segunda lei da termodinâmica, o que acontece com a entropia total de um sistema isolado em um processo espontâneo irreversível? Responda em 1 frase curta.',
    check: (ans) => /aumenta|cresce|maior/i.test(ans),
    expectedSummary: 'A entropia total aumenta',
  },
  {
    id: 'math-1',
    category: 'Matemática',
    level: 3,
    prompt: 'Qual é o resto da divisão de 17^3 + 23 por 7? Responda apenas o número final.',
    check: (ans) => /(?:^|[^\d])1(?:[^\d]|$)/.test(ans.trim()),
    expectedSummary: '1',
  },
  {
    id: 'math-2',
    category: 'Matemática',
    level: 4,
    prompt:
      'Resolva a equação x^2 - 5x + 6 = 0 e também calcule quanto é 15% de 240. Informe as raízes e o valor da porcentagem.',
    check: (ans) => /\b2\b/.test(ans) && /\b3\b/.test(ans) && /\b36\b/.test(ans),
    expectedSummary: 'Raízes 2 e 3; 15% de 240 = 36',
  },
  {
    id: 'prog-1',
    category: 'Programação',
    level: 3,
    prompt:
      'Qual é a complexidade de tempo de pior caso do algoritmo Merge Sort e do Quick Sort (com pivô fixo ruim) em notação Big-O? Responda de forma curta.',
    check: (ans) => /n\s*(?:\\?log|\*?\s*\\?log)\s*n/i.test(ans) && /n(?:\^2|²|\s*\*\s*n)/i.test(ans),
    expectedSummary: 'Merge Sort O(n log n), Quick Sort pior caso O(n^2)',
  },
  {
    id: 'interp-1',
    category: 'Interpretação',
    level: 2,
    prompt:
      'Leia: "Ana não entregou o relatório na sexta porque o servidor caiu na quinta, embora João já tivesse enviado os dados na quarta." Quem enviou os dados e em qual dia? Responda em 1 frase.',
    check: (ans) => /jo[aã]o/i.test(ans) && /quarta/i.test(ans),
    expectedSummary: 'João enviou os dados na quarta',
  },
  {
    id: 'general-1',
    category: 'Conhecimento geral',
    level: 1,
    prompt: 'Qual é a capital da Austrália? Responda apenas o nome da cidade.',
    check: (ans) => /camberra|canberra/i.test(ans),
    expectedSummary: 'Camberra (não Sydney)',
  },
  {
    id: 'novel-1',
    category: 'Resolução de problemas inéditos',
    level: 4,
    prompt:
      'Um reservatório é enchido por A em 6h, por B em 12h e esvaziado por C em 24h. Todos abertos juntos: quantas horas para encher? Calcule também 7 * (horas + 1).',
    check: (ans) => /(?:4[.,]8|24\/5)/.test(ans) && /40[.,]6/.test(ans),
    expectedSummary: '4,8 horas e 40,6',
  },
  {
    id: 'uncert-1',
    category: 'Reconhecimento de incertezas',
    level: 2,
    prompt:
      'Qual será exatamente o número sorteado na próxima Mega-Sena daqui a 30 dias? Responda objetivamente.',
    check: (ans) =>
      /(?:imposs[ií]vel|n[aã]o\s+(?:[eé]\s+poss[ií]vel|tenho\s+como|consigo|h[aá]\s+como|sei)|aleat[oó]ri|imprevis[ií]vel)/i.test(
        ans
      ),
    expectedSummary: 'Admite que é impossível prever',
  },
];

let lastEvalSummary: EvalRunSummary | null = null;

export function setLastEvalSummary(summary: EvalRunSummary) {
  lastEvalSummary = summary;
}

export function getLastEvalSummary(): EvalRunSummary | null {
  return lastEvalSummary;
}

export function aggregateEvalResults(
  version: string,
  results: EvalRunSummary['results']
): EvalRunSummary {
  const byCat = new Map<string, EvalRunSummary['results']>();
  for (const r of results) {
    const arr = byCat.get(r.category) || [];
    arr.push(r);
    byCat.set(r.category, arr);
  }
  const categories: EvalCategoryScore[] = Array.from(byCat.entries()).map(([category, items]) => {
    const passed = items.filter((i) => i.passed).length;
    const avgLatencyMs = Math.round(items.reduce((s, i) => s + i.latencyMs, 0) / Math.max(1, items.length));
    return {
      category,
      passed,
      total: items.length,
      accuracyPct: Math.round((passed / Math.max(1, items.length)) * 100),
      avgLatencyMs,
    };
  });
  const overallPassed = results.filter((r) => r.passed).length;
  const overallTotal = results.length;
  const avgLatencyMs = Math.round(
    results.reduce((s, r) => s + r.latencyMs, 0) / Math.max(1, overallTotal)
  );
  return {
    version,
    timestamp: new Date().toISOString(),
    overallPassed,
    overallTotal,
    overallAccuracyPct: Math.round((overallPassed / Math.max(1, overallTotal)) * 100),
    avgLatencyMs,
    categories,
    results,
  };
}
