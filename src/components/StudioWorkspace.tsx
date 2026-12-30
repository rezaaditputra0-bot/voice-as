import React, { useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Download,
  RefreshCw,
  Wand2,
  Plus,
  Trash2,
  GripVertical,
  Copy,
  Upload,
  Undo2,
  Redo2,
  Scissors,
  Loader2,
  AlertCircle,
  CheckCircle2,
  SlidersHorizontal,
  Volume2,
  X,
} from 'lucide-react';
import type {
  EmotionName,
  EpisodeProject,
  GenerationMode,
  SceneItem,
  ServerStatus,
  TakeAudioAsset,
  TakeCutMarker,
  VoiceProfile,
} from '../types/studio';
import {
  EMOTION_OPTIONS,
  SAIN_AVATAR_URL,
  estimateNarrationSeconds,
  formatTimecode,
} from '../data/defaults';
import {
  analyzeAudioBlob,
  base64ToBlob,
  detectTakeCutMarkers,
  encodeMp3Mono,
  encodeWavMono16,
  renderSceneAudio,
  sliceTakeBlobByCuts,
  triggerDownload,
} from '../lib/audioEngine';
import {
  GEMINI_FREE_TIER_DAILY_LIMIT,
  getLocalDailyTtsUsage,
  groupScenesIntoTakes,
  recordLocalDailyTtsUsage,
  type TakeGroup,
} from '../lib/takeUtils';
import { WaveformCanvas } from './WaveformCanvas';
import { MicRecorderWidget } from './MicRecorderWidget';
import { TakeCutterModal } from './TakeCutterModal';

interface StudioWorkspaceProps {
  episode: EpisodeProject;
  activeProfile: VoiceProfile;
  profiles: VoiceProfile[];
  serverStatus: ServerStatus | null;
  selectedSceneId: string | null;
  onSelectScene: (id: string) => void;
  onUpdateEpisode: (patch: Partial<EpisodeProject>, pushUndo?: boolean) => void;
  onUpdateScene: (sceneId: string, patch: Partial<SceneItem>, pushUndo?: boolean) => void;
  onSetScenes: (scenes: SceneItem[], pushUndo?: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onRecordHistory: (scene: SceneItem, provider: 'elevenlabs' | 'gemini' | 'recording', model?: string, voiceLabel?: string) => Promise<void>;
  onOpenExport: () => void;
  onSelectActiveProfile: (id: string) => void;
}

export const StudioWorkspace: React.FC<StudioWorkspaceProps> = ({
  episode,
  activeProfile,
  profiles,
  serverStatus,
  selectedSceneId,
  onSelectScene,
  onUpdateEpisode,
  onUpdateScene,
  onSetScenes,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onRecordHistory,
  onOpenExport,
  onSelectActiveProfile,
}) => {
  const [editorTab, setEditorTab] = useState<'scenes' | 'script'>('scenes');
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [generatingSceneId, setGeneratingSceneId] = useState<string | null>(null);
  const [generatingTakeKey, setGeneratingTakeKey] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number; label?: string } | null>(null);
  const [directing, setDirecting] = useState(false);
  const [confirmBatchOpen, setConfirmBatchOpen] = useState(false);
  const [batchStrategy, setBatchStrategy] = useState<'per_take' | 'single_episode' | 'per_scene'>('per_take');
  const [skipGenerated, setSkipGenerated] = useState(true);
  const [batchCooldownSec, setBatchCooldownSec] = useState(0);
  const [rateLimitHit, setRateLimitHit] = useState(false);
  const [dailyLimitHit, setDailyLimitHit] = useState(false);
  const [dailyUsage, setDailyUsage] = useState(() => getLocalDailyTtsUsage());
  const [cutterTakeKey, setCutterTakeKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err' | 'warn'; text: string } | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [playingSceneId, setPlayingSceneId] = useState<string | null>(null);
  const [playProgress, setPlayProgress] = useState<Record<string, number>>({});
  const [scriptDraft, setScriptDraft] = useState('');

  const cancelBatchRef = useRef(false);
  const latestScenesRef = useRef<SceneItem[]>(episode.scenes);
  latestScenesRef.current = episode.scenes;
  const latestTakeAudiosRef = useRef<Record<string, TakeAudioAsset>>(episode.takeAudios || {});
  latestTakeAudiosRef.current = episode.takeAudios || {};
  const fileTxtRef = useRef<HTMLInputElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  const selectedScene = episode.scenes.find((s) => s.id === selectedSceneId) || episode.scenes[0] || null;
  const fullScriptText = useMemo(
    () => episode.scenes.map((s) => s.text.trim()).filter(Boolean).join('\n\n'),
    [episode.scenes]
  );
  const totalWords = useMemo(
    () => fullScriptText.split(/\s+/).filter(Boolean).length,
    [fullScriptText]
  );
  const totalChars = fullScriptText.length;
  const totalEstSec = useMemo(
    () => episode.scenes.reduce((sum, s) => sum + s.pauseBefore + estimateNarrationSeconds(s.text, s.speed) + s.pauseAfter, 0),
    [episode.scenes]
  );

  const activeMode: GenerationMode = episode.generationMode;

  const takeGroups = useMemo(() => groupScenesIntoTakes(episode.scenes), [episode.scenes]);

  const targetSpokenScenes = useMemo(
    () => episode.scenes.filter((s) => s.text.trim().length > 0 && (!skipGenerated || !s.audio?.blob)),
    [episode.scenes, skipGenerated]
  );

  const targetTakeGroups = useMemo(() => {
    return takeGroups
      .map((g) => ({
        ...g,
        targetScenes: g.spokenScenes.filter((s) => !skipGenerated || !s.audio?.blob),
      }))
      .filter((g) => g.targetScenes.length > 0);
  }, [takeGroups, skipGenerated]);

  const singleEpisodeChars = useMemo(
    () => targetSpokenScenes.reduce((acc, s) => acc + s.text.trim().length, 0),
    [targetSpokenScenes]
  );
  const canSingleEpisode = activeMode === 'gemini_tts' && targetSpokenScenes.length > 0 && singleEpisodeChars <= 4800;

  const estimatedBatchCost = useMemo(() => {
    const chars = singleEpisodeChars;
    const reqCount = activeMode === 'gemini_tts'
      ? batchStrategy === 'single_episode'
        ? (chars > 0 ? 1 : 0)
        : batchStrategy === 'per_take'
          ? targetTakeGroups.length
          : targetSpokenScenes.length
      : targetSpokenScenes.length;

    if (activeMode === 'gemini_tts') {
      const m = serverStatus?.gemini.ttsModels.find((x) => x.id === episode.geminiSettings.model);
      const usd = (chars / 1000) * (m?.estimatedCostPer1kCharsUsd ?? 0.015);
      return {
        chars,
        reqCount,
        sceneCount: targetSpokenScenes.length,
        label: `Gratis selama dalam kuota Free Tier · ${reqCount} permintaan API (estimasi tarif berbayar ~USD $${usd.toFixed(4)} · ${chars.toLocaleString('id-ID')} karakter)`,
      };
    }
    if (activeMode === 'my_voice') {
      const m = serverStatus?.elevenlabs.models.find((x) => x.id === episode.elevenlabsSettings.model);
      const credits = Math.round(chars * (m?.estimatedCreditsPerChar ?? 1));
      return { chars, reqCount, sceneCount: targetSpokenScenes.length, label: `~${credits.toLocaleString('id-ID')} kredit ElevenLabs (${chars.toLocaleString('id-ID')} karakter)` };
    }
    return { chars, reqCount: 0, sceneCount: targetSpokenScenes.length, label: 'Gratis (rekaman mikrofon lokal)' };
  }, [singleEpisodeChars, activeMode, batchStrategy, targetTakeGroups.length, targetSpokenScenes.length, episode.geminiSettings.model, episode.elevenlabsSettings.model, serverStatus]);

  const stopPreview = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setPlayingSceneId(null);
  };

  const togglePlayScene = (scene: SceneItem) => {
    if (!scene.audio?.blob) return;
    if (playingSceneId === scene.id) {
      stopPreview();
      return;
    }
    stopPreview();
    const url = URL.createObjectURL(scene.audio.blob);
    blobUrlRef.current = url;
    const audio = new Audio(url);
    audio.volume = Math.max(0, Math.min(1, scene.volume));
    audio.preservesPitch = true;
    audio.playbackRate = scene.audio.provider === 'recording'
      ? Math.max(0.75, Math.min(1.5, scene.speed))
      : 1.0;
    audioElRef.current = audio;

    const start = Math.max(0, scene.trimStart);
    const end = scene.trimEnd > start ? Math.min(scene.trimEnd, scene.audio.durationSec) : scene.audio.durationSec;

    audio.onloadedmetadata = () => {
      audio.currentTime = start;
      audio.play().catch(() => stopPreview());
    };
    const tick = () => {
      if (!audioElRef.current) return;
      if (audio.currentTime >= end || audio.ended) {
        setPlayProgress((p) => ({ ...p, [scene.id]: 0 }));
        stopPreview();
        return;
      }
      setPlayProgress((p) => ({
        ...p,
        [scene.id]: Math.max(0, Math.min(1, audio.currentTime / Math.max(0.01, scene.audio!.durationSec))),
      }));
      rafRef.current = requestAnimationFrame(tick);
    };
    audio.onplay = () => {
      setPlayingSceneId(scene.id);
      rafRef.current = requestAnimationFrame(tick);
    };
    audio.onended = () => {
      setPlayProgress((p) => ({ ...p, [scene.id]: 0 }));
      stopPreview();
    };
  };

  const handleGenerateScene = async (scene: SceneItem): Promise<boolean> => {
    if (!scene.text.trim()) {
      setFeedback({ type: 'warn', text: `Adegan ${scene.number} belum memiliki teks narasi.` });
      return false;
    }

    if (activeMode === 'original_recording') {
      setFeedback({
        type: 'warn',
        text: 'Mode C (Rekaman Asli) aktif. Gunakan tombol Rekam pada kartu adegan atau pindah ke Mode A / Mode B.',
      });
      return false;
    }

    if (activeMode === 'my_voice') {
      if (!serverStatus?.elevenlabs.configured) {
        setFeedback({
          type: 'err',
          text: 'ELEVENLABS_API_KEY belum diatur di server. Sistem tidak akan beralih suara secara diam-diam. Atur kunci di Settings > Secrets atau pilih Mode B / Mode C.',
        });
        return false;
      }
      const voiceId = activeProfile.elevenlabsVoiceId?.trim();
      if (!voiceId) {
        setFeedback({
          type: 'err',
          text: 'Custom Voice ID ElevenLabs belum dipilih pada profil aktif. Buka Referensi Suara atau Profil Suara.',
        });
        return false;
      }
    }

    setGeneratingSceneId(scene.id);
    setFeedback(null);

    try {
      let audioBase64 = '';
      let mimeType = 'audio/wav';
      let provider: 'elevenlabs' | 'gemini' = 'gemini';
      let usedModel = '';
      let voiceLabel = '';

      if (activeMode === 'gemini_tts') {
        const chosenVoice = scene.voiceOverride || episode.geminiSettings.voice;
        const speakerStyle = scene.speaker === 'Narator'
          ? 'Calm, warm Indonesian storyteller narrator with measured pacing and quiet suspense. Not a news anchor or commercial announcer.'
          : activeProfile.styleInstruction;
        const resp = await fetch('/api/gemini/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: scene.text,
            model: episode.geminiSettings.model,
            voice: chosenVoice,
            styleInstruction: speakerStyle,
            emotion: scene.emotion,
            intensity: scene.intensity,
            speed: scene.speed,
            energy: scene.energy,
            expressiveness: scene.expressiveness,
            naturalBreathing: scene.naturalBreathing,
            dramaticPause: scene.dramaticPause,
            comedicTiming: scene.comedicTiming,
            emphasizedWords: scene.emphasizedWords,
            direction: scene.direction,
          }),
        });
        const data = (await resp.json()) as {
          audioBase64?: string;
          mimeType?: string;
          model?: string;
          voice?: string;
          code?: string;
          message?: string;
          hint?: string;
        };
        if (!resp.ok || !data.audioBase64) {
          const isDaily = data.code === 'DAILY_LIMIT';
          if (isDaily) setDailyUsage(recordLocalDailyTtsUsage(0, true));
          const errObj = new Error(data.hint ? `${data.message} ${data.hint}` : data.message || 'Generasi Gemini TTS gagal.') as Error & { code?: string };
          errObj.code = data.code;
          throw errObj;
        }
        setDailyUsage(recordLocalDailyTtsUsage(1, false));
        audioBase64 = data.audioBase64;
        mimeType = data.mimeType || 'audio/wav';
        provider = 'gemini';
        usedModel = data.model || episode.geminiSettings.model;
        voiceLabel = `Gemini ${data.voice || episode.geminiSettings.voice} (Style Matching)`;
      } else {
        const resp = await fetch('/api/elevenlabs/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: scene.text,
            voiceId: activeProfile.elevenlabsVoiceId,
            model: episode.elevenlabsSettings.model,
            stability: episode.elevenlabsSettings.stability,
            similarityBoost: episode.elevenlabsSettings.similarityBoost,
            style: episode.elevenlabsSettings.style,
            useSpeakerBoost: episode.elevenlabsSettings.useSpeakerBoost,
            speed: Math.min(1.2, Math.max(0.7, scene.speed)),
          }),
        });
        const data = (await resp.json()) as {
          audioBase64?: string;
          mimeType?: string;
          model?: string;
          message?: string;
          hint?: string;
        };
        if (!resp.ok || !data.audioBase64) {
          throw new Error(data.hint ? `${data.message} ${data.hint}` : data.message || 'Generasi ElevenLabs gagal.');
        }
        audioBase64 = data.audioBase64;
        mimeType = data.mimeType || 'audio/mpeg';
        provider = 'elevenlabs';
        usedModel = data.model || episode.elevenlabsSettings.model;
        voiceLabel = activeProfile.name;
      }

      const blob = await base64ToBlob(audioBase64, mimeType);
      const { waveform, measured } = await analyzeAudioBlob(blob, 110);
      const asset = {
        id: `take-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        blob,
        mimeType,
        durationSec: measured.durationSec,
        sampleRate: measured.sampleRate,
        waveform,
        provider,
        model: usedModel,
        voiceLabel,
        createdAt: new Date().toISOString(),
      };

      const nextHistory = scene.audio ? [scene.audio, ...scene.history].slice(0, 8) : scene.history;
      const updatedScene: SceneItem = {
        ...scene,
        audio: asset,
        trimStart: 0,
        trimEnd: measured.durationSec,
        history: nextHistory,
      };
      onUpdateScene(scene.id, {
        audio: asset,
        trimStart: 0,
        trimEnd: measured.durationSec,
        history: nextHistory,
      });
      await onRecordHistory(updatedScene, provider, usedModel, voiceLabel);
      setFeedback({
        type: 'ok',
        text: `Adegan ${String(scene.number).padStart(2, '0')} berhasil di-generate (${measured.durationSec.toFixed(1)} dtk · ${provider === 'gemini' ? 'Gemini TTS' : 'ElevenLabs'}).`,
      });
      setRateLimitHit(false);
      setDailyLimitHit(false);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghasilkan audio.';
      const errCode = (err as { code?: string })?.code;
      const lower = msg.toLowerCase();
      const isDaily = errCode === 'DAILY_LIMIT' || lower.includes('kuota harian') || lower.includes('per day');
      const isRl = isDaily || errCode === 'RATE_LIMIT' || lower.includes('rate limit') || lower.includes('kuota') || lower.includes('429');
      setRateLimitHit(isRl);
      setDailyLimitHit(isDaily);
      setFeedback({
        type: 'err',
        text: msg,
      });
      return false;
    } finally {
      setGeneratingSceneId(null);
    }
  };

  const applyTakeSlicesToEpisode = async (
    takeAsset: TakeAudioAsset,
    cuts: TakeCutMarker[],
    recordInHistory = true
  ) => {
    const slices = await sliceTakeBlobByCuts(takeAsset.blob, cuts);
    const sliceMap = new Map(slices.map((sl) => [sl.sceneId, sl]));
    const updatedTake: TakeAudioAsset = {
      ...takeAsset,
      cuts: cuts.map((c) => ({ ...c })),
    };

    const nextScenes = latestScenesRef.current.map((sc) => {
      const sl = sliceMap.get(sc.id);
      if (!sl) return sc;
      const asset = {
        id: `take-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        blob: sl.blob,
        mimeType: 'audio/wav',
        durationSec: sl.durationSec,
        sampleRate: sl.sampleRate,
        waveform: sl.waveform,
        provider: takeAsset.provider,
        model: takeAsset.model,
        voiceLabel: takeAsset.voiceLabel,
        createdAt: new Date().toISOString(),
      };
      const nextHistory = sc.audio ? [sc.audio, ...sc.history].slice(0, 8) : sc.history;
      return {
        ...sc,
        audio: asset,
        trimStart: 0,
        trimEnd: sl.durationSec,
        history: nextHistory,
      };
    });

    const nextTakeAudios: Record<string, TakeAudioAsset> = {
      ...latestTakeAudiosRef.current,
      [takeAsset.takeKey]: updatedTake,
    };
    latestScenesRef.current = nextScenes;
    latestTakeAudiosRef.current = nextTakeAudios;
    onUpdateEpisode({ scenes: nextScenes, takeAudios: nextTakeAudios }, true);

    if (recordInHistory) {
      for (const sc of nextScenes) {
        if (sliceMap.has(sc.id) && sc.audio) {
          await onRecordHistory(sc, takeAsset.provider, takeAsset.model, takeAsset.voiceLabel);
        }
      }
    }
  };

  const handleGenerateTakeBatch = async (
    takeKey: string,
    label: string,
    scenesToGen: SceneItem[]
  ): Promise<boolean> => {
    const valid = scenesToGen.filter((s) => s.text.trim().length > 0);
    if (valid.length === 0) {
      setFeedback({ type: 'warn', text: `${label} tidak memiliki adegan bersuara.` });
      return false;
    }
    if (activeMode !== 'gemini_tts') {
      setFeedback({ type: 'warn', text: 'Mode Hemat Kuota (1x per Take) aktif untuk Mode B — Gemini TTS.' });
      return false;
    }

    setGeneratingTakeKey(takeKey);
    setFeedback(null);
    try {
      const payloadScenes = valid.map((sc) => ({
        id: sc.id,
        text: sc.text,
        styleInstruction: sc.speaker === 'Narator'
          ? 'Calm, warm Indonesian storyteller narrator with measured pacing and quiet suspense.'
          : activeProfile.styleInstruction,
        emotion: sc.emotion,
        intensity: sc.intensity,
        energy: sc.energy,
        expressiveness: sc.expressiveness,
        speed: sc.speed,
        naturalBreathing: sc.naturalBreathing,
        dramaticPause: sc.dramaticPause,
        comedicTiming: sc.comedicTiming,
        emphasizedWords: sc.emphasizedWords,
        direction: sc.direction,
      }));

      const resp = await fetch('/api/gemini/tts-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenes: payloadScenes,
          model: episode.geminiSettings.model,
          voice: valid[0]?.voiceOverride || episode.geminiSettings.voice,
          styleInstruction: activeProfile.styleInstruction,
        }),
      });
      const data = (await resp.json()) as {
        audioBase64?: string;
        mimeType?: string;
        model?: string;
        voice?: string;
        code?: string;
        message?: string;
        hint?: string;
      };
      if (!resp.ok || !data.audioBase64) {
        if (data.code === 'DAILY_LIMIT') setDailyUsage(recordLocalDailyTtsUsage(0, true));
        const errObj = new Error(data.hint ? `${data.message} ${data.hint}` : data.message || 'Generasi Take gagal.') as Error & { code?: string };
        errObj.code = data.code;
        throw errObj;
      }

      setDailyUsage(recordLocalDailyTtsUsage(1, false));
      const blob = await base64ToBlob(data.audioBase64, data.mimeType || 'audio/wav');
      const detected = await detectTakeCutMarkers(blob, valid);
      const takeAsset: TakeAudioAsset = {
        id: `take-bundle-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        takeKey,
        label,
        sceneIds: valid.map((s) => s.id),
        blob,
        mimeType: data.mimeType || 'audio/wav',
        durationSec: detected.durationSec,
        sampleRate: detected.sampleRate,
        waveform: detected.waveform,
        cuts: detected.cuts,
        provider: 'gemini',
        model: data.model || episode.geminiSettings.model,
        voiceLabel: `Gemini ${data.voice || episode.geminiSettings.voice} (1x Hemat Kuota)`,
        createdAt: new Date().toISOString(),
      };

      await applyTakeSlicesToEpisode(takeAsset, detected.cuts, true);
      setRateLimitHit(false);
      setDailyLimitHit(false);
      setFeedback({
        type: 'ok',
        text: `${label} berhasil dibuat dalam 1 permintaan (${valid.length} adegan dipotong otomatis · ${detected.durationSec.toFixed(1)} dtk). Klik "Atur Potongan" bila ingin menggeser jeda.`,
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghasilkan audio Take.';
      const errCode = (err as { code?: string })?.code;
      const lower = msg.toLowerCase();
      const isDaily = errCode === 'DAILY_LIMIT' || lower.includes('kuota harian') || lower.includes('per day');
      const isRl = isDaily || errCode === 'RATE_LIMIT' || lower.includes('rate limit') || lower.includes('kuota') || lower.includes('429');
      setRateLimitHit(isRl);
      setDailyLimitHit(isDaily);
      setFeedback({ type: 'err', text: msg });
      return false;
    } finally {
      setGeneratingTakeKey(null);
    }
  };

  const sleepWithCountdown = async (seconds: number): Promise<boolean> => {
    for (let s = seconds; s > 0; s--) {
      if (cancelBatchRef.current) {
        setBatchCooldownSec(0);
        return false;
      }
      setBatchCooldownSec(s);
      await new Promise((r) => setTimeout(r, 1000));
    }
    setBatchCooldownSec(0);
    return !cancelBatchRef.current;
  };

  const handleBatchGenerate = async () => {
    setConfirmBatchOpen(false);
    cancelBatchRef.current = false;
    setRateLimitHit(false);
    setDailyLimitHit(false);

    // Strategy 1: Entire episode in 1 single Gemini TTS request
    if (activeMode === 'gemini_tts' && batchStrategy === 'single_episode') {
      if (targetSpokenScenes.length === 0) {
        setFeedback({ type: 'ok', text: 'Semua adegan sudah memiliki audio.' });
        return;
      }
      setBatchProgress({ current: 1, total: 1, label: 'Seluruh Episode' });
      await handleGenerateTakeBatch('FULL_EP', 'Seluruh Episode', targetSpokenScenes);
      setBatchProgress(null);
      return;
    }

    // Strategy 2: 1 request per Take (default quota-saver for Gemini TTS)
    if (activeMode === 'gemini_tts' && batchStrategy === 'per_take') {
      if (targetTakeGroups.length === 0) {
        setFeedback({ type: 'ok', text: 'Semua Take sudah memiliki audio.' });
        return;
      }
      setBatchProgress({ current: 0, total: targetTakeGroups.length });
      let okCount = 0;
      for (let i = 0; i < targetTakeGroups.length; i++) {
        if (cancelBatchRef.current) {
          setFeedback({ type: 'warn', text: `Generasi dihentikan. ${okCount} Take sudah tersimpan.` });
          break;
        }
        const g = targetTakeGroups[i];
        setBatchProgress({ current: i + 1, total: targetTakeGroups.length, label: g.key });
        const ok = await handleGenerateTakeBatch(g.key, g.label, g.targetScenes);
        if (ok) {
          okCount++;
          if (i < targetTakeGroups.length - 1) {
            const cont = await sleepWithCountdown(4);
            if (!cont) {
              setFeedback({ type: 'warn', text: `Generasi dihentikan. ${okCount} Take sudah tersimpan.` });
              break;
            }
          }
        } else {
          break;
        }
      }
      setBatchCooldownSec(0);
      setBatchProgress(null);
      if (okCount === targetTakeGroups.length) {
        setFeedback({ type: 'ok', text: `Selesai! ${okCount} Take berhasil dibuat dengan hemat kuota (${okCount} permintaan API).` });
      }
      return;
    }

    // Strategy 3: 1 request per scene (classic mode / ElevenLabs)
    const targets = targetSpokenScenes;
    if (targets.length === 0) {
      setFeedback({ type: 'ok', text: 'Semua adegan sudah memiliki audio.' });
      return;
    }
    setBatchProgress({ current: 0, total: targets.length });
    let okCount = 0;
    for (let i = 0; i < targets.length; i++) {
      if (cancelBatchRef.current) {
        setFeedback({ type: 'warn', text: `Generasi dihentikan. ${okCount} adegan sudah tersimpan.` });
        break;
      }
      setBatchProgress({ current: i + 1, total: targets.length });
      const ok = await handleGenerateScene(targets[i]);
      if (ok) {
        okCount++;
        if (i < targets.length - 1) {
          const cont = await sleepWithCountdown(activeMode === 'gemini_tts' ? 4 : 1);
          if (!cont) {
            setFeedback({ type: 'warn', text: `Generasi dihentikan. ${okCount} adegan sudah tersimpan.` });
            break;
          }
        }
      } else {
        break;
      }
    }
    setBatchCooldownSec(0);
    setBatchProgress(null);
    if (okCount === targets.length) {
      setFeedback({ type: 'ok', text: `Selesai! ${okCount} adegan berhasil di-generate.` });
    }
  };

  const handleSceneRecording = async (scene: SceneItem, blob: Blob, mimeType: string) => {
    try {
      const { waveform, measured } = await analyzeAudioBlob(blob, 110);
      const asset = {
        id: `rec-${Date.now()}`,
        blob,
        mimeType,
        durationSec: measured.durationSec,
        sampleRate: measured.sampleRate,
        waveform,
        provider: 'recording' as const,
        voiceLabel: 'Rekaman Asli Mikrofon',
        createdAt: new Date().toISOString(),
      };
      const nextHistory = scene.audio ? [scene.audio, ...scene.history].slice(0, 8) : scene.history;
      const updatedScene: SceneItem = {
        ...scene,
        audio: asset,
        trimStart: 0,
        trimEnd: measured.durationSec,
        history: nextHistory,
      };
      onUpdateScene(scene.id, {
        audio: asset,
        trimStart: 0,
        trimEnd: measured.durationSec,
        history: nextHistory,
      });
      await onRecordHistory(updatedScene, 'recording', undefined, 'Rekaman Asli Mikrofon');
      setFeedback({
        type: 'ok',
        text: `Rekaman asli tersimpan pada Adegan ${String(scene.number).padStart(2, '0')} (${measured.durationSec.toFixed(1)} dtk).`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal membaca hasil rekaman.',
      });
    }
  };

  const handleRunAiDirector = async () => {
    if (episode.scenes.length === 0 && !scriptDraft.trim()) return;
    setDirecting(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/gemini/direct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenes: editorTab === 'scenes'
            ? episode.scenes.map((s) => ({ scene: s.number, title: s.title, text: s.text }))
            : [],
          script: editorTab === 'script' ? scriptDraft : '',
          characterDirection: episode.characterPreset.directionPrompt,
          targetDuration: episode.targetDurationSec,
        }),
      });
      const data = (await resp.json()) as {
        summary?: string;
        scenes?: Array<{
          scene: number;
          title: string;
          text: string;
          emotion: EmotionName;
          intensity: number;
          speed: number;
          energy: number;
          expressiveness: number;
          pauseBefore: number;
          pauseAfter: number;
          comedicTiming: boolean;
          dramaticPause: boolean;
          naturalBreathing: boolean;
          emphasizedWords: string[];
          direction: string;
        }>;
        message?: string;
        hint?: string;
      };
      if (!resp.ok || !data.scenes) {
        throw new Error(data.hint ? `${data.message} ${data.hint}` : data.message || 'AI Sutradara Suara gagal.');
      }

      const nextScenes: SceneItem[] = data.scenes.map((rec, idx) => {
        const existing = episode.scenes[idx];
        return {
          ...(existing || {
            id: `scene-${Date.now()}-${idx}`,
            volume: 1.0,
            trimStart: 0,
            trimEnd: 0,
            fadeIn: 0.02,
            fadeOut: 0.04,
            noiseReduction: false,
            normalize: false,
            history: [],
          }),
          number: idx + 1,
          title: rec.title || existing?.title || `Adegan ${idx + 1}`,
          text: existing?.text || rec.text, // Guarantee original words preserved
          emotion: rec.emotion,
          intensity: rec.intensity,
          speed: rec.speed,
          energy: rec.energy,
          expressiveness: rec.expressiveness,
          pauseBefore: rec.pauseBefore,
          pauseAfter: rec.pauseAfter,
          comedicTiming: rec.comedicTiming,
          dramaticPause: rec.dramaticPause,
          naturalBreathing: rec.naturalBreathing,
          emphasizedWords: rec.emphasizedWords || [],
          direction: rec.direction,
        };
      });

      onSetScenes(nextScenes, true);
      setEditorTab('scenes');
      setFeedback({
        type: 'ok',
        text: `AI Sutradara Suara selesai: ${data.summary || `${nextScenes.length} adegan telah diberi arahan emosi.`}`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menjalankan AI Sutradara Suara.',
      });
    } finally {
      setDirecting(false);
    }
  };

  const handleDownloadScene = async (scene: SceneItem) => {
    if (!scene.audio?.blob) return;
    try {
      const rendered = await renderSceneAudio(scene, episode.exportSettings.sampleRate, {
        normalize: episode.exportSettings.normalize,
        peakLimit: episode.exportSettings.peakLimit,
      });
      if (!rendered) return;
      const fmt = episode.exportSettings.format;
      const blob = fmt === 'mp3'
        ? encodeMp3Mono(rendered.samples, episode.exportSettings.sampleRate, 128)
        : encodeWavMono16(rendered.samples, episode.exportSettings.sampleRate);
      const name = `SAIN_EP${episode.episodeNumber.padStart(3, '0')}_SC${String(scene.number).padStart(2, '0')}.${fmt}`;
      triggerDownload(blob, name);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Gagal mengunduh audio adegan.' });
    }
  };

  const handleAddScene = () => {
    const num = episode.scenes.length + 1;
    const newScene: SceneItem = {
      id: `scene-${Date.now()}-${num}`,
      number: num,
      title: `Adegan ${num}`,
      text: '',
      emotion: 'Natural',
      intensity: 65,
      speed: 1.0,
      energy: 70,
      expressiveness: 75,
      pauseBefore: 0.15,
      pauseAfter: 0.35,
      comedicTiming: false,
      dramaticPause: false,
      naturalBreathing: true,
      emphasizedWords: [],
      direction: '',
      volume: 1.0,
      trimStart: 0,
      trimEnd: 0,
      fadeIn: 0.02,
      fadeOut: 0.04,
      noiseReduction: false,
      normalize: false,
      history: [],
    };
    onSetScenes([...episode.scenes, newScene], true);
    onSelectScene(newScene.id);
  };

  const handleSplitScriptToScenes = (mode: 'paragraphs' | 'sentences') => {
    const raw = (editorTab === 'script' ? scriptDraft : fullScriptText).trim();
    if (!raw) return;
    const parts = mode === 'paragraphs'
      ? raw.split(/\n{2,}|\n/).map((s) => s.trim()).filter(Boolean)
      : raw.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);

    const nextScenes: SceneItem[] = parts.map((text, idx) => ({
      id: `scene-split-${Date.now()}-${idx}`,
      number: idx + 1,
      title: `Adegan ${idx + 1}`,
      text,
      emotion: 'Natural',
      intensity: 65,
      speed: 1.0,
      energy: 70,
      expressiveness: 75,
      pauseBefore: 0.15,
      pauseAfter: 0.35,
      comedicTiming: false,
      dramaticPause: false,
      naturalBreathing: true,
      emphasizedWords: [],
      direction: '',
      volume: 1.0,
      trimStart: 0,
      trimEnd: 0,
      fadeIn: 0.02,
      fadeOut: 0.04,
      noiseReduction: false,
      normalize: false,
      history: [],
    }));
    onSetScenes(nextScenes, true);
    setEditorTab('scenes');
    setFeedback({ type: 'ok', text: `Naskah dipecah menjadi ${nextScenes.length} adegan tanpa mengubah kata.` });
  };

  const handleReorderDrop = (targetIndex: number) => {
    if (dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      return;
    }
    const copy = [...episode.scenes];
    const [moved] = copy.splice(dragIndex, 1);
    copy.splice(targetIndex, 0, moved);
    const renumbered = copy.map((sc, i) => ({ ...sc, number: i + 1 }));
    onSetScenes(renumbered, true);
    setDragIndex(null);
  };

  const handleImportTxt = async (file: File | null) => {
    if (!file) return;
    const content = await file.text();
    setScriptDraft(content);
    setEditorTab('script');
    setFeedback({ type: 'ok', text: `File "${file.name}" dimuat ke Editor Naskah.` });
  };

  const rightPanelContent = (
    <div className="flex flex-col gap-5 p-4">
      {/* Active Voice Profile */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#93A2AC]">Profil Suara Aktif</span>
        </div>
        <div className="flex items-center gap-2.5">
          <img
            src={SAIN_AVATAR_URL}
            alt="Sain"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-lg object-cover border border-[#2E373E] shrink-0"
          />
          <select
            value={activeProfile.id}
            onChange={(e) => onSelectActiveProfile(e.target.value)}
            className="flex-1 min-w-0 px-2.5 py-2 text-xs rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] focus:outline-none focus:border-emerald-500/60"
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.language})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Generation Engine Switcher */}
      <div className="flex flex-col gap-2 border-t border-[#252D33] pt-4">
        <span className="text-xs font-semibold text-[#93A2AC]">Mesin Generasi Suara</span>
        <div className="grid grid-cols-1 gap-1.5">
          {([
            { id: 'my_voice', title: 'Mode A — Suara Saya', sub: 'Kloning kustom ElevenLabs' },
            { id: 'gemini_tts', title: 'Mode B — Gemini TTS', sub: 'Style matching (bukan kloning)' },
            { id: 'original_recording', title: 'Mode C — Rekaman Asli', sub: 'Mikrofon lokal (gratis)' },
          ] as const).map((mode) => {
            const active = activeMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onUpdateEpisode({ generationMode: mode.id })}
                className={`text-left px-3 py-2 rounded-lg border transition-colors ${
                  active
                    ? 'bg-emerald-500/12 border-emerald-500/50 text-[#E6EDF0]'
                    : 'bg-[#0E1113] border-[#252D33] text-[#93A2AC] hover:border-[#323D45]'
                }`}
              >
                <div className="text-xs font-semibold flex items-center justify-between gap-2">
                  <span>{mode.title}</span>
                  {mode.id === 'my_voice' && !serverStatus?.elevenlabs.configured && (
                    <span className="text-[10px] text-amber-400 font-normal">Belum diatur</span>
                  )}
                </div>
                <div className="text-[10px] text-[#66757F] mt-0.5">{mode.sub}</div>
              </button>
            );
          })}
        </div>

        {/* Mode-specific controls */}
        {activeMode === 'gemini_tts' && (
          <div className="flex flex-col gap-2.5 mt-2 p-3 rounded-lg bg-[#0E1113] border border-[#252D33] text-xs">
            <p className="text-[11px] text-cyan-300/90 leading-snug">
              Mode pencocokan gaya bicara. Suara bawaan Gemini tidak menyalin identitas asli pembicara unggahan.
            </p>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-[#93A2AC]">Model Gemini TTS</span>
              <select
                value={episode.geminiSettings.model}
                onChange={(e) => onUpdateEpisode({ geminiSettings: { ...episode.geminiSettings, model: e.target.value } })}
                className="px-2.5 py-1.5 rounded bg-[#14181B] border border-[#252D33] text-[#E6EDF0]"
              >
                {(serverStatus?.gemini.ttsModels || [
                  { id: 'gemini-3.8-flash-lite-tts', label: 'Gemini 3.8 Flash Lite TTS' },
                  { id: 'gemini-3.8-flash-tts', label: 'Gemini 3.8 Flash TTS' },
                ]).map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-[#93A2AC]">Suara Bawaan Gemini</span>
              <select
                value={episode.geminiSettings.voice}
                onChange={(e) => onUpdateEpisode({ geminiSettings: { ...episode.geminiSettings, voice: e.target.value } })}
                className="px-2.5 py-1.5 rounded bg-[#14181B] border border-[#252D33] text-[#E6EDF0]"
              >
                {(serverStatus?.gemini.voices || [
                  { id: 'Puck', label: 'Puck', character: 'Santai, ekspresif' },
                  { id: 'Fenrir', label: 'Fenrir', character: 'Tegas, energik' },
                  { id: 'Orus', label: 'Orus', character: 'Hangat, tenang' },
                ]).map((v) => (
                  <option key={v.id} value={v.id}>{v.label} — {v.character}</option>
                ))}
              </select>
            </label>
          </div>
        )}

        {activeMode === 'my_voice' && (
          <div className="flex flex-col gap-2.5 mt-2 p-3 rounded-lg bg-[#0E1113] border border-[#252D33] text-xs">
            {!serverStatus?.elevenlabs.configured ? (
              <p className="text-[11px] text-amber-300 leading-relaxed">
                ELEVENLABS_API_KEY belum terkonfigurasi di server. Tambahkan melalui <strong>Settings &gt; Secrets</strong> untuk menggunakan kloning suara kustom. Aplikasi tidak akan mengganti suara Anda secara diam-diam.
              </p>
            ) : (
              <>
                <div className="text-[11px] text-[#93A2AC]">
                  Voice ID aktif:{' '}
                  <span className="font-mono text-[#E6EDF0]">
                    {activeProfile.elevenlabsVoiceId || 'Belum dipilih'}
                  </span>
                </div>
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-[#93A2AC]">Model ElevenLabs</span>
                  <select
                    value={episode.elevenlabsSettings.model}
                    onChange={(e) => onUpdateEpisode({ elevenlabsSettings: { ...episode.elevenlabsSettings, model: e.target.value } })}
                    className="px-2.5 py-1.5 rounded bg-[#14181B] border border-[#252D33] text-[#E6EDF0]"
                  >
                    <option value="eleven_multilingual_v2">Eleven Multilingual v2</option>
                    <option value="eleven_flash_v2_5">Eleven Flash v2.5</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between text-[11px] text-[#93A2AC]">
                    <span>Stabilitas</span>
                    <span className="font-mono tabular-nums">{Math.round(episode.elevenlabsSettings.stability * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={episode.elevenlabsSettings.stability}
                    onChange={(e) => onUpdateEpisode({ elevenlabsSettings: { ...episode.elevenlabsSettings, stability: Number(e.target.value) } })}
                    className="studio-slider"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between text-[11px] text-[#93A2AC]">
                    <span>Kemiripan Suara</span>
                    <span className="font-mono tabular-nums">{Math.round(episode.elevenlabsSettings.similarityBoost * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={episode.elevenlabsSettings.similarityBoost}
                    onChange={(e) => onUpdateEpisode({ elevenlabsSettings: { ...episode.elevenlabsSettings, similarityBoost: Number(e.target.value) } })}
                    className="studio-slider"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="flex justify-between text-[11px] text-[#93A2AC]">
                    <span>Ekspresi Gaya</span>
                    <span className="font-mono tabular-nums">{Math.round(episode.elevenlabsSettings.style * 100)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={episode.elevenlabsSettings.style}
                    onChange={(e) => onUpdateEpisode({ elevenlabsSettings: { ...episode.elevenlabsSettings, style: Number(e.target.value) } })}
                    className="studio-slider slider-orange"
                  />
                </label>
                <label className="inline-flex items-center gap-2 text-[11px] text-[#CBD5DB] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={episode.elevenlabsSettings.useSpeakerBoost}
                    onChange={(e) => onUpdateEpisode({ elevenlabsSettings: { ...episode.elevenlabsSettings, useSpeakerBoost: e.target.checked } })}
                    className="accent-emerald-500"
                  />
                  Speaker Boost
                </label>
              </>
            )}
          </div>
        )}
      </div>

      {/* Selected Scene Emotion & Delivery Controls */}
      {selectedScene && (
        <div className="flex flex-col gap-3 border-t border-[#252D33] pt-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6EDF0]">
              Arahan Adegan {String(selectedScene.number).padStart(2, '0')}
            </span>
            <span className="text-[11px] text-amber-400 font-medium">{selectedScene.emotion}</span>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[#93A2AC]">Emosi</span>
            <select
              value={selectedScene.emotion}
              onChange={(e) => onUpdateScene(selectedScene.id, { emotion: e.target.value as EmotionName })}
              className="px-2.5 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] focus:outline-none focus:border-amber-500/50"
            >
              {EMOTION_OPTIONS.map((em) => (
                <option key={em} value={em}>{em}</option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-[11px] text-[#93A2AC]">
              <span>Intensitas Emosi</span>
              <span className="font-mono tabular-nums">{selectedScene.intensity}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              disabled={activeMode === 'original_recording'}
              value={selectedScene.intensity}
              onChange={(e) => onUpdateScene(selectedScene.id, { intensity: Number(e.target.value) })}
              className="studio-slider slider-orange"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-[11px] text-[#93A2AC]">
              <span>Kecepatan Bicara</span>
              <span className="font-mono tabular-nums">{selectedScene.speed.toFixed(2)}x</span>
            </span>
            <input
              type="range"
              min={0.75}
              max={1.5}
              step={0.05}
              value={selectedScene.speed}
              onChange={(e) => onUpdateScene(selectedScene.id, { speed: Number(e.target.value) })}
              className="studio-slider"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-[11px] text-[#93A2AC]">
              <span>Energi Vokal</span>
              <span className="font-mono tabular-nums">{selectedScene.energy}</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              disabled={activeMode !== 'gemini_tts'}
              value={selectedScene.energy}
              onChange={(e) => onUpdateScene(selectedScene.id, { energy: Number(e.target.value) })}
              className="studio-slider slider-orange"
            />
            {activeMode !== 'gemini_tts' && (
              <span className="text-[10px] text-[#66757F]">Hanya didukung langsung via instruksi gaya Gemini TTS.</span>
            )}
          </label>

          <label className="flex flex-col gap-1">
            <span className="flex justify-between text-[11px] text-[#93A2AC]">
              <span>Ekspresivitas</span>
              <span className="font-mono tabular-nums">{selectedScene.expressiveness}</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              disabled={activeMode !== 'gemini_tts'}
              value={selectedScene.expressiveness}
              onChange={(e) => onUpdateScene(selectedScene.id, { expressiveness: Number(e.target.value) })}
              className="studio-slider slider-orange"
            />
          </label>

          <div className="flex flex-col gap-1.5 pt-1 text-[11px] text-[#CBD5DB]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={activeMode !== 'gemini_tts'}
                checked={selectedScene.comedicTiming}
                onChange={(e) => onUpdateScene(selectedScene.id, { comedicTiming: e.target.checked })}
                className="accent-amber-500"
              />
              Comedic timing (deadpan)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={activeMode !== 'gemini_tts'}
                checked={selectedScene.dramaticPause}
                onChange={(e) => onUpdateScene(selectedScene.id, { dramaticPause: e.target.checked })}
                className="accent-amber-500"
              />
              Jeda dramatis (suspense)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                disabled={activeMode !== 'gemini_tts'}
                checked={selectedScene.naturalBreathing}
                onChange={(e) => onUpdateScene(selectedScene.id, { naturalBreathing: e.target.checked })}
                className="accent-emerald-500"
              />
              Napas alami
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[#93A2AC]">Kata Ditekankan (pisah koma)</span>
            <input
              disabled={activeMode !== 'gemini_tts'}
              value={selectedScene.emphasizedWords.join(', ')}
              onChange={(e) =>
                onUpdateScene(selectedScene.id, {
                  emphasizedWords: e.target.value.split(',').map((w) => w.trim()).filter(Boolean),
                })
              }
              placeholder="Misal: nggak ada sinyal, kepiting"
              className="px-2.5 py-1.5 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] disabled:opacity-40"
            />
          </label>

          {/* Local Audio Post-Processing */}
          <div className="border-t border-[#252D33] pt-3 flex flex-col gap-1.5 text-[11px] text-[#CBD5DB]">
            <span className="font-medium text-[#93A2AC]">Pemrosesan Audio Klip</span>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={selectedScene.noiseReduction}
                onChange={(e) => onUpdateScene(selectedScene.id, { noiseReduction: e.target.checked })}
                className="accent-cyan-500"
              />
              Redam bising ringan (High-pass + Gate)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={selectedScene.normalize}
                onChange={(e) => onUpdateScene(selectedScene.id, { normalize: e.target.checked })}
                className="accent-cyan-500"
              />
              Normalisasi volume adegan
            </label>
          </div>
        </div>
      )}

      {/* Duration Target */}
      <div className="border-t border-[#252D33] pt-4 flex flex-col gap-2 text-xs">
        <span className="font-semibold text-[#93A2AC]">Target & Ekspor</span>
        <label className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-[#93A2AC]">Target Durasi Video</span>
          <div className="inline-flex items-center gap-1">
            <input
              type="number"
              min={5}
              max={600}
              value={episode.targetDurationSec}
              onChange={(e) => onUpdateEpisode({ targetDurationSec: Math.max(5, Number(e.target.value) || 45) })}
              className="w-16 px-2 py-1 rounded bg-[#0E1113] border border-[#252D33] font-mono tabular-nums text-right text-[#E6EDF0]"
            />
            <span className="text-[11px] text-[#66757F]">dtk</span>
          </div>
        </label>
        <button
          type="button"
          onClick={onOpenExport}
          className="mt-1 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-[#E6EDF0] hover:border-emerald-500/50 transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-emerald-400" />
          Pengaturan Ekspor ({episode.exportSettings.format.toUpperCase()} {episode.exportSettings.sampleRate / 1000} kHz)
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-h-0 flex relative overflow-hidden">
      {/* CENTER PANEL: Editor Narasi */}
      <div className="flex-1 min-w-0 flex flex-col overflow-y-auto px-4 sm:px-6 py-5 gap-4">
        {/* Top Episode Toolbar */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span className="font-mono text-xs text-emerald-400 shrink-0">EP{episode.episodeNumber}</span>
              <input
                value={episode.title}
                onChange={(e) => onUpdateEpisode({ title: e.target.value })}
                aria-label="Judul Episode"
                className="flex-1 min-w-0 bg-transparent text-lg sm:text-xl font-bold tracking-tight text-[#E6EDF0] border-b border-transparent hover:border-[#252D33] focus:border-emerald-500/60 focus:outline-none py-0.5 truncate"
              />
              {episode.pdfGuideUrl && (
                <a
                  href={episode.pdfGuideUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-medium text-cyan-300 hover:text-cyan-200 underline underline-offset-4 whitespace-nowrap shrink-0"
                >
                  PDF Panduan
                </a>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={handleRunAiDirector}
                disabled={directing}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#1A2024] border border-amber-500/40 text-amber-300 hover:bg-amber-500/12 disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                {directing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                AI Sutradara Suara
              </button>
              <button
                type="button"
                disabled={batchProgress === null && generatingSceneId !== null}
                onClick={() => {
                  if (batchProgress) {
                    cancelBatchRef.current = true;
                    return;
                  }
                  if (activeMode === 'original_recording') {
                    setFeedback({ type: 'warn', text: 'Gunakan tombol Rekam pada setiap adegan untuk Mode C.' });
                    return;
                  }
                  setConfirmBatchOpen(true);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg disabled:opacity-40 transition-colors whitespace-nowrap ${
                  batchProgress
                    ? 'bg-amber-500/20 border border-amber-500/60 text-amber-200 hover:bg-amber-500/30'
                    : 'bg-emerald-500 text-[#07130E] hover:bg-emerald-400'
                }`}
              >
                {batchProgress ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {batchCooldownSec > 0
                      ? `Jeda ${batchCooldownSec}d (${batchProgress.current}/${batchProgress.total}) · Batal`
                      : `Memproses ${batchProgress.current}/${batchProgress.total} · Batal`}
                  </>
                ) : (
                  <>
                    <Volume2 className="w-3.5 h-3.5" />
                    Generate Voice-Over
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setMobilePanelOpen(true)}
                className="xl:hidden p-2 rounded-lg bg-[#1A2024] border border-[#2A333A] text-[#E6EDF0]"
                aria-label="Buka panel kontrol suara"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Editor Sub-toolbar */}
          <div className="flex items-center justify-between gap-3 flex-wrap border-b border-[#252D33] pb-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#14181B] border border-[#252D33]">
              <button
                type="button"
                onClick={() => setEditorTab('scenes')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  editorTab === 'scenes' ? 'bg-[#21282D] text-[#E6EDF0]' : 'text-[#93A2AC] hover:text-[#E6EDF0]'
                }`}
              >
                Daftar Adegan ({episode.scenes.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setScriptDraft(fullScriptText);
                  setEditorTab('script');
                }}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  editorTab === 'script' ? 'bg-[#21282D] text-[#E6EDF0]' : 'text-[#93A2AC] hover:text-[#E6EDF0]'
                }`}
              >
                Editor Naskah
              </button>
            </div>

            <div className="flex items-center gap-3 text-[11px] text-[#93A2AC] flex-wrap">
              <span className="font-mono tabular-nums">{totalWords} kata · {totalChars} karakter · ~{formatTimecode(totalEstSec)}</span>
              {activeMode === 'gemini_tts' && (
                <span
                  title="Penghitung lokal permintaan Gemini TTS yang dikirim dari browser ini hari ini (bukan saldo server real-time)."
                  className={`font-mono tabular-nums ${dailyUsage.limitHit || dailyUsage.count >= GEMINI_FREE_TIER_DAILY_LIMIT ? 'text-rose-300' : 'text-emerald-300/90'}`}
                >
                  Sesi hari ini: {dailyUsage.count}/{GEMINI_FREE_TIER_DAILY_LIMIT} Free Tier
                </span>
              )}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={onUndo}
                  className="p-1.5 rounded bg-[#14181B] border border-[#252D33] text-[#93A2AC] hover:text-[#E6EDF0] disabled:opacity-30"
                  title="Undo"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={onRedo}
                  className="p-1.5 rounded bg-[#14181B] border border-[#252D33] text-[#93A2AC] hover:text-[#E6EDF0] disabled:opacity-30"
                  title="Redo"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
                <input
                  ref={fileTxtRef}
                  type="file"
                  accept=".txt,.md"
                  className="hidden"
                  onChange={(e) => handleImportTxt(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  onClick={() => fileTxtRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#14181B] border border-[#252D33] text-[#93A2AC] hover:text-[#E6EDF0]"
                  title="Impor TXT"
                >
                  <Upload className="w-3 h-3" />
                  TXT
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(editorTab === 'script' ? scriptDraft : fullScriptText);
                    setFeedback({ type: 'ok', text: 'Naskah disalin ke clipboard.' });
                  }}
                  className="p-1.5 rounded bg-[#14181B] border border-[#252D33] text-[#93A2AC] hover:text-[#E6EDF0]"
                  title="Salin naskah"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Feedback */}
        {feedback && (
          <div
            className={`rounded-lg px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 flex-wrap border ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                : feedback.type === 'warn'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              <span>{feedback.text}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {dailyLimitHit && (
                <>
                  <a
                    href="https://aistudio.google.com/rate-limit"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded bg-[#1A2024] border border-[#323D45] text-cyan-300 font-medium hover:border-cyan-500/50 transition-colors whitespace-nowrap"
                  >
                    Cek Kuota Google
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateEpisode({ generationMode: 'original_recording' });
                      setDailyLimitHit(false);
                      setRateLimitHit(false);
                      setFeedback({
                        type: 'ok',
                        text: 'Pindah ke Mode C (Rekam Asli) — gratis tanpa batas kuota harian.',
                      });
                    }}
                    className="px-2.5 py-1 rounded bg-emerald-500 text-[#07130E] font-semibold hover:bg-emerald-400 transition-colors whitespace-nowrap"
                  >
                    Pakai Rekam Asli
                  </button>
                </>
              )}
              {rateLimitHit && !dailyLimitHit && activeMode === 'gemini_tts' && episode.geminiSettings.model !== 'gemini-3.8-flash-lite-tts' && (
                <button
                  type="button"
                  onClick={() => {
                    onUpdateEpisode({
                      geminiSettings: { ...episode.geminiSettings, model: 'gemini-3.8-flash-lite-tts' },
                    });
                    setRateLimitHit(false);
                    setFeedback({
                      type: 'ok',
                      text: 'Model diubah ke Gemini 3.8 Flash Lite TTS. Silakan coba Generate lagi.',
                    });
                  }}
                  className="px-2.5 py-1 rounded bg-emerald-500 text-[#07130E] font-semibold hover:bg-emerald-400 transition-colors whitespace-nowrap"
                >
                  Pakai Flash Lite TTS
                </button>
              )}
              <button type="button" onClick={() => setFeedback(null)} className="text-[#93A2AC] hover:text-[#E6EDF0]">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Full Script Editor Tab */}
        {editorTab === 'script' ? (
          <div className="flex flex-col gap-3 flex-1">
            <textarea
              value={scriptDraft}
              onChange={(e) => setScriptDraft(e.target.value)}
              placeholder="Tulis atau tempel naskah lengkap episode di sini..."
              className="w-full flex-1 min-h-[320px] rounded-xl bg-[#14181B] border border-[#252D33] p-4 text-sm leading-relaxed text-[#E6EDF0] focus:outline-none focus:border-emerald-500/60"
            />
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleSplitScriptToScenes('paragraphs')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-[#E6EDF0] hover:border-emerald-500/50"
                >
                  <Scissors className="w-3.5 h-3.5 text-emerald-400" />
                  Pecah Per Baris / Adegan
                </button>
                <button
                  type="button"
                  onClick={() => handleSplitScriptToScenes('sentences')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-[#E6EDF0] hover:border-cyan-500/50"
                >
                  <Scissors className="w-3.5 h-3.5 text-cyan-400" />
                  Pecah Per Kalimat
                </button>
              </div>
              <button
                type="button"
                onClick={() => setScriptDraft('')}
                className="text-xs text-rose-300 hover:text-rose-200"
              >
                Bersihkan Naskah
              </button>
            </div>
          </div>
        ) : (
          /* Scene Cards grouped cleanly by Take */
          <div className="flex flex-col gap-5 pb-4">
            {episode.takeAudios?.FULL_EP && (
              <div className="rounded-lg bg-[#111619] border border-cyan-500/30 px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs">
                <div className="text-[#CBD5DB]">
                  <span className="font-semibold text-cyan-300">Rekaman Utuh Episode Tersedia</span>{' '}
                  <span className="font-mono tabular-nums text-[#93A2AC]">
                    ({episode.takeAudios.FULL_EP.durationSec.toFixed(1)} dtk · {episode.takeAudios.FULL_EP.cuts.length} adegan)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCutterTakeKey('FULL_EP')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#1A2024] border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10"
                >
                  <Scissors className="w-3 h-3" />
                  Atur Potongan Episode
                </button>
              </div>
            )}

            {takeGroups.map((group: TakeGroup) => {
              const savedTake = episode.takeAudios?.[group.key];
              const isGenTake = generatingTakeKey === group.key;
              const doneCount = group.spokenScenes.filter((s) => Boolean(s.audio?.blob)).length;
              return (
                <section key={group.key} className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap border-b border-[#252D33] pb-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <h2 className="text-xs font-bold tracking-wide text-[#E6EDF0] uppercase">
                        {group.label}
                      </h2>
                      <span className="font-mono tabular-nums text-[11px] text-[#93A2AC]">
                        {doneCount}/{group.spokenScenes.length} adegan VO · {group.totalChars} karakter
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {savedTake && (
                        <button
                          type="button"
                          onClick={() => setCutterTakeKey(group.key)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#14181B] border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10"
                        >
                          <Scissors className="w-3 h-3" />
                          Atur Potongan
                        </button>
                      )}
                      {activeMode === 'gemini_tts' && group.spokenScenes.length > 0 && (
                        <button
                          type="button"
                          disabled={isGenTake || batchProgress !== null || generatingTakeKey !== null || generatingSceneId !== null}
                          onClick={() => handleGenerateTakeBatch(group.key, group.label, group.spokenScenes)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
                        >
                          {isGenTake ? <Loader2 className="w-3 h-3 animate-spin" /> : <Volume2 className="w-3 h-3" />}
                          {isGenTake ? 'Memproses...' : 'Generate Take (1x)'}
                        </button>
                      )}
                    </div>
                  </div>

                  {group.scenes.map((scene) => {
                    const idx = episode.scenes.findIndex((s) => s.id === scene.id);
                    const isSelected = scene.id === selectedScene?.id;
                    const isGen = generatingSceneId === scene.id || isGenTake;
                    const isPlaying = playingSceneId === scene.id;
                    const estDur = estimateNarrationSeconds(scene.text, scene.speed);

                    return (
                      <article
                        key={scene.id}
                        draggable
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => handleReorderDrop(idx)}
                        onClick={() => onSelectScene(scene.id)}
                        className={`rounded-xl border p-4 transition-colors flex flex-col gap-3 ${
                          isSelected
                            ? 'bg-[#161B1F] border-emerald-500/50'
                            : 'bg-[#14181B] border-[#252D33] hover:border-[#323D45]'
                        }`}
                      >
                  {/* Card Top Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span
                        className="text-[#66757F] cursor-grab active:cursor-grabbing shrink-0"
                        title="Tarik untuk mengurutkan ulang adegan"
                      >
                        <GripVertical className="w-4 h-4" />
                      </span>
                      <span className="font-mono text-xs font-semibold text-emerald-400 shrink-0">
                        {String(scene.number).padStart(2, '0')}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const nextSpeaker = scene.speaker === 'Narator' ? 'Sain' : 'Narator';
                          onUpdateScene(scene.id, {
                            speaker: nextSpeaker,
                            voiceOverride: nextSpeaker === 'Narator' ? 'Orus' : 'Puck',
                          });
                        }}
                        title="Klik untuk ganti pembicara (SAIN / NARATOR)"
                        className={`text-[10px] font-semibold tracking-wide shrink-0 transition-colors ${
                          scene.speaker === 'Narator'
                            ? 'text-cyan-300 hover:text-cyan-200'
                            : 'text-emerald-300 hover:text-emerald-200'
                        }`}
                      >
                        {scene.speaker === 'Narator' ? 'NARATOR' : 'SAIN'}
                      </button>
                      <span aria-hidden="true" className="text-[#465560] text-xs shrink-0">·</span>
                      <input
                        value={scene.title}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => onUpdateScene(scene.id, { title: e.target.value })}
                        className="bg-transparent text-sm font-semibold text-[#E6EDF0] focus:outline-none border-b border-transparent focus:border-emerald-500/50 min-w-[80px] flex-1"
                      />
                    </div>

                    <div className="flex items-center gap-2.5 text-[11px] shrink-0 flex-wrap">
                      <span className="text-amber-400 font-medium">{scene.emotion} · {scene.intensity}%</span>
                      <span className="font-mono tabular-nums text-[#66757F]">
                        {scene.speed.toFixed(2)}x · jeda {scene.pauseBefore}s/{scene.pauseAfter}s
                      </span>
                      <span className="font-mono tabular-nums text-[#93A2AC]">
                        Est {estDur.toFixed(1)}s{scene.audio ? ` / Aktual ${scene.audio.durationSec.toFixed(1)}s` : ''}
                      </span>
                    </div>
                  </div>

                  {scene.sfxCue && (
                    <p className="text-[11px] font-mono text-cyan-300/90">
                      {scene.sfxCue}
                    </p>
                  )}

                  {/* Narration Text */}
                  <textarea
                    rows={2}
                    value={scene.text}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => onUpdateScene(scene.id, { text: e.target.value })}
                    placeholder="Tulis dialog narasi untuk adegan ini..."
                    className="w-full rounded-lg bg-[#0E1113] border border-[#252D33] px-3 py-2 text-sm text-[#E6EDF0] leading-relaxed focus:outline-none focus:border-emerald-500/50 resize-y"
                  />

                  {scene.direction && (
                    <p className="text-[11px] text-[#93A2AC] italic">
                      Arahan: {scene.direction}
                    </p>
                  )}

                  {/* Real Waveform Preview (only when real audio exists) */}
                  {scene.audio && (
                    <div className="rounded-lg bg-[#0B0E10] border border-[#252D33] px-2.5 py-1.5 flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); togglePlayScene(scene); }}
                        className="w-7 h-7 rounded-md bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 flex items-center justify-center shrink-0"
                        aria-label={isPlaying ? 'Jeda adegan' : 'Putar adegan'}
                      >
                        {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                      </button>
                      <div className="flex-1 min-w-0">
                        <WaveformCanvas
                          peaks={scene.audio.waveform}
                          height={32}
                          progress={playProgress[scene.id] || 0}
                          trimStartRatio={scene.trimStart / Math.max(0.01, scene.audio.durationSec)}
                          trimEndRatio={(scene.trimEnd || scene.audio.durationSec) / Math.max(0.01, scene.audio.durationSec)}
                        />
                      </div>
                      <span className="text-[10px] font-mono text-[#66757F] shrink-0 hidden sm:inline">
                        {scene.audio.provider === 'gemini' ? 'Gemini' : scene.audio.provider === 'elevenlabs' ? 'ElevenLabs' : 'Mikrofon'}
                      </span>
                    </div>
                  )}

                  {/* Action Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={isGen || batchProgress !== null || !scene.text.trim()}
                        title={!scene.text.trim() ? 'Adegan tanpa dialog (dilewati saat Generate)' : undefined}
                        onClick={(e) => { e.stopPropagation(); handleGenerateScene(scene); }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-emerald-300 hover:border-emerald-500/60 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        {isGen ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        {!scene.text.trim() ? 'Tanpa VO' : scene.audio ? 'Regenerate' : 'Generate'}
                      </button>

                      <div onClick={(e) => e.stopPropagation()}>
                        <MicRecorderWidget
                          compact
                          label="Rekam"
                          onRecorded={(blob, _dur, mime) => handleSceneRecording(scene, blob, mime)}
                        />
                      </div>

                      {scene.audio && (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleDownloadScene(scene); }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-lg bg-[#0E1113] border border-[#252D33] text-[#93A2AC] hover:text-[#E6EDF0]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Unduh
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = episode.scenes
                          .filter((s) => s.id !== scene.id)
                          .map((s, i) => ({ ...s, number: i + 1 }));
                        onSetScenes(next, true);
                      }}
                      className="p-1.5 rounded-lg text-[#66757F] hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                      aria-label="Hapus adegan"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                      </article>
                    );
                  })}
                </section>
              );
            })}

            <button
              type="button"
              onClick={handleAddScene}
              className="rounded-xl border border-dashed border-[#323D45] py-3 text-xs font-medium text-[#93A2AC] hover:text-emerald-300 hover:border-emerald-500/50 inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Tambah Adegan Baru
            </button>
          </div>
        )}
      </div>

      {/* RIGHT PANEL (Desktop) */}
      <aside className="hidden xl:block w-80 shrink-0 border-l border-[#252D33] bg-[#121619] overflow-y-auto">
        {rightPanelContent}
      </aside>

      {/* RIGHT PANEL (Mobile Drawer) */}
      {mobilePanelOpen && (
        <div className="fixed inset-0 z-50 xl:hidden flex justify-end bg-black/70">
          <div className="w-80 max-w-[90vw] bg-[#121619] border-l border-[#252D33] h-full overflow-y-auto flex flex-col">
            <div className="px-4 py-3 border-b border-[#252D33] flex items-center justify-between">
              <span className="text-sm font-semibold text-[#E6EDF0]">Kontrol Suara</span>
              <button
                type="button"
                onClick={() => setMobilePanelOpen(false)}
                className="p-1.5 rounded-lg text-[#93A2AC] hover:text-[#E6EDF0]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {rightPanelContent}
          </div>
        </div>
      )}

      {/* Confirmation Modal Before Batch Generation */}
      {confirmBatchOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-xl bg-[#14181B] border border-[#2A333A] p-5 flex flex-col gap-4">
            <h3 className="text-base font-semibold text-[#E6EDF0]">Konfirmasi Generasi Massal</h3>

            {activeMode === 'gemini_tts' && (
              <div className="flex flex-col gap-2 text-xs">
                <span className="text-[#93A2AC] font-medium">Pilih Strategi Hemat Kuota</span>
                <label className={`rounded-lg border p-3 cursor-pointer flex items-start gap-2.5 ${batchStrategy === 'per_take' ? 'bg-emerald-500/10 border-emerald-500/50' : 'bg-[#0E1113] border-[#252D33]'}`}>
                  <input
                    type="radio"
                    name="batchStrategy"
                    checked={batchStrategy === 'per_take'}
                    onChange={() => setBatchStrategy('per_take')}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <div>
                    <div className="font-semibold text-[#E6EDF0]">Per Take · Direkomendasikan ({targetTakeGroups.length} permintaan)</div>
                    <div className="text-[11px] text-[#93A2AC] mt-0.5">Mengirim 1 Take penuh per panggilan dengan arahan emosi tiap adegan, lalu otomatis dipotong per adegan.</div>
                  </div>
                </label>

                <label className={`rounded-lg border p-3 flex items-start gap-2.5 ${!canSingleEpisode ? 'opacity-45 cursor-not-allowed bg-[#0E1113] border-[#252D33]' : batchStrategy === 'single_episode' ? 'bg-emerald-500/10 border-emerald-500/50 cursor-pointer' : 'bg-[#0E1113] border-[#252D33] cursor-pointer'}`}>
                  <input
                    type="radio"
                    name="batchStrategy"
                    disabled={!canSingleEpisode}
                    checked={batchStrategy === 'single_episode'}
                    onChange={() => setBatchStrategy('single_episode')}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <div>
                    <div className="font-semibold text-[#E6EDF0]">Seluruh Episode Sekali Jalan (1 permintaan)</div>
                    <div className="text-[11px] text-[#93A2AC] mt-0.5">
                      {canSingleEpisode
                        ? 'Paling hemat untuk kuota Free Tier 10/hari. Semua adegan bersuara dibuat sekaligus lalu dipotong lokal.'
                        : `Total teks (${singleEpisodeChars.toLocaleString('id-ID')} karakter) melebihi batas 4.800 karakter. Gunakan Per Take.`}
                    </div>
                  </div>
                </label>

                <label className={`rounded-lg border p-3 cursor-pointer flex items-start gap-2.5 ${batchStrategy === 'per_scene' ? 'bg-emerald-500/10 border-emerald-500/50' : 'bg-[#0E1113] border-[#252D33]'}`}>
                  <input
                    type="radio"
                    name="batchStrategy"
                    checked={batchStrategy === 'per_scene'}
                    onChange={() => setBatchStrategy('per_scene')}
                    className="mt-0.5 accent-emerald-500"
                  />
                  <div>
                    <div className="font-semibold text-[#E6EDF0]">Per Adegan ({targetSpokenScenes.length} permintaan)</div>
                    <div className="text-[11px] text-[#93A2AC] mt-0.5">Paling presisi untuk revisi atau API key berbayar. Cepat menghabiskan kuota Free Tier.</div>
                  </div>
                </label>
              </div>
            )}

            <div className="rounded-lg bg-[#0E1113] border border-[#252D33] p-3 text-xs text-[#93A2AC] space-y-1">
              <div>Perkiraan penggunaan: <strong className="text-[#E6EDF0]">{estimatedBatchCost.label}</strong></div>
              <div>Adegan diproses: <strong className="text-[#E6EDF0]">{estimatedBatchCost.sceneCount} adegan bersuara</strong></div>
              <div>Profil aktif: <strong className="text-[#E6EDF0]">{activeProfile.name}</strong></div>
              {activeMode === 'gemini_tts' && estimatedBatchCost.reqCount > 1 && (
                <div>Jeda aman antar permintaan: <strong className="text-[#E6EDF0]">4 detik</strong> (mencegah rate limit)</div>
              )}
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[#CBD5DB] cursor-pointer">
              <input
                type="checkbox"
                checked={skipGenerated}
                onChange={(e) => setSkipGenerated(e.target.checked)}
                className="accent-emerald-500 w-4 h-4"
              />
              Lewati adegan yang sudah memiliki audio (lanjutkan sisa adegan)
            </label>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmBatchOpen(false)}
                className="px-3.5 py-2 text-xs rounded-lg border border-[#323D45] text-[#CBD5DB] hover:bg-[#1E252A]"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={estimatedBatchCost.sceneCount === 0}
                onClick={handleBatchGenerate}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 disabled:opacity-40"
              >
                Mulai Generate ({estimatedBatchCost.reqCount}x)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Take Waveform Cutter Modal (0 API calls) */}
      <TakeCutterModal
        open={Boolean(cutterTakeKey && episode.takeAudios?.[cutterTakeKey])}
        takeAsset={cutterTakeKey ? episode.takeAudios?.[cutterTakeKey] || null : null}
        scenes={episode.scenes}
        onClose={() => setCutterTakeKey(null)}
        onApplyCuts={async (takeAsset, cuts) => {
          await applyTakeSlicesToEpisode(takeAsset, cuts, false);
          setFeedback({
            type: 'ok',
            text: `Potongan ${takeAsset.label} diperbarui ke ${cuts.length} adegan tanpa panggilan API tambahan.`,
          });
        }}
      />
    </div>
  );
};
