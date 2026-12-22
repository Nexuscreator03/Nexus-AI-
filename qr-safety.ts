import dns from 'dns/promises';
import net from 'net';

export type QrVerdict = 'safe' | 'caution' | 'danger' | 'info';

export interface QrSafetyReport {
  rawPayload: string;
  kind: 'url' | 'pix' | 'wifi' | 'contact' | 'risky_scheme' | 'text';
  verdict: QrVerdict;
  verdictLabel: string;
  safeClickableUrl: string | null;
  finalUrl: string | null;
  redirectChain: string[];
  checksPerformed: string[];
  warnings: string[];
  details: Record<string, string>;
  promptSummary: string;
}

const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'cutt.ly',
  'rb.gy',
  'is.gd',
  'v.gd',
  'shorturl.at',
  'encurtador.com.br',
  'goo.gl',
  'ow.ly',
  'rebrand.ly',
  'tiny.cc',
  'lnkd.in',
  'qr.codes',
  'qrco.de',
  'me-qr.com',
  'qrfy.com',
  'q-r.to',
  's.id',
  'shrtco.de',
  'urlz.fr',
  'bityl.co',
  'short.gy',
  'u.to',
]);

const HIGH_RISK_TLDS = new Set([
  'zip',
  'mov',
  'tk',
  'ml',
  'ga',
  'cf',
  'gq',
  'top',
  'xyz',
  'click',
  'loan',
  'buzz',
  'rest',
  'work',
  'cfd',
  'sbs',
  'kim',
  'country',
  'men',
  'download',
  'review',
]);

const RISKY_DOWNLOAD_EXT_RE = /\.(apk|exe|bat|cmd|scr|msi|ps1|vbs|dmg|pkg|sh|jar|hta)(?:$|[?#])/i;

const BRAND_IMPERSONATION_RULES: Array<{ keyword: RegExp; officialSuffixes: string[]; label: string }> = [
  { keyword: /\bnubank|nuconta/i, officialSuffixes: ['nubank.com.br', 'nu.com'], label: 'Nubank' },
  { keyword: /\bitau\b/i, officialSuffixes: ['itau.com.br', 'itau.com'], label: 'Itaú' },
  { keyword: /\bbradesco\b/i, officialSuffixes: ['bradesco.com.br', 'banco.bradesco'], label: 'Bradesco' },
  { keyword: /\bsantander\b/i, officialSuffixes: ['santander.com.br', 'santander.com'], label: 'Santander' },
  { keyword: /\bcaixa\b|caixatem/i, officialSuffixes: ['caixa.gov.br'], label: 'Caixa' },
  { keyword: /\bbancodobrasil|\bbb\.com/i, officialSuffixes: ['bb.com.br'], label: 'Banco do Brasil' },
  { keyword: /\bmercadolivre|\bmercadopago/i, officialSuffixes: ['mercadolivre.com.br', 'mercadopago.com.br', 'mercadopago.com'], label: 'Mercado Livre/Pago' },
  { keyword: /\bcorreios\b/i, officialSuffixes: ['correios.com.br'], label: 'Correios' },
  { keyword: /\breceitafederal|gov\.?br/i, officialSuffixes: ['gov.br'], label: 'Gov.br / Receita Federal' },
  { keyword: /\bwhatsapp\b/i, officialSuffixes: ['whatsapp.com', 'wa.me'], label: 'WhatsApp' },
  { keyword: /\bnetflix\b/i, officialSuffixes: ['netflix.com'], label: 'Netflix' },
  { keyword: /\bshopee\b/i, officialSuffixes: ['shopee.com.br', 'shopee.com'], label: 'Shopee' },
  { keyword: /\bamazon\b/i, officialSuffixes: ['amazon.com.br', 'amazon.com'], label: 'Amazon' },
  { keyword: /\binstagram\b/i, officialSuffixes: ['instagram.com'], label: 'Instagram' },
  { keyword: /\bpaypal\b/i, officialSuffixes: ['paypal.com'], label: 'PayPal' },
  { keyword: /\bgoogle\b/i, officialSuffixes: ['google.com', 'google.com.br', 'goo.gl', 'accounts.google.com'], label: 'Google' },
  { keyword: /\bapple\b|\bicloud\b/i, officialSuffixes: ['apple.com', 'icloud.com'], label: 'Apple' },
];

const PHISHING_PATH_KEYWORDS_RE =
  /(?:login|signin|verificar|verifica|atualiz|desbloque|bloquead|fatura|boleto|premio|brinde|resgat|gratis|gratuito|saque|reembolso|restituic|comprovante|suporte|atendimento|seguranca|confirmar|senha|pix-?gratis|promocao-?exclusiva)/i;

function isPrivateOrBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
    if (lower.startsWith('fe80') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true; // link-local
    if (lower.startsWith('ff')) return true; // multicast
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

async function isHostSafeForOutboundCheck(hostname: string): Promise<boolean> {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  if (net.isIP(host)) {
    return !isPrivateOrBlockedIp(host);
  }
  try {
    const records = await Promise.race([
      dns.lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 1500)),
    ]);
    if (!records || records.length === 0) return false;
    return records.every((r) => !isPrivateOrBlockedIp(r.address));
  } catch {
    return false;
  }
}

function hostMatchesSuffix(host: string, suffixes: string[]): boolean {
  const lower = host.toLowerCase();
  return suffixes.some((s) => lower === s || lower.endsWith(`.${s}`));
}

/**
 * Parses EMV BR Code (Pix) TLV structure safely without executing anything.
 */
function parsePixEmv(payload: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let i = 0;
  while (i + 4 <= payload.length) {
    const id = payload.slice(i, i + 2);
    const len = parseInt(payload.slice(i + 2, i + 4), 10);
    if (!Number.isFinite(len) || len < 0 || i + 4 + len > payload.length) break;
    fields[id] = payload.slice(i + 4, i + 4 + len);
    i += 4 + len;
  }
  const details: Record<string, string> = { tipo: 'Pix (BR Code)' };
  if (fields['59']) details.recebedor = fields['59'];
  if (fields['60']) details.cidade = fields['60'];
  if (fields['54']) details.valor = `R$ ${fields['54']}`;
  if (fields['26']) {
    const merchant = fields['26'];
    const sub: Record<string, string> = {};
    let j = 0;
    while (j + 4 <= merchant.length) {
      const sid = merchant.slice(j, j + 2);
      const slen = parseInt(merchant.slice(j + 2, j + 4), 10);
      if (!Number.isFinite(slen) || slen < 0 || j + 4 + slen > merchant.length) break;
      sub[sid] = merchant.slice(j + 4, j + 4 + slen);
      j += 4 + slen;
    }
    if (sub['01']) details.chave = sub['01'];
    if (sub['25']) details.urlDinamica = sub['25'];
    if (sub['02']) details.descricao = sub['02'];
  }
  return details;
}

/**
 * Parses standard Wi-Fi QR code payload: WIFI:T:WPA;S:MyWifi;P:pass;H:false;;
 */
function parseWifiQr(payload: string): Record<string, string> {
  const body = payload.replace(/^WIFI:/i, '');
  const pick = (key: string) => {
    const m = body.match(new RegExp(`(?:^|;)${key}:([^;]*)`, 'i'));
    return m ? m[1] : '';
  };
  return {
    rede: pick('S') || '(oculta)',
    seguranca: pick('T') || 'desconhecida',
    oculta: pick('H') === 'true' ? 'Sim' : 'Não',
  };
}

/**
 * SSRF-safe redirect expansion (HEAD only, manual redirects, strict private-IP block, max 4 hops).
 */
async function expandRedirectsSafely(startUrl: string): Promise<{ finalUrl: string; chain: string[]; reached: boolean }> {
  const chain: string[] = [startUrl];
  let current = startUrl;
  let reached = false;

  for (let hop = 0; hop < 4; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      break;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') break;
    const hostOk = await isHostSafeForOutboundCheck(parsed.hostname);
    if (!hostOk) break;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2200);
      let resp: Response;
      try {
        resp = await fetch(parsed.toString(), {
          method: 'HEAD',
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': 'NexusQRCheck/1.0' },
        });
      } finally {
        clearTimeout(timer);
      }
      reached = resp.status >= 200 && resp.status < 500;
      const loc = resp.headers.get('location');
      if (resp.status >= 300 && resp.status < 400 && loc) {
        const nextUrl = new URL(loc, parsed.toString()).toString();
        const nextParsed = new URL(nextUrl);
        if (nextParsed.protocol !== 'https:' && nextParsed.protocol !== 'http:') {
          chain.push(nextUrl);
          current = nextUrl;
          break;
        }
        if (chain.includes(nextUrl)) break;
        chain.push(nextUrl);
        current = nextUrl;
        continue;
      }
      break;
    } catch {
      break;
    }
  }

  return { finalUrl: current, chain, reached };
}

function buildPromptSummary(report: Omit<QrSafetyReport, 'promptSummary'>): string {
  const lines: string[] = [
    `[RELATÓRIO REAL DE LEITURA E SEGURANÇA DE QR CODE]:`,
    `- Tipo: ${report.kind}`,
    `- Conteúdo exato decodificado: ${report.rawPayload}`,
    `- Veredito automático: ${report.verdictLabel} (${report.verdict})`,
  ];
  if (report.safeClickableUrl) {
    lines.push(`- Link direto seguro para enviar ao usuário: ${report.safeClickableUrl}`);
  }
  if (report.finalUrl && report.finalUrl !== report.safeClickableUrl) {
    lines.push(`- Destino final após redirecionamentos: ${report.finalUrl}`);
  }
  if (report.redirectChain.length > 1) {
    lines.push(`- Cadeia de redirecionamento (${report.redirectChain.length - 1} salto(s)): ${report.redirectChain.join(' -> ')}`);
  }
  const detailEntries = Object.entries(report.details);
  if (detailEntries.length > 0) {
    lines.push(`- Detalhes extraídos: ${detailEntries.map(([k, v]) => `${k}: ${v}`).join(' | ')}`);
  }
  if (report.checksPerformed.length > 0) {
    lines.push(`- Verificações realizadas: ${report.checksPerformed.join('; ')}`);
  }
  if (report.warnings.length > 0) {
    lines.push(`- Alertas encontrados: ${report.warnings.join(' | ')}`);
  }
  lines.push(
    `- INSTRUÇÃO OBRIGATÓRIA: Apresente claramente o veredito (${report.verdictLabel}), o que foi verificado, os alertas reais (sem inventar verificações não feitas) e, se houver link http/https seguro acima, envie o link direto clicável ao usuário. Se for perigoso/suspeito, avise para NÃO abrir e exiba o texto apenas em código simples sem link clicável.`
  );
  return lines.join('\n');
}

/**
 * Analyzes any decoded QR code payload with real heuristic + SSRF-safe redirect checks.
 */
export async function analyzeQrPayloadSafety(rawInput: string): Promise<QrSafetyReport> {
  const raw = String(rawInput || '').trim().slice(0, 4096);
  const warnings: string[] = [];
  const checksPerformed: string[] = [];
  const details: Record<string, string> = {};

  // 1. Dangerous non-web schemes
  if (/^(javascript|data|vbscript|file|intent):/i.test(raw)) {
    const scheme = raw.split(':')[0].toLowerCase();
    const base: Omit<QrSafetyReport, 'promptSummary'> = {
      rawPayload: raw,
      kind: 'risky_scheme',
      verdict: 'danger',
      verdictLabel: 'Alto risco — não abra',
      safeClickableUrl: null,
      finalUrl: null,
      redirectChain: [],
      checksPerformed: ['Verificação de esquema/protocolo'],
      warnings: [`O QR Code usa o esquema "${scheme}:", que pode executar código, abrir arquivos locais ou disparar ações perigosas.`],
      details: { esquema: scheme },
    };
    return { ...base, promptSummary: buildPromptSummary(base) };
  }

  // 2. Pix EMV BR Code
  if (/^000201/.test(raw) && /br\.gov\.bcb\.pix/i.test(raw)) {
    const pix = parsePixEmv(raw);
    checksPerformed.push('Leitura estrutural do padrão EMV Pix (BR Code)');
    if (pix.urlDinamica) {
      checksPerformed.push('Inspeção do endereço de cobrança dinâmica Pix');
      try {
        const u = new URL(pix.urlDinamica.startsWith('http') ? pix.urlDinamica : `https://${pix.urlDinamica}`);
        if (u.protocol !== 'https:') warnings.push('A URL dinâmica do Pix não usa HTTPS.');
        if (HIGH_RISK_TLDS.has(u.hostname.split('.').pop()?.toLowerCase() || '')) {
          warnings.push(`A URL dinâmica do Pix aponta para um domínio de risco (.${u.hostname.split('.').pop()}).`);
        }
      } catch {
        warnings.push('O link dinâmico do Pix parece malformado.');
      }
    }
    const verdict: QrVerdict = warnings.length > 0 ? 'danger' : 'caution';
    const base: Omit<QrSafetyReport, 'promptSummary'> = {
      rawPayload: raw,
      kind: 'pix',
      verdict,
      verdictLabel: verdict === 'danger' ? 'Atenção máxima — Pix suspeito' : 'Confira o recebedor antes de pagar',
      safeClickableUrl: null,
      finalUrl: null,
      redirectChain: [],
      checksPerformed,
      warnings:
        warnings.length > 0
          ? warnings
          : ['QR Codes de Pix não são vírus por si só, mas sempre confirme nome do recebedor, banco, cidade e valor no app do seu banco antes de confirmar.'],
      details: pix,
    };
    return { ...base, promptSummary: buildPromptSummary(base) };
  }

  // 3. Wi-Fi QR Code
  if (/^WIFI:/i.test(raw)) {
    const wifi = parseWifiQr(raw);
    checksPerformed.push('Análise de configuração e criptografia da rede Wi-Fi');
    const sec = wifi.seguranca.toUpperCase();
    let verdict: QrVerdict = 'safe';
    if (sec === 'NOPASS' || !sec) {
      verdict = 'caution';
      warnings.push('Rede Wi-Fi aberta (sem senha/criptografia). Evite acessar bancos ou senhas nela.');
    } else if (sec === 'WEP') {
      verdict = 'caution';
      warnings.push('Criptografia WEP é antiga e fácil de quebrar.');
    }
    const base: Omit<QrSafetyReport, 'promptSummary'> = {
      rawPayload: raw,
      kind: 'wifi',
      verdict,
      verdictLabel: verdict === 'safe' ? 'Rede Wi-Fi protegida' : 'Atenção — segurança fraca na rede',
      safeClickableUrl: null,
      finalUrl: null,
      redirectChain: [],
      checksPerformed,
      warnings,
      details: wifi,
    };
    return { ...base, promptSummary: buildPromptSummary(base) };
  }

  // 4. Web URL (http / https or bare domain)
  let urlCandidate: URL | null = null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      urlCandidate = parsed;
    }
  } catch {
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(raw)) {
      try {
        urlCandidate = new URL(`https://${raw}`);
      } catch {}
    }
  }

  if (urlCandidate) {
    let score = 0; // higher = riskier
    const startStr = urlCandidate.toString();
    const isShortener = SHORTENER_HOSTS.has(urlCandidate.hostname.toLowerCase().replace(/^www\./, ''));
    checksPerformed.push('Validação de protocolo (HTTPS/HTTP)');
    checksPerformed.push('Análise de domínio, TLD, homógrafos e subdomínios');
    checksPerformed.push('Verificação de sinais de phishing, download executável e falsificação de marca');

    let finalUrl = startStr;
    let redirectChain: string[] = [startStr];
    if (isShortener) {
      warnings.push(`O link usa um encurtador (${urlCandidate.hostname}), que esconde o destino real.`);
      score += 1;
    }

    // Safely expand shorteners or inspect redirects (SSRF-protected HEAD only)
    const exp = await expandRedirectsSafely(startStr);
    finalUrl = exp.finalUrl;
    redirectChain = exp.chain;
    checksPerformed.push(
      exp.chain.length > 1
        ? `Rastreamento seguro de redirecionamento (${exp.chain.length - 1} salto(s))`
        : 'Tentativa segura de checar redirecionamento (HEAD)'
    );

    let inspectUrl = urlCandidate;
    try {
      const f = new URL(finalUrl);
      if (f.protocol === 'https:' || f.protocol === 'http:') inspectUrl = f;
      else {
        score += 4;
        warnings.push(`O link redireciona para um esquema perigoso (${f.protocol}).`);
      }
    } catch {}

    const host = inspectUrl.hostname.toLowerCase();
    const tld = host.split('.').pop() || '';
    details.dominio = host;
    details.protocolo = inspectUrl.protocol.replace(':', '').toUpperCase();
    if (exp.reached) details.respostaServidor = 'Acessível';

    if (inspectUrl.protocol === 'http:') {
      score += 2;
      warnings.push('Usa HTTP sem criptografia (não é HTTPS). Não digite senhas ou dados pessoais.');
    }
    if (inspectUrl.username || inspectUrl.password || raw.includes('@')) {
      if (/@/.test(inspectUrl.href.split('?')[0].split('#')[0])) {
        score += 3;
        warnings.push('Contém "@" no endereço — truque comum para enganar sobre qual é o site real.');
      }
    }
    if (net.isIP(host.replace(/^\[|\]$/g, ''))) {
      score += 3;
      warnings.push('Aponta diretamente para um endereço IP em vez de um domínio oficial.');
    }
    if (host.includes('xn--') || /[^\x00-\x7F]/.test(host)) {
      score += 3;
      warnings.push('Usa caracteres internacionais/punycode (possível tentativa de imitar visualmente um site famoso).');
    }
    if (HIGH_RISK_TLDS.has(tld)) {
      score += 2;
      warnings.push(`Terminação de domínio (.${tld}) frequentemente associada a golpes/spam.`);
    }
    if (host.split('.').length >= 5) {
      score += 1;
      warnings.push('Endereço com muitos subdomínios, comum em páginas falsas.');
    }
    if (RISKY_DOWNLOAD_EXT_RE.test(inspectUrl.pathname + inspectUrl.search)) {
      score += 3;
      warnings.push('O link parece apontar para download direto de aplicativo ou executável.');
    }

    const fullLower = `${host}${inspectUrl.pathname}${inspectUrl.search}`.toLowerCase();
    for (const rule of BRAND_IMPERSONATION_RULES) {
      if (rule.keyword.test(fullLower) && !hostMatchesSuffix(host, rule.officialSuffixes)) {
        score += 3;
        warnings.push(`Cita "${rule.label}", mas o domínio real (${host}) NÃO pertence aos domínios oficiais (${rule.officialSuffixes.join(', ')}).`);
      }
    }
    if (PHISHING_PATH_KEYWORDS_RE.test(fullLower) && score > 0) {
      score += 1;
      warnings.push('Contém palavras típicas de isca/phishing (login, fatura, prêmio, bloqueio, atualização, etc.).');
    }

    const verdict: QrVerdict = score >= 3 ? 'danger' : score >= 1 ? 'caution' : 'safe';
    const verdictLabel =
      verdict === 'danger'
        ? 'Alto risco — evite abrir'
        : verdict === 'caution'
        ? 'Atenção — confirme antes de abrir'
        : 'Aparenta seguro (sem sinais suspeitos)';

    const base: Omit<QrSafetyReport, 'promptSummary'> = {
      rawPayload: raw,
      kind: 'url',
      verdict,
      verdictLabel,
      safeClickableUrl: verdict === 'danger' ? null : startStr,
      finalUrl,
      redirectChain,
      checksPerformed,
      warnings,
      details,
    };
    return { ...base, promptSummary: buildPromptSummary(base) };
  }

  // 5. Contact / Plain text
  const kind = /^BEGIN:VCARD/i.test(raw) || /^MECARD:/i.test(raw) ? 'contact' : 'text';
  const base: Omit<QrSafetyReport, 'promptSummary'> = {
    rawPayload: raw,
    kind,
    verdict: 'info',
    verdictLabel: kind === 'contact' ? 'Cartão de contato' : 'Texto simples',
    safeClickableUrl: null,
    finalUrl: null,
    redirectChain: [],
    checksPerformed: ['Verificação de formato e ausência de links/esquemas maliciosos'],
    warnings: [],
    details: { tamanho: `${raw.length} caracteres` },
  };
  return { ...base, promptSummary: buildPromptSummary(base) };
}
