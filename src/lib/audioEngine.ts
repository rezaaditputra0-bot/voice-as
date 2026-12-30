import JSZip from 'jszip';
import { Mp3Encoder } from '@breezystack/lamejs';
import type { EpisodeProject, MeasuredAudioStats, SceneItem } from '../types/studio';
import { estimateNarrationSeconds, formatSrtTime } from '../data/defaults';

let sharedAudioCtx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export async function base64ToBlob(base64: string, mimeType: string): Promise<Blob> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function decodeBlobToBuffer(blob: Blob): Promise<AudioBuffer> {
  const ctx = getAudioContext();
  const arrayBuffer = await blob.arrayBuffer();
  return await ctx.decodeAudioData(arrayBuffer.slice(0));
}

export function extractWaveformPeaks(buffer: AudioBuffer, bars = 120): number[] {
  const ch0 = buffer.getChannelData(0);
  const totalSamples = ch0.length;
  if (totalSamples === 0) return [];
  const step = Math.max(1, Math.floor(totalSamples / bars));
  const peaks: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < bars; i++) {
    const start = i * step;
    const end = Math.min(totalSamples, start + step);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(ch0[j]);
      if (abs > peak) peak = abs;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  // Keep relative dynamics visible while normalizing so quiet speech is legible
  const scale = maxPeak < 0.15 ? 1 / maxPeak * 0.85 : 1 / maxPeak;
  return peaks.map((p) => Number(Math.min(1, p * scale).toFixed(3)));
}

function linearToDb(value: number): number {
  if (value <= 0.00001) return -96;
  return Number((20 * Math.log10(value)).toFixed(1));
}

function estimatePitchHzAutocorr(samples: Float32Array, sampleRate: number): number {
  const minLag = Math.floor(sampleRate / 350); // ~350 Hz upper male/young adult range
  const maxLag = Math.floor(sampleRate / 70);  // ~70 Hz lower range
  if (samples.length < maxLag * 2) return 0;

  let energy = 0;
  for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
  if (energy / samples.length < 0.0004) return 0; // silence frame

  let bestLag = 0;
  let bestCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    let norm1 = 0;
    let norm2 = 0;
    const len = Math.min(1024, samples.length - lag);
    for (let i = 0; i < len; i++) {
      const a = samples[i];
      const b = samples[i + lag];
      corr += a * b;
      norm1 += a * a;
      norm2 += b * b;
    }
    const denom = Math.sqrt(norm1 * norm2);
    if (denom > 0) {
      const r = corr / denom;
      if (r > bestCorr) {
        bestCorr = r;
        bestLag = lag;
      }
    }
  }

  if (bestCorr < 0.45 || bestLag === 0) return 0;
  return sampleRate / bestLag;
}

export function analyzeAudioBufferDSP(buffer: AudioBuffer): MeasuredAudioStats {
  const data = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const durationSec = Number(buffer.duration.toFixed(2));

  // Overall RMS, Peak, Clipping
  let sumSq = 0;
  let peak = 0;
  let clippedSamples = 0;
  for (let i = 0; i < data.length; i++) {
    const abs = Math.abs(data[i]);
    sumSq += data[i] * data[i];
    if (abs > peak) peak = abs;
    if (abs >= 0.995) clippedSamples++;
  }
  const overallRms = Math.sqrt(sumSq / Math.max(1, data.length));
  const vocalEnergyDb = linearToDb(overallRms);
  const peakDb = linearToDb(peak);

  // Frame-based energy & pitch analysis (40ms windows)
  const frameLen = Math.max(256, Math.floor(sampleRate * 0.04));
  const frameRms: number[] = [];
  const pitches: number[] = [];

  for (let offset = 0; offset + frameLen <= data.length; offset += frameLen) {
    let fSq = 0;
    for (let i = 0; i < frameLen; i++) {
      const s = data[offset + i];
      fSq += s * s;
    }
    const rms = Math.sqrt(fSq / frameLen);
    frameRms.push(rms);

    if (pitches.length < 400 && rms > 0.025) {
      const slice = data.subarray(offset, offset + Math.min(frameLen * 2, data.length - offset));
      const f0 = estimatePitchHzAutocorr(slice, sampleRate);
      if (f0 > 65 && f0 < 360) pitches.push(f0);
    }
  }

  // Noise floor (10th percentile frame RMS)
  const sortedRms = [...frameRms].sort((a, b) => a - b);
  const p10 = sortedRms[Math.floor(sortedRms.length * 0.1)] ?? 0;
  const noiseFloorDb = linearToDb(p10);

  // Pause distribution
  const silenceThreshold = Math.max(0.012, p10 * 2.2);
  const silentFrames = frameRms.filter((r) => r < silenceThreshold).length;
  const pauseRatioPercent = Number(((silentFrames / Math.max(1, frameRms.length)) * 100).toFixed(1));

  // Syllable/energy peak speaking rate estimate
  let peaksCount = 0;
  let inSpeechPeak = false;
  const speechThreshold = Math.max(0.035, overallRms * 0.65);
  for (let i = 1; i < frameRms.length; i++) {
    if (!inSpeechPeak && frameRms[i] > speechThreshold && frameRms[i] > frameRms[i - 1]) {
      peaksCount++;
      inSpeechPeak = true;
    } else if (inSpeechPeak && frameRms[i] < speechThreshold * 0.7) {
      inSpeechPeak = false;
    }
  }
  const activeMinutes = Math.max(0.05, (durationSec * (1 - pauseRatioPercent / 100)) / 60);
  // Rough conversion: ~2.1 syllable peaks per Indonesian word
  const speakingRateWpm = Math.min(240, Math.max(0, Math.round(peaksCount / 2.1 / activeMinutes)));

  // Pitch stats
  const avgPitchHz = pitches.length > 0
    ? Math.round(pitches.reduce((a, b) => a + b, 0) / pitches.length)
    : 0;
  const pitchVariationHz = pitches.length > 1
    ? Math.round(
        Math.sqrt(
          pitches.reduce((acc, p) => acc + Math.pow(p - avgPitchHz, 2), 0) / pitches.length
        )
      )
    : 0;

  // Quality verdict & practical Indonesian guidance
  const qualityNotes: string[] = [];
  let qualityScore = 0;

  if (durationSec < 15) {
    qualityNotes.push('Durasi sampel masih sangat pendek. Disarankan total 60–180 detik.');
    qualityScore -= 2;
  } else if (durationSec >= 60 && durationSec <= 180) {
    qualityNotes.push('Durasi berada di rentang ideal (60–180 detik).');
    qualityScore += 2;
  } else {
    qualityNotes.push(`Durasi ${durationSec} detik dapat digunakan, tambahkan sampel jika perlu.`);
  }

  if (clippedSamples > 25) {
    qualityNotes.push(`Terdeteksi ${clippedSamples} sampel clipping/distorsi. Turunkan gain mikrofon.`);
    qualityScore -= 2;
  } else if (peakDb > -1.0) {
    qualityNotes.push('Level puncak cukup tinggi. Beri sedikit headroom sekitar -3 dBFS.');
  } else {
    qualityNotes.push('Headroom bersih tanpa clipping.');
    qualityScore += 1;
  }

  if (noiseFloorDb > -38) {
    qualityNotes.push(`Noise latar tinggi (${noiseFloorDb} dBFS). Rekam di ruang lebih sunyi.`);
    qualityScore -= 2;
  } else if (noiseFloorDb > -48) {
    qualityNotes.push(`Noise latar ringan (${noiseFloorDb} dBFS). Masih bisa dibersihkan.`);
  } else {
    qualityNotes.push(`Latar sangat sunyi (${noiseFloorDb} dBFS).`);
    qualityScore += 2;
  }

  if (vocalEnergyDb < -32) {
    qualityNotes.push('Volume vokal agak pelan. Dekatkan jarak ke mikrofon atau aktifkan normalisasi.');
    qualityScore -= 1;
  }

  let qualityVerdict: MeasuredAudioStats['qualityVerdict'] = 'Baik';
  if (noiseFloorDb > -34 || clippedSamples > 100) {
    qualityVerdict = 'Terlalu Bising';
  } else if (qualityScore >= 3) {
    qualityVerdict = 'Sangat Baik';
  } else if (qualityScore < 0) {
    qualityVerdict = 'Perlu Perbaikan';
  }

  return {
    durationSec,
    sampleRate,
    channels: buffer.numberOfChannels,
    avgPitchHz,
    pitchVariationHz,
    speakingRateWpm,
    pauseRatioPercent,
    vocalEnergyDb,
    noiseFloorDb,
    peakDb,
    clippedSamples,
    qualityVerdict,
    qualityNotes,
  };
}

export async function analyzeAudioBlob(blob: Blob, bars = 120): Promise<{
  buffer: AudioBuffer;
  waveform: number[];
  measured: MeasuredAudioStats;
}> {
  const buffer = await decodeBlobToBuffer(blob);
  const waveform = extractWaveformPeaks(buffer, bars);
  const measured = analyzeAudioBufferDSP(buffer);
  return { buffer, waveform, measured };
}

/**
 * Simple pitch-preserving WSOLA-lite time-stretch / overlap-add for mono Float32Array
 * when rate != 1.0 so Auto-Fit doesn't chipmunk Sain's voice.
 */
function timeStretchMono(input: Float32Array<ArrayBuffer>, sampleRate: number, speedFactor: number): Float32Array<ArrayBuffer> {
  const rate = Math.max(0.75, Math.min(1.4, speedFactor));
  if (Math.abs(rate - 1.0) < 0.02 || input.length < 4096) return input;

  const winSize = Math.round(sampleRate * 0.035); // 35ms window
  const hopOut = Math.round(winSize / 2);
  const hopIn = hopOut * rate;
  const outputLen = Math.max(winSize, Math.floor(input.length / rate));
  const output = new Float32Array(outputLen);
  const norm = new Float32Array(outputLen);

  // Hann window
  const win = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winSize - 1)));
  }

  let inPos = 0;
  let outPos = 0;
  while (outPos + winSize < outputLen && Math.floor(inPos) + winSize < input.length) {
    const startIn = Math.floor(inPos);
    for (let i = 0; i < winSize; i++) {
      output[outPos + i] += input[startIn + i] * win[i];
      norm[outPos + i] += win[i];
    }
    inPos += hopIn;
    outPos += hopOut;
  }

  for (let i = 0; i < outputLen; i++) {
    if (norm[i] > 0.0001) output[i] /= norm[i];
  }
  return output;
}

/**
 * Mix down to mono, apply trim, optional high-pass + gentle noise gate,
 * fade-in/out, volume, optional pitch-preserving speed stretch, normalize & soft peak limit.
 */
export async function processAudioBuffer(
  source: AudioBuffer,
  options: {
    trimStart?: number;
    trimEnd?: number;
    fadeIn?: number;
    fadeOut?: number;
    volume?: number;
    speed?: number;
    noiseReduction?: boolean;
    normalize?: boolean;
    peakLimit?: boolean;
    targetSampleRate?: number;
  } = {}
): Promise<Float32Array<ArrayBuffer>> {
  const targetRate = options.targetSampleRate || source.sampleRate;
  const trimStart = Math.max(0, Math.min(source.duration - 0.05, options.trimStart ?? 0));
  const trimEnd = options.trimEnd && options.trimEnd > trimStart
    ? Math.min(source.duration, options.trimEnd)
    : source.duration;
  const duration = Math.max(0.05, trimEnd - trimStart);

  // Resample & optional high-pass filter using OfflineAudioContext
  const offlineLen = Math.max(1, Math.ceil(duration * targetRate));
  const offline = new OfflineAudioContext(1, offlineLen, targetRate);
  const srcNode = offline.createBufferSource();
  srcNode.buffer = source;

  if (options.noiseReduction) {
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 85;
    hp.Q.value = 0.7;

    const lp = offline.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 11500;

    srcNode.connect(hp);
    hp.connect(lp);
    lp.connect(offline.destination);
  } else {
    srcNode.connect(offline.destination);
  }

  srcNode.start(0, trimStart, duration);
  const rendered = await offline.startRendering();
  let samples: Float32Array<ArrayBuffer> = new Float32Array(rendered.getChannelData(0));

  // Soft noise gate when noiseReduction enabled
  if (options.noiseReduction) {
    const thresh = 0.012;
    let env = 0;
    const attack = 0.015;
    const release = 0.002;
    for (let i = 0; i < samples.length; i++) {
      const abs = Math.abs(samples[i]);
      env = abs > env ? env + attack * (abs - env) : env + release * (abs - env);
      if (env < thresh) {
        const gain = Math.max(0.18, env / thresh);
        samples[i] *= gain;
      }
    }
  }

  // Optional pitch-preserving speed adjustment
  if (options.speed && Math.abs(options.speed - 1.0) > 0.03) {
    samples = timeStretchMono(samples, targetRate, options.speed);
  }

  // Volume gain
  const vol = Math.max(0, Math.min(2.0, options.volume ?? 1.0));
  if (Math.abs(vol - 1.0) > 0.01) {
    for (let i = 0; i < samples.length; i++) samples[i] *= vol;
  }

  // Fade in / out
  const fadeInSamples = Math.min(samples.length / 2, Math.floor((options.fadeIn ?? 0) * targetRate));
  const fadeOutSamples = Math.min(samples.length / 2, Math.floor((options.fadeOut ?? 0) * targetRate));
  for (let i = 0; i < fadeInSamples; i++) {
    samples[i] *= i / fadeInSamples;
  }
  for (let i = 0; i < fadeOutSamples; i++) {
    samples[samples.length - 1 - i] *= i / fadeOutSamples;
  }

  // Normalization to target peak -1.5 dBFS (~0.84)
  if (options.normalize) {
    let maxAbs = 0;
    for (let i = 0; i < samples.length; i++) {
      const abs = Math.abs(samples[i]);
      if (abs > maxAbs) maxAbs = abs;
    }
    if (maxAbs > 0.005) {
      const targetPeak = 0.84;
      const gain = Math.min(6.0, targetPeak / maxAbs);
      for (let i = 0; i < samples.length; i++) samples[i] *= gain;
    }
  }

  // Soft peak limiter to prevent clipping
  if (options.peakLimit !== false) {
    const ceiling = 0.96;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (Math.abs(s) > ceiling) {
        samples[i] = Math.sign(s) * (ceiling + (1 - ceiling) * Math.tanh((Math.abs(s) - ceiling) * 4));
      }
      if (samples[i] > 0.999) samples[i] = 0.999;
      if (samples[i] < -0.999) samples[i] = -0.999;
    }
  }

  return samples;
}

/**
 * Strip leading & trailing silence exceeding threshold
 */
export function trimSilenceMono(samples: Float32Array<ArrayBuffer>, sampleRate: number, threshold = 0.014): Float32Array<ArrayBuffer> {
  let start = 0;
  let end = samples.length - 1;
  while (start < end && Math.abs(samples[start]) < threshold) start++;
  while (end > start && Math.abs(samples[end]) < threshold) end--;

  // Keep small 40ms safety padding
  const pad = Math.floor(sampleRate * 0.04);
  start = Math.max(0, start - pad);
  end = Math.min(samples.length - 1, end + pad);
  if (end <= start) return samples;
  return samples.slice(start, end + 1);
}

/**
 * Encode Mono 16-bit PCM WAV Blob
 */
export function encodeWavMono16(samples: Float32Array, sampleRate: number): Blob {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = samples.length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Encode Mono MP3 using @breezystack/lamejs
 */
export function encodeMp3Mono(samples: Float32Array, sampleRate: number, kbps = 128): Blob {
  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  const encoder = new Mp3Encoder(1, sampleRate, kbps);
  const blockSize = 1152;
  const mp3Parts: Uint8Array[] = [];

  for (let i = 0; i < int16.length; i += blockSize) {
    const chunk = int16.subarray(i, i + blockSize);
    const mp3buf = encoder.encodeBuffer(chunk);
    if (mp3buf.length > 0) mp3Parts.push(new Uint8Array(mp3buf));
  }
  const flushed = encoder.flush();
  if (flushed.length > 0) mp3Parts.push(new Uint8Array(flushed));

  return new Blob(mp3Parts as BlobPart[], { type: 'audio/mpeg' });
}

export async function renderSceneAudio(
  scene: SceneItem,
  targetSampleRate: number,
  options: { normalize?: boolean; peakLimit?: boolean; stripSilence?: boolean; overrideSpeed?: number } = {}
): Promise<{ samples: Float32Array; durationSec: number } | null> {
  if (!scene.audio?.blob) return null;
  const buf = await decodeBlobToBuffer(scene.audio.blob);
  let samples = await processAudioBuffer(buf, {
    trimStart: scene.trimStart,
    trimEnd: scene.trimEnd > 0 ? scene.trimEnd : buf.duration,
    fadeIn: scene.fadeIn,
    fadeOut: scene.fadeOut,
    volume: scene.volume,
    speed: options.overrideSpeed ?? (scene.audio.provider === 'recording' ? scene.speed : 1.0),
    noiseReduction: scene.noiseReduction,
    normalize: options.normalize ?? scene.normalize,
    peakLimit: options.peakLimit ?? true,
    targetSampleRate,
  });

  if (options.stripSilence) {
    samples = trimSilenceMono(samples, targetSampleRate);
  }

  return {
    samples,
    durationSec: samples.length / targetSampleRate,
  };
}

export interface RenderedSceneTiming {
  sceneId: string;
  sceneNumber: number;
  title: string;
  text: string;
  startSec: number;
  endSec: number;
  hasAudio: boolean;
}

export function computeEpisodeTimings(episode: EpisodeProject): {
  timings: RenderedSceneTiming[];
  totalDurationSec: number;
  totalEstimatedSec: number;
  totalActualAudioSec: number;
  hasAnyAudio: boolean;
} {
  let cursor = 0;
  let totalEstimated = 0;
  let totalActual = 0;
  let hasAnyAudio = false;

  const timings: RenderedSceneTiming[] = episode.scenes.map((scene) => {
    const est = estimateNarrationSeconds(scene.text, scene.speed);
    totalEstimated += scene.pauseBefore + est + scene.pauseAfter;

    const effectiveTrimEnd = scene.audio
      ? (scene.trimEnd > 0 ? Math.min(scene.trimEnd, scene.audio.durationSec) : scene.audio.durationSec)
      : 0;
    const actualClip = scene.audio
      ? Math.max(0.05, effectiveTrimEnd - Math.min(scene.trimStart, Math.max(0, effectiveTrimEnd - 0.05)))
      : 0;

    if (scene.audio) {
      hasAnyAudio = true;
      totalActual += scene.pauseBefore + actualClip + scene.pauseAfter;
    }

    const startSec = cursor + scene.pauseBefore;
    const dur = scene.audio ? actualClip : est;
    const endSec = startSec + dur;
    cursor = endSec + scene.pauseAfter;

    return {
      sceneId: scene.id,
      sceneNumber: scene.number,
      title: scene.title,
      text: scene.text,
      startSec,
      endSec,
      hasAudio: Boolean(scene.audio),
    };
  });

  return {
    timings,
    totalDurationSec: Number(cursor.toFixed(2)),
    totalEstimatedSec: Number(totalEstimated.toFixed(2)),
    totalActualAudioSec: Number(totalActual.toFixed(2)),
    hasAnyAudio,
  };
}

export function generateSrtString(episode: EpisodeProject): string {
  const { timings } = computeEpisodeTimings(episode);
  return timings
    .map((t, i) => `${i + 1}\n${formatSrtTime(t.startSec)} --> ${formatSrtTime(t.endSec)}\n${t.text.trim()}\n`)
    .join('\n');
}

export async function renderFullEpisodeAudio(
  episode: EpisodeProject,
  options: {
    format: 'wav' | 'mp3';
    sampleRate: 24000 | 44100 | 48000;
    normalize: boolean;
    peakLimit: boolean;
  }
): Promise<{ blob: Blob; filename: string; durationSec: number; renderedScenes: number }> {
  const rate = options.sampleRate;
  const chunks: Float32Array[] = [];
  let renderedScenes = 0;

  for (const scene of episode.scenes) {
    if (!scene.audio?.blob) continue;
    renderedScenes++;
    if (scene.pauseBefore > 0) {
      chunks.push(new Float32Array(Math.floor(scene.pauseBefore * rate)));
    }
    const rendered = await renderSceneAudio(scene, rate, {
      normalize: false,
      peakLimit: true,
    });
    if (rendered) chunks.push(rendered.samples);
    if (scene.pauseAfter > 0) {
      chunks.push(new Float32Array(Math.floor(scene.pauseAfter * rate)));
    }
  }

  if (renderedScenes === 0) {
    throw new Error('Belum ada adegan yang memiliki audio. Generate atau rekam minimal satu adegan terlebih dahulu.');
  }

  const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0);
  const merged = new Float32Array(totalSamples);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.length;
  }

  // Final master normalize & soft peak limit
  if (options.normalize) {
    let maxAbs = 0;
    for (let i = 0; i < merged.length; i++) {
      const a = Math.abs(merged[i]);
      if (a > maxAbs) maxAbs = a;
    }
    if (maxAbs > 0.005) {
      const gain = Math.min(6.0, 0.86 / maxAbs);
      for (let i = 0; i < merged.length; i++) merged[i] *= gain;
    }
  }

  if (options.peakLimit) {
    const ceiling = 0.96;
    for (let i = 0; i < merged.length; i++) {
      const s = merged[i];
      if (Math.abs(s) > ceiling) {
        merged[i] = Math.sign(s) * (ceiling + (1 - ceiling) * Math.tanh((Math.abs(s) - ceiling) * 4));
      }
    }
  }

  const epTag = `SAIN_EP${episode.episodeNumber.padStart(3, '0')}`;
  const blob = options.format === 'mp3'
    ? encodeMp3Mono(merged, rate, 128)
    : encodeWavMono16(merged, rate);
  const filename = `${epTag}_FULL.${options.format}`;

  return {
    blob,
    filename,
    durationSec: Number((totalSamples / rate).toFixed(2)),
    renderedScenes,
  };
}

export async function exportEpisodeZip(
  episode: EpisodeProject,
  options: {
    format: 'wav' | 'mp3';
    sampleRate: 24000 | 44100 | 48000;
    normalize: boolean;
    peakLimit: boolean;
  }
): Promise<{ blob: Blob; filename: string }> {
  const zip = new JSZip();
  const epTag = `SAIN_EP${episode.episodeNumber.padStart(3, '0')}`;
  const rate = options.sampleRate;

  // Individual scenes
  for (const scene of episode.scenes) {
    if (!scene.audio?.blob) continue;
    const rendered = await renderSceneAudio(scene, rate, {
      normalize: options.normalize,
      peakLimit: options.peakLimit,
    });
    if (!rendered) continue;
    const scNum = String(scene.number).padStart(2, '0');
    const fileBlob = options.format === 'mp3'
      ? encodeMp3Mono(rendered.samples, rate, 128)
      : encodeWavMono16(rendered.samples, rate);
    zip.file(`${epTag}_SC${scNum}.${options.format}`, fileBlob);
  }

  // Full combined audio (if at least one scene has audio)
  if (episode.scenes.some((s) => Boolean(s.audio?.blob))) {
    const full = await renderFullEpisodeAudio(episode, options);
    zip.file(full.filename, full.blob);
  }

  // SRT subtitles
  zip.file(`${epTag}_SUBTITLE.srt`, generateSrtString(episode));

  // Project JSON metadata (without binary blobs)
  const { takeAudios: _ta, ...episodeNoTakes } = episode;
  const serializable = {
    ...episodeNoTakes,
    scenes: episode.scenes.map(({ audio: _a, history: _h, ...rest }) => rest),
  };
  zip.file(`${epTag}_PROJECT.json`, JSON.stringify(serializable, null, 2));

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  return { blob: zipBlob, filename: `${epTag}_BUNDLE.zip` };
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Detect natural silent pauses inside a single combined Take WAV so it can be
 * split into individual scene clips entirely client-side without extra API calls.
 */
export async function detectTakeCutMarkers(
  blob: Blob,
  scenes: Array<{ id: string; text: string; speed: number }>
): Promise<{
  durationSec: number;
  sampleRate: number;
  waveform: number[];
  cuts: Array<{ sceneId: string; startSec: number; endSec: number }>;
}> {
  const buffer = await decodeBlobToBuffer(blob);
  const durationSec = Number(buffer.duration.toFixed(3));
  const sampleRate = buffer.sampleRate;
  const waveform = extractWaveformPeaks(buffer, 180);

  if (scenes.length === 0) {
    return { durationSec, sampleRate, waveform, cuts: [] };
  }
  if (scenes.length === 1) {
    return {
      durationSec,
      sampleRate,
      waveform,
      cuts: [{ sceneId: scenes[0].id, startSec: 0, endSec: durationSec }],
    };
  }

  const data = buffer.getChannelData(0);
  const frameMs = 20;
  const frameLen = Math.max(128, Math.floor((sampleRate * frameMs) / 1000));
  const frameRms: number[] = [];

  for (let offset = 0; offset + frameLen <= data.length; offset += frameLen) {
    let sumSq = 0;
    for (let i = 0; i < frameLen; i++) {
      const s = data[offset + i];
      sumSq += s * s;
    }
    frameRms.push(Math.sqrt(sumSq / frameLen));
  }

  const sorted = [...frameRms].sort((a, b) => a - b);
  const noiseFloor = sorted[Math.floor(sorted.length * 0.12)] ?? 0.002;
  const speechRef = sorted[Math.floor(sorted.length * 0.78)] ?? 0.05;
  const silenceThreshold = Math.max(0.007, Math.min(speechRef * 0.24, Math.max(noiseFloor * 2.6, speechRef * 0.13)));

  // Find contiguous silent runs >= 220ms (11 frames)
  const minGapFrames = 11;
  const gaps: Array<{ startSec: number; endSec: number; midSec: number; durationSec: number }> = [];
  let inGap = false;
  let gapStart = 0;

  for (let i = 0; i < frameRms.length; i++) {
    const isSilent = frameRms[i] < silenceThreshold;
    if (isSilent && !inGap) {
      inGap = true;
      gapStart = i;
    } else if (!isSilent && inGap) {
      inGap = false;
      const len = i - gapStart;
      // Ignore leading/trailing silence at very edges of the file
      if (len >= minGapFrames && gapStart > 4 && i < frameRms.length - 4) {
        const startSec = (gapStart * frameLen) / sampleRate;
        const endSec = (i * frameLen) / sampleRate;
        gaps.push({
          startSec,
          endSec,
          midSec: (startSec + endSec) / 2,
          durationSec: endSec - startSec,
        });
      }
    }
  }

  // Expected proportional cut points weighted by text length & punctuation
  const weights = scenes.map((sc) => {
    const baseChars = Math.max(4, sc.text.trim().length);
    const punctBonus = (sc.text.match(/[.!?…]+/g) || []).length * 4 + (sc.text.match(/[,;:\n]+/g) || []).length * 2;
    return (baseChars + punctBonus) / Math.max(0.75, Math.min(1.5, sc.speed || 1));
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  const boundaries: number[] = [0];
  let cumWeight = 0;

  for (let k = 0; k < scenes.length - 1; k++) {
    cumWeight += weights[k];
    const expectedSec = (cumWeight / totalWeight) * durationSec;
    const prevBound = boundaries[boundaries.length - 1];
    const minValid = prevBound + 0.35;
    const remainingScenes = scenes.length - 1 - k;
    const maxValid = Math.max(minValid + 0.1, durationSec - remainingScenes * 0.35);
    const searchHalf = Math.max(1.8, durationSec * 0.2);

    let bestMid: number | null = null;
    let bestScore = -Infinity;

    for (const g of gaps) {
      if (g.midSec < minValid || g.midSec > maxValid) continue;
      const dist = Math.abs(g.midSec - expectedSec);
      if (dist > searchHalf) continue;
      // Favor longer genuine pauses closer to the expected proportional position
      const score = g.durationSec * 2.4 - (dist / Math.max(1, durationSec)) * 4.2;
      if (score > bestScore) {
        bestScore = score;
        bestMid = g.midSec;
      }
    }

    if (bestMid === null) {
      // Fall back to quietest energy frame near the expected timestamp
      const clampedExpected = Math.min(maxValid, Math.max(minValid, expectedSec));
      const targetFrame = Math.floor((clampedExpected * sampleRate) / frameLen);
      const radiusFrames = Math.floor(0.45 / (frameMs / 1000));
      let minRms = Infinity;
      let minIdx = targetFrame;
      for (let f = Math.max(0, targetFrame - radiusFrames); f < Math.min(frameRms.length, targetFrame + radiusFrames); f++) {
        const sec = (f * frameLen) / sampleRate;
        if (sec < minValid || sec > maxValid) continue;
        if (frameRms[f] < minRms) {
          minRms = frameRms[f];
          minIdx = f;
        }
      }
      bestMid = Math.min(maxValid, Math.max(minValid, (minIdx * frameLen) / sampleRate));
    }

    boundaries.push(Number(bestMid.toFixed(3)));
  }

  boundaries.push(durationSec);

  const cuts = scenes.map((sc, idx) => ({
    sceneId: sc.id,
    startSec: Number(boundaries[idx].toFixed(3)),
    endSec: Number(boundaries[idx + 1].toFixed(3)),
  }));

  return { durationSec, sampleRate, waveform, cuts };
}

/**
 * Slice a combined Take WAV blob into individual per-scene 16-bit mono WAV blobs
 * according to user-approved or auto-detected cut markers.
 */
export async function sliceTakeBlobByCuts(
  blob: Blob,
  cuts: Array<{ sceneId: string; startSec: number; endSec: number }>
): Promise<
  Array<{
    sceneId: string;
    blob: Blob;
    durationSec: number;
    sampleRate: number;
    waveform: number[];
  }>
> {
  const buffer = await decodeBlobToBuffer(blob);
  const src = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const totalLen = src.length;
  const out: Array<{
    sceneId: string;
    blob: Blob;
    durationSec: number;
    sampleRate: number;
    waveform: number[];
  }> = [];

  for (const cut of cuts) {
    const startIdx = Math.max(0, Math.min(totalLen - 1, Math.floor(cut.startSec * sampleRate)));
    const endIdx = Math.max(startIdx + 1, Math.min(totalLen, Math.floor(cut.endSec * sampleRate)));
    const sliceLen = endIdx - startIdx;
    const mono = new Float32Array(new ArrayBuffer(sliceLen * 4));
    mono.set(src.subarray(startIdx, endIdx));

    // Gentle 8ms edge fade so slices never click
    const fadeLen = Math.min(Math.floor(sliceLen * 0.1), Math.floor(sampleRate * 0.008));
    for (let i = 0; i < fadeLen; i++) {
      const g = i / Math.max(1, fadeLen);
      mono[i] *= g;
      mono[sliceLen - 1 - i] *= g;
    }

    const wavBlob = encodeWavMono16(mono, sampleRate);

    // Extract 110 peaks directly from the sliced Float32Array
    const bars = 110;
    const step = Math.max(1, Math.floor(sliceLen / bars));
    const peaks: number[] = [];
    let maxPeak = 0.001;
    for (let b = 0; b < bars; b++) {
      const s = b * step;
      const e = Math.min(sliceLen, s + step);
      let pk = 0;
      for (let j = s; j < e; j++) {
        const a = Math.abs(mono[j]);
        if (a > pk) pk = a;
      }
      peaks.push(pk);
      if (pk > maxPeak) maxPeak = pk;
    }
    const scale = maxPeak < 0.15 ? (1 / maxPeak) * 0.85 : 1 / maxPeak;
    const waveform = peaks.map((p) => Number(Math.min(1, p * scale).toFixed(3)));

    out.push({
      sceneId: cut.sceneId,
      blob: wavBlob,
      durationSec: Number((sliceLen / sampleRate).toFixed(2)),
      sampleRate,
      waveform,
    });
  }

  return out;
}

