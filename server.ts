import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Shared Gemini client for text & multimodal audio understanding
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta Gemini client for TTS and audio transcription
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/webm',
  'audio/ogg',
  'audio/aac',
  'audio/flac',
]);

const GEMINI_TTS_MODELS = [
  {
    id: 'gemini-3.8-flash-lite-tts',
    label: 'Gemini 3.8 Flash Lite TTS',
    description: 'Cepat, efisien, dan direkomendasikan untuk narasi reguler per adegan.',
    supportsVocalBursts: false,
    estimatedCostPer1kCharsUsd: 0.015,
  },
  {
    id: 'gemini-3.8-flash-tts',
    label: 'Gemini 3.8 Flash TTS',
    description: 'Model flagship untuk arahan persona ekspresif dan napas/reaksi vokal alami.',
    supportsVocalBursts: true,
    estimatedCostPer1kCharsUsd: 0.03,
  },
];

const GEMINI_VOICES = [
  { id: 'Puck', label: 'Puck', character: 'Santai, ekspresif, muda, natural untuk storytelling' },
  { id: 'Fenrir', label: 'Fenrir', character: 'Tegas, energik, sedikit dramatis' },
  { id: 'Orus', label: 'Orus', character: 'Hangat, tenang, cocok untuk momen misterius & serius' },
  { id: 'Charon', label: 'Charon', character: 'Rendah, berat, atmosferik' },
  { id: 'Zephyr', label: 'Zephyr', character: 'Ringan, cepat, conversational' },
  { id: 'Kore', label: 'Kore', character: 'Jernih, seimbang, artikulasi tegas' },
];

const ELEVENLABS_MODELS = [
  {
    id: 'eleven_multilingual_v2',
    label: 'Eleven Multilingual v2',
    description: 'Kualitas natural terbaik untuk Bahasa Indonesia & kloning suara kustom.',
    estimatedCreditsPerChar: 1,
  },
  {
    id: 'eleven_flash_v2_5',
    label: 'Eleven Flash v2.5',
    description: 'Latensi sangat rendah & hemat kredit, mendukung Bahasa Indonesia.',
    estimatedCreditsPerChar: 0.5,
  },
];

const ALLOWED_EMOTIONS = [
  'Natural',
  'Santai',
  'Bingung',
  'Kelelahan',
  'Panik',
  'Takut',
  'Terkejut',
  'Bahagia',
  'Antusias',
  'Kesal',
  'Sedih',
  'Khawatir',
  'Penasaran',
  'Misterius',
  'Tegang',
  'Serius',
  'Sarkastik',
  'Komedi Datar',
  'Pasrah',
  'Berbisik',
  'Dramatis',
  'Mengeluh',
  'Optimistis',
  'Percaya Diri',
];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB per file
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const cleanMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
    const ext = path.extname(file.originalname || '').toLowerCase();
    const validExt = ['.wav', '.mp3', '.m4a', '.webm', '.ogg', '.mp4', '.aac', '.flac'].includes(ext);
    if (ALLOWED_AUDIO_MIMES.has(cleanMime) || validExt) {
      cb(null, true);
    } else {
      cb(new Error('Format audio tidak didukung. Gunakan WAV, MP3, M4A, WebM, atau OGG.'));
    }
  },
});

const VOICE_ID_REGEX = /^[a-zA-Z0-9_-]{3,80}$/;

function normalizeMimeType(mime: string, originalName?: string): string {
  const clean = (mime || '').split(';')[0].trim().toLowerCase();
  if (clean === 'audio/m4a' || clean === 'audio/x-m4a') return 'audio/mp4';
  if (clean === 'audio/mp3') return 'audio/mpeg';
  if (clean === 'audio/x-wav' || clean === 'audio/wave') return 'audio/wav';
  if (ALLOWED_AUDIO_MIMES.has(clean)) return clean;
  const ext = path.extname(originalName || '').toLowerCase();
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.webm') return 'audio/webm';
  if (ext === '.ogg') return 'audio/ogg';
  return 'audio/wav';
}

interface ApiErrorPayload {
  code: string;
  message: string;
  hint?: string;
  retryAfterSec?: number;
}

function classifyError(err: unknown, provider: 'gemini' | 'elevenlabs'): { status: number; payload: ApiErrorPayload } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('invalid api key') || lower.includes('unauthorized') || lower.includes('401')) {
    return {
      status: 401,
      payload: {
        code: 'INVALID_KEY',
        message: provider === 'gemini'
          ? 'API key Gemini tidak valid atau ditolak oleh server.'
          : 'API key ElevenLabs tidak valid atau tidak memiliki izin.',
        hint: provider === 'gemini'
          ? 'Periksa konfigurasi GEMINI_API_KEY di panel Settings > Secrets.'
          : 'Periksa konfigurasi ELEVENLABS_API_KEY di panel Settings > Secrets.',
      },
    };
  }

  if (lower.includes('permission_denied') || lower.includes('403') || lower.includes('missing_permissions')) {
    return {
      status: 403,
      payload: {
        code: 'PERMISSION_DENIED',
        message: provider === 'gemini'
          ? 'Akses ke model Gemini ditolak oleh izin kunci API.'
          : 'Akun ElevenLabs tidak memiliki izin untuk fitur ini (kloning suara memerlukan paket berbayar atau izin API yang sesuai).',
        hint: 'Periksa paket langganan dan izin kunci API di panel penyedia.',
      },
    };
  }

  if (lower.includes('resource_exhausted') || lower.includes('rate limit') || lower.includes('too many requests') || lower.includes('429')) {
    const isDailyLimit =
      lower.includes('limit: 0') ||
      lower.includes('per day') ||
      lower.includes('requests per day') ||
      lower.includes('daily') ||
      lower.includes('billing');
    const retryHmsMatch = raw.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i);
    const retrySimpleSec = raw.match(/retry[^\d]{0,16}(\d+(?:\.\d+)?)\s*s/i);
    let retryText = '';
    let retryAfterSec: number | undefined;
    if (retryHmsMatch && (retryHmsMatch[1] || retryHmsMatch[2] || retryHmsMatch[3])) {
      const parts: string[] = [];
      if (retryHmsMatch[1]) parts.push(`${retryHmsMatch[1]} jam`);
      if (retryHmsMatch[2]) parts.push(`${retryHmsMatch[2]} menit`);
      if (!retryHmsMatch[1] && retryHmsMatch[3]) parts.push(`${Math.ceil(Number(retryHmsMatch[3]))} detik`);
      retryText = parts.join(' ');
      if (!retryHmsMatch[1] && !retryHmsMatch[2] && retryHmsMatch[3]) {
        retryAfterSec = Math.min(60, Math.max(5, Math.ceil(Number(retryHmsMatch[3]))));
      }
    } else if (retrySimpleSec) {
      retryAfterSec = Math.min(60, Math.max(5, Math.ceil(Number(retrySimpleSec[1]))));
      retryText = `${retryAfterSec} detik`;
    }
    const limitMatch = raw.match(/limit:\s*(\d+\s*requests?\s*per\s*[a-z]+)/i);
    const limitDetail = limitMatch ? ` (${limitMatch[1]})` : '';
    return {
      status: 429,
      payload: {
        code: isDailyLimit ? 'DAILY_LIMIT' : 'RATE_LIMIT',
        message: isDailyLimit
          ? `Kuota harian Free Tier tercapai${limitDetail}.`
          : `Batas permintaan per menit (rate limit) tercapai${limitDetail}.`,
        hint: provider === 'gemini'
          ? (isDailyLimit
              ? `${retryText ? `Reset dalam sekitar ${retryText}. ` : ''}Cek kuota di https://aistudio.google.com/rate-limit, aktifkan billing di Settings > Secrets untuk kuota lebih besar, atau gunakan Mode C (Rekaman Asli).`
              : `Tunggu ${retryText || 'sekitar 15–30 detik'}, ganti ke Gemini 3.8 Flash Lite TTS untuk kuota lebih longgar, atau generate satu adegan per langkah.`)
          : 'Tunggu beberapa saat lalu coba lagi, atau periksa kuota akun ElevenLabs Anda.',
        ...(retryAfterSec ? { retryAfterSec } : {}),
      },
    };
  }

  if (lower.includes('quota') || lower.includes('credit') || lower.includes('insufficient') || lower.includes('payment_required') || lower.includes('402')) {
    return {
      status: 402,
      payload: {
        code: 'CREDITS',
        message: provider === 'gemini'
          ? 'Kuota atau saldo API Gemini tidak mencukupi.'
          : 'Kredit karakter ElevenLabs Anda tidak mencukupi.',
        hint: 'Tambahkan kredit atau tingkatkan paket akun Anda sebelum melanjutkan generasi.',
      },
    };
  }

  if (lower.includes('not_found') || lower.includes('404') || lower.includes('model not found') || lower.includes('unsupported model')) {
    return {
      status: 404,
      payload: {
        code: 'UNSUPPORTED_MODEL',
        message: 'Model AI yang dipilih tidak ditemukan atau tidak didukung pada endpoint ini.',
        hint: 'Pilih model resmi lain yang tersedia di menu Pengaturan.',
      },
    };
  }

  if (lower.includes('fetch failed') || lower.includes('enotfound') || lower.includes('etimedout') || lower.includes('network') || lower.includes('econnreset')) {
    return {
      status: 503,
      payload: {
        code: 'NETWORK',
        message: 'Gagal terhubung ke server penyedia AI. Periksa koneksi jaringan Anda.',
        hint: 'Coba ulangi permintaan dalam beberapa detik.',
      },
    };
  }

  if (lower.includes('format audio') || lower.includes('unsupported audio') || lower.includes('invalid audio')) {
    return {
      status: 400,
      payload: {
        code: 'UNSUPPORTED_FORMAT',
        message: raw,
        hint: 'Gunakan file WAV, MP3, M4A, atau WebM yang bersih.',
      },
    };
  }

  return {
    status: 500,
    payload: {
      code: 'GENERATION_FAILED',
      message: raw || 'Terjadi kegagalan saat memproses permintaan suara.',
      hint: 'Periksa isi naskah, pengaturan model, dan status koneksi di halaman Pengaturan.',
    },
  };
}

function parseJsonSafe(rawText: string | undefined): unknown {
  if (!rawText) return null;
  let trimmed = rawText.trim();
  if (trimmed.startsWith('```')) {
    trimmed = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return JSON.parse(trimmed);
}

const app = express();
app.use(express.json({ limit: '15mb' }));

// Health & Provider Status (never leaks secret values)
app.get('/api/status', (_req: Request, res: Response) => {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim() !== '' && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
  const hasElevenLabs = Boolean(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_API_KEY.trim() !== '' && process.env.ELEVENLABS_API_KEY !== 'MY_ELEVENLABS_API_KEY');

  res.json({
    gemini: {
      configured: hasGemini,
      ttsModels: GEMINI_TTS_MODELS,
      directorModel: 'gemini-helium',
      analysisModel: 'gemini-helium',
      transcribeModel: 'gemini-3.5-transcribe',
      voices: GEMINI_VOICES,
    },
    elevenlabs: {
      configured: hasElevenLabs,
      models: ELEVENLABS_MODELS,
      supportsCloning: true,
      supportsIndonesian: true,
    },
  });
});

// Live Connection Test
app.post('/api/test-connection', async (req: Request, res: Response) => {
  const provider = String(req.body?.provider || 'all');
  const results: Record<string, { ok: boolean; code?: string; message: string; details?: Record<string, unknown> }> = {};

  if (provider === 'gemini' || provider === 'all') {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key || key === 'MY_GEMINI_API_KEY') {
      results.gemini = {
        ok: false,
        code: 'MISSING_KEY',
        message: 'GEMINI_API_KEY belum dikonfigurasi di server.',
      };
    } else {
      try {
        const probe = await ai.interactions.create({
          model: 'gemini-helium',
          input: 'Balas dengan satu kata: OK',
          generation_config: { thinking_level: 'minimal' },
          store: false,
        });
        results.gemini = {
          ok: true,
          message: 'Koneksi Gemini berhasil diverifikasi.',
          details: { response: (probe.output_text || 'OK').trim().slice(0, 40) },
        };
      } catch (err) {
        const mapped = classifyError(err, 'gemini');
        results.gemini = {
          ok: false,
          code: mapped.payload.code,
          message: mapped.payload.message,
        };
      }
    }
  }

  if (provider === 'elevenlabs' || provider === 'all') {
    const key = process.env.ELEVENLABS_API_KEY?.trim();
    if (!key || key === 'MY_ELEVENLABS_API_KEY') {
      results.elevenlabs = {
        ok: false,
        code: 'MISSING_KEY',
        message: 'ELEVENLABS_API_KEY belum dikonfigurasi di server.',
      };
    } else {
      try {
        const resp = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
          headers: { 'xi-api-key': key },
        });
        if (!resp.ok) {
          const text = await resp.text();
          throw new Error(`${resp.status}: ${text}`);
        }
        const sub = (await resp.json()) as Record<string, unknown>;
        results.elevenlabs = {
          ok: true,
          message: 'Koneksi ElevenLabs aktif dan siap digunakan.',
          details: {
            tier: sub.tier,
            characterCount: sub.character_count,
            characterLimit: sub.character_limit,
            canExtendCharacterLimit: sub.can_extend_character_limit,
          },
        };
      } catch (err) {
        const mapped = classifyError(err, 'elevenlabs');
        results.elevenlabs = {
          ok: false,
          code: mapped.payload.code,
          message: mapped.payload.message,
        };
      }
    }
  }

  res.json({ results });
});

// MODE B: Gemini Native TTS (real audio/wav 24kHz mono 16-bit PCM)
app.post('/api/gemini/tts', async (req: Request, res: Response) => {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      code: 'MISSING_KEY',
      message: 'GEMINI_API_KEY belum tersedia di server.',
      hint: 'Tambahkan GEMINI_API_KEY melalui panel Settings > Secrets.',
    });
    return;
  }

  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Teks narasi tidak boleh kosong.',
    });
    return;
  }
  if (text.length > 5000) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Teks per adegan maksimal 5.000 karakter.',
    });
    return;
  }

  const allowedModelIds = new Set(GEMINI_TTS_MODELS.map((m) => m.id));
  const model = allowedModelIds.has(req.body?.model) ? String(req.body.model) : 'gemini-3.8-flash-lite-tts';

  const allowedVoiceIds = new Set(GEMINI_VOICES.map((v) => v.id));
  const voice = allowedVoiceIds.has(req.body?.voice) ? String(req.body.voice) : 'Puck';

  const styleParts: string[] = [];
  if (typeof req.body?.styleInstruction === 'string' && req.body.styleInstruction.trim()) {
    styleParts.push(req.body.styleInstruction.trim().slice(0, 1200));
  }
  if (typeof req.body?.emotion === 'string' && req.body.emotion.trim()) {
    const intensity = Number.isFinite(Number(req.body?.intensity)) ? Math.round(Number(req.body.intensity)) : 65;
    styleParts.push(`Emotion: ${req.body.emotion.trim()} (intensity ${Math.min(100, Math.max(0, intensity))}%).`);
  }
  if (typeof req.body?.energy === 'number') {
    styleParts.push(`Vocal energy: ${Math.min(100, Math.max(0, Math.round(req.body.energy)))}/100.`);
  }
  if (typeof req.body?.expressiveness === 'number') {
    styleParts.push(`Expressiveness: ${Math.min(100, Math.max(0, Math.round(req.body.expressiveness)))}/100.`);
  }
  if (typeof req.body?.speed === 'number' && Math.abs(req.body.speed - 1.0) > 0.04) {
    const paceLabel = req.body.speed < 0.9 ? 'slower, measured pace' : req.body.speed > 1.12 ? 'brisk, energetic pace' : 'natural conversational pace';
    styleParts.push(`Speaking pace: ${paceLabel} (~${req.body.speed.toFixed(2)}x).`);
  }
  if (req.body?.naturalBreathing) {
    styleParts.push('Include natural subtle breathing pauses.');
  }
  if (req.body?.dramaticPause) {
    styleParts.push('Use deliberate dramatic pauses for tension and storytelling weight.');
  }
  if (req.body?.comedicTiming) {
    styleParts.push('Use crisp deadpan comedic timing before punchlines.');
  }
  if (typeof req.body?.direction === 'string' && req.body.direction.trim()) {
    styleParts.push(req.body.direction.trim().slice(0, 400));
  }
  if (Array.isArray(req.body?.emphasizedWords) && req.body.emphasizedWords.length > 0) {
    const safeWords = req.body.emphasizedWords
      .filter((w: unknown): w is string => typeof w === 'string' && w.trim().length > 0)
      .slice(0, 8)
      .map((w: string) => w.trim());
    if (safeWords.length > 0) {
      styleParts.push(`Subtly emphasize these words: ${safeWords.join(', ')}.`);
    }
  }
  styleParts.push('Speak entirely in natural conversational Bahasa Indonesia. Read ONLY the exact narration text below without adding extra words, labels, or stage directions.');

  const finalStyle = styleParts.join(' ');

  try {
    const runTts = () =>
      audioAi.interactions.create({
        model,
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style: finalStyle,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'id-ID',
              voice,
            },
          ],
        },
        store: false,
      });

    let interaction;
    try {
      interaction = await runTts();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message.toLowerCase() : String(firstErr).toLowerCase();
      const isTransient429 =
        (msg.includes('429') || msg.includes('resource_exhausted')) &&
        !msg.includes('limit: 0') &&
        !msg.includes('per day') &&
        !msg.includes('requests per day') &&
        !msg.includes('daily');
      if (!isTransient429) throw firstErr;
      await new Promise((r) => setTimeout(r, 2500));
      interaction = await runTts();
    }

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({
        code: 'GENERATION_FAILED',
        message: 'Gemini tidak mengembalikan data audio untuk adegan ini.',
        hint: 'Coba ulangi permintaan atau ganti model/suara Gemini.',
      });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      provider: 'gemini',
      model,
      voice,
      sampleRate: 24000,
      characters: text.length,
      styleApplied: finalStyle,
    });
  } catch (err) {
    const mapped = classifyError(err, 'gemini');
    res.status(mapped.status).json(mapped.payload);
  }
});

// MODE B (Hemat Kuota): Generate multiple scenes (1 Take or full episode) in a SINGLE Gemini TTS request
app.post('/api/gemini/tts-batch', async (req: Request, res: Response) => {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      code: 'MISSING_KEY',
      message: 'GEMINI_API_KEY belum tersedia di server.',
      hint: 'Tambahkan GEMINI_API_KEY melalui panel Settings > Secrets.',
    });
    return;
  }

  interface BatchSceneInput {
    id: string;
    text: string;
    styleInstruction: string;
    emotion: string;
    intensity: number;
    energy?: number;
    expressiveness?: number;
    speed: number;
    naturalBreathing: boolean;
    dramaticPause: boolean;
    comedicTiming: boolean;
    direction: string;
    emphasizedWords: unknown[];
  }

  const rawScenes: unknown[] = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
  const validScenes: BatchSceneInput[] = rawScenes
    .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s: Record<string, unknown>): BatchSceneInput => ({
      id: typeof s.id === 'string' ? s.id : '',
      text: typeof s.text === 'string' ? s.text.trim() : '',
      styleInstruction: typeof s.styleInstruction === 'string' ? s.styleInstruction : '',
      emotion: typeof s.emotion === 'string' ? s.emotion : '',
      intensity: Number.isFinite(Number(s.intensity)) ? Number(s.intensity) : 65,
      energy: typeof s.energy === 'number' ? s.energy : undefined,
      expressiveness: typeof s.expressiveness === 'number' ? s.expressiveness : undefined,
      speed: typeof s.speed === 'number' ? s.speed : 1.0,
      naturalBreathing: Boolean(s.naturalBreathing),
      dramaticPause: Boolean(s.dramaticPause),
      comedicTiming: Boolean(s.comedicTiming),
      direction: typeof s.direction === 'string' ? s.direction : '',
      emphasizedWords: Array.isArray(s.emphasizedWords) ? s.emphasizedWords : [],
    }))
    .filter((s: BatchSceneInput) => s.text.length > 0);

  if (validScenes.length === 0) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Tidak ada adegan dengan teks narasi pada Take ini.',
    });
    return;
  }
  if (validScenes.length > 40) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Maksimal 40 adegan per satu permintaan hemat kuota.',
    });
    return;
  }

  const totalChars = validScenes.reduce((sum: number, s: BatchSceneInput) => sum + s.text.length, 0);
  if (totalChars > 4800) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: `Total teks (${totalChars.toLocaleString('id-ID')} karakter) melebihi batas aman 4.800 karakter per permintaan.`,
      hint: 'Gunakan strategi Per Take agar panjang teks tetap ideal.',
    });
    return;
  }

  const allowedModelIds = new Set(GEMINI_TTS_MODELS.map((m) => m.id));
  const model = allowedModelIds.has(req.body?.model) ? String(req.body.model) : 'gemini-3.8-flash-lite-tts';

  const allowedVoiceIds = new Set(GEMINI_VOICES.map((v) => v.id));
  const voice = allowedVoiceIds.has(req.body?.voice) ? String(req.body.voice) : 'Puck';
  const baseStyle = typeof req.body?.styleInstruction === 'string' ? req.body.styleInstruction.trim().slice(0, 1000) : '';

  const inputBlocks = validScenes.map((s: BatchSceneInput, idx: number) => {
    const parts: string[] = [];
    const chosenStyle = s.styleInstruction.trim() || baseStyle;
    if (chosenStyle) parts.push(chosenStyle.slice(0, 900));
    if (s.emotion) parts.push(`Emotion: ${s.emotion.trim()} (intensity ${Math.min(100, Math.max(0, Math.round(s.intensity)))}%).`);
    if (typeof s.energy === 'number') parts.push(`Vocal energy: ${Math.min(100, Math.max(0, Math.round(s.energy)))}/100.`);
    if (typeof s.expressiveness === 'number') parts.push(`Expressiveness: ${Math.min(100, Math.max(0, Math.round(s.expressiveness)))}/100.`);
    if (Math.abs(s.speed - 1.0) > 0.04) {
      const paceLabel = s.speed < 0.9 ? 'slower, measured pace' : s.speed > 1.12 ? 'brisk, energetic pace' : 'natural conversational pace';
      parts.push(`Speaking pace: ${paceLabel} (~${s.speed.toFixed(2)}x).`);
    }
    if (s.naturalBreathing) parts.push('Include natural subtle breathing pauses.');
    if (s.dramaticPause) parts.push('Use deliberate dramatic pauses.');
    if (s.comedicTiming) parts.push('Use crisp deadpan comedic timing before punchlines.');
    if (s.direction.trim()) parts.push(s.direction.trim().slice(0, 350));
    const safeWords = s.emphasizedWords
      .filter((w: unknown): w is string => typeof w === 'string' && w.trim().length > 0)
      .slice(0, 6)
      .map((w: string) => w.trim());
    if (safeWords.length > 0) parts.push(`Subtly emphasize: ${safeWords.join(', ')}.`);
    if (idx < validScenes.length - 1) {
      parts.push('After finishing this line, leave a clean, silent pause of about 1 full second before reading the next line.');
    }
    parts.push('Speak entirely in natural conversational Bahasa Indonesia. Read ONLY the exact narration text without adding extra words, labels, or numbers.');

    return {
      type: 'text' as const,
      text: s.text,
      annotations: [
        {
          type: 'speech_metadata' as const,
          style: parts.join(' '),
        },
      ],
    };
  });

  try {
    const runBatchTts = (useMultiBlock: boolean) =>
      audioAi.interactions.create({
        model,
        input: useMultiBlock
          ? inputBlocks
          : [
              {
                type: 'text',
                text: validScenes.map((s) => s.text).join('\n\n...\n\n'),
                annotations: [
                  {
                    type: 'speech_metadata',
                    style: `${baseStyle ? `${baseStyle} ` : ''}Speak in natural conversational Bahasa Indonesia. Read each paragraph sequentially in order. Leave a clear, silent pause of about 1 full second between each paragraph. Do NOT read any labels, numbers, or ellipsis out loud.`,
                  },
                ],
              },
            ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'id-ID',
              voice,
            },
          ],
        },
        store: false,
      });

    let interaction;
    try {
      interaction = await runBatchTts(true);
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message.toLowerCase() : String(firstErr).toLowerCase();
      // Never retry quota / rate-limit errors (would double-consume daily quota)
      if (msg.includes('429') || msg.includes('resource_exhausted') || msg.includes('per day') || msg.includes('daily')) {
        throw firstErr;
      }
      // Fallback only if multi-block input schema is rejected on a model revision
      if (msg.includes('400') || msg.includes('invalid') || msg.includes('multiple')) {
        interaction = await runBatchTts(false);
      } else {
        throw firstErr;
      }
    }

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({
        code: 'GENERATION_FAILED',
        message: 'Gemini tidak mengembalikan data audio untuk Take ini.',
        hint: 'Coba ulangi permintaan atau ganti model/suara Gemini.',
      });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      provider: 'gemini',
      model,
      voice,
      sampleRate: 24000,
      characters: totalChars,
      sceneCount: validScenes.length,
    });
  } catch (err) {
    const mapped = classifyError(err, 'gemini');
    res.status(mapped.status).json(mapped.payload);
  }
});

// AI SUTRADARA SUARA: Structured Emotion Direction
app.post('/api/gemini/direct', async (req: Request, res: Response) => {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      code: 'MISSING_KEY',
      message: 'GEMINI_API_KEY belum tersedia di server.',
      hint: 'Tambahkan GEMINI_API_KEY melalui panel Settings > Secrets.',
    });
    return;
  }

  const scenesInput = Array.isArray(req.body?.scenes) ? req.body.scenes : [];
  const rawScript = typeof req.body?.script === 'string' ? req.body.script.trim() : '';
  const characterDirection = typeof req.body?.characterDirection === 'string'
    ? req.body.characterDirection.trim().slice(0, 2500)
    : '';
  const targetDuration = Number.isFinite(Number(req.body?.targetDuration)) ? Number(req.body.targetDuration) : 45;

  if (scenesInput.length === 0 && !rawScript) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Kirim minimal satu adegan atau teks naskah untuk dianalisis.',
    });
    return;
  }

  const promptBody = scenesInput.length > 0
    ? `Analisis daftar adegan berikut untuk serial animasi "SAIN — The Lost Island".
Pertahankan teks asli "text" PERSIS SAMA tanpa mengubah, menambah, atau menghapus satu kata pun.

Daftar Adegan:
${scenesInput
  .map((s: { scene?: number; title?: string; text?: string }, i: number) => `Adegan ${s.scene ?? i + 1} (${s.title ?? 'Adegan'}): "${String(s.text ?? '').trim()}"`)
  .join('\n')}

Target total durasi: ${targetDuration} detik.`
    : `Pecah naskah berikut menjadi adegan storytelling pendek (masing-masing 1–2 kalimat alami) tanpa mengubah satu kata pun dari naskah asli, lalu rekomendasikan arahan emosi untuk setiap adegan.

Naskah:
${rawScript}

Target total durasi: ${targetDuration} detik.`;

  const systemInstruction = `Kamu adalah AI Sutradara Suara profesional untuk serial animasi pendek Indonesia "SAIN — The Lost Island".
Karakter utama: Sain, pemuda Indonesia kasual, spontan, relatable, sedikit sarkastik, lucu secara alami (deadpan comedy), kadang panik, kadang serius/misterius.
Arahan karakter utama:
${characterDirection || 'Natural conversational Bahasa Indonesia content creator storytelling.'}

Aturan WAJIB:
1. JANGAN pernah mengubah, menambah, atau menghapus kata di field "text".
2. Gunakan hanya pilihan emosi berikut: ${ALLOWED_EMOTIONS.join(', ')}.
3. Berikan nilai intensity (0-100), speed (0.75-1.50), energy (0-100), expressiveness (0-100), pauseBefore (0-2.5 detik), pauseAfter (0-2.5 detik).
4. Isi "direction" dengan instruksi delivery berbahasa Indonesia/Inggris yang singkat dan praktis (misal: "Terdengar kelelahan tapi penasaran, tekan kata 'nggak tahu'.").
5. Isi "emphasizedWords" dengan 0-3 kata penting yang sebaiknya diberi penekanan alami.
6. Set "comedicTiming" true untuk punchline atau komedi datar, "dramaticPause" true untuk suspense/misteri, dan "naturalBreathing" true jika terdengar lebih manusiawi.`;

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptBody,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string', description: 'Ringkasan alur emosi episode dalam 1-2 kalimat Bahasa Indonesia.' },
            scenes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  scene: { type: 'integer' },
                  title: { type: 'string' },
                  text: { type: 'string' },
                  emotion: { type: 'string' },
                  intensity: { type: 'integer' },
                  speed: { type: 'number' },
                  energy: { type: 'integer' },
                  expressiveness: { type: 'integer' },
                  pauseBefore: { type: 'number' },
                  pauseAfter: { type: 'number' },
                  comedicTiming: { type: 'boolean' },
                  dramaticPause: { type: 'boolean' },
                  naturalBreathing: { type: 'boolean' },
                  emphasizedWords: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                  direction: { type: 'string' },
                },
                required: [
                  'scene',
                  'title',
                  'text',
                  'emotion',
                  'intensity',
                  'speed',
                  'pauseBefore',
                  'pauseAfter',
                  'direction',
                ],
              },
            },
          },
          required: ['summary', 'scenes'],
        },
      },
    });

    const parsed = parseJsonSafe(interaction.output_text) as {
      summary?: string;
      scenes?: Array<Record<string, unknown>>;
    } | null;

    if (!parsed || !Array.isArray(parsed.scenes)) {
      res.status(502).json({
        code: 'GENERATION_FAILED',
        message: 'Respon AI Sutradara Suara tidak berbentuk JSON adegan yang valid.',
      });
      return;
    }

    // Enforce preserving original scene text when analyzing existing scenes
    const sanitizedScenes = parsed.scenes.map((item, idx) => {
      const original = scenesInput[idx];
      const emotionStr = String(item.emotion || 'Natural');
      const validEmotion = ALLOWED_EMOTIONS.includes(emotionStr) ? emotionStr : 'Natural';
      return {
        scene: idx + 1,
        title: String(item.title || original?.title || `Adegan ${idx + 1}`).slice(0, 60),
        text: original?.text ? String(original.text) : String(item.text || ''),
        emotion: validEmotion,
        intensity: Math.min(100, Math.max(0, Math.round(Number(item.intensity ?? 65)))),
        speed: Number(Math.min(1.5, Math.max(0.75, Number(item.speed ?? 1.0))).toFixed(2)),
        energy: Math.min(100, Math.max(0, Math.round(Number(item.energy ?? 70)))),
        expressiveness: Math.min(100, Math.max(0, Math.round(Number(item.expressiveness ?? 75)))),
        pauseBefore: Number(Math.min(3.0, Math.max(0, Number(item.pauseBefore ?? 0.15))).toFixed(2)),
        pauseAfter: Number(Math.min(3.0, Math.max(0, Number(item.pauseAfter ?? 0.35))).toFixed(2)),
        comedicTiming: Boolean(item.comedicTiming),
        dramaticPause: Boolean(item.dramaticPause),
        naturalBreathing: item.naturalBreathing !== false,
        emphasizedWords: Array.isArray(item.emphasizedWords)
          ? item.emphasizedWords.filter((w): w is string => typeof w === 'string').slice(0, 5)
          : [],
        direction: String(item.direction || '').slice(0, 400),
      };
    });

    res.json({
      summary: String(parsed.summary || ''),
      scenes: sanitizedScenes,
    });
  } catch (err) {
    const mapped = classifyError(err, 'gemini');
    res.status(mapped.status).json(mapped.payload);
  }
});

// GEMINI AUDIO UNDERSTANDING: Analyze uploaded voice reference sample
app.post('/api/gemini/analyze-voice', upload.single('audio'), async (req: Request, res: Response) => {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      code: 'MISSING_KEY',
      message: 'GEMINI_API_KEY belum tersedia di server.',
      hint: 'Tambahkan GEMINI_API_KEY melalui panel Settings > Secrets.',
    });
    return;
  }

  const file = req.file;
  if (!file) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Tidak ada file audio yang diunggah.',
    });
    return;
  }

  const consent = req.body?.consentConfirmed === 'true' || req.body?.consentConfirmed === true;
  if (!consent) {
    res.status(400).json({
      code: 'CONSENT_REQUIRED',
      message: 'Konfirmasi kepemilikan suara dan persetujuan pengiriman audio ke Gemini diperlukan.',
    });
    return;
  }

  const mimeType = normalizeMimeType(file.mimetype, file.originalname);
  const base64Audio = file.buffer.toString('base64');

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: 'audio',
          mime_type: mimeType,
          data: base64Audio,
        },
        {
          type: 'text',
          text: `Dengarkan sampel suara Bahasa Indonesia ini secara saksama.
Ini adalah analisis KUALITATIF estimasi AI (bukan pengukuran akustik pasti).
Deskripsikan karakteristik pembicara untuk membantu sutradara suara dan pembuatan instruksi gaya Gemini TTS:
1. Aksen / logat Bahasa Indonesia (misal: Jakarta kasual, netral Jawa, Melayu, dll).
2. Kepribadian berbicara (santai, energik, deadpan, hangat, dll).
3. Rentang emosi yang terdengar.
4. Tekstur vokal (hangat, serak ringan, renyah, nasal, dll).
5. Pola bicara kasual (pemenggalan jeda, ritme, penggunaan filler/intonasi).
6. Gaya storytelling yang paling cocok.
7. Satu paragraf "geminiStyleInstruction" berbahasa Inggris yang ringkas dan akurat untuk mengarahkan Gemini TTS agar meniru GAYA bicara ini (tegaskan sebagai style matching, bukan kloning identitas).
8. Kutipan singkat transkrip yang terdengar jika jelas.`,
        },
      ],
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            accent: { type: 'string' },
            speakingPersonality: { type: 'string' },
            emotionalRange: { type: 'string' },
            vocalTexture: { type: 'string' },
            casualSpeechPatterns: { type: 'string' },
            storytellingStyle: { type: 'string' },
            recommendedGeminiVoice: { type: 'string' },
            geminiStyleInstruction: { type: 'string' },
            transcriptSnippet: { type: 'string' },
            recordingNotes: { type: 'string' },
          },
          required: [
            'accent',
            'speakingPersonality',
            'emotionalRange',
            'vocalTexture',
            'casualSpeechPatterns',
            'storytellingStyle',
            'recommendedGeminiVoice',
            'geminiStyleInstruction',
          ],
        },
      },
    });

    const parsed = parseJsonSafe(interaction.output_text) as Record<string, unknown> | null;
    if (!parsed) {
      res.status(502).json({
        code: 'GENERATION_FAILED',
        message: 'Analisis suara Gemini tidak menghasilkan format JSON yang valid.',
      });
      return;
    }

    res.json({
      analysis: {
        accent: String(parsed.accent || 'Bahasa Indonesia kasual'),
        speakingPersonality: String(parsed.speakingPersonality || '-'),
        emotionalRange: String(parsed.emotionalRange || '-'),
        vocalTexture: String(parsed.vocalTexture || '-'),
        casualSpeechPatterns: String(parsed.casualSpeechPatterns || '-'),
        storytellingStyle: String(parsed.storytellingStyle || '-'),
        recommendedGeminiVoice: GEMINI_VOICES.some((v) => v.id === parsed.recommendedGeminiVoice)
          ? String(parsed.recommendedGeminiVoice)
          : 'Puck',
        geminiStyleInstruction: String(parsed.geminiStyleInstruction || ''),
        transcriptSnippet: String(parsed.transcriptSnippet || ''),
        recordingNotes: String(parsed.recordingNotes || ''),
        analyzedAt: new Date().toISOString(),
        sourceFile: file.originalname,
      },
    });
  } catch (err) {
    const mapped = classifyError(err, 'gemini');
    res.status(mapped.status).json(mapped.payload);
  }
});

// MODE A: ElevenLabs List Voices
app.get('/api/elevenlabs/voices', async (_req: Request, res: Response) => {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key || key === 'MY_ELEVENLABS_API_KEY') {
    res.status(503).json({
      code: 'MISSING_KEY',
      message: 'ELEVENLABS_API_KEY belum dikonfigurasi di server.',
      hint: 'Tambahkan ELEVENLABS_API_KEY melalui panel Settings > Secrets untuk mengaktifkan Mode A (Suara Saya).',
    });
    return;
  }

  try {
    const resp = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': key },
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`${resp.status}: ${errText}`);
    }
    const data = (await resp.json()) as { voices?: Array<Record<string, unknown>> };
    const voices = (data.voices || []).map((v) => ({
      voiceId: String(v.voice_id || ''),
      name: String(v.name || ''),
      category: String(v.category || 'premade'),
      description: String(v.description || ''),
      previewUrl: typeof v.preview_url === 'string' ? v.preview_url : '',
      labels: (v.labels && typeof v.labels === 'object') ? v.labels : {},
    }));
    res.json({ voices });
  } catch (err) {
    const mapped = classifyError(err, 'elevenlabs');
    res.status(mapped.status).json(mapped.payload);
  }
});

// MODE A: ElevenLabs Instant Voice Clone (requires explicit consent)
app.post('/api/elevenlabs/voices/clone', upload.array('files', 10), async (req: Request, res: Response) => {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key || key === 'MY_ELEVENLABS_API_KEY') {
    res.status(503).json({
      code: 'MISSING_KEY',
      message: 'ELEVENLABS_API_KEY belum dikonfigurasi di server.',
      hint: 'Tambahkan ELEVENLABS_API_KEY melalui panel Settings > Secrets.',
    });
    return;
  }

  const consent = req.body?.consentConfirmed === 'true' || req.body?.consentConfirmed === true;
  if (!consent) {
    res.status(400).json({
      code: 'CONSENT_REQUIRED',
      message: 'Konfirmasi kepemilikan suara dan persetujuan unggah ke ElevenLabs wajib dicentang.',
    });
    return;
  }

  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 80) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Nama profil suara wajib diisi (maks. 80 karakter).',
    });
    return;
  }

  const files = (req.files || []) as Express.Multer.File[];
  if (files.length === 0) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Unggah minimal satu sampel suara bersih sebelum membuat suara kustom.',
    });
    return;
  }

  try {
    const form = new FormData();
    form.append('name', name);
    form.append('description', typeof req.body?.description === 'string' ? req.body.description.slice(0, 500) : 'SAIN Voice Studio custom voice profile (Bahasa Indonesia)');
    form.append('labels', JSON.stringify({ language: 'id', project: 'SAIN - The Lost Island' }));

    for (const file of files) {
      const mime = normalizeMimeType(file.mimetype, file.originalname);
      const uint8 = new Uint8Array(file.buffer);
      const blob = new Blob([uint8], { type: mime });
      form.append('files', blob, file.originalname || 'sample.wav');
    }

    const resp = await fetch('https://api.elevenlabs.io/v1/voices/add', {
      method: 'POST',
      headers: { 'xi-api-key': key },
      body: form,
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`${resp.status}: ${errText}`);
    }

    const data = (await resp.json()) as { voice_id?: string };
    if (!data.voice_id) {
      res.status(502).json({
        code: 'GENERATION_FAILED',
        message: 'ElevenLabs tidak mengembalikan voice_id untuk kloning suara ini.',
      });
      return;
    }

    res.json({
      voiceId: data.voice_id,
      name,
      category: 'cloned',
      samplesUploaded: files.length,
    });
  } catch (err) {
    const mapped = classifyError(err, 'elevenlabs');
    res.status(mapped.status).json(mapped.payload);
  }
});

// MODE A: ElevenLabs Delete Custom Voice
app.delete('/api/elevenlabs/voices/:voiceId', async (req: Request, res: Response) => {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key || key === 'MY_ELEVENLABS_API_KEY') {
    res.status(503).json({
      code: 'MISSING_KEY',
      message: 'ELEVENLABS_API_KEY belum dikonfigurasi di server.',
    });
    return;
  }

  const voiceId = String(req.params.voiceId || '');
  if (!VOICE_ID_REGEX.test(voiceId)) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Format Voice ID tidak valid.',
    });
    return;
  }

  try {
    const resp = await fetch(`https://api.elevenlabs.io/v1/voices/${encodeURIComponent(voiceId)}`, {
      method: 'DELETE',
      headers: { 'xi-api-key': key },
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`${resp.status}: ${errText}`);
    }
    res.json({ ok: true, voiceId });
  } catch (err) {
    const mapped = classifyError(err, 'elevenlabs');
    res.status(mapped.status).json(mapped.payload);
  }
});

// MODE A: ElevenLabs TTS Generation
app.post('/api/elevenlabs/tts', async (req: Request, res: Response) => {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key || key === 'MY_ELEVENLABS_API_KEY') {
    res.status(503).json({
      code: 'MISSING_KEY',
      message: 'ELEVENLABS_API_KEY belum dikonfigurasi di server.',
      hint: 'Tambahkan ELEVENLABS_API_KEY di panel Settings > Secrets untuk menggunakan Mode A (Suara Saya).',
    });
    return;
  }

  const voiceId = typeof req.body?.voiceId === 'string' ? req.body.voiceId.trim() : '';
  if (!VOICE_ID_REGEX.test(voiceId)) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Pilih atau masukkan Custom Voice ID yang valid terlebih dahulu.',
    });
    return;
  }

  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Teks narasi tidak boleh kosong.',
    });
    return;
  }
  if (text.length > 5000) {
    res.status(400).json({
      code: 'INVALID_INPUT',
      message: 'Teks per adegan maksimal 5.000 karakter.',
    });
    return;
  }

  const allowedModels = new Set(ELEVENLABS_MODELS.map((m) => m.id));
  const modelId = allowedModels.has(req.body?.model) ? String(req.body.model) : 'eleven_multilingual_v2';

  const stability = Math.min(1, Math.max(0, Number(req.body?.stability ?? 0.48)));
  const similarityBoost = Math.min(1, Math.max(0, Number(req.body?.similarityBoost ?? 0.82)));
  const style = Math.min(1, Math.max(0, Number(req.body?.style ?? 0.35)));
  const speed = Math.min(1.2, Math.max(0.7, Number(req.body?.speed ?? 1.0)));
  const useSpeakerBoost = req.body?.useSpeakerBoost !== false;

  try {
    const resp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
        language_code: 'id',
        voice_settings: {
          stability,
          similarity_boost: similarityBoost,
          style,
          use_speaker_boost: useSpeakerBoost,
          speed,
        },
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`${resp.status}: ${errText}`);
    }

    const arrayBuf = await resp.arrayBuffer();
    const base64 = Buffer.from(arrayBuf).toString('base64');

    res.json({
      audioBase64: base64,
      mimeType: 'audio/mpeg',
      provider: 'elevenlabs',
      model: modelId,
      voiceId,
      sampleRate: 44100,
      characters: text.length,
    });
  } catch (err) {
    const mapped = classifyError(err, 'elevenlabs');
    res.status(mapped.status).json(mapped.payload);
  }
});

// Express error handler for multer / body limits
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    res.status(400).json({
      code: 'UPLOAD_ERROR',
      message: err.code === 'LIMIT_FILE_SIZE'
        ? 'Ukuran file audio melebihi batas maksimal 25 MB per file.'
        : 'Gagal mengunggah file audio: ' + err.message,
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'Kesalahan server internal.';
  res.status(400).json({ code: 'REQUEST_ERROR', message });
});

async function startServer() {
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
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build belum tersedia. Jalankan npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SAIN Voice Studio berjalan di http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal memulai server:', err);
  process.exit(1);
});
