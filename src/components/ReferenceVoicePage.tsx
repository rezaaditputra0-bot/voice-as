import React, { useRef, useState } from 'react';
import {
  Upload,
  Play,
  Pause,
  Trash2,
  Loader2,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  UserPlus,
} from 'lucide-react';
import type {
  AiVoiceAnalysis,
  ReferenceSample,
  ServerStatus,
  VoiceProfile,
} from '../types/studio';
import { analyzeAudioBlob } from '../lib/audioEngine';
import { formatBytes, formatTimecode, SAIN_AVATAR_URL } from '../data/defaults';
import { MicRecorderWidget } from './MicRecorderWidget';
import { WaveformCanvas } from './WaveformCanvas';

interface ReferenceVoicePageProps {
  samples: ReferenceSample[];
  activeProfile: VoiceProfile;
  serverStatus: ServerStatus | null;
  onAddSample: (sample: ReferenceSample) => Promise<void>;
  onUpdateSample: (sampleId: string, patch: Partial<ReferenceSample>) => Promise<void>;
  onDeleteSample: (sampleId: string) => Promise<void>;
  onUpdateProfile: (profileId: string, patch: Partial<VoiceProfile>) => Promise<void>;
}

export const ReferenceVoicePage: React.FC<ReferenceVoicePageProps> = ({
  samples,
  activeProfile,
  serverStatus,
  onAddSample,
  onUpdateSample,
  onDeleteSample,
  onUpdateProfile,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [cloning, setCloning] = useState(false);
  const [cloneName, setCloneName] = useState(activeProfile.name || 'Sain');
  const [consentOwned, setConsentOwned] = useState(activeProfile.consentConfirmed);
  const [consentExternal, setConsentExternal] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playProgress, setPlayProgress] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  const totalDurationSec = samples.reduce(
    (sum, s) => sum + Math.max(0, (s.trimEnd || s.durationSec) - s.trimStart),
    0
  );
  const recommendedPct = Math.min(100, Math.round((totalDurationSec / 60) * 100));

  const stopPlay = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setPlayingId(null);
  };

  const togglePlaySample = (sample: ReferenceSample) => {
    if (playingId === sample.id) {
      stopPlay();
      return;
    }
    stopPlay();
    const url = URL.createObjectURL(sample.blob);
    urlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    const start = Math.max(0, sample.trimStart);
    const end = sample.trimEnd > start ? Math.min(sample.trimEnd, sample.durationSec) : sample.durationSec;

    audio.onloadedmetadata = () => {
      audio.currentTime = start;
      audio.play().catch(() => stopPlay());
    };
    const tick = () => {
      if (!audioRef.current) return;
      if (audio.currentTime >= end || audio.ended) {
        setPlayProgress((p) => ({ ...p, [sample.id]: 0 }));
        stopPlay();
        return;
      }
      setPlayProgress((p) => ({
        ...p,
        [sample.id]: Math.max(0, Math.min(1, audio.currentTime / Math.max(0.01, sample.durationSec))),
      }));
      rafRef.current = requestAnimationFrame(tick);
    };
    audio.onplay = () => {
      setPlayingId(sample.id);
      rafRef.current = requestAnimationFrame(tick);
    };
    audio.onended = () => {
      setPlayProgress((p) => ({ ...p, [sample.id]: 0 }));
      stopPlay();
    };
  };

  const ingestFileOrBlob = async (blob: Blob, name: string, source: 'upload' | 'recording') => {
    setProcessing(true);
    setFeedback(null);
    try {
      const { waveform, measured } = await analyzeAudioBlob(blob, 140);
      const sample: ReferenceSample = {
        id: `sample-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        mimeType: blob.type || 'audio/wav',
        sizeBytes: blob.size,
        durationSec: measured.durationSec,
        trimStart: 0,
        trimEnd: measured.durationSec,
        blob,
        waveform,
        measured,
        source,
        createdAt: new Date().toISOString(),
      };
      await onAddSample(sample);
      setFeedback({
        type: 'ok',
        text: `Sampel "${name}" (${measured.durationSec.toFixed(1)} dtk) berhasil dianalisis secara lokal.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error
          ? `Format audio tidak dapat didekode oleh browser: ${err.message}`
          : 'Gagal memproses file audio. Pastikan format WAV, MP3, M4A, atau WebM valid.',
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      await ingestFileOrBlob(file, file.name, 'upload');
    }
  };

  const handleAnalyzeWithGemini = async (sample: ReferenceSample) => {
    if (!consentOwned || !consentExternal) {
      setFeedback({
        type: 'err',
        text: 'Centang kedua konfirmasi kepemilikan suara dan izin unggah eksternal sebelum analisis Gemini.',
      });
      return;
    }
    setAnalyzingId(sample.id);
    setFeedback(null);
    try {
      const form = new FormData();
      form.append('audio', sample.blob, sample.name);
      form.append('consentConfirmed', 'true');

      const resp = await fetch('/api/gemini/analyze-voice', {
        method: 'POST',
        body: form,
      });
      const data = (await resp.json()) as { analysis?: AiVoiceAnalysis; message?: string; hint?: string };
      if (!resp.ok || !data.analysis) {
        throw new Error(data.hint ? `${data.message} ${data.hint}` : data.message || 'Gagal menganalisis audio.');
      }

      await onUpdateProfile(activeProfile.id, {
        consentConfirmed: true,
        consentTimestamp: new Date().toISOString(),
        accent: data.analysis.accent,
        aiAnalysis: data.analysis,
        geminiVoice: data.analysis.recommendedGeminiVoice,
        styleInstruction: data.analysis.geminiStyleInstruction || activeProfile.styleInstruction,
      });

      setFeedback({
        type: 'ok',
        text: 'Analisis gaya bicara Gemini selesai dan diterapkan ke instruksi profil Sain (style matching).',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghubungi analisis Gemini.',
      });
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleCloneWithElevenLabs = async () => {
    if (!serverStatus?.elevenlabs.configured) {
      setFeedback({
        type: 'err',
        text: 'ELEVENLABS_API_KEY belum dikonfigurasi di server. Tambahkan melalui Settings > Secrets terlebih dahulu.',
      });
      return;
    }
    if (!consentOwned || !consentExternal) {
      setFeedback({
        type: 'err',
        text: 'Konfirmasi kepemilikan suara dan persetujuan pengiriman audio ke ElevenLabs wajib dicentang.',
      });
      return;
    }
    if (samples.length === 0) {
      setFeedback({ type: 'err', text: 'Tambahkan minimal 1 sampel suara bersih terlebih dahulu.' });
      return;
    }

    setCloning(true);
    setFeedback(null);
    try {
      const form = new FormData();
      form.append('name', cloneName.trim() || 'Sain');
      form.append('description', `Custom voice SAIN — The Lost Island (${Math.round(totalDurationSec)} dtk sampel)`);
      form.append('consentConfirmed', 'true');
      for (const s of samples.slice(0, 10)) {
        form.append('files', s.blob, s.name);
      }

      const resp = await fetch('/api/elevenlabs/voices/clone', {
        method: 'POST',
        body: form,
      });
      const data = (await resp.json()) as { voiceId?: string; message?: string; hint?: string };
      if (!resp.ok || !data.voiceId) {
        throw new Error(data.hint ? `${data.message} ${data.hint}` : data.message || 'Gagal membuat suara kustom.');
      }

      await onUpdateProfile(activeProfile.id, {
        elevenlabsVoiceId: data.voiceId,
        generationMode: 'my_voice',
        consentConfirmed: true,
        consentTimestamp: new Date().toISOString(),
        voiceSource: `Suara Kustom ElevenLabs (${data.voiceId.slice(0, 8)}…)`,
      });
      setFeedback({
        type: 'ok',
        text: `Suara kustom berhasil dibuat di ElevenLabs (ID: ${data.voiceId}) dan ditetapkan ke profil Sain.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengirim kloning suara ke ElevenLabs.',
      });
    } finally {
      setCloning(false);
    }
  };

  return (
    <div className="p-5 sm:p-7 max-w-6xl mx-auto flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF0]">Referensi Suara</h1>
          <p className="text-sm text-[#93A2AC] mt-1">
            Unggah atau rekam suara asli Anda untuk analisis akustik lokal, style matching Gemini, dan kloning suara kustom.
          </p>
        </div>
        <div className="text-xs text-[#93A2AC] flex flex-col sm:items-end gap-1">
          <span>
            Total sampel bersih:{' '}
            <strong className="font-mono tabular-nums text-emerald-400">
              {totalDurationSec.toFixed(1)} dtk
            </strong>{' '}
            / target 60–180 dtk
          </span>
          <div className="w-48 h-1.5 rounded-full bg-[#1F262B] overflow-hidden">
            <div
              className={`h-full transition-all ${totalDurationSec >= 60 ? 'bg-emerald-500' : 'bg-amber-400'}`}
              style={{ width: `${recommendedPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-lg px-4 py-3 text-xs flex items-center gap-2 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Upload + Record Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`rounded-xl border border-dashed p-6 flex flex-col items-center justify-center text-center gap-3 transition-colors ${
            dragging
              ? 'border-emerald-400 bg-emerald-500/10'
              : 'border-[#323D45] bg-[#14181B] hover:border-[#465560]'
          }`}
        >
          <Upload className="w-7 h-7 text-emerald-400" />
          <div>
            <p className="text-sm font-medium text-[#E6EDF0]">
              Tarik & lepas file audio referensi ke sini
            </p>
            <p className="text-xs text-[#93A2AC] mt-1">
              Mendukung WAV, MP3, M4A, dan WebM (banyak file sekaligus). Disarankan total 60–180 detik suara jernih tanpa musik latar.
            </p>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".wav,.mp3,.m4a,.webm,.ogg,audio/*"
            multiple
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
          <button
            type="button"
            disabled={processing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1F272D] border border-[#323D45] text-[#E6EDF0] hover:border-emerald-500/50 transition-colors"
          >
            {processing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Pilih File Audio
          </button>
        </div>

        <MicRecorderWidget
          label="Rekam Sampel Langsung"
          onRecorded={(blob, _dur, mime) => {
            const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
            return ingestFileOrBlob(blob, `Rekaman_Sain_${samples.length + 1}.${ext}`, 'recording');
          }}
        />
      </div>

      {/* Consent Gate */}
      <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#E6EDF0]">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          Konfirmasi Kepemilikan & Persetujuan Pengiriman Audio
        </div>
        <label className="flex items-start gap-2.5 text-xs text-[#CBD5DB] cursor-pointer">
          <input
            type="checkbox"
            checked={consentOwned}
            onChange={(e) => {
              setConsentOwned(e.target.checked);
              onUpdateProfile(activeProfile.id, {
                consentConfirmed: e.target.checked,
                consentTimestamp: e.target.checked ? new Date().toISOString() : undefined,
              });
            }}
            className="accent-emerald-500 mt-0.5 w-4 h-4 shrink-0"
          />
          <span>
            Saya mengonfirmasi bahwa rekaman suara ini adalah milik saya sendiri atau saya memiliki izin eksplisit dari pemilik suara untuk menggunakannya.
          </span>
        </label>
        <label className="flex items-start gap-2.5 text-xs text-[#CBD5DB] cursor-pointer">
          <input
            type="checkbox"
            checked={consentExternal}
            onChange={(e) => setConsentExternal(e.target.checked)}
            className="accent-emerald-500 mt-0.5 w-4 h-4 shrink-0"
          />
          <span>
            Saya memahami bahwa saat menekan tombol <strong>Analisis Gemini</strong> atau <strong>Buat Suara Kustom ElevenLabs</strong>, rekaman audio akan dikirim ke server penyedia eksternal terkait untuk diproses.
          </span>
        </label>
      </section>

      {/* Samples List */}
      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold text-[#E6EDF0]">Daftar Sampel ({samples.length})</h2>
        {samples.length === 0 ? (
          <div className="rounded-xl bg-[#14181B] border border-[#252D33] p-8 text-center">
            <p className="text-sm text-[#93A2AC]">Belum ada sampel suara referensi.</p>
            <p className="text-xs text-[#66757F] mt-1">
              Unggah file audio atau rekam suara Anda di atas untuk melihat waveform asli dan pengukuran akustik.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {samples.map((sample) => {
              const isPlaying = playingId === sample.id;
              const m = sample.measured;
              const verdictColor =
                m.qualityVerdict === 'Sangat Baik'
                  ? 'text-emerald-400'
                  : m.qualityVerdict === 'Baik'
                    ? 'text-cyan-400'
                    : m.qualityVerdict === 'Perlu Perbaikan'
                      ? 'text-amber-400'
                      : 'text-rose-400';

              return (
                <article
                  key={sample.id}
                  className="rounded-xl bg-[#14181B] border border-[#252D33] p-4 flex flex-col gap-4"
                >
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => togglePlaySample(sample)}
                        className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 flex items-center justify-center shrink-0 transition-colors"
                        aria-label={isPlaying ? 'Jeda sampel' : 'Putar sampel'}
                      >
                        {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                      </button>
                      <div className="min-w-0">
                        <h3 className="text-sm font-medium text-[#E6EDF0] truncate">{sample.name}</h3>
                        <p className="text-[11px] text-[#93A2AC] font-mono tabular-nums">
                          {formatTimecode(sample.durationSec)} · {formatBytes(sample.sizeBytes)} · {m.sampleRate / 1000} kHz · {sample.source === 'recording' ? 'Rekaman' : 'Unggahan'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <span className={`text-xs font-medium ${verdictColor}`}>
                        Kualitas: {m.qualityVerdict}
                      </span>
                      <button
                        type="button"
                        disabled={analyzingId !== null}
                        onClick={() => handleAnalyzeWithGemini(sample)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-cyan-300 hover:border-cyan-500/50 disabled:opacity-40 transition-colors whitespace-nowrap"
                      >
                        {analyzingId === sample.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        Analisis Gemini
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (playingId === sample.id) stopPlay();
                          onDeleteSample(sample.id);
                        }}
                        className="p-2 rounded-lg text-[#93A2AC] hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                        aria-label="Hapus sampel"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Waveform */}
                  <div className="rounded-lg bg-[#0B0E10] border border-[#252D33] px-3 py-2">
                    <WaveformCanvas
                      peaks={sample.waveform}
                      height={54}
                      progress={playProgress[sample.id] || 0}
                      trimStartRatio={sample.trimStart / Math.max(0.01, sample.durationSec)}
                      trimEndRatio={(sample.trimEnd || sample.durationSec) / Math.max(0.01, sample.durationSec)}
                    />
                  </div>

                  {/* Trim controls */}
                  <div className="flex items-center gap-4 text-[11px] text-[#93A2AC] flex-wrap">
                    <label className="inline-flex items-center gap-1.5">
                      Trim Awal
                      <input
                        type="number"
                        min={0}
                        max={Math.max(0, (sample.trimEnd || sample.durationSec) - 0.5)}
                        step={0.1}
                        value={sample.trimStart}
                        onChange={(e) => onUpdateSample(sample.id, { trimStart: Math.max(0, Number(e.target.value) || 0) })}
                        className="w-16 px-2 py-1 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-[#E6EDF0]"
                      />
                      dtk
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      Trim Akhir
                      <input
                        type="number"
                        min={sample.trimStart + 0.5}
                        max={sample.durationSec}
                        step={0.1}
                        value={Number((sample.trimEnd || sample.durationSec).toFixed(1))}
                        onChange={(e) => onUpdateSample(sample.id, { trimEnd: Math.min(sample.durationSec, Math.max(sample.trimStart + 0.5, Number(e.target.value) || sample.durationSec)) })}
                        className="w-16 px-2 py-1 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-[#E6EDF0]"
                      />
                      dtk
                    </label>
                  </div>

                  {/* Measured DSP Acoustics */}
                  <div className="border-t border-[#252D33] pt-3">
                    <p className="text-[11px] font-medium text-[#93A2AC] mb-2">
                      Pengukuran Audio Terukur (DSP Web Audio Lokal)
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
                      <div>
                        <span className="text-[10px] text-[#66757F] block">Pitch Rata-rata</span>
                        <span className="font-mono tabular-nums text-[#E6EDF0]">{m.avgPitchHz > 0 ? `${m.avgPitchHz} Hz` : '-'}</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#66757F] block">Variasi Pitch</span>
                        <span className="font-mono tabular-nums text-[#E6EDF0]">±{m.pitchVariationHz} Hz</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#66757F] block">Kecepatan Bicara</span>
                        <span className="font-mono tabular-nums text-[#E6EDF0]">{m.speakingRateWpm} WPM</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#66757F] block">Distribusi Jeda</span>
                        <span className="font-mono tabular-nums text-[#E6EDF0]">{m.pauseRatioPercent}%</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#66757F] block">Energi Vokal</span>
                        <span className="font-mono tabular-nums text-[#E6EDF0]">{m.vocalEnergyDb} dBFS</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#66757F] block">Noise Latar</span>
                        <span className="font-mono tabular-nums text-[#E6EDF0]">{m.noiseFloorDb} dBFS</span>
                      </div>
                      <div>
                        <span className="text-[10px] text-[#66757F] block">Clipping</span>
                        <span className={`font-mono tabular-nums ${m.clippedSamples > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                          {m.clippedSamples} sampel
                        </span>
                      </div>
                    </div>
                    {m.qualityNotes.length > 0 && (
                      <ul className="mt-2.5 text-[11px] text-[#93A2AC] space-y-0.5 list-disc list-inside">
                        {m.qualityNotes.map((note, idx) => (
                          <li key={idx}>{note}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* AI Qualitative Analysis + Voice Profile Card + ElevenLabs Clone */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
        <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#E6EDF0]">Deskripsi Estimasi AI (Gemini Audio)</h3>
            <span className="text-[11px] text-amber-300">Kualitatif · bukan pengukuran DSP</span>
          </div>
          {activeProfile.aiAnalysis ? (
            <div className="text-xs text-[#CBD5DB] space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="text-[10px] text-[#66757F] block">Aksen Bahasa Indonesia</span>
                  <span>{activeProfile.aiAnalysis.accent}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#66757F] block">Kepribadian Bicara</span>
                  <span>{activeProfile.aiAnalysis.speakingPersonality}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#66757F] block">Rentang Emosi</span>
                  <span>{activeProfile.aiAnalysis.emotionalRange}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#66757F] block">Tekstur Vokal</span>
                  <span>{activeProfile.aiAnalysis.vocalTexture}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#66757F] block">Pola Bicara Kasual</span>
                  <span>{activeProfile.aiAnalysis.casualSpeechPatterns}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[#66757F] block">Gaya Storytelling</span>
                  <span>{activeProfile.aiAnalysis.storytellingStyle}</span>
                </div>
              </div>
              <div className="pt-2 border-t border-[#252D33]">
                <span className="text-[10px] text-[#66757F] block mb-1">Instruksi Gaya Gemini TTS (Style Matching)</span>
                <p className="text-[11px] text-cyan-200 bg-[#0E1113] border border-[#252D33] rounded-lg p-2.5 leading-relaxed">
                  {activeProfile.aiAnalysis.geminiStyleInstruction}
                </p>
                <p className="text-[10px] text-[#66757F] mt-1">
                  Suara bawaan Gemini direkomendasikan: <strong className="text-[#E6EDF0]">{activeProfile.aiAnalysis.recommendedGeminiVoice}</strong>. (Hanya mencocokkan gaya bicara, bukan identitas asli.)
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#66757F] leading-relaxed py-4">
              Belum ada analisis AI. Centang konfirmasi persetujuan lalu klik tombol <strong>Analisis Gemini</strong> pada salah satu sampel di atas untuk mendeskripsikan logat, ritme, dan gaya storytelling Anda.
            </p>
          )}
        </section>

        {/* Active Voice Profile + ElevenLabs Custom Cloning */}
        <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <img
              src={SAIN_AVATAR_URL}
              alt="Profil suara Sain"
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-lg object-cover border border-[#2E373E]"
            />
            <div>
              <h3 className="text-sm font-semibold text-[#E6EDF0]">Kartu Profil Suara</h3>
              <p className="text-[11px] text-[#93A2AC]">Aktif untuk seluruh adegan di Studio Suara</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs border-t border-[#252D33] pt-3">
            <div><span className="text-[10px] text-[#66757F] block">Nama Profil</span>{activeProfile.name}</div>
            <div><span className="text-[10px] text-[#66757F] block">Bahasa</span>{activeProfile.language}</div>
            <div><span className="text-[10px] text-[#66757F] block">Gaya Bicara</span>{activeProfile.speakingStyle}</div>
            <div><span className="text-[10px] text-[#66757F] block">Karakter</span>{activeProfile.character}</div>
            <div><span className="text-[10px] text-[#66757F] block">Aksen</span>{activeProfile.accent}</div>
            <div><span className="text-[10px] text-[#66757F] block">Sumber Suara</span>{activeProfile.voiceSource}</div>
          </div>

          <div className="border-t border-[#252D33] pt-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-400">Mode A — Buat Kloning Suara (ElevenLabs)</span>
              <span className="text-[10px] text-[#93A2AC]">
                {serverStatus?.elevenlabs.configured ? 'API siap' : 'Perlu kunci server'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={cloneName}
                onChange={(e) => setCloneName(e.target.value)}
                placeholder="Nama suara kustom (misal: Sain Asli)"
                className="flex-1 px-3 py-2 text-xs rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] focus:outline-none focus:border-emerald-500/60"
              />
              <button
                type="button"
                disabled={cloning || !serverStatus?.elevenlabs.configured || samples.length === 0}
                onClick={handleCloneWithElevenLabs}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                {cloning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                Buat Kloning
              </button>
            </div>
            {!serverStatus?.elevenlabs.configured && (
              <p className="text-[11px] text-[#66757F]">
                Untuk mengaktifkan kloning suara identitas asli Anda, tambahkan <code className="font-mono text-[#93A2AC]">ELEVENLABS_API_KEY</code> pada panel Settings &gt; Secrets di server. Tanpa kunci tersebut, Anda tetap dapat memakai Mode B (Gemini TTS) dan Mode C (Rekaman Asli).
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
