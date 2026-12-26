import { Conversation, MemorizedConversation, MemoryNoteMeta, UserProfile } from '../types/chat';

function normalizeText(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const STOP_WORDS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'de', 'da', 'do', 'das', 'dos', 'em', 'na', 'no',
  'nas', 'nos', 'por', 'para', 'pra', 'pro', 'com', 'sem', 'que', 'qual', 'quais', 'quem',
  'onde', 'como', 'quando', 'porque', 'porquê', 'sobre', 'entre', 'isso', 'isto', 'aquilo',
  'meu', 'minha', 'seu', 'sua', 'voce', 'você', 'vc', 'ele', 'ela', 'eu', 'nós', 'sim',
  'nao', 'não', 'mais', 'menos', 'muito', 'muita', 'esta', 'está', 'estou', 'tá', 'ta',
  'fale', 'diga', 'me', 'te', 'se', 'ao', 'aos', 'pelo', 'pela', 'foi', 'era', 'ser',
  'ter', 'tem', 'tinha', 'fazer', 'fez', 'lembra', 'lembrar', 'antiga', 'conversa',
  'aqui', 'ali', 'lá', 'hoje', 'agora', 'amanha', 'ontem', 'tudo', 'bem', 'bom', 'boa',
  'dia', 'tarde', 'noite', 'pode', 'quero', 'gosto', 'falar', 'usar', 'coisa', 'coisas',
]);

// Known informal Brazilian Portuguese slang & colloquial expressions (normalized key -> canonical form)
const SLANG_LEXICON: Record<string, string> = {
  'mano': 'mano',
  'vei': 'véi',
  'vey': 'véi',
  'cara': 'cara',
  'parca': 'parça',
  'cria': 'cria',
  'brabo': 'brabo',
  'braba': 'braba',
  'zika': 'zika',
  'daora': 'daora',
  'da hora': 'da hora',
  'massa': 'massa',
  'top': 'top',
  'show': 'show',
  'firmeza': 'firmeza',
  'suave': 'suave',
  'de boa': 'de boa',
  'sussa': 'sussa',
  'partiu': 'partiu',
  'bora': 'bora',
  'fechou': 'fechou',
  'demoro': 'demorô',
  'tmj': 'tmj',
  'tamo junto': 'tamo junto',
  'vlw': 'vlw',
  'flw': 'flw',
  'blz': 'blz',
  'pprt': 'pprt',
  'papo reto': 'papo reto',
  'tlgd': 'tlgd',
  'ta ligado': 'tá ligado',
  'slk': 'slk',
  'seloko': 'seloko',
  'mds': 'mds',
  'vish': 'vish',
  'vixe': 'vixe',
  'caraca': 'caraca',
  'eita': 'eita',
  'oxe': 'oxe',
  'oxente': 'oxente',
  'uai': 'uai',
  'bah': 'bah',
  'tche': 'tchê',
  'guri': 'guri',
  'guria': 'guria',
  'role': 'rolê',
  'trampo': 'trampo',
  'corre': 'corre',
  'hype': 'hype',
  'vibe': 'vibe',
  'tankar': 'tankar',
  'intankavel': 'intankável',
  'cringe': 'cringe',
  'bagulho': 'bagulho',
  'parada': 'parada',
  'sinistro': 'sinistro',
  'bizarro': 'bizarro',
  'mitou': 'mitou',
  'amassou': 'amassou',
  'mandou bem': 'mandou bem',
  'e nois': 'é nois',
  'nois': 'nois',
  'bro': 'bro',
  'migo': 'migo',
  'miga': 'miga',
  'meu rei': 'meu rei',
  'meu consagrado': 'meu consagrado',
  'campeao': 'campeão',
  'coe': 'coé',
  'qual foi': 'qual foi',
  'fala tu': 'fala tu',
  'fala comigo': 'fala comigo',
  'bicho': 'bicho',
  'irmao': 'irmão',
  'maluco': 'maluco',
  'insano': 'insano',
  'monstro': 'monstro',
  'fera': 'fera',
  'mestre': 'mestre',
  'chave': 'chave',
  'chavoso': 'chavoso',
  'bolado': 'bolado',
  'pistola': 'pistola',
  'tiltado': 'tiltado',
  'flopou': 'flopou',
  'hitou': 'hitou',
  'brutal': 'brutal',
  'tranquilo': 'tranquilo',
  'pdc': 'pdc',
  'pode cre': 'pode crê',
  'bota fe': 'bota fé',
  'boto fe': 'boto fé',
  'sinistrao': 'sinistrão',
};

const MULTI_WORD_SLANGS = Object.keys(SLANG_LEXICON).filter((k) => k.includes(' '));

function extractKeywords(text: string): string[] {
  const tokens = normalizeText(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return Array.from(new Set(tokens));
}

function learnUserSlang(
  text: string,
  prevTerms: string[] = [],
  prevCounts: Record<string, number> = {}
): { slangTerms: string[]; slangCounts: Record<string, number>; changed: boolean } {
  const norm = normalizeText(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) {
    return { slangTerms: prevTerms, slangCounts: prevCounts, changed: false };
  }

  const nextCounts: Record<string, number> = { ...prevCounts };
  const matchedExplicit = new Set<string>();

  for (const phrase of MULTI_WORD_SLANGS) {
    const regex = new RegExp(`\\b${phrase.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (regex.test(norm)) {
      const canonical = SLANG_LEXICON[phrase];
      nextCounts[canonical] = (nextCounts[canonical] || 0) + 2;
      matchedExplicit.add(canonical);
    }
  }

  const words = norm.split(' ').filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  const seenInMsg = new Set<string>();
  for (const w of words) {
    if (seenInMsg.has(w)) continue;
    seenInMsg.add(w);
    const canonical = SLANG_LEXICON[w];
    if (canonical) {
      nextCounts[canonical] = (nextCounts[canonical] || 0) + 2;
      matchedExplicit.add(canonical);
    }
  }

  // Cap dictionary size to keep profile compact
  const sortedEntries = Object.entries(nextCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 60);
  const prunedCounts = Object.fromEntries(sortedEntries);

  const promoted = sortedEntries
    .filter(([term]) => Boolean(SLANG_LEXICON[normalizeText(term)]))
    .map(([term]) => term)
    .slice(0, 25);

  const mergedTerms: string[] = [];
  const seenMerged = new Set<string>();
  for (const item of [...promoted, ...prevTerms]) {
    const key = normalizeText(item);
    if (item && SLANG_LEXICON[key] && !seenMerged.has(key)) {
      seenMerged.add(key);
      mergedTerms.push(item);
    }
    if (mergedTerms.length >= 25) break;
  }

  const changed =
    matchedExplicit.size > 0 ||
    mergedTerms.length !== prevTerms.length ||
    mergedTerms.some((t, i) => prevTerms[i] !== t) ||
    Object.keys(prunedCounts).length !== Object.keys(prevCounts).length;

  return { slangTerms: mergedTerms, slangCounts: prunedCounts, changed };
}

/**
 * Automatically extracts user facts, identity details, likes, dislikes, comfort preferences,
 * slang/informal style, and context from natural Portuguese messages so GearOn adapts to each logged-in user.
 */
export function extractUserKnowledge(text: string, profile: UserProfile): UserProfile {
  if (!text || text.trim().length < 2) return profile;

  const clean = text.trim();
  const slangResult = learnUserSlang(
    clean,
    profile.slangTerms || [],
    profile.slangCounts || {}
  );

  if (clean.length < 4 && !slangResult.changed) return profile;

  let updatedName = profile.name;
  let updatedCity = profile.city;
  let updatedVibe = profile.userVibe;
  const liked = [...profile.likedTopics];
  const disliked = [...profile.dislikedTopics];
  const notes = [...profile.notes];
  const memoryMeta: Record<string, MemoryNoteMeta> = { ...(profile.memoryMeta || {}) };

  const classifyNoteKind = (noteText: string): MemoryNoteMeta => {
    const isTemp = /\b(hoje|agora|amanh[aã]|nesta\s+semana|esse\s+m[eê]s|estou\s+viajando|temporariamente|por\s+enquanto|provis[oó]rio|neste\s+momento|prova\s+amanh[aã]|reuni[aã]o\s+hoje)\b/i.test(
      noteText
    );
    const now = Date.now();
    return {
      kind: isTemp ? 'temporary' : 'permanent',
      updatedAt: now,
      expiresAt: isTemp ? now + 7 * 24 * 60 * 60 * 1000 : null,
    };
  };

  const addUnique = (arr: string[], item: string, maxLen = 100, replacePrefix?: string) => {
    const trimmed = item.trim().slice(0, maxLen);
    if (!trimmed) return;
    const normNew = normalizeText(trimmed);
    if (replacePrefix) {
      const normPrefix = normalizeText(replacePrefix);
      for (let i = arr.length - 1; i >= 0; i--) {
        if (normalizeText(arr[i]).startsWith(normPrefix)) {
          delete memoryMeta[arr[i]];
          arr.splice(i, 1);
        }
      }
    }
    if (!arr.some((existing) => normalizeText(existing) === normNew)) {
      arr.unshift(trimmed);
      if (arr === notes) {
        memoryMeta[trimmed] = classifyNoteKind(trimmed);
      }
    }
  };

  // Name detection (replaces old name note when corrected)
  const nameMatch = clean.match(
    /\b(?:meu nome [eé]|me chamo|pode me chamar de|sou o|sou a)\s+([A-ZÀ-Ú][a-zà-ú]+(?:\s+[A-ZÀ-Ú][a-zà-ú]+)?)/i
  );
  if (nameMatch && nameMatch[1]) {
    const candidate = nameMatch[1].trim();
    if (candidate.length >= 2 && !/^(que|um|uma|de|do|da|muito)$/i.test(candidate)) {
      updatedName = candidate;
      addUnique(notes, `Nome do usuário: ${candidate}`, 140, 'Nome do usuário:');
    }
  }

  // City / Location detection (replaces old city note when moved)
  const cityMatch = clean.match(
    /\b(?:moro em|vivo em|sou de|estou morando em|mudei para|minha cidade [eé])\s+([A-Za-zÀ-ÖØ-öø-ÿ\s'-]{2,32})/i
  );
  if (cityMatch && cityMatch[1]) {
    const city = cityMatch[1].replace(/[.,!?]+$/, '').trim();
    if (city.length >= 2) {
      updatedCity = city;
      addUnique(notes, `Localidade do usuário: ${city}`, 140, 'Localidade do usuário:');
    }
  }

  // Temporary context (trips, exams today, short-term plans — expires after 7 days)
  const tempMatch = clean.match(
    /\b(?:hoje\s+(?:eu\s+)?(?:vou|tenho|estou)|amanh[aã]\s+(?:eu\s+)?(?:vou|tenho)|estou\s+viajando\s+para|esta\s+semana\s+estou)\s+([^.!?\n]{4,80})/i
  );
  if (tempMatch && tempMatch[1]) {
    addUnique(notes, `Contexto temporário: ${tempMatch[0].trim()}`, 140);
  }

  // Explicit correction learning ("na verdade...", "corrigindo...", "não uso mais...")
  const correctionMatch = clean.match(
    /\b(?:na verdade|corrigindo|agora\s+(?:eu\s+)?uso|n[aã]o\s+uso\s+mais|mudei\s+de)\s+([^.!?\n]{4,100})/i
  );
  if (correctionMatch && correctionMatch[1]) {
    addUnique(notes, `Correção atualizada: ${correctionMatch[0].trim()}`, 140);
  }

  // Profession / studies / ongoing projects
  const projectMatch = clean.match(
    /\b(?:estou\s+(?:criando|fazendo|desenvolvendo|construindo|trabalhando\s+no|trabalhando\s+na|trabalhando\s+em)|meu\s+projeto(?:\s+atual)?\s+[eé]|quero\s+construir|vamos\s+evoluir)\s+([^.!?\n]{3,80})/i
  );
  if (projectMatch && projectMatch[1]) {
    addUnique(notes, `Projeto em andamento: ${projectMatch[0].trim()}`, 140);
  } else {
    const roleMatch = clean.match(
      /\b(?:trabalho com|trabalho como|sou estudante de|estudo|programo em|fazendo faculdade de)\s+([^.!?\n]{3,70})/i
    );
    if (roleMatch && roleMatch[1]) {
      addUnique(notes, `Área/Estudo: ${roleMatch[0].trim()}`, 140);
    }
  }

  // Likes / Comfort Preferences
  const likeMatch = clean.match(
    /\b(?:eu gosto muito de|eu gosto de|gosto quando|adoro|eu amo|curto muito|curto|prefiro|meu favorito [eé])\s+([^.!?\n]{2,70})/i
  );
  if (likeMatch && likeMatch[1]) {
    const topic = likeMatch[1].trim().replace(/[.,!?]+$/, '');
    if (topic.length >= 2) {
      addUnique(liked, topic, 90);
      addUnique(notes, `Gosta de: ${topic}`, 140);
    }
  }

  // Dislikes / Comfort Boundaries
  const dislikeMatch = clean.match(
    /\b(?:n[aã]o gosto de|n[aã]o gosto quando|odeio|detesto|evit[ae]\s+(?:falar de|usar)?|pare de|me incomoda|n[aã]o curto|n[aã]o quero que)\s+([^.!?\n]{2,70})/i
  );
  if (dislikeMatch && dislikeMatch[1]) {
    const topic = dislikeMatch[1].trim().replace(/[.,!?]+$/, '');
    if (topic.length >= 2) {
      addUnique(disliked, topic, 90);
      addUnique(notes, `Não gosta de: ${topic}`, 140);
    }
  }

  // Communication style preference ("seja mais...", "fale de forma...")
  const styleMatch = clean.match(
    /\b(?:seja mais|fale de forma mais|responda de jeito)\s+([^.!?\n]{3,60})/i
  );
  if (styleMatch && styleMatch[1]) {
    addUnique(notes, `Preferência de estilo: ${styleMatch[0].trim()}`, 140);
  }

  // Explicit remember requests ("lembre que...", "guarda isso...")
  const rememberMatch = clean.match(
    /\b(?:lembre(?:-se)?\s+(?:que|disso)|anota a[ií]|guarde?\s+(?:isso|que)|n[aã]o esquece que)\s*:?\s*([^.!?\n]{4,120})/i
  );
  if (rememberMatch && rememberMatch[1]) {
    addUnique(notes, `Nota solicitada: ${rememberMatch[1].trim()}`, 140);
  }

  // Vibe detection
  if (/\b(haha|kkk+|rsrs|piada|engra[çc]ad|zoeira)\b/i.test(clean)) {
    updatedVibe = 'humorous';
  } else if (/\b(c[oó]digo|api|arquitetura|algoritmo|typescript|python|banco de dados)\b/i.test(clean)) {
    updatedVibe = 'technical';
  }

  // Prune expired temporary notes
  const now = Date.now();
  const activeNotes = notes
    .filter((n) => {
      const meta = memoryMeta[n];
      return !(meta && meta.kind === 'temporary' && meta.expiresAt && meta.expiresAt < now);
    })
    .slice(0, 50);
  const prunedMeta: Record<string, MemoryNoteMeta> = {};
  for (const n of activeNotes) {
    if (memoryMeta[n]) prunedMeta[n] = memoryMeta[n];
  }

  return {
    ...profile,
    name: updatedName,
    city: updatedCity,
    userVibe: updatedVibe,
    likedTopics: liked.slice(0, 30),
    dislikedTopics: disliked.slice(0, 30),
    notes: activeNotes,
    memoryMeta: prunedMeta,
    slangTerms: slangResult.slangTerms,
    slangCounts: slangResult.slangCounts,
  };
}

/**
 * Updates likes/dislikes counters accurately (handling toggles) AND learns
 * what kind of response/topic the user enjoyed or disliked.
 */
export function learnFromFeedback(
  aiContent: string,
  userPrompt: string | undefined,
  nextFeedback: 'like' | 'dislike' | null,
  prevFeedback: 'like' | 'dislike' | null | undefined,
  profile: UserProfile
): UserProfile {
  let likes = profile.totalLikes || 0;
  let dislikes = profile.totalDislikes || 0;

  if (prevFeedback === 'like') likes = Math.max(0, likes - 1);
  if (prevFeedback === 'dislike') dislikes = Math.max(0, dislikes - 1);
  if (nextFeedback === 'like') likes += 1;
  if (nextFeedback === 'dislike') dislikes += 1;

  const likedTopics = [...profile.likedTopics];
  const dislikedTopics = [...profile.dislikedTopics];
  const notes = [...profile.notes];

  const topicPreview = (userPrompt || '').trim().replace(/\s+/g, ' ').slice(0, 55);
  const hasCode = /```[\s\S]*```/.test(aiContent);
  const hasPoll = /```(?:poll|enquete)/i.test(aiContent);
  const isLong = aiContent.length > 900;

  if (nextFeedback === 'like') {
    if (hasPoll && !likedTopics.includes('enquetes interativas')) {
      likedTopics.unshift('enquetes interativas');
    }
    if (hasCode && !likedTopics.includes('exemplos de código práticos')) {
      likedTopics.unshift('exemplos de código práticos');
    }
    if (topicPreview && topicPreview.length >= 4) {
      const label = `Respostas sobre "${topicPreview}"`;
      if (!likedTopics.some((t) => normalizeText(t) === normalizeText(label))) {
        likedTopics.unshift(label);
      }
    }
  } else if (nextFeedback === 'dislike') {
    if (isLong && !dislikedTopics.includes('respostas muito longas')) {
      dislikedTopics.unshift('respostas muito longas');
    }
    if (topicPreview && topicPreview.length >= 4) {
      const label = `Abordagem usada em "${topicPreview}"`;
      if (!dislikedTopics.some((t) => normalizeText(t) === normalizeText(label))) {
        dislikedTopics.unshift(label);
      }
    }
  }

  return {
    ...profile,
    totalLikes: likes,
    totalDislikes: dislikes,
    humorPreference: nextFeedback === 'like' ? true : profile.humorPreference,
    likedTopics: likedTopics.slice(0, 30),
    dislikedTopics: dislikedTopics.slice(0, 30),
    notes: notes.slice(0, 50),
  };
}

/**
 * Detects explicit Portuguese commands asking Nexus to memorize the conversation.
 */
export function isMemorizeCommand(text: string): boolean {
  if (!text) return false;
  const clean = text.trim();
  if (clean.length < 4) return false;
  return /\b(?:memoriz[ae]r?|decor[ae]r?(?:\s+(?:isso|isto|tudo|ess[ae]\s+conversa))?|guard[ae]r?\s+(?:ess[ae]\s+(?:conversa|papo|chat|assunto)|(?:isso|isto|tudo)(?:\s+na\s+(?:sua\s+)?mem[oó]ria)?|na\s+(?:sua\s+)?mem[oó]ria)|salv[ae]r?\s+(?:ess[ae]\s+(?:conversa|papo|chat|assunto)|(?:isso|isto|tudo)?\s+na\s+(?:sua\s+)?mem[oó]ria)|(?:bota|coloca|poe|p[õo]e|deixa)\s+(?:isso|isto|tudo|ess[ae]\s+(?:conversa|papo|chat))?\s*na\s+(?:sua\s+)?mem[oó]ria|lembr[ae](?:-se)?\s+d(?:isso|isto|ess[ae]\s+(?:conversa|papo|chat|assunto)|o\s+que\s+(?:a\s+gente\s+)?falamos)|n[aã]o\s+esque(?:ce|ça)\s+(?:disso|disto|ess[ae]\s+(?:conversa|papo|chat)|o\s+que\s+(?:a\s+gente\s+)?falamos)|grav[ae]r?\s+(?:isso|isto|ess[ae]\s+(?:conversa|papo|chat))|arquiv[ae]r?\s+(?:isso\s+)?na\s+mem[oó]ria)\b/i.test(
    clean
  );
}

/**
 * Builds a compact persistent memory snapshot of a conversation that survives deletion.
 */
export function buildMemorizedConversationSnapshot(
  conv: Conversation,
  existingId?: string
): MemorizedConversation {
  const validMsgs = (conv.messages || []).filter(
    (m) => !m.error && typeof m.content === 'string' && m.content.trim().length > 0
  );

  // Pick informative user & assistant turns while skipping trivial bare "memorize" commands
  const meaningful = validMsgs.filter(
    (m) => !(m.role === 'user' && isMemorizeCommand(m.content) && m.content.trim().length < 36)
  );
  const sourceMsgs = meaningful.length > 0 ? meaningful : validMsgs;

  const keyPoints: string[] = [];
  for (const m of sourceMsgs.slice(-8)) {
    const snippet = m.content
      .replace(/```[\s\S]*?```/g, ' [bloco] ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
    if (!snippet) continue;
    keyPoints.push(`${m.role === 'user' ? 'Usuário' : 'GearOn'}: ${snippet}`);
    if (keyPoints.length >= 6) break;
  }

  const summarySource = keyPoints.join(' | ');
  const summary =
    summarySource.slice(0, 560) ||
    `Conversa "${conv.title}" memorizada com ${validMsgs.length} mensagens.`;

  return {
    id: existingId || `mem-${conv.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || Date.now()}`,
    sourceConvId: conv.id,
    title: (conv.title || 'Conversa memorizada').slice(0, 120),
    summary,
    keyPoints: keyPoints.map((p) => p.slice(0, 200)).slice(0, 6),
    messageCount: validMsgs.length,
    memorizedAt: Date.now(),
  };
}

/**
 * Builds a smart cross-conversation memory string from BOTH active conversations
 * and explicitly memorized snapshots (which persist even after a chat is deleted!).
 */
export function buildCrossConversationMemory(
  currentQuery: string,
  allConversations: Conversation[],
  activeConvId: string | null,
  memorizedConversations: MemorizedConversation[] = []
): string {
  const otherConvs = allConversations
    .filter((c) => c.id !== activeConvId && c.messages && c.messages.length > 0)
    .slice(0, 40);
  const memList = Array.isArray(memorizedConversations) ? memorizedConversations : [];

  if (otherConvs.length === 0 && memList.length === 0) return '';

  const queryKeywords = extractKeywords(currentQuery);
  const asksAboutPast =
    /\b(lembr[aeo]|memoriz|mem[oó]ria|outra conversa|outras conversas|conversa antiga|conversas antigas|conversa passada|conversas passadas|apaguei|apagada|exclu[ií]|assunto passado|assuntos passados|outro chat|outra vez|outro dia|j[aá] falamos|falamos|conversamos|disse antes|te contei|te falei|eu disse|ontem|semana passada|me conhece|sabe sobre mim|hist[oó]rico|anterior|passado|meu projeto|meus projetos)\b/i.test(
      currentQuery
    );

  // Skip cross-conversation context on short pure greetings/reactions to save latency & tokens
  const isPureGreetingOrAck =
    queryKeywords.length === 0 &&
    !asksAboutPast &&
    currentQuery.trim().length <= 45;
  if (isPureGreetingOrAck) return '';

  const lines: string[] = [];
  let charBudget = asksAboutPast ? 4200 : 950;
  const activeConvIds = new Set(allConversations.map((c) => c.id));

  // 1. Explicitly memorized conversations ALWAYS get priority (especially deleted ones!)
  if (memList.length > 0) {
    const scoredMems = memList
      .filter((m) => !activeConvId || m.sourceConvId !== activeConvId)
      .map((mem) => {
        const hay = normalizeText(`${mem.title} ${mem.summary} ${(mem.keyPoints || []).join(' ')}`);
        let score = 2; // Baseline boost for explicit memorization
        if (mem.sourceConvId && !activeConvIds.has(mem.sourceConvId)) {
          score += 1.5; // Deleted conversation preserved strictly in permanent memory
        }
        for (const kw of queryKeywords) {
          if (hay.includes(kw)) score += 4;
        }
        return { mem, score };
      })
      .sort((a, b) => b.score - a.score || b.mem.memorizedAt - a.mem.memorizedAt);

    const selectedMems = asksAboutPast
      ? scoredMems.slice(0, 8)
      : scoredMems.filter((s) => s.score >= 5).slice(0, 3);

    if (selectedMems.length > 0) {
      lines.push('[CONVERSAS MEMORIZADAS EXPLICITAMENTE — PERMANENTES MESMO SE APAGADAS]');
      for (const { mem } of selectedMems) {
        if (charBudget <= 180) break;
        const dateStr = new Date(mem.memorizedAt).toLocaleString('pt-BR', {
          dateStyle: 'short',
          timeStyle: 'short',
        });
        const wasDeleted = Boolean(mem.sourceConvId && !activeConvIds.has(mem.sourceConvId));
        const header = `★ "${mem.title}" (memorizada em ${dateStr}${wasDeleted ? ', conversa original apagada' : ''}):`;
        const body =
          mem.keyPoints && mem.keyPoints.length > 0
            ? mem.keyPoints.slice(0, asksAboutPast ? 5 : 3).map((p) => `   - ${p}`).join('\n')
            : `   - ${mem.summary.slice(0, 300)}`;
        const block = `${header}\n${body}`;
        if (charBudget - block.length < 80) continue;
        lines.push(block);
        charBudget -= block.length;
      }
    }
  }

  const scoredConvs = otherConvs.map((conv) => {
    let score = conv.isMemorized ? 3 : 0;
    const matchedMessages: Array<{ role: string; text: string; time: string; msgScore: number; idx: number }> = [];

    const normTitle = normalizeText(conv.title);
    for (const kw of queryKeywords) {
      if (normTitle.includes(kw)) score += 5;
    }

    conv.messages.forEach((m, idx) => {
      if (!m.content || m.error) return;
      const normContent = normalizeText(m.content);
      let msgScore = 0;

      for (const kw of queryKeywords) {
        if (normContent.includes(kw)) {
          msgScore += 3;
        }
      }

      if (/\b(projeto|arquitetura|decidi|prefer[eê]ncia|objetivo|plano|meta)\b/i.test(m.content)) {
        msgScore += 1.0;
      }

      if (m.role === 'user') msgScore += 0.6;
      if (idx >= conv.messages.length - 4) msgScore += 0.5;
      if (idx === 0) msgScore += 0.4;

      if (msgScore >= 3 || asksAboutPast) {
        matchedMessages.push({
          role: m.role === 'user' ? 'Usuário' : 'GearOn',
          text: m.content.replace(/\s+/g, ' ').slice(0, asksAboutPast ? 300 : 240),
          time: new Date(m.timestamp).toLocaleString('pt-BR', {
            dateStyle: 'short',
            timeStyle: 'short',
          }),
          msgScore,
          idx,
        });
      }
      score += msgScore;
    });

    const ageHours = (Date.now() - conv.updatedAt) / (1000 * 60 * 60);
    if (ageHours < 24) score += 2.5;
    else if (ageHours < 168) score += 1.2;

    matchedMessages.sort((a, b) => b.msgScore - a.msgScore || b.idx - a.idx);

    return {
      conv,
      score,
      matchedMessages: matchedMessages.slice(0, asksAboutPast ? 4 : 3),
    };
  });

  scoredConvs.sort((a, b) => b.score - a.score || b.conv.updatedAt - a.conv.updatedAt);

  const hasKeywordMatch = scoredConvs.some((s) => s.matchedMessages.length > 0);
  if (!asksAboutPast && !hasKeywordMatch && lines.length === 0) {
    return '';
  }

  const seenSnippets = new Set<string>();
  const topRelevant = scoredConvs
    .filter((s) => asksAboutPast || s.matchedMessages.length > 0)
    .slice(0, asksAboutPast ? 7 : 3);
  for (const item of topRelevant) {
    if (charBudget <= 200) break;
    const dateStr = new Date(item.conv.updatedAt).toLocaleString('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    });
    const header = `• Conversa "${item.conv.title}" (${dateStr}, ${item.conv.messages.length} msgs${item.conv.isMemorized ? ', memorizada' : ''}):`;
    lines.push(header);
    charBudget -= header.length;

    const msgsToShow =
      item.matchedMessages.length > 0
        ? item.matchedMessages.slice(0, asksAboutPast ? 4 : 2)
        : item.conv.messages
            .filter((m) => !m.error && m.content)
            .slice(asksAboutPast ? -3 : -2)
            .map((m, idx) => ({
              role: m.role === 'user' ? 'Usuário' : 'GearOn',
              text: m.content.replace(/\s+/g, ' ').slice(0, asksAboutPast ? 220 : 130),
              time: '',
              msgScore: 0,
              idx,
            }));

    for (const msg of msgsToShow) {
      const snippetKey = normalizeText(msg.text).slice(0, 60);
      if (snippetKey && seenSnippets.has(snippetKey)) continue;
      seenSnippets.add(snippetKey);
      const entry = `   - [${msg.role}]: ${msg.text.slice(0, asksAboutPast ? 260 : 140)}`;
      if (charBudget - entry.length < 80) break;
      lines.push(entry);
      charBudget -= entry.length;
    }
  }

  if (scoredConvs.length > 6 && charBudget > 250) {
    const restTitles = scoredConvs
      .slice(6, 16)
      .map((s) => `"${s.conv.title}"`)
      .join(', ');
    lines.push(`• Outras conversas no histórico: ${restTitles}`);
  }

  return lines.join('\n');
}
