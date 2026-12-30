export type NavPage =
  | 'dashboard'
  | 'studio'
  | 'referensi'
  | 'profil'
  | 'episode'
  | 'riwayat'
  | 'pengaturan';

export type GenerationMode = 'my_voice' | 'gemini_tts' | 'original_recording';

export type EmotionName =
  | 'Natural'
  | 'Santai'
  | 'Bingung'
  | 'Kelelahan'
  | 'Panik'
  | 'Takut'
  | 'Terkejut'
  | 'Bahagia'
  | 'Antusias'
  | 'Kesal'
  | 'Sedih'
  | 'Khawatir'
  | 'Penasaran'
  | 'Misterius'
  | 'Tegang'
  | 'Serius'
  | 'Sarkastik'
  | 'Komedi Datar'
  | 'Pasrah'
  | 'Berbisik'
  | 'Dramatis'
  | 'Mengeluh'
  | 'Optimistis'
  | 'Percaya Diri';

export interface CharacterPreset {
  id: string;
  name: string;
  directionPrompt: string;
  language: string;
  narrationStyle: string;
  speed: number;
  energy: number;
  expressiveness: number;
  humor: number;
  naturalness: 'Rendah' | 'Sedang' | 'Tinggi';
  voiceConsistency: 'Standar' | 'Tinggi';
  backgroundMusic: boolean;
  soundEffects: boolean;
}

export interface MeasuredAudioStats {
  durationSec: number;
  sampleRate: number;
  channels: number;
  avgPitchHz: number;
  pitchVariationHz: number;
  speakingRateWpm: number;
  pauseRatioPercent: number;
  vocalEnergyDb: number;
  noiseFloorDb: number;
  peakDb: number;
  clippedSamples: number;
  qualityVerdict: 'Sangat Baik' | 'Baik' | 'Perlu Perbaikan' | 'Terlalu Bising';
  qualityNotes: string[];
}

export interface AiVoiceAnalysis {
  accent: string;
  speakingPersonality: string;
  emotionalRange: string;
  vocalTexture: string;
  casualSpeechPatterns: string;
  storytellingStyle: string;
  recommendedGeminiVoice: string;
  geminiStyleInstruction: string;
  transcriptSnippet?: string;
  recordingNotes?: string;
  analyzedAt: string;
  sourceFile?: string;
}

export interface ReferenceSample {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  trimStart: number;
  trimEnd: number;
  blob: Blob;
  waveform: number[];
  measured: MeasuredAudioStats;
  source: 'upload' | 'recording';
  createdAt: string;
}

export interface VoiceProfile {
  id: string;
  name: string;
  language: string;
  speakingStyle: string;
  character: string;
  accent: string;
  voiceSource: string;
  generationMode: GenerationMode;
  elevenlabsVoiceId?: string;
  elevenlabsModel?: string;
  geminiVoice?: string;
  geminiModel?: string;
  styleInstruction: string;
  consentConfirmed: boolean;
  consentTimestamp?: string;
  aiAnalysis?: AiVoiceAnalysis;
  sampleIds: string[];
  updatedAt: string;
}

export interface SceneAudioAsset {
  id: string;
  blob: Blob;
  mimeType: string;
  durationSec: number;
  sampleRate: number;
  waveform: number[];
  provider: 'elevenlabs' | 'gemini' | 'recording';
  model?: string;
  voiceLabel?: string;
  createdAt: string;
}

export interface SceneItem {
  id: string;
  number: number;
  title: string;
  text: string;
  emotion: EmotionName;
  intensity: number; // 0-100
  speed: number; // 0.75-1.50
  energy: number; // 0-100
  expressiveness: number; // 0-100
  pauseBefore: number; // seconds
  pauseAfter: number; // seconds
  comedicTiming: boolean;
  dramaticPause: boolean;
  naturalBreathing: boolean;
  emphasizedWords: string[];
  direction: string;
  speaker?: 'Sain' | 'Narator';
  voiceOverride?: string;
  sfxCue?: string;
  // Audio clip & timeline controls
  volume: number; // 0-1.5
  trimStart: number; // seconds
  trimEnd: number; // 0 means full length
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  noiseReduction: boolean;
  normalize: boolean;
  audio?: SceneAudioAsset;
  history: SceneAudioAsset[];
}

export interface TakeCutMarker {
  sceneId: string;
  startSec: number;
  endSec: number;
}

export interface TakeAudioAsset {
  id: string;
  takeKey: string;
  label: string;
  sceneIds: string[];
  blob: Blob;
  mimeType: string;
  durationSec: number;
  sampleRate: number;
  waveform: number[];
  cuts: TakeCutMarker[];
  provider: 'gemini' | 'elevenlabs';
  model?: string;
  voiceLabel?: string;
  createdAt: string;
}

export interface EpisodeProject {
  id: string;
  series: string;
  episodeNumber: string;
  title: string;
  targetDurationSec: number;
  pdfGuideUrl?: string;
  voiceProfileId: string;
  generationMode: GenerationMode;
  scenes: SceneItem[];
  takeAudios?: Record<string, TakeAudioAsset>;
  characterPreset: CharacterPreset;
  elevenlabsSettings: {
    stability: number;
    similarityBoost: number;
    style: number;
    useSpeakerBoost: boolean;
    model: string;
  };
  geminiSettings: {
    voice: string;
    model: string;
  };
  exportSettings: {
    format: 'wav' | 'mp3';
    sampleRate: 24000 | 44100 | 48000;
    normalize: boolean;
    peakLimit: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface HistoryEntry {
  id: string;
  episodeId: string;
  episodeTitle: string;
  sceneId: string;
  sceneNumber: number;
  sceneTitle: string;
  textPreview: string;
  emotion: EmotionName;
  provider: 'elevenlabs' | 'gemini' | 'recording';
  model?: string;
  voiceLabel?: string;
  durationSec: number;
  mimeType: string;
  blob: Blob;
  waveform: number[];
  sampleRate: number;
  createdAt: string;
}

export interface ServerStatus {
  gemini: {
    configured: boolean;
    ttsModels: Array<{
      id: string;
      label: string;
      description: string;
      supportsVocalBursts: boolean;
      estimatedCostPer1kCharsUsd: number;
    }>;
    directorModel: string;
    analysisModel: string;
    transcribeModel: string;
    voices: Array<{
      id: string;
      label: string;
      character: string;
    }>;
  };
  elevenlabs: {
    configured: boolean;
    models: Array<{
      id: string;
      label: string;
      description: string;
      estimatedCreditsPerChar: number;
    }>;
    supportsCloning: boolean;
    supportsIndonesian: boolean;
  };
}

export interface ElevenLabsVoice {
  voiceId: string;
  name: string;
  category: string;
  description: string;
  previewUrl: string;
  labels: Record<string, string>;
}

export interface StudioSettings {
  defaultVoiceProfileId: string;
  defaultGenerationMode: GenerationMode;
  defaultFormat: 'wav' | 'mp3';
  defaultSampleRate: 24000 | 44100 | 48000;
  defaultLanguage: string;
  defaultGeminiModel: string;
  defaultGeminiVoice: string;
  defaultElevenLabsModel: string;
}
