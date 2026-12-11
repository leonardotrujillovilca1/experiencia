import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
// Free-tier quotas are per model, so each role walks a chain of models and
// skips to the next one when a model runs out of quota or is unavailable.
function parseModelList(value: string | undefined, fallback: string[]): string[] {
  const list = (value || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  return list.length > 0 ? list : fallback;
}
const GEMINI_STRONG_MODELS = parseModelList(process.env.GEMINI_STRONG_MODELS, [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
]);
const GEMINI_FAST_MODELS = parseModelList(process.env.GEMINI_FAST_MODELS, [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
]);
const modelUnavailableUntil = new Map<string, number>();
const GEMINI_REQUEST_TIMEOUT_MS = Number(process.env.GEMINI_REQUEST_TIMEOUT_MS || 180000);
const GEMINI_CONCURRENCY = Math.max(1, Number(process.env.GEMINI_CONCURRENCY || 2));
let discoveredGeminiModels: string[] = [];

const NON_TEXT_MODEL_PATTERN =
  /image|banana|tts|embedding|robotics|transcribe|computer-use|live|audio|antigravity|deep-research|aqa/i;

async function refreshAvailableGeminiModels(): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return;
  try {
    const found: string[] = [];
    let pageToken = '';
    do {
      const url = new URL('https://generativelanguage.googleapis.com/v1/models');
      url.searchParams.set('pageSize', '200');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const resp = await fetch(url, { headers: { 'x-goog-api-key': apiKey } });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        models?: Array<{ name: string; supportedGenerationMethods?: string[] }>;
        nextPageToken?: string;
      };
      for (const m of data.models ?? []) {
        const name = m.name.replace(/^models\//, '');
        if (
          /^(gemini|gemma)-/.test(name) &&
          !NON_TEXT_MODEL_PATTERN.test(name) &&
          m.supportedGenerationMethods?.includes('generateContent')
        ) {
          found.push(name);
        }
      }
      pageToken = data.nextPageToken ?? '';
    } while (pageToken);
    discoveredGeminiModels = found;
    console.log(`Modelos Gemini disponibles (${found.length}): ${found.join(', ')}`);
  } catch (err) {
    console.warn('No se pudo obtener la lista de modelos Gemini:', err);
  }
}

function getGeminiModelChain(role: 'strong' | 'fast'): string[] {
  const preferred = role === 'strong' ? GEMINI_STRONG_MODELS : GEMINI_FAST_MODELS;
  const extras = discoveredGeminiModels
    .filter((m) => !preferred.includes(m))
    .sort((a, b) => Number(a.startsWith('gemma')) - Number(b.startsWith('gemma')));
  return [...preferred, ...extras];
}

function parseRetryDelayMs(msg: string): number | null {
  const delay = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (delay) return Number(delay[1]) * 1000;
  const human = msg.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i);
  if (human && (human[1] || human[2] || human[3])) {
    return (
      (Number(human[1] || 0) * 3600 + Number(human[2] || 0) * 60 + Number(human[3] || 0)) * 1000
    );
  }
  return null;
}

function modelSkipDurationMs(msg: string): number | null {
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota')) {
    const retryMs = parseRetryDelayMs(msg);
    if (isDailyQuotaError(msg)) return retryMs ?? 60 * 60 * 1000;
    return Math.max(15000, retryMs ?? 60000);
  }
  if (
    msg.includes('NOT_FOUND') ||
    msg.includes('"code":404') ||
    msg.includes('no longer available') ||
    msg.includes('not supported for generateContent')
  ) {
    return 24 * 60 * 60 * 1000;
  }
  if (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('overloaded') ||
    msg.includes('high demand') ||
    /abort|timed? ?out/i.test(msg)
  ) {
    return 30000;
  }
  if (msg.includes('INVALID_ARGUMENT') || msg.includes('"code":400')) {
    return 10 * 60 * 1000;
  }
  return null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 28 * 1024 * 1024, // 28 MB per request (under Cloud Run 32 MB ceiling)
    files: 30,
  },
});

const CATEGORY_LABELS: Record<string, string> = {
  cv: 'CV DOCUMENTADO / CONSTANCIAS / CERTIFICADOS DE TRABAJO / TÍTULOS',
  ruc: 'CONSULTA RUC / FICHA RUC SUNAT',
  formatos: 'FORMATOS / COTIZACIÓN / PROPUESTA ECONÓMICA / ANEXOS',
  tdr: 'TÉRMINOS DE REFERENCIA (TDR)',
  sunedu: 'REPORTE SUNEDU / MINEDU (EXCEPCIÓN COMPLEMENTARIA - NO USAR SU PÁGINA COMO FOLIO DEL CV)',
  todos: 'EXPEDIENTE COMPLETO (IDENTIFICAR TDR, CONSULTA RUC, FORMATOS Y CV AUTOMÁTICAMENTE)',
};

const SUPPORTED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

interface StoredPagePart {
  category: string;
  fileName: string;
  pageNumber: number;
  totalPages: number;
  mimeType: string;
  stampedPdfBuffer?: Buffer;
  base64Data?: string;
  textContent?: string;
}

interface StoredSession {
  createdAt: number;
  pages: StoredPagePart[];
}

interface PackedSegment {
  category: string;
  fileName: string;
  pageStart: number;
  pageEnd: number;
  pagesCount: number;
  byteLength: number;
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
}

interface UploadSessionState {
  createdAt: number;
  allStoredPages: StoredPagePart[];
  docSummaryList: Array<{
    categoria: string;
    nombreArchivo: string;
    paginasPdf: number;
    resumen: string;
  }>;
  skippedFiles: string[];
  packedSegments: PackedSegment[];
}

interface AnalysisJobState {
  createdAt: number;
  status: 'running' | 'completed' | 'failed';
  progress: string;
  analysis?: Record<string, unknown>;
  error?: string;
}

const sessionStore = new Map<string, StoredSession>();
const uploadSessionStore = new Map<string, UploadSessionState>();
const analysisJobStore = new Map<string, AnalysisJobState>();

function pruneOldSessions() {
  const now = Date.now();
  for (const [id, sess] of sessionStore.entries()) {
    if (now - sess.createdAt > 60 * 60 * 1000) {
      sessionStore.delete(id);
    }
  }
  while (sessionStore.size > 10) {
    const oldestKey = sessionStore.keys().next().value;
    if (oldestKey) sessionStore.delete(oldestKey);
    else break;
  }
  for (const [id, up] of uploadSessionStore.entries()) {
    if (now - up.createdAt > 30 * 60 * 1000) {
      uploadSessionStore.delete(id);
    }
  }
  for (const [id, job] of analysisJobStore.entries()) {
    if (now - job.createdAt > 30 * 60 * 1000) {
      analysisJobStore.delete(id);
    }
  }
}

function sanitizeJsonStringsLinear(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const code = raw.charCodeAt(i);
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (code < 0x20) {
        if (ch === '\n') out += '\\n';
        else if (ch === '\r') out += '\\r';
        else if (ch === '\t') out += '\\t';
        else out += ' ';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

function tryRecoverTruncatedJson<T>(cleaned: string, maxPos?: number): T | null {
  const limit =
    typeof maxPos === 'number' && maxPos > 0 && maxPos < cleaned.length
      ? maxPos
      : cleaned.length;
  const slice = cleaned.slice(0, limit);
  const stack: Array<'{' | '['> = [];
  const checkpoints: Array<{ pos: number; stack: Array<'{' | '['> }> = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < slice.length; i++) {
    const ch = slice[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        if (stack.length > 0) {
          checkpoints.push({ pos: i + 1, stack: [...stack] });
        }
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' && stack[stack.length - 1] === '{') {
      stack.pop();
      if (stack.length >= 1) {
        checkpoints.push({ pos: i + 1, stack: [...stack] });
      }
    } else if (ch === ']' && stack[stack.length - 1] === '[') {
      stack.pop();
      if (stack.length >= 1) {
        checkpoints.push({ pos: i + 1, stack: [...stack] });
      }
    } else if ((ch === 'e' || ch === 'l') && stack.length > 0) {
      // end of true/false/null literal
      checkpoints.push({ pos: i + 1, stack: [...stack] });
    }
  }

  const closeFromStack = (st: Array<'{' | '['>) => {
    let suffix = '';
    for (let k = st.length - 1; k >= 0; k--) {
      suffix += st[k] === '{' ? '}' : ']';
    }
    return suffix;
  };

  // Attempt 1: Close open string (if any) and strip incomplete tail after last comma
  let direct = slice;
  if (inString) {
    if (direct.endsWith('\\')) direct = direct.slice(0, -1);
    direct += '"';
  }
  direct = direct.replace(/,\s*$/, '');
  try {
    const candidate = `${direct}${closeFromStack(stack)}`.replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(candidate) as T;
  } catch {
    // Fall through to checkpoint rollback
  }

  // Attempt 2: Roll back to the most recent valid JSON structural checkpoint
  const minCheck = Math.max(0, checkpoints.length - 40);
  for (let c = checkpoints.length - 1; c >= minCheck; c--) {
    const cp = checkpoints[c];
    let head = slice.slice(0, cp.pos).replace(/,\s*$/, '');
    // Skip checkpoints that stop right after a property key before ":" (e.g. `{ "foo"`)
    const afterTrim = slice.slice(cp.pos).trimStart();
    if (afterTrim.startsWith(':')) continue;
    head = head.replace(/,\s*"[^"]*"\s*:?\s*$/, '').replace(/,\s*$/, '');
    const candidate = `${head}${closeFromStack(cp.stack)}`.replace(/,\s*([}\]])/g, '$1');
    try {
      const parsed = JSON.parse(candidate) as T;
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    } catch {
      // keep walking back
    }
  }

  return null;
}

function safeParseGeminiJson<T = Record<string, unknown>>(
  rawText: string | undefined,
  options?: { allowPartialRecovery?: boolean }
): T {
  const trimmed = (rawText ?? '{}').trim();
  let stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const firstBrace = stripped.indexOf('{');
  if (firstBrace > 0) {
    stripped = stripped.slice(firstBrace);
  }

  const normalized = sanitizeJsonStringsLinear(stripped || '{}');
  try {
    return JSON.parse(normalized) as T;
  } catch (err: unknown) {
    const cleanedCommas = normalized.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(cleanedCommas) as T;
    } catch {
      // Continue
    }

    if (options?.allowPartialRecovery !== false) {
      const msg = err instanceof Error ? err.message : String(err);
      const posMatch = msg.match(/position\s+(\d+)/i);
      const errPos = posMatch ? Number(posMatch[1]) : undefined;
      const recovered =
        tryRecoverTruncatedJson<T>(cleanedCommas, errPos) ??
        tryRecoverTruncatedJson<T>(cleanedCommas);
      if (recovered !== null) {
        return recovered;
      }
    }
    throw err;
  }
}

async function extractTextFromXlsxBuffer(buffer: Buffer): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await workbook.xlsx.load(buffer as any);
  const lines: string[] = [];
  workbook.eachSheet((sheet) => {
    lines.push(`--- HOJA: ${sheet.name} ---`);
    sheet.eachRow((row) => {
      const vals = (row.values as unknown[])
        .slice(1)
        .map((v) => {
          if (v === null || v === undefined) return '';
          if (typeof v === 'object' && v !== null && 'text' in v) {
            return String((v as { text: unknown }).text ?? '');
          }
          if (typeof v === 'object' && v !== null && 'result' in v) {
            return String((v as { result: unknown }).result ?? '');
          }
          return String(v);
        });
      if (vals.some((c) => c.trim() !== '')) {
        lines.push(vals.join(' | '));
      }
    });
  });
  return lines.join('\n');
}

/**
 * Stamps [PDF PAG X] visibly onto each page of a PDF, stores lightweight lazy page pointers,
 * and returns focused ~15-20 page chunks (<=5 MB each) for fast parallel Gemini analysis.
 */
async function preparePdfDocument(
  buffer: Buffer,
  category: string,
  fileName: string
): Promise<{
  singlePages: StoredPagePart[];
  chunkedPdfs: Array<{
    base64Data: string;
    byteLength: number;
    pageStart: number;
    pageEnd: number;
    totalPages: number;
  }>;
}> {
  try {
    const srcDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const pageCount = srcDoc.getPageCount();
    const font = await srcDoc.embedFont(StandardFonts.HelveticaBold);

    // Stamp unambiguous DPI-scaled upright [PAG PDF: X] badges onto each page (rotation-aware!)
    for (let i = 0; i < pageCount; i++) {
      try {
        const page = srcDoc.getPage(i);
        const box = page.getCropBox() || page.getMediaBox();
        const rawAngle = page.getRotation().angle || 0;
        const angle = ((rawAngle % 360) + 360) % 360;
        const scale = Math.max(0.65, Math.min(6, Math.min(box.width, box.height) / 595));
        const tag = `[PAG PDF: ${i + 1}]`;
        const fontSize = 10.5 * scale;
        const tagWidth = 98 * scale;
        const tagHeight = 19 * scale;
        const margin = 9 * scale;

        const drawBadge = (x: number, y: number, rotDeg: number) => {
          page.drawRectangle({
            x,
            y,
            width: tagWidth,
            height: tagHeight,
            color: rgb(1, 0.98, 0.84),
            borderColor: rgb(0.08, 0.22, 0.65),
            borderWidth: Math.max(1, 1.2 * scale),
            rotate: degrees(rotDeg),
          });
          const rad = (rotDeg * Math.PI) / 180;
          const padX = 5 * scale;
          const padY = 5 * scale;
          const dx = padX * Math.cos(rad) - padY * Math.sin(rad);
          const dy = padX * Math.sin(rad) + padY * Math.cos(rad);
          page.drawText(tag, {
            x: x + dx,
            y: y + dy,
            size: fontSize,
            font,
            color: rgb(0.08, 0.22, 0.65),
            rotate: degrees(rotDeg),
          });
        };

        if (angle === 90) {
          drawBadge(box.x + margin + tagHeight, box.y + margin, 90);
          drawBadge(box.x + box.width - margin, box.y + margin, 90);
        } else if (angle === 180) {
          drawBadge(box.x + box.width - margin, box.y + margin + tagHeight, 180);
          drawBadge(box.x + margin + tagWidth, box.y + margin + tagHeight, 180);
        } else if (angle === 270) {
          drawBadge(box.x + box.width - margin - tagHeight, box.y + box.height - margin, 270);
          drawBadge(box.x + margin, box.y + box.height - margin, 270);
        } else {
          // Upright 0°: stamp top-left and top-right so clipping/stamps never hide page number
          drawBadge(box.x + margin, box.y + box.height - tagHeight - margin, 0);
          drawBadge(box.x + box.width - tagWidth - margin, box.y + box.height - tagHeight - margin, 0);
        }
      } catch {
        // Ignore stamp error on unusual page geometries
      }
    }

    const stampedBytes = await srcDoc.save();
    const stampedBuffer = Buffer.from(stampedBytes);

    // Lightweight lazy pointers for /api/assistant-chat
    const singlePages: StoredPagePart[] = Array.from({ length: pageCount }, (_, i) => ({
      category,
      fileName,
      pageNumber: i + 1,
      totalPages: pageCount,
      mimeType: 'application/pdf',
      stampedPdfBuffer: stampedBuffer,
    }));

    const chunkedPdfs: Array<{
      base64Data: string;
      byteLength: number;
      pageStart: number;
      pageEnd: number;
      totalPages: number;
    }> = [];

    // Slice into 1-page PDF segments so Gemini receives an unmistakable text anchor
    // BEFORE every single page (preventing chunk relative page counting or offset errors).
    // Guard against shared-font bloat by falling back to 4-page sub-chunks only if needed.
    const avgOrigPageBytes = stampedBuffer.length / Math.max(1, pageCount);
    let useSinglePageParts = pageCount <= 80;

    if (useSinglePageParts) {
      const probeCount = Math.min(3, pageCount);
      let probeBytes = 0;
      const singleBuffers: Buffer[] = [];
      for (let i = 0; i < pageCount; i++) {
        const oneDoc = await PDFDocument.create();
        const [copied] = await oneDoc.copyPages(srcDoc, [i]);
        oneDoc.addPage(copied);
        const oneBytes = Buffer.from(await oneDoc.save());
        singleBuffers.push(oneBytes);
        if (i < probeCount) {
          probeBytes += oneBytes.length;
          if (
            i === probeCount - 1 &&
            probeBytes / probeCount > Math.max(550_000, avgOrigPageBytes * 2.2)
          ) {
            useSinglePageParts = false;
            break;
          }
        }
      }

      if (useSinglePageParts) {
        for (let i = 0; i < singleBuffers.length; i++) {
          const buf = singleBuffers[i];
          chunkedPdfs.push({
            base64Data: buf.toString('base64'),
            byteLength: buf.length,
            pageStart: i + 1,
            pageEnd: i + 1,
            totalPages: pageCount,
          });
        }
      }
    }

    if (!useSinglePageParts) {
      const SUB_CHUNK_PAGES = 4;
      for (let start = 0; start < pageCount; start += SUB_CHUNK_PAGES) {
        const end = Math.min(start + SUB_CHUNK_PAGES, pageCount);
        const indices = Array.from({ length: end - start }, (_, idx) => start + idx);
        const chunkDoc = await PDFDocument.create();
        const copiedPages = await chunkDoc.copyPages(srcDoc, indices);
        copiedPages.forEach((p) => chunkDoc.addPage(p));
        const buf = Buffer.from(await chunkDoc.save());
        chunkedPdfs.push({
          base64Data: buf.toString('base64'),
          byteLength: buf.length,
          pageStart: start + 1,
          pageEnd: end,
          totalPages: pageCount,
        });
      }
    }

    return { singlePages, chunkedPdfs };
  } catch {
    const b64 = buffer.toString('base64');
    return {
      singlePages: [
        {
          category,
          fileName,
          pageNumber: 1,
          totalPages: 1,
          mimeType: 'application/pdf',
          base64Data: b64,
        },
      ],
      chunkedPdfs: [
        {
          base64Data: b64,
          byteLength: buffer.length,
          pageStart: 1,
          pageEnd: 1,
          totalPages: 1,
        },
      ],
    };
  }
}

async function pagePartsToGeminiParts(pages: StoredPagePart[]) {
  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];

  const pdfCache = new Map<Buffer, PDFDocument>();

  for (const p of pages) {
    const label = CATEGORY_LABELS[p.category] || p.category.toUpperCase();
    if (p.textContent !== undefined) {
      parts.push({
        text: `\n[DOCUMENTO: ${label} | ARCHIVO: ${p.fileName} | PÁGINA ${p.pageNumber} de ${p.totalPages}]\n${p.textContent}\n[FIN DE PÁGINA]`,
      });
    } else if (p.stampedPdfBuffer) {
      try {
        let srcDoc = pdfCache.get(p.stampedPdfBuffer);
        if (!srcDoc) {
          srcDoc = await PDFDocument.load(p.stampedPdfBuffer, { ignoreEncryption: true });
          pdfCache.set(p.stampedPdfBuffer, srcDoc);
        }
        const singleDoc = await PDFDocument.create();
        const [copied] = await singleDoc.copyPages(srcDoc, [p.pageNumber - 1]);
        singleDoc.addPage(copied);
        const singleBytes = await singleDoc.save();
        parts.push({
          text: `\n>>> ARCHIVO: ${p.fileName} (${label}) | NÚMERO EXACTO DE PÁGINA DEL PDF ADJUNTO (paginaPdf): "${p.pageNumber}" de ${p.totalPages} <<<`,
        });
        parts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data: Buffer.from(singleBytes).toString('base64'),
          },
        });
      } catch {
        // Skip unreadable page
      }
    } else if (p.base64Data) {
      parts.push({
        text: `\n[DOCUMENTO: ${label} | ARCHIVO: ${p.fileName} | PÁGINA PDF ${p.pageNumber} de ${p.totalPages}]`,
      });
      parts.push({
        inlineData: {
          mimeType: p.mimeType,
          data: p.base64Data,
        },
      });
    }
  }
  return parts;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Falta configurar GEMINI_API_KEY en el entorno del servidor (Settings > Secrets).'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: GEMINI_REQUEST_TIMEOUT_MS,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isDailyQuotaError(msg: string): boolean {
  if (/per\s*day|GenerateRequestsPerDay|PerDay/i.test(msg)) return true;
  if (/retry in\s+\d+(?:\.\d+)?\s*h\b/i.test(msg)) return true;
  const delaySecMatch = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (delaySecMatch && Number(delaySecMatch[1]) > 180) return true;
  return false;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED') || raw.includes('quota')) {
    if (isDailyQuotaError(raw)) {
      return {
        status: 429,
        message:
          'Se alcanzó el límite diario de solicitudes gratuitas de tu clave Gemini. Configura una clave con facturación activa en Settings > Secrets o vuelve a intentarlo más tarde.',
      };
    }
    const retryMatch =
      raw.match(/retry in\s+([\d.]+)s/i) ||
      raw.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i);
    const waitSec = retryMatch ? Math.ceil(Number(retryMatch[1])) : 25;
    return {
      status: 429,
      message: `Se alcanzó temporalmente el límite de solicitudes por minuto de tu clave Gemini gratuita. Espera ${waitSec} segundos y vuelve a intentarlo, o configura una clave con facturación activa en Settings > Secrets.`,
    };
  }
  if (
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('high demand') ||
    raw.includes('overloaded') ||
    raw.includes('DEADLINE_EXCEEDED')
  ) {
    return {
      status: 503,
      message:
        'El servicio de análisis está experimentando alta demanda temporal (503). Se realizaron múltiples reintentos automáticos pero continúa saturado; intenta nuevamente en unos segundos.',
    };
  }
  return { status: 500, message: raw || 'Error al procesar con Gemini.' };
}

function sleepWithJitter(baseMs: number, maxJitterMs = 800): Promise<void> {
  const extra = maxJitterMs > 0 ? Math.floor(Math.random() * maxJitterMs) : 0;
  return new Promise((r) => setTimeout(r, baseMs + extra));
}

let lastGeminiCallAt = 0;
let rateLimitCooldownUntil = 0;
let hydrogenDailyExhaustedUntil = 0;
let liteDailyExhaustedUntil = 0;
const MIN_CALL_SPACING_MS = 400;
let geminiDispatchGate: Promise<void> = Promise.resolve();

function acquireGeminiDispatchSlot(
  onRetryStatus?: (message: string) => void
): Promise<void> {
  const prev = geminiDispatchGate;
  let releaseGate!: () => void;
  geminiDispatchGate = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  return prev.then(async () => {
    try {
      const now = Date.now();
      if (rateLimitCooldownUntil > now) {
        await waitWithProgress(
          rateLimitCooldownUntil - now,
          'Límite temporal de clave Gemini; reanudando automáticamente en',
          onRetryStatus
        );
      }
      const sinceLast = Date.now() - lastGeminiCallAt;
      if (sinceLast < MIN_CALL_SPACING_MS) {
        await sleepWithJitter(MIN_CALL_SPACING_MS - sinceLast, 180);
      }
      lastGeminiCallAt = Date.now();
    } finally {
      releaseGate();
    }
  });
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number
): Promise<T[]> {
  if (tasks.length === 0) return [];
  const results: T[] = new Array(tasks.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, concurrency), tasks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = nextIndex++;
        if (idx >= tasks.length) break;
        results[idx] = await tasks[idx]();
      }
    })
  );
  return results;
}

async function waitWithProgress(
  waitMs: number,
  messagePrefix: string,
  onRetryStatus?: (message: string) => void
): Promise<void> {
  let remainingMs = Math.max(0, waitMs);
  while (remainingMs > 0) {
    const secsLeft = Math.ceil(remainingMs / 1000);
    onRetryStatus?.(`${messagePrefix} (${secsLeft}s)...`);
    const slice = Math.min(4000, remainingMs);
    await new Promise((r) => setTimeout(r, slice));
    remainingMs -= slice;
  }
}

async function generateContentResilient(
  ai: GoogleGenAI,
  params: {
    contents: unknown;
    config: Record<string, unknown>;
  },
  onRetryStatus?: (message: string) => void,
  options?: { quickSplitMode?: boolean; preferFastModel?: boolean }
) {
  const rawThinking = (
    params.config.thinkingConfig as { thinkingLevel?: ThinkingLevel } | undefined
  )?.thinkingLevel;
  const primaryThinking =
    rawThinking === ThinkingLevel.MINIMAL ? ThinkingLevel.LOW : rawThinking || ThinkingLevel.MEDIUM;

  const is429Error = (msg: string) =>
    msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('quota');

  const isTransient503Error = (msg: string) =>
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('INTERNAL') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('fetch failed');

  const callModelOnce = async (
    model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite',
    thinkingLevel?: ThinkingLevel
  ) => {
    await acquireGeminiDispatchSlot(onRetryStatus);

    const configCopy = { ...params.config };
    if (model === 'gemini-4-hydrogen') {
      const safeLevel =
        thinkingLevel === ThinkingLevel.MINIMAL ? ThinkingLevel.LOW : thinkingLevel;
      if (safeLevel) {
        configCopy.thinkingConfig = { thinkingLevel: safeLevel };
      } else {
        delete configCopy.thinkingConfig;
      }
    } else {
      if (thinkingLevel) {
        configCopy.thinkingConfig = { thinkingLevel };
      } else {
        delete configCopy.thinkingConfig;
      }
    }

    const chain = getGeminiModelChain(model === 'gemini-4-hydrogen' ? 'strong' : 'fast');
    const now = Date.now();
    let candidates = chain.filter((m) => (modelUnavailableUntil.get(m) ?? 0) <= now);
    if (candidates.length === 0) {
      candidates = [...chain]
        .sort((a, b) => (modelUnavailableUntil.get(a) ?? 0) - (modelUnavailableUntil.get(b) ?? 0))
        .slice(0, 1);
    }

    let lastModelErr: unknown;
    for (let c = 0; c < candidates.length; c++) {
      const candidate = candidates[c];
      if (c > 0) await acquireGeminiDispatchSlot(onRetryStatus);
      const send = (config: Record<string, unknown>) =>
        ai.models.generateContent({
          model: candidate,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          contents: params.contents as any,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          config: config as any,
        });
      const startedAt = Date.now();
      try {
        try {
          const resp = await send(configCopy);
          console.log(`Gemini ${candidate} respondió en ${Date.now() - startedAt} ms`);
          return resp;
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          if (configCopy.thinkingConfig && /INVALID_ARGUMENT/.test(msg) && /thinking/i.test(msg)) {
            const { thinkingConfig: _omit, ...withoutThinking } = configCopy;
            return await send(withoutThinking);
          }
          throw err;
        }
      } catch (err: unknown) {
        lastModelErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        const skipMs = modelSkipDurationMs(msg);
        if (skipMs === null) throw err;
        modelUnavailableUntil.set(candidate, Date.now() + skipMs);
        console.warn(
          `Modelo ${candidate} falló tras ${Date.now() - startedAt} ms; se omite por ${Math.round(skipMs / 1000)}s.`
        );
        if (c < candidates.length - 1) {
          onRetryStatus?.(`Modelo ${candidate} sin cupo; cambiando a otro modelo gratuito...`);
        }
      }
    }
    throw lastModelErr;
  };

  let lastErr: unknown;
  let lastNonDailyErr: unknown = null;
  let hydrogen429Waits = 0;
  let lite429Waits = 0;

  const isModelDailyExhausted = (m: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite') =>
    (m === 'gemini-4-hydrogen' && hydrogenDailyExhaustedUntil > Date.now()) ||
    (m === 'gemini-3.5-flash-lite' && liteDailyExhaustedUntil > Date.now());

  const preferLitePrimary = options?.preferFastModel !== false;

  const fullQueue: Array<{
    model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';
    thinkingLevel?: ThinkingLevel;
    delayOn503Ms: number;
  }> = preferLitePrimary
    ? options?.quickSplitMode
      ? [
          { model: 'gemini-3.5-flash-lite', thinkingLevel: primaryThinking, delayOn503Ms: 800 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.LOW, delayOn503Ms: 1400 },
          { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayOn503Ms: 1600 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayOn503Ms: 0 },
        ]
      : [
          { model: 'gemini-3.5-flash-lite', thinkingLevel: primaryThinking, delayOn503Ms: 1000 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.LOW, delayOn503Ms: 1600 },
          { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayOn503Ms: 2200 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayOn503Ms: 3200 },
          { model: 'gemini-4-hydrogen', thinkingLevel: primaryThinking, delayOn503Ms: 4200 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: undefined, delayOn503Ms: 0 },
        ]
    : options?.quickSplitMode
      ? [
          { model: 'gemini-4-hydrogen', thinkingLevel: primaryThinking, delayOn503Ms: 900 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.LOW, delayOn503Ms: 1500 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayOn503Ms: 0 },
        ]
      : [
          { model: 'gemini-4-hydrogen', thinkingLevel: primaryThinking, delayOn503Ms: 1000 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.LOW, delayOn503Ms: 1800 },
          {
            model: 'gemini-4-hydrogen',
            thinkingLevel:
              primaryThinking === ThinkingLevel.HIGH ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
            delayOn503Ms: 2800,
          },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayOn503Ms: 3800 },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MEDIUM, delayOn503Ms: 0 },
        ];

  const filteredQueue = fullQueue.filter((s) => !isModelDailyExhausted(s.model));
  const executionQueue = filteredQueue.length > 0 ? filteredQueue : fullQueue;

  for (let i = 0; i < executionQueue.length; i++) {
    const step = executionQueue[i];
    if (isModelDailyExhausted(step.model)) {
      const hasAnyAvailableRemaining = executionQueue.some(
        (cand, idx) => idx > i && !isModelDailyExhausted(cand.model)
      );
      if (hasAnyAvailableRemaining) {
        continue;
      }
      if (lastNonDailyErr) {
        throw lastNonDailyErr;
      }
      if (lastErr) {
        throw lastErr;
      }
    }
    const hasNext = executionQueue.some(
      (cand, idx) => idx > i && !isModelDailyExhausted(cand.model)
    );

    try {
      return await callModelOnce(step.model, step.thinkingLevel);
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);

      if (is429Error(msg)) {
        if (isDailyQuotaError(msg)) {
          const skipForMs = 30 * 60 * 1000;
          if (step.model === 'gemini-4-hydrogen') {
            hydrogenDailyExhaustedUntil = Date.now() + skipForMs;
          } else {
            liteDailyExhaustedUntil = Date.now() + skipForMs;
          }
          const altIndex = executionQueue.findIndex(
            (candidate, idx) =>
              idx > i && candidate.model !== step.model && !isModelDailyExhausted(candidate.model)
          );
          if (altIndex !== -1) {
            onRetryStatus?.('Cambiando automáticamente a canal alternativo disponible...');
            i = altIndex - 1;
            continue;
          }
          if (lastNonDailyErr) throw lastNonDailyErr;
          throw err;
        }

        lastNonDailyErr = err;
        const retryMatch =
          msg.match(/retry in\s+([\d.]+)s/i) ||
          msg.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i);
        const requestedWaitSec = retryMatch ? Math.ceil(Number(retryMatch[1])) : 25;

        if (
          step.model === 'gemini-4-hydrogen' &&
          hydrogen429Waits < 4 &&
          requestedWaitSec <= 75
        ) {
          hydrogen429Waits++;
          const waitMs = Math.min(78000, Math.max(8000, requestedWaitSec * 1000 + 2500));
          const targetCooldown = Math.max(rateLimitCooldownUntil, Date.now() + waitMs);
          rateLimitCooldownUntil = targetCooldown;
          await waitWithProgress(
            Math.max(1000, targetCooldown - Date.now()),
            'Límite temporal de clave Gemini; reanudando automáticamente en',
            onRetryStatus
          );
          i--;
          continue;
        }

        if (
          step.model === 'gemini-3.5-flash-lite' &&
          lite429Waits < 4 &&
          requestedWaitSec <= 75
        ) {
          lite429Waits++;
          const waitMs = Math.min(78000, Math.max(8000, requestedWaitSec * 1000 + 2500));
          const targetCooldown = Math.max(rateLimitCooldownUntil, Date.now() + waitMs);
          rateLimitCooldownUntil = targetCooldown;
          await waitWithProgress(
            Math.max(1000, targetCooldown - Date.now()),
            'Límite temporal por minuto de clave Gemini; reanudando automáticamente en',
            onRetryStatus
          );
          i--;
          continue;
        }

        const altIndex = executionQueue.findIndex(
          (candidate, idx) =>
            idx > i && candidate.model !== step.model && !isModelDailyExhausted(candidate.model)
        );
        if (altIndex !== -1) {
          onRetryStatus?.(
            'Límite de solicitudes en canal principal; cambiando a canal alternativo...'
          );
          await sleepWithJitter(1000, 300);
          i = altIndex - 1;
          continue;
        }

        throw err;
      }

      lastNonDailyErr = err;

      if (isTransient503Error(msg) && hasNext) {
        const jitter = Math.floor(Math.random() * 900);
        await waitWithProgress(
          step.delayOn503Ms + jitter,
          `Alta demanda temporal (503); reintentando automáticamente (${i + 1}/${executionQueue.length - 1}) en`,
          onRetryStatus
        );
        continue;
      }

      if (hasNext && (msg.includes('400') || msg.includes('404') || msg.includes('INVALID_ARGUMENT'))) {
        continue;
      }

      throw err;
    }
  }

  throw lastNonDailyErr ?? lastErr;
}

function parseSpanishDateToUtcServer(s: string): number | null {
  const clean = (s || '').trim();
  const dmy = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const d = Number(dmy[1]);
    const mo = Number(dmy[2]);
    let y = Number(dmy[3]);
    if (y < 100) y += y >= 50 ? 1900 : 2000;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return Date.UTC(y, mo - 1, d);
  }
  const ymd = clean.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    const y = Number(ymd[1]);
    const mo = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return Date.UTC(y, mo - 1, d);
  }
  return null;
}

function calculateDaysBetweenServer(del: string, al: string): number {
  const s = parseSpanishDateToUtcServer(del);
  const e = parseSpanishDateToUtcServer(al);
  if (s === null || e === null) return 0;
  return Math.max(0, Math.round((e - s) / 86400000));
}

function compareExperiencesByDateDescServer(
  a: { del: string; al: string; paginaPdf?: string },
  b: { del: string; al: string; paginaPdf?: string }
): number {
  const aAl = parseSpanishDateToUtcServer(a.al);
  const bAl = parseSpanishDateToUtcServer(b.al);
  const aDel = parseSpanishDateToUtcServer(a.del);
  const bDel = parseSpanishDateToUtcServer(b.del);
  const aPrimary = aAl ?? aDel;
  const bPrimary = bAl ?? bDel;

  if (aPrimary !== null && bPrimary !== null && bPrimary !== aPrimary) {
    return bPrimary - aPrimary;
  }
  if (aPrimary !== null && bPrimary === null) return -1;
  if (aPrimary === null && bPrimary !== null) return 1;

  if (aDel !== null && bDel !== null && bDel !== aDel) {
    return bDel - aDel;
  }

  const parsePg = (p?: string) => {
    const m = (p || '').match(/\d+/);
    return m ? Number(m[0]) : 9999;
  };
  return parsePg(a.paginaPdf) - parsePg(b.paginaPdf);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  async function ingestSingleFileIntoState(
    state: UploadSessionState,
    category: string,
    file: Express.Multer.File
  ) {
    const label = CATEGORY_LABELS[category] || category.toUpperCase();
    const mime = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype;
    const lowerName = file.originalname.toLowerCase();

    if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
      const { singlePages, chunkedPdfs } = await preparePdfDocument(
        file.buffer,
        category,
        file.originalname
      );
      state.allStoredPages.push(...singlePages);
      state.docSummaryList.push({
        categoria: category.toUpperCase(),
        nombreArchivo: file.originalname,
        paginasPdf: singlePages.length,
        resumen: `${singlePages.length} página(s) PDF numeradas [PAG PDF]`,
      });

      for (const chunk of chunkedPdfs) {
        const pageHeader =
          chunk.pageStart === chunk.pageEnd
            ? `\n>>> ARCHIVO: ${file.originalname} (${label}) | NÚMERO EXACTO DE PÁGINA DEL PDF ADJUNTO (paginaPdf): "${chunk.pageStart}" de ${chunk.totalPages} <<<`
            : `\n>>> ARCHIVO: ${file.originalname} (${label}) | PÁGINAS EXACTAS DEL PDF ADJUNTO: "${chunk.pageStart}" a "${chunk.pageEnd}" de ${chunk.totalPages} (usa el recuadro [PAG PDF: X]) <<<`;
        state.packedSegments.push({
          category,
          fileName: file.originalname,
          pageStart: chunk.pageStart,
          pageEnd: chunk.pageEnd,
          pagesCount: chunk.pageEnd - chunk.pageStart + 1,
          byteLength: chunk.byteLength,
          parts: [
            { text: pageHeader },
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: chunk.base64Data,
              },
            },
          ],
        });
      }
    } else if (SUPPORTED_IMAGE_MIMES.has(mime)) {
      const b64 = file.buffer.toString('base64');
      state.allStoredPages.push({
        category,
        fileName: file.originalname,
        pageNumber: 1,
        totalPages: 1,
        mimeType: mime,
        base64Data: b64,
      });
      state.docSummaryList.push({
        categoria: category.toUpperCase(),
        nombreArchivo: file.originalname,
        paginasPdf: 1,
        resumen: 'Imagen indexada',
      });
      state.packedSegments.push({
        category,
        fileName: file.originalname,
        pageStart: 1,
        pageEnd: 1,
        pagesCount: 1,
        byteLength: file.buffer.length,
        parts: [
          {
            text: `\n[DOCUMENTO: ${label} | ARCHIVO: ${file.originalname}]`,
          },
          { inlineData: { mimeType: mime, data: b64 } },
        ],
      });
    } else if (
      mime === 'text/plain' ||
      mime === 'text/csv' ||
      mime === 'application/json' ||
      lowerName.endsWith('.txt') ||
      lowerName.endsWith('.csv')
    ) {
      const txt = file.buffer.toString('utf-8');
      state.allStoredPages.push({
        category,
        fileName: file.originalname,
        pageNumber: 1,
        totalPages: 1,
        mimeType: 'text/plain',
        textContent: txt,
      });
      state.docSummaryList.push({
        categoria: category.toUpperCase(),
        nombreArchivo: file.originalname,
        paginasPdf: 1,
        resumen: 'Texto indexado',
      });
      state.packedSegments.push({
        category,
        fileName: file.originalname,
        pageStart: 1,
        pageEnd: 1,
        pagesCount: 1,
        byteLength: Buffer.byteLength(txt, 'utf-8'),
        parts: [
          {
            text: `\n[DOCUMENTO: ${label} | ARCHIVO: ${file.originalname}]\n${txt}`,
          },
        ],
      });
    } else if (
      mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      lowerName.endsWith('.xlsx')
    ) {
      const sheetText = await extractTextFromXlsxBuffer(file.buffer);
      state.allStoredPages.push({
        category,
        fileName: file.originalname,
        pageNumber: 1,
        totalPages: 1,
        mimeType: 'text/plain',
        textContent: sheetText,
      });
      state.docSummaryList.push({
        categoria: category.toUpperCase(),
        nombreArchivo: file.originalname,
        paginasPdf: 1,
        resumen: 'Hoja Excel indexada',
      });
      state.packedSegments.push({
        category,
        fileName: file.originalname,
        pageStart: 1,
        pageEnd: 1,
        pagesCount: 1,
        byteLength: Buffer.byteLength(sheetText, 'utf-8'),
        parts: [
          {
            text: `\n[EXCEL: ${label} | ARCHIVO: ${file.originalname}]\n${sheetText}`,
          },
        ],
      });
    } else {
      state.skippedFiles.push(`${file.originalname} (${mime || 'formato no compatible'})`);
    }
  }

  async function runExtractionPipeline(
    state: UploadSessionState,
    sessionId: string,
    onProgress?: (msg: string) => void
  ) {
    if (state.allStoredPages.length === 0) {
      throw new Error(
        state.skippedFiles.length > 0
          ? `Archivos no compatibles: ${state.skippedFiles.join(', ')}. Usa PDF, PNG, JPG, TXT, CSV o XLSX.`
          : 'No se adjuntó ningún archivo para analizar.'
      );
    }

    pruneOldSessions();
    sessionStore.set(sessionId, {
      createdAt: Date.now(),
      pages: state.allStoredPages,
    });

    const ai = getGeminiClient();

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        datosGenerales: {
          type: Type.OBJECT,
          properties: {
            areaUsuaria: { type: Type.STRING },
            descripcionServicio: { type: Type.STRING },
            numeroExpediente: { type: Type.STRING },
            nombreProveedor: { type: Type.STRING },
            rucProveedor: { type: Type.STRING },
            elaboradoPor: { type: Type.STRING },
            fuentes: { type: Type.STRING },
          },
          required: [
            'areaUsuaria',
            'descripcionServicio',
            'numeroExpediente',
            'nombreProveedor',
            'rucProveedor',
            'elaboradoPor',
            'fuentes',
          ],
        },
        requisitosTdr: {
          type: Type.OBJECT,
          properties: {
            tdrExperienciaGeneral: { type: Type.STRING },
            experienciaGeneralMinAnos: { type: Type.NUMBER, nullable: true },
            tdrExperienciaEspecifica: { type: Type.STRING },
            experienciaEspecificaMinAnos: { type: Type.NUMBER, nullable: true },
            tdrFormacionAcademica: { type: Type.STRING },
            detalleSuneduMinedu: { type: Type.STRING },
          },
          required: [
            'tdrExperienciaGeneral',
            'tdrExperienciaEspecifica',
            'tdrFormacionAcademica',
            'detalleSuneduMinedu',
          ],
        },
        hallazgosExperiencia: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              entidad: { type: Type.STRING },
              nombrePuesto: { type: Type.STRING },
              del: { type: Type.STRING },
              al: { type: Type.STRING },
              paginaPdf: { type: Type.STRING },
              folioImpreso: { type: Type.STRING },
              tipoDocumentoSustento: { type: Type.STRING },
              esDocumentoSustentatorioConMembreteYFirma: { type: Type.BOOLEAN },
              tieneConformidadOCertificadoTrabajo: { type: Type.BOOLEAN },
              incluirGeneral: { type: Type.BOOLEAN },
              incluirEspecifica: { type: Type.BOOLEAN },
              justificacionIa: { type: Type.STRING },
              alerta: { type: Type.STRING },
            },
            required: [
              'entidad',
              'nombrePuesto',
              'del',
              'al',
              'paginaPdf',
              'folioImpreso',
              'tipoDocumentoSustento',
              'esDocumentoSustentatorioConMembreteYFirma',
              'tieneConformidadOCertificadoTrabajo',
              'incluirGeneral',
              'incluirEspecifica',
              'justificacionIa',
              'alerta',
            ],
          },
        },
        hallazgosFormacion: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              terminoReferencia: { type: Type.STRING },
              acreditacion: { type: Type.STRING },
              paginaPdf: { type: Type.STRING },
              folioImpreso: { type: Type.STRING },
              cumpleTdr: { type: Type.BOOLEAN },
              tieneSustentoDocumentado: { type: Type.BOOLEAN },
              detalleIa: { type: Type.STRING },
            },
            required: [
              'terminoReferencia',
              'acreditacion',
              'paginaPdf',
              'folioImpreso',
              'cumpleTdr',
              'tieneSustentoDocumentado',
              'detalleIa',
            ],
          },
        },
        propuesta: {
          type: Type.OBJECT,
          properties: {
            montoPropuesta: { type: Type.STRING },
            plazoEjecucion: { type: Type.STRING },
            formaPago: { type: Type.STRING },
            fuente: { type: Type.STRING },
          },
          required: ['montoPropuesta', 'plazoEjecucion', 'formaPago', 'fuente'],
        },
        diagnosticoGeneral: { type: Type.STRING },
        observaciones: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: [
        'datosGenerales',
        'requisitosTdr',
        'hallazgosExperiencia',
        'hallazgosFormacion',
        'propuesta',
        'diagnosticoGeneral',
        'observaciones',
      ],
    };

    const buildInstruction = (extraContext = '') => `Eres un especialista en contrataciones públicas del Estado Peruano (órdenes de servicio, TDR, evaluación curricular).
Analiza minuciosamente TODAS Y CADA UNA de las páginas adjuntas de principio a fin. Cada página de los archivos PDF tiene impreso un recuadro azul con el número real de página del PDF: [PAG PDF: X].

REGLAS ESTRICTAS:
1. DATOS GENERALES:
   - "areaUsuaria": Área usuaria completa del TDR en MAYÚSCULAS.
   - "descripcionServicio": Copia ÍNTEGRA, COMPLETA Y TEXTUAL toda la Denominación de la Contratación / Nombre completo del Servicio / Objeto del TDR en MAYÚSCULAS (todas las líneas sin cortar, abreviar ni resumir). NUNCA pongas aquí solo el código de expediente.
   - "numeroExpediente": Código ÍNTEGRO Y COMPLETO del Expediente / Hoja de Trámite / SGD tal como aparece en el TDR, Formatos **o en el nombre del archivo del TDR (ARCHIVO: ...)**, SIN RECORTAR PREFIJOS NI PARTES (por ejemplo, si aparece "DVPSDA-DGESEP20260001195" o "DGESEP20260001195" en el encabezado, pie o nombre del archivo TDR, copia el código completo). **NUNCA escribas "NO ESPECIFICADO"**; si no existe en los documentos ni en el nombre de archivo, deja "".
   - "nombreProveedor" y "rucProveedor": Desde Consulta RUC, Formatos o CV en MAYÚSCULAS.
   - "elaboradoPor": pon siempre "LEONARDO TRUJILLO VILCA" (NUNCA pongas "SISTEMA IA" ni "IA").
   - "fuentes": dónde leíste cada dato (ej. "TDR [PAG PDF: 1], RUC [PAG PDF: 1]").
2. REQUISITOS DEL TDR:
   - "tdrExperienciaGeneral": requisito literal de experiencia general del TDR y "experienciaGeneralMinAnos" (número en años, ej. 1.5).
   - "tdrExperienciaEspecifica": requisito literal de experiencia específica del TDR y "experienciaEspecificaMinAnos" (número en años, ej. 0.5).
   - "tdrFormacionAcademica": requisito literal EXACTO de formación académica del TDR en MAYÚSCULAS (copiado textualmente del TDR sin parafrasear ni abreviar).
   - "detalleSuneduMinedu": Si se adjuntó reporte SUNEDU o MINEDU, transcribe TODOS los niveles/grados que figuren en ese reporte (EGRESADO, BACHILLER, TITULADO, etc.) con su carrera y su FECHA exacta, separados por salto de línea "\\n". Si no hay reporte SUNEDU/MINEDU, deja "".
3. EXPERIENCIAS DEL CV ("hallazgosExperiencia"):
   - CRITERIOS OBLIGATORIOS DE ACEPTACIÓN (DOCUMENTOS SUSTENTATORIOS VÁLIDOS):
     * IGNORA TOTALMENTE el CV Descriptivo / Hoja de Vida / Resumen Curricular / Cuadro Resumen / Relación de Experiencias redactado por el propio postor (normalmente en las primeras hojas del CV, ej. folios/páginas 1, 2, 3, 4, 5), donde se listan trabajos o fechas en cuadros o texto de parte, INCLUSO si lleva la firma del propio proveedor/postor al pie. Eso NO es documento sustentatorio.
     * PARA QUE UNA EXPERIENCIA SEA CONSIDERADA, el documento en la hoja DEBE cumplir TODOS los criterios:
       1) Ser ÚNICAMENTE **Certificado de Trabajo**, **Constancia de Trabajo**, **Constancia de Prestación de Servicios**, **Constancia de Prestación**, **Constancia de Servicio(s)** o **Certificado de Prestación de Servicios** (u otro documento equivalente distinto a órdenes y contratos) emitido por la ENTIDAD O EMPRESA EMPLEADORA ("esDocumentoSustentatorioConMembreteYFirma": true, "tieneConformidadOCertificadoTrabajo": true).
       2) Tener MEMBRETE o identificación oficial visible de la entidad/empresa empleadora emisora.
       3) Tener FIRMA(S) (y sello si aplica) del funcionario/autoridad de la entidad/empresa empleadora (NUNCA basta la firma del postor).
       4) Tener fechas reales de inicio ("del") y fin ("al") verificables para poder calcular los días trabajados.
     * Si una página es CV descriptivo (como cuadros resumen en pág. 4 o 5), o NO tiene membrete ni firmas de la entidad empleadora, NO LA EXTRAIGAS (o marca "esDocumentoSustentatorioConMembreteYFirma": false).
   - REVISIÓN EXHAUSTIVA PÁGINA POR PÁGINA DE CERTIFICADOS Y CONSTANCIAS:
     * Revisa minuciosamente CADA HOJA de principio a fin (especialmente páginas finales como 20, 21, 22, 23, etc., leyendo desde el encabezado hasta la última línea inferior).
     * Si en UNA MISMA PÁGINA o FOLIO (por ejemplo página/folio 22) aparecen 2, 3 o más constancias/certificados sustentatorios con membrete y firma distintos, o una tabla/cuadro dentro de un certificado/constancia firmada por la entidad con varios periodos o cargos, EXTRAE ABSOLUTAMENTE TODOS Y CADA UNO por separado SIN OMITIR NINGUNO.
     * Si un certificado/constancia firmada por la entidad detalla varios periodos o cargos distintos, EXTRAE cada periodo laboral por separado.
     * En "tipoDocumentoSustento" escribe únicamente el nombre real del documento evaluado (ej. "CERTIFICADO DE TRABAJO", "CONSTANCIA DE PRESTACIÓN DE SERVICIOS", "CONSTANCIA DE SERVICIO", "CONSTANCIA DE TRABAJO"). Si el documento en sí es una Orden de Servicio o un Contrato, NO lo extraigas. (Nota: si una Constancia de Prestación de Servicios o Certificado menciona en su texto el número de O/S o contrato como referencia, SÍ es válida porque el documento es la Constancia/Certificado).
   - EXCLUSIONES OBLIGATORIAS (NO EXTRAER EN "hallazgosExperiencia"):
     * **NO CONSIDERAR ÓRDENES DE SERVICIO (O/S) NI CONTRATOS** (ni contratos de locación de servicios, CAS, adendas, ni órdenes de servicio solas o con actas de conformidad/RHE/SIAF). ESOS OMITIRLOS SIEMPRE; solo considerar Certificados de Trabajo, Constancias de Prestación de Servicios, Constancias de Trabajo o Constancias de Servicio.
     * NO tomar en consideración lo descriptivo (Hoja de Vida / CV Descriptivo / Cuadro Resumen en págs. 1-5) ni documentos sin membrete o sin firmas de la entidad empleadora.
     * NO tomar en consideración CONSTANCIAS DE PARTICIPACIÓN ni CONSTANCIAS de cursos, talleres, seminarios, congresos, charlas, capacitaciones, ponencias, asistencia, voluntariado, estudios o egresado, ni DIPLOMADOS.
     * NO tomar en consideración NADA del CUL (Certificado Único Laboral / CERTIJOVEN / CERTIADULTO), ni para experiencia ni para formación.
     * NO tomar en consideración RECIBOS POR HONORARIOS (RHE / Recibos por Honorarios Electrónicos) ni reportes SIAF.
   - NO REPETIR FECHAS DE EXPERIENCIA (ELEGIR SOLO 1 EL DE MAYOR DETALLE):
     * Si para un mismo periodo o fechas ("del" y "al") existen dos o más documentos distintos en el CV, NO los repitas: devuelve **SOLO 1 registro**, seleccionando obligatoriamente el documento (Certificado o Constancia) y el cargo que tenga **MAYOR DETALLE** (especialmente el que indique el nombre completo del cargo/servicio y el proyecto/obra/programa).
   - "nombrePuesto" (CRITERIO DE MAYOR DETALLE + PROYECTO): Copia en MAYÚSCULAS el **nombre COMPLETO del cargo, puesto u objeto del servicio** tal como figura en el certificado o constancia, SIN ABREVIAR NI RECORTAR. **OBLIGATORIO**: Si el documento detalla un **PROYECTO**, programa, obra, componente, meta, actividad, dirección/área operativa o más detalles del servicio/funciones, **PONLO COMPLETO junto al cargo** (ej. "ESPECIALISTA EN REDES - PROYECTO: MEJORAMIENTO DE LOS SERVICIOS...", "ASISTENTE ADMINISTRATIVO - PROYECTO: ..."). Ten criterio para conservar siempre la descripción más detallada.
   - "del" y "al": formato D/M/YYYY (ej. "17/4/2006"). Lee las fechas directamente en el cuerpo del documento firmado.
   - "paginaPdf": lee el recuadro azul [PAG PDF: X] impreso en esa hoja donde está el certificado/constancia con membrete y firma (ej. "22").
   - "folioImpreso": ÚNICAMENTE si la hoja escaneada tiene un número de FOLIACIÓN física manuscrito o sellado propio del expediente (ej. "FOLIO 044", "Fol. 51"). Si la hoja NO tiene folio físico manuscrito/sellado, deja OBLIGATORIAMENTE "" (VACÍO). NUNCA pongas "1", "2", números de ítem, años (2024), fechas ni números de O/S cuando no exista folio físico real.
   - CRITERIO DE DECISIÓN ENTRE EXPERIENCIA GENERAL Y ESPECÍFICA:
     * "incluirGeneral": EN EXPERIENCIA GENERAL SÍ VA TODO LO DOCUMENTADO Y VÁLIDO. Marca "incluirGeneral": true para TODAS las experiencias laborales válidas acreditadas con Certificado de Trabajo / Constancia de Prestación / Constancia de Servicio (salvo exclusiones prohibidas).
     * "incluirEspecifica": VALIDACIÓN INTELIGENTE CON LA IA. Evalúa cuidadosamente las funciones, cargo, proyecto y servicio real de cada experiencia documentada frente a "tdrExperienciaEspecifica" y "descripcionServicio". Marca "incluirEspecifica": true para las experiencias que cumplen directamente o que pueden corresponder/asimilarse funcionalmente a lo solicitado como Experiencia Específica en el TDR; marca false si solo corresponde a Experiencia General.
    - "justificacionIa": decisión breve (máx. 18 palabras, sin saltos de línea ni repeticiones) indicando si aplica a General/Específica y [PAG PDF: X].
    - "alerta": señala en máx. 12 palabras solo si hay duda de legibilidad o fecha (si no hay problemas, deja "").
    - Orden cronológico: devuelve las experiencias ordenadas de la fecha más RECIENTE a la más ANTIGUA.
4. FORMACIÓN ACADÉMICA ("hallazgosFormacion"):
   - PROHIBICIONES ABSOLUTAS:
     * NO considerar NADA del CUL (Certificado Único Laboral / CERTIJOVEN / CERTIADULTO) para la formación académica.
     * NO considerar NADA del CV Descriptivo / Hoja de Vida / Ficha Resumen (especialmente la página 1 del CV si solo lista el grado en texto sin diploma escaneado).
     * PROHIBIDO incluir DIPLOMADOS, especializaciones, cursos, talleres, seminarios o certificados de capacitación.
   - DOCUMENTACIÓN VÁLIDA ("tieneSustentoDocumentado"):
     * Marca "tieneSustentoDocumentado": true ÚNICAMENTE si en esa misma hoja [PAG PDF: X] del CV aparece físicamente escaneado el DIPLOMA oficial, TÍTULO profesional, GRADO de Bachiller o CONSTANCIA DE EGRESADO emitida por la universidad/instituto (con membrete oficial, sellos y firmas de autoridades académicas).
     * Si en la página 1 (o primeras páginas) solo se menciona el grado en texto o cuadro resumen sin diploma escaneado ni constancia firmada, NO la agregues en "hallazgosFormacion" (o marca "tieneSustentoDocumentado": false).
     * La ÚNICA excepción permitida sin diploma escaneado es el **Reporte oficial de SUNEDU o MINEDU** como complemento informativo.
   - REGLA DE ORO DEL FOLIO / PÁGINA (LA QUE MANDA ES EL CV, NO REPORTES):
     * "paginaPdf" y "folioImpreso": DEBE corresponder **EXCLUSIVAMENTE al CV Documentado** (la página [PAG PDF: X] del archivo del CV donde está escaneado el diploma, título o constancia con membrete y firma). **PROHIBIDO poner la página o folio del Reporte de SUNEDU/MINEDU ni del CUL, y PROHIBIDO poner página 1 si en la página 1 solo hay CV descriptivo sin sustento.**
     * SOLO EL CV TIENE QUE IR EN EL FOLIO: El reporte SUNEDU/MINEDU sirve únicamente para **complementar** la información (por ejemplo, completar las fechas de Egresado, Bachiller y Titulado). Si un grado figura en el CV y también en SUNEDU/MINEDU, genera UN registro con el "paginaPdf" y "folioImpreso" del **CV** (donde está el diploma escaneado) y complementa la descripción con las fechas del reporte SUNEDU/MINEDU.
     * Si el grado solo aparece en el Reporte SUNEDU/MINEDU y NO existe diploma escaneado en el CV, deja "paginaPdf": "" y "folioImpreso": "" (nunca pongas página 1 ni la página del reporte como folio).
   - UN SOLO REGISTRO: "hallazgosFormacion" debe tener como máximo UN registro: el grado/título documentado que corresponde al requisito del TDR (si hay varios, elige el que cumple el TDR; si varios lo cumplen, el de mayor nivel). No repitas el mismo grado en varias filas.
   - IMPORTANTE: Solo agrega registros en "hallazgosFormacion" cuando encuentres documentos académicos reales (NO crees filas vacías sin "acreditacion" cuando solo estés leyendo el TDR).
   - SI SE ADJUNTÓ REPORTE DE SUNEDU / MINEDU:
     * En "requisitosTdr.detalleSuneduMinedu", resume los niveles obtenidos con sus fechas exactas (Egresado, Bachiller, Titulado).
     * En "hallazgosFormacion" (al evaluar el CV), complementa "acreditacion" (en MAYÚSCULAS) poniendo EGRESADO, BACHILLER y TITULADO con sus respectivas FECHAS de obtención/diploma (ej. "BACHILLER EN CONTABILIDAD (FECHA: 15/06/2018)\\nTITULADO: TÍTULO PROFESIONAL DE CONTADOR PÚBLICO (FECHA: 20/11/2019)"), manteniendo siempre como folio/página únicamente la hoja del diploma escaneado en el **CV Documentado**.
   - EN CASO NO SE TENGA SUNEDU / MINEDU:
     * En "hallazgosFormacion", detalla en "acreditacion" únicamente lo que tenga documentado el CV (Título Profesional, Grado de Bachiller, Título Técnico o Constancia de Egresado con firma y membrete) INDICANDO OBLIGATORIAMENTE LA FECHA EN QUE OBTUVO EL GRADO O TÍTULO según el documento del CV (ej. "TÍTULO PROFESIONAL DE INGENIERO AGRÓNOMO (FECHA DE OBTENCIÓN: 12/08/2019)").
   - En cada registro de "hallazgosFormacion":
     * "terminoReferencia": DEBE ser IGUAL (copia literal exacta en MAYÚSCULAS) al requisito de "tdrFormacionAcademica" del TDR.
     * "paginaPdf": únicamente la página [PAG PDF: X] del diploma/constancia escaneada en el **CV Documentado** (NUNCA página 1 descriptiva ni páginas de reportes SUNEDU/MINEDU o CUL).
     * "folioImpreso": únicamente si la hoja del diploma en el **CV Documentado** tiene folio físico manuscrito/sellado real; si no tiene, deja "".
     * "cumpleTdr": true si cumple el TDR, false si difiere.
     * "detalleIa": comparación breve (máx. 25 palabras) entre la documentación del CV (y el complemento SUNEDU/MINEDU si existe) y el TDR.
5. PROPUESTA ("propuesta") — PRIORIDAD ABSOLUTA A LOS FORMATOS DEL PROVEEDOR:
   - Revisa TODAS las páginas de FORMATOS / ANEXOS / COTIZACIÓN / PROPUESTA ECONÓMICA / DECLARACIÓN JURADA / CARTA DE OFERTA / TDR buscando importes, totales, precios unitarios/totales, montos en números o letras ("S/", "SOLES", "TOTAL", "MONTO", "OFERTA ECONÓMICA").
   - "montoPropuesta": copia el monto total ofertado en los Formatos/Cotización (ej. "S/ 3,800.00"). NUNCA escribas "NO ESPECIFICADO" si existe un monto en los documentos; si en este bloque no aparece ningún monto, deja "" (vacío).
   - "plazoEjecucion": copia EXACTAMENTE en MAYÚSCULAS lo que indican los FORMATOS sobre el plazo de ejecución (ej. "30 DÍAS CALENDARIO", "HASTA 45 DÍAS CALENDARIO").
   - "formaPago": copia EXACTAMENTE en MAYÚSCULAS lo que indican los FORMATOS sobre la forma de pago (ej. "EN UN SOLO PAGO PREVIA CONFORMIDAD", "EN 02 ARMADAS", "PAGO MENSUAL", "SEGÚN TÉRMINOS DE REFERENCIA").
   - "fuente": indica brevemente qué Formato/Anexo y [PAG PDF: X] contiene esa información.
6. "diagnosticoGeneral": Resumen conciso en español (máx. 60 palabras, sin repeticiones) sobre lo encontrado y qué debe verificar el usuario.
   REGLA DE FORMATO JSON: Devuelve JSON válido y compacto; NUNCA repitas texto, caracteres ni espacios en ningún campo.
${extraContext}`;

    const mergedResult = {
      datosGenerales: {
        areaUsuaria: '',
        descripcionServicio: '',
        numeroExpediente: '',
        nombreProveedor: '',
        rucProveedor: '',
        elaboradoPor: 'LEONARDO TRUJILLO VILCA',
        fuentes: '',
      },
      requisitosTdr: {
        tdrExperienciaGeneral: '',
        experienciaGeneralMinAnos: null as number | null,
        tdrExperienciaEspecifica: '',
        experienciaEspecificaMinAnos: null as number | null,
        tdrFormacionAcademica: '',
        detalleSuneduMinedu: '',
      },
      hallazgosExperiencia: [] as Array<{
        entidad: string;
        nombrePuesto: string;
        del: string;
        al: string;
        paginaPdf: string;
        folioImpreso: string;
        tipoDocumentoSustento?: string;
        esDocumentoSustentatorioConMembreteYFirma?: boolean;
        tieneConformidadOCertificadoTrabajo?: boolean;
        incluirGeneral: boolean;
        incluirEspecifica: boolean;
        justificacionIa: string;
        alerta: string;
      }>,
      hallazgosFormacion: [] as Array<{
        terminoReferencia: string;
        acreditacion: string;
        paginaPdf: string;
        folioImpreso: string;
        cumpleTdr: boolean;
        tieneSustentoDocumentado?: boolean;
        detalleIa: string;
      }>,
      propuesta: {
        montoPropuesta: '',
        plazoEjecucion: '',
        formaPago: '',
        fuente: '',
      },
      diagnosticoGeneral: '',
      observaciones: [] as string[],
    };

    const hasSuneduFiles = state.packedSegments.some((s) => s.category === 'sunedu');

    // Split segments into Stage 1 (TDR, RUC, Formatos, SUNEDU/MINEDU) and Stage 2 (CV experience chunks in parallel!)
    const isBaseSegment = (seg: PackedSegment): boolean => {
      if (
        seg.category === 'tdr' ||
        seg.category === 'ruc' ||
        seg.category === 'formatos' ||
        seg.category === 'sunedu'
      ) {
        return true;
      }
      if (seg.category === 'todos') {
        if (/tdr|t[eé]rmino|requerimiento|ruc|sunat|formato|cotiz|anexo|propuesta|sunedu|minedu/i.test(seg.fileName)) {
          return true;
        }
        return seg.pageStart <= 8;
      }
      return false;
    };

    let baseSegments = state.packedSegments.filter(isBaseSegment);
    let cvSegments = state.packedSegments.filter((s) => !isBaseSegment(s));

    if (baseSegments.length === 0 && cvSegments.length > 1) {
      const splitIdx = Math.min(8, Math.ceil(cvSegments.length / 3));
      baseSegments = cvSegments.slice(0, splitIdx);
      cvSegments = cvSegments.slice(splitIdx);
    }

    const packIntoSegmentGroups = (
      segments: PackedSegment[],
      maxPages: number,
      maxBytes: number,
      withBoundaryOverlap = false,
      forceSingleBatch = false
    ): PackedSegment[][] => {
      if (segments.length === 0) return [];
      const groups: PackedSegment[][] = [];
      let curSegs: PackedSegment[] = [];
      let curPages = 0;
      let curBytes = 0;

      for (let idx = 0; idx < segments.length; idx++) {
        const seg = segments[idx];
        const wouldExceed =
          !forceSingleBatch &&
          curSegs.length > 0 &&
          (curPages + seg.pagesCount > maxPages || curBytes + seg.byteLength > maxBytes);
        if (wouldExceed) {
          groups.push(curSegs);
          if (withBoundaryOverlap) {
            const overlapSegs: PackedSegment[] = [];
            let overlapPages = 0;
            for (let back = idx - 1; back >= 0 && overlapSegs.length < 1; back--) {
              const cand = segments[back];
              if (cand.pagesCount > 2 || overlapPages + cand.pagesCount > 1) break;
              overlapSegs.unshift(cand);
              overlapPages += cand.pagesCount;
            }
            curSegs = [...overlapSegs];
            curPages = overlapSegs.reduce((a, s) => a + s.pagesCount, 0);
            curBytes = overlapSegs.reduce((a, s) => a + s.byteLength, 0);
          } else {
            curSegs = [];
            curPages = 0;
            curBytes = 0;
          }
        }
        curSegs.push(seg);
        curPages += seg.pagesCount;
        curBytes += seg.byteLength;
      }
      if (curSegs.length > 0) groups.push(curSegs);
      return groups;
    };

    type ParsedExtraction = {
      datosGenerales?: Record<string, string>;
      requisitosTdr?: Record<string, unknown>;
      hallazgosExperiencia?: Array<{
        entidad: string;
        nombrePuesto: string;
        del: string;
        al: string;
        paginaPdf: string;
        folioImpreso: string;
        tipoDocumentoSustento?: string;
        esDocumentoSustentatorioConMembreteYFirma?: boolean;
        tieneConformidadOCertificadoTrabajo?: boolean;
        incluirGeneral: boolean;
        incluirEspecifica: boolean;
        justificacionIa: string;
        alerta: string;
      }>;
      hallazgosFormacion?: Array<{
        terminoReferencia: string;
        acreditacion: string;
        paginaPdf: string;
        folioImpreso: string;
        cumpleTdr: boolean;
        tieneSustentoDocumentado?: boolean;
        detalleIa: string;
      }>;
      propuesta?: Record<string, string>;
      diagnosticoGeneral?: string;
      observaciones?: string[];
    };

    const mergeParsedIntoResult = (
      parsed: ParsedExtraction,
      options?: { ignoreFormacion?: boolean }
    ) => {
      const isPlaceholderGeneral = (v: string | undefined): boolean =>
        /^(?:no especificado|no especifica|no indica|no figura|no consta|sin especificar|sin dato|pendiente|n\/a|ninguno|-+|—+)$/i.test(
          (v || '').trim()
        );

      if (parsed.datosGenerales) {
        const dg = parsed.datosGenerales;
        if (
          dg.areaUsuaria &&
          !isPlaceholderGeneral(dg.areaUsuaria) &&
          dg.areaUsuaria.trim().length > mergedResult.datosGenerales.areaUsuaria.trim().length
        ) {
          mergedResult.datosGenerales.areaUsuaria = dg.areaUsuaria.trim();
        }
        if (dg.descripcionServicio && !isPlaceholderGeneral(dg.descripcionServicio)) {
          const nextDesc = dg.descripcionServicio.trim();
          const curDesc = mergedResult.datosGenerales.descripcionServicio.trim();
          const looksLikePureCode = /^[A-Z0-9\-\/._]{5,35}$/i.test(nextDesc) && !/\s/.test(nextDesc);
          if (!looksLikePureCode && nextDesc.length > curDesc.length) {
            mergedResult.datosGenerales.descripcionServicio = nextDesc;
          } else if (!curDesc && nextDesc) {
            mergedResult.datosGenerales.descripcionServicio = nextDesc;
          }
        }
        if (dg.numeroExpediente && !isPlaceholderGeneral(dg.numeroExpediente)) {
          const nextExp = dg.numeroExpediente.trim();
          const curExp = mergedResult.datosGenerales.numeroExpediente.trim();
          if (
            nextExp &&
            (!curExp ||
              isPlaceholderGeneral(curExp) ||
              (nextExp.toUpperCase().includes(curExp.toUpperCase()) && nextExp.length > curExp.length) ||
              (/^\d+$/.test(curExp) && /[A-Z].*\d/i.test(nextExp)) ||
              (nextExp.length > curExp.length && nextExp.length <= 65))
          ) {
            mergedResult.datosGenerales.numeroExpediente = nextExp;
          }
        }
        if (
          dg.nombreProveedor &&
          !isPlaceholderGeneral(dg.nombreProveedor) &&
          !mergedResult.datosGenerales.nombreProveedor
        )
          mergedResult.datosGenerales.nombreProveedor = dg.nombreProveedor;
        if (
          dg.rucProveedor &&
          !isPlaceholderGeneral(dg.rucProveedor) &&
          !mergedResult.datosGenerales.rucProveedor
        )
          mergedResult.datosGenerales.rucProveedor = dg.rucProveedor;
        if (
          dg.elaboradoPor &&
          !/^(?:sistema\s*ia|ia|asistente\s*ia|sistema)$/i.test(dg.elaboradoPor.trim())
        ) {
          mergedResult.datosGenerales.elaboradoPor = dg.elaboradoPor;
        }
        if (dg.fuentes) {
          mergedResult.datosGenerales.fuentes = [
            mergedResult.datosGenerales.fuentes,
            dg.fuentes,
          ]
            .filter(Boolean)
            .join('; ');
        }
      }

      if (parsed.requisitosTdr) {
        const rt = parsed.requisitosTdr;
        if (
          typeof rt.tdrExperienciaGeneral === 'string' &&
          rt.tdrExperienciaGeneral.length >
            mergedResult.requisitosTdr.tdrExperienciaGeneral.length
        ) {
          mergedResult.requisitosTdr.tdrExperienciaGeneral = rt.tdrExperienciaGeneral;
        }
        if (typeof rt.experienciaGeneralMinAnos === 'number') {
          mergedResult.requisitosTdr.experienciaGeneralMinAnos = rt.experienciaGeneralMinAnos;
        }
        if (
          typeof rt.tdrExperienciaEspecifica === 'string' &&
          rt.tdrExperienciaEspecifica.length >
            mergedResult.requisitosTdr.tdrExperienciaEspecifica.length
        ) {
          mergedResult.requisitosTdr.tdrExperienciaEspecifica = rt.tdrExperienciaEspecifica;
        }
        if (typeof rt.experienciaEspecificaMinAnos === 'number') {
          mergedResult.requisitosTdr.experienciaEspecificaMinAnos =
            rt.experienciaEspecificaMinAnos;
        }
        if (
          typeof rt.tdrFormacionAcademica === 'string' &&
          rt.tdrFormacionAcademica.length >
            mergedResult.requisitosTdr.tdrFormacionAcademica.length
        ) {
          mergedResult.requisitosTdr.tdrFormacionAcademica = rt.tdrFormacionAcademica;
        }
        if (
          typeof rt.detalleSuneduMinedu === 'string' &&
          rt.detalleSuneduMinedu.length >
            mergedResult.requisitosTdr.detalleSuneduMinedu.length
        ) {
          mergedResult.requisitosTdr.detalleSuneduMinedu = rt.detalleSuneduMinedu;
        }
      }

      if (Array.isArray(parsed.hallazgosExperiencia)) {
        mergedResult.hallazgosExperiencia.push(...parsed.hallazgosExperiencia);
      }
      if (!options?.ignoreFormacion && Array.isArray(parsed.hallazgosFormacion)) {
        mergedResult.hallazgosFormacion.push(...parsed.hallazgosFormacion);
      }
      if (parsed.propuesta) {
        const fuenteLower = (parsed.propuesta.fuente || '').toLowerCase();
        const isFromFormatos = /formato|cotiz|anexo|propuesta|declaraci[oó]n|oferta|carta/i.test(
          fuenteLower
        );
        const isPlaceholderPropuesta = (v: string) =>
          /^(?:no especificado|no especifica|no indica|no figura|sin especificar|pendiente|n\/a|ninguno|-+|—+)$/i.test(
            v.trim()
          );
        const isGenericTdrText = (v: string) =>
          /^seg[uú]n\s+t[eé]rminos?\s+de\s+referencia$/i.test(v.trim());

        if (parsed.propuesta.montoPropuesta) {
          const nextMonto = parsed.propuesta.montoPropuesta.trim();
          const curMonto = mergedResult.propuesta.montoPropuesta.trim();
          if (
            nextMonto &&
            !isPlaceholderPropuesta(nextMonto) &&
            (!curMonto || isPlaceholderPropuesta(curMonto) || isFromFormatos)
          ) {
            mergedResult.propuesta.montoPropuesta = nextMonto;
          }
        }
        if (parsed.propuesta.plazoEjecucion) {
          const curPlazo = mergedResult.propuesta.plazoEjecucion.trim();
          const nextPlazo = parsed.propuesta.plazoEjecucion.trim();
          if (
            nextPlazo &&
            !isPlaceholderPropuesta(nextPlazo) &&
            (!curPlazo ||
              isPlaceholderPropuesta(curPlazo) ||
              isGenericTdrText(curPlazo) ||
              (isFromFormatos && !isGenericTdrText(nextPlazo)))
          ) {
            mergedResult.propuesta.plazoEjecucion = nextPlazo;
          }
        }
        if (parsed.propuesta.formaPago) {
          const curPago = mergedResult.propuesta.formaPago.trim();
          const nextPago = parsed.propuesta.formaPago.trim();
          if (
            nextPago &&
            !isPlaceholderPropuesta(nextPago) &&
            (!curPago ||
              isPlaceholderPropuesta(curPago) ||
              isGenericTdrText(curPago) ||
              (isFromFormatos && !isGenericTdrText(nextPago)))
          ) {
            mergedResult.propuesta.formaPago = nextPago;
          }
        }
        if (parsed.propuesta.fuente) {
          mergedResult.propuesta.fuente = [
            mergedResult.propuesta.fuente,
            parsed.propuesta.fuente,
          ]
            .filter(Boolean)
            .join('; ');
        }
      }
      if (parsed.diagnosticoGeneral) {
        mergedResult.diagnosticoGeneral = [
          mergedResult.diagnosticoGeneral,
          parsed.diagnosticoGeneral,
        ]
          .filter(Boolean)
          .join(' ');
      }
      if (Array.isArray(parsed.observaciones)) {
        mergedResult.observaciones.push(...parsed.observaciones);
      }
    };

    const runSegmentGroupWithSplitFallback = async (
      group: PackedSegment[],
      instructionText: string,
      thinkingLevel: ThinkingLevel,
      preferFastModel = false,
      depth = 0
    ): Promise<ParsedExtraction[]> => {
      const groupParts = group.flatMap((s) => s.parts);
      const canSplit = group.length > 1 && depth < 3;

      const parseStrictOrSplit = (rawText: string | undefined, finishReason?: string): ParsedExtraction => {
        const hitTokenLimit = finishReason === 'MAX_TOKENS' || (rawText?.length ?? 0) > 60000;
        if (hitTokenLimit && canSplit) {
          throw new SyntaxError('MAX_TOKENS_OR_OVERSIZE_JSON');
        }
        return safeParseGeminiJson<ParsedExtraction>(rawText, {
          allowPartialRecovery: !canSplit,
        });
      };

      try {
        const resp = await generateContentResilient(
          ai,
          {
            contents: {
              parts: [...groupParts, { text: instructionText }],
            },
            config: {
              thinkingConfig: { thinkingLevel },
              responseMimeType: 'application/json',
              responseSchema,
            },
          },
          (statusMsg) => onProgress?.(statusMsg),
          { quickSplitMode: canSplit, preferFastModel }
        );
        const finishReason = resp.candidates?.[0]?.finishReason;
        return [parseStrictOrSplit(resp.text, finishReason)];
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const isJsonFailure =
          err instanceof SyntaxError ||
          msg.includes('JSON') ||
          msg.includes('MAX_TOKENS_OR_OVERSIZE_JSON');

        if (isJsonFailure && !canSplit) {
          onProgress?.('Reintentando lectura con formato compacto...');
          const retryResp = await generateContentResilient(
            ai,
            {
              contents: {
                parts: [
                  ...groupParts,
                  {
                    text: `${instructionText}\nCRÍTICO: Responde JSON estricto, breve y sin repetir texto en ningún campo.`,
                  },
                ],
              },
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: 'application/json',
                responseSchema,
              },
            },
            (statusMsg) => onProgress?.(statusMsg),
            { quickSplitMode: true, preferFastModel }
          );
          const recovered = safeParseGeminiJson<ParsedExtraction>(retryResp.text, {
            allowPartialRecovery: true,
          });
          return [recovered];
        }

        const isOverload =
          msg.includes('503') ||
          msg.includes('UNAVAILABLE') ||
          msg.includes('high demand') ||
          msg.includes('overloaded') ||
          msg.includes('DEADLINE_EXCEEDED');

        if (canSplit && (isOverload || isJsonFailure)) {
          const mid = Math.ceil(group.length / 2);
          const left = group.slice(0, mid);
          const right = group.slice(mid);
          onProgress?.(
            isJsonFailure
              ? `Dividiendo bloque extenso (${left.length} + ${right.length}) en paralelo...`
              : `Dividiendo bloque por alta demanda (${left.length} + ${right.length})...`
          );
          const [leftRes, rightRes] = await Promise.all([
            runSegmentGroupWithSplitFallback(left, instructionText, thinkingLevel, true, depth + 1),
            runSegmentGroupWithSplitFallback(right, instructionText, thinkingLevel, true, depth + 1),
          ]);
          return [...leftRes, ...rightRes];
        }
        throw err;
      }
    };

    const totalAllPages = state.packedSegments.reduce((acc, s) => acc + s.pagesCount, 0);
    const totalAllBytes = state.packedSegments.reduce((acc, s) => acc + s.byteLength, 0);

    if (totalAllPages <= 10 && totalAllBytes <= 5.5 * 1024 * 1024) {
      onProgress?.(`Analizando ${totalAllPages} página(s) en modo rápido...`);
      const singleExtra = hasSuneduFiles
        ? `\nRECORDATORIO CRÍTICO DE FOLIO: En "hallazgosFormacion", "paginaPdf" y "folioImpreso" deben ser EXCLUSIVAMENTE del documento académico escaneado en el CV (NUNCA el número de página del Reporte SUNEDU/MINEDU). Usa el Reporte SUNEDU/MINEDU solo para complementar fechas de Egresado, Bachiller y Titulado.`
        : '';
      const items = await runSegmentGroupWithSplitFallback(
        state.packedSegments,
        buildInstruction(singleExtra),
        ThinkingLevel.MEDIUM,
        true
      );
      items.forEach((p) => mergeParsedIntoResult(p));
    } else {
      // Stage 1: Extract TDR, RUC, Formatos, and optional SUNEDU/MINEDU (bounded <= 12p & <= 6 MB, parallel if > 1 group)
      const stage1HasCv = baseSegments.some((s) => s.category === 'cv' || s.category === 'todos');
      const stage1ExtraContext = stage1HasCv
        ? ''
        : `\nNOTA DE ETAPA 1: En este bloque solo se leen TDR, Consulta RUC, Formatos y/o Reporte SUNEDU/MINEDU. Si hay reporte SUNEDU/MINEDU, extrae todas las fechas de Egresado, Bachiller y Titulado exclusivamente en "requisitosTdr.detalleSuneduMinedu" para complementar la revisión posterior del CV, y deja "hallazgosFormacion": [] (la página/folio de formación se leerá exclusivamente del CV Documentado en la siguiente etapa).`;
      const stage1Groups = packIntoSegmentGroups(baseSegments, 14, 6.5 * 1024 * 1024, false, false);
      if (stage1Groups.length > 0) {
        const s1Instruction = buildInstruction(stage1ExtraContext);
        const baseTitle = hasSuneduFiles
          ? 'Leyendo TDR, Consulta RUC, Formatos y SUNEDU/MINEDU'
          : 'Leyendo TDR, Consulta RUC y Formatos';
        onProgress?.(
          stage1Groups.length > 1
            ? `${baseTitle} (${stage1Groups.length} partes en paralelo)...`
            : `${baseTitle} en modo rápido...`
        );
        const s1Results = await runWithConcurrency(
          stage1Groups.map((grp) => () =>
            runSegmentGroupWithSplitFallback(grp, s1Instruction, ThinkingLevel.LOW, true)
          ),
          GEMINI_CONCURRENCY
        );
        const ignoreFormacion = !stage1HasCv && cvSegments.length > 0;
        for (const list of s1Results) {
          for (const item of list) {
            mergeParsedIntoResult(item, { ignoreFormacion });
          }
        }
      }

      // Stage 2: Analyze CV chunks (up to 7 pages / 5.5 MB per batch, ThinkingLevel.MEDIUM for OCR accuracy, staggered concurrency = 2)
      const stage2Groups = packIntoSegmentGroups(cvSegments, 7, 5.5 * 1024 * 1024, false, false);
      if (stage2Groups.length > 0) {
        let completedBatches = 0;
        onProgress?.(
          `Analizando el CV en paralelo (${stage2Groups.length} bloque(s) rápidos)...`
        );

        const tdrContext = `
CRITERIOS EXACTOS DEL TDR YA LEÍDOS PARA DECIDIR EXPERIENCIA GENERAL vs ESPECÍFICA:
- Área Usuaria: ${mergedResult.datosGenerales.areaUsuaria || ''}
- Objeto del Servicio: ${mergedResult.datosGenerales.descripcionServicio || ''}
- Experiencia General TDR: ${mergedResult.requisitosTdr.tdrExperienciaGeneral || 'Toda experiencia laboral válida pública o privada'}
- Experiencia Específica TDR: ${mergedResult.requisitosTdr.tdrExperienciaEspecifica || 'Revisar afinidad directa con el objeto del servicio'}
- Formación Académica TDR: ${mergedResult.requisitosTdr.tdrFormacionAcademica || 'Título / Bachiller / Técnico / Egresado'}
- Información complementaria de Reporte SUNEDU/MINEDU (solo para complementar fechas de Egresado/Bachiller/Titulado): ${mergedResult.requisitosTdr.detalleSuneduMinedu || 'No se adjuntó reporte SUNEDU/MINEDU; verificar diploma/grado y su fecha directamente en el CV documentado'}

- REVISIÓN Y DECISIÓN EXHAUSTIVA DEL CV (TODAS LAS PÁGINAS DEL BLOQUE):
  * Inspecciona ABSOLUTAMENTE TODAS las páginas [PAG PDF: X] de este bloque una por una desde la primera hasta la última hoja, sin omitir ni resumir ningún Certificado de Trabajo, Constancia de Trabajo, Constancia de Prestación de Servicios o Constancia de Servicio en ninguna página (ni en las hojas intermedias ni en las últimas hojas como pág. 22+).
  * Usa las fechas de Egresado / Bachiller / Titulado indicadas arriba (si el TDR exige experiencia desde egresado, bachiller o titulado) para decidir con exactitud qué constancias cumplen "incluirGeneral" e "incluirEspecifica".
- CRITERIO ESTRICTO DE VALIDEZ (NO DESCRIPTIVO, NO ÓRDENES DE SERVICIO, NO CONTRATOS):
  * IGNORA Y NO EXTRAIGAS el CV Descriptivo / Hoja de Vida / Cuadro Resumen del postor (por ejemplo hojas iniciales como pág./folio 1, 2, 3, 4, 5 aunque tengan tabla de experiencias o firma del propio postor). Todo documento válido debe tener MEMBRETE de la entidad/empresa empleadora y FIRMAS de la entidad ("esDocumentoSustentatorioConMembreteYFirma": true).
  * **OMITE TOTALMENTE ÓRDENES DE SERVICIO (O/S) Y CONTRATOS** (aunque ocupen varias páginas como 23-26, o traigan conformidad/RHE/SIAF). SOLO considera **Certificados de Trabajo, Constancias de Prestación de Servicios, Constancias de Trabajo o Constancias de Servicio** con membrete, firma y fechas calculables ("tieneConformidadOCertificadoTrabajo": true).
  * Si una hoja NO tiene folio físico real manuscrito o sellado, deja "folioImpreso": "" (NUNCA inventes "1").
- "nombrePuesto" COMPLETO Y SIN REPETIR FECHAS:
  * Aparte del cargo o puesto, si el certificado o constancia detalla nombre de **PROYECTO**, programa, obra, componente, actividad o **más detalles del servicio/objeto**, **PONLO COMPLETO** en "nombrePuesto" (sin resumir ni omitir el proyecto).
  * Si en distintas páginas hay documentos diferentes para las mismas fechas ("del" y "al"), extrae solo 1 eligiendo el que tenga **MAYOR DETALLE** en cargo y proyecto.
- Si en una misma hoja o folio [PAG PDF: X] hay VARIOS certificados/constancias sustentatorios con membrete y firma distintos, o varios periodos/servicios en una misma constancia o tabla firmada, extrae CADA UNO en un registro separado sin omitir ninguno.
- FORMACIÓN ACADÉMICA ("hallazgosFormacion"):
  * PROHIBIDO extraer formación académica desde el CUL ni desde el CV Descriptivo / Hoja de Vida (como la página 1 si solo contiene texto resumen sin diploma escaneado). Debe existir EL DIPLOMA o CONSTANCIA OFICIAL ESCANEADA emitida por la universidad/instituto con membrete, sellos y firmas en el CV ("tieneSustentoDocumentado": true). PROHIBIDO incluir DIPLOMADOS, cursos o especializaciones.
  * "terminoReferencia" DEBE ser copia EXACTA e IDÉNTICA del texto de "Formación Académica TDR" arriba indicado.
  * REGLA DEL FOLIO / PÁGINA (LA QUE MANDA ES EL CV): "paginaPdf" y "folioImpreso" DEBEN corresponder EXCLUSIVAMENTE al diploma/constancia académica escaneada dentro del CV (NUNCA página 1 sin diploma ni la página del reporte SUNEDU/MINEDU).
  * ${hasSuneduFiles ? 'Como se subió Reporte SUNEDU/MINEDU, usa la información complementaria arriba para detallar en "acreditacion" EGRESADO, BACHILLER y TITULADO con sus respectivas fechas junto al grado documentado en el CV, manteniendo SIEMPRE en "paginaPdf" y "folioImpreso" únicamente la página/folio del diploma escaneado en el CV.' : 'Como NO se subió SUNEDU/MINEDU, extrae únicamente del diploma/constancia escaneada del CV (con firma y membrete) el grado o título obtenido (Título Profesional, Bachiller, Título Técnico o Egresado) CON SU FECHA EXACTA DE OBTENCIÓN / EMISIÓN según el documento del CV.'}
- DECISIÓN EN EXPERIENCIA GENERAL Y ESPECÍFICA:
  * "incluirGeneral": EN GENERAL SÍ TODO. Marca true para TODAS las experiencias laborales válidas acreditadas con Certificado o Constancia (salvo exclusiones prohibidas).
  * "incluirEspecifica": VALIDA CON CRITERIO DE IA qué experiencias PUEDEN CORRESPONDER A EXPERIENCIA ESPECÍFICA. Marca true para aquellas cuyas funciones, cargo, proyecto o servicio cumplen o se asemejan directamente a "Experiencia Específica TDR" y "Objeto del Servicio"; marca false si solo corresponden a Experiencia General.
- Si en estas páginas aparecen FORMATOS / COTIZACIÓN / PROPUESTA ECONÓMICA / ANEXOS del proveedor, extrae también "propuesta" ("montoPropuesta", "plazoEjecucion" y "formaPago" literalmente como dicen los Formatos; NUNCA escribas "NO ESPECIFICADO" si hay un monto).
- Excluye obligatoriamente: ÓRDENES DE SERVICIO Y CONTRATOS, CV descriptivo / sin membrete / sin firma, CUL (Certificado Único Laboral / Certijoven / Certiadulto), CONSTANCIAS DE PARTICIPACIÓN y CONSTANCIAS de cursos/talleres/seminarios/capacitaciones/asistencia/diplomados y RECIBOS POR HONORARIOS (RHE).`;

        const stage2Instruction = buildInstruction(tdrContext);
        const s2Results = await runWithConcurrency(
          stage2Groups.map((grp) => async () => {
            const res = await runSegmentGroupWithSplitFallback(
              grp,
              stage2Instruction,
              ThinkingLevel.MEDIUM,
              true
            );
            completedBatches++;
            onProgress?.(
              `Analizando el CV en paralelo (${completedBatches} de ${stage2Groups.length} bloques completados)...`
            );
            return res;
          }),
          GEMINI_CONCURRENCY
        );
        for (const list of s2Results) {
          for (const item of list) {
            mergeParsedIntoResult(item);
          }
        }
      }
    }

    const EXCLUDED_DOC_REGEX =
      /\b(constancia de participaci[oó]n|constancia de asistencia|constancia de capacitaci[oó]n|constancia de ponente|constancia de expositor|constancia de estudios|constancia de egresado|constancia de matr[ií]cula|certificado de participaci[oó]n|certificado de asistencia|certificado de capacitaci[oó]n|certificado del curso|diploma de|diplomado en|certificado \u00fanico laboral|certificado unico laboral|certijoven|certiadulto|recibo por honorario|recibos por honorarios|\bcul\b|\brhe\b)\b/i;

    const cleanFolioValue = (val: string | undefined): string => {
      const s = (val || '')
        .trim()
        .replace(/^(?:folios?|fol\.?|f\.?)\s*(?:n[°ºo.]?\s*)?/i, '')
        .trim();
      if (!s) return '';
      if (/^(19\d{2}|20\d{2})$/.test(s)) return '';
      if (/^\d{1,3}(?:\s*[-–,y]\s*\d{1,3})*$/i.test(s)) return s;
      return '';
    };

    const CUL_REGEX =
      /(?<!\bno\s)(?<!\bsin\s)\b(certificado\s+[uú]nico\s+laboral|certificado\s+unico\s+laboral|certijoven|certiadulto|\bcul\b)\b/i;

    const cleanPagePdfValue = (val: string | undefined): string => {
      const raw = (val || '').trim();
      if (/\b(sunedu|minedu|cul|certijoven|certiadulto)\b/i.test(raw)) {
        return '';
      }
      const s = raw
        .replace(/\[?PAG(?:INA|S)?\s*PDF\s*:?\s*/gi, '')
        .replace(/\]/g, '')
        .replace(/\s+de\s+\d+\s*$/i, '')
        .trim();
      return s;
    };

    const normText = (v: string | undefined): string =>
      (v || '').trim().toUpperCase().replace(/\s+/g, ' ');

    const getPageNumbers = (p: string): number[] =>
      Array.from(p.matchAll(/\d+/g)).map((m) => Number(m[0]));

    const pagesOverlapOrAdjacent = (p1: string, p2: string): boolean => {
      const n1 = getPageNumbers(p1);
      const n2 = getPageNumbers(p2);
      if (n1.length === 0 || n2.length === 0) return true;
      return n1.some((a) => n2.some((b) => Math.abs(a - b) <= 1));
    };

    const descriptiveOrUnsignedRegex =
      /(?<!\bno\s)(?<!\bno\s(?:es|corresponde\s+a|se\s+trata\s+de)\s)\b(cv\s+descriptivo|hoja\s+de\s+vida(?:\s+descriptiva)?|resumen\s+curricular|cuadro\s+resumen|relaci[oó]n\s+de\s+experiencias?|sin\s+firma|no\s+tiene\s+firma|no\s+cuenta\s+con\s+firma|falta\s+firma|sin\s+membrete|no\s+tiene\s+membrete|sin\s+respaldo\s+documental)\b/i;

    type DedupeExperienceEntry = (typeof mergedResult.hallazgosExperiencia)[number] & {
      _delUtc: number;
      _alUtc: number;
    };

    const scoreExperienceDetail = (item: {
      tipoDocumentoSustento?: string;
      nombrePuesto?: string;
      entidad?: string;
      folioImpreso?: string;
      paginaPdf?: string;
      justificacionIa?: string;
    }): number => {
      const tipo = (item.tipoDocumentoSustento || '').trim();
      const puesto = (item.nombrePuesto || '').trim();
      const entidad = (item.entidad || '').trim();
      let score = 0;
      if (
        /\b(certificado\s+de\s+trabajo|certificado\s+de\s+prestaci[oó]n|constancia\s+de\s+trabajo|constancia\s+de\s+prestaci[oó]n|constancia\s+de\s+servicios?|constancia\s+laboral)\b/i.test(
          tipo
        )
      ) {
        score += 1000;
      }
      if (
        /\b(proyecto|obra|programa|actividad|componente|meta|servicio|objetivo|direcci[oó]n|gerencia|subgerencia|unidad)\b/i.test(
          puesto
        )
      ) {
        score += 300;
      }
      score += puesto.length * 1.5;
      score += entidad.length * 0.5;
      if ((item.folioImpreso || '').trim()) score += 20;
      if ((item.paginaPdf || '').trim()) score += 10;
      score += (item.justificacionIa || '').trim().length * 0.1;
      return score;
    };

    const dedupedRawExperiences: DedupeExperienceEntry[] = [];
    for (const item of mergedResult.hallazgosExperiencia) {
      const docSignature = `${item.entidad || ''} ${item.nombrePuesto || ''}`;
      const tipoDoc = (item.tipoDocumentoSustento || '').trim();
      if (EXCLUDED_DOC_REGEX.test(docSignature)) continue;

      const justif = item.justificacionIa || '';
      const alerta = item.alerta || '';
      const cleanPag = cleanPagePdfValue(item.paginaPdf);

      if (
        CUL_REGEX.test(docSignature) ||
        CUL_REGEX.test(justif) ||
        CUL_REGEX.test(alerta) ||
        CUL_REGEX.test(tipoDoc) ||
        /(?:^|[.;]\s*)(?:es\s+una?\s+|se\s+trata\s+de\s+una?\s+|documento:?\s*)(?:constancia de participaci[oó]n|constancia de asistencia|constancia de capacitaci[oó]n|constancia de curso|certificado de participaci[oó]n|certificado de asistencia|recibo por honorario|certificado \u00fanico laboral|\bcul\b|\brhe\b)/i.test(
          justif
        )
      ) {
        continue;
      }

      const isValidCertOrConstancia =
        /\b(certificado\s+de\s+trabajo|certificado\s+de\s+prestaci[oó]n|constancia\s+de\s+trabajo|constancia\s+de\s+prestaci[oó]n(?:\s+de\s+servicios?)?|constancia\s+de\s+servicios?|constancia\s+laboral)\b/i.test(
          tipoDoc
        );

      if (item.esDocumentoSustentatorioConMembreteYFirma === false) {
        mergedResult.observaciones.push(
          `Omitido registro en [PAG PDF: ${cleanPag || '?'}] (${item.entidad || 'sin entidad'}) por ser descriptivo o no contar con membrete y firmas sustentatorias de la entidad.`
        );
        continue;
      }

      if (item.tieneConformidadOCertificadoTrabajo === false && !isValidCertOrConstancia) {
        mergedResult.observaciones.push(
          `Omitido registro en [PAG PDF: ${cleanPag || '?'}] (${item.entidad || 'sin entidad'}) por ser Orden de Servicio / Contrato o documento no sustentatorio.`
        );
        continue;
      }

      // Reject descriptive CV / unsigned / unheaded records (avoid false positive on negated phrases in justificacionIa)
      const justifCleanForNeg = justif.replace(
        /\b(?:no\s+es|no\s+corresponde\s+a|no\s+se\s+trata\s+de|distinto\s+a|fuera\s+de|no)\s+(?:un[ao]?\s+)?(?:cv\s+descriptivo|hoja\s+de\s+vida(?:\s+descriptiva)?|resumen\s+curricular|documento\s+sin\s+firma|sin\s+firma|sin\s+membrete)\b/gi,
        ''
      );
      const isOrdenOrContratoType =
        /^(?:orden\s+de\s+servicio|o\/s\b|contrato|adenda|acta\s+de\s+conformidad|conformidad\s+de\s+servicio)/i.test(
          tipoDoc
        ) ||
        /\b(orden\s+de\s+servicio\s*\+|contrato\s*\+|contrato\s+de\s+locaci[oó]n|contrato\s+administrativo|orden\s+de\s+servicio\s+sola|contrato\s+solo)\b/i.test(
          tipoDoc
        ) ||
        (/\b(orden\s+de\s+servicio|o\/s\b|contrato|locaci[oó]n\s+de\s+servicios|adenda)\b/i.test(
          tipoDoc
        ) &&
          !isValidCertOrConstancia) ||
        (/(?:^|[.;]\s*)(?:es\s+una?\s+|se\s+trata\s+de\s+una?\s+|corresponde\s+a\s+una?\s+|documento:?\s*)(?:orden\s+de\s+servicio|contrato|adenda|acta\s+de\s+conformidad)\b/i.test(
          justif
        ) &&
          !isValidCertOrConstancia);

      if (isOrdenOrContratoType) {
        mergedResult.observaciones.push(
          `Omitida Orden de Servicio / Contrato en [PAG PDF: ${cleanPag || '?'}] (${item.entidad || 'sin entidad'}); solo se consideran Certificados de Trabajo y Constancias de Prestación/Servicio.`
        );
        continue;
      }

      const tipoDocInvalid =
        /\b(cv\s+descriptivo|hoja\s+de\s+vida|cuadro\s+resumen|resumen\s+curricular|declaraci[oó]n\s+jurada|sin\s+conformidad|sin\s+firma|sin\s+membrete|siaf|comprobante\s+de\s+pago)\b/i.test(
          tipoDoc
        ) && !isValidCertOrConstancia;

      const justifSaysUnsignedOrDescriptive =
        !isValidCertOrConstancia && descriptiveOrUnsignedRegex.test(justifCleanForNeg);

      if (
        tipoDocInvalid ||
        descriptiveOrUnsignedRegex.test(docSignature) ||
        descriptiveOrUnsignedRegex.test(alerta) ||
        justifSaysUnsignedOrDescriptive
      ) {
        mergedResult.observaciones.push(
          `Omitido registro en [PAG PDF: ${cleanPag || '?'}] (${item.entidad || 'sin entidad'}) por ser descriptivo o no contar con membrete y firmas sustentatorias.`
        );
        continue;
      }

      // Reject records whose start/end dates cannot be parsed or calculated
      const delUtc = parseSpanishDateToUtcServer(item.del);
      const alUtc = parseSpanishDateToUtcServer(item.al);
      if (delUtc === null || alUtc === null || alUtc < delUtc) {
        mergedResult.observaciones.push(
          `Omitido registro en [PAG PDF: ${cleanPag || '?'}] (${item.entidad || 'sin entidad'}) porque no cuenta con fechas válidas para calcular el tiempo laborado.`
        );
        continue;
      }

      // Deduplicate repeated date ranges (del + al): keep ONLY 1 entry — the one with greatest detail in cargo/proyecto
      const existingIdx = dedupedRawExperiences.findIndex(
        (ex) =>
          (ex._delUtc === delUtc && ex._alUtc === alUtc) ||
          (normText(ex.entidad) === normText(item.entidad) &&
            normText(ex.del) === normText(item.del) &&
            normText(ex.al) === normText(item.al) &&
            pagesOverlapOrAdjacent(ex.paginaPdf, cleanPag))
      );

      if (existingIdx === -1) {
        dedupedRawExperiences.push({
          ...item,
          paginaPdf: cleanPag,
          _delUtc: delUtc,
          _alUtc: alUtc,
        });
      } else {
        const existing = dedupedRawExperiences[existingIdx];
        const candidate: DedupeExperienceEntry = {
          ...item,
          paginaPdf: cleanPag,
          _delUtc: delUtc,
          _alUtc: alUtc,
        };
        const existingScore = scoreExperienceDetail(existing);
        const candidateScore = scoreExperienceDetail(candidate);
        const winner = candidateScore > existingScore ? candidate : existing;
        const loser = candidateScore > existingScore ? existing : candidate;

        dedupedRawExperiences[existingIdx] = {
          ...winner,
          entidad:
            (winner.entidad || '').trim().length >= (loser.entidad || '').trim().length
              ? winner.entidad
              : loser.entidad,
          paginaPdf: winner.paginaPdf || loser.paginaPdf,
          folioImpreso: winner.folioImpreso || loser.folioImpreso,
          incluirGeneral: Boolean(winner.incluirGeneral || loser.incluirGeneral),
          incluirEspecifica: Boolean(winner.incluirEspecifica || loser.incluirEspecifica),
        };
      }
    }
    const filteredRawExperiences = dedupedRawExperiences;

    const parseFirstPageNum = (p: string): number => {
      const m = (p || '').match(/\d+/);
      return m ? Number(m[0]) : 9999;
    };

    const hallazgosExperiencia = filteredRawExperiences
      .map((item) => {
        const dias = calculateDaysBetweenServer(item.del, item.al);
        const paginaPdf = cleanPagePdfValue(item.paginaPdf);
        const folioImpreso = cleanFolioValue(item.folioImpreso);
        return {
          id: crypto.randomUUID().slice(0, 8),
          entidad: item.entidad || '',
          nombrePuesto: item.nombrePuesto || '',
          del: item.del || '',
          al: item.al || '',
          tiempo: dias,
          totalAnos: Math.round((dias / 365) * 100) / 100,
          paginaPdf,
          folioImpreso,
          usarFolio: 'pdf' as const,
          incluirGeneral: Boolean(item.incluirGeneral) || Boolean(item.incluirEspecifica),
          incluirEspecifica: Boolean(item.incluirEspecifica),
          justificacionIa: item.justificacionIa || '',
          alerta: item.alerta || '',
        };
      })
      .sort(compareExperiencesByDateDescServer);

    const isPlaceholderField = (v: string | undefined): boolean =>
      /^(?:no especificado|no especifica|no indica|no figura|no consta|sin especificar|sin dato|pendiente|n\/a|ninguno|-+|—+)$/i.test(
        (v || '').trim()
      );

    const extractExpedienteFromFilename = (fileName: string): string => {
      const noExt = (fileName || '').replace(/\.[a-z0-9]{2,5}$/i, '').trim();
      if (!noExt) return '';
      const cleaned = noExt
        .replace(
          /^(?:tdr|t[eé]rminos?\s+de\s+referencia|requerimiento|formatos?|anexos?|expediente|exp\.?\s*n?[°º.]?|hoja\s+de\s+tr[aá]mite|ht)\s*[-_:.\s]*/i,
          ''
        )
        .trim();

      const mPrefixed = cleaned.match(
        /(?:^|[\s_(.,-])((?!TDR-|CV-|RUC-|EXP-)[A-Z]{2,12}-[A-Z]{3,14}\d{6,14})(?=$|[\s_).,/-])/i
      );
      if (mPrefixed?.[1]) return mPrefixed[1].toUpperCase();

      const mSgd = cleaned.match(/(?:^|[\s_(.,-])([A-Z]{3,14}20\d{2}\d{4,10})(?=$|[\s_).,/-])/i);
      if (mSgd?.[1]) return mSgd[1].toUpperCase();

      const mGeneric = cleaned.match(
        /(?:^|[\s_(.,])((?:[A-Z]{2,10}-)?[A-Z0-9]{2,12}[-_]?20\d{2}[-_]?\d{3,10})(?=$|[\s_).,/-])/i
      );
      if (mGeneric?.[1]) return mGeneric[1].toUpperCase();

      return '';
    };

    if (isPlaceholderField(mergedResult.datosGenerales.numeroExpediente)) {
      mergedResult.datosGenerales.numeroExpediente = '';
    }

    const prioritizedDocs = [...state.docSummaryList].sort((a, b) => {
      const rank = (cat: string) => {
        const u = (cat || '').toUpperCase();
        if (u === 'TDR') return 0;
        if (u === 'FORMATOS') return 1;
        if (u === 'TODOS') return 2;
        return 3;
      };
      return rank(a.categoria) - rank(b.categoria);
    });

    for (const docInfo of prioritizedDocs) {
      const fromName = extractExpedienteFromFilename(docInfo.nombreArchivo);
      if (!fromName) continue;
      const curExp = mergedResult.datosGenerales.numeroExpediente.trim();
      if (
        !curExp ||
        (fromName.toUpperCase().includes(curExp.toUpperCase()) && fromName.length > curExp.length)
      ) {
        mergedResult.datosGenerales.numeroExpediente = fromName;
        break;
      }
    }

    if (!mergedResult.propuesta.formaPago.trim()) {
      mergedResult.propuesta.formaPago = 'SEGÚN TÉRMINOS DE REFERENCIA';
    }
    if (isPlaceholderField(mergedResult.propuesta.montoPropuesta)) {
      mergedResult.propuesta.montoPropuesta = '';
    }
    if (
      !mergedResult.datosGenerales.elaboradoPor.trim() ||
      /^(?:sistema\s*ia|ia|asistente\s*ia|sistema)$/i.test(
        mergedResult.datosGenerales.elaboradoPor.trim()
      )
    ) {
      mergedResult.datosGenerales.elaboradoPor = 'LEONARDO TRUJILLO VILCA';
    }

    // Backfill tdrFormacionAcademica if missing from Stage 1 but present in a finding
    if (!mergedResult.requisitosTdr.tdrFormacionAcademica.trim()) {
      const firstFormTdr = mergedResult.hallazgosFormacion
        .map((fa) => (fa.terminoReferencia || '').trim())
        .find(Boolean);
      if (firstFormTdr) {
        mergedResult.requisitosTdr.tdrFormacionAcademica = firstFormTdr;
      }
    }
    const exactTdrFormacion = mergedResult.requisitosTdr.tdrFormacionAcademica.trim();

    const EXCLUDED_FORMACION_REGEX =
      /\b(diplomado|diplomados|especializaci[oó]n|curso|cursos|taller|talleres|seminario|seminarios|congreso|congresos|capacitaci[oó]n|capacitaciones|ponencia|charla|asistencia)\b/i;

    const cvTotalPages = state.allStoredPages.filter(
      (p) => p.category === 'cv' || p.category === 'todos'
    ).length;

    const nonEmptyFormacion = mergedResult.hallazgosFormacion.filter((fa) => {
      const acred = (fa.acreditacion || '').trim();
      const detalle = (fa.detalleIa || '').trim();
      const pagRaw = (fa.paginaPdf || '').trim();
      if (!acred) return false;
      if (EXCLUDED_FORMACION_REGEX.test(acred)) return false;
      if (fa.tieneSustentoDocumentado === false) return false;
      // Never consider anything from CUL (Certificado Único Laboral)
      if (CUL_REGEX.test(acred) || CUL_REGEX.test(detalle) || CUL_REGEX.test(pagRaw)) {
        return false;
      }
      // Never consider descriptive CV / unsigned / unheaded docs (except official SUNEDU/MINEDU report)
      const isSuneduException = /\b(sunedu|minedu)\b/i.test(`${acred} ${detalle}`);
      if (
        descriptiveOrUnsignedRegex.test(acred) ||
        (!isSuneduException && descriptiveOrUnsignedRegex.test(detalle))
      ) {
        return false;
      }
      // Reject page 1 from multi-page CVs when it lacks explicit scanned diploma markers (page 1 is CV descriptivo without sustento)
      const pagClean = cleanPagePdfValue(pagRaw);
      if (cvTotalPages >= 2 && pagClean === '1') {
        const hasDiplomaScanMarkers =
          /\b(diploma|a nombre de la naci[oó]n|rector|secretario general|decano|escanead|membrete y firma)\b/i.test(
            `${acred} ${detalle}`
          ) && !/\b(hoja de vida|descriptiv|resumen|sunedu|minedu|menci[oó]n|sin sustento)\b/i.test(detalle);
        if (!hasDiplomaScanMarkers) {
          return false;
        }
      }
      return true;
    });

    const hasDocumentedPageGt1 = nonEmptyFormacion.some(
      (fa) => parseFirstPageNum(cleanPagePdfValue(fa.paginaPdf)) > 1
    );

    const degreeLevel = (text: string): number => {
      const t = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (/\b(titulo|profesional) tecnic|\btecnico\b/.test(t)) return 2;
      if (/\b(titulo profesional|titulad|titulo de|licenciad)/.test(t)) return 4;
      if (/\b(bachiller|grado academico)/.test(t)) return 3;
      if (/\begresad/.test(t)) return 1;
      return 0;
    };
    const tdrLevel = degreeLevel(exactTdrFormacion);
    const formacionScore = (fa: { acreditacion: string; paginaPdf: string; cumpleTdr: boolean }) => {
      const level = degreeLevel(fa.acreditacion);
      return (
        (fa.cumpleTdr ? 1000 : 0) +
        (tdrLevel > 0 && level === tdrLevel ? 100 : 0) +
        level * 10 +
        (fa.paginaPdf ? 1 : 0)
      );
    };

    const seenFormKeys = new Set<string>();
    const hallazgosFormacion = nonEmptyFormacion
      .filter((fa) => {
        const cleanPg = cleanPagePdfValue(fa.paginaPdf);
        if (hasDocumentedPageGt1 && cleanPg === '1') {
          return false;
        }
        const key = `${normText(fa.acreditacion)}|${cleanPg}`;
        if (seenFormKeys.has(key)) return false;
        seenFormKeys.add(key);
        return true;
      })
      .map((fa) => {
        const paginaPdf = cleanPagePdfValue(fa.paginaPdf);
        const folioImpreso = paginaPdf ? cleanFolioValue(fa.folioImpreso) : '';
        return {
          id: crypto.randomUUID().slice(0, 8),
          terminoReferencia: exactTdrFormacion || (fa.terminoReferencia || '').trim(),
          acreditacion: (fa.acreditacion || '').trim(),
          paginaPdf,
          folioImpreso,
          usarFolio: 'pdf' as const,
          cumpleTdr: Boolean(fa.cumpleTdr),
          detalleIa: fa.detalleIa || '',
        };
      })
      .sort((a, b) => {
        const diff = formacionScore(b) - formacionScore(a);
        return diff !== 0 ? diff : parseFirstPageNum(a.paginaPdf) - parseFirstPageNum(b.paginaPdf);
      })
      .slice(0, 1);

    // Deterministically complement Formación Académica acreditacion with additional SUNEDU/MINEDU data (Egresado, Bachiller, Titulado) while strictly preserving CV folio/page
    const rawSunedu = mergedResult.requisitosTdr.detalleSuneduMinedu.trim().toUpperCase();
    if (rawSunedu) {
      const suneduSegments = rawSunedu
        .split(/\n+|\s*\|\s*/)
        .map((s) => s.trim())
        .filter(
          (s) =>
            Boolean(s) &&
            !EXCLUDED_FORMACION_REGEX.test(s) &&
            !CUL_REGEX.test(s)
        );

      if (hallazgosFormacion.length > 0) {
        const allCurrentAcred = hallazgosFormacion
          .map((f) => f.acreditacion.toUpperCase())
          .join('\n');

        const missingSegments = suneduSegments.filter((seg) => {
          const hasEgresado = /\bEGRESADO\b/.test(seg);
          const hasBachiller = /\bBACHILLER\b/.test(seg);
          const hasTitulado = /\b(TITULADO|T[IÍ]TULO)\b/.test(seg);
          if (hasEgresado && !/\bEGRESADO\b/.test(allCurrentAcred)) return true;
          if (hasBachiller && !/\bBACHILLER\b/.test(allCurrentAcred)) return true;
          if (hasTitulado && !/\b(TITULADO|T[IÍ]TULO)\b/.test(allCurrentAcred)) return true;
          const dateMatch = seg.match(/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}/);
          if (dateMatch && !allCurrentAcred.includes(dateMatch[0])) return true;
          return false;
        });

        if (missingSegments.length > 0) {
          hallazgosFormacion[0].acreditacion = [
            hallazgosFormacion[0].acreditacion.trim(),
            `SUNEDU/MINEDU: ${missingSegments.join(' / ')}`,
          ]
            .filter(Boolean)
            .join('\n');
          if (!/sunedu|minedu/i.test(hallazgosFormacion[0].detalleIa)) {
            hallazgosFormacion[0].detalleIa = [
              hallazgosFormacion[0].detalleIa,
              'Complementado con reporte SUNEDU/MINEDU (folio/página del CV).',
            ]
              .filter(Boolean)
              .join(' ');
          }
        }
      } else {
        hallazgosFormacion.push({
          id: crypto.randomUUID().slice(0, 8),
          terminoReferencia: exactTdrFormacion,
          acreditacion: suneduSegments.join('\n') || rawSunedu,
          paginaPdf: '',
          folioImpreso: '',
          usarFolio: 'pdf' as const,
          cumpleTdr: true,
          detalleIa:
            'Excepción documentada con reporte oficial SUNEDU/MINEDU (no se incluye número de página del reporte como folio del CV).',
        });
      }
    }

    if (state.skippedFiles.length > 0) {
      mergedResult.observaciones.push(
        `Archivos omitidos por formato no compatible: ${state.skippedFiles.join(', ')}. Convierte Word (.docx) a PDF.`
      );
    }

    return {
      sessionId,
      documentosLeidos: state.docSummaryList,
      datosGenerales: {
        tituloPrincipal: 'CUADRO DETALLADO DEL TIEMPO LABORADO SEGÚN TDR SOLICITADO',
        ...mergedResult.datosGenerales,
      },
      requisitosTdr: {
        tdrExperienciaGeneral: mergedResult.requisitosTdr.tdrExperienciaGeneral,
        experienciaGeneralMinAnos: mergedResult.requisitosTdr.experienciaGeneralMinAnos,
        tdrExperienciaEspecifica: mergedResult.requisitosTdr.tdrExperienciaEspecifica,
        experienciaEspecificaMinAnos:
          mergedResult.requisitosTdr.experienciaEspecificaMinAnos,
        tdrFormacionAcademica: mergedResult.requisitosTdr.tdrFormacionAcademica,
      },
      hallazgosExperiencia,
      hallazgosFormacion,
      propuesta: mergedResult.propuesta,
      diagnosticoGeneral: mergedResult.diagnosticoGeneral,
      observaciones: Array.from(new Set(mergedResult.observaciones)),
    };
  }

  // Incremental upload endpoints (avoids >32 MB single request limit and >60s proxy timeouts)
  app.post('/api/analysis-sessions', (_req: Request, res: Response) => {
    pruneOldSessions();
    const sessionId = crypto.randomUUID();
    uploadSessionStore.set(sessionId, {
      createdAt: Date.now(),
      allStoredPages: [],
      docSummaryList: [],
      skippedFiles: [],
      packedSegments: [],
    });
    res.json({ sessionId });
  });

  app.post(
    '/api/analysis-sessions/:sessionId/files',
    upload.single('file'),
    async (req: Request, res: Response) => {
      try {
        const sessionId = String(req.params.sessionId || '');
        const state = uploadSessionStore.get(sessionId);
        if (!state) {
          res.status(404).json({
            error: 'La sesión de carga expiró. Vuelve a presionar Analizar con IA.',
          });
          return;
        }
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'No se recibió el archivo.' });
          return;
        }
        const category = String(req.body?.category || 'todos');
        await ingestSingleFileIntoState(state, category, file);
        res.json({
          ok: true,
          fileName: file.originalname,
          totalPages: state.allStoredPages.length,
        });
      } catch (err: unknown) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  app.post('/api/analysis-sessions/:sessionId/start', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId || '');
    const state = uploadSessionStore.get(sessionId);
    if (!state) {
      res.status(404).json({
        error: 'La sesión de carga expiró. Vuelve a presionar Analizar con IA.',
      });
      return;
    }

    const jobId = crypto.randomUUID();
    const job: AnalysisJobState = {
      createdAt: Date.now(),
      status: 'running',
      progress: `Preparando ${state.allStoredPages.length} página(s) para análisis con IA...`,
    };
    analysisJobStore.set(jobId, job);

    // Run asynchronously so HTTP request returns immediately (zero 504 gateway timeouts)
    void (async () => {
      try {
        const analysis = await runExtractionPipeline(state, sessionId, (msg) => {
          job.progress = msg;
        });
        job.analysis = analysis;
        job.status = 'completed';
        job.progress = 'Análisis completado.';
        uploadSessionStore.delete(sessionId);
      } catch (err: unknown) {
        const formatted = formatGeminiError(err);
        console.error('Error en job de análisis:', err);
        job.status = 'failed';
        job.error = formatted.message;
      }
    })();

    res.json({ jobId });
  });

  app.get('/api/analysis-jobs/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    const job = analysisJobStore.get(jobId);
    if (!job) {
      res.status(404).json({
        error: 'El trabajo de análisis expiró o no existe. Intenta nuevamente.',
      });
      return;
    }
    res.json({
      status: job.status,
      progress: job.progress,
      analysis: job.analysis,
      error: job.error,
    });
  });

  /**
   * Direct single-request fallback endpoint
   */
  app.post(
    '/api/extract-documents',
    upload.fields([
      { name: 'cv', maxCount: 10 },
      { name: 'ruc', maxCount: 5 },
      { name: 'formatos', maxCount: 10 },
      { name: 'tdr', maxCount: 10 },
      { name: 'sunedu', maxCount: 5 },
      { name: 'todos', maxCount: 25 },
    ]),
    async (req: Request, res: Response) => {
      try {
        const filesMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
        const allCategories = ['tdr', 'ruc', 'formatos', 'sunedu', 'cv', 'todos'] as const;
        const state: UploadSessionState = {
          createdAt: Date.now(),
          allStoredPages: [],
          docSummaryList: [],
          skippedFiles: [],
          packedSegments: [],
        };

        for (const category of allCategories) {
          const files = filesMap[category] || [];
          for (const file of files) {
            await ingestSingleFileIntoState(state, category, file);
          }
        }

        const sessionId = crypto.randomUUID();
        const analysis = await runExtractionPipeline(state, sessionId);
        res.json({ analysis });
      } catch (err: unknown) {
        const formatted = formatGeminiError(err);
        console.error('Error en /api/extract-documents:', err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  /**
   * Interactive AI Analysis Assistant BEFORE applying data to the final form.
   */
  app.post('/api/assistant-chat', async (req: Request, res: Response) => {
    try {
      const { sessionId, message, history, currentAnalysis } = req.body as {
        sessionId?: string;
        message?: string;
        history?: Array<{ role: string; content: string }>;
        currentAnalysis?: Record<string, unknown>;
      };

      if (!message || !message.trim()) {
        res.status(400).json({ error: 'Escribe una consulta o indicación para el asistente.' });
        return;
      }

      const ai = getGeminiClient();
      const session = sessionId ? sessionStore.get(sessionId) : undefined;

      const attachedPages: StoredPagePart[] = [];
      if (session) {
        const msgLower = message.toLowerCase();
        const numMatches = Array.from(message.matchAll(/\b(\d{1,3})\b/g)).map((m) =>
          Number(m[1])
        );
        const requestedNums = new Set(numMatches.filter((n) => n >= 1 && n <= 300));

        if (requestedNums.size > 0) {
          const expandedNums = new Set<number>();
          for (const n of requestedNums) {
            expandedNums.add(n);
            if (n > 1) expandedNums.add(n - 1);
            expandedNums.add(n + 1);
          }
          for (const p of session.pages) {
            if (requestedNums.has(p.pageNumber) && attachedPages.length < 10) {
              attachedPages.push(p);
            }
          }
          for (const p of session.pages) {
            if (
              expandedNums.has(p.pageNumber) &&
              attachedPages.length < 10 &&
              !attachedPages.includes(p)
            ) {
              attachedPages.push(p);
            }
          }
        }

        if (
          /tdr|t[eé]rmino|servicio|t[ií]tulo|descripci[oó]n|area|área|expediente|requisito/i.test(
            msgLower
          )
        ) {
          for (const p of session.pages) {
            if (
              (p.category === 'tdr' || p.category === 'todos') &&
              attachedPages.length < 10 &&
              !attachedPages.includes(p)
            ) {
              attachedPages.push(p);
            }
          }
        }

        if (/ruc|sunat|proveedor|nombre/i.test(msgLower)) {
          for (const p of session.pages) {
            if (
              (p.category === 'ruc' || p.category === 'todos') &&
              attachedPages.length < 10 &&
              !attachedPages.includes(p)
            ) {
              attachedPages.push(p);
            }
          }
        }

        if (/propuesta|monto|plazo|pago|formato|cotizaci[oó]n/i.test(msgLower)) {
          for (const p of session.pages) {
            if (
              (p.category === 'formatos' || p.category === 'todos') &&
              attachedPages.length < 10 &&
              !attachedPages.includes(p)
            ) {
              attachedPages.push(p);
            }
          }
        }

        if (/sunedu|minedu|t[ií]tulo|grado|bachiller|egresado|formaci[oó]n/i.test(msgLower)) {
          for (const p of session.pages) {
            if (
              p.category === 'sunedu' &&
              attachedPages.length < 10 &&
              !attachedPages.includes(p)
            ) {
              attachedPages.push(p);
            }
          }
        }

        if (
          attachedPages.length === 0 &&
          /cv|constancia|certificado|experiencia|fecha|folio|t[ií]tulo|grado/i.test(msgLower)
        ) {
          const cvOrAll = session.pages.filter(
            (p) => p.category === 'cv' || p.category === 'todos'
          );
          attachedPages.push(...cvOrAll.slice(0, 6));
        }
      }

      const historyText = Array.isArray(history)
        ? history
            .slice(-6)
            .map((h) => `${h.role === 'user' ? 'USUARIO' : 'ASISTENTE'}: ${h.content}`)
            .join('\n')
        : '';

      const prompt = `Eres un asistente experto en evaluación curricular y revisión de expedientes de contratación pública en Perú.
El usuario está revisando el análisis previo de sus documentos ANTES de pasar los datos al cuadro final de Excel/PDF.

ESTADO ACTUAL DEL ANÁLISIS PREVIO:
${JSON.stringify(currentAnalysis || {}, null, 2)}

HISTORIAL RECIENTE:
${historyText}

MENSAJE DEL USUARIO:
"${message}"

INSTRUCCIONES:
1. Si adjuntamos páginas reales de los documentos arriba (cada una marcada con su recuadro azul [PAG PDF: X]), léelas visualmente con máximo detalle, incluyendo si hay múltiples documentos o periodos en una misma página.
2. REGLA DE EVALUACIÓN: NO considerar NADA del CUL (Certificado Único Laboral / Certijoven / Certiadulto) ni del CV Descriptivo / Hoja de Vida / cuadro resumen, ni para experiencia ni para formación académica. Todo documento debe tener MEMBRETE y FIRMAS (la única excepción sin membrete/firma tradicional es el reporte oficial de SUNEDU o MINEDU). **OMITIR Órdenes de Servicio (O/S) y Contratos**; solo considerar **Certificados de Trabajo, Constancias de Prestación de Servicios, Constancias de Trabajo o Constancias de Servicio** con membrete y firma, tampoco constancias de participación/cursos/capacitaciones, ni Recibos por Honorarios. Nunca inventes un folio impreso (como "1") si no hay folio físico real manuscrito/sellado en la hoja.
3. EXPERIENCIA ESPECÍFICA, PUESTO COMPLETO Y NO REPETIR FECHAS: Si hay varios documentos con las mismas fechas ("del" y "al"), pon SOLO 1 eligiendo el de MAYOR DETALLE. En "nombrePuesto" coloca en MAYÚSCULAS el cargo o puesto COMPLETO, incluyendo obligatoriamente el nombre del proyecto, obra, programa, componente o más detalles que figuren en el documento (nunca lo acortes si hay detalles). Marca "incluirEspecifica": true SOLO para las experiencias que cumplen o se asemejan directamente a lo que pide "tdrExperienciaEspecifica" (las demás válidas quedan solo con "incluirGeneral": true). Ordena las experiencias de la más reciente a la más antigua.
4. FORMATOS Y PROPUESTA: Para "montoPropuesta", "plazoEjecucion" y "formaPago" coloca literalmente lo que indican los Formatos/Cotización del proveedor (nunca pongas "NO ESPECIFICADO" si el monto figura en los documentos). Para "elaboradoPor" usa "LEONARDO TRUJILLO VILCA".
5. FORMACIÓN ACADÉMICA: En "hallazgosFormacion", SOLO incluye títulos y grados académicos documentados (título profesional, grado de bachiller, título técnico, constancia de egresado); NO incluyas diplomados, cursos, CUL ni CV descriptivo. PARA EL FOLIO/PÁGINA LA QUE MANDA ES EL CV: "paginaPdf" y "folioImpreso" deben ser EXCLUSIVAMENTE del CV Documentado (NUNCA la página del reporte SUNEDU/MINEDU). Si hay reporte SUNEDU/MINEDU, úsalo solo para complementar la información de "acreditacion" (EGRESADO, BACHILLER y TITULADO con sus fechas); si no, detalla lo que tenga documentado el CV con su fecha exacta de obtención del grado/título. "terminoReferencia" DEBE ser exactamente igual a "requisitosTdr.tdrFormacionAcademica".
6. Responde en español de manera clara, directa y útil en "reply".
7. Si el usuario pide corregir, agregar, eliminar o reclasificar datos, establece "hasUpdates": true y devuelve los campos actualizados en "updates".
8. Si el usuario solo hace una consulta informativa sin pedir cambios, pon "hasUpdates": false.`;

      const assistantParts = await pagePartsToGeminiParts(attachedPages);
      const resp = await generateContentResilient(ai, {
        contents: {
          parts: [...assistantParts, { text: prompt }],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
              type: Type.OBJECT,
              properties: {
                reply: { type: Type.STRING },
                hasUpdates: { type: Type.BOOLEAN },
                updates: {
                  type: Type.OBJECT,
                  nullable: true,
                  properties: {
                    datosGenerales: {
                      type: Type.OBJECT,
                      nullable: true,
                      properties: {
                        tituloPrincipal: { type: Type.STRING },
                        areaUsuaria: { type: Type.STRING },
                        descripcionServicio: { type: Type.STRING },
                        numeroExpediente: { type: Type.STRING },
                        nombreProveedor: { type: Type.STRING },
                        rucProveedor: { type: Type.STRING },
                        elaboradoPor: { type: Type.STRING },
                      },
                    },
                    requisitosTdr: {
                      type: Type.OBJECT,
                      nullable: true,
                      properties: {
                        tdrExperienciaGeneral: { type: Type.STRING },
                        experienciaGeneralMinAnos: { type: Type.NUMBER, nullable: true },
                        tdrExperienciaEspecifica: { type: Type.STRING },
                        experienciaEspecificaMinAnos: { type: Type.NUMBER, nullable: true },
                        tdrFormacionAcademica: { type: Type.STRING },
                      },
                    },
                    hallazgosExperiencia: {
                      type: Type.ARRAY,
                      nullable: true,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          id: { type: Type.STRING },
                          entidad: { type: Type.STRING },
                          nombrePuesto: { type: Type.STRING },
                          del: { type: Type.STRING },
                          al: { type: Type.STRING },
                          paginaPdf: { type: Type.STRING },
                          folioImpreso: { type: Type.STRING },
                          usarFolio: { type: Type.STRING },
                          incluirGeneral: { type: Type.BOOLEAN },
                          incluirEspecifica: { type: Type.BOOLEAN },
                          justificacionIa: { type: Type.STRING },
                          alerta: { type: Type.STRING },
                        },
                        required: [
                          'entidad',
                          'nombrePuesto',
                          'del',
                          'al',
                          'paginaPdf',
                          'folioImpreso',
                          'usarFolio',
                          'incluirGeneral',
                          'incluirEspecifica',
                          'justificacionIa',
                          'alerta',
                        ],
                      },
                    },
                    hallazgosFormacion: {
                      type: Type.ARRAY,
                      nullable: true,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          id: { type: Type.STRING },
                          terminoReferencia: { type: Type.STRING },
                          acreditacion: { type: Type.STRING },
                          paginaPdf: { type: Type.STRING },
                          folioImpreso: { type: Type.STRING },
                          usarFolio: { type: Type.STRING },
                          cumpleTdr: { type: Type.BOOLEAN },
                          detalleIa: { type: Type.STRING },
                        },
                        required: [
                          'terminoReferencia',
                          'acreditacion',
                          'paginaPdf',
                          'folioImpreso',
                          'usarFolio',
                          'cumpleTdr',
                          'detalleIa',
                        ],
                      },
                    },
                    propuesta: {
                      type: Type.OBJECT,
                      nullable: true,
                      properties: {
                        montoPropuesta: { type: Type.STRING },
                        plazoEjecucion: { type: Type.STRING },
                        formaPago: { type: Type.STRING },
                      },
                    },
                  },
                },
              },
              required: ['reply', 'hasUpdates'],
            },
          },
      });

      type AssistantParsed = {
        reply?: string;
        hasUpdates?: boolean;
        updates?: {
          hallazgosExperiencia?: Array<{
            id?: string;
            entidad: string;
            nombrePuesto: string;
            del: string;
            al: string;
            paginaPdf: string;
            folioImpreso: string;
            usarFolio?: string;
            incluirGeneral: boolean;
            incluirEspecifica: boolean;
            justificacionIa: string;
            alerta: string;
          }>;
          hallazgosFormacion?: Array<{
            id?: string;
            terminoReferencia: string;
            acreditacion: string;
            paginaPdf: string;
            folioImpreso: string;
            usarFolio?: string;
            cumpleTdr: boolean;
            detalleIa: string;
          }>;
        };
      };

      let parsed: AssistantParsed;
      try {
        parsed = safeParseGeminiJson<AssistantParsed>(resp.text);
      } catch {
        const retryChatResp = await generateContentResilient(ai, {
          contents: {
            parts: [
              ...assistantParts,
              { text: `${prompt}\nCRÍTICO: Devuelve JSON estricto, compacto y válido.` },
            ],
          },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
          },
        });
        parsed = safeParseGeminiJson<AssistantParsed>(retryChatResp.text);
      }

      if (parsed.hasUpdates && parsed.updates?.hallazgosExperiencia) {
        type ChatExpRow = NonNullable<
          NonNullable<typeof parsed.updates>['hallazgosExperiencia']
        >[number] & {
          tiempo: number;
          totalAnos: number;
          id: string;
          usarFolio: 'pdf' | 'impreso';
        };
        const dedupChatRows: ChatExpRow[] = [];
        for (const row of parsed.updates.hallazgosExperiencia) {
          const dias = calculateDaysBetweenServer(row.del, row.al);
          const delUtc = parseSpanishDateToUtcServer(row.del);
          const alUtc = parseSpanishDateToUtcServer(row.al);
          const formattedRow = {
            ...row,
            id: row.id || crypto.randomUUID().slice(0, 8),
            tiempo: dias,
            totalAnos: Math.round((dias / 365) * 100) / 100,
            usarFolio: (row.usarFolio === 'impreso' ? 'impreso' : 'pdf') as 'pdf' | 'impreso',
          };
          if (delUtc !== null && alUtc !== null) {
            const dupIdx = dedupChatRows.findIndex(
              (ex) =>
                parseSpanishDateToUtcServer(ex.del) === delUtc &&
                parseSpanishDateToUtcServer(ex.al) === alUtc
            );
            if (dupIdx !== -1) {
              const ex = dedupChatRows[dupIdx];
              const winner =
                (formattedRow.nombrePuesto || '').trim().length >=
                (ex.nombrePuesto || '').trim().length
                  ? formattedRow
                  : ex;
              const loser = winner === formattedRow ? ex : formattedRow;
              dedupChatRows[dupIdx] = {
                ...winner,
                incluirGeneral: Boolean(winner.incluirGeneral || loser.incluirGeneral),
                incluirEspecifica: Boolean(winner.incluirEspecifica || loser.incluirEspecifica),
              };
              continue;
            }
          }
          dedupChatRows.push(formattedRow);
        }
        parsed.updates.hallazgosExperiencia = dedupChatRows.sort(compareExperiencesByDateDescServer);
      }

      if (parsed.hasUpdates && parsed.updates?.hallazgosFormacion) {
        parsed.updates.hallazgosFormacion = parsed.updates.hallazgosFormacion.map((fa) => ({
          ...fa,
          id: fa.id || crypto.randomUUID().slice(0, 8),
          usarFolio: fa.usarFolio === 'impreso' ? 'impreso' : 'pdf',
        }));
      }

      res.json({
        reply: parsed.reply || 'Análisis actualizado.',
        hasUpdates: Boolean(parsed.hasUpdates),
        updates: parsed.updates || null,
        inspectedPagesCount: attachedPages.length,
      });
    } catch (err: unknown) {
      const formatted = formatGeminiError(err);
      console.error('Error en /api/assistant-chat:', err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Ensure API / Multer errors always return JSON instead of HTML error pages
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error:
            'Uno de los archivos supera el límite de 28 MB permitido por archivo. Comprime el PDF o divídelo en partes más pequeñas.',
        });
        return;
      }
      res.status(400).json({ error: `Error al recibir archivo: ${err.message}` });
      return;
    }
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await refreshAvailableGeminiModels();
  setInterval(refreshAvailableGeminiModels, 6 * 60 * 60 * 1000).unref();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
}

startServer();
