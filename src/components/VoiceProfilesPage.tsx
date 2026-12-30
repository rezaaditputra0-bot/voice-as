import React, { useEffect, useState } from 'react';
import {
  Plus,
  Trash2,
  Check,
  RefreshCw,
  Loader2,
  AlertCircle,
  Save,
} from 'lucide-react';
import type {
  CharacterPreset,
  ElevenLabsVoice,
  ServerStatus,
  VoiceProfile,
} from '../types/studio';
import { DEFAULT_CHARACTER_PRESET, SAIN_AVATAR_URL } from '../data/defaults';

interface VoiceProfilesPageProps {
  profiles: VoiceProfile[];
  activeProfileId: string;
  characterPreset: CharacterPreset;
  serverStatus: ServerStatus | null;
  onSelectActiveProfile: (id: string) => void;
  onSaveProfile: (profile: VoiceProfile) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onUpdateCharacterPreset: (patch: Partial<CharacterPreset>) => void;
}

export const VoiceProfilesPage: React.FC<VoiceProfilesPageProps> = ({
  profiles,
  activeProfileId,
  characterPreset,
  serverStatus,
  onSelectActiveProfile,
  onSaveProfile,
  onDeleteProfile,
  onUpdateCharacterPreset,
}) => {
  const [editing, setEditing] = useState<VoiceProfile | null>(
    profiles.find((p) => p.id === activeProfileId) || profiles[0] || null
  );
  const [elevenVoices, setElevenVoices] = useState<ElevenLabsVoice[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  useEffect(() => {
    const found = profiles.find((p) => p.id === activeProfileId);
    if (found && (!editing || editing.id !== found.id)) {
      setEditing({ ...found });
    }
  }, [activeProfileId, profiles]);

  const fetchElevenVoices = async () => {
    if (!serverStatus?.elevenlabs.configured) return;
    setLoadingVoices(true);
    setVoiceError(null);
    try {
      const resp = await fetch('/api/elevenlabs/voices');
      const data = (await resp.json()) as { voices?: ElevenLabsVoice[]; message?: string };
      if (!resp.ok) throw new Error(data.message || 'Gagal memuat daftar suara ElevenLabs.');
      setElevenVoices(data.voices || []);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Gagal memuat suara ElevenLabs.');
    } finally {
      setLoadingVoices(false);
    }
  };

  useEffect(() => {
    if (serverStatus?.elevenlabs.configured) {
      fetchElevenVoices();
    }
  }, [serverStatus?.elevenlabs.configured]);

  const handleCreateProfile = async () => {
    const newProfile: VoiceProfile = {
      id: `profile-${Date.now()}`,
      name: `Profil Baru ${profiles.length + 1}`,
      language: 'Bahasa Indonesia',
      speakingStyle: 'Casual Storytelling',
      character: 'Pria Dewasa Muda',
      accent: 'Berdasarkan rekaman yang diunggah',
      voiceSource: 'Suara Asli Pengguna',
      generationMode: 'gemini_tts',
      geminiVoice: 'Puck',
      geminiModel: 'gemini-3.8-flash-lite-tts',
      elevenlabsModel: 'eleven_multilingual_v2',
      styleInstruction: editing?.styleInstruction || '',
      consentConfirmed: false,
      sampleIds: [],
      updatedAt: new Date().toISOString(),
    };
    await onSaveProfile(newProfile);
    onSelectActiveProfile(newProfile.id);
    setEditing(newProfile);
  };

  const handleSaveEditing = async () => {
    if (!editing) return;
    await onSaveProfile({ ...editing, updatedAt: new Date().toISOString() });
    setSavedNote('Profil suara disimpan.');
    setTimeout(() => setSavedNote(null), 2000);
  };

  const handleDeleteElevenVoice = async (voiceId: string, name: string) => {
    try {
      const resp = await fetch(`/api/elevenlabs/voices/${encodeURIComponent(voiceId)}`, {
        method: 'DELETE',
      });
      const data = (await resp.json()) as { message?: string };
      if (!resp.ok) throw new Error(data.message || 'Gagal menghapus suara di ElevenLabs.');
      setElevenVoices((list) => list.filter((v) => v.voiceId !== voiceId));
      setSavedNote(`Suara "${name}" dihapus dari ElevenLabs.`);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Gagal menghapus suara.');
    }
  };

  return (
    <div className="p-5 sm:p-7 max-w-6xl mx-auto flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF0]">Profil Suara & Karakter</h1>
          <p className="text-sm text-[#93A2AC] mt-1">
            Kelola profil suara reusable agar identitas narasi Sain konsisten di setiap episode.
          </p>
        </div>
        <button
          type="button"
          onClick={handleCreateProfile}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Profil Baru
        </button>
      </div>

      {/* Profile Selector Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {profiles.map((p) => {
          const isActive = p.id === activeProfileId;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                onSelectActiveProfile(p.id);
                setEditing({ ...p });
              }}
              className={`text-left rounded-xl p-4 border transition-colors flex flex-col gap-2.5 ${
                isActive
                  ? 'bg-emerald-500/8 border-emerald-500/50'
                  : 'bg-[#14181B] border-[#252D33] hover:border-[#323D45]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src={SAIN_AVATAR_URL}
                    alt={p.name}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-lg object-cover border border-[#2E373E] shrink-0"
                  />
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[#E6EDF0] truncate">{p.name}</h3>
                    <span className="text-[11px] text-[#93A2AC] block truncate">{p.speakingStyle}</span>
                  </div>
                </div>
                {isActive && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
              </div>
              <div className="text-[11px] text-[#66757F]">
                {p.language} · {p.character} · {p.generationMode === 'my_voice' ? 'Mode A' : p.generationMode === 'gemini_tts' ? 'Mode B' : 'Mode C'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Profile Editor */}
      {editing && (
        <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-base font-semibold text-[#E6EDF0]">Edit Profil: {editing.name}</h2>
            <div className="flex items-center gap-2">
              {profiles.length > 1 && (
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteProfile(editing.id);
                    const next = profiles.find((p) => p.id !== editing.id) || null;
                    setEditing(next);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-[#323D45] text-rose-300 hover:bg-rose-500/10 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveEditing}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400 transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan Profil
              </button>
            </div>
          </div>

          {savedNote && <p className="text-xs text-emerald-300">{savedNote}</p>}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <label className="flex flex-col gap-1.5">
              <span className="text-[#93A2AC]">Nama Profil</span>
              <input
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] focus:outline-none focus:border-emerald-500/50"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[#93A2AC]">Bahasa</span>
              <input
                value={editing.language}
                onChange={(e) => setEditing({ ...editing, language: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[#93A2AC]">Gaya Bicara</span>
              <input
                value={editing.speakingStyle}
                onChange={(e) => setEditing({ ...editing, speakingStyle: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[#93A2AC]">Karakter</span>
              <input
                value={editing.character}
                onChange={(e) => setEditing({ ...editing, character: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[#93A2AC]">Aksen</span>
              <input
                value={editing.accent}
                onChange={(e) => setEditing({ ...editing, accent: e.target.value })}
                className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0]"
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[#93A2AC]">ElevenLabs Custom Voice ID</span>
              <input
                value={editing.elevenlabsVoiceId || ''}
                onChange={(e) => setEditing({ ...editing, elevenlabsVoiceId: e.target.value.trim() })}
                placeholder="Misal: pNInz6obpgDQGcFmaJgB"
                className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] font-mono text-[#E6EDF0]"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1.5 text-xs">
            <span className="text-[#93A2AC]">Instruksi Gaya Gemini TTS (Style Matching)</span>
            <textarea
              rows={3}
              value={editing.styleInstruction}
              onChange={(e) => setEditing({ ...editing, styleInstruction: e.target.value })}
              className="px-3 py-2 rounded-lg bg-[#0E1113] border border-[#252D33] text-[#E6EDF0] leading-relaxed focus:outline-none focus:border-emerald-500/50"
            />
          </label>
        </section>
      )}

      {/* ElevenLabs Library */}
      <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF0]">Daftar Suara Kustom (ElevenLabs)</h2>
            <p className="text-xs text-[#93A2AC] mt-0.5">
              Pilih suara kustom yang sudah ada atau hapus suara yang tidak lagi digunakan.
            </p>
          </div>
          <button
            type="button"
            disabled={!serverStatus?.elevenlabs.configured || loadingVoices}
            onClick={fetchElevenVoices}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-[#1A2024] border border-[#323D45] text-[#E6EDF0] hover:border-emerald-500/40 disabled:opacity-40"
          >
            {loadingVoices ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Muat Ulang
          </button>
        </div>

        {!serverStatus?.elevenlabs.configured ? (
          <p className="text-xs text-[#66757F] py-3">
            ELEVENLABS_API_KEY belum dikonfigurasi di server. Tambahkan melalui panel Settings &gt; Secrets untuk memuat daftar suara kustom Anda.
          </p>
        ) : voiceError ? (
          <div className="text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {voiceError}
          </div>
        ) : elevenVoices.length === 0 ? (
          <p className="text-xs text-[#66757F] py-2">Tidak ada suara yang ditemukan atau belum dimuat.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {elevenVoices.map((v) => {
              const selected = editing?.elevenlabsVoiceId === v.voiceId;
              return (
                <div
                  key={v.voiceId}
                  className={`rounded-lg border p-3 flex flex-col gap-2 ${
                    selected ? 'bg-emerald-500/8 border-emerald-500/50' : 'bg-[#0E1113] border-[#252D33]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#E6EDF0] truncate">{v.name}</p>
                      <p className="text-[10px] font-mono text-[#66757F] truncate">{v.category} · {v.voiceId}</p>
                    </div>
                    {v.category === 'cloned' && (
                      <button
                        type="button"
                        onClick={() => handleDeleteElevenVoice(v.voiceId, v.name)}
                        className="p-1 text-[#66757F] hover:text-rose-400"
                        aria-label={`Hapus suara ${v.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => editing && setEditing({ ...editing, elevenlabsVoiceId: v.voiceId, generationMode: 'my_voice', voiceSource: v.name })}
                    className="px-2.5 py-1 text-[11px] rounded bg-[#1A2024] border border-[#2E373E] text-emerald-300 hover:bg-[#222A30]"
                  >
                    {selected ? 'Terpilih' : 'Gunakan Suara Ini'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Permanent Editable Character Preset: SAIN — Default Narrator */}
      <section className="rounded-xl bg-[#14181B] border border-[#252D33] p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF0]">Preset Karakter: {characterPreset.name}</h2>
            <p className="text-xs text-[#93A2AC] mt-0.5">
              Arahan narasi permanen untuk AI Sutradara Suara dan generasi Gemini TTS.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onUpdateCharacterPreset({ ...DEFAULT_CHARACTER_PRESET })}
            className="text-xs text-[#93A2AC] hover:text-[#E6EDF0] underline"
          >
            Kembalikan Default
          </button>
        </div>

        <textarea
          rows={11}
          value={characterPreset.directionPrompt}
          onChange={(e) => onUpdateCharacterPreset({ directionPrompt: e.target.value })}
          className="w-full px-3.5 py-3 rounded-lg bg-[#0E1113] border border-[#252D33] text-xs font-mono leading-relaxed text-[#CBD5DB] focus:outline-none focus:border-emerald-500/50"
        />

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-[#93A2AC]">Kecepatan Default ({characterPreset.speed.toFixed(2)}x)</span>
            <input
              type="range"
              min={0.75}
              max={1.5}
              step={0.05}
              value={characterPreset.speed}
              onChange={(e) => onUpdateCharacterPreset({ speed: Number(e.target.value) })}
              className="studio-slider"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[#93A2AC]">Energi Default ({characterPreset.energy})</span>
            <input
              type="range"
              min={0}
              max={100}
              value={characterPreset.energy}
              onChange={(e) => onUpdateCharacterPreset({ energy: Number(e.target.value) })}
              className="studio-slider slider-orange"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[#93A2AC]">Ekspresivitas ({characterPreset.expressiveness})</span>
            <input
              type="range"
              min={0}
              max={100}
              value={characterPreset.expressiveness}
              onChange={(e) => onUpdateCharacterPreset({ expressiveness: Number(e.target.value) })}
              className="studio-slider slider-orange"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[#93A2AC]">Humor ({characterPreset.humor})</span>
            <input
              type="range"
              min={0}
              max={100}
              value={characterPreset.humor}
              onChange={(e) => onUpdateCharacterPreset({ humor: Number(e.target.value) })}
              className="studio-slider slider-orange"
            />
          </label>
        </div>
      </section>
    </div>
  );
};
