import React, { useEffect, useRef } from 'react';

interface WaveformCanvasProps {
  peaks: number[];
  height?: number;
  progress?: number; // 0..1
  trimStartRatio?: number; // 0..1
  trimEndRatio?: number; // 0..1
  onSeek?: (ratio: number) => void;
  color?: string;
  playedColor?: string;
  emptyLabel?: string;
  className?: string;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  height = 48,
  progress = 0,
  trimStartRatio = 0,
  trimEndRatio = 1,
  onSeek,
  color = '#22D3EE',
  playedColor = '#10B981',
  emptyLabel = 'Belum ada audio',
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(120, Math.floor(rect.width));
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    if (!peaks || peaks.length === 0) {
      // Flat quiet baseline when no real audio exists
      ctx.strokeStyle = '#2A333A';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();
      return;
    }

    const barCount = peaks.length;
    const gap = Math.max(1, width > 300 ? 2 : 1);
    const barW = Math.max(1.5, (width - gap * (barCount - 1)) / barCount);
    const mid = height / 2;

    for (let i = 0; i < barCount; i++) {
      const ratio = i / Math.max(1, barCount - 1);
      const x = i * (barW + gap);
      const amp = Math.max(0.05, Math.min(1, peaks[i]));
      const barH = Math.max(2, amp * (height - 8));
      const inTrim = ratio >= trimStartRatio && ratio <= trimEndRatio;
      const isPlayed = ratio <= progress && progress > 0;

      if (!inTrim) {
        ctx.fillStyle = 'rgba(102, 117, 127, 0.25)';
      } else if (isPlayed) {
        ctx.fillStyle = playedColor;
      } else {
        ctx.fillStyle = color;
      }

      ctx.beginPath();
      const y = mid - barH / 2;
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, barW, barH, 1.5);
      } else {
        ctx.rect(x, y, barW, barH);
      }
      ctx.fill();
    }

    // Playhead line
    if (progress > 0 && progress < 1) {
      const px = progress * width;
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(px - 1, 0, 2, height);
    }

    // Trim markers
    if (trimStartRatio > 0.01) {
      const tx = trimStartRatio * width;
      ctx.fillStyle = 'rgba(14, 17, 19, 0.55)';
      ctx.fillRect(0, 0, tx, height);
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(tx - 1, 0, 2, height);
    }
    if (trimEndRatio < 0.99) {
      const tx = trimEndRatio * width;
      ctx.fillStyle = 'rgba(14, 17, 19, 0.55)';
      ctx.fillRect(tx, 0, width - tx, height);
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(tx - 1, 0, 2, height);
    }
  }, [peaks, height, progress, trimStartRatio, trimEndRatio, color, playedColor]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSeek || peaks.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio);
  };

  return (
    <div className={`relative w-full select-none ${className}`} style={{ height }}>
      <canvas
        ref={canvasRef}
        onClick={handleClick}
        className={`w-full h-full block ${onSeek && peaks.length > 0 ? 'cursor-pointer' : ''}`}
      />
      {(!peaks || peaks.length === 0) && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-[#66757F]">
          {emptyLabel}
        </div>
      )}
    </div>
  );
};
