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

export interface IntelligenceClassification {
  level: IntelligenceLevel;
  label: string;
  domain: ProblemDomain;
  needsVerification: boolean;
  shouldAvoidSearch: boolean;
  explicitXHigh: boolean;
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

export function classifyIntelligenceLevel(
  query: string,
  options: {
    isCasualSimple?: boolean;
    persona?: string;
    hasNonAudioMedia?: boolean;
    useSearch?: boolean;
  } = {}
): IntelligenceClassification {
  const raw = String(query || '').trim();
  const lower = raw.toLowerCase();
  const signals: string[] = [];

  if (!raw || options.isCasualSimple) {
    return {
      level: 1,
      label: LEVEL_LABELS[1],
      domain: 'casual',
      needsVerification: false,
      shouldAvoidSearch: true,
      explicitXHigh: false,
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
    /\b(?:charada|enigma|paradoxo|silogismo|fal[aá]cia|contradi[çc][aã]o|demonstre|prove|prova\s+matem[aá]tica|passo\s+a\s+passo|dedu[çc][aã]o|hip[oó]tese|contraexemplo|in[eé]dit[ao]|quantos?\s+.*\s+se\s+|se\s+.*\s+ent[aã]o\s+.*\s+qual|mentem|diz(?:em)?\s+a\s+verdade|cavaleiros?\s+e\s+escravos?|torneira|reservat[oó]rio|velocidade\s+m[eé]dia)\b/i.test(
      raw
    );
  const hasAnalysisOrComparison =
    /\b(?:compar[ae]|diferen[çc]a\s+entre|pr[oó]s\s+e\s+contras|vantagens\s+e\s+desvantagens|trade[\s-]?offs?|analis[ae]|explique|por\s+que|como\s+funciona|resum[ao]|estrat[eé]gia|plano\s+de|planej[ae]|avali[ae]|melhor\s+forma|alternativa)\b/i.test(
      raw
    );
  const hasExtremeSignals =
    /\b(?:f[ií]sica\s+te[oó]rica|demonstra[çc][aã]o\s+formal|prova\s+rigorosa|teorema\s+de\s+|equa[çc][oõ]es\s+diferenciais|c[aá]lculo\s+variacional|transformada\s+de\s+(?:fourier|laplace)|espa[çc]o\s+de\s+hilbert|mec[aâ]nica\s+qu[aâ]ntica|relatividade\s+geral|otimiza[çc][aã]o\s+combinat[oó]ria|np[\s-]?completo|np[\s-]?hard|multidisciplinar|sistema\s+distribu[ií]do|arquitetura\s+completa|estudo\s+de\s+caso\s+complexo|an[aá]lise\s+(?:profunda|exaustiva|completa|rigorosa)|alta(?:mente)?\s+complex[ao]|verifique\s+se\s+.*contradiz)\b/i.test(
      raw
    );
  const hasLiveSearchSignals =
    /https?:\/\/\S+/i.test(raw) ||
    /\b(?:not[ií]cias?|hoje|agora|ontem|atual(?:mente)?|recentemente|nesta\s+semana|nesse\s+m[eê]s|cota[çc][aã]o|d[oó]lar|euro|bitcoin|clima|tempo|previs[aã]o|temperatura|chuva|placar|jogo|resultado|lan[çc]amento|pesquis[ae]|google|redes?\s+sociais|reddit|youtube|bluesky|mastodon|2025|2026|2027|onde\s+fica|coordenadas)\b/i.test(
      raw
    );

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
  } else if (hasAnalysisOrComparison || hasLogicOrPuzzle) {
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
    score += 1;
    signals.push('analysis');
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

  // Simple short definitions ("o que é X?", "quem foi X?", "capital do X?") stay Level 1
  const isSimpleFactOrDef =
    raw.length <= 75 &&
    !hasMath &&
    !hasProgramming &&
    !hasExtremeSignals &&
    !hasLogicOrPuzzle &&
    /^(?:o\s+que\s+(?:[eé]|s[aã]o|significa)|qual\s+(?:[eé]\s+a\s+capital|[eé]\s+o\s+significado)|quem\s+(?:foi|[eé])|defina|traduza|sin[oô]nimo\s+de|como\s+se\s+diz|quanto\s+tempo)\b/i.test(
      raw
    );

  // Map score to Level 1..4
  let level: IntelligenceLevel;
  if (isSimpleFactOrDef && !options.hasNonAudioMedia) {
    level = 1;
    signals.push('simple_definition');
  } else if (score >= 4.2 || hasExtremeSignals || (domainCount >= 2 && raw.length >= 260)) {
    level = 4;
  } else if (score >= 2.2 || (hasMath && raw.length >= 55) || (hasProgramming && raw.length >= 80)) {
    level = 3;
  } else if (score >= 1.0 || hasAnalysisOrComparison || hasMath || hasScience || hasProgramming || raw.length >= 65) {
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

  // Avoid pointless web searches on pure math, logic, algorithms, or creative prompts
  const shouldAvoidSearch =
    !hasLiveSearchSignals &&
    (hasMath || hasLogicOrPuzzle || (hasProgramming && !/\b(?:vers[aã]o\s+atual|lan[çc]amento|changelog|documenta[çc][aã]o\s+atual|2025|2026|2027)\b/i.test(raw)));

  return {
    level,
    label: LEVEL_LABELS[level],
    domain,
    needsVerification: level >= 3 || hasMath || hasLogicOrPuzzle,
    shouldAvoidSearch: shouldAvoidSearch && !options.useSearch ? true : shouldAvoidSearch && !hasLiveSearchSignals && !/\b(?:pesquis|busqu|google|fontes|links)\b/i.test(lower),
    explicitXHigh,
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
  hasExternalSearchSources: boolean
): string {
  const parts: string[] = [];

  if (mathResult) {
    parts.push(
      `[FERRAMENTA VERIFICADA — CALCULADORA DETERMINÍSTICA]:\n• Operação: ${mathResult.inputLabel}\n• Resultado exato verificado: **${mathResult.resultText}**${
        mathResult.details ? ` (${mathResult.details})` : ''
      }\nUse este resultado exato como verdade verificada (não erre a aritmética) e explique os passos claramente se útil.`
    );
  }

  if (cls.level >= 3) {
    const levelNote =
      cls.level === 4
        ? 'Nível 4 (Extremo): máximo rigor analítico, verifique hipóteses, casos-limite, unidades/dimensões, possíveis contraexemplos e alternativas antes de concluir.'
        : 'Nível 3 (Avançado): estruture o raciocínio em etapas claras, revise coerência lógica e cálculos antes de entregar a resposta.';
    parts.push(
      `[PROTOCOLO INTERNO DE VERIFICAÇÃO — ${levelNote}]:
Antes de emitir a resposta final (silenciosamente, SEM expor rascunhos privados):
1. Valide a coerência lógica e cada passagem algébrica ou científica.
2. Procure contradições, hipóteses ocultas ou casos-limite.
3. Confirme que a conclusão responde exatamente à pergunta feita.
4. Se faltar dado ou houver incerteza real, admita explicitamente o que é incerto em vez de chutar.
5. Nunca invente fontes, estudos, links, resultados de execução ou dados.
6. Clareza sem enrolação: prefira precisão verificável a textos longos artificiais.`
    );
  } else if (cls.level === 2) {
    parts.push(
      `[RIGOR ADAPTATIVO — Nível 2 (Intermediário)]: Compare alternativas com clareza, confira cálculos simples, não invente dados e admita quando algo for incerto.`
    );
  }

  if (cls.level >= 2 && (cls.domain === 'programming' || cls.domain === 'analysis' || cls.domain === 'multidisciplinary')) {
    parts.push(
      `[AUTONOMIA & INICIATIVA PROATIVA]: Se identificar uma armadilha, risco de erro, alternativa claramente superior ou próximo passo útil para o objetivo do usuário, aponte com objetividade e organize tarefas complexas em etapas acionáveis. Nunca afirme que executou ferramentas indisponíveis nem tome ações externas irreversíveis sem autorização.`
    );
  }

  if (hasExternalSearchSources) {
    parts.push(
      `[TRANSPARÊNCIA DE PESQUISA]: Diferencie claramente o que veio de **fontes externas verificadas** do que é conhecimento geral próprio. Se as fontes divergirem ou trouxerem dados contraditórios, sinalize a divergência e priorize fontes mais confiáveis.`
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
