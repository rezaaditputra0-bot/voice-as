import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  Download,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import type { ServerStatus, StudioSettings, VoiceProfile } from '../types/studio';
import { exportFullBackupJson, studioDB } from '../lib/db';
import { formatBytes } from '../data/defaults';
import { triggerDownload } from '../lib/audioEngine';

interface SettingsPageProps {
  serverStatus: ServerStatus | null;
  settings: StudioSettings;
  profiles: VoiceProfile[];
  onUpdateSettings: (patch: Partial<StudioSettings>) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onClearAllData: () => Promise<void>;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  serverStatus,
  settings,
  profiles,
  onUpdateSettings,
  onRefreshStatus,
  onClearAllData,
}) => {
  const [testing, setTesting] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string; details?: Record<string, unknown> }> | null>(null);
  const [storage, setStorage] = useState<{ usedBytes: number; quotaBytes: number }>({ usedBytes: 0, quotaBytes: 0 });
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    studioDB.estimateStorageUsage().then(setStorage);
  }, []);

  const handleTest = async (provider: 'all' | 'gemini' | 'elevenlabs') => {
    setTesting(true);
    setTestResults(null);
    try {
      const resp = await fetch('/api/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      const data = (await resp.json()) as { results?: Record<string, { ok: boolean; message: string; details?: Record<string, unknown> }> };
      setTestResults(data.results || null);
      await onRefreshStatus();
    } catch (err) {
      setTestResults({
        network: { ok: false, message: err instanceof Error ? err.message : 'Gagal terhubung ke server.' },
      });
    } finally {
      setTesting(false);
    }
  };

  const handleBackup = async () => {
    const blob = await exportFullBackupJson();
    triggerDownload(blob, `SAIN_VOICE_STUDIO_BACKUP_${new Date().toISOString().slice(0, 10)}.json`);
  };

  return (
    <div className="p-5 sm:p-7 max-w-5xl mx-auto flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF0]">Pengaturan & Koneksi API</h1>
        <p className="text-sm text-[#93A2AC] mt-1">
          Semua kunci rahasia API disimpan aman di server dan tidak pernah dikirim ke browser.
        </p>
      </div>

      {/* API Connection Status (no API key input fields per secure design) */}
      <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-base font-semibold text-[#E6EDF0]">Status Koneksi Penyedia AI</h2>
          <button
            type="button"
            disabled={testing}
            onClick={() => handleTest('all')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-40"
          >
            {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Uji Koneksi
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg bg-[#0E1113] border border-[#252D33] p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#E6EDF0]">Gemini API</span>
              <span className={`text-xs font-medium ${serverStatus?.gemini.configured ? 'text-emerald-400' : 'text-amber-400'}`}>
                {serverStatus?.gemini.configured ? 'Terpasang di server' : 'Belum terpasang'}
              </span>
            </div>
            <p className="text-xs text-[#93A2AC] leading-relaxed">
              Digunakan untuk Mode B (Gemini TTS Bahasa Indonesia), AI Sutradara Suara, dan analisis gaya rekaman suara.
            </p>
            <p className="text-[11px] text-[#66757F]">
              Konfigurasi: atur <code className="font-mono text-[#CBD5DB]">GEMINI_API_KEY</code> pada panel <strong>Settings &gt; Secrets</strong>.
            </p>
            {testResults?.gemini && (
              <div className={`text-xs flex items-start gap-1.5 pt-1 ${testResults.gemini.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                {testResults.gemini.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                <span>{testResults.gemini.message}</span>
              </div>
            )}
          </div>

          <div className="rounded-lg bg-[#0E1113] border border-[#252D33] p-4 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#E6EDF0]">ElevenLabs (Mode A — Suara Saya)</span>
              <span className={`text-xs font-medium ${serverStatus?.elevenlabs.configured ? 'text-emerald-400' : 'text-amber-400'}`}>
                {serverStatus?.elevenlabs.configured ? 'Terpasang di server' : 'Belum terpasang'}
              </span>
            </div>
            <p className="text-xs text-[#93A2AC] leading-relaxed">
              Digunakan untuk kloning suara kustom Anda dan sintesis Bahasa Indonesia konsisten lintas episode.
            </p>
            <p className="text-[11px] text-[#66757F]">
              Konfigurasi: tambahkan <code className="font-mono text-[#CBD5DB]">ELEVENLABS_API_KEY</code> pada panel <strong>Settings &gt; Secrets</strong>.
            </p>
            {testResults?.elevenlabs && (
              <div className={`text-xs flex items-start gap-1.5 pt-1 ${testResults.elevenlabs.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
                {testResults.elevenlabs.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                <span>
                  {testResults.elevenlabs.message}
                  {testResults.elevenlabs.details && typeof testResults.elevenlabs.details.characterLimit === 'number' && (
                    <span className="block font-mono text-[11px] text-[#93A2AC]">
                      Kredit: {String(testResults.elevenlabs.details.characterCount)} / {String(testResults.elevenlabs.details.characterLimit)} karakter
                    </span>
                  )}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-lg bg-[#0E1113] border border-[#252D33] p-4 flex flex-col gap-2 text-xs text-[#CBD5DB]">
          <div className="font-semibold text-[#E6EDF0]">Checklist Setelah Remix & Batas Kuota Free Tier</div>
          <ul className="list-disc pl-4 space-y-1 text-[#93A2AC] leading-relaxed">
            <li>Model <code className="font-mono text-[#CBD5DB]">gemini-3.8-flash-lite-tts</code> di Free Tier dibatasi <strong>10 permintaan/hari</strong> per proyek Google (per permintaan, bukan per kata).</li>
            <li>Saat teman me-remix aplikasi, pastikan proyek remix tersebut dibuka dengan akun Google berbeda; jika tidak, kuota 10/hari tetap terpakai bersama.</li>
            <li>Gunakan <strong>Mode Hemat Kuota (Per Take / Seluruh Episode 1x)</strong> di Studio Suara agar 1 episode EP002 hanya memakai 1–7 permintaan, bukan 25 permintaan.</li>
            <li>Untuk kuota lebih tinggi, periksa status di <a href="https://aistudio.google.com/rate-limit" target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline underline-offset-2 hover:text-cyan-200">aistudio.google.com/rate-limit</a> dan pilih API key ber-billing melalui panel <strong>Settings &gt; Secrets</strong>.</li>
          </ul>
        </div>
      </section>

      {/* Default Preferences */}
      <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
        <h2 className="text-base font-semibold text-[#E6EDF0]">Preferensi Default Studio</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <label className="flex flex-col gap-1.5">
            <span className="text-[#93A2AC]">Profil Suara Default</span>
            <select
              value={settings.defaultVoiceProfileId}
              onChange={(e) => onUpdateSettings({ defaultVoiceProfileId: e.target.value })}
              className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[#93A2AC]">Format Audio Default</span>
            <select
              value={settings.defaultFormat}
              onChange={(e) => onUpdateSettings({ defaultFormat: e.target.value as 'wav' | 'mp3' })}
              className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
            >
              <option value="wav">WAV PCM 16-bit</option>
              <option value="mp3">MP3 128 kbps</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[#93A2AC]">Sample Rate Default</span>
            <select
              value={settings.defaultSampleRate}
              onChange={(e) => onUpdateSettings({ defaultSampleRate: Number(e.target.value) as 24000 | 44100 | 48000 })}
              className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
            >
              <option value={24000}>24 kHz Mono</option>
              <option value={44100}>44.1 kHz Mono</option>
              <option value={48000}>48 kHz Mono</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[#93A2AC]">Model Gemini TTS Default</span>
            <select
              value={settings.defaultGeminiModel}
              onChange={(e) => onUpdateSettings({ defaultGeminiModel: e.target.value })}
              className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
            >
              <option value="gemini-3.8-flash-lite-tts">gemini-3.8-flash-lite-tts (Hemat)</option>
              <option value="gemini-3.8-flash-tts">gemini-3.8-flash-tts (Ekspresif)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[#93A2AC]">Suara Gemini Default</span>
            <select
              value={settings.defaultGeminiVoice}
              onChange={(e) => onUpdateSettings({ defaultGeminiVoice: e.target.value })}
              className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
            >
              {(serverStatus?.gemini.voices || [
                { id: 'Puck', label: 'Puck', character: '' },
                { id: 'Fenrir', label: 'Fenrir', character: '' },
                { id: 'Orus', label: 'Orus', character: '' },
              ]).map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[#93A2AC]">Bahasa Default</span>
            <input
              value={settings.defaultLanguage}
              onChange={(e) => onUpdateSettings({ defaultLanguage: e.target.value })}
              className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
            />
          </label>
        </div>
      </section>

      {/* Local Storage & Backup */}
      <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
        <h2 className="text-base font-semibold text-[#E6EDF0]">Penyimpanan Lokal & Cadangan</h2>
        <div className="text-xs text-[#93A2AC] flex items-center justify-between flex-wrap gap-2">
          <span>
            Terpakai: <strong className="font-mono tabular-nums text-[#E6EDF0]">{formatBytes(storage.usedBytes)}</strong>
            {storage.quotaBytes > 0 ? ` dari ${formatBytes(storage.quotaBytes)}` : ''}
          </span>
          <span className="text-[11px] text-[#66757F]">Disimpan melalui IndexedDB di browser ini</span>
        </div>

        <div className="flex items-center gap-3 flex-wrap pt-1">
          <button
            type="button"
            onClick={handleBackup}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-[#E6EDF0] hover:border-emerald-500/50"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            Unduh Cadangan Semua Proyek (JSON)
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Hapus Semua Data Lokal
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await onClearAllData();
                  setConfirmClear(false);
                  studioDB.estimateStorageUsage().then(setStorage);
                }}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-rose-500 text-white hover:bg-rose-400"
              >
                Ya, Hapus Permanen
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-3 py-2 text-xs text-[#93A2AC] hover:text-[#E6EDF0]"
              >
                Batal
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
