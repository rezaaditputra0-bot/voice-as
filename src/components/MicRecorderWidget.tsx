import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, AlertCircle } from 'lucide-react';
import { formatTimecode } from '../data/defaults';

interface MicRecorderWidgetProps {
  onRecorded: (blob: Blob, durationSec: number, mimeType: string) => void | Promise<void>;
  compact?: boolean;
  label?: string;
}

export const MicRecorderWidget: React.FC<MicRecorderWidgetProps> = ({
  onRecorded,
  compact = false,
  label = 'Rekam Mikrofon',
}) => {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [level, setLevel] = useState(0); // 0..1
  const [error, setError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const startTimeRef = useRef<number>(0);

  const cleanup = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setLevel(0);
  };

  useEffect(() => cleanup, []);

  const pickMimeType = (): string => {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
    ];
    for (const mime of candidates) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    }
    return '';
  };

  const startRecording = async () => {
    setError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setError('Browser ini tidak mendukung akses mikrofon.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: false, // Keep raw voice natural for cloning/analysis
          autoGainControl: false,
        },
      });
      streamRef.current = stream;

      // Live level meter via Web Audio API AnalyserNode
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArr = new Uint8Array(analyser.frequencyBinCount);

      const updateLevel = () => {
        analyser.getByteTimeDomainData(dataArr);
        let sum = 0;
        for (let i = 0; i < dataArr.length; i++) {
          const v = (dataArr[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / dataArr.length);
        setLevel(Math.min(1, rms * 3.5));
        rafRef.current = requestAnimationFrame(updateLevel);
      };
      rafRef.current = requestAnimationFrame(updateLevel);

      const mimeType = pickMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        const dur = Math.max(0.1, (Date.now() - startTimeRef.current) / 1000);
        cleanup();
        setIsRecording(false);
        setElapsedSec(0);
        if (blob.size > 0) {
          await onRecorded(blob, dur, finalMime);
        }
      };

      startTimeRef.current = Date.now();
      setElapsedSec(0);
      setIsRecording(true);
      recorder.start(100);

      timerRef.current = window.setInterval(() => {
        setElapsedSec((Date.now() - startTimeRef.current) / 1000);
      }, 100);
    } catch (err) {
      cleanup();
      const msg = err instanceof Error ? err.message : 'Izin mikrofon ditolak.';
      setError(`Gagal mengakses mikrofon: ${msg}`);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanup();
      setIsRecording(false);
    }
  };

  const meterBars = 18;
  const activeBars = Math.round(level * meterBars);

  if (compact) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          {!isRecording ? (
            <button
              type="button"
              onClick={startRecording}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-[#E6EDF0] hover:border-emerald-500/60 hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0"
            >
              <Mic className="w-3.5 h-3.5 text-emerald-400" />
              {label}
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-500/20 border border-rose-500/60 text-rose-200 hover:bg-rose-500/30 transition-colors whitespace-nowrap shrink-0"
            >
              <Square className="w-3 h-3 fill-current" />
              Berhenti · <span className="font-mono tabular-nums">{formatTimecode(elapsedSec)}</span>
            </button>
          )}
          {isRecording && (
            <div className="flex items-center gap-0.5 h-5" aria-label="Level mikrofon">
              {Array.from({ length: 12 }).map((_, i) => {
                const on = i < Math.round(level * 12);
                const color = i >= 10 ? 'bg-rose-500' : i >= 7 ? 'bg-amber-400' : 'bg-emerald-400';
                return (
                  <span
                    key={i}
                    className={`w-1 rounded-sm transition-all duration-75 ${on ? color : 'bg-[#252D33]'}`}
                    style={{ height: `${Math.min(18, 6 + i)}px` }}
                  />
                );
              })}
            </div>
          )}
        </div>
        {error && (
          <p className="text-[11px] text-rose-300 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h4 className="text-sm font-semibold text-[#E6EDF0]">{label}</h4>
          <p className="text-xs text-[#93A2AC] mt-0.5">
            Rekam langsung dengan kualitas asli tanpa pemrosesan otomatis berlebih.
          </p>
        </div>
        <div className="font-mono tabular-nums text-lg font-medium text-[#E6EDF0]">
          {formatTimecode(elapsedSec)}
        </div>
      </div>

      {/* Live level meter */}
      <div className="h-9 rounded-lg bg-[#0E1113] border border-[#252D33] px-3 flex items-center gap-1">
        {Array.from({ length: meterBars }).map((_, i) => {
          const isActive = isRecording && i < activeBars;
          const color = i >= 15 ? 'bg-rose-500' : i >= 11 ? 'bg-amber-400' : 'bg-emerald-400';
          return (
            <div
              key={i}
              className={`flex-1 h-4 rounded-xs transition-colors duration-75 ${isActive ? color : 'bg-[#1D2429]'}`}
            />
          );
        })}
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="text-[11px] text-[#66757F]">
          {isRecording
            ? 'Merekam audio aktif... jaga jarak stabil 15–20 cm dari mikrofon.'
            : 'Pastikan berada di ruangan sunyi dan hindari clipping (indikator merah).'}
        </span>
        {!isRecording ? (
          <button
            type="button"
            onClick={startRecording}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0"
          >
            <Mic className="w-4 h-4" />
            Mulai Rekam
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRecording}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-rose-500 text-white hover:bg-rose-400 transition-colors whitespace-nowrap shrink-0"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            Selesai & Simpan
          </button>
        )}
      </div>

      {error && (
        <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};
