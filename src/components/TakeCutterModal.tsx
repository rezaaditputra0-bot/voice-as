import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Scissors,
  Download,
  RefreshCw,
  X,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import type { SceneItem, TakeAudioAsset, TakeCutMarker } from '../types/studio';
import { detectTakeCutMarkers, triggerDownload } from '../lib/audioEngine';
import { WaveformCanvas } from './WaveformCanvas';

interface TakeCutterModalProps {
  open: boolean;
  takeAsset: TakeAudioAsset | null;
  scenes: SceneItem[];
  onClose: () => void;
  onApplyCuts: (takeAsset: TakeAudioAsset, cuts: TakeCutMarker[]) => Promise<void>;
}

export const TakeCutterModal: React.FC<TakeCutterModalProps> = ({
  open,
  takeAsset,
  scenes,
  onClose,
  onApplyCuts,
}) => {
  const [cuts, setCuts] = useState<TakeCutMarker[]>([]);
  const [playingRange, setPlayingRange] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [applying, setApplying] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [activeBoundaryIdx, setActiveBoundaryIdx] = useState<number | null>(null);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopAudio = () => {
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
    setPlayingRange(null);
    setProgress(0);
  };

  useEffect(() => {
    if (open && takeAsset) {
      setCuts(takeAsset.cuts.map((c) => ({ ...c })));
      stopAudio();
    }
    return () => {
      stopAudio();
    };
  }, [open, takeAsset]);

  // Dragging boundary line smoothly over waveform
  useEffect(() => {
    if (activeBoundaryIdx === null || !takeAsset) return;
    const handleMove = (ev: PointerEvent) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      const nextSec = ratio * takeAsset.durationSec;

      setCuts((prev) => {
        if (activeBoundaryIdx < 0 || activeBoundaryIdx >= prev.length - 1) return prev;
        const copy = prev.map((c) => ({ ...c }));
        const minSec = copy[activeBoundaryIdx].startSec + 0.2;
        const maxSec = copy[activeBoundaryIdx + 1].endSec - 0.2;
        const clamped = Number(Math.max(minSec, Math.min(maxSec, nextSec)).toFixed(2));
        copy[activeBoundaryIdx].endSec = clamped;
        copy[activeBoundaryIdx + 1].startSec = clamped;
        return copy;
      });
    };
    const handleUp = () => setActiveBoundaryIdx(null);
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [activeBoundaryIdx, takeAsset]);

  const sceneMap = useMemo(() => {
    const map = new Map<string, SceneItem>();
    for (const s of scenes) map.set(s.id, s);
    return map;
  }, [scenes]);

  if (!open || !takeAsset) return null;

  const duration = Math.max(0.01, takeAsset.durationSec);

  const playSegment = (key: string, startSec: number, endSec: number) => {
    if (playingRange === key) {
      stopAudio();
      return;
    }
    stopAudio();
    const url = URL.createObjectURL(takeAsset.blob);
    urlRef.current = url;
    const audio = new Audio(url);
    audioRef.current = audio;

    audio.onloadedmetadata = () => {
      audio.currentTime = Math.max(0, startSec);
      audio.play().catch(() => stopAudio());
    };
    const tick = () => {
      if (!audioRef.current) return;
      setProgress(Math.max(0, Math.min(1, audio.currentTime / duration)));
      if (audio.currentTime >= endSec || audio.ended) {
        stopAudio();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    audio.onplay = () => {
      setPlayingRange(key);
      rafRef.current = requestAnimationFrame(tick);
    };
    audio.onended = () => stopAudio();
  };

  const handleNudgeBoundary = (boundaryIdx: number, deltaSec: number) => {
    setCuts((prev) => {
      if (boundaryIdx < 0 || boundaryIdx >= prev.length - 1) return prev;
      const copy = prev.map((c) => ({ ...c }));
      const minSec = copy[boundaryIdx].startSec + 0.2;
      const maxSec = copy[boundaryIdx + 1].endSec - 0.2;
      const clamped = Number(Math.max(minSec, Math.min(maxSec, copy[boundaryIdx].endSec + deltaSec)).toFixed(2));
      copy[boundaryIdx].endSec = clamped;
      copy[boundaryIdx + 1].startSec = clamped;
      return copy;
    });
  };

  const handleAutoDetect = async () => {
    setDetecting(true);
    try {
      const targetScenes = takeAsset.sceneIds
        .map((id) => sceneMap.get(id))
        .filter((s): s is SceneItem => Boolean(s));
      const res = await detectTakeCutMarkers(takeAsset.blob, targetScenes);
      setCuts(res.cuts);
    } finally {
      setDetecting(false);
    }
  };

  const handleApply = async () => {
    setApplying(true);
    try {
      stopAudio();
      await onApplyCuts(takeAsset, cuts);
      onClose();
    } finally {
      setApplying(false);
    }
  };

  const handleDownloadFull = () => {
    const safeKey = takeAsset.takeKey.replace(/[^a-zA-Z0-9_-]/g, '');
    triggerDownload(takeAsset.blob, `SAIN_${safeKey}_UTUH.wav`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Atur Potongan Take"
    >
      <div className="w-full max-w-3xl max-h-[90vh] rounded-xl bg-[#14181B] border border-[#2A333A] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#252D33] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-[#E6EDF0] flex items-center gap-2">
              <Scissors className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="truncate">Atur Potongan · {takeAsset.label}</span>
            </h3>
            <p className="text-xs text-[#93A2AC] mt-0.5">
              Geser garis batas cyan pada waveform untuk menyempurnakan jeda antar adegan (0 panggilan API tambahan).
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopAudio();
              onClose();
            }}
            className="p-1.5 rounded-lg text-[#93A2AC] hover:text-[#E6EDF0]"
            aria-label="Tutup pengatur potongan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex flex-col gap-4">
          {/* Combined Waveform + Draggable Cut Boundaries */}
          <div className="rounded-lg bg-[#0B0E10] border border-[#252D33] p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => playSegment('FULL', 0, takeAsset.durationSec)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                >
                  {playingRange === 'FULL' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {playingRange === 'FULL' ? 'Jeda Take' : 'Putar Utuh'}
                </button>
                <span className="font-mono tabular-nums text-xs text-[#93A2AC]">
                  {takeAsset.durationSec.toFixed(2)} dtk · {cuts.length} adegan
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={detecting}
                  onClick={handleAutoDetect}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg bg-[#1A2024] border border-[#323D45] text-[#CBD5DB] hover:border-cyan-500/50 disabled:opacity-40"
                >
                  {detecting ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3 text-cyan-400" />}
                  Deteksi Jeda Ulang
                </button>
                <button
                  type="button"
                  onClick={handleDownloadFull}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg bg-[#1A2024] border border-[#323D45] text-[#CBD5DB] hover:border-emerald-500/50"
                >
                  <Download className="w-3 h-3 text-emerald-400" />
                  WAV Utuh
                </button>
              </div>
            </div>

            <div
              ref={trackRef}
              className="relative rounded-md bg-[#0E1113] border border-[#1E252A] px-0.5 py-1 select-none touch-none"
            >
              <WaveformCanvas peaks={takeAsset.waveform} height={72} progress={progress} />

              {/* Cut Boundary Lines */}
              {cuts.slice(0, -1).map((cut, idx) => {
                const leftPct = Math.max(0, Math.min(100, (cut.endSec / duration) * 100));
                return (
                  <div
                    key={`${cut.sceneId}-b`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setActiveBoundaryIdx(idx);
                    }}
                    style={{ left: `${leftPct}%` }}
                    title={`Geser batas potong Adegan ${idx + 1} / ${idx + 2} (${cut.endSec.toFixed(2)} dtk)`}
                    className="absolute top-0 bottom-0 -translate-x-1/2 w-4 cursor-ew-resize flex items-center justify-center group z-10"
                  >
                    <div className="w-0.5 h-full bg-amber-400 group-hover:bg-cyan-300 shadow-[0_0_6px_rgba(251,191,36,0.6)]" />
                    <span className="absolute -top-1.5 w-3.5 h-3.5 rounded-full bg-amber-400 group-hover:bg-cyan-300 border-2 border-[#0E1113]" />
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-[#66757F]">
              Pemotongan otomatis memakai deteksi energi jeda suara lokal (bukan pemetaan kata berbasis AI). Periksa setiap klip jika ada jeda yang terlalu rapat.
            </p>
          </div>

          {/* Per-scene cut segments */}
          <div className="flex flex-col gap-2">
            {cuts.map((cut, idx) => {
              const sc = sceneMap.get(cut.sceneId);
              const segDur = Math.max(0, cut.endSec - cut.startSec);
              const isPlaying = playingRange === cut.sceneId;
              return (
                <div
                  key={cut.sceneId}
                  className="rounded-lg bg-[#0E1113] border border-[#252D33] px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => playSegment(cut.sceneId, cut.startSec, cut.endSec)}
                      className="w-7 h-7 rounded-md bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 flex items-center justify-center shrink-0 mt-0.5"
                      aria-label={`Putar potongan adegan ${sc?.number ?? idx + 1}`}
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-emerald-400">
                          {sc ? String(sc.number).padStart(2, '0') : idx + 1}
                        </span>
                        <span className="font-medium text-[#E6EDF0] truncate">{sc?.title || `Adegan ${idx + 1}`}</span>
                      </div>
                      <p className="text-[11px] text-[#93A2AC] line-clamp-1 mt-0.5">{sc?.text || '-'}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums shrink-0">
                    <span className="text-[#CBD5DB]">
                      {cut.startSec.toFixed(2)}s – {cut.endSec.toFixed(2)}s ({segDur.toFixed(2)}s)
                    </span>
                    {idx < cuts.length - 1 && (
                      <div className="inline-flex items-center gap-1 ml-1">
                        <button
                          type="button"
                          onClick={() => handleNudgeBoundary(idx, -0.15)}
                          className="px-1.5 py-0.5 rounded bg-[#1A2024] border border-[#323D45] text-[#CBD5DB] hover:border-amber-400/60"
                          title="Geser akhir klip 0,15 detik lebih awal"
                        >
                          -0.15s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleNudgeBoundary(idx, 0.15)}
                          className="px-1.5 py-0.5 rounded bg-[#1A2024] border border-[#323D45] text-[#CBD5DB] hover:border-amber-400/60"
                          title="Geser akhir klip 0,15 detik lebih lambat"
                        >
                          +0.15s
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#252D33] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              stopAudio();
              onClose();
            }}
            className="px-3.5 py-2 text-xs rounded-lg border border-[#323D45] text-[#CBD5DB] hover:bg-[#1E252A]"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={applying}
            onClick={handleApply}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-40"
          >
            {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
            Terapkan ke Adegan
          </button>
        </div>
      </div>
    </div>
  );
};
