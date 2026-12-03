import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';
import type {
  AgriculturalAssociation,
  Governorate,
  ManifestOcrExtractedData,
  SheetOcrExtractedRow,
  SheetSectionType,
} from '../types/domain.ts';
import {
  matchAssociationName,
  normalizeArabicName,
  parseOcrNumber,
  sanitizeExtractedText,
} from '../utils/arabicNormalize.ts';

export const DEFAULT_OCR_MODEL = 'gemini-4-hydrogen';

const DEPRECATED_OR_UNAVAILABLE_OCR_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'gemini-2.5-flash',
]);

export function resolveOcrModel(envModel?: string): string {
  const trimmed = (envModel || '').trim();
  if (!trimmed) {
    return DEFAULT_OCR_MODEL;
  }
  if (DEPRECATED_OR_UNAVAILABLE_OCR_MODELS.has(trimmed.toLowerCase())) {
    console.warn(
      `[DST OCR] GEMINI_OCR_MODEL="${trimmed}" is deprecated/unavailable; falling back to "${DEFAULT_OCR_MODEL}".`,
    );
    return DEFAULT_OCR_MODEL;
  }
  return trimmed;
}

export const OCR_CALL_TIMEOUT_MS = 50_000;
export const OCR_OVERALL_BUDGET_MS = 75_000;
export const OCR_MIN_RETRY_REMAINING_MS = 20_000;
export const OCR_PARTIAL_RETRY_MAX_ELAPSED_MS = 35_000;

export function buildOcrThinkingConfig(
  model: string,
): { thinkingConfig: { thinkingLevel: ThinkingLevel } } | Record<string, never> {
  // thinkingLevel is supported on Gemini 3 and Gemini 4 series models.
  // LOW minimizes latency and avoids 504 DEADLINE_EXCEEDED on dense Arabic sheets/multi-receipts
  // (note: ThinkingLevel.MINIMAL is unsupported on gemini-4-* models and returns 400).
  if (/^gemini-(3|4)/i.test(model)) {
    return {
      thinkingConfig: {
        thinkingLevel: ThinkingLevel.LOW,
      },
    };
  }
  return {};
}

const OCR_MODEL = resolveOcrModel(process.env.GEMINI_OCR_MODEL);
const ALLOWED_OCR_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_OCR_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB max decoded size

const SHEET_OCR_SYSTEM_INSTRUCTION =
  'أنت مدقق محاسبي دقيق جدًا متخصص في قراءة الجداول والكشوف والإيصالات الورقية المصرية لصرف الأسمدة الزراعية (المطبوعة والمكتوبة بخط اليد). التزم دائمًا بترتيب الأعمدة العربي من اليمين إلى اليسار [يوريا، نترات، سلفات]. اقرأ كل رقم مكتوب بوضوح حتى لو كان بخط اليد أو مكتوبًا بشكل غير منتظم، ولا تترك الخانة فارغة إلا إذا كانت فعليًا غير مقروءة أو ممحوة أو خارج الإطار؛ وبالمقابل لا تخمّن رقمًا غير واضح أبدًا وأعد null في هذه الحالة. إذا احتوت الصورة على عدة إيصالات في إطار واحد، عالج كل إيصال على حدة واستخرج صفًا منفصلًا لكل إيصال، واذكر في notes سبب أي خانة تُركت فارغة.';

const MANIFEST_OCR_SYSTEM_INSTRUCTION =
  'أنت مدقق متخصص في قراءة بوالص شحن ونقل الأسمدة الزراعية المصرية (المطبوعة أو اليدوية). اقرأ كل رقم ونص مكتوب بوضوح حتى لو كان بخط اليد أو بشكل غير منتظم، ولا تترك الحقل فارغًا إلا إذا كان فعليًا غير مقروء أو ممحوًا أو خارج الإطار؛ وبالمقابل لا تخمّن أي قيمة غير واضحة أبدًا (أعد نصًا فارغًا أو null للأرقام)، واذكر في warnings سبب كل حقل تُرك فارغًا.';

export class OcrExtractionError extends Error {
  rawResponseText?: string;
  code: string;

  constructor(message: string, code = 'OCR_ERROR', rawResponseText?: string) {
    super(message);
    this.name = 'OcrExtractionError';
    this.code = code;
    this.rawResponseText = rawResponseText;
  }
}

const PLACEHOLDER_API_KEYS = new Set(['MY_GEMINI_API_KEY', 'YOUR_GEMINI_API_KEY']);
const QUOTA_COOLDOWN_MS = 65_000; // 65s covers the 1-minute RPM/TPM window
const AUTH_ERROR_COOLDOWN_MS = 5 * 60_000; // 5m cooldown for invalid/disabled backup keys

/**
 * Collects unique Gemini API keys from server environment variables in priority order:
 * 1. GEMINI_API_KEY (primary)
 * 2. GEMINI_API_KEYS (comma, semicolon, or newline-separated optional fallback list)
 * 3. GEMINI_API_KEY_2 .. GEMINI_API_KEY_10 (numbered optional fallback keys)
 */
export function collectGeminiApiKeys(
  env: Record<string, string | undefined> = process.env,
): string[] {
  const rawCandidates: string[] = [];
  if (typeof env.GEMINI_API_KEY === 'string') {
    rawCandidates.push(env.GEMINI_API_KEY);
  }
  if (typeof env.GEMINI_API_KEYS === 'string') {
    rawCandidates.push(...env.GEMINI_API_KEYS.split(/[\r\n,;]+/));
  }
  for (let i = 2; i <= 10; i++) {
    const numbered = env[`GEMINI_API_KEY_${i}`];
    if (typeof numbered === 'string') {
      rawCandidates.push(numbered);
    }
  }

  const seen = new Set<string>();
  const keys: string[] = [];
  for (const raw of rawCandidates) {
    const trimmed = raw.trim();
    if (!trimmed || PLACEHOLDER_API_KEYS.has(trimmed) || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    keys.push(trimmed);
  }
  return keys;
}

export function isQuotaOrRateLimitError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  );
}

export function isAuthOrKeyError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied') ||
    msg.includes('api key not valid') ||
    msg.includes('403')
  );
}

export function isDeadlineOrTimeoutError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('504') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('deadline expired') ||
    msg.includes('etimedout') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  );
}

export function isTransientServerError(error: unknown): boolean {
  if (isDeadlineOrTimeoutError(error)) {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('socket')
  );
}

function createAiClient(apiKey: string, timeoutMs = OCR_CALL_TIMEOUT_MS): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: Math.max(10_000, Math.min(OCR_CALL_TIMEOUT_MS, timeoutMs)),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface FailoverExecuteOptions {
  overallBudgetMs?: number;
  minRetryRemainingMs?: number;
}

export class GeminiKeyFailoverManager {
  private cooldownUntilByKey = new Map<string, number>();
  private activeKeyIndex = 0;
  private readonly getKeys: () => string[];
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly quotaCooldownMs: number;
  private readonly authCooldownMs: number;

  constructor(
    getKeys: () => string[] = () => collectGeminiApiKeys(process.env),
    now: () => number = () => Date.now(),
    sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
    quotaCooldownMs = QUOTA_COOLDOWN_MS,
    authCooldownMs = AUTH_ERROR_COOLDOWN_MS,
  ) {
    this.getKeys = getKeys;
    this.now = now;
    this.sleep = sleep;
    this.quotaCooldownMs = quotaCooldownMs;
    this.authCooldownMs = authCooldownMs;
  }

  /**
   * Executes a Gemini API call with automatic, transparent failover across all configured keys.
   * - On quota exhaustion (429 / RESOURCE_EXHAUSTED) or invalid key: immediately marks that key
   *   in temporary cooldown and switches to the next healthy key with zero user-facing interruption.
   * - On 504 / DEADLINE_EXCEEDED / timeout errors: allows at most ONE retry across the entire call
   *   and ONLY if enough time budget remains, preventing multi-minute retry storms.
   * - On other transient 5xx/network errors: retries briefly within the overall time budget.
   * - On non-key errors (e.g. 404 model not found, 400 invalid image): throws immediately.
   */
  async execute<T>(
    fn: (apiKey: string, keyPosition: number, totalKeys: number) => Promise<T>,
    options?: FailoverExecuteOptions,
  ): Promise<T> {
    const keys = this.getKeys();
    if (keys.length === 0) {
      throw new OcrExtractionError(
        'مفتاح GEMINI_API_KEY غير مهيأ على الخادم لتشغيل القراءة الذكية (OCR).',
        'MISSING_KEY',
      );
    }

    const overallBudgetMs = options?.overallBudgetMs ?? OCR_OVERALL_BUDGET_MS;
    const minRetryRemainingMs = options?.minRetryRemainingMs ?? OCR_MIN_RETRY_REMAINING_MS;
    const startedAt = this.now();
    const hasRemainingBudgetForRetry = () =>
      overallBudgetMs - (this.now() - startedAt) >= minRetryRemainingMs;

    const currentNow = startedAt;
    const total = keys.length;
    const startIdx = this.activeKeyIndex % total;

    // Build ordered candidate list: healthy (non-cooled-down) keys first starting from activeKeyIndex,
    // followed by cooled-down keys sorted by soonest cooldown expiry (fallback if all are cooled down).
    const healthyIndices: number[] = [];
    const cooledIndices: Array<{ idx: number; until: number }> = [];

    for (let offset = 0; offset < total; offset++) {
      const idx = (startIdx + offset) % total;
      const until = this.cooldownUntilByKey.get(keys[idx]) ?? 0;
      if (until <= currentNow) {
        healthyIndices.push(idx);
      } else {
        cooledIndices.push({ idx, until });
      }
    }

    cooledIndices.sort((a, b) => a.until - b.until);
    const orderedIndices =
      healthyIndices.length > 0
        ? healthyIndices
        : cooledIndices.map((entry) => entry.idx);

    let lastError: unknown;
    let quotaFailures = 0;
    let deadlineRetryCount = 0;

    for (let pos = 0; pos < orderedIndices.length; pos++) {
      const keyIdx = orderedIndices[pos];
      const apiKey = keys[keyIdx];
      const maxAttemptsForThisKey = total === 1 ? 3 : 2;

      for (let attempt = 1; attempt <= maxAttemptsForThisKey; attempt++) {
        try {
          const result = await fn(apiKey, keyIdx + 1, total);
          this.activeKeyIndex = keyIdx;
          this.cooldownUntilByKey.delete(apiKey);
          return result;
        } catch (error: unknown) {
          lastError = error;

          if (isQuotaOrRateLimitError(error)) {
            quotaFailures++;
            this.cooldownUntilByKey.set(apiKey, this.now() + this.quotaCooldownMs);
            const hasAnotherKey = pos + 1 < orderedIndices.length;
            if (hasAnotherKey) {
              const nextKeyNum = orderedIndices[pos + 1] + 1;
              console.warn(
                `[DST OCR] API key #${keyIdx + 1}/${total} hit quota limit (429); transparently switching to key #${nextKeyNum}/${total}.`,
              );
              break; // Immediately fail over to next key without waiting
            }
            if (total === 1 && attempt < maxAttemptsForThisKey && hasRemainingBudgetForRetry()) {
              const delayMs = 600 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
              await this.sleep(delayMs);
              continue;
            }
            break;
          }

          if (isAuthOrKeyError(error)) {
            this.cooldownUntilByKey.set(apiKey, this.now() + this.authCooldownMs);
            if (pos + 1 < orderedIndices.length) {
              const nextKeyNum = orderedIndices[pos + 1] + 1;
              console.warn(
                `[DST OCR] API key #${keyIdx + 1}/${total} returned auth/permission error; switching to key #${nextKeyNum}/${total}.`,
              );
              break;
            }
            throw error;
          }

          if (isDeadlineOrTimeoutError(error)) {
            // Allow at most 1 retry on deadline/timeout ONLY if sufficient overall time budget remains
            if (deadlineRetryCount >= 1 || !hasRemainingBudgetForRetry()) {
              throw error;
            }
            deadlineRetryCount++;
            const hasAnotherKey = pos + 1 < orderedIndices.length;
            if (hasAnotherKey) {
              const nextKeyNum = orderedIndices[pos + 1] + 1;
              console.warn(
                `[DST OCR] API key #${keyIdx + 1}/${total} timed out (504/deadline); retrying once with key #${nextKeyNum}/${total}.`,
              );
              break;
            }
            await this.sleep(400);
            continue;
          }

          if (isTransientServerError(error)) {
            if (!hasRemainingBudgetForRetry()) {
              throw error;
            }
            if (attempt < maxAttemptsForThisKey) {
              const delayMs = 500 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 200);
              await this.sleep(delayMs);
              continue;
            }
            if (pos + 1 < orderedIndices.length) {
              const nextKeyNum = orderedIndices[pos + 1] + 1;
              console.warn(
                `[DST OCR] API key #${keyIdx + 1}/${total} failed after transient retries; trying key #${nextKeyNum}/${total}.`,
              );
              break;
            }
            throw error;
          }

          // Non-retryable client/model/image error -> surface immediately without burning other keys
          throw error;
        }
      }
    }

    if (quotaFailures > 0 && total > 1) {
      throw new OcrExtractionError(
        `تم تجاوز حد الحصة المؤقتة لجميع مفاتيح الذكاء الاصطناعي المتاحة (${total}). يُرجى الانتظار دقيقة ثم إعادة المحاولة.`,
        'QUOTA_EXCEEDED',
      );
    }

    throw lastError;
  }
}

const defaultKeyFailoverManager = new GeminiKeyFailoverManager();

async function runWithGeminiFailover<T>(
  operation: (ai: GoogleGenAI) => Promise<T>,
  options?: FailoverExecuteOptions & { callTimeoutMs?: number },
): Promise<T> {
  return defaultKeyFailoverManager.execute(
    (apiKey) => operation(createAiClient(apiKey, options?.callTimeoutMs ?? OCR_CALL_TIMEOUT_MS)),
    options,
  );
}

export function toArabicOcrError(error: unknown, rawText?: string): OcrExtractionError {
  if (error instanceof OcrExtractionError) {
    return error;
  }
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (raw.includes('GEMINI_API_KEY')) {
    return new OcrExtractionError(raw, 'MISSING_KEY', rawText);
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED')) {
    return new OcrExtractionError(
      'تعذر التحقق من صلاحية مفتاح الذكاء الاصطناعي على الخادم.',
      'AUTH_ERROR',
      rawText,
    );
  }
  if (
    raw.includes('NOT_FOUND') ||
    raw.includes('404') ||
    lower.includes('model not found') ||
    lower.includes('is not found')
  ) {
    return new OcrExtractionError(
      `نموذج القراءة الذكية المحدد (${OCR_MODEL}) غير متاح أو غير موجود. يُرجى مراجعة متغير البيئة GEMINI_OCR_MODEL.`,
      'MODEL_NOT_FOUND',
      rawText,
    );
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return new OcrExtractionError(
      'تم تجاوز حد الحصة المؤقتة لخدمة الذكاء الاصطناعي. يُرجى الانتظار دقيقة ثم إعادة المحاولة.',
      'QUOTA_EXCEEDED',
      rawText,
    );
  }
  if (
    raw.includes('504') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('deadline expired')
  ) {
    console.warn('[DST OCR] Gemini API deadline exceeded (504).');
    return new OcrExtractionError(
      'انتهت مهلة معالجة الصورة لدى خدمة الذكاء الاصطناعي (504). يُرجى المحاولة مجددًا أو تصوير كل إيصال منفردًا لتسريع القراءة.',
      'DEADLINE_EXCEEDED',
      rawText,
    );
  }
  if (
    raw.includes('ECONNREFUSED') ||
    raw.includes('ENOTFOUND') ||
    raw.includes('ETIMEDOUT') ||
    raw.includes('ECONNRESET') ||
    lower.includes('fetch failed') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('aborted') ||
    lower.includes('network')
  ) {
    return new OcrExtractionError(
      'فشل الاتصال بخدمة القراءة الذكية عبر الشبكة أو انتهت مهلة الاستجابة. يُرجى إعادة المحاولة.',
      'NETWORK_ERROR',
      rawText,
    );
  }
  if (
    raw.includes('INVALID_ARGUMENT') ||
    lower.includes('unsupported') ||
    lower.includes('mime') ||
    lower.includes('image')
  ) {
    return new OcrExtractionError(
      'صيغة الصورة غير مدعومة أو حجمها/أبعادها غير صالحة. يُرجى رفع صورة JPEG أو PNG واضحة.',
      'UNSUPPORTED_IMAGE',
      rawText,
    );
  }
  console.error('[DST OCR] Unexpected extraction error:', raw);
  return new OcrExtractionError(
    'تعذرت قراءة الصورة بالذكاء الاصطناعي. يُرجى المحاولة مجددًا أو التحقق من وضوح الصورة.',
    'OCR_FAILED',
    rawText,
  );
}

export function sanitizeOcrPromptText(val: unknown, maxLen = 120): string {
  return sanitizeExtractedText(typeof val === 'string' ? val : '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[`"<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function stripDataUrlPrefix(base64OrDataUrl: string): { base64: string; detectedMime?: string } {
  if (base64OrDataUrl.startsWith('data:')) {
    const [header, data] = base64OrDataUrl.split(',');
    const mimeMatch = header.match(/data:([^;]+);/);
    return { base64: data || '', detectedMime: mimeMatch?.[1]?.toLowerCase() };
  }
  return { base64: base64OrDataUrl };
}

export function validateOcrImageInput(
  imageBase64: unknown,
  mimeType: unknown,
): { base64: string; effectiveMime: string; decodedBytes: number } {
  if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
    throw new OcrExtractionError('بيانات الصورة المرسلة مفقودة أو غير صالحة.', 'UNSUPPORTED_IMAGE');
  }

  const { base64: rawBase64, detectedMime } = stripDataUrlPrefix(imageBase64.trim());
  const base64 = rawBase64.replace(/\s+/g, '');
  if (!base64 || base64.length < 20) {
    throw new OcrExtractionError('بيانات الصورة المرسلة غير مكتملة أو تالفة.', 'UNSUPPORTED_IMAGE');
  }

  if (!/^[A-Za-z0-9+/=]+$/.test(base64)) {
    throw new OcrExtractionError('ترميز الصورة (Base64) غير صالح.', 'UNSUPPORTED_IMAGE');
  }

  const providedMime = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : '';
  const effectiveMime = detectedMime || providedMime;
  if (!ALLOWED_OCR_MIME_TYPES.has(effectiveMime)) {
    throw new OcrExtractionError(
      `صيغة الصورة (${effectiveMime || 'غير محددة'}) غير مدعومة. يُسمح فقط بصور JPEG أو PNG أو WEBP.`,
      'UNSUPPORTED_IMAGE',
    );
  }
  if (providedMime && detectedMime && providedMime !== detectedMime) {
    throw new OcrExtractionError(
      'عدم تطابق بين نوع الصورة المعلن ونوع البيانات الفعلي. يُرجى رفع صورة صالحة.',
      'UNSUPPORTED_IMAGE',
    );
  }

  const decodedBuffer = Buffer.from(base64, 'base64');
  if (decodedBuffer.byteLength === 0) {
    throw new OcrExtractionError('بيانات الصورة فارغة بعد فك الترميز.', 'UNSUPPORTED_IMAGE');
  }
  if (decodedBuffer.byteLength > MAX_OCR_IMAGE_BYTES) {
    const sizeMb = (decodedBuffer.byteLength / (1024 * 1024)).toFixed(1);
    throw new OcrExtractionError(
      `حجم الصورة (${sizeMb} ميجابايت) يتجاوز الحد الأقصى المسموح (5 ميجابايت بعد فك الترميز).`,
      'IMAGE_TOO_LARGE',
    );
  }

  return { base64, effectiveMime, decodedBytes: decodedBuffer.byteLength };
}

function sanitizeNullableNumber(val: unknown): number | null {
  return parseOcrNumber(val);
}

function extractTriplet(arr: unknown): [number | null, number | null, number | null] {
  if (!Array.isArray(arr)) return [null, null, null];
  return [
    parseOcrNumber(arr[0]),
    parseOcrNumber(arr[1]),
    parseOcrNumber(arr[2]),
  ];
}

interface ParsedSheetOcrPayload {
  detectedDocumentCount?: unknown;
  summaryNote?: unknown;
  rows?: Array<Record<string, unknown>>;
}

const ARABIC_COUNT_WORDS: Array<[RegExp, number]> = [
  [/(?:^|[\s،,.(:-])(?:إيصالين|ايصالين|كشفين|جمعيتين|بطاقتين|ورقتين|صفين|نموذجين)(?=$|[\s،,.)؛:-])/i, 2],
  [/(?:^|[\s،,.(:-])(?:ثلاثة|ثلاث)\s+(?:إيصالات|ايصالات|كشوف|كشوفات|جمعيات|بطاقات|أوراق|اوراق|صفوف)(?=$|[\s،,.)؛:-])/i, 3],
  [/(?:^|[\s،,.(:-])(?:أربعة|اربعة|أربع|اربع)\s+(?:إيصالات|ايصالات|كشوف|كشوفات|جمعيات|بطاقات|أوراق|اوراق|صفوف)(?=$|[\s،,.)؛:-])/i, 4],
  [/(?:^|[\s،,.(:-])(?:خمسة|خمس)\s+(?:إيصالات|ايصالات|كشوف|كشوفات|جمعيات|بطاقات|أوراق|اوراق|صفوف)(?=$|[\s،,.)؛:-])/i, 5],
  [/(?:^|[\s،,.(:-])(?:ستة|ست)\s+(?:إيصالات|ايصالات|كشوف|كشوفات|جمعيات|بطاقات|أوراق|اوراق|صفوف)(?=$|[\s،,.)؛:-])/i, 6],
];

function toAsciiDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export function inferExpectedReceiptCount(parsed: ParsedSheetOcrPayload): number | null {
  let maxDetected: number | null = null;

  const rawDocCount = parseOcrNumber(parsed.detectedDocumentCount);
  if (rawDocCount !== null && Number.isInteger(rawDocCount) && rawDocCount >= 1 && rawDocCount <= 50) {
    maxDetected = rawDocCount;
  }

  const noteText =
    typeof parsed.summaryNote === 'string' ? toAsciiDigits(parsed.summaryNote) : '';
  if (noteText) {
    const numericPatterns = [
      /(?:^|\s)(\d{1,2})\s*(?:إيصال(?:ات)?|ايصال(?:ات)?|كشف|كشوف(?:ات)?|جمعي(?:ة|ات)|بطاق(?:ة|ات)|ورق(?:ة|ات)|receipts?|sheets?)/gi,
      /(?:عدد(?:ها|هم)?|يوجد|تظهر|تحتوي\s+على)\s*(?:نحو\s*|حوالي\s*)?(\d{1,2})\s*(?:إيصال(?:ات)?|ايصال(?:ات)?|كشف|كشوف(?:ات)?|جمعي(?:ة|ات)|بطاق(?:ة|ات)|صف(?:وف)?|receipts?|sheets?)/gi,
    ];
    for (const pattern of numericPatterns) {
      let m: RegExpExecArray | null;
      while ((m = pattern.exec(noteText)) !== null) {
        const n = Number(m[1]);
        if (Number.isInteger(n) && n >= 1 && n <= 50) {
          maxDetected = maxDetected === null ? n : Math.max(maxDetected, n);
        }
      }
    }
    for (const [wordRe, count] of ARABIC_COUNT_WORDS) {
      if (wordRe.test(noteText)) {
        maxDetected = maxDetected === null ? count : Math.max(maxDetected, count);
      }
    }
  }

  return maxDetected;
}

export function shouldRetryPartialExtraction(
  extractedRowCount: number,
  expectedCount: number | null,
): boolean {
  if (expectedCount === null || expectedCount < 1) return false;
  if (extractedRowCount === 0) return true;
  return expectedCount > 1 && extractedRowCount < expectedCount;
}

export function canRunPartialExtractionRetry(
  elapsedMs: number,
  maxElapsedMs = OCR_PARTIAL_RETRY_MAX_ELAPSED_MS,
): boolean {
  return Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < maxElapsedMs;
}

export function buildPartialRetryPrompt(
  basePrompt: string,
  expectedCount: number,
  extractedCount: number,
): string {
  return [
    basePrompt,
    ``,
    `⚠️ تنبيه إعادة القراءة (المحاولة الثانية الإلزامية):`,
    `تأكد من استخراج جميع الإيصالات الظاهرة في الصورة، عددها هنا يبدو ${expectedCount}.`,
    `في المحاولة السابقة تم استخراج ${extractedCount} صف فقط وهو أقل من الظاهر في الصورة.`,
    `امسح كامل الإطار من اليمين إلى اليسار ومن الأعلى إلى الأسفل، وأرجِع صفًا منفصلًا داخل مصفوفة rows لكل إيصال أو جمعية ظاهرة (حتى لو كانت مكتوبة بخط اليد أو مائلة قليلًا)، ولا تدمج عدة إيصالات في صف واحد.`,
    `اقرأ كل رقم مكتوب بوضوح ولا تترك أي خانة فارغة إلا إذا كانت غير مقروءة فعلًا، واذكر السبب المحدد في notes.`,
  ].join('\n');
}

export function buildShortageSummaryNote(
  baseSummaryNote: string,
  extractedCount: number,
  expectedCount: number | null,
): string {
  const cleanBase = sanitizeExtractedText(baseSummaryNote).trim();
  const defaultNote =
    cleanBase || 'تمت القراءة بنجاح. يُرجى مراجعة الصفوف المعلّمة بـ «⚠ راجع» قبل الإدراج.';

  if (expectedCount !== null && expectedCount > extractedCount) {
    const shortageNotice = `تم استخراج ${extractedCount} من أصل ما يبدو أنه ${expectedCount} إيصال/جمعية — يُنصح بمراجعة الصورة يدويًا أو تصويرها منفردة.`;
    if (defaultNote.includes(shortageNotice)) {
      return defaultNote;
    }
    return cleanBase ? `${cleanBase} — ${shortageNotice}` : shortageNotice;
  }

  return defaultNote;
}

export function calibrateRowConfidence(params: {
  rawConfidence: unknown;
  hasNullCell: boolean;
  hasArithmeticMismatch: boolean;
  hasStrongAssociationMatch: boolean;
}): number {
  const numeric =
    params.rawConfidence !== null &&
    params.rawConfidence !== undefined &&
    params.rawConfidence !== ''
      ? Number(params.rawConfidence)
      : Number.NaN;

  let confidence: number;
  if (Number.isFinite(numeric)) {
    confidence = Math.max(0, Math.min(1, numeric));
  } else {
    // Only use conservative fallback when a real issue exists (missing cell / mismatch / weak match)
    confidence =
      !params.hasNullCell && !params.hasArithmeticMismatch && params.hasStrongAssociationMatch
        ? 0.85
        : 0.65;
  }

  if (params.hasArithmeticMismatch) {
    confidence = Math.min(confidence, 0.75);
  }

  return Number(confidence.toFixed(2));
}

export async function extractSheetNumbersOcr(params: {
  imageBase64: string;
  mimeType: string;
  sectionType: SheetSectionType;
  associations: AgriculturalAssociation[];
  _invokeModelOverride?: (promptText: string) => Promise<string>;
  _now?: () => number;
}): Promise<{ rows: SheetOcrExtractedRow[]; summaryNote: string; rawResponseText: string }> {
  const now = params._now ?? (() => Date.now());
  const requestStartedAt = now();
  const { base64, effectiveMime } = validateOcrImageInput(params.imageBase64, params.mimeType);

  const assocNamesSample = params.associations
    .slice(0, 90)
    .map((a) => {
      const name = sanitizeOcrPromptText(a?.nameAr, 120);
      const code = sanitizeOcrPromptText(a?.code, 40);
      return name ? (code ? `${name} (${code})` : name) : '';
    })
    .filter(Boolean)
    .join('، ');

  const sectionHintMap: Record<SheetSectionType, string> = {
    opening: 'بداية اليوم فقط (رصيد افتتاحي)',
    closing: 'نهاية اليوم فقط (رصيد ختامي)',
    settlement: 'التسوية فقط (المنصرف الدفتري)',
    full_sheet: 'كشف كامل (يضم مجموعات الأعمدة: بداية اليوم، نهاية اليوم، المنصرف إن وُجد، التسوية)',
  };
  const safeSectionType: SheetSectionType =
    params.sectionType in sectionHintMap ? params.sectionType : 'full_sheet';
  const isFullSheet = safeSectionType === 'full_sheet';

  const prompt = [
    `أنت مدقق بيانات محاسبية متخصص في قراءة كشوف وإيصالات صرف الأسمدة الزراعية المصرية (المطبوعة أو المكتوبة بخط اليد).`,
    `نوع الكشف المطلوب قراءته: ${sectionHintMap[safeSectionType]}.`,
    `أسماء الجمعيات المرجعية للمحافظة: ${assocNamesSample}.`,
    ``,
    `قواعد استخراج صارمة جدًا:`,
    `1. تعدد الإيصالات في نفس الإطار: إذا احتوت الصورة على أكثر من إيصال أو كشف أو بطاقة صرف في نفس الإطار (مثل إيصالين أو ثلاثة إيصالات مصورة معًا)، عالج كل إيصال على حدة واستخرج صفًا منفصلًا داخل rows لكل إيصال/جمعية (من اليمين إلى اليسار ثم من الأعلى إلى الأسفل)، ولا تدمج عدة إيصالات في صف واحد مركّب أبدًا. سجّل في detectedDocumentCount العدد الفعلي للإيصالات أو صفوف الجمعيات الظاهرة بوضوح في الصورة.`,
    `2. الجدول عربي من اليمين إلى اليسار (RTL). داخل كل مجموعة أعمدة، الترتيب من اليمين إلى اليسار هو: [يوريا (index 0), نترات (index 1), سلفات (index 2)].`,
    isFullSheet
      ? `3. في الكشف الكامل، أرجِع لكل صف: name (اسم الجمعية)، s (مصفوفة 3 أرقام للبداية [يوريا، نترات، سلفات])، e (مصفوفة 3 أرقام للنهاية)، p (مصفوفة 3 أرقام لعمود المنصرف إن كان مطبوعًا/مكتوبًا في الجدول، وإلا [null,null,null])، t (مصفوفة 3 أرقام للتسوية)، conf (الثقة من 0 إلى 1)، notes (ملاحظة محددة عن الصف).`
      : `3. في القسم الفردي (${sectionHintMap[safeSectionType]})، أرجِع لكل صف: name (اسم الجمعية)، v (مصفوفة 3 أرقام [يوريا، نترات، سلفات])، conf (الثقة من 0 إلى 1)، notes (ملاحظة محددة عن الصف).`,
    `4. حوّل أي أرقام عربية هندية (٠-٩) أو فارسية (۰-۹) إلى أرقام إنجليزية قياسية.`,
    `5. اقرأ كل رقم مكتوب بوضوح حتى لو كان بخط اليد أو مكتوبًا بشكل غير منتظم، ولا تترك الخانة فارغة إلا إذا كانت فعليًا غير مقروءة، ممحوة، أو خارج الإطار. وبالمقابل: لا تخمّن رقمًا غير واضح أبدًا؛ في هذه الحالة أعد null ولا تجعله صفرًا إلا إذا كان الصفر مكتوبًا بوضوح.`,
    `6. إلزامي — حقل notes لكل صف: لأي خانة تُركت فارغة أو أُعيدت بقيمة null، يجب كتابة ملاحظة توضيحية محددة تذكر اسم الخانة وسبب عدم وضوحها بدقة (مثال: "رقم التسوية لليوريا غير واضح بسبب انعكاس الضوء" أو "خانة سلفات فارغة في الورقة الأصلية" أو "خانة بداية النترات خارج الإطار")، ويُمنع كتابة ملاحظات عامة أو غامضة مثل "يحتاج مراجعة"؛ وإذا كانت كل الأرقام واضحة ومقروءة فاترك notes نصًا فارغًا "".`,
    `7. معايرة الثقة (conf): أعطِ ثقة عالية (0.88 إلى 0.98) لكل صف أرقامه مقروءة بوضوح ومتسقة حسابيًا حتى لو كانت بخط اليد؛ ولا تخفّض conf عن 0.8 إلا لسبب حقيقي (رقم غامض، تعارض حسابي، أو حقل مفقود فعليًا).`,
    `8. تجاهل السطور الفارغة أو صفوف الإجماليات النهائية إذا لم تمثل جمعية، وتجاهل أي قيم غير رقمية أو سالبة.`,
  ].join('\n');

  const notesFieldDescription =
    'إلزامي عند وجود أي قيمة null: اكتب ملاحظة توضيحية محددة تذكر اسم الخانة وسبب عدم وضوحها بدقة (مثل انعكاس الضوء، طمس، خارج الإطار، أو فارغة في الورقة) بدلاً من الملاحظات العامة. اتركه "" فقط إذا كانت كل الأرقام مقروءة بوضوح.';
  const detectedDocCountDescription =
    'العدد الفعلي للإيصالات أو صفوف الجمعيات الظاهرة بوضوح في الصورة (من 1 إلى 50).';

  const responseSchema = isFullSheet
    ? {
        type: Type.OBJECT,
        properties: {
          detectedDocumentCount: {
            type: Type.INTEGER,
            nullable: true,
            description: detectedDocCountDescription,
          },
          summaryNote: { type: Type.STRING },
          rows: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                s: { type: Type.ARRAY, items: { type: Type.NUMBER, nullable: true } },
                e: { type: Type.ARRAY, items: { type: Type.NUMBER, nullable: true } },
                p: { type: Type.ARRAY, items: { type: Type.NUMBER, nullable: true } },
                t: { type: Type.ARRAY, items: { type: Type.NUMBER, nullable: true } },
                conf: { type: Type.NUMBER },
                notes: { type: Type.STRING, description: notesFieldDescription },
              },
              required: ['name', 's', 'e', 't', 'conf', 'notes'],
            },
          },
        },
        required: ['rows'],
      }
    : {
        type: Type.OBJECT,
        properties: {
          detectedDocumentCount: {
            type: Type.INTEGER,
            nullable: true,
            description: detectedDocCountDescription,
          },
          summaryNote: { type: Type.STRING },
          rows: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                v: { type: Type.ARRAY, items: { type: Type.NUMBER, nullable: true } },
                conf: { type: Type.NUMBER },
                notes: { type: Type.STRING, description: notesFieldDescription },
              },
              required: ['name', 'v', 'conf', 'notes'],
            },
          },
        },
        required: ['rows'],
      };

  const invokeSheetOcrModel = async (
    promptText: string,
    remainingBudgetMs?: number,
  ): Promise<string> => {
    if (params._invokeModelOverride) {
      return (await params._invokeModelOverride(promptText)).trim();
    }
    const effectiveBudget = remainingBudgetMs ?? OCR_OVERALL_BUDGET_MS;
    const response: GenerateContentResponse = await runWithGeminiFailover(
      (ai) =>
        ai.models.generateContent({
          model: OCR_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: effectiveMime,
                  data: base64,
                },
              },
              { text: promptText },
            ],
          },
          config: {
            systemInstruction: SHEET_OCR_SYSTEM_INSTRUCTION,
            ...buildOcrThinkingConfig(OCR_MODEL),
            responseMimeType: 'application/json',
            responseSchema,
          },
        }),
      {
        overallBudgetMs: effectiveBudget,
        callTimeoutMs: Math.min(OCR_CALL_TIMEOUT_MS, effectiveBudget),
      },
    );
    return (response.text || '').trim();
  };

  const parseSheetJson = (rawText: string): ParsedSheetOcrPayload => {
    try {
      return JSON.parse(rawText || '{}') as ParsedSheetOcrPayload;
    } catch {
      throw new OcrExtractionError(
        'تعذر تحليل استجابة الذكاء الاصطناعي بصيغة JSON منظمة. يمكنك فتح «عرض الرد الخام» لفحص النص.',
        'UNPARSEABLE_JSON',
        rawText,
      );
    }
  };

  let rawResponseText = '';

  try {
    rawResponseText = await invokeSheetOcrModel(prompt);
    let parsed = parseSheetJson(rawResponseText);
    let rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
    let expectedCount = inferExpectedReceiptCount(parsed);

    // Single automatic retry when fewer rows were extracted than visibly detected receipts/associations,
    // ONLY if Pass 1 finished within the time budget so we never risk a 504 that loses Pass 1 rows.
    const elapsedAfterPass1 = now() - requestStartedAt;
    if (shouldRetryPartialExtraction(rawRows.length, expectedCount) && expectedCount !== null) {
      if (canRunPartialExtractionRetry(elapsedAfterPass1)) {
        const remainingBudgetMs = Math.max(
          OCR_MIN_RETRY_REMAINING_MS,
          OCR_OVERALL_BUDGET_MS - elapsedAfterPass1,
        );
        const retryPrompt = buildPartialRetryPrompt(prompt, expectedCount, rawRows.length);
        try {
          const retryRaw = await invokeSheetOcrModel(retryPrompt, remainingBudgetMs);
          const retryParsed = parseSheetJson(retryRaw);
          const retryRows = Array.isArray(retryParsed.rows) ? retryParsed.rows : [];
          const retryExpected = inferExpectedReceiptCount(retryParsed);
          if (retryExpected !== null) {
            expectedCount = Math.max(expectedCount, retryExpected);
          }
          if (retryRows.length > rawRows.length) {
            parsed = retryParsed;
            rawRows = retryRows;
            rawResponseText = retryRaw;
          }
        } catch (retryErr) {
          console.warn('[DST OCR] Partial-extraction retry failed; keeping first-pass rows:', retryErr);
        }
      } else {
        console.warn(
          `[DST OCR] Skipping partial-extraction retry after slow pass 1 (${elapsedAfterPass1}ms) to stay within timeout budget.`,
        );
      }
    }

    if (rawRows.length === 0) {
      throw new OcrExtractionError(
        'لم يتم العثور على أي صفوف جمعيات أو أرقام مقروءة في الصورة. تحقق من وضوح الصورة أو قم بتدويرها.',
        'NO_ROWS_FOUND',
        rawResponseText,
      );
    }

    const summaryNoteClean = sanitizeExtractedText(parsed.summaryNote || '');

    // Track duplicate matched associations across rows
    const matchCounts = new Map<string, number>();
    const interim = rawRows.map((row, idx) => {
      const extractedName = sanitizeExtractedText(row.name || row.associationName || `صف ${idx + 1}`);
      let match = matchAssociationName(extractedName, params.associations);
      if (!match.associationId && rawRows.length === 1 && summaryNoteClean) {
        const noteMatch = matchAssociationName(summaryNoteClean, params.associations);
        if (noteMatch.associationId) {
          match = noteMatch;
        }
      }
      if (match.associationId) {
        matchCounts.set(match.associationId, (matchCounts.get(match.associationId) || 0) + 1);
      }
      return { row, idx, extractedName, match };
    });

    const rows: SheetOcrExtractedRow[] = interim.map(({ row, idx, extractedName, match }) => {
      const duplicateAssociationWarning = Boolean(
        match.associationId && (matchCounts.get(match.associationId) || 0) > 1,
      );

      let ureaOpening: number | null = null;
      let nitrateOpening: number | null = null;
      let sulfateOpening: number | null = null;
      let ureaClosing: number | null = null;
      let nitrateClosing: number | null = null;
      let sulfateClosing: number | null = null;
      let ureaSettlement: number | null = null;
      let nitrateSettlement: number | null = null;
      let sulfateSettlement: number | null = null;
      let ureaExtractedDisbursed: number | null = null;
      let nitrateExtractedDisbursed: number | null = null;
      let sulfateExtractedDisbursed: number | null = null;

      if (isFullSheet) {
        const s = extractTriplet(row.s);
        const e = extractTriplet(row.e);
        const t = extractTriplet(row.t);
        const p = extractTriplet(row.p);
        [ureaOpening, nitrateOpening, sulfateOpening] = s;
        [ureaClosing, nitrateClosing, sulfateClosing] = e;
        [ureaSettlement, nitrateSettlement, sulfateSettlement] = t;
        [ureaExtractedDisbursed, nitrateExtractedDisbursed, sulfateExtractedDisbursed] = p;
      } else {
        const v = extractTriplet(row.v);
        if (safeSectionType === 'opening') {
          [ureaOpening, nitrateOpening, sulfateOpening] = v;
        } else if (safeSectionType === 'closing') {
          [ureaClosing, nitrateClosing, sulfateClosing] = v;
        } else if (safeSectionType === 'settlement') {
          [ureaSettlement, nitrateSettlement, sulfateSettlement] = v;
        }
      }

      // Cross-check extracted "المنصرف" (p) vs (s - e) when both exist
      const disbursedMismatchWarnings: string[] = [];
      const checkDisbursed = (
        label: string,
        sVal: number | null,
        eVal: number | null,
        pVal: number | null,
      ) => {
        if (sVal !== null && eVal !== null && pVal !== null) {
          const expected = Number((sVal - eVal).toFixed(3));
          if (Math.abs(expected - pVal) > 0.01) {
            disbursedMismatchWarnings.push(
              `${label}: المنصرف المقروء (${pVal}) يختلف عن (بداية − نهاية) = ${expected}`,
            );
          }
        }
      };

      if (isFullSheet) {
        checkDisbursed('يوريا', ureaOpening, ureaClosing, ureaExtractedDisbursed);
        checkDisbursed('نترات', nitrateOpening, nitrateClosing, nitrateExtractedDisbursed);
        checkDisbursed('سلفات', sulfateOpening, sulfateClosing, sulfateExtractedDisbursed);
      }

      // Check if relevant fields contain null
      const relevantValues: Array<number | null> = isFullSheet
        ? [
            ureaOpening,
            ureaClosing,
            ureaSettlement,
            nitrateOpening,
            nitrateClosing,
            nitrateSettlement,
            sulfateOpening,
            sulfateClosing,
            sulfateSettlement,
          ]
        : safeSectionType === 'opening'
          ? [ureaOpening, nitrateOpening, sulfateOpening]
          : safeSectionType === 'closing'
            ? [ureaClosing, nitrateClosing, sulfateClosing]
            : [ureaSettlement, nitrateSettlement, sulfateSettlement];

      const hasNullCell = relevantValues.some((v) => v === null);
      const confidence = calibrateRowConfidence({
        rawConfidence: row.conf ?? row.confidence,
        hasNullCell,
        hasArithmeticMismatch: disbursedMismatchWarnings.length > 0,
        hasStrongAssociationMatch: Boolean(match.associationId && match.confidence >= 0.75),
      });
      const needsReview =
        confidence < 0.8 ||
        hasNullCell ||
        !match.associationId ||
        match.confidence < 0.75 ||
        disbursedMismatchWarnings.length > 0 ||
        duplicateAssociationWarning;

      return {
        rowIndex: idx + 1,
        extractedName,
        matchedAssociationId: match.associationId,
        matchConfidence: match.confidence,
        ureaOpening,
        ureaClosing,
        ureaSettlement,
        ureaExtractedDisbursed,
        nitrateOpening,
        nitrateClosing,
        nitrateSettlement,
        nitrateExtractedDisbursed,
        sulfateOpening,
        sulfateClosing,
        sulfateSettlement,
        sulfateExtractedDisbursed,
        disbursedMismatchWarnings,
        duplicateAssociationWarning,
        confidence,
        needsReview,
        // Automatically uncheck any row needing review (<0.8 confidence, null, unmatched, duplicate, or mismatch)
        include: !needsReview,
        notes: sanitizeExtractedText(row.notes || ''),
      };
    });

    const summaryNote = buildShortageSummaryNote(summaryNoteClean, rows.length, expectedCount);

    return {
      rows,
      summaryNote,
      rawResponseText,
    };
  } catch (error) {
    throw toArabicOcrError(error, rawResponseText);
  }
}

export async function analyzeSingleSheetOcr(params: {
  imageBase64: string;
  mimeType: string;
  associationName: string;
  fertilizerNameAr: string;
  lastRecordedBalance: number;
}): Promise<{
  extractedOpeningBalance: number | null;
  extractedClosingBalance: number | null;
  extractedSettlement: number | null;
  confidence: number;
  notes: string;
  rawResponseText: string;
}> {
  const { base64, effectiveMime } = validateOcrImageInput(params.imageBase64, params.mimeType);

  const safeAssocName = sanitizeOcrPromptText(params.associationName, 120) || 'غير محددة';
  const safeFertName = sanitizeOcrPromptText(params.fertilizerNameAr, 80) || 'سماد';
  const safeBalance = Number.isFinite(params.lastRecordedBalance) ? params.lastRecordedBalance : 0;

  const prompt = [
    `اقرأ صورة كشف المخزون الفردي للجمعية الزراعية: "${safeAssocName}" لصنف السماد: "${safeFertName}".`,
    `آخر رصيد مسجل بالنظام للمقارنة هو: ${safeBalance} شيكارة.`,
    `اقرأ كل رقم مكتوب بوضوح حتى لو كان بخط اليد أو مكتوبًا بشكل غير منتظم، ولا تترك الخانة فارغة إلا إذا كانت فعليًا غير مقروءة، ممحوة، أو خارج الإطار. وبالمقابل: لا تخمّن رقمًا غير واضح أبدًا؛ في هذه الحالة أعد null وحوّل الأرقام العربية ٠-٩ إلى إنجليزية. لا يوجد عمود وارد.`,
    `إلزامي — حقل notes: لأي خانة أُعيدت بقيمة null، اكتب ملاحظة توضيحية محددة تذكر اسم الخانة وسبب عدم وضوحها بدقة (مثال: "رقم التسوية غير واضح بسبب انعكاس الضوء" أو "الرصيد الختامي خارج الإطار") بدلاً من الملاحظات العامة.`,
  ].join('\n');

  let rawResponseText = '';
  try {
    const response = await runWithGeminiFailover((ai) =>
      ai.models.generateContent({
        model: OCR_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: effectiveMime,
                data: base64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          systemInstruction: SHEET_OCR_SYSTEM_INSTRUCTION,
          ...buildOcrThinkingConfig(OCR_MODEL),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              extractedOpeningBalance: { type: Type.NUMBER, nullable: true },
              extractedClosingBalance: { type: Type.NUMBER, nullable: true },
              extractedSettlement: { type: Type.NUMBER, nullable: true },
              confidence: { type: Type.NUMBER },
              notes: {
                type: Type.STRING,
                description:
                  'ملاحظة توضيحية محددة تشرح سبب أي قيمة أُعيدت null (اسم الخانة والسبب الدقيق مثل انعكاس الضوء أو الطمس أو خارج الإطار) بدلاً من الملاحظات العامة.',
              },
            },
            required: ['confidence', 'notes'],
          },
        },
      }),
    );

    rawResponseText = (response.text || '').trim();
    const parsed = JSON.parse(rawResponseText || '{}') as Record<string, unknown>;
    const rawConf = parsed.confidence !== undefined && parsed.confidence !== null ? Number(parsed.confidence) : Number.NaN;
    return {
      extractedOpeningBalance: sanitizeNullableNumber(parsed.extractedOpeningBalance),
      extractedClosingBalance: sanitizeNullableNumber(parsed.extractedClosingBalance),
      extractedSettlement: sanitizeNullableNumber(parsed.extractedSettlement),
      confidence: Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf)) : 0.75,
      notes: sanitizeExtractedText(parsed.notes || 'تم تحليل الكشف الفردي.'),
      rawResponseText,
    };
  } catch (error) {
    throw toArabicOcrError(error, rawResponseText);
  }
}

export async function extractManifestOcr(params: {
  imageBase64: string;
  mimeType: string;
  governorates: Governorate[];
  associations: AgriculturalAssociation[];
}): Promise<ManifestOcrExtractedData> {
  const { base64, effectiveMime } = validateOcrImageInput(params.imageBase64, params.mimeType);

  const assocSample = params.associations
    .slice(0, 60)
    .map((a) => sanitizeOcrPromptText(a?.nameAr, 120))
    .filter(Boolean)
    .join('، ');
  const govSample = params.governorates
    .slice(0, 40)
    .map((g) => sanitizeOcrPromptText(g?.nameAr, 100))
    .filter(Boolean)
    .join('، ');

  const prompt = [
    `أنت خبير استخراج بيانات بوالص شحن ونقل الأسمدة الزراعية المصرية.`,
    `اقرأ كل رقم ونص مكتوب بوضوح حتى لو كان بخط اليد أو مكتوبًا بشكل غير منتظم، ولا تترك الحقل فارغًا إلا إذا كان فعليًا غير مقروء، ممحوًا، أو خارج الإطار. وبالمقابل: لا تخمّن أي قيمة غير واضحة أبدًا؛ أعد نصًا فارغًا أو null للأرقام.`,
    `اذكر صراحة في مصفوفة warnings سبب أي حقل مهم تركته فارغًا أو null (مثال: "رقم البوليصة غير واضح بسبب الطمس" أو "التاريخ خارج إطار الصورة").`,
    `المحافظات المرجعية: ${govSample}.`,
    `أمثلة الجمعيات: ${assocSample}.`,
    `حدد نوع السماد من القيم: urea (يوريا) أو nitrate (نترات) أو sulfate (سلفات). إذا لم يكن نوع السماد واضحًا أو غير مذكور فأرجِع نصًا فارغًا دون تخمين.`,
    `أرجِع التاريخ بصيغة YYYY-MM-DD إن كان مكتوبًا بوضوح فقط (وإلا أرجِع نصًا فارغًا دون افتراض تاريخ اليوم)، والوقت بصيغة HH:MM، وعدد الشكاير والوزن بالطن، وحوّل الأرقام العربية ٠-٩ إلى إنجليزية.`,
  ].join('\n');

  try {
    const response = await runWithGeminiFailover((ai) =>
      ai.models.generateContent({
        model: OCR_MODEL,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: effectiveMime,
                data: base64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          systemInstruction: MANIFEST_OCR_SYSTEM_INSTRUCTION,
          ...buildOcrThinkingConfig(OCR_MODEL),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              manifestNumber: { type: Type.STRING },
              arrivalDate: { type: Type.STRING },
              arrivalTime: { type: Type.STRING },
              governorateName: { type: Type.STRING },
              associationName: { type: Type.STRING },
              fertilizerCode: { type: Type.STRING },
              manifestBags: { type: Type.INTEGER, nullable: true },
              weightTons: { type: Type.NUMBER, nullable: true },
              tractorPlate: { type: Type.STRING },
              driverName: { type: Type.STRING },
              driverPhone: { type: Type.STRING },
              driverNationalId: { type: Type.STRING },
              supplySource: { type: Type.STRING },
              confidence: { type: Type.NUMBER },
              warnings: {
                type: Type.ARRAY,
                description:
                  'قائمة ملاحظات توضيحية محددة لكل حقل مهم تُرك فارغًا أو null توضح اسم الحقل وسبب عدم وضوحه بدقة (مثل الطمس أو انعكاس الضوء أو خارج الإطار).',
                items: { type: Type.STRING },
              },
            },
            required: ['manifestNumber', 'confidence', 'warnings'],
          },
        },
      }),
    );

    const parsed = JSON.parse((response.text || '{}').trim()) as Record<string, unknown>;
    const govName = sanitizeExtractedText(parsed.governorateName || '');
    const assocName = sanitizeExtractedText(parsed.associationName || '');

    const normGov = normalizeArabicName(govName);
    const matchedGov =
      params.governorates.find((g) => {
        const ng = normalizeArabicName(g.nameAr);
        return normGov && (ng === normGov || ng.includes(normGov) || normGov.includes(ng));
      }) || null;

    const scopedAssocs = matchedGov
      ? params.associations.filter((a) => a.governorateId === matchedGov.id)
      : params.associations;
    const assocMatch = matchAssociationName(assocName, scopedAssocs.length ? scopedAssocs : params.associations);

    const rawFert = sanitizeExtractedText(parsed.fertilizerCode || '').toLowerCase();
    let fertilizerCode: 'urea' | 'nitrate' | 'sulfate' | null = null;
    if (rawFert.includes('urea') || rawFert.includes('يوريا')) fertilizerCode = 'urea';
    else if (rawFert.includes('nitrate') || rawFert.includes('نترات')) fertilizerCode = 'nitrate';
    else if (rawFert.includes('sulfate') || rawFert.includes('سلفات')) fertilizerCode = 'sulfate';

    const rawDate = sanitizeExtractedText(parsed.arrivalDate || '');
    const arrivalDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';

    const warnings = Array.isArray(parsed.warnings)
      ? parsed.warnings.map((w) => sanitizeExtractedText(w)).filter(Boolean)
      : [];

    if (!fertilizerCode) {
      warnings.push('لم يتم التعرف على نوع السماد في البوليصة؛ يجب تحديد نوع السماد يدويًا قبل الاعتماد.');
    }
    if (!arrivalDate) {
      warnings.push('تاريخ الوصول غير واضح أو مفقود في البوليصة؛ يجب إدخال التاريخ يدويًا قبل الاعتماد.');
    }

    const bags = sanitizeNullableNumber(parsed.manifestBags);
    const tons = sanitizeNullableNumber(parsed.weightTons);
    if (bags === null && tons !== null) {
      warnings.push('عدد الشكاير غير مكتوب صراحة؛ يمكنك استخدام زر تحويل الطن إلى شكاير بعد تحديد نوع السماد.');
    }

    return {
      manifestNumber: sanitizeExtractedText(parsed.manifestNumber || ''),
      arrivalDate,
      arrivalTime: sanitizeExtractedText(parsed.arrivalTime || ''),
      governorateName: govName,
      matchedGovernorateId: matchedGov?.id || null,
      associationName: assocName,
      matchedAssociationId: assocMatch.associationId,
      fertilizerCode,
      manifestBags: bags !== null ? Math.round(bags) : null,
      weightTons: tons,
      tractorPlate: sanitizeExtractedText(parsed.tractorPlate || ''),
      driverName: sanitizeExtractedText(parsed.driverName || ''),
      driverPhone: sanitizeExtractedText(parsed.driverPhone || ''),
      driverNationalId: sanitizeExtractedText(parsed.driverNationalId || ''),
      supplySource: sanitizeExtractedText(parsed.supplySource || ''),
      confidence: (() => {
        const c = parsed.confidence !== undefined && parsed.confidence !== null ? Number(parsed.confidence) : Number.NaN;
        return Number.isFinite(c) ? Math.max(0, Math.min(1, c)) : 0.8;
      })(),
      warnings,
    };
  } catch (error) {
    throw toArabicOcrError(error);
  }
}
