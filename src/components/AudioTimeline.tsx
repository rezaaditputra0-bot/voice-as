import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  ZoomIn,
  ZoomOut,
  Download,
  Wand2,
  AlertTriangle,
} from 'lucide-react';
import type { EpisodeProject, SceneItem } from '../types/studio';
import { computeEpisodeTimings } from '../lib/audioEngine';
import { formatTimecode } from '../data/defaults';

interface AudioTimelineProps {
  episode: EpisodeProject;
  selectedSceneId: string | null;
  onSelectScene: (sceneId: string) => void;
  onUpdateScene: (sceneId: string, patch: Partial<SceneItem>) => void;
  onAutoFitDuration: () => { warning?: string; applied: string };
  onOpenExport: () => void;
}

export const AudioTimeline: React.FC<AudioTimelineProps> = ({
  episode,
  selectedSceneId,
  onSelectScene,
  onUpdateScene,
  onAutoFitDuration,
  onOpenExport,
}) => {
  const [zoom, setZoom] = useState(1); // 1x..3x
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [fitNote, setFitNote] = useState<{ text: string; warn?: boolean } | null>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const pauseTimerRef = useRef<number | null>(null);
  const stopFlagRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const summary = useMemo(() => computeEpisodeTimings(episode), [episode]);
  const totalSec = Math.max(summary.totalDurationSec, episode.targetDurationSec, 1);
  const remainingSec = Number((episode.targetDurationSec - (summary.hasAnyAudio ? summary.totalActualAudioSec : summary.totalEstimatedSec)).toFixed(1));
  const selectedScene = episode.scenes.find((s) => s.id === selectedSceneId) || null;

  const stopPlayback = () => {
    stopFlagRef.current = true;
    if (pauseTimerRef.current) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.src = '';
      audioElRef.current = null;
    }
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setIsPlaying(false);
  };

  useEffect(() => stopPlayback, []);

  const playFromTime = async (startTime: number) => {
    stopPlayback();
    stopFlagRef.current = false;
    setIsPlaying(true);

    const sequence = summary.timings.map((t, idx) => ({
      timing: t,
      scene: episode.scenes[idx],
    }));

    const startIdx = Math.max(
      0,
      sequence.findIndex((item) => item.timing.endSec > startTime)
    );

    const hasPlayableAudio = sequence.slice(startIdx).some((item) => Boolean(item.scene.audio?.blob));
    if (!hasPlayableAudio) {
      setIsPlaying(false);
      setFitNote({ text: 'Belum ada audio yang di-generate atau direkam untuk diputar.', warn: true });
      return;
    }

    for (let i = startIdx; i < sequence.length; i++) {
      if (stopFlagRef.current) break;
      const { scene, timing } = sequence[i];
      onSelectScene(scene.id);

      // Pause before scene
      if (scene.pauseBefore > 0 && i !== startIdx) {
        const pStart = performance.now();
        await new Promise<void>((resolve) => {
          const tick = () => {
            if (stopFlagRef.current) { resolve(); return; }
            const elapsed = (performance.now() - pStart) / 1000;
            setPlayheadSec(Math.min(timing.startSec, timing.startSec - scene.pauseBefore + elapsed));
            if (elapsed >= scene.pauseBefore) { resolve(); return; }
            pauseTimerRef.current = window.setTimeout(tick, 50);
          };
          tick();
        });
      }
      if (stopFlagRef.current) break;

      if (!scene.audio?.blob) {
        // Skip silent ungenerated scene gently
        setPlayheadSec(timing.endSec);
        continue;
      }

      const url = URL.createObjectURL(scene.audio.blob);
      blobUrlRef.current = url;
      const audio = new Audio(url);
      audio.volume = Math.max(0, Math.min(1, scene.volume));
      audio.preservesPitch = true;
      audio.playbackRate = scene.audio.provider === 'recording'
        ? Math.max(0.75, Math.min(1.5, scene.speed))
        : 1.0;
      audioElRef.current = audio;

      const trimStart = Math.max(0, scene.trimStart);
      const trimEnd = scene.trimEnd > trimStart ? Math.min(scene.trimEnd, scene.audio.durationSec) : scene.audio.durationSec;

      await new Promise<void>((resolve) => {
        audio.onloadedmetadata = () => {
          audio.currentTime = i === startIdx && startTime > timing.startSec
            ? Math.min(trimEnd - 0.05, trimStart + (startTime - timing.startSec))
            : trimStart;
          audio.play().catch(() => resolve());
        };

        const sync = () => {
          if (stopFlagRef.current || !audioElRef.current) { resolve(); return; }
          const localTime = audio.currentTime - trimStart;
          setPlayheadSec(timing.startSec + Math.max(0, localTime));
          if (audio.currentTime >= trimEnd || audio.ended) {
            audio.pause();
            resolve();
            return;
          }
          rafRef.current = requestAnimationFrame(sync);
        };
        audio.onplay = () => { rafRef.current = requestAnimationFrame(sync); };
        audio.onended = () => resolve();
        audio.onerror = () => resolve();
      });

      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }

      // Pause after scene
      if (!stopFlagRef.current && scene.pauseAfter > 0) {
        const pStart = performance.now();
        await new Promise<void>((resolve) => {
          const tick = () => {
            if (stopFlagRef.current) { resolve(); return; }
            const elapsed = (performance.now() - pStart) / 1000;
            setPlayheadSec(timing.endSec + Math.min(scene.pauseAfter, elapsed));
            if (elapsed >= scene.pauseAfter) { resolve(); return; }
            pauseTimerRef.current = window.setTimeout(tick, 50);
          };
          tick();
        });
      }
    }

    if (!stopFlagRef.current) {
      setPlayheadSec(0);
    }
    setIsPlaying(false);
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopPlayback();
    } else {
      playFromTime(playheadSec >= summary.totalDurationSec - 0.1 ? 0 : playheadSec);
    }
  };

  const handleSeekClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const sec = ratio * totalSec;
    setPlayheadSec(sec);
    if (isPlaying) playFromTime(sec);
  };

  const handleAutoFit = () => {
    const res = onAutoFitDuration();
    setFitNote({ text: res.warning || res.applied, warn: Boolean(res.warning) });
  };

  return (
    <footer className="border-t border-[#252D33] bg-[#111518] px-4 py-2.5 flex flex-col gap-2 shrink-0">
      {/* Transport + Duration Row */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="w-8 h-8 rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 flex items-center justify-center transition-colors shrink-0"
            aria-label={isPlaying ? 'Jeda' : 'Putar semua adegan'}
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={() => { stopPlayback(); setPlayheadSec(0); }}
            className="w-8 h-8 rounded-lg bg-[#1A2024] border border-[#2A333A] text-[#E6EDF0] hover:bg-[#222A30] flex items-center justify-center transition-colors shrink-0"
            aria-label="Hentikan"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>
          <span className="font-mono tabular-nums text-xs text-[#E6EDF0] pl-1 whitespace-nowrap">
            {formatTimecode(playheadSec)} <span className="text-[#66757F]">/ {formatTimecode(summary.totalDurationSec)}</span>
          </span>
        </div>

        {/* Duration Metrics */}
        <div className="flex items-center gap-4 text-[11px] flex-wrap">
          <span className="text-[#93A2AC]">
            Target <strong className="font-mono tabular-nums text-[#E6EDF0] font-medium ml-1">{episode.targetDurationSec}s</strong>
          </span>
          <span className="text-[#93A2AC]">
            Estimasi <strong className="font-mono tabular-nums text-[#E6EDF0] font-medium ml-1">{summary.totalEstimatedSec.toFixed(1)}s</strong>
          </span>
          <span className="text-[#93A2AC]">
            Aktual <strong className="font-mono tabular-nums text-cyan-300 font-medium ml-1">{summary.totalActualAudioSec.toFixed(1)}s</strong>
          </span>
          <span className="text-[#93A2AC]">
            Sisa{' '}
            <strong
              className={`font-mono tabular-nums font-medium ml-1 ${
                remainingSec < 0 ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {remainingSec >= 0 ? `+${remainingSec.toFixed(1)}s` : `${remainingSec.toFixed(1)}s`}
            </strong>
          </span>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleAutoFit}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg bg-[#1A2024] border border-[#2A333A] text-amber-300 hover:border-amber-500/40 transition-colors whitespace-nowrap shrink-0"
            title="Sesuaikan jeda & kecepatan secara wajar tanpa menghapus kata"
          >
            <Wand2 className="w-3 h-3" />
            Auto Fit
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
            className="p-1.5 rounded-lg bg-[#1A2024] border border-[#252D33] text-[#93A2AC] hover:text-[#E6EDF0]"
            aria-label="Perkecil timeline"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
            className="p-1.5 rounded-lg bg-[#1A2024] border border-[#252D33] text-[#93A2AC] hover:text-[#E6EDF0]"
            aria-label="Perbesar timeline"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenExport}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 ml-1"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor
          </button>
        </div>
      </div>

      {fitNote && (
        <div
          className={`text-[11px] flex items-center gap-1.5 ${
            fitNote.warn ? 'text-amber-300' : 'text-emerald-300'
          }`}
        >
          {fitNote.warn && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
          <span>{fitNote.text}</span>
          <button
            type="button"
            onClick={() => setFitNote(null)}
            className="ml-2 underline text-[#66757F] hover:text-[#E6EDF0]"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Visual Waveform Track */}
      <div className="overflow-x-auto pb-1">
        <div
          ref={trackRef}
          onClick={handleSeekClick}
          className="relative h-14 rounded-lg bg-[#0B0E10] border border-[#252D33] cursor-pointer overflow-hidden"
          style={{ width: `${Math.max(100, zoom * 100)}%`, minWidth: '100%' }}
        >
          {/* Target Duration Marker */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 border-r border-dashed border-amber-500/60 z-10"
            style={{ left: `${Math.min(100, (episode.targetDurationSec / totalSec) * 100)}%` }}
            title={`Target: ${episode.targetDurationSec}s`}
          />

          {/* Scene Blocks with real waveform peaks */}
          {summary.timings.map((t, idx) => {
            const sc = episode.scenes[idx];
            const leftPct = (t.startSec / totalSec) * 100;
            const widthPct = Math.max(0.8, ((t.endSec - t.startSec) / totalSec) * 100);
            const isSelected = sc.id === selectedSceneId;
            const hasAudio = Boolean(sc.audio?.waveform && sc.audio.waveform.length > 0);
            return (
              <div
                key={sc.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectScene(sc.id);
                  setPlayheadSec(t.startSec);
                }}
                title={`SC ${String(sc.number).padStart(2, '0')} · ${sc.title} (${t.startSec.toFixed(1)}s - ${t.endSec.toFixed(1)}s)`}
                className={`absolute top-1 bottom-1 rounded-md border overflow-hidden transition-colors flex flex-col justify-between ${
                  isSelected
                    ? 'border-emerald-400 bg-emerald-500/12'
                    : hasAudio
                      ? 'border-cyan-500/40 bg-cyan-500/8 hover:border-cyan-400/70'
                      : 'border-[#2B343B] bg-[#151A1E] hover:border-[#3B4750]'
                }`}
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
              >
                <span className="px-1.5 pt-0.5 text-[9px] font-mono text-[#E6EDF0]/85 truncate leading-tight z-10">
                  {String(sc.number).padStart(2, '0')} {sc.title}
                </span>
                {hasAudio ? (
                  <div className="flex items-end gap-[1px] px-1 pb-1 h-7">
                    {sc.audio!.waveform.slice(0, Math.max(8, Math.min(48, Math.floor(widthPct * 1.4)))).map((p, pi) => (
                      <div
                        key={pi}
                        className={`flex-1 rounded-[1px] ${isSelected ? 'bg-emerald-400/85' : 'bg-cyan-400/80'}`}
                        style={{ height: `${Math.max(12, Math.round(p * 100))}%` }}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="px-1.5 pb-1 text-[9px] text-[#66757F] truncate">Belum ada audio</div>
                )}
              </div>
            );
          })}

          {/* Playhead */}
          <div
            className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-amber-400 z-20"
            style={{ left: `${Math.min(100, (playheadSec / totalSec) * 100)}%` }}
          />
        </div>
      </div>

      {/* Selected Scene Quick Clip Controls */}
      {selectedScene && (
        <div className="flex items-center gap-4 text-[11px] text-[#93A2AC] flex-wrap pt-0.5">
          <span className="text-[#E6EDF0] font-medium whitespace-nowrap">
            SC {String(selectedScene.number).padStart(2, '0')} · {selectedScene.title}
          </span>
          <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
            Vol
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={selectedScene.volume}
              onChange={(e) => onUpdateScene(selectedScene.id, { volume: Number(e.target.value) })}
              className="studio-slider w-16"
            />
            <span className="font-mono tabular-nums w-8">{Math.round(selectedScene.volume * 100)}%</span>
          </label>
          <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
            Jeda Awal
            <input
              type="number"
              min={0}
              max={3}
              step={0.1}
              value={selectedScene.pauseBefore}
              onChange={(e) => onUpdateScene(selectedScene.id, { pauseBefore: Math.max(0, Math.min(3, Number(e.target.value) || 0)) })}
              className="w-12 px-1.5 py-0.5 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-[#E6EDF0]"
            />
            s
          </label>
          <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
            Jeda Akhir
            <input
              type="number"
              min={0}
              max={3}
              step={0.1}
              value={selectedScene.pauseAfter}
              onChange={(e) => onUpdateScene(selectedScene.id, { pauseAfter: Math.max(0, Math.min(3, Number(e.target.value) || 0)) })}
              className="w-12 px-1.5 py-0.5 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-[#E6EDF0]"
            />
            s
          </label>
          <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
            Fade In/Out
            <input
              type="number"
              min={0}
              max={1}
              step={0.02}
              value={selectedScene.fadeIn}
              onChange={(e) => onUpdateScene(selectedScene.id, { fadeIn: Math.max(0, Math.min(1, Number(e.target.value) || 0)) })}
              className="w-12 px-1.5 py-0.5 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-[#E6EDF0]"
            />
            /
            <input
              type="number"
              min={0}
              max={1}
              step={0.02}
              value={selectedScene.fadeOut}
              onChange={(e) => onUpdateScene(selectedScene.id, { fadeOut: Math.max(0, Math.min(1, Number(e.target.value) || 0)) })}
              className="w-12 px-1.5 py-0.5 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-[#E6EDF0]"
            />
            s
          </label>
          {selectedScene.audio && (
            <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
              Trim
              <input
                type="number"
                min={0}
                max={Math.max(0, selectedScene.audio.durationSec - 0.1)}
                step={0.1}
                value={selectedScene.trimStart}
                onChange={(e) => onUpdateScene(selectedScene.id, { trimStart: Math.max(0, Number(e.target.value) || 0) })}
                className="w-12 px-1.5 py-0.5 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-[#E6EDF0]"
              />
              –
              <input
                type="number"
                min={0}
                max={selectedScene.audio.durationSec}
                step={0.1}
                value={selectedScene.trimEnd || Number(selectedScene.audio.durationSec.toFixed(1))}
                onChange={(e) => onUpdateScene(selectedScene.id, { trimEnd: Math.max(0, Math.min(selectedScene.audio!.durationSec, Number(e.target.value) || 0)) })}
                className="w-12 px-1.5 py-0.5 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-[#E6EDF0]"
              />
              s
            </label>
          )}
        </div>
      )}
    </footer>
  );
};
