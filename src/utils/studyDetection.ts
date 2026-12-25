/**
 * Determines whether a chat exchange is genuinely about classes, studying,
 * historical facts, or school/academic subjects so the Flashcards & Quiz
 * button only appears where it actually makes sense.
 */

const EXPLICIT_STUDY_INTENT_RE =
  /\b(aula|aulas|videoaula|mat[eé]ria escolar|disciplina|conte[uú]do de prova|cai na prova|cai no enem|dica de prova|revis[aã]o|revisar|estudar|estudos|trabalho escolar|tarefa escolar|dever de casa|li[cç][aã]o de casa|exerc[ií]cio|exerc[ií]cios|simulado|enem|vestibular|concurso|fuvest|unicamp|faculdade|escola|col[eé]gio|ensino m[eé]dio|ensino fundamental|apostila|resumo de aula|explica[cç][aã]o did[aá]tica|tcc|semin[aá]rio|mapa mental|flashcards?|question[aá]rio|aprender sobre|me ensina|me explique|como funciona|gabarito|resolu[cç][aã]o)\b/i;

const HISTORY_TERMS_RE =
  /\b(hist[oó]ria|hist[oó]ric[oa]s?|imp[eé]rio|revolu[cç][aã]o|guerra mundial|guerra fria|primeira guerra|segunda guerra|idade m[eé]dia|idade antiga|idade moderna|idade contempor[aâ]nea|antiguidade|renascimento|iluminismo|feudalismo|mercantilismo|absolutismo|coloniza[cç][aã]o|brasil col[oô]nia|rep[uú]blica velha|era vargas|ditadura militar|proclama[cç][aã]o da rep[uú]blica|independ[eê]ncia do brasil|aboli[cç][aã]o da escravid[aã]o|monarquia|civiliza[cç][aã]o|civiliza[cç][oõ]es|egito antigo|gr[eé]cia antiga|roma antiga|mesopot[aâ]mia|idade da pedra|pr[eé]-hist[oó]ria|s[eé]culo\s+(?:[ivxlcdm]+|\d+)|a\.?\s*c\.?|d\.?\s*c\.?|dom pedro|get[uú]lio vargas|napole[aã]o|c[eé]sar|cle[oó]patra|tiradentes|inconfid[eê]ncia|bandeirantes|tratado de tordesilhas|reforma protestante|contrarreforma|revolu[cç][aã]o industrial|revolu[cç][aã]o francesa|revolu[cç][aã]o russa|cruzadas|expans[aã]o mar[ií]tima|grandes navega[cç][oõ]es)\b/gi;

const SCHOOL_SUBJECT_TERMS_RE =
  /\b(matem[aá]tica|[aá]lgebra|geometria|trigonometria|equa[cç][aã]o|equa[cç][oõ]es|bhaskara|polin[oô]mio|derivada|integral|fun[cç][aã]o afim|fun[cç][aã]o quadr[aá]tica|fun[cç][aã]o exponencial|logaritmo|matriz|determinante|probabilidade|estat[ií]stica|fra[cç][aã]o|fra[cç][oõ]es|porcentagem|teorema de pit[aá]goras|hipotenusa|cateto|seno|cosseno|tangente|arit[eé]tica|f[ií]sica|cinem[aá]tica|din[aâ]mica|est[aá]tica|leis de newton|gravita[cç][aã]o|termodin[aâ]mica|calorimetria|[oó]ptica|ondulat[oó]ria|eletromagnetismo|eletrodin[aâ]mica|eletrost[aá]tica|energia cin[eé]tica|energia potencial|velocidade m[eé]dia|acelera[cç][aã]o|impulso|quantidade de movimento|lei de ohm|resistor|campo magn[eé]tico|f[oó]rmula|qu[ií]mica|tabela peri[oó]dica|elemento qu[ií]mico|rea[cç][aã]o qu[ií]mica|estequiometria|liga[cç][aã]o i[oô]nica|liga[cç][aã]o covalente|liga[cç][aã]o met[aá]lica|[aá]tomo|pr[oó]ton|n[eê]utron|el[eé]tron|mol[eé]cula|solu[cç][aã]o qu[ií]mica|[aá]cido|oxida[cç][aã]o|redu[cç][aã]o|hidrocarboneto|isomeria|biologia|c[eé]lula|eucarionte|procarionte|organela|mitoc[oô]ndria|cloroplasto|ribossomo|mitose|meiose|fotoss[ií]ntese|respira[cç][aã]o celular|dna|rna|gen[eé]tica|cromossomo|alelo|mendel|darwin|evolu[cç][aã]o|ecologia|cadeia alimentar|bioma|ecossistema|sistema nervoso|sistema circulat[oó]rio|sistema digest[oó]rio|sistema respirat[oó]rio|sistema end[oó]crino|enzima|prote[ií]na|carboidrato|lip[ií]dio|bact[eé]ria|v[ií]rus|fungo|protozo[aá]rio|geografia|relevo|cartografia|hidrografia|geopol[ií]tica|clima|placas tect[oô]nicas|eros[aã]o|urbaniza[cç][aã]o|industrializa[cç][aã]o|globaliza[cç][aã]o|demografia|latitude|longitude|fuso hor[aá]rio|solo|bacia hidrogr[aá]fica|filosofia|s[oó]crates|plat[aã]o|arist[oó]teles|descartes|kant|nietzsche|maquiavel|hobbes|locke|rousseau|epistemologia|metaf[ií]sica|empirismo|racionalismo|sociologia|karl marx|durkheim|max weber|mais-valia|luta de classes|fato social|estratifica[cç][aã]o social|antropologia|l[ií]ngua portuguesa|gram[aá]tica|sintaxe|morfologia|sem[aâ]ntica|sujeito|predicado|objeto direto|objeto indireto|ora[cç][aã]o subordinada|ora[cç][aã]o coordenada|crase|reg[eê]ncia verbal|concord[aâ]ncia verbal|concord[aâ]ncia nominal|figuras de linguagem|met[aá]fora|meton[ií]mia|ironia|hip[eé]rbole|prosopopeia|redac[aã]o|disserta[cç][aã]o|literatura|trovadorismo|humanismo|classicismo|barroco|arcadismo|romantismo|realismo|naturalismo|parnasianismo|simbolismo|modernismo|machado de assis|cam[oõ]es|clarice lispector|drummond|guimar[aã]es rosa|artes|renascentismo|impressionismo|expressionismo|cubismo|surrealismo|astronomia|sistema solar|planeta|gal[aá]xia|constela[cç][aã]o|gravidade|ci[eê]ncias|direito constitucional|constitui[cç][aã]o federal|ingl[eê]s|present perfect|past simple|verbo to be|espanhol|conjuga[cç][aã]o verbal)\b/gi;

const NON_STUDY_EXCLUDED_RE =
  /\b(receita de|ingredientes:|modo de preparo|previs[aã]o do tempo|cota[cç][aã]o do d[oó]lar|cota[cç][aã]o em tempo real|d[oó]lar hoje|onde comprar|pre[cç]o do|melhores celulares|melhores fones|melhores notebooks|piada|trocadilho|haha|kkkk|rsrs|bom dia!?|boa tarde!?|boa noite!?|qr code|pix|wi-fi|hor[oó]scopo|pre[cç]os nas lojas)\b/i;

function countDistinctMatches(text: string, regex: RegExp): number {
  const seen = new Set<string>();
  const fresh = new RegExp(regex.source, regex.flags);
  let m: RegExpExecArray | null;
  while ((m = fresh.exec(text)) !== null) {
    seen.add(m[0].toLowerCase().replace(/\s+/g, ' ').trim());
    if (seen.size >= 8) break;
  }
  return seen.size;
}

export function isStudyOrAcademicMessage(
  assistantContent: string,
  userPrompt?: string
): boolean {
  const content = (assistantContent || '').trim();
  if (!content) return false;
  const prompt = (userPrompt || '').trim();
  const combined = `${prompt}\n${content}`;

  // Strip copyable literary/poem/message blocks so casual poems/texts don't trigger study mode
  const withoutCopyBlocks = content.replace(
    /```(?:poema|poem|verso|versos|carta|letra|musica|whatsapp|zap|mensagem|email|e-mail|legenda|bio|post|tweet)\r?\n[\s\S]*?```/gi,
    ' '
  );

  // Explicit study/class formatting markers emitted by the AI (e.g. ```formula, ```conceito, ```glossario)
  const hasStudyBlock = /```(?:formula|equacao|conceito|definicao|glossario)\b/i.test(content);
  const hasStudyCallout = /\b(?:conceito-chave|defini[cç][aã]o|f[oó]rmula|dica de prova|macete|fato hist[oó]rico)\s*:/i.test(content);
  if (hasStudyBlock) return true;

  const hasExplicitPromptIntent = EXPLICIT_STUDY_INTENT_RE.test(prompt);
  const hasExplicitContentIntent = /\b(cai na prova|cai no enem|dica de prova|resumo de aula|explica[cç][aã]o did[aá]tica|vestibular|simulado|revis[aã]o r[aá]pida|mat[eé]ria escolar|conceito-chave)\b/i.test(
    withoutCopyBlocks
  );

  const historyHits = countDistinctMatches(combined, HISTORY_TERMS_RE);
  const subjectHits = countDistinctMatches(withoutCopyBlocks, SCHOOL_SUBJECT_TERMS_RE);
  const totalAcademicHits = historyHits + subjectHits;

  const looksNonStudy =
    NON_STUDY_EXCLUDED_RE.test(prompt) ||
    /###\s*💰\s*C[aâ]mbio|C[aâ]mbio em Tempo Real|ingredientes:/i.test(content);

  if (looksNonStudy) {
    // Only allow if user explicitly asked to study/learn OR there's strong academic depth
    return (hasExplicitPromptIntent && totalAcademicHits >= 2) || totalAcademicHits >= 5;
  }

  // Strong historical explanation
  if (historyHits >= 2) return true;

  // Explicit study/class intent + at least 1 school/history term (or study callout)
  if ((hasExplicitPromptIntent || hasExplicitContentIntent) && (totalAcademicHits >= 1 || hasStudyCallout)) {
    return true;
  }

  // Spontaneous school/academic subject explanation with real depth (>= 2 distinct academic terms)
  if (totalAcademicHits >= 2) return true;

  // Study callout paired with at least 1 subject/history term
  if (hasStudyCallout && totalAcademicHits >= 1) return true;

  return false;
}
