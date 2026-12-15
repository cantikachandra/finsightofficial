import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import nodemailer from 'nodemailer';
import * as db from '../lib/db.js';
import { DatabaseConfigError } from '../lib/db.js';
import {
  createSessionToken,
  extractBearerToken,
  hashPassword,
  requireAdminAuth,
  requireAuth,
  verifyPassword,
  verifySessionToken,
  type AuthenticatedRequest,
} from '../lib/auth.js';

const app = express();
app.set('trust proxy', 1);

// Official SMTP Configuration (loaded purely from server environment variables)
const SENDER_EMAIL = process.env.SMTP_USER || 'finsight.offc@gmail.com';
const SENDER_PASS = process.env.SMTP_PASS || '';

const mailTransporter = SENDER_PASS
  ? nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: SENDER_EMAIL,
        pass: SENDER_PASS,
      },
    })
  : null;

async function sendVerificationEmail(
  targetEmail: string,
  code: string,
  recipientName: string = 'Pemilik Usaha'
) {
  if (!mailTransporter) {
    return { success: false, error: 'SMTP_PASS belum dikonfigurasi.' };
  }
  try {
    const mailOptions = {
      from: `"FinSight Official" <${SENDER_EMAIL}>`,
      to: targetEmail,
      subject: `Kode Verifikasi FinSight UMKM: ${code}`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff;">
          <div style="text-align: center; margin-bottom: 20px;">
            <div style="display: inline-block; background: #2563eb; color: #ffffff; font-weight: bold; font-size: 20px; padding: 10px 18px; border-radius: 12px; margin-bottom: 8px;">
              FinSight UMKM
            </div>
            <h2 style="color: #0f172a; margin: 8px 0 0 0; font-size: 20px; font-weight: 700;">Konfirmasi Pendaftaran Akun</h2>
            <p style="color: #64748b; font-size: 13px; margin: 4px 0 0 0;">Platform Pembukuan Kasir &amp; Keuangan UMKM Siap Pinjam</p>
          </div>
          <div style="background-color: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 20px; text-align: center; margin-bottom: 20px;">
            <p style="color: #1e40af; font-size: 14px; margin: 0 0 12px 0;">
              Halo <b>${recipientName}</b>, gunakan kode verifikasi di bawah ini untuk mengonfirmasi akun Anda:
            </p>
            <div style="font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #1d4ed8; font-family: monospace; background: #ffffff; padding: 12px 24px; border-radius: 8px; display: inline-block; border: 2px dashed #2563eb;">
              ${code}
            </div>
            <p style="color: #64748b; font-size: 12px; margin: 12px 0 0 0;">
              Kode ini berlaku selama 30 menit. Mohon tidak membagikan kode ini kepada pihak lain.
            </p>
          </div>
          <p style="color: #94a3b8; font-size: 11px; text-align: center; margin: 0; line-height: 1.5;">
            Email ini dikirim secara resmi dari akun <b>${SENDER_EMAIL}</b> untuk aktivasi akun FinSight Anda.
          </p>
        </div>
      `,
    };
    const info = await mailTransporter.sendMail(mailOptions);
    return { success: true, messageId: info.messageId };
  } catch (err: any) {
    console.warn(`[SMTP Warning] Unable to deliver email: ${err.message}`);
    return { success: false, error: err.message };
  }
}

async function sendMagicLinkEmail(
  targetEmail: string,
  magicLoginUrl: string,
  recipientName: string = 'Pemilik Usaha'
) {
  if (!mailTransporter) {
    return { success: false, error: 'SMTP_PASS belum dikonfigurasi.' };
  }
  try {
    const mailOptions = {
      from: `"FinSight Official" <${SENDER_EMAIL}>`,
      to: targetEmail,
      subject: `Link Konfirmasi Masuk FinSight UMKM - Sekali Klik`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px; border: 1px solid #e2e8f0; border-radius: 20px; background-color: #ffffff; color: #0f172a;">
          <div style="text-align: center; margin-bottom: 24px;">
            <div style="display: inline-block; background: linear-gradient(135deg, #2563eb, #1d4ed8); color: #ffffff; font-weight: 800; font-size: 22px; padding: 10px 22px; border-radius: 12px; margin-bottom: 8px; letter-spacing: -0.5px;">
              FINSIGHT
            </div>
            <h2 style="color: #0f172a; margin: 6px 0 0 0; font-size: 20px; font-weight: 700;">Konfirmasi Masuk Akun Anda</h2>
            <p style="color: #64748b; font-size: 13px; margin: 4px 0 0 0;">Platform Pembukuan Kasir, Kas Harian &amp; Laporan Siap Pinjam</p>
          </div>
          <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; text-align: center; margin-bottom: 24px;">
            <p style="color: #334155; font-size: 14px; margin: 0 0 20px 0; line-height: 1.6;">
              Halo <b>${recipientName}</b>, kami menerima permintaan login untuk akun <b>${targetEmail}</b>.<br/>
              Klik tombol di bawah ini untuk langsung terkonfirmasi dan membuka dashboard keuangan Anda:
            </p>
            <a href="${magicLoginUrl}" style="background: linear-gradient(135deg, #2563eb, #1d4ed8); color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 12px; display: inline-block;">
              Konfirmasi & Masuk ke FinSight &rarr;
            </a>
            <p style="color: #94a3b8; font-size: 12px; margin: 18px 0 0 0;">
              Link ini berlaku selama 30 menit. Cukup klik sekali untuk masuk secara aman.
            </p>
          </div>
        </div>
      `,
    };
    const info = await mailTransporter.sendMail(mailOptions);
    return { success: true, messageId: info.messageId };
  } catch (err: any) {
    console.warn(`[SMTP Warning] Magic link send note: ${err.message}`);
    return { success: false, error: err.message };
  }
}

async function sendPasswordResetEmail(
  targetEmail: string,
  resetUrl: string,
  recipientName: string = 'Pemilik Usaha'
) {
  if (!mailTransporter) {
    return { success: false, error: 'SMTP_PASS belum dikonfigurasi.' };
  }
  try {
    const mailOptions = {
      from: `"FinSight Official" <${SENDER_EMAIL}>`,
      to: targetEmail,
      subject: `Konfirmasi Reset Kata Sandi FinSight UMKM`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 24px; border: 1px solid #e2e8f0; border-radius: 20px; background-color: #ffffff; color: #0f172a;">
          <div style="text-align: center; margin-bottom: 24px;">
            <div style="display: inline-block; background: linear-gradient(135deg, #2563eb, #1d4ed8); color: #ffffff; font-weight: 800; font-size: 22px; padding: 10px 22px; border-radius: 12px; margin-bottom: 8px;">
              FINSIGHT
            </div>
            <h2 style="color: #0f172a; margin: 6px 0 0 0; font-size: 20px; font-weight: 700;">Konfirmasi Lupa Kata Sandi</h2>
          </div>
          <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; text-align: center; margin-bottom: 24px;">
            <p style="color: #334155; font-size: 14px; margin: 0 0 20px 0; line-height: 1.6;">
              Halo <b>${recipientName}</b>, klik tombol di bawah ini untuk mengatur ulang kata sandi akun <b>${targetEmail}</b>:
            </p>
            <a href="${resetUrl}" style="background: linear-gradient(135deg, #2563eb, #1d4ed8); color: #ffffff; text-decoration: none; font-size: 15px; font-weight: 700; padding: 14px 32px; border-radius: 12px; display: inline-block;">
              Konfirmasi & Buat Kata Sandi Baru &rarr;
            </a>
          </div>
        </div>
      `,
    };
    const info = await mailTransporter.sendMail(mailOptions);
    return { success: true, messageId: info.messageId };
  } catch (err: any) {
    console.warn(`[SMTP Reset Warning]: ${err.message}`);
    return { success: false, error: err.message };
  }
}

// Vercel-safe body parsing: handles string/Buffer/pre-parsed bodies safely
const jsonParser = express.json({ limit: '35mb' });
const urlencodedParser = express.urlencoded({ extended: true, limit: '35mb' });

app.use((req, res, next) => {
  if (Buffer.isBuffer(req.body)) {
    const text = req.body.toString('utf8').trim();
    if (!text) {
      req.body = {};
      return next();
    }
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (contentType.includes('application/x-www-form-urlencoded') && !text.startsWith('{')) {
      req.body = Object.fromEntries(new URLSearchParams(text).entries());
      return next();
    }
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        req.body = JSON.parse(text);
        return next();
      } catch {
        // Fall through
      }
    }
  }
  if (typeof req.body === 'string') {
    const trimmed = req.body.trim();
    if (!trimmed) {
      req.body = {};
      return next();
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        req.body = JSON.parse(trimmed);
        return next();
      } catch {
        // Fall through to Express body parser
      }
    }
  }
  if (req.body !== undefined && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return next();
  }
  if (req.readableEnded && req.body === undefined) {
    req.body = {};
    return next();
  }
  return jsonParser(req, res, next);
});

app.use((req, res, next) => {
  if (req.body !== undefined && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return next();
  }
  if (req.readableEnded) {
    req.body = {};
    return next();
  }
  return urlencodedParser(req, res, next);
});

function sanitizeUser(user: any) {
  if (!user) return null;
  const { passwordHash: _, ...safeUser } = user;
  return safeUser;
}

function resolveAuthorizedUserId(req: Request, requestedUserId?: string): string | null {
  const authUser = (req as AuthenticatedRequest).authUser;
  if (!authUser) return null;
  const requested = requestedUserId?.trim();
  if (authUser.role === 'admin' && requested) {
    return requested;
  }
  if (requested && requested !== authUser.sub) {
    return null;
  }
  return authUser.sub;
}

// Lazy Gemini AI client reader (picks up env vars cleanly in serverless cold starts)
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractGeminiErrorInfo(err: any): { status: number; message: string; codeText: string } {
  const rawMessage = String(err?.message || err || '');
  let status = Number(err?.status || err?.code || 0);
  let message = rawMessage;
  let codeText = String(err?.statusText || '');

  // GoogleGenAI often puts serialized JSON inside err.message
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart));
      const inner = parsed?.error || parsed;
      if (inner?.code && !status) status = Number(inner.code);
      if (inner?.message) message = String(inner.message);
      if (inner?.status) codeText = String(inner.status);
    } catch {
      // keep raw message
    }
  }

  return { status: status || 500, message, codeText };
}

function mapGeminiError(err: any): { status: number; message: string } {
  const info = extractGeminiErrorInfo(err);
  const upperCode = info.codeText.toUpperCase();
  const upperMsg = info.message.toUpperCase();

  if (info.status === 400 && (upperMsg.includes('API_KEY') || upperCode.includes('INVALID_ARGUMENT'))) {
    if (upperMsg.includes('API_KEY') || upperMsg.includes('KEY')) {
      return {
        status: 400,
        message:
          'API key Gemini tidak valid atau belum aktif. Periksa GEMINI_API_KEY pada pengaturan environment server / Settings > Secrets.',
      };
    }
    return {
      status: 400,
      message: `Format gambar atau permintaan OCR tidak valid: ${info.message}`,
    };
  }

  if (info.status === 403 || upperCode === 'PERMISSION_DENIED') {
    return {
      status: 403,
      message:
        'Akses ke layanan AI Gemini ditolak (403). Pastikan GEMINI_API_KEY memiliki izin aktif pada Settings > Secrets atau environment Vercel.',
    };
  }

  if (info.status === 404 || upperCode === 'NOT_FOUND') {
    return {
      status: 404,
      message: 'Model AI OCR tidak ditemukan atau tidak didukung.',
    };
  }

  if (info.status === 429 || upperCode === 'RESOURCE_EXHAUSTED') {
    return {
      status: 429,
      message:
        'Kuota permintaan AI Gemini sedang penuh (429). Silakan tunggu beberapa detik lalu coba scan ulang.',
    };
  }

  if (info.status === 503 || upperCode === 'UNAVAILABLE') {
    return {
      status: 503,
      message:
        'Server AI Gemini sedang mengalami lonjakan trafik sementara (503). Silakan coba beberapa detik lagi atau gunakan Scan Offline (OCR Lokal) untuk nota.',
    };
  }

  return {
    status: 502,
    message: `Gagal terhubung ke layanan AI Gemini: ${info.message || 'kesalahan tidak diketahui'}`,
  };
}

async function generateGeminiWithRetry(
  ai: GoogleGenAI,
  params: { contents: any; config?: Record<string, any> }
) {
  const modelPlan: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
  ];

  let lastError: any;
  for (let i = 0; i < modelPlan.length; i++) {
    const step = modelPlan[i];
    try {
      const mergedConfig = {
        ...(params.config || {}),
        thinkingConfig: { thinkingLevel: step.thinkingLevel },
      };
      return await ai.models.generateContent({
        model: step.model,
        contents: params.contents,
        config: mergedConfig,
      });
    } catch (err: any) {
      lastError = err;
      const info = extractGeminiErrorInfo(err);
      const isTransient =
        info.status === 503 ||
        info.status === 429 ||
        info.status >= 500 ||
        info.codeText.toUpperCase() === 'UNAVAILABLE';
      if (!isTransient && info.status !== 404) {
        throw err;
      }
      if (i < modelPlan.length - 1) {
        await sleep(650 * (i + 1));
      }
    }
  }
  throw lastError;
}

function parseNumericToken(val: any): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val !== 'string') return 0;
  const cleaned = val.replace(/[^\d.,-]/g, '').trim();
  if (!cleaned) return 0;
  // Handle Indonesian thousand separators like "25.000" or "1.250.000"
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
  }
  // Handle US/comma thousand separators like "25,000"
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    return Number(cleaned.replace(/,/g, '')) || 0;
  }
  const normalized = cleaned.replace(',', '.');
  const num = Number(normalized);
  return Number.isFinite(num) ? num : 0;
}

function extractNumbersFromRawText(rawText: string): Array<{ label: string; rawToken: string; value: number }> {
  if (!rawText) return [];
  const results: Array<{ label: string; rawToken: string; value: number }> = [];
  const seen = new Set<string>();
  const lines = rawText.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const matches = trimmed.match(/(?:Rp\.?\s*)?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|(?:Rp\.?\s*)\d+/gi);
    if (!matches) continue;
    for (const token of matches) {
      const val = Math.round(parseNumericToken(token));
      if (val <= 0) continue;
      const key = `${token}|${val}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const label = trimmed.replace(token, '').replace(/[:\-=]+$/, '').trim().slice(0, 40) || 'Nominal Nota';
      results.push({ label, rawToken: token.trim(), value: val });
      if (results.length >= 20) return results;
    }
  }
  return results;
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<any> | any
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function getBaseUrl(req: Request): string {
  if (process.env.APP_URL) return process.env.APP_URL;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return `${req.protocol}://${req.get('host')}`;
}

function validateStrongPassword(pw: string): string | null {
  if (!pw || pw.length < 8) return 'Kata sandi minimal 8 karakter.';
  if (!/[A-Z]/.test(pw)) return 'Kata sandi harus mengandung minimal 1 huruf besar (A-Z).';
  if (!/[a-z]/.test(pw)) return 'Kata sandi harus mengandung minimal 1 huruf kecil (a-z).';
  if (!/[0-9]/.test(pw)) return 'Kata sandi harus mengandung minimal 1 angka (0-9).';
  if (!/[^A-Za-z0-9]/.test(pw)) {
    return 'Kata sandi harus mengandung minimal 1 simbol khusus (contoh: !@#$%^&*).';
  }
  return null;
}

type AnalysisPeriodKey = '7d' | '1m' | '3m' | '6m' | '1y' | 'all' | 'custom';

function formatRangeLabelId(startDate?: string, endDate?: string): string {
  const fmt = (iso: string) => {
    const d = new Date(`${iso}T00:00:00`);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  if (startDate && endDate) {
    return startDate === endDate ? fmt(startDate) : `${fmt(startDate)} - ${fmt(endDate)}`;
  }
  if (startDate) return `Sejak ${fmt(startDate)}`;
  if (endDate) return `Hingga ${fmt(endDate)}`;
  return 'Semua Waktu';
}

function getPeriodMeta(
  periodInput?: string,
  startDate?: string,
  endDate?: string,
  customLabel?: string
): {
  key: AnalysisPeriodKey;
  label: string;
  shortLabel: string;
  days: number;
  startDate?: string;
  endDate?: string;
  forecastPeriod: string;
  basisLabel: string;
  forecastDays: number;
} {
  const cleanStart = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : undefined;
  const cleanEnd = endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate) ? endDate : undefined;

  if (periodInput === 'all' && !cleanStart && !cleanEnd) {
    return {
      key: 'all',
      label: customLabel || 'Semua Waktu',
      shortLabel: 'Semua Waktu',
      days: 365,
      forecastPeriod: 'Proyeksi Triwulan (3 Bulan) ke Depan',
      basisLabel: 'Analisis Keseluruhan Data -> Proyeksi 3 Bulan',
      forecastDays: 90,
    };
  }

  if (cleanStart || cleanEnd) {
    const s = cleanStart || cleanEnd!;
    const e = cleanEnd || cleanStart!;
    const normalizedStart = s <= e ? s : e;
    const normalizedEnd = s <= e ? e : s;
    const startMs = new Date(`${normalizedStart}T00:00:00`).getTime();
    const endMs = new Date(`${normalizedEnd}T00:00:00`).getTime();
    const diffDays =
      !isNaN(startMs) && !isNaN(endMs)
        ? Math.max(1, Math.round(Math.abs(endMs - startMs) / (1000 * 60 * 60 * 24)) + 1)
        : 30;
    const resolvedLabel = customLabel || formatRangeLabelId(normalizedStart, normalizedEnd);
    const forecastDays = diffDays <= 14 ? 7 : diffDays <= 45 ? 14 : diffDays <= 120 ? 30 : 90;
    const forecastPeriod =
      forecastDays === 7
        ? 'Proyeksi 1 Minggu ke Depan'
        : forecastDays === 14
        ? 'Proyeksi 2 Minggu ke Depan'
        : forecastDays === 30
        ? 'Proyeksi 1 Bulan ke Depan'
        : 'Proyeksi Triwulan (3 Bulan) ke Depan';

    const validKey: AnalysisPeriodKey =
      periodInput === '7d' ||
      periodInput === '1m' ||
      periodInput === '3m' ||
      periodInput === '6m' ||
      periodInput === '1y'
        ? periodInput
        : 'custom';

    return {
      key: validKey,
      label: resolvedLabel,
      shortLabel: resolvedLabel,
      days: diffDays,
      startDate: normalizedStart,
      endDate: normalizedEnd,
      forecastPeriod,
      basisLabel: `Analisis ${resolvedLabel} (${diffDays} Hari) -> ${forecastPeriod}`,
      forecastDays,
    };
  }

  switch (periodInput) {
    case '7d':
      return {
        key: '7d',
        label: '7 Hari Terakhir',
        shortLabel: '7 Hari',
        days: 7,
        forecastPeriod: 'Proyeksi 7 Hari ke Depan',
        basisLabel: 'Analisis 7 Hari Terakhir -> Proyeksi 1 Minggu',
        forecastDays: 7,
      };
    case '3m':
      return {
        key: '3m',
        label: 'Triwulan (3 Bulan Terakhir)',
        shortLabel: 'Triwulan',
        days: 90,
        forecastPeriod: 'Proyeksi 1 Bulan ke Depan',
        basisLabel: 'Analisis Triwulan (90 Hari) -> Proyeksi 1 Bulan',
        forecastDays: 30,
      };
    case '6m':
      return {
        key: '6m',
        label: 'Setengah Tahun (6 Bulan Terakhir)',
        shortLabel: 'Setengah Tahun',
        days: 180,
        forecastPeriod: 'Proyeksi Triwulan (3 Bulan) ke Depan',
        basisLabel: 'Analisis 6 Bulan (180 Hari) -> Proyeksi 3 Bulan',
        forecastDays: 90,
      };
    case '1y':
      return {
        key: '1y',
        label: '1 Tahun Penuh (12 Bulan Terakhir)',
        shortLabel: '1 Tahun',
        days: 365,
        forecastPeriod: 'Proyeksi Triwulan (3 Bulan) ke Depan',
        basisLabel: 'Analisis 1 Tahun (365 Hari) -> Proyeksi 3 Bulan',
        forecastDays: 90,
      };
    case '1m':
    default:
      return {
        key: '1m',
        label: '1 Bulan Terakhir (30 Hari)',
        shortLabel: '1 Bulan',
        days: 30,
        forecastPeriod: 'Proyeksi 2 Minggu ke Depan',
        basisLabel: 'Analisis 1 Bulan (30 Hari) -> Proyeksi 2 Minggu',
        forecastDays: 14,
      };
  }
}

function extractTxIsoDateServer(t: any): string {
  const raw = String(t.date || t.createdAt || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const d = new Date(raw);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return '';
}

function filterTransactionsByPeriod(
  userTransactions: any[],
  periodDays: number,
  startDate?: string,
  endDate?: string,
  periodKey?: AnalysisPeriodKey
) {
  if (periodKey === 'all' && !startDate && !endDate) {
    return userTransactions;
  }

  if (startDate || endDate) {
    return userTransactions.filter((t) => {
      const txIso = extractTxIsoDateServer(t);
      if (!txIso) return false;
      if (startDate && txIso < startDate) return false;
      if (endDate && txIso > endDate) return false;
      return true;
    });
  }

  const cutoff = new Date();
  cutoff.setHours(0, 0, 0, 0);
  cutoff.setDate(cutoff.getDate() - periodDays);
  const cutoffTime = cutoff.getTime();

  return userTransactions.filter((t) => {
    const txTime = new Date(t.date || t.createdAt).getTime();
    return !isNaN(txTime) && txTime >= cutoffTime;
  });
}

function calculateBusinessHealth(
  userTransactions: any[],
  periodInput: string = '1m',
  startDate?: string,
  endDate?: string,
  customLabel?: string
) {
  const meta = getPeriodMeta(periodInput, startDate, endDate, customLabel);
  const periodTxs = filterTransactionsByPeriod(
    userTransactions,
    meta.days,
    meta.startDate,
    meta.endDate,
    meta.key
  );

  const totalIncome = periodTxs
    .filter((t) => t.type === 'income')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const totalExpense = periodTxs
    .filter((t) => t.type === 'expense')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const netProfit = totalIncome - totalExpense;
  const netMargin = totalIncome > 0 ? (netProfit / totalIncome) * 100 : 0;

  const allTimeIncome = userTransactions
    .filter((t) => t.type === 'income')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const allTimeExpense = userTransactions
    .filter((t) => t.type === 'expense')
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const digitalIncome = periodTxs
    .filter(
      (t) =>
        t.type === 'income' &&
        (t.source === 'pos' ||
          t.paymentMethod === 'Transfer Bank' ||
          t.paymentMethod === 'E-Wallet' ||
          t.paymentMethod === 'Kartu' ||
          t.paymentMethod === 'QRIS')
    )
    .reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const digitalAdoptionRate = totalIncome > 0 ? Math.round((digitalIncome / totalIncome) * 100) : 0;

  const avgDailyExpense = totalExpense > 0 ? totalExpense / meta.days : 50000;
  const currentCash = Math.max(0, allTimeIncome - allTimeExpense + 3500000);
  const cashRunwayDays = Math.min(999, Math.round(currentCash / (avgDailyExpense || 1)));

  let score = 50;
  let status: 'hijau' | 'kuning' | 'merah' = 'kuning';
  let title = `Cukup Baik (${meta.shortLabel}) - Perlu Pemantauan`;
  let explanation = `Pada periode ${meta.label} (${periodTxs.length} transaksi), margin laba berada di ${netMargin.toFixed(1)}%. Tetap perhatikan efisiensi biaya bahan baku.`;
  let recommendation =
    'Tingkatkan promosi menu bernilai margin tinggi dan catat setiap transaksi secara konsisten.';
  let fundingReadinessLevel:
    | 'Level 1 (Pemula)'
    | 'Level 2 (Berkembang)'
    | 'Level 3 (Siap KUR / Bankable)' = 'Level 2 (Berkembang)';

  const minTxThreshold = meta.days <= 7 ? 2 : meta.days <= 31 ? 5 : meta.days <= 95 ? 8 : 10;

  if (periodTxs.length === 0) {
    score = 35;
    status = 'merah';
    title = `Belum Ada Data pada Periode ${meta.shortLabel}`;
    explanation = `Belum terdapat transaksi tercatat dalam kurun waktu ${meta.label}.`;
    recommendation =
      'Catat penjualan melalui Kasir POS, input manual, atau scan nota agar analisis dapat berjalan.';
    fundingReadinessLevel = 'Level 1 (Pemula)';
  } else if (netMargin >= 25 && cashRunwayDays >= 20 && periodTxs.length >= minTxThreshold) {
    score = Math.min(
      97,
      Math.round(75 + (netMargin - 25) * 0.45 + (digitalAdoptionRate > 70 ? 10 : 5))
    );
    status = 'hijau';
    title = `Kondisi Prima & Sehat (${meta.shortLabel})`;
    explanation = `Pada ${meta.label} (${periodTxs.length} transaksi), margin laba bersih tercatat ${netMargin.toFixed(1)}% dengan adopsi pencatatan digital ${digitalAdoptionRate}%.`;
    recommendation =
      'Arus kas sangat stabil pada kurun waktu ini. Laporan keuangan Anda layak untuk pengajuan KUR perbankan.';
    fundingReadinessLevel = 'Level 3 (Siap KUR / Bankable)';
  } else if (netMargin < 5 || currentCash < 500000) {
    score = Math.max(25, Math.round(45 - Math.min(20, Math.abs(netMargin))));
    status = 'merah';
    title = `Zona Kritis (${meta.shortLabel}) - Perlu Evaluasi Biaya`;
    explanation = `Pada ${meta.label}, pengeluaran (${netMargin.toFixed(1)}% margin) mendekati atau melampaui pemasukan.`;
    recommendation =
      'Tunda pengeluaran non-esensial, tekan HPP bahan baku, dan dorong penjualan produk bermargin tinggi.';
    fundingReadinessLevel = 'Level 1 (Pemula)';
  }

  const avgDailyIncome = totalIncome > 0 ? totalIncome / meta.days : 180000;
  const avgDailyExp = totalExpense > 0 ? totalExpense / meta.days : 100000;
  const projectedIncome = Math.round(avgDailyIncome * meta.forecastDays * 1.05);
  const projectedExpense = Math.round(avgDailyExp * meta.forecastDays * 0.98);
  const netProjectedCash = projectedIncome - projectedExpense;
  const confidence =
    periodTxs.length === 0
      ? 50
      : Math.min(96, 80 + Math.min(16, Math.floor(periodTxs.length * 0.8)));

  return {
    status,
    score,
    title,
    explanation,
    recommendation,
    netMargin: Number(netMargin.toFixed(1)),
    cashRunwayDays,
    digitalAdoptionRate,
    cashflowStability: status === 'hijau' ? 'Stabil' : status === 'kuning' ? 'Moderat' : 'Fluktuatif',
    fundingReadinessLevel,
    period: meta.key,
    periodLabel: meta.label,
    periodDays: meta.days,
    periodStartDate: meta.startDate,
    periodEndDate: meta.endDate,
    transactionCount: periodTxs.length,
    periodIncome: totalIncome,
    periodExpense: totalExpense,
    periodNetProfit: netProfit,
    forecast: {
      period: meta.forecastPeriod,
      basisLabel: meta.basisLabel,
      projectedIncome,
      projectedExpense,
      netProjectedCash,
      confidence,
      advice:
        netProjectedCash > 0
          ? `Berdasarkan tren ${meta.shortLabel}, diperkirakan surplus kas sebesar Rp ${netProjectedCash.toLocaleString('id-ID')}. Aman untuk re-stock bahan baku atau ekspansi stok.`
          : `Berdasarkan tren ${meta.shortLabel}, arus kas diproyeksikan ketat. Fokus pada efisiensi biaya dan perputaran stok yang ada.`,
    },
  };
}

// -----------------------------------------------------------------------------
// API ROUTES
// -----------------------------------------------------------------------------

// 0. AUTH & DB HEALTH CHECK
app.get(
  '/api/auth/health',
  asyncHandler(async (_req, res) => {
    const status = await db.testDatabaseConnection();
    return res.status(status.ok ? 200 : 503).json(status);
  })
);

app.get(
  '/api/auth/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const user = await db.findUserById(authUser.sub);
    if (!user) {
      return res.status(404).json({ error: 'Akun tidak ditemukan.' });
    }
    return res.json({ success: true, user: sanitizeUser(user) });
  })
);

// 1. AUTH: Register
app.post(
  '/api/auth/register',
  asyncHandler(async (req, res) => {
    const { email, password, confirmPassword, fullName, businessName, businessType, phone, city } =
      req.body || {};

    if (!email || !password || !fullName || !phone) {
      return res
        .status(400)
        .json({ error: 'Nama lengkap, nomor HP, email, dan kata sandi wajib diisi.' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Format alamat email tidak valid.' });
    }

    if (confirmPassword !== undefined && String(password) !== String(confirmPassword)) {
      return res
        .status(400)
        .json({ error: 'Konfirmasi kata sandi tidak cocok. Kata sandi harus sama persis!' });
    }

    const pwErr = validateStrongPassword(String(password));
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    const cleanPhone = String(phone).replace(/[^0-9]/g, '');
    if (cleanPhone.length < 8) {
      return res.status(400).json({
        error: 'Nomor HP tidak valid. Masukkan minimal 8 digit angka (contoh: 081234567890).',
      });
    }

    if (await db.isPhoneRegistered(String(phone))) {
      return res.status(400).json({
        error: `Nomor HP ${phone} sudah terdaftar di sistem. Gunakan nomor HP lain yang belum terdaftar!`,
      });
    }

    const existingUser = await db.findUserByEmail(cleanEmail);
    if (existingUser) {
      return res.status(400).json({
        error: 'Alamat email sudah terdaftar. Silakan masuk menggunakan kata sandi Anda.',
      });
    }

    const userId = 'usr_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex');
    const createdUser = await db.createUser({
      id: userId,
      email: cleanEmail,
      passwordHash: hashPassword(String(password)),
      fullName: String(fullName).trim(),
      businessName: businessName ? String(businessName).trim() : 'Usaha Mandiri',
      businessType: businessType || 'Kuliner & Usaha Ritel',
      phone: String(phone).trim(),
      city: city || 'Indonesia',
      qrisMerchantId: 'NMID-ID' + Math.floor(100000000000 + Math.random() * 900000000000),
      isVerified: true,
      role: 'owner',
      createdAt: new Date().toISOString(),
    });

    await db.createProducts([
      {
        id: 'prod_' + Date.now() + '_1',
        userId,
        name: 'Produk Unggulan A',
        category: 'Menu Utama',
        costPrice: 8000,
        sellingPrice: 18000,
        stock: 50,
        unit: 'Pcs',
      },
      {
        id: 'prod_' + Date.now() + '_2',
        userId,
        name: 'Produk Minuman B',
        category: 'Minuman',
        costPrice: 4000,
        sellingPrice: 12000,
        stock: 80,
        unit: 'Cup',
      },
    ]);

    const token = createSessionToken(createdUser);
    return res.json({
      success: true,
      message: `Pendaftaran berhasil! Akun ${createdUser.fullName} siap digunakan.`,
      user: sanitizeUser(createdUser),
      token,
    });
  })
);

// 2. AUTH: Verify Email with 6-digit OTP
app.post(
  '/api/auth/verify-email',
  asyncHandler(async (req, res) => {
    const { email, code } = req.body || {};
    if (!email || !code) {
      return res.status(400).json({ error: 'Email dan kode konfirmasi diperlukan.' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const cleanCode = String(code).trim();

    const record = await db.findLatestUnusedVerification(cleanEmail);
    if (!record) {
      return res
        .status(400)
        .json({ error: 'Kode konfirmasi tidak valid atau belum pernah dikirim.' });
    }

    if (new Date() > new Date(record.expiresAt)) {
      return res
        .status(400)
        .json({ error: 'Kode konfirmasi telah kedaluwarsa. Silakan minta kode baru.' });
    }

    if (record.code !== cleanCode) {
      return res.status(400).json({ error: 'Kode konfirmasi salah. Periksa kembali email Anda.' });
    }

    await db.markVerificationUsed(record.id);
    const user = await db.findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    }

    const updatedUser = (await db.updateUser(user.id, { isVerified: true })) || user;
    await db.createNotification({
      id: 'notif_welcome_' + Date.now(),
      userId: updatedUser.id,
      title: 'Akun FinSight Berhasil Diverifikasi! 🎉',
      message: `Selamat datang di FinSight, ${updatedUser.fullName}. Usaha "${updatedUser.businessName}" kini siap mengelola kasir katalog produk, scan nota OCR, dan laporan siap pinjam.`,
      type: 'system',
      isRead: false,
      createdAt: new Date().toISOString(),
    });

    const token = createSessionToken(updatedUser);
    return res.json({
      success: true,
      message: 'Selamat! Akun Anda telah aktif dan email berhasil diverifikasi.',
      user: sanitizeUser(updatedUser),
      token,
    });
  })
);

// 3. AUTH: Resend Verification Code
app.post(
  '/api/auth/resend-code',
  asyncHandler(async (req, res) => {
    const { email } = req.body || {};
    if (!email) return res.status(400).json({ error: 'Email wajib diisi.' });

    const cleanEmail = String(email).toLowerCase().trim();
    const user = await db.findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'Akun dengan email ini belum terdaftar.' });
    }

    const code = crypto.randomInt(100000, 999999).toString();
    await db.createEmailVerification({
      id: 'ev_' + Date.now(),
      email: cleanEmail,
      code,
      purpose: 'registration',
      sentAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 60000).toISOString(),
      isUsed: false,
    });

    await sendVerificationEmail(cleanEmail, code, user.fullName || 'Pemilik Usaha');

    return res.json({
      success: true,
      message: `Kode konfirmasi baru telah dikirimkan dari finsight.offc@gmail.com ke ${cleanEmail}.`,
      senderEmail: SENDER_EMAIL,
    });
  })
);

// 4. AUTH: Login
app.post(
  '/api/auth/login',
  asyncHandler(async (req, res) => {
    const rawIdentifier = req.body?.email ?? req.body?.identifier ?? req.body?.phone ?? '';
    const rawPassword = req.body?.password ?? '';

    const identifierStr = String(rawIdentifier).trim();
    const passwordStr = String(rawPassword);

    if (!identifierStr || !passwordStr) {
      return res.status(400).json({ error: 'Email/No. HP dan kata sandi wajib diisi.' });
    }

    const cleanInput = identifierStr.toLowerCase();
    if (cleanInput === 'anonymous' || cleanInput === 'anonymous.umkm@gmail.com') {
      await db.ensureDefaultAnonymousUser();
    } else if (cleanInput === 'admin@finsight.id' || cleanInput === 'sari.lestari89@gmail.com') {
      await db.ensureSeedAccountByEmail(cleanInput);
    }

    const user = await db.findUserByEmailOrPhone(cleanInput);
    if (!user) {
      return res
        .status(401)
        .json({ error: 'Akun belum terdaftar. Silakan daftar akun baru terlebih dahulu.' });
    }

    const pwCheck = verifyPassword(passwordStr, user.passwordHash);
    if (!pwCheck.valid) {
      return res.status(401).json({
        error:
          'Kata sandi salah. Silakan periksa kembali kata sandi Anda atau gunakan fitur Lupa Kata Sandi.',
      });
    }

    const updatePatch: Record<string, any> = {};
    if (pwCheck.needsRehash) {
      updatePatch.passwordHash = hashPassword(passwordStr);
    }
    if (!user.isVerified) {
      updatePatch.isVerified = true;
    }

    let finalUser = user;
    if (Object.keys(updatePatch).length > 0) {
      try {
        finalUser = (await db.updateUser(user.id, updatePatch)) || user;
      } catch (err) {
        console.warn('[Auth Upgrade Warning]:', err);
      }
    }

    const token = createSessionToken(finalUser);
    return res.json({
      success: true,
      message: `Selamat datang, ${finalUser.fullName}!`,
      user: sanitizeUser(finalUser),
      token,
    });
  })
);

// 4b. AUTH: Forgot Password
app.post(
  '/api/auth/forgot-password',
  asyncHandler(async (req, res) => {
    const { email } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: 'Alamat email wajib diisi.' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const user = await db.findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'Alamat email belum terdaftar di sistem FinSight.' });
    }

    const token = 'rst_' + crypto.randomBytes(18).toString('hex');
    await db.createPasswordReset({
      id: 'pr_' + Date.now(),
      email: cleanEmail,
      token,
      sentAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      isUsed: false,
    });

    const baseUrl = getBaseUrl(req);
    const resetUrl = `${baseUrl}/?reset_token=${token}&email=${encodeURIComponent(cleanEmail)}`;

    const mailResult = await sendPasswordResetEmail(
      cleanEmail,
      resetUrl,
      user.fullName || 'Pemilik Usaha'
    );

    return res.json({
      success: true,
      message: `Link konfirmasi reset kata sandi telah dikirimkan ke ${cleanEmail} dari finsight.offc@gmail.com.`,
      ...(mailResult.success ? {} : { resetToken: token, resetUrl }),
      senderEmail: SENDER_EMAIL,
    });
  })
);

// 4c. AUTH: Reset Password
app.post(
  '/api/auth/reset-password',
  asyncHandler(async (req, res) => {
    const { token, email, newPassword, confirmPassword } = req.body || {};

    if (!token || !email || !newPassword) {
      return res.status(400).json({ error: 'Token, email, dan kata sandi baru wajib diisi.' });
    }

    if (confirmPassword !== undefined && String(newPassword) !== String(confirmPassword)) {
      return res
        .status(400)
        .json({ error: 'Konfirmasi kata sandi tidak cocok. Kata sandi baru harus sama persis!' });
    }

    const pwErr = validateStrongPassword(String(newPassword));
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    const resetRecord = await db.findUnusedPasswordReset(String(token));
    if (!resetRecord || resetRecord.email.toLowerCase().trim() !== cleanEmail) {
      return res.status(400).json({
        error:
          'Link konfirmasi reset tidak valid atau sudah pernah digunakan. Silakan ajukan link baru.',
      });
    }

    if (new Date() > new Date(resetRecord.expiresAt)) {
      return res.status(400).json({
        error: 'Link konfirmasi reset telah kedaluwarsa (lebih dari 30 menit). Silakan minta link baru.',
      });
    }

    const user = await db.findUserByEmail(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    }

    const updated =
      (await db.updateUser(user.id, {
        passwordHash: hashPassword(String(newPassword)),
        isVerified: true,
      })) || user;
    await db.markPasswordResetUsed(resetRecord.id);

    const sessionToken = createSessionToken(updated);
    return res.json({
      success: true,
      message: 'Kata sandi berhasil diperbarui! Silakan masuk dengan kata sandi baru Anda.',
      user: sanitizeUser(updated),
      token: sessionToken,
    });
  })
);

// 4d. AUTH: Anonymous Login
app.post(
  '/api/auth/anonymous',
  asyncHandler(async (_req, res) => {
    const anon = await db.ensureDefaultAnonymousUser();
    const token = createSessionToken(anon);
    return res.json({
      success: true,
      message: 'Berhasil masuk sebagai Anonymous',
      user: sanitizeUser(anon),
      token,
    });
  })
);

// 4e. AUTH: Send Magic Login Link
app.post(
  '/api/auth/send-magic-link',
  asyncHandler(async (req, res) => {
    const { email, fullName, businessName } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: 'Email wajib diisi.' });
    }

    const cleanEmail = String(email).toLowerCase().trim();
    let user = await db.findUserByEmail(cleanEmail);

    if (!user) {
      user = await db.createUser({
        id: 'usr_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
        email: cleanEmail,
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        fullName: fullName || 'Anonymous',
        businessName: businessName || 'Usaha Mandiri (Anonymous)',
        businessType: 'Kuliner & Usaha Ritel',
        phone: '08' + String(crypto.randomInt(100000000, 999999999)),
        city: 'Indonesia',
        qrisMerchantId: 'NMID-ID' + Math.floor(100000000000 + Math.random() * 900000000000),
        isVerified: true,
        role: 'owner',
        createdAt: new Date().toISOString(),
      });
    }

    const token = 'tok_' + crypto.randomBytes(20).toString('hex');
    await db.createMagicLink({
      id: 'ml_' + Date.now(),
      email: cleanEmail,
      token,
      sentAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      isUsed: false,
    });

    const baseUrl = getBaseUrl(req);
    const magicLoginUrl = `${baseUrl}/?magic_token=${token}&email=${encodeURIComponent(cleanEmail)}`;

    const mailResult = await sendMagicLinkEmail(
      cleanEmail,
      magicLoginUrl,
      user.fullName || 'Pemilik Usaha'
    );

    return res.json({
      success: true,
      message: `Link konfirmasi login resmi telah dikirim dari finsight.offc@gmail.com ke ${cleanEmail}.`,
      ...(mailResult.success ? {} : { magicToken: token, magicLoginUrl }),
      senderEmail: SENDER_EMAIL,
    });
  })
);

// 4f. AUTH: Verify Magic Token (strictly requires unused, valid token in database)
app.post(
  '/api/auth/verify-magic-token',
  asyncHandler(async (req, res) => {
    const { token, email } = req.body || {};
    if (!token || typeof token !== 'string') {
      return res.status(400).json({ error: 'Token login tidak valid.' });
    }

    const cleanEmail = String(email || '').toLowerCase().trim();
    const magicRecord = await db.findUnusedMagicLink(token.trim());

    if (!magicRecord) {
      return res
        .status(400)
        .json({ error: 'Link konfirmasi tidak valid, sudah digunakan, atau kedaluwarsa.' });
    }

    if (cleanEmail && magicRecord.email.toLowerCase().trim() !== cleanEmail) {
      return res.status(400).json({ error: 'Link konfirmasi tidak sesuai dengan email tujuan.' });
    }

    if (new Date() > new Date(magicRecord.expiresAt)) {
      return res.status(400).json({
        error: 'Link konfirmasi telah kedaluwarsa (lebih dari 30 menit). Silakan minta link baru.',
      });
    }

    await db.markMagicLinkUsed(magicRecord.id);
    const user = await db.findUserByEmail(magicRecord.email);
    if (!user) {
      return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
    }

    const updatedUser = (await db.updateUser(user.id, { isVerified: true })) || user;
    const sessionToken = createSessionToken(updatedUser);
    return res.json({
      success: true,
      message: 'Selamat datang kembali! Akun terverifikasi.',
      user: sanitizeUser(updatedUser),
      token: sessionToken,
    });
  })
);

// 4g. AUTH: Direct GET Magic Login
app.get(
  '/api/auth/magic-login',
  asyncHandler(async (req, res) => {
    const token = req.query.token as string;
    const email = ((req.query.email as string) || '').toLowerCase().trim();
    if (!token) {
      return res.redirect('/?login_error=missing_token');
    }

    return res.redirect(
      `/?magic_token=${encodeURIComponent(token)}${email ? `&email=${encodeURIComponent(email)}` : ''}`
    );
  })
);

// 5. AUTH: Recent sent emails inbox log (restricted to matching authenticated user or admin)
app.get(
  '/api/auth/inbox-simulator',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const requestedEmail = (req.query.email as string)?.toLowerCase().trim();
    const targetEmail =
      authUser.role === 'admin' && requestedEmail ? requestedEmail : authUser.email;
    const logs = await db.getRecentEmailVerifications(targetEmail, 10);
    return res.json({ emails: logs });
  })
);

// 6. OCR SCAN: Gemini Vision Receipt Scanner
app.post(
  '/api/ocr/scan-receipt',
  asyncHandler(async (req, res) => {
    const { imageBase64, mimeType } = req.body || {};

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ error: 'Foto struk/nota tidak ditemukan.' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Layanan OCR AI belum siap karena GEMINI_API_KEY belum terkonfigurasi di server.',
      });
    }

    const mimeMatch = imageBase64.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/i);
    let detectedMime = (mimeMatch?.[1] || mimeType || 'image/jpeg').toLowerCase();
    if (detectedMime === 'image/jpg') detectedMime = 'image/jpeg';
    const supportedMimes = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/heic',
      'image/heif',
    ]);
    if (!supportedMimes.has(detectedMime)) {
      return res.status(400).json({
        error: `Format gambar (${detectedMime}) tidak didukung. Gunakan foto JPG, PNG, atau WebP.`,
      });
    }

    const base64Clean = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/i, '').trim();
    if (!base64Clean || base64Clean.length < 32) {
      return res.status(400).json({ error: 'Data gambar struk tidak valid atau kosong.' });
    }

    const prompt = `Anda adalah mesin OCR (Optical Character Recognition) akuntansi presisi tinggi untuk membaca struk belanja, faktur, bon toko, nota tulis tangan, maupun nota transaksi Indonesia.
Tugas Anda WAJIB mengekstrak SEMUA teks dan SEMUA angka/nominal yang benar-benar terlihat tercetak/tertulis pada gambar ini.
Aturan ketat:
1. Isi "rawText" dengan transkripsi lengkap baris demi baris seluruh teks dan angka yang terlihat apa adanya pada nota. Jika gambar tidak memuat teks/angka yang dapat dibaca, kosongkan "rawText".
2. Isi "detectedNumbers" dengan daftar setiap angka/nominal penting yang terdeteksi (misalnya: Subtotal, Diskon, PPN/Pajak, Biaya Layanan, Total Bayar, Tunai/Kembalian, No. Nota, serta setiap harga item), masing-masing beserta "label", "rawToken" persis seperti tertulis, dan "value" numeriknya.
3. Konversi setiap harga/nominal ke angka Rupiah (tanpa Rp/titik pemisah ribuan, contoh "25.000" -> 25000).
4. Untuk setiap baris barang di "items", pastikan "name", "qty", "price" (harga satuan), dan "total" sesuai dengan angka yang tertulis di gambar. Jika hanya ada total nota tanpa rincian barang, kembalikan array "items": [].
5. Untuk "totalAmount", gunakan angka GRAND TOTAL / TOTAL BAYAR pada struk; jika tidak tertulis terpisah, jumlahkan total seluruh item atau gunakan nominal utama terbesar yang terdeteksi.
6. Pilih kategori paling relevan: "Belanja Bahan Baku", "Operasional", "Sewa Tempat & Listrik", "Peralatan & Aset", "Penjualan Tunai", "Penjualan Non-Tunai", atau "Lain-lain".
7. Pilih metode bayar dari: "Tunai", "Transfer Bank", "E-Wallet", "Kartu".`;

    let response;
    try {
      response = await generateGeminiWithRetry(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: detectedMime,
                data: base64Clean,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              rawText: {
                type: Type.STRING,
                description:
                  'Seluruh teks dan angka asli baris demi baris yang terbaca pada gambar struk/nota.',
              },
              detectedNumbers: {
                type: Type.ARRAY,
                description: 'Daftar angka dan nominal penting yang terdeteksi di gambar nota.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: {
                      type: Type.STRING,
                      description: 'Keterangan angka (misal: Total Bayar, Subtotal, PPN, Item 1).',
                    },
                    rawToken: {
                      type: Type.STRING,
                      description: 'Teks angka persis seperti di struk (misal: Rp 45.000).',
                    },
                    value: { type: Type.NUMBER, description: 'Nilai numerik hasil pembacaan.' },
                  },
                  required: ['label', 'rawToken', 'value'],
                },
              },
              merchantName: {
                type: Type.STRING,
                description: 'Nama toko, merchant, atau penjual yang tercetak pada struk.',
              },
              date: {
                type: Type.STRING,
                description:
                  'Tanggal struk dalam format YYYY-MM-DD (gunakan tanggal hari ini jika tidak tercantum).',
              },
              subtotal: { type: Type.NUMBER },
              taxAmount: { type: Type.NUMBER },
              discountAmount: { type: Type.NUMBER },
              totalAmount: { type: Type.NUMBER },
              category: { type: Type.STRING },
              paymentMethod: { type: Type.STRING },
              referenceNo: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    qty: { type: Type.NUMBER },
                    price: { type: Type.NUMBER },
                    total: { type: Type.NUMBER },
                  },
                  required: ['name', 'qty', 'price', 'total'],
                },
              },
              confidenceScore: { type: Type.NUMBER },
              summaryNotes: { type: Type.STRING },
            },
            required: ['rawText', 'merchantName', 'totalAmount', 'items'],
          },
        },
      });
    } catch (geminiErr: any) {
      console.error('[OCR Gemini Error]', geminiErr);
      const mapped = mapGeminiError(geminiErr);
      return res.status(mapped.status).json({ error: mapped.message });
    }

    const rawResponseText = (response.text || '').trim();
    if (!rawResponseText) {
      return res
        .status(502)
        .json({ error: 'Mesin OCR tidak mengembalikan hasil pembacaan struk.' });
    }

    const jsonCleaned = rawResponseText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed: any;
    try {
      parsed = JSON.parse(jsonCleaned);
    } catch {
      const objMatch = jsonCleaned.match(/\{[\s\S]*\}/);
      if (objMatch) {
        try {
          parsed = JSON.parse(objMatch[0]);
        } catch {
          parsed = null;
        }
      }
      if (!parsed) {
        return res.status(502).json({
          error: 'Hasil pembacaan OCR tidak berformat JSON yang valid. Silakan klik "Scan Ulang".',
        });
      }
    }

    const rawText = String(parsed.rawText || '').trim();
    const items = Array.isArray(parsed.items)
      ? parsed.items
          .map((item: any) => {
            const qty = parseNumericToken(item?.qty) || 1;
            const price = Math.round(parseNumericToken(item?.price));
            const rawTotal = Math.round(parseNumericToken(item?.total));
            const total = rawTotal > 0 ? rawTotal : Math.round(qty * price);
            return {
              name: String(item?.name || 'Item Struk').trim(),
              qty: qty > 0 ? qty : 1,
              price: price > 0 ? price : Math.round(total / (qty > 0 ? qty : 1)),
              total,
            };
          })
          .filter((i: any) => i.name || i.total > 0)
      : [];

    let detectedNumbers = Array.isArray(parsed.detectedNumbers)
      ? parsed.detectedNumbers
          .map((dn: any) => {
            const val = parseNumericToken(dn?.value ?? dn?.rawToken);
            return {
              label: String(dn?.label || 'Nominal').trim(),
              rawToken: String(dn?.rawToken || String(val)).trim(),
              value: val,
            };
          })
          .filter((dn: any) => dn.rawToken && (dn.value > 0 || /\d/.test(dn.rawToken)))
      : [];

    if (detectedNumbers.length === 0 && rawText) {
      detectedNumbers = extractNumbersFromRawText(rawText);
    }

    const computedSum = items.reduce((s: number, i: any) => s + Number(i.total || 0), 0);
    const parsedTotal = Math.round(parseNumericToken(parsed.totalAmount));
    const maxDetectedValue = detectedNumbers.reduce(
      (max: number, dn: any) => (dn.value > max ? Math.round(dn.value) : max),
      0
    );
    const totalAmount = parsedTotal || computedSum || maxDetectedValue;

    if (!rawText && items.length === 0 && detectedNumbers.length === 0 && totalAmount <= 0) {
      return res.status(422).json({
        error:
          'Tidak ada teks maupun angka harga yang dapat dideteksi pada gambar ini. Pastikan foto nota jelas, terang, tidak terpotong, dan tidak buram.',
      });
    }

    return res.json({
      success: true,
      source: 'gemini_vision_ocr',
      data: {
        rawText,
        detectedNumbers,
        subtotal: Math.round(parseNumericToken(parsed.subtotal)) || computedSum || totalAmount,
        taxAmount: Math.round(parseNumericToken(parsed.taxAmount)),
        discountAmount: Math.round(parseNumericToken(parsed.discountAmount)),
        merchantName: String(parsed.merchantName || 'Toko / Merchant').trim(),
        date:
          parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.date))
            ? String(parsed.date)
            : new Date().toISOString().split('T')[0],
        totalAmount,
        category: parsed.category || 'Belanja Bahan Baku',
        paymentMethod: parsed.paymentMethod || 'Tunai',
        referenceNo: parsed.referenceNo || 'OCR-' + Math.floor(100000 + Math.random() * 900000),
        items,
        confidenceScore: (() => {
          const c = Number(parsed.confidenceScore || 0.92);
          if (!Number.isFinite(c) || c <= 0) return 0.9;
          return c > 1 ? Math.min(1, c / 100) : Math.min(1, c);
        })(),
        summaryNotes:
          parsed.summaryNotes || 'Teks dan angka harga berhasil diekstrak dari gambar struk.',
      },
    });
  })
);

// 7. TRANSACTIONS: Get User Transactions
app.get(
  '/api/transactions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = resolveAuthorizedUserId(req, req.query.userId as string | undefined);
    if (!userId) {
      return res.status(403).json({ error: 'Akses ke data transaksi akun lain ditolak.' });
    }
    const userTransactions = await db.getTransactionsByUser(userId);
    return res.json({ transactions: userTransactions });
  })
);

// 8. TRANSACTIONS: Add New Transaction
app.post(
  '/api/transactions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const {
      userId: requestedUserId,
      description,
      category,
      type,
      amount,
      source = 'manual',
      paymentMethod = 'Tunai',
      referenceNo,
      notes,
      items,
      cartItems,
      receiptImage,
    } = req.body || {};

    const userId = resolveAuthorizedUserId(req, requestedUserId);
    if (!userId) {
      return res.status(403).json({ error: 'Anda tidak berwenang mencatat transaksi untuk akun ini.' });
    }

    if (!description || !amount || !category || !type) {
      return res.status(400).json({
        error: 'Deskripsi, kategori, tipe (pemasukan/pengeluaran), dan nominal wajib diisi.',
      });
    }

    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      return res.status(400).json({ error: 'Nominal transaksi harus berupa angka positif.' });
    }

    const txItems = Array.isArray(cartItems) ? cartItems : Array.isArray(items) ? items : undefined;

    if (source === 'pos' && Array.isArray(cartItems)) {
      await db.decrementProductStock(userId, cartItems);
    }

    const newTx = await db.createTransaction({
      id: 'tx_' + Date.now(),
      userId,
      date: req.body.date || new Date().toISOString().split('T')[0],
      time:
        req.body.time ||
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      description,
      category,
      type: type as 'income' | 'expense',
      amount: numAmount,
      source,
      paymentMethod,
      referenceNo:
        referenceNo ||
        (source === 'ocr_scan' ? 'OCR-' : source === 'pos' ? 'POS-' : 'TX-') +
          Math.floor(100000 + Math.random() * 900000),
      notes,
      items: txItems,
      receiptImage,
      createdAt: new Date().toISOString(),
    });

    const isIncome = type === 'income';
    const notifTitle =
      source === 'pos'
        ? 'Penjualan Kasir POS Tercatat! 🛒'
        : isIncome
        ? 'Pemasukan Baru Dicatat! 💰'
        : 'Pengeluaran Baru Dicatat 🧾';
    const formattedAmount = `Rp ${numAmount.toLocaleString('id-ID')}`;
    const notifMessage = isIncome
      ? `Pemasukan ${formattedAmount} (${description}) via ${paymentMethod} berhasil dibukukan.`
      : `Pengeluaran ${formattedAmount} untuk ${category} (${description}) tercatat di buku kas.`;

    const newNotif = await db.createNotification({
      id: 'notif_' + Date.now(),
      userId,
      title: notifTitle,
      message: notifMessage,
      type: source === 'pos' ? 'pos' : isIncome ? 'income' : 'expense',
      amount: numAmount,
      isRead: false,
      createdAt: new Date().toISOString(),
    });

    return res.json({
      success: true,
      message: 'Transaksi berhasil disimpan ke pembukuan FinSight.',
      transaction: newTx,
      notification: newNotif,
    });
  })
);

// 9. TRANSACTIONS: Delete
app.delete(
  '/api/transactions/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const { id } = req.params;
    const existing = await db.getTransactionById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
    }
    if (existing.userId !== authUser.sub && authUser.role !== 'admin') {
      return res.status(403).json({ error: 'Anda tidak memiliki izin menghapus transaksi ini.' });
    }
    await db.deleteTransactionById(id);
    return res.json({ success: true, message: 'Transaksi berhasil dihapus.' });
  })
);

// 10. PRODUCTS: Catalog Management
app.get(
  '/api/products',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = resolveAuthorizedUserId(req, req.query.userId as string | undefined);
    if (!userId) {
      return res.status(403).json({ error: 'Akses ke katalog akun lain ditolak.' });
    }
    const products = await db.getProductsByUser(userId);
    return res.json({ products });
  })
);

app.post(
  '/api/products',
  requireAuth,
  asyncHandler(async (req, res) => {
    const {
      userId: requestedUserId,
      name,
      category,
      costPrice,
      sellingPrice,
      stock,
      unit = 'Pcs',
    } = req.body || {};

    const userId = resolveAuthorizedUserId(req, requestedUserId);
    if (!userId) {
      return res.status(403).json({ error: 'Anda tidak berwenang menambah produk untuk akun ini.' });
    }

    if (!name || !sellingPrice) {
      return res.status(400).json({ error: 'Nama produk dan harga jual wajib diisi.' });
    }

    const [created] = await db.createProducts([
      {
        id: 'prod_' + Date.now(),
        userId,
        name,
        category: category || 'Menu / Produk',
        costPrice: Number(costPrice || 0),
        sellingPrice: Number(sellingPrice),
        stock: Number(stock || 0),
        unit,
      },
    ]);

    return res.json({ success: true, product: created });
  })
);

app.put(
  '/api/products/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const { id } = req.params;
    const existing = await db.getProductById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Produk tidak ditemukan.' });
    }
    if (existing.userId !== authUser.sub && authUser.role !== 'admin') {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengubah produk ini.' });
    }

    const { name, category, costPrice, sellingPrice, stock, unit } = req.body || {};
    const updated = await db.updateProductById(id, {
      name,
      category,
      costPrice: costPrice !== undefined ? Number(costPrice) : undefined,
      sellingPrice: sellingPrice !== undefined ? Number(sellingPrice) : undefined,
      stock: stock !== undefined ? Number(stock) : undefined,
      unit,
    });

    if (!updated) {
      return res.status(404).json({ error: 'Produk tidak ditemukan.' });
    }

    return res.json({ success: true, product: updated });
  })
);

app.delete(
  '/api/products/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const { id } = req.params;
    const existing = await db.getProductById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Produk tidak ditemukan.' });
    }
    if (existing.userId !== authUser.sub && authUser.role !== 'admin') {
      return res.status(403).json({ error: 'Anda tidak memiliki izin menghapus produk ini.' });
    }
    await db.deleteProductById(id);
    return res.json({ success: true, message: 'Produk berhasil dihapus.' });
  })
);

// 11. CHATBOT & ADMIN ESCALATION
app.get(
  '/api/chats',
  asyncHandler(async (req, res) => {
    const threadId = req.query.threadId as string;
    const userId = req.query.userId as string;

    if (threadId) {
      const thread = await db.getSupportChatById(threadId);
      return res.json({ thread: thread || null });
    }

    if (userId) {
      const claims = verifySessionToken(extractBearerToken(req));
      if (!claims || (claims.sub !== userId && claims.role !== 'admin')) {
        return res.status(403).json({ error: 'Akses percakapan pengguna ditolak.' });
      }
      const threads = await db.getSupportChatsByUser(userId);
      return res.json({ threads });
    }

    return res.json({ threads: [] });
  })
);

app.post(
  '/api/chats/send',
  asyncHandler(async (req, res) => {
    const {
      threadId,
      userId,
      guestName = 'Pengguna FinSight',
      guestEmail = '',
      guestPhone = '',
      businessName = '',
      topic = 'Umum',
      message,
      escalateOnly = false,
    } = req.body;

    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Pesan tidak boleh kosong.' });
    }

    const cleanMessage = String(message).trim();
    const isPasswordOrAccountTopic =
      escalateOnly === true ||
      topic === 'Lupa Password & Akun' ||
      /\b(password|kata\s*sandi|sandi|lupa\s*(pass|sandi|akun)|reset\s*(pass|sandi)|ubah\s*(pass|sandi)|ganti\s*(pass|sandi)|tidak\s*bisa\s*(login|masuk)|gagal\s*(login|masuk)|hubungi\s*admin|minta\s*admin|cek\s*akun)\b/i.test(
        cleanMessage
      );

    const now = new Date().toISOString();
    let thread = threadId ? await db.getSupportChatById(threadId) : null;
    if (!thread && userId) {
      thread = await db.getLatestSupportChatByUser(userId);
    }

    if (!thread) {
      const matchedUser = userId
        ? await db.findUserById(userId)
        : guestEmail
        ? await db.findUserByEmail(guestEmail)
        : null;

      thread = {
        id: 'chat_' + Date.now(),
        userId: matchedUser?.id || userId || undefined,
        guestName: matchedUser?.fullName || guestName || 'Pengguna Tamu',
        guestEmail: matchedUser?.email || guestEmail || '',
        guestPhone: matchedUser?.phone || guestPhone || '',
        businessName: matchedUser?.businessName || businessName || '',
        topic: isPasswordOrAccountTopic
          ? 'Lupa Password & Akun'
          : topic || 'Tata Cara Pengelolaan & Bantuan AI',
        status: isPasswordOrAccountTopic ? 'escalated' : 'open',
        escalatedToAdmin: isPasswordOrAccountTopic,
        unreadByAdmin: isPasswordOrAccountTopic,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
    } else {
      if (guestName && guestName !== 'Pengguna FinSight') thread.guestName = guestName;
      if (guestEmail) thread.guestEmail = guestEmail;
      if (guestPhone) thread.guestPhone = guestPhone;
      if (businessName) thread.businessName = businessName;
      if (isPasswordOrAccountTopic) {
        thread.topic = 'Lupa Password & Akun';
        thread.escalatedToAdmin = true;
        thread.unreadByAdmin = true;
        thread.status = 'escalated';
      } else if (!thread.escalatedToAdmin && topic && topic !== 'Umum') {
        thread.topic = topic;
      }
      thread.updatedAt = now;
    }

    thread.messages.push({
      id: 'msg_' + Date.now() + '_u',
      sender: 'user',
      senderName: thread.guestName,
      text: cleanMessage,
      createdAt: now,
    });

    let replyText = '';
    let replySenderName = 'Asisten FinSight';
    let isAiReply = false;

    if (isPasswordOrAccountTopic) {
      replySenderName = 'Sistem Routing Admin FinSight';
      replyText =
        'Permintaan Anda terkait kata sandi / akses akun telah diteruskan langsung ke Dashboard Admin FinSight. Admin dapat memeriksa database akun atau membantu mengatur ulang kata sandi Anda dan membalas langsung di ruang chat ini.';
    } else {
      const ai = getGeminiClient();
      if (!ai) {
        return res.status(503).json({
          error:
            'Layanan AI Asisten belum aktif karena GEMINI_API_KEY belum terkonfigurasi di server.',
        });
      }

      const conversationHistory = thread.messages
        .slice(-6)
        .map((m) => `${m.sender === 'user' ? 'Pengguna' : m.senderName}: ${m.text}`)
        .join('\n');

      let aiRes;
      try {
        aiRes = await generateGeminiWithRetry(ai, {
          contents: `Riwayat singkat percakapan:\n${conversationHistory}\n\nPertanyaan terbaru pengguna (${thread.guestName}): "${cleanMessage}"`,
          config: {
            systemInstruction:
              'Anda adalah AI Asisten Manajemen Keuangan UMKM untuk aplikasi FinSight UMKM. Tugas Anda menjawab pertanyaan pengguna tentang tata cara pengelolaan keuangan usaha (pemisahan kas pribadi & usaha, arus kas, HPP & margin, pencatatan harian, kesiapan KUR) serta cara menggunakan fitur FinSight (Kasir POS Katalog Produk, Scan Nota OCR Teks & Angka, Analisis Kesehatan Usaha 1 Bulan/Triwulan/Setengah Tahun/1 Tahun, Laporan Laba Rugi, Neraca, Buku Besar SAK EMKM, dan Ekspor Excel .XLSX). Jawablah dalam Bahasa Indonesia yang jelas, terstruktur, praktis, ramah, dan ringkas (maksimal 3-4 paragraf/poin pendek). Jika pengguna menanyakan lupa kata sandi atau reset password, sampaikan untuk mengetik kendala password agar otomatis diarahkan ke Admin FinSight.',
          },
        });
      } catch (geminiErr: any) {
        const mapped = mapGeminiError(geminiErr);
        return res.status(mapped.status).json({ error: mapped.message });
      }

      const generated = (aiRes.text || '').trim();
      if (!generated) {
        return res.status(502).json({
          error: 'AI Asisten tidak mengembalikan jawaban. Silakan coba ajukan pertanyaan kembali.',
        });
      }

      replyText = generated;
      replySenderName = 'AI Asisten FinSight';
      isAiReply = true;
    }

    thread.messages.push({
      id: 'msg_' + (Date.now() + 1) + '_b',
      sender: 'bot',
      senderName: replySenderName,
      text: replyText,
      isAi: isAiReply,
      createdAt: new Date().toISOString(),
    });
    thread.updatedAt = new Date().toISOString();

    const savedThread = await db.upsertSupportChat(thread);

    return res.json({
      success: true,
      routedTo: isPasswordOrAccountTopic ? 'admin' : 'ai',
      thread: savedThread,
    });
  })
);

// 12. ADMIN PORTAL ENDPOINTS (strictly Bearer-verified Admin role, never exposes password hashes)
app.get(
  '/api/admin/overview',
  requireAdminAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const [allUsers, allTransactions, allProducts, supportChats, reportPayments, adminNotifications] =
      await Promise.all([
        db.getAllUsers(),
        db.getAllTransactions(),
        db.getAllProducts(),
        db.getAllSupportChats(),
        db.getAllReportPayments(),
        db.getNotificationsByUser(authUser.sub),
      ]);

    const safeUsers = allUsers.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      businessName: u.businessName,
      businessType: u.businessType,
      phone: u.phone,
      city: u.city,
      role: u.role,
      isVerified: u.isVerified,
      createdAt: u.createdAt,
    }));

    const userSummaries = allUsers
      .filter((u) => u.role !== 'admin')
      .map((u) => {
        const userTxs = allTransactions.filter((t) => t.userId === u.id);
        const userProds = allProducts.filter((p) => p.userId === u.id);
        const totalIncome = userTxs
          .filter((t) => t.type === 'income')
          .reduce((s, t) => s + Number(t.amount || 0), 0);
        const totalExpense = userTxs
          .filter((t) => t.type === 'expense')
          .reduce((s, t) => s + Number(t.amount || 0), 0);
        const netProfit = totalIncome - totalExpense;
        const health = calculateBusinessHealth(userTxs);

        return {
          user: {
            id: u.id,
            email: u.email,
            fullName: u.fullName,
            businessName: u.businessName,
            businessType: u.businessType,
            phone: u.phone,
            city: u.city,
            role: u.role,
            isVerified: u.isVerified,
            createdAt: u.createdAt,
          },
          totalIncome,
          totalExpense,
          netProfit,
          transactionCount: userTxs.length,
          productCount: userProds.length,
          healthStatus: health.status,
          healthScore: health.score,
          transactions: userTxs,
          health,
        };
      });

    return res.json({
      success: true,
      users: safeUsers,
      userSummaries,
      supportChats,
      reportPayments,
      adminNotifications,
    });
  })
);

app.post(
  '/api/admin/reset-user-password',
  requireAdminAuth,
  asyncHandler(async (req, res) => {
    const { targetUserId, newPassword } = req.body || {};
    if (!targetUserId || !newPassword) {
      return res.status(400).json({ error: 'Data tidak lengkap.' });
    }
    const pwErr = validateStrongPassword(String(newPassword));
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    const target = await db.findUserById(targetUserId);
    if (!target) {
      return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
    }

    await db.updateUser(target.id, { passwordHash: hashPassword(String(newPassword)) });

    return res.json({
      success: true,
      message: `Kata sandi untuk ${target.fullName} (${target.email}) berhasil diperbarui oleh Admin.`,
    });
  })
);

app.post(
  '/api/admin/chats/reply',
  requireAdminAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const { threadId, replyText, resolve = false } = req.body || {};
    if (!threadId || !replyText || !String(replyText).trim()) {
      return res.status(400).json({ error: 'Thread ID dan isi balasan wajib diisi.' });
    }

    const adminUser = await db.findUserById(authUser.sub);
    if (!adminUser || adminUser.role !== 'admin') {
      return res.status(403).json({ error: 'Akses ditolak. Khusus Admin.' });
    }

    const thread = await db.getSupportChatById(threadId);
    if (!thread) {
      return res.status(404).json({ error: 'Percakapan tidak ditemukan.' });
    }

    const now = new Date().toISOString();
    thread.messages.push({
      id: 'msg_' + Date.now() + '_adm',
      sender: 'admin',
      senderName: adminUser.fullName || 'Admin FinSight',
      text: String(replyText).trim(),
      createdAt: now,
    });
    thread.status = resolve ? 'resolved' : 'replied';
    thread.unreadByAdmin = false;
    thread.updatedAt = now;

    const updated = await db.upsertSupportChat(thread);
    return res.json({ success: true, thread: updated });
  })
);

// 12b. USER PROFILE & PASSWORD SETTINGS
app.put(
  '/api/users/:id/profile',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const userId = req.params.id;
    if (userId !== authUser.sub && authUser.role !== 'admin') {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengubah profil ini.' });
    }

    const { fullName, businessName, businessType, phone, city, themePreference } = req.body || {};

    let user = await db.findUserById(userId);
    if (!user && userId === 'user_anonymous') {
      user = await db.ensureDefaultAnonymousUser();
    }
    if (!user) {
      return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
    }

    const patch: Record<string, any> = {};

    if (phone !== undefined && String(phone).trim()) {
      const cleanPhone = String(phone).replace(/[^0-9]/g, '');
      if (cleanPhone.length < 8) {
        return res.status(400).json({ error: 'Nomor HP tidak valid (minimal 8 digit angka).' });
      }
      if (await db.isPhoneRegistered(String(phone), userId)) {
        return res
          .status(400)
          .json({ error: `Nomor HP ${phone} sudah digunakan oleh akun lain.` });
      }
      patch.phone = String(phone).trim();
    }

    if (fullName !== undefined && String(fullName).trim()) patch.fullName = String(fullName).trim();
    if (businessName !== undefined && String(businessName).trim()) {
      patch.businessName = String(businessName).trim();
    }
    if (businessType !== undefined && String(businessType).trim()) {
      patch.businessType = String(businessType).trim();
    }
    if (city !== undefined && String(city).trim()) patch.city = String(city).trim();
    if (themePreference === 'light' || themePreference === 'dark') {
      patch.themePreference = themePreference;
    }

    const updated = (await db.updateUser(userId, patch)) || user;
    return res.json({
      success: true,
      message: 'Biodata & pengaturan profil berhasil disimpan.',
      user: sanitizeUser(updated),
    });
  })
);

app.post(
  '/api/users/:id/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const userId = req.params.id;
    if (userId !== authUser.sub) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengubah kata sandi akun lain.' });
    }

    const { oldPassword, newPassword, confirmNewPassword } = req.body || {};

    if (!oldPassword || !newPassword || !confirmNewPassword) {
      return res.status(400).json({
        error: 'Kata sandi lama, kata sandi baru, dan konfirmasi kata sandi wajib diisi.',
      });
    }

    const user = await db.findUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
    }

    const oldCheck = verifyPassword(String(oldPassword), user.passwordHash);
    if (!oldCheck.valid) {
      return res.status(400).json({
        error: 'Kata sandi lama salah! Masukkan kata sandi saat ini dengan benar.',
      });
    }

    if (String(newPassword) !== String(confirmNewPassword)) {
      return res
        .status(400)
        .json({ error: 'Konfirmasi kata sandi baru tidak cocok. Harus sama persis!' });
    }

    if (String(newPassword) === String(oldPassword)) {
      return res
        .status(400)
        .json({ error: 'Kata sandi baru harus berbeda dari kata sandi lama Anda.' });
    }

    const pwErr = validateStrongPassword(String(newPassword));
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    await db.updateUser(user.id, { passwordHash: hashPassword(String(newPassword)) });
    return res.json({
      success: true,
      message: 'Kata sandi berhasil diperbarui dengan aman!',
    });
  })
);

// 13. NOTIFICATIONS
app.get(
  '/api/notifications',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = resolveAuthorizedUserId(req, req.query.userId as string | undefined);
    if (!userId) {
      return res.status(403).json({ error: 'Akses notifikasi akun lain ditolak.' });
    }
    const notifications = await db.getNotificationsByUser(userId);
    return res.json({ notifications });
  })
);

app.post(
  '/api/notifications/mark-read',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = resolveAuthorizedUserId(req, req.body?.userId);
    if (!userId) {
      return res.status(403).json({ error: 'Akses notifikasi akun lain ditolak.' });
    }
    const { notifId } = req.body || {};
    await db.markNotificationsRead(userId, notifId);
    return res.json({ success: true });
  })
);

app.post(
  '/api/notifications/daily-summary',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = resolveAuthorizedUserId(req, req.body?.userId);
    if (!userId) {
      return res.status(403).json({ error: 'Akses ringkasan akun lain ditolak.' });
    }
    const userTransactions = await db.getTransactionsByUser(userId);

    const todayStr = new Date().toISOString().split('T')[0];
    const todayTxs = userTransactions.filter((t) => t.date === todayStr);

    const todayIncome = todayTxs
      .filter((t) => t.type === 'income')
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    const todayExpense = todayTxs
      .filter((t) => t.type === 'expense')
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    const netToday = todayIncome - todayExpense;

    const notif = await db.createNotification({
      id: 'notif_summary_' + Date.now(),
      userId,
      title: '🌙 Ringkasan Keuangan Harian FinSight',
      message: `Pemasukan Hari Ini: Rp ${todayIncome.toLocaleString('id-ID')} | Pengeluaran: Rp ${todayExpense.toLocaleString('id-ID')} | Saldo Bersih: ${netToday >= 0 ? '+' : ''}Rp ${netToday.toLocaleString('id-ID')}. Tetap pertahankan kedisiplinan pembukuan!`,
      type: 'report',
      isRead: false,
      createdAt: new Date().toISOString(),
    });

    return res.json({ success: true, notification: notif });
  })
);

// 14. REPORTS: Summary & Health across selectable periods or custom calendar dates
app.get(
  '/api/reports/summary',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = resolveAuthorizedUserId(req, req.query.userId as string | undefined);
    if (!userId) {
      return res.status(403).json({ error: 'Akses laporan akun lain ditolak.' });
    }
    const periodParam = (req.query.period as string) || '1m';
    const startDateParam = req.query.startDate as string | undefined;
    const endDateParam = req.query.endDate as string | undefined;
    const labelParam = req.query.label as string | undefined;

    const periodMeta = getPeriodMeta(periodParam, startDateParam, endDateParam, labelParam);

    const [userRecord, userTransactions] = await Promise.all([
      db.findUserById(userId),
      db.getTransactionsByUser(userId),
    ]);

    const user = userRecord || {
      fullName: 'Pemilik Usaha',
      businessName: 'Usaha Mandiri',
      businessType: 'Kuliner & Usaha Ritel',
      city: 'Indonesia',
      phone: '-',
    };

    const periodTransactions = filterTransactionsByPeriod(
      userTransactions,
      periodMeta.days,
      periodMeta.startDate,
      periodMeta.endDate,
      periodMeta.key
    );

    const totalIncome = periodTransactions
      .filter((t) => t.type === 'income')
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    const totalExpense = periodTransactions
      .filter((t) => t.type === 'expense')
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    const netProfit = totalIncome - totalExpense;

    const incomeCategories: Record<string, number> = {};
    const expenseCategories: Record<string, number> = {};

    periodTransactions.forEach((t) => {
      const amt = Number(t.amount || 0);
      if (t.type === 'income') {
        incomeCategories[t.category] = (incomeCategories[t.category] || 0) + amt;
      } else {
        expenseCategories[t.category] = (expenseCategories[t.category] || 0) + amt;
      }
    });

    const health = calculateBusinessHealth(
      userTransactions,
      periodMeta.key,
      periodMeta.startDate,
      periodMeta.endDate,
      periodMeta.label
    );

    return res.json({
      period: periodMeta.key,
      periodMeta,
      business: {
        ownerName: user.fullName,
        businessName: user.businessName,
        businessType: user.businessType,
        city: user.city,
        phone: user.phone,
      },
      metrics: {
        totalIncome,
        totalExpense,
        netProfit,
        transactionCount: periodTransactions.length,
        averageDailyRevenue: Math.round(totalIncome / periodMeta.days),
        incomeCategories,
        expenseCategories,
      },
      health,
    });
  })
);

// 14b. REPORTS: Full Financial Statements (Laba Rugi, Neraca, Buku Besar SAK EMKM)
app.get(
  '/api/reports/financial-statements',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = resolveAuthorizedUserId(req, req.query.userId as string | undefined);
    if (!userId) {
      return res.status(403).json({ error: 'Akses laporan keuangan akun lain ditolak.' });
    }
    const periodParam = (req.query.period as string) || 'all';
    const startDateParam = req.query.startDate as string | undefined;
    const endDateParam = req.query.endDate as string | undefined;
    const labelParam = req.query.label as string | undefined;
    const periodMeta = getPeriodMeta(periodParam, startDateParam, endDateParam, labelParam);

    const userRecord = await db.findUserById(userId);
    const resolvedUserId = userRecord?.id || userId;
    const user = userRecord || {
      id: resolvedUserId,
      fullName: 'Pemilik Usaha',
      businessName: 'Usaha Mandiri',
      businessType: 'Kuliner & Usaha Ritel',
      city: 'Indonesia',
      phone: '-',
    };

    const [allUserTransactions, userProducts] = await Promise.all([
      db.getTransactionsByUser(resolvedUserId),
      db.getProductsByUser(resolvedUserId),
    ]);

    const userTransactions = filterTransactionsByPeriod(
      allUserTransactions,
      periodMeta.days,
      periodMeta.startDate,
      periodMeta.endDate,
      periodMeta.key
    );

    const sortedTxs = [...userTransactions].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );

    let runningBalance = 3500000;
    const dailyLedger = sortedTxs.map((t, idx) => {
      const isIncome = t.type === 'income';
      const incomeAmt = isIncome ? Number(t.amount || 0) : 0;
      const expenseAmt = !isIncome ? Number(t.amount || 0) : 0;
      runningBalance += isIncome ? incomeAmt : -expenseAmt;

      return {
        no: idx + 1,
        id: t.id,
        date: t.date,
        time: t.time || '12:00',
        referenceNo: t.referenceNo || `TX-${t.id}`,
        description: t.description,
        category: t.category,
        paymentMethod: t.paymentMethod || 'Tunai',
        type: t.type,
        incomeAmount: incomeAmt,
        expenseAmount: expenseAmt,
        runningBalance,
        source: t.source || 'manual',
        notes: t.notes || '',
      };
    });

    let nonCashRevenue = 0;
    let cashRevenue = 0;
    let onlineRevenue = 0;
    let rawMaterialsCogs = 0;
    let utilitiesExp = 0;
    let salariesExp = 0;
    let rentExp = 0;
    let marketingExp = 0;
    let otherExp = 0;

    userTransactions.forEach((t) => {
      const amt = Number(t.amount || 0);
      if (t.type === 'income') {
        if (
          t.paymentMethod === 'Transfer Bank' ||
          t.paymentMethod === 'E-Wallet' ||
          t.paymentMethod === 'Kartu' ||
          t.paymentMethod === 'QRIS' ||
          t.category === 'Penjualan Non-Tunai'
        ) {
          nonCashRevenue += amt;
        } else if (t.category === 'Penjualan Tunai' || t.paymentMethod === 'Tunai') {
          cashRevenue += amt;
        } else {
          onlineRevenue += amt;
        }
      } else {
        if (t.category === 'Belanja Bahan Baku') {
          rawMaterialsCogs += amt;
        } else if (t.category === 'Sewa Tempat & Listrik' || t.category === 'Operasional') {
          if ((t.description || '').toLowerCase().includes('sewa')) {
            rentExp += amt;
          } else {
            utilitiesExp += amt;
          }
        } else if (t.category === 'Gaji Karyawan') {
          salariesExp += amt;
        } else if (t.category === 'Pemasaran & Promosi') {
          marketingExp += amt;
        } else {
          otherExp += amt;
        }
      }
    });

    const totalRevenue = nonCashRevenue + cashRevenue + onlineRevenue;
    const totalCogs = rawMaterialsCogs;
    const grossProfit = totalRevenue - totalCogs;
    const grossMargin =
      totalRevenue > 0 ? Number(((grossProfit / totalRevenue) * 100).toFixed(1)) : 0;
    const totalOperatingExpenses =
      utilitiesExp + salariesExp + rentExp + marketingExp + otherExp;
    const netOperatingIncome = grossProfit - totalOperatingExpenses;
    const netMargin =
      totalRevenue > 0 ? Number(((netOperatingIncome / totalRevenue) * 100).toFixed(1)) : 0;

    const incomeStatement = {
      period: periodMeta.label,
      revenue: {
        nonCash: nonCashRevenue,
        cash: cashRevenue,
        online: onlineRevenue,
        totalRevenue,
      },
      cogs: {
        rawMaterials: rawMaterialsCogs,
        inventoryUsage: 0,
        totalCogs,
      },
      grossProfit,
      grossMargin,
      operatingExpenses: {
        utilities: utilitiesExp,
        salaries: salariesExp,
        rent: rentExp,
        marketing: marketingExp,
        other: otherExp,
        totalExpenses: totalOperatingExpenses,
      },
      netOperatingIncome,
      netMargin,
    };

    const cashInHand = Math.max(850000, Math.round(cashRevenue * 0.45));
    const bankAndNonCash = Math.max(1600000, runningBalance - cashInHand);
    const accountsReceivable = Math.round(nonCashRevenue * 0.08);
    const inventoryValue =
      userProducts.reduce((s, p) => s + Number(p.costPrice || 0) * Number(p.stock || 0), 0) ||
      1850000;
    const equipmentValue = 14500000;
    const totalAssets =
      cashInHand + bankAndNonCash + accountsReceivable + inventoryValue + equipmentValue;

    const accountsPayable = Math.round(rawMaterialsCogs * 0.15) || 650000;
    const accruedExpenses = 450000;
    const totalLiabilities = accountsPayable + accruedExpenses;

    const retainedEarnings = netOperatingIncome;
    const initialCapital = totalAssets - totalLiabilities - retainedEarnings;
    const totalEquity = initialCapital + retainedEarnings;
    const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;

    const balanceSheet = {
      period: periodMeta.label,
      assets: {
        cashInHand,
        bankAndNonCash,
        accountsReceivable,
        inventory: inventoryValue,
        equipment: equipmentValue,
        totalAssets,
      },
      liabilities: {
        accountsPayable,
        accruedExpenses,
        totalLiabilities,
      },
      equity: {
        initialCapital,
        retainedEarnings,
        totalEquity,
      },
      totalLiabilitiesAndEquity,
      isBalanced: totalAssets === totalLiabilitiesAndEquity,
    };

    const kasTunai = {
      code: '1-1101',
      name: 'Kas di Tangan (Fisik Tunai Kasir)',
      category: 'Aset',
      normalBalance: 'debit',
      startingBalance: 850000,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 850000,
    };
    const bankNonTunaiAcc = {
      code: '1-1102',
      name: 'Rekening Bank & Dompet Digital Usaha',
      category: 'Aset',
      normalBalance: 'debit',
      startingBalance: 2650000,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 2650000,
    };
    const piutangAcc = {
      code: '1-1201',
      name: 'Piutang Dagang & Kliring Transfer',
      category: 'Aset',
      normalBalance: 'debit',
      startingBalance: 0,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 0,
    };
    const persediaan = {
      code: '1-1301',
      name: 'Persediaan Bahan Baku & Barang Dagang',
      category: 'Aset',
      normalBalance: 'debit',
      startingBalance: inventoryValue,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: inventoryValue,
    };
    const peralatan = {
      code: '1-2101',
      name: 'Peralatan Usaha, Mesin POS & Showcase',
      category: 'Aset',
      normalBalance: 'debit',
      startingBalance: equipmentValue,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: equipmentValue,
    };
    const utangUsaha = {
      code: '2-1101',
      name: 'Utang Usaha ke Pemasok / Supplier',
      category: 'Kewajiban',
      normalBalance: 'credit',
      startingBalance: accountsPayable,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: accountsPayable,
    };
    const modalPemilik = {
      code: '3-1101',
      name: 'Modal Awal Disetor Pemilik',
      category: 'Ekuitas',
      normalBalance: 'credit',
      startingBalance: initialCapital,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: initialCapital,
    };
    const pendapatanNonTunaiAcc = {
      code: '4-1101',
      name: 'Pendapatan Penjualan Non-Tunai (Transfer & E-Wallet)',
      category: 'Pendapatan',
      normalBalance: 'credit',
      startingBalance: 0,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 0,
    };
    const pendapatanTunaiAcc = {
      code: '4-1102',
      name: 'Pendapatan Penjualan Tunai & Kasir POS',
      category: 'Pendapatan',
      normalBalance: 'credit',
      startingBalance: 0,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 0,
    };
    const hppBahan = {
      code: '5-1101',
      name: 'Beban Pokok Penjualan - Bahan Baku',
      category: 'Beban',
      normalBalance: 'debit',
      startingBalance: 0,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 0,
    };
    const bebanGaji = {
      code: '6-1101',
      name: 'Beban Gaji Karyawan',
      category: 'Beban',
      normalBalance: 'debit',
      startingBalance: 0,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 0,
    };
    const bebanUtilitas = {
      code: '6-1102',
      name: 'Beban Listrik, Air & Utilitas',
      category: 'Beban',
      normalBalance: 'debit',
      startingBalance: 0,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 0,
    };
    const bebanSewa = {
      code: '6-1103',
      name: 'Beban Sewa Tempat Usaha',
      category: 'Beban',
      normalBalance: 'debit',
      startingBalance: 0,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 0,
    };
    const bebanPromosi = {
      code: '6-1104',
      name: 'Beban Pemasaran & Promosi',
      category: 'Beban',
      normalBalance: 'debit',
      startingBalance: 0,
      entries: [] as any[],
      totalDebit: 0,
      totalCredit: 0,
      endingBalance: 0,
    };

    const postGL = (
      acc: any,
      item: {
        id: string;
        date: string;
        referenceNo: string;
        description: string;
        debit: number;
        credit: number;
      }
    ) => {
      acc.totalDebit += item.debit;
      acc.totalCredit += item.credit;
      if (acc.normalBalance === 'debit') {
        acc.endingBalance += item.debit - item.credit;
      } else {
        acc.endingBalance += item.credit - item.debit;
      }
      acc.entries.push({ ...item, balance: acc.endingBalance });
    };

    sortedTxs.forEach((tx) => {
      const amt = Number(tx.amount || 0);
      const ref = tx.referenceNo || `TX-${tx.id}`;
      const desc = tx.description || 'Transaksi';
      const date = tx.date;

      if (tx.type === 'income') {
        const isNonCash =
          tx.paymentMethod === 'Transfer Bank' ||
          tx.paymentMethod === 'E-Wallet' ||
          tx.paymentMethod === 'Kartu' ||
          tx.paymentMethod === 'QRIS' ||
          tx.category === 'Penjualan Non-Tunai';
        if (isNonCash) {
          postGL(bankNonTunaiAcc, {
            id: `${tx.id}_dr`,
            date,
            referenceNo: ref,
            description: `Penerimaan Non-Tunai: ${desc}`,
            debit: amt,
            credit: 0,
          });
          postGL(pendapatanNonTunaiAcc, {
            id: `${tx.id}_cr`,
            date,
            referenceNo: ref,
            description: `Penjualan Non-Tunai: ${desc}`,
            debit: 0,
            credit: amt,
          });
        } else {
          postGL(kasTunai, {
            id: `${tx.id}_dr`,
            date,
            referenceNo: ref,
            description: `Penerimaan Kasir: ${desc}`,
            debit: amt,
            credit: 0,
          });
          postGL(pendapatanTunaiAcc, {
            id: `${tx.id}_cr`,
            date,
            referenceNo: ref,
            description: `Penjualan Tunai: ${desc}`,
            debit: 0,
            credit: amt,
          });
        }
      } else {
        const isCash = tx.paymentMethod === 'Tunai';
        const cashAcc = isCash ? kasTunai : bankNonTunaiAcc;
        postGL(cashAcc, {
          id: `${tx.id}_cr`,
          date,
          referenceNo: ref,
          description: `Pengeluaran via ${tx.paymentMethod}: ${desc}`,
          debit: 0,
          credit: amt,
        });

        if (tx.category === 'Belanja Bahan Baku') {
          postGL(hppBahan, {
            id: `${tx.id}_dr`,
            date,
            referenceNo: ref,
            description: `HPP Bahan Baku: ${desc}`,
            debit: amt,
            credit: 0,
          });
        } else if (tx.category === 'Gaji Karyawan') {
          postGL(bebanGaji, {
            id: `${tx.id}_dr`,
            date,
            referenceNo: ref,
            description: `Beban Gaji: ${desc}`,
            debit: amt,
            credit: 0,
          });
        } else if (tx.category === 'Sewa Tempat & Listrik' || tx.category === 'Operasional') {
          if ((desc || '').toLowerCase().includes('sewa')) {
            postGL(bebanSewa, {
              id: `${tx.id}_dr`,
              date,
              referenceNo: ref,
              description: `Beban Sewa: ${desc}`,
              debit: amt,
              credit: 0,
            });
          } else {
            postGL(bebanUtilitas, {
              id: `${tx.id}_dr`,
              date,
              referenceNo: ref,
              description: `Beban Listrik/Utilitas: ${desc}`,
              debit: amt,
              credit: 0,
            });
          }
        } else if (tx.category === 'Pemasaran & Promosi') {
          postGL(bebanPromosi, {
            id: `${tx.id}_dr`,
            date,
            referenceNo: ref,
            description: `Beban Promosi: ${desc}`,
            debit: amt,
            credit: 0,
          });
        } else {
          postGL(bebanUtilitas, {
            id: `${tx.id}_dr`,
            date,
            referenceNo: ref,
            description: `Beban Operasional: ${desc}`,
            debit: amt,
            credit: 0,
          });
        }
      }
    });

    const glAccounts = [
      kasTunai,
      bankNonTunaiAcc,
      piutangAcc,
      persediaan,
      peralatan,
      utangUsaha,
      modalPemilik,
      pendapatanNonTunaiAcc,
      pendapatanTunaiAcc,
      hppBahan,
      bebanGaji,
      bebanUtilitas,
      bebanSewa,
      bebanPromosi,
    ];

    let totalDebitTB = 0;
    let totalCreditTB = 0;
    const trialBalance = glAccounts.map((acc) => {
      let debit = 0;
      let credit = 0;
      if (acc.normalBalance === 'debit') {
        debit = acc.endingBalance;
        totalDebitTB += debit;
      } else {
        credit = acc.endingBalance;
        totalCreditTB += credit;
      }
      return {
        code: acc.code,
        name: acc.name,
        category: acc.category,
        debit,
        credit,
      };
    });

    const health = calculateBusinessHealth(
      allUserTransactions,
      periodMeta.key,
      periodMeta.startDate,
      periodMeta.endDate,
      periodMeta.label
    );

    return res.json({
      success: true,
      dailyLedger,
      incomeStatement,
      balanceSheet,
      generalLedger: {
        accounts: glAccounts,
        trialBalance,
        totalDebit: totalDebitTB,
        totalCredit: totalCreditTB,
        isBalanced: totalDebitTB === totalCreditTB,
      },
      health,
      business: {
        ownerName: user.fullName,
        businessName: user.businessName,
        businessType: user.businessType,
        city: user.city,
        phone: user.phone,
      },
    });
  })
);

// 14c. REPORT PAYMENTS: QRIS Rp 10.000 Verification Gate for Excel Financial Report Download
const REPORT_EXCEL_PRICE = 10000;

async function resolveUserReportAccess(userId: string, role?: string) {
  if (role === 'admin') {
    return {
      hasAccess: true,
      status: 'approved' as const,
      amount: REPORT_EXCEL_PRICE,
      payment: null,
    };
  }
  const payments = await db.getReportPaymentsByUser(userId);
  const approved = payments.find((p) => p.status === 'approved');
  if (approved) {
    return {
      hasAccess: true,
      status: 'approved' as const,
      amount: REPORT_EXCEL_PRICE,
      payment: approved,
    };
  }
  const latest = payments[0] || null;
  if (latest) {
    return {
      hasAccess: false,
      status: latest.status,
      amount: REPORT_EXCEL_PRICE,
      payment: latest,
    };
  }
  return {
    hasAccess: false,
    status: 'unpaid' as const,
    amount: REPORT_EXCEL_PRICE,
    payment: null,
  };
}

app.get(
  '/api/report-payments/status',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const userId = resolveAuthorizedUserId(req, req.query.userId as string | undefined);
    if (!userId) {
      return res.status(403).json({ error: 'Akses status pembayaran akun lain ditolak.' });
    }
    const access = await resolveUserReportAccess(
      userId,
      userId === authUser.sub ? authUser.role : undefined
    );
    return res.json({
      success: true,
      ...access,
    });
  })
);

app.post(
  '/api/report-payments/confirm',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = resolveAuthorizedUserId(req, req.body?.userId);
    if (!userId) {
      return res.status(403).json({ error: 'Anda tidak berwenang mengirim konfirmasi akun lain.' });
    }

    const user = await db.findUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'Akun pengguna tidak ditemukan.' });
    }

    const currentAccess = await resolveUserReportAccess(userId, user.role);
    if (currentAccess.hasAccess) {
      return res.json({
        success: true,
        alreadyApproved: true,
        status: 'approved',
        payment: currentAccess.payment,
        message: 'Pembayaran Anda sudah diverifikasi Admin. Akses unduh Excel (.XLSX) sudah aktif.',
      });
    }

    if (currentAccess.status === 'pending' && currentAccess.payment) {
      return res.json({
        success: true,
        alreadyPending: true,
        status: 'pending',
        payment: currentAccess.payment,
        message: 'Konfirmasi pembayaran Anda sedang menunggu verifikasi Admin FinSight.',
      });
    }

    const rawPayerName = String(req.body?.payerName || user.fullName || '').trim().slice(0, 80);
    const rawNote = String(req.body?.paymentNote || '').trim().slice(0, 200);
    const now = new Date().toISOString();

    const paymentRecord = await db.createReportPayment({
      id: 'qrispay_' + Date.now() + '_' + crypto.randomBytes(2).toString('hex'),
      userId: user.id,
      userName: user.fullName,
      userEmail: user.email,
      businessName: user.businessName || 'Usaha Mandiri',
      amount: REPORT_EXCEL_PRICE,
      paymentMethod: 'QRIS',
      payerName: rawPayerName || user.fullName,
      paymentNote: rawNote || undefined,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    });

    // Notify all Admin accounts so the alert shows in Dashboard Admin & Navbar Bell
    try {
      const allUsers = await db.getAllUsers();
      const adminTargets = allUsers.filter((u) => u.role === 'admin');
      const targetIds = adminTargets.length > 0 ? adminTargets.map((a) => a.id) : ['user_admin'];
      await Promise.all(
        targetIds.map((adminId) =>
          db
            .createNotification({
              id: `notif_qris_adm_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
              userId: adminId,
              title: 'Konfirmasi Pembayaran QRIS Rp 10.000',
              message: `${user.fullName} (${user.businessName || user.email}) mengonfirmasi sudah bayar Rp 10.000 via QRIS untuk akses unduh Laporan Keuangan Excel. Silakan verifikasi sekarang.`,
              type: 'report',
              amount: REPORT_EXCEL_PRICE,
              isRead: false,
              createdAt: now,
            })
            .catch(() => null)
        )
      );
    } catch {
      // Non-blocking notification failure
    }

    // Notify customer
    try {
      await db.createNotification({
        id: `notif_qris_cust_${Date.now()}`,
        userId: user.id,
        title: 'Konfirmasi Bayar QRIS Terkirim',
        message:
          'Konfirmasi pembayaran QRIS Rp 10.000 Anda telah dikirim ke Admin. Mohon tunggu verifikasi Admin untuk mengunduh Laporan Keuangan Excel (.XLSX).',
        type: 'report',
        amount: REPORT_EXCEL_PRICE,
        isRead: false,
        createdAt: now,
      });
    } catch {
      // Non-blocking
    }

    return res.json({
      success: true,
      status: 'pending',
      payment: paymentRecord,
      message:
        'Konfirmasi pembayaran berhasil dikirim! Mohon tunggu Admin memverifikasi pembayaran Anda.',
    });
  })
);

app.post(
  '/api/report-payments/authorize-download',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const access = await resolveUserReportAccess(authUser.sub, authUser.role);
    if (!access.hasAccess) {
      return res.status(403).json({
        authorized: false,
        status: access.status,
        amount: REPORT_EXCEL_PRICE,
        payment: access.payment,
        error:
          access.status === 'pending'
            ? 'Pembayaran QRIS Rp 10.000 Anda masih menunggu verifikasi Admin.'
            : 'Untuk mengakses dan mengunduh Laporan Keuangan Excel (.XLSX), silakan bayar Rp 10.000 via QRIS dan tunggu verifikasi Admin.',
      });
    }
    return res.json({
      authorized: true,
      status: 'approved',
      payment: access.payment,
    });
  })
);

app.get(
  '/api/admin/report-payments',
  requireAdminAuth,
  asyncHandler(async (_req, res) => {
    const payments = await db.getAllReportPayments();
    return res.json({ success: true, payments });
  })
);

app.post(
  '/api/admin/report-payments/:id/verify',
  requireAdminAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const { id } = req.params;
    const { decision, adminNote } = req.body || {};

    if (decision !== 'approved' && decision !== 'rejected') {
      return res
        .status(400)
        .json({ error: 'Keputusan verifikasi tidak valid (gunakan approved atau rejected).' });
    }

    const existing = await db.getReportPaymentById(id);
    if (!existing) {
      return res.status(404).json({ error: 'Data konfirmasi pembayaran tidak ditemukan.' });
    }

    const adminUser = await db.findUserById(authUser.sub);
    const cleanNote = String(adminNote || '').trim().slice(0, 250);
    const now = new Date().toISOString();

    const updated = await db.updateReportPaymentStatus(id, {
      status: decision,
      adminNote: cleanNote || undefined,
      verifiedBy: adminUser?.fullName || 'Admin FinSight',
      verifiedAt: now,
      updatedAt: now,
    });

    // Notify customer of verification result
    try {
      await db.createNotification({
        id: `notif_qris_verify_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        userId: existing.userId,
        title:
          decision === 'approved'
            ? 'Pembayaran QRIS Diverifikasi! Akses Excel Aktif'
            : 'Konfirmasi Pembayaran QRIS Ditolak',
        message:
          decision === 'approved'
            ? `Admin telah memverifikasi pembayaran QRIS Rp 10.000 untuk ${existing.businessName}. Anda kini dapat langsung mengakses dan mengunduh Laporan Keuangan Excel (.XLSX).`
            : `Konfirmasi pembayaran QRIS Anda belum dapat diverifikasi.${cleanNote ? ` Catatan Admin: ${cleanNote}` : ' Silakan periksa pembayaran Anda dan konfirmasi ulang.'}`,
        type: decision === 'approved' ? 'report' : 'system',
        amount: existing.amount,
        isRead: false,
        createdAt: now,
      });
    } catch {
      // Non-blocking
    }

    return res.json({
      success: true,
      payment: updated,
      message:
        decision === 'approved'
          ? `Pembayaran ${existing.userName} (${existing.businessName}) berhasil diverifikasi. Akses Excel kini terbuka!`
          : `Konfirmasi pembayaran ${existing.userName} ditandai ditolak.`,
    });
  })
);

// 15. RESET DEMO DATA (into Supabase, zero local filesystem writes)
app.post(
  '/api/reset-demo',
  requireAuth,
  asyncHandler(async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    if (authUser.role !== 'admin' && authUser.sub !== 'user_anonymous') {
      return res.status(403).json({ error: 'Hanya akun demo atau Admin yang dapat mereset data contoh.' });
    }
    await db.resetDatabaseToSeed();
    return res.json({
      success: true,
      message: 'Data pembukuan FinSight telah direset ke setelan awal.',
    });
  })
);

// Catch-all JSON 404 for unmatched /api/* routes so SPA HTML never leaks into API responses
app.use('/api', (_req: Request, res: Response) => {
  return res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
});

// Global API Error Handler
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof DatabaseConfigError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  console.error('[API Error]', err);
  return res.status(500).json({
    error: err?.message || 'Terjadi kesalahan internal pada server.',
  });
});

export default app;
