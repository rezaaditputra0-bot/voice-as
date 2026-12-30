import React, { useRef, useState } from 'react';
import { Play, Pause, RotateCcw, Download, Trash2 } from 'lucide-react';
import type { HistoryEntry } from '../types/studio';
import { triggerDownload } from '../lib/audioEngine';
import { WaveformCanvas } from './WaveformCanvas';

interface HistoryPageProps {
  history: HistoryEntry[];
  onRestoreVersion: (entry: HistoryEntry) => void;
  onDeleteEntry: (id: string) => Promise<void>;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  history,
  onRestoreVersion,
  onDeleteEntry,
}) => {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);

  const stop = () => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; }
    setPlayingId(null);
  };

  const togglePlay = (entry: HistoryEntry) => {
    if (playingId === entry.id) { stop(); return; }
    stop();
    const url = URL.createObjectURL(entry.blob);
    urlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onended = stop;
    audio.play().then(() => setPlayingId(entry.id)).catch(stop);
  };

  return (
    <div className="p-5 sm:p-7 max-w-6xl mx-auto flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF0]">Riwayat Generasi & Versi Audio</h1>
        <p className="text-sm text-[#93A2AC] mt-1">
          Dengarkan, unduh, atau pulihkan versi audio sebelumnya ke adegan episode terkait.
        </p>
      </div>

      {history.length === 0 ? (
        <div className="rounded-xl bg-[#14181B] border border-[#252D33] p-10 text-center">
          <p className="text-sm text-[#93A2AC]">Belum ada riwayat audio.</p>
          <p className="text-xs text-[#66757F] mt-1">
            Setiap kali Anda men-generate atau merekam adegan di Studio Suara, versinya akan tercatat otomatis di sini.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {[...history]
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
            .map((entry) => (
              <article
                key={entry.id}
                className="rounded-xl bg-[#14181B] border border-[#252D33] p-4 flex flex-col gap-3"
              >
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="min-w-0">
                    <div className="text-xs text-[#93A2AC]">
                      <span className="text-emerald-400 font-mono">SC{String(entry.sceneNumber).padStart(2, '0')}</span> · {entry.episodeTitle} · {entry.sceneTitle} · <span className="text-amber-400">{entry.emotion}</span>
                    </div>
                    <p className="text-sm text-[#E6EDF0] mt-1 truncate max-w-2xl">"{entry.textPreview}"</p>
                    <p className="text-[11px] text-[#66757F] font-mono tabular-nums mt-0.5">
                      {entry.provider} · {entry.durationSec.toFixed(1)} dtk · {new Date(entry.createdAt).toLocaleString('id-ID')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onRestoreVersion(entry)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-emerald-300 hover:border-emerald-500/50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Pulihkan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const ext = entry.mimeType.includes('mpeg') ? 'mp3' : entry.mimeType.includes('webm') ? 'webm' : 'wav';
                        triggerDownload(entry.blob, `HIST_SC${String(entry.sceneNumber).padStart(2, '0')}.${ext}`);
                      }}
                      className="p-2 rounded-lg border border-[#252D33] text-[#93A2AC] hover:text-[#E6EDF0]"
                      title="Unduh versi ini"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteEntry(entry.id)}
                      className="p-2 rounded-lg text-[#66757F] hover:text-rose-400 hover:bg-rose-500/10"
                      title="Hapus riwayat"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-3 rounded-lg bg-[#0B0E10] border border-[#252D33] px-3 py-2">
                  <button
                    type="button"
                    onClick={() => togglePlay(entry)}
                    className="w-7 h-7 rounded-md bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 flex items-center justify-center shrink-0"
                  >
                    {playingId === entry.id ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                  </button>
                  <WaveformCanvas peaks={entry.waveform} height={32} />
                </div>
              </article>
            ))}
        </div>
      )}
    </div>
  );
};
