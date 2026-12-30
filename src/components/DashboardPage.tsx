import React from 'react';
import {
  ArrowRight,
  Mic,
  FileAudio,
  Layers,
  AudioWaveform,
  Plus,
} from 'lucide-react';
import type {
  EpisodeProject,
  NavPage,
  ReferenceSample,
  ServerStatus,
  VoiceProfile,
} from '../types/studio';
import {
  LOST_ISLAND_BANNER_URL,
  SAIN_AVATAR_URL,
  formatTimecode,
} from '../data/defaults';
import { computeEpisodeTimings } from '../lib/audioEngine';

interface DashboardPageProps {
  episodes: EpisodeProject[];
  activeEpisode: EpisodeProject;
  activeProfile: VoiceProfile;
  samples: ReferenceSample[];
  serverStatus: ServerStatus | null;
  onNavigate: (page: NavPage) => void;
  onSelectEpisode: (episodeId: string) => void;
  onCreateEpisode: () => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  episodes,
  activeEpisode,
  activeProfile,
  samples,
  serverStatus,
  onNavigate,
  onSelectEpisode,
  onCreateEpisode,
}) => {
  const totalSampleSec = samples.reduce(
    (sum, s) => sum + Math.max(0, (s.trimEnd || s.durationSec) - s.trimStart),
    0
  );
  const generatedScenes = activeEpisode.scenes.filter((s) => Boolean(s.audio?.blob)).length;
  const activeTimings = computeEpisodeTimings(activeEpisode);

  return (
    <div className="p-5 sm:p-7 max-w-6xl mx-auto flex flex-col gap-7">
      {/* Hero Banner */}
      <section className="relative rounded-2xl overflow-hidden border border-[#252D33] bg-[#14181B]">
        <div className="relative h-56 sm:h-64 w-full">
          <img
            src={LOST_ISLAND_BANNER_URL}
            alt="Ilustrasi pulau tropis misterius SAIN The Lost Island"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0E1113] via-[#0E1113]/65 to-[#0E1113]/20" />
          <div className="absolute inset-0 p-6 sm:p-8 flex flex-col justify-end gap-3">
            <div className="flex items-center gap-3 text-xs text-emerald-300/90 font-medium">
              <span>SAIN — The Lost Island</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#CBD5DB]">Studio Produksi Voice-Over</span>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="max-w-2xl">
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E6EDF0]">
                  Selamat datang kembali di SAIN Voice Studio
                </h1>
                <p className="text-sm text-[#B8C4CC] mt-1.5 leading-relaxed">
                  Kelola referensi suara asli Anda, arahkan emosi per adegan dengan AI Sutradara Suara, dan produksi narasi Bahasa Indonesia konsisten lintas episode.
                </p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate('studio')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 transition-colors whitespace-nowrap"
                >
                  Buka Studio Suara
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={onCreateEpisode}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium rounded-lg bg-[#14181B]/90 border border-[#323D45] text-[#E6EDF0] hover:bg-[#1E252A] transition-colors whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Episode Baru
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Studio Summary Strip (real data only) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#14181B] border border-[#252D33] p-4 flex flex-col gap-1">
          <span className="text-xs text-[#93A2AC]">Episode Tersimpan</span>
          <span className="text-2xl font-semibold font-mono tabular-nums text-[#E6EDF0]">
            {episodes.length}
          </span>
          <span className="text-[11px] text-[#66757F]">Lokal di browser (IndexedDB)</span>
        </div>

        <div className="rounded-xl bg-[#14181B] border border-[#252D33] p-4 flex flex-col gap-1">
          <span className="text-xs text-[#93A2AC]">Audio Episode Aktif</span>
          <span className="text-2xl font-semibold font-mono tabular-nums text-cyan-300">
            {generatedScenes}/{activeEpisode.scenes.length}
          </span>
          <span className="text-[11px] text-[#66757F]">
            Durasi estimasi {formatTimecode(activeTimings.totalEstimatedSec)}
          </span>
        </div>

        <div className="rounded-xl bg-[#14181B] border border-[#252D33] p-4 flex flex-col gap-1">
          <span className="text-xs text-[#93A2AC]">Sampel Referensi</span>
          <span className="text-2xl font-semibold font-mono tabular-nums text-emerald-400">
            {Math.round(totalSampleSec)} dtk
          </span>
          <span className="text-[11px] text-[#66757F]">
            {samples.length} file · ideal 60–180 dtk
          </span>
        </div>

        <div className="rounded-xl bg-[#14181B] border border-[#252D33] p-4 flex flex-col gap-1">
          <span className="text-xs text-[#93A2AC]">Status Penyedia AI</span>
          <span className="text-sm font-semibold text-[#E6EDF0] pt-1">
            Gemini: {serverStatus?.gemini.configured ? 'Terhubung' : 'Belum diatur'}
          </span>
          <span className="text-[11px] text-[#66757F]">
            Mode A (ElevenLabs): {serverStatus?.elevenlabs.configured ? 'Terhubung' : 'Belum diatur'}
          </span>
        </div>
      </section>

      {/* Active Profile & Workflow Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Active Episode Quick Open */}
        <section className="lg:col-span-2 rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#E6EDF0]">Episode Terbaru</h2>
              <p className="text-xs text-[#93A2AC] mt-0.5">
                Lanjutkan penyuntingan naskah atau generasi adegan.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('episode')}
              className="text-xs text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap"
            >
              Lihat semua
            </button>
          </div>

          <div className="divide-y divide-[#252D33] border border-[#252D33] rounded-lg overflow-hidden">
            {episodes.slice(0, 5).map((ep) => {
              const readyCount = ep.scenes.filter((s) => Boolean(s.audio?.blob)).length;
              const isCurrent = ep.id === activeEpisode.id;
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => {
                    onSelectEpisode(ep.id);
                    onNavigate('studio');
                  }}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between gap-4 transition-colors ${
                    isCurrent ? 'bg-emerald-500/8 hover:bg-emerald-500/12' : 'bg-[#0E1113] hover:bg-[#191F24]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium text-[#E6EDF0]">
                      <span className="font-mono text-xs text-emerald-400">EP{ep.episodeNumber}</span>
                      <span className="truncate">{ep.title}</span>
                    </div>
                    <p className="text-xs text-[#66757F] mt-0.5">
                      {ep.scenes.length} adegan · Target {ep.targetDurationSec} dtk · {readyCount} memiliki audio
                    </p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#66757F] shrink-0" />
                </button>
              );
            })}
          </div>
        </section>

        {/* Active Character Card */}
        <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <img
              src={SAIN_AVATAR_URL}
              alt="Avatar karakter Sain"
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-xl object-cover border border-[#2E373E] shrink-0"
            />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#E6EDF0] truncate">{activeProfile.name}</h2>
              <p className="text-xs text-[#93A2AC] truncate">
                {activeProfile.speakingStyle} · {activeProfile.language}
              </p>
            </div>
          </div>

          <div className="text-xs text-[#93A2AC] space-y-1.5 border-t border-[#252D33] pt-3">
            <div className="flex justify-between gap-2">
              <span>Sumber Suara</span>
              <span className="text-[#E6EDF0] text-right">{activeProfile.voiceSource}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Mode Aktif</span>
              <span className="text-emerald-300 text-right">
                {activeProfile.generationMode === 'my_voice'
                  ? 'Mode A — Suara Saya'
                  : activeProfile.generationMode === 'gemini_tts'
                    ? 'Mode B — Gemini TTS'
                    : 'Mode C — Rekaman Asli'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Aksen</span>
              <span className="text-[#E6EDF0] text-right truncate max-w-[160px]">{activeProfile.accent}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 pt-2 border-t border-[#252D33]">
            <button
              type="button"
              onClick={() => onNavigate('referensi')}
              className="inline-flex items-center justify-between px-3 py-2 text-xs rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] hover:border-emerald-500/40 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Mic className="w-3.5 h-3.5 text-emerald-400" />
                Referensi Suara & Analisis
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#66757F]" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('profil')}
              className="inline-flex items-center justify-between px-3 py-2 text-xs rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] hover:border-cyan-500/40 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <AudioWaveform className="w-3.5 h-3.5 text-cyan-400" />
                Preset Karakter Sain
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#66757F]" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('pengaturan')}
              className="inline-flex items-center justify-between px-3 py-2 text-xs rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] hover:border-amber-500/40 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Layers className="w-3.5 h-3.5 text-amber-400" />
                Pengaturan API & Penyimpanan
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#66757F]" />
            </button>
          </div>
        </section>
      </div>

      {/* Mode Explanation Row */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-[#252D33] pt-6">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
            <Mic className="w-3.5 h-3.5" />
            Mode A — Suara Saya (Prioritas)
          </div>
          <p className="text-xs text-[#93A2AC] leading-relaxed">
            Integrasi kloning suara kustom resmi ElevenLabs untuk menjaga identitas suara asli Anda lintas episode dalam Bahasa Indonesia.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-cyan-400">
            <AudioWaveform className="w-3.5 h-3.5" />
            Mode B — Gemini TTS (Style Matching)
          </div>
          <p className="text-xs text-[#93A2AC] leading-relaxed">
            Sintesis suara bawaan resmi Gemini (Puck, Fenrir, Orus, dll.) dengan arahan gaya dari hasil analisis suara Anda. Bukan kloning identitas.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
            <FileAudio className="w-3.5 h-3.5" />
            Mode C — Rekaman Asli
          </div>
          <p className="text-xs text-[#93A2AC] leading-relaxed">
            Rekam narasi asli langsung dari mikrofon dengan trim, peredam bising, normalisasi, fade, dan ekspor WAV/MP3 tanpa perlu API berbayar.
          </p>
        </div>
      </section>
    </div>
  );
};
