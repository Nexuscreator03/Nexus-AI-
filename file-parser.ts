import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';

export type ParsedAttachmentResult = {
  ok: boolean;
  format: 'docx' | 'xlsx' | 'xls' | 'pptx' | 'csv' | 'txt' | 'code' | 'pdf' | 'image' | 'unknown';
  textContent: string;
  summary: string;
  pages?: number;
  sheets?: string[];
  slides?: number;
  words: number;
  searchKeywords: string[];
  error?: string;
};

const MAX_BINARY_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_EXTRACTED_CHARS = 85_000;
const MAX_ZIP_ENTRIES = 250;
const MAX_SHEET_ROWS = 250;
const MAX_SHEETS = 8;

const CODE_EXT_RE =
  /\.(js|jsx|mjs|cjs|ts|tsx|py|java|c|cpp|h|hpp|cs|go|rs|php|rb|sql|html|htm|css|scss|sass|less|json|xml|yaml|yml|toml|ini|env|sh|bash|ps1|kt|swift|dart|r|md|log)$/i;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function countWords(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  return clean.split(/\s+/).length;
}

function clampText(text: string): string {
  if (text.length <= MAX_EXTRACTED_CHARS) return text;
  return `${text.slice(0, MAX_EXTRACTED_CHARS)}\n\n[... conteúdo truncado para manter desempenho ...]`;
}

const KEYWORD_STOP = new Set([
  'para', 'como', 'qual', 'quais', 'quem', 'onde', 'quando', 'porque', 'sobre',
  'este', 'esta', 'esse', 'essa', 'isso', 'isto', 'aquilo', 'mais', 'menos',
  'muito', 'muita', 'tudo', 'nada', 'algo', 'pelo', 'pela', 'pelos', 'pelas',
  'entre', 'desde', 'após', 'apos', 'antes', 'depois', 'ainda', 'tambem', 'também',
  'pode', 'podem', 'deve', 'devem', 'será', 'sera', 'foram', 'sendo', 'fazer',
  'feito', 'forma', 'parte', 'dados', 'valor', 'valores', 'total', 'media', 'média',
  'sheet', 'slide', 'pagina', 'página', 'coluna', 'colunas', 'linha', 'linhas',
  'arquivo', 'documento', 'relatorio', 'relatório', 'tabela', 'planilha', 'texto',
  'http', 'https', 'www', 'com', 'org', 'br', 'from', 'with', 'that', 'this',
  'have', 'will', 'your', 'about', 'into', 'than', 'then', 'they', 'them',
  'true', 'false', 'null', 'undefined', 'function', 'const', 'return', 'import',
]);

/**
 * Extracts compact topical terms from parsed document text so Nexus can fuse
 * document analysis with live web search when the user asks about recent updates.
 */
export function extractDocumentSearchKeywords(text: string, maxTerms = 5): string[] {
  if (!text || text.length < 15) return [];
  const freq = new Map<string, number>();
  // Prefer capitalized multi-word names/entities and significant content words
  const tokens = text
    .slice(0, 12_000)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/\b[A-Za-z0-9][A-Za-z0-9_-]{3,28}\b/g);
  if (!tokens) return [];
  for (const rawTok of tokens) {
    const lower = rawTok.toLowerCase();
    if (KEYWORD_STOP.has(lower)) continue;
    if (/^\d+$/.test(lower) && !/^(19|20)\d{2}$/.test(lower)) continue;
    const boost = /^[A-Z]/.test(rawTok) ? 1.6 : 1.0;
    freq.set(lower, (freq.get(lower) || 0) + boost);
  }
  return Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxTerms)
    .map(([k]) => k);
}

function detectFileFormat(name: string, mimeType: string): ParsedAttachmentResult['format'] {
  const lower = (name || '').toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  if (lower.endsWith('.docx') || mime.includes('wordprocessingml')) return 'docx';
  if (lower.endsWith('.xlsx') || mime.includes('spreadsheetml')) return 'xlsx';
  if (lower.endsWith('.xls') || mime === 'application/vnd.ms-excel') return 'xls';
  if (lower.endsWith('.pptx') || mime.includes('presentationml')) return 'pptx';
  if (lower.endsWith('.csv') || mime === 'text/csv') return 'csv';
  if (lower.endsWith('.pdf') || mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg|heic|heif)$/i.test(lower)) return 'image';
  if (lower.endsWith('.txt') || mime === 'text/plain') return 'txt';
  if (CODE_EXT_RE.test(lower) || mime.startsWith('text/')) return 'code';
  return 'unknown';
}

function formatNumericStats(rows: any[][]): string {
  if (rows.length < 2) return '';
  const headers = (rows[0] || []).map((c, idx) => String(c ?? '').trim() || `Col${idx + 1}`);
  const stats: string[] = [];
  const maxCols = Math.min(headers.length, 16);
  for (let col = 0; col < maxCols; col++) {
    const nums: number[] = [];
    for (let r = 1; r < rows.length; r++) {
      const raw = rows[r]?.[col];
      if (raw === null || raw === undefined || raw === '') continue;
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        nums.push(raw);
      } else if (typeof raw === 'string') {
        const normalized = raw
          .trim()
          .replace(/^R\$\s*/i, '')
          .replace(/\./g, '')
          .replace(',', '.');
        if (/^-?\d+(\.\d+)?$/.test(normalized)) {
          const parsed = Number(normalized);
          if (Number.isFinite(parsed)) nums.push(parsed);
        }
      }
    }
    if (nums.length >= 2) {
      const sum = nums.reduce((a, b) => a + b, 0);
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const avg = sum / nums.length;
      stats.push(
        `  - ${headers[col]} (${nums.length} valores): soma=${sum.toFixed(2)}, média=${avg.toFixed(2)}, mín=${min}, máx=${max}`
      );
    }
  }
  return stats.length > 0 ? `Estatísticas numéricas detectadas:\n${stats.join('\n')}` : '';
}

function rowsToCompactMarkdown(rows: any[][], maxRows = MAX_SHEET_ROWS): string {
  const limited = rows.slice(0, maxRows);
  if (limited.length === 0) return '(planilha vazia)';
  const width = Math.min(
    20,
    limited.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0)
  );
  if (width === 0) return '(sem colunas)';

  const cleanCell = (val: any) =>
    String(val ?? '')
      .replace(/\r?\n/g, ' ')
      .replace(/\|/g, '\\|')
      .trim()
      .slice(0, 120);

  const lines: string[] = [];
  const header = Array.from({ length: width }, (_, i) => cleanCell(limited[0]?.[i]) || `Col${i + 1}`);
  lines.push(`| ${header.join(' | ')} |`);
  lines.push(`| ${header.map(() => '---').join(' | ')} |`);
  for (let i = 1; i < limited.length; i++) {
    const row = Array.from({ length: width }, (_, c) => cleanCell(limited[i]?.[c]));
    if (row.every((c) => !c)) continue;
    lines.push(`| ${row.join(' | ')} |`);
  }
  if (rows.length > maxRows) {
    lines.push(`\n[... mostrando primeiras ${maxRows} de ${rows.length} linhas ...]`);
  }
  return lines.join('\n');
}

function parseSpreadsheetBuffer(buffer: Buffer, format: 'xlsx' | 'xls' | 'csv', name: string): ParsedAttachmentResult {
  const workbook = XLSX.read(buffer, { type: 'buffer', sheetRows: MAX_SHEET_ROWS + 5 });
  const sheetNames = workbook.SheetNames.slice(0, MAX_SHEETS);
  const sections: string[] = [];

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
    const stats = formatNumericStats(rows);
    const md = rowsToCompactMarkdown(rows);
    sections.push(
      `### Aba: ${sheetName} (${Math.max(0, rows.length - 1)} linhas de dados)\n${md}${stats ? `\n\n${stats}` : ''}`
    );
  }

  const textContent = clampText(sections.join('\n\n'));
  const words = countWords(textContent);
  return {
    ok: true,
    format,
    textContent,
    summary: `Planilha "${name}" com ${sheetNames.length} ${sheetNames.length === 1 ? 'aba' : 'abas'} (${sheetNames.join(', ')})`,
    sheets: sheetNames,
    words,
    searchKeywords: extractDocumentSearchKeywords(textContent),
  };
}

async function parseDocxBuffer(buffer: Buffer, name: string): Promise<ParsedAttachmentResult> {
  const result = await mammoth.extractRawText({ buffer });
  const rawText = (result.value || '').replace(/\n{3,}/g, '\n\n').trim();
  const textContent = clampText(rawText);
  const words = countWords(textContent);
  return {
    ok: true,
    format: 'docx',
    textContent,
    summary: `Documento Word "${name}" (${words} palavras)`,
    words,
    searchKeywords: extractDocumentSearchKeywords(textContent),
  };
}

async function parsePptxBuffer(buffer: Buffer, name: string): Promise<ParsedAttachmentResult> {
  const zip = await JSZip.loadAsync(buffer);
  const allEntries = Object.keys(zip.files);
  if (allEntries.length > MAX_ZIP_ENTRIES) {
    return {
      ok: false,
      format: 'pptx',
      textContent: '',
      summary: `Apresentação "${name}" possui arquivos internos demais para leitura segura.`,
      words: 0,
      searchKeywords: [],
      error: 'too_many_entries',
    };
  }

  const slideFiles = allEntries
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return na - nb;
    });

  const sections: string[] = [];
  let totalChars = 0;

  for (const slidePath of slideFiles) {
    if (totalChars >= MAX_EXTRACTED_CHARS) break;
    const slideNum = slidePath.match(/slide(\d+)\.xml/i)?.[1] || '?';
    const xml = await zip.files[slidePath].async('string');
    const textMatches = Array.from(xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)).map((m) =>
      decodeXmlEntities(m[1] || '').trim()
    );
    const cleaned = textMatches.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

    let notesText = '';
    const notesPath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    if (zip.files[notesPath]) {
      const notesXml = await zip.files[notesPath].async('string');
      notesText = Array.from(notesXml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g))
        .map((m) => decodeXmlEntities(m[1] || '').trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    if (cleaned || notesText) {
      const block = `### Slide ${slideNum}\n${cleaned || '(sem texto visível)'}${notesText ? `\n*Notas:* ${notesText}` : ''}`;
      sections.push(block);
      totalChars += block.length;
    }
  }

  const textContent = clampText(sections.join('\n\n'));
  const words = countWords(textContent);
  return {
    ok: true,
    format: 'pptx',
    textContent,
    summary: `Apresentação PowerPoint "${name}" (${slideFiles.length} slides, ${words} palavras)`,
    slides: slideFiles.length,
    words,
    searchKeywords: extractDocumentSearchKeywords(textContent),
  };
}

/**
 * Unified, safe attachment parser supporting DOCX, XLSX, XLS, PPTX, CSV, TXT, and code files.
 * PDFs and images are processed natively by Gemini vision/multimodal inlineData.
 */
export async function parseAttachmentPayload(input: {
  name?: string;
  mimeType?: string;
  base64Data?: string;
  textContent?: string;
}): Promise<ParsedAttachmentResult> {
  const name = String(input?.name || 'arquivo').slice(0, 180);
  const mimeType = String(input?.mimeType || '').slice(0, 120);
  const format = detectFileFormat(name, mimeType);

  // Already has text content (TXT, CSV, code, or previously parsed)
  if (typeof input?.textContent === 'string' && input.textContent.trim().length > 0) {
    if (format === 'csv') {
      try {
        const csvBuf = Buffer.from(input.textContent, 'utf-8');
        return parseSpreadsheetBuffer(csvBuf, 'csv', name);
      } catch {
        // Fallback to raw text below
      }
    }
    const textContent = clampText(input.textContent.trim());
    const words = countWords(textContent);
    return {
      ok: true,
      format: format === 'unknown' ? 'txt' : format,
      textContent,
      summary: `${format === 'code' ? 'Código' : 'Arquivo de texto'} "${name}" (${words} palavras)`,
      words,
      searchKeywords: extractDocumentSearchKeywords(textContent),
    };
  }

  if (!input?.base64Data || typeof input.base64Data !== 'string') {
    return {
      ok: false,
      format,
      textContent: '',
      summary: `Nenhum conteúdo recebido para "${name}".`,
      words: 0,
      searchKeywords: [],
      error: 'empty_payload',
    };
  }

  // Rough pre-decode byte limit check
  const estimatedBytes = Math.floor((input.base64Data.length * 3) / 4);
  if (estimatedBytes > MAX_BINARY_BYTES) {
    return {
      ok: false,
      format,
      textContent: '',
      summary: `"${name}" excede o limite de 15 MB.`,
      words: 0,
      searchKeywords: [],
      error: 'file_too_large',
    };
  }

  if (format === 'pdf' || format === 'image') {
    return {
      ok: true,
      format,
      textContent: '',
      summary: format === 'pdf' ? `PDF "${name}" pronto para análise multimodal` : `Imagem "${name}" pronta para visão computacional`,
      words: 0,
      searchKeywords: [],
    };
  }

  const buffer = Buffer.from(input.base64Data, 'base64');
  if (buffer.byteLength > MAX_BINARY_BYTES) {
    return {
      ok: false,
      format,
      textContent: '',
      summary: `"${name}" excede o limite de 15 MB.`,
      words: 0,
      searchKeywords: [],
      error: 'file_too_large',
    };
  }

  try {
    if (format === 'docx') return await parseDocxBuffer(buffer, name);
    if (format === 'xlsx' || format === 'xls' || format === 'csv') {
      return parseSpreadsheetBuffer(buffer, format, name);
    }
    if (format === 'pptx') return await parsePptxBuffer(buffer, name);
    if (format === 'txt' || format === 'code') {
      const textContent = clampText(buffer.toString('utf-8').trim());
      const words = countWords(textContent);
      return {
        ok: true,
        format,
        textContent,
        summary: `${format === 'code' ? 'Código' : 'Texto'} "${name}" (${words} palavras)`,
        words,
        searchKeywords: extractDocumentSearchKeywords(textContent),
      };
    }

    // Attempt safe UTF-8 fallback only if file looks mostly textual
    const sample = buffer.subarray(0, 2048);
    let nonPrintable = 0;
    for (let i = 0; i < sample.length; i++) {
      const b = sample[i];
      if (b === 0 || (b < 9 && b !== 0) || (b > 13 && b < 32)) nonPrintable++;
    }
    if (sample.length > 0 && nonPrintable / sample.length < 0.05) {
      const textContent = clampText(buffer.toString('utf-8').trim());
      const words = countWords(textContent);
      return {
        ok: true,
        format: 'txt',
        textContent,
        summary: `Arquivo "${name}" (${words} palavras)`,
        words,
        searchKeywords: extractDocumentSearchKeywords(textContent),
      };
    }

    return {
      ok: false,
      format: 'unknown',
      textContent: '',
      summary: `Formato binário "${name}" não suportado diretamente para leitura textual.`,
      words: 0,
      searchKeywords: [],
      error: 'unsupported_format',
    };
  } catch (err: any) {
    return {
      ok: false,
      format,
      textContent: '',
      summary: `Não foi possível ler "${name}".`,
      words: 0,
      searchKeywords: [],
      error: String(err?.message || 'parse_error').slice(0, 120),
    };
  }
}
