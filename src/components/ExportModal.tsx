import React, { useMemo, useState } from 'react';
import {
  Download,
  FileAudio,
  FileJson,
  FileText,
  FolderArchive,
  Loader2,
  X,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import type { EpisodeProject } from '../types/studio';
import {
  encodeMp3Mono,
  encodeWavMono16,
  exportEpisodeZip,
  generateSrtString,
  renderFullEpisodeAudio,
  renderSceneAudio,
  triggerDownload,
} from '../lib/audioEngine';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  episode: EpisodeProject;
  onUpdateExportSettings: (patch: Partial<EpisodeProject['exportSettings']>) => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  episode,
  onUpdateExportSettings,
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const audioScenes = useMemo(
    () => episode.scenes.filter((s) => Boolean(s.audio?.blob)),
    [episode.scenes]
  );

  const epTag = `SAIN_EP${episode.episodeNumber.padStart(3, '0')}`;
  const settings = episode.exportSettings;

  if (!open) return null;

  const runTask = async (id: string, fn: () => Promise<string>) => {
    setBusy(id);
    setFeedback(null);
    try {
      const msg = await fn();
      setFeedback({ type: 'ok', text: msg });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengekspor file.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleExportFull = () =>
    runTask('full', async () => {
      const res = await renderFullEpisodeAudio(episode, settings);
      triggerDownload(res.blob, res.filename);
      return `Berhasil mengekspor ${res.filename} (${res.renderedScenes} adegan, ${res.durationSec.toFixed(1)} dtk).`;
    });

  const handleExportZip = () =>
    runTask('zip', async () => {
      const res = await exportEpisodeZip(episode, settings);
      triggerDownload(res.blob, res.filename);
      return `Berhasil mengunduh arsip lengkap ${res.filename}.`;
    });

  const handleExportSrt = () =>
    runTask('srt', async () => {
      const srt = generateSrtString(episode);
      const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
      const filename = `${epTag}_SUBTITLE.srt`;
      triggerDownload(blob, filename);
      return `Subtitle ${filename} berhasil diunduh.`;
    });

  const handleExportJson = () =>
    runTask('json', async () => {
      const serializable = {
        ...episode,
        scenes: episode.scenes.map(({ audio: _a, history: _h, ...rest }) => rest),
      };
      const blob = new Blob([JSON.stringify(serializable, null, 2)], { type: 'application/json' });
      const filename = `${epTag}_PROJECT.json`;
      triggerDownload(blob, filename);
      return `Data proyek ${filename} berhasil diunduh.`;
    });

  const handleExportSingleScene = (sceneId: string) =>
    runTask(`sc-${sceneId}`, async () => {
      const scene = episode.scenes.find((s) => s.id === sceneId);
      if (!scene || !scene.audio?.blob) throw new Error('Audio adegan belum tersedia.');
      const rendered = await renderSceneAudio(scene, settings.sampleRate, {
        normalize: settings.normalize,
        peakLimit: settings.peakLimit,
      });
      if (!rendered) throw new Error('Gagal memproses audio adegan.');
      const blob = settings.format === 'mp3'
        ? encodeMp3Mono(rendered.samples, settings.sampleRate, 128)
        : encodeWavMono16(rendered.samples, settings.sampleRate);
      const filename = `${epTag}_SC${String(scene.number).padStart(2, '0')}.${settings.format}`;
      triggerDownload(blob, filename);
      return `Berhasil mengekspor ${filename}.`;
    });

  const handleExportOriginal = (sceneId: string) => {
    const scene = episode.scenes.find((s) => s.id === sceneId);
    if (!scene?.audio?.blob) return;
    const ext = scene.audio.mimeType.includes('mpeg') ? 'mp3' : scene.audio.mimeType.includes('webm') ? 'webm' : 'wav';
    const filename = `${epTag}_SC${String(scene.number).padStart(2, '0')}_ORIGINAL.${ext}`;
    triggerDownload(scene.audio.blob, filename);
    setFeedback({ type: 'ok', text: `Audio asli ${filename} diunduh.` });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-label="Ekspor Audio Episode">
      <div className="w-full max-w-2xl rounded-xl bg-[#14181B] border border-[#2A333A] max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#252D33] flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#E6EDF0]">Ekspor Audio & Proyek</h3>
            <p className="text-xs text-[#93A2AC] mt-0.5">
              {episode.series} · EP {episode.episodeNumber} · {audioScenes.length}/{episode.scenes.length} adegan memiliki audio
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#93A2AC] hover:text-[#E6EDF0] hover:bg-[#1F262B] transition-colors"
            aria-label="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-5">
          {/* Format & Sample Rate */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <label className="text-xs font-medium text-[#93A2AC]">Format Audio</label>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0E1113] border border-[#252D33]">
                <button
                  type="button"
                  onClick={() => onUpdateExportSettings({ format: 'wav' })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    settings.format === 'wav' ? 'bg-emerald-500 text-[#07130E]' : 'text-[#93A2AC] hover:text-[#E6EDF0]'
                  }`}
                >
                  WAV PCM 16-bit
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateExportSettings({ format: 'mp3' })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    settings.format === 'mp3' ? 'bg-emerald-500 text-[#07130E]' : 'text-[#93A2AC] hover:text-[#E6EDF0]'
                  }`}
                >
                  MP3 128 kbps
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-medium text-[#93A2AC]">Sample Rate (Mono)</label>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#0E1113] border border-[#252D33]">
                {([24000, 44100, 48000] as const).map((sr) => (
                  <button
                    key={sr}
                    type="button"
                    onClick={() => onUpdateExportSettings({ sampleRate: sr })}
                    className={`px-2 py-1.5 text-xs font-mono tabular-nums rounded-md transition-colors ${
                      settings.sampleRate === sr ? 'bg-[#1F272D] text-emerald-300 border border-emerald-500/40' : 'text-[#93A2AC] hover:text-[#E6EDF0]'
                    }`}
                  >
                    {sr / 1000} kHz
                  </button>
                ))}
              </div>
            </div>
          </div>

          <p className="text-[11px] text-[#66757F]">
            Catatan teknis: Default ekspor adalah WAV 48 kHz Mono 16-bit PCM. Menaikkan sample rate (upsampling) dari sumber 24 kHz ke 48 kHz memudahkan sinkronisasi video editor, tetapi tidak meningkatkan detail kualitas asli sumber.
          </p>

          {/* Mastering Options */}
          <div className="flex flex-wrap gap-5 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF0] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.normalize}
                onChange={(e) => onUpdateExportSettings({ normalize: e.target.checked })}
                className="accent-emerald-500 w-4 h-4 rounded"
              />
              Normalisasi kekerasan suara (-1.5 dBFS)
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-[#E6EDF0] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.peakLimit}
                onChange={(e) => onUpdateExportSettings({ peakLimit: e.target.checked })}
                className="accent-emerald-500 w-4 h-4 rounded"
              />
              Peak limiter (mencegah clipping)
            </label>
          </div>

          {/* Primary Export Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#252D33]">
            <button
              type="button"
              disabled={busy !== null || audioScenes.length === 0}
              onClick={handleExportFull}
              className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {busy === 'full' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileAudio className="w-4 h-4" />}
              Unduh Episode Penuh ({epTag}_FULL.{settings.format})
            </button>
            <button
              type="button"
              disabled={busy !== null || audioScenes.length === 0}
              onClick={handleExportZip}
              className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#1F272D] border border-[#323D45] text-[#E6EDF0] hover:border-emerald-500/50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {busy === 'zip' ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderArchive className="w-4 h-4 text-cyan-400" />}
              Unduh Paket ZIP (Semua Adegan + SRT)
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleExportSrt}
              className="flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] hover:bg-[#1A2024] transition-colors"
            >
              <FileText className="w-4 h-4 text-amber-400" />
              Unduh Subtitle SRT ({epTag}_SUBTITLE.srt)
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleExportJson}
              className="flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] hover:bg-[#1A2024] transition-colors"
            >
              <FileJson className="w-4 h-4 text-[#93A2AC]" />
              Unduh Data Proyek JSON
            </button>
          </div>

          {/* Individual Scenes */}
          <div className="flex flex-col gap-2 pt-2 border-t border-[#252D33]">
            <h4 className="text-xs font-semibold text-[#93A2AC]">Ekspor Per Adegan</h4>
            {audioScenes.length === 0 ? (
              <p className="text-xs text-[#66757F] py-3">
                Belum ada adegan yang memiliki audio untuk diekspor secara terpisah.
              </p>
            ) : (
              <div className="divide-y divide-[#252D33] border border-[#252D33] rounded-lg overflow-hidden">
                {audioScenes.map((sc) => (
                  <div key={sc.id} className="px-3 py-2 flex items-center justify-between gap-3 bg-[#0E1113]">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#E6EDF0] truncate">
                        {epTag}_SC{String(sc.number).padStart(2, '0')} · {sc.title}
                      </p>
                      <p className="text-[11px] text-[#66757F] font-mono tabular-nums">
                        {sc.audio!.durationSec.toFixed(1)} dtk · {sc.audio!.provider}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleExportOriginal(sc.id)}
                        className="px-2.5 py-1 text-[11px] rounded-md border border-[#2A333A] text-[#93A2AC] hover:text-[#E6EDF0] hover:bg-[#1A2024] transition-colors whitespace-nowrap"
                      >
                        Asli
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => handleExportSingleScene(sc.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#1A2024] border border-[#323D45] text-emerald-300 hover:bg-[#222A30] disabled:opacity-40 transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3 h-3" />
                        {settings.format.toUpperCase()}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`rounded-lg px-3 py-2 text-xs flex items-center gap-2 border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              }`}
            >
              {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{feedback.text}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
