import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  AudioLines,
  Mic,
  UserCheck,
  FolderKanban,
  History,
  Settings,
  Menu,
  X,
  Download,
  Loader2,
} from 'lucide-react';
import type {
  CharacterPreset,
  EpisodeProject,
  HistoryEntry,
  NavPage,
  ReferenceSample,
  SceneItem,
  ServerStatus,
  StudioSettings,
  VoiceProfile,
} from './types/studio';
import {
  DEFAULT_CHARACTER_PRESET,
  DEFAULT_SETTINGS,
  DEFAULT_VOICE_PROFILE,
  createDemoEpisode,
  createEpisode000,
  createEpisode002,
  createEpisode002Pdf,
} from './data/defaults';
import { studioDB } from './lib/db';
import { computeEpisodeTimings } from './lib/audioEngine';
import { DashboardPage } from './components/DashboardPage';
import { StudioWorkspace } from './components/StudioWorkspace';
import { ReferenceVoicePage } from './components/ReferenceVoicePage';
import { VoiceProfilesPage } from './components/VoiceProfilesPage';
import { EpisodeLibraryPage } from './components/EpisodeLibraryPage';
import { HistoryPage } from './components/HistoryPage';
import { SettingsPage } from './components/SettingsPage';
import { AudioTimeline } from './components/AudioTimeline';
import { ExportModal } from './components/ExportModal';

const NAV_ITEMS: Array<{ id: NavPage; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'studio', label: 'Studio Suara', icon: AudioLines },
  { id: 'referensi', label: 'Referensi Suara', icon: Mic },
  { id: 'profil', label: 'Profil Suara', icon: UserCheck },
  { id: 'episode', label: 'Episode', icon: FolderKanban },
  { id: 'riwayat', label: 'Riwayat', icon: History },
  { id: 'pengaturan', label: 'Pengaturan', icon: Settings },
];

export default function App() {
  const [booting, setBooting] = useState(true);
  const [activePage, setActivePage] = useState<NavPage>('studio');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const [episodes, setEpisodes] = useState<EpisodeProject[]>([]);
  const [activeEpisodeId, setActiveEpisodeId] = useState<string>('');
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<VoiceProfile[]>([]);
  const [samples, setSamples] = useState<ReferenceSample[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [settings, setSettings] = useState<StudioSettings>(DEFAULT_SETTINGS);
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);

  // Undo/Redo snapshots for scene list
  const [undoStack, setUndoStack] = useState<SceneItem[][]>([]);
  const [redoStack, setRedoStack] = useState<SceneItem[][]>([]);
  const saveTimerRef = useRef<number | null>(null);

  const fetchServerStatus = useCallback(async () => {
    try {
      const resp = await fetch('/api/status');
      if (resp.ok) {
        const data = (await resp.json()) as ServerStatus;
        setServerStatus(data);
      }
    } catch {
      // Keep UI usable offline (Mode C still works)
    }
  }, []);

  // Hydrate IndexedDB on boot
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [savedEps, savedProfiles, savedSamples, savedHistory, savedSettings] =
          await Promise.all([
            studioDB.getEpisodes(),
            studioDB.getProfiles(),
            studioDB.getSamples(),
            studioDB.getHistory(),
            studioDB.getSettings(),
          ]);

        if (!mounted) return;

        let initEps = savedEps;
        if (initEps.length === 0) {
          const demo = createDemoEpisode();
          await studioDB.saveEpisode(demo);
          initEps = [demo];
        }

        // Seed EP000 once for existing or fresh workspaces
        const ep000SeedKey = 'sain_ep000_seeded_v1';
        const ep000Exists = initEps.some((e) => e.id === 'ep-000-hilang');
        const alreadySeeded = typeof localStorage !== 'undefined' && localStorage.getItem(ep000SeedKey) === '1';
        let defaultOpenEp = initEps[0];

        if (!ep000Exists && !alreadySeeded) {
          const ep000 = createEpisode000();
          await studioDB.saveEpisode(ep000);
          initEps = [ep000, ...initEps];
          defaultOpenEp = ep000;
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ep000SeedKey, '1');
          }
        } else if (ep000Exists && !alreadySeeded) {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ep000SeedKey, '1');
          }
        }

        // Seed EP002 (Sain & Kepiting, Puing Perahu) once for existing or fresh workspaces
        const ep002SeedKey = 'sain_ep002_seeded_v1';
        const ep002Exists = initEps.some((e) => e.id === 'ep-002-kepiting');
        const ep002Seeded = typeof localStorage !== 'undefined' && localStorage.getItem(ep002SeedKey) === '1';

        if (!ep002Exists && !ep002Seeded) {
          const ep002 = createEpisode002();
          await studioDB.saveEpisode(ep002);
          initEps = [ep002, ...initEps];
          defaultOpenEp = ep002;
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ep002SeedKey, '1');
          }
        } else if (ep002Exists && !ep002Seeded) {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ep002SeedKey, '1');
          }
        }

        // Seed EP002 PDF (Cari Sain! — 30 adegan, 7 take) once for existing or fresh workspaces
        const ep002PdfSeedKey = 'sain_ep002_pdf_seeded_v1';
        const ep002PdfExists = initEps.some((e) => e.id === 'ep-002-cari-sain');
        const ep002PdfSeeded = typeof localStorage !== 'undefined' && localStorage.getItem(ep002PdfSeedKey) === '1';

        if (!ep002PdfExists && !ep002PdfSeeded) {
          const ep002Pdf = createEpisode002Pdf();
          await studioDB.saveEpisode(ep002Pdf);
          initEps = [ep002Pdf, ...initEps];
          defaultOpenEp = ep002Pdf;
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ep002PdfSeedKey, '1');
          }
        } else if (ep002PdfExists && !ep002PdfSeeded) {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ep002PdfSeedKey, '1');
          }
        }

        let initProfiles = savedProfiles;
        if (initProfiles.length === 0) {
          await studioDB.saveProfile(DEFAULT_VOICE_PROFILE);
          initProfiles = [DEFAULT_VOICE_PROFILE];
        }

        setEpisodes(initEps);
        setActiveEpisodeId(defaultOpenEp.id);
        setSelectedSceneId(defaultOpenEp.scenes[0]?.id ?? null);
        setProfiles(initProfiles);
        setSamples(savedSamples);
        setHistory(savedHistory);
        if (savedSettings) setSettings(savedSettings);
      } finally {
        if (mounted) setBooting(false);
      }
    })();

    fetchServerStatus();
    return () => {
      mounted = false;
    };
  }, [fetchServerStatus]);

  const activeEpisode = useMemo(
    () => episodes.find((e) => e.id === activeEpisodeId) || episodes[0] || null,
    [episodes, activeEpisodeId]
  );

  const activeProfile = useMemo(() => {
    const id = activeEpisode?.voiceProfileId || settings.defaultVoiceProfileId;
    return profiles.find((p) => p.id === id) || profiles[0] || DEFAULT_VOICE_PROFILE;
  }, [profiles, activeEpisode?.voiceProfileId, settings.defaultVoiceProfileId]);

  const scheduleSaveEpisode = useCallback((ep: EpisodeProject) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      studioDB.saveEpisode(ep).catch(() => {});
    }, 250);
  }, []);

  const updateEpisode = useCallback(
    (patch: Partial<EpisodeProject>, pushUndo = false) => {
      setEpisodes((prev) =>
        prev.map((ep) => {
          if (ep.id !== activeEpisodeId) return ep;
          if (pushUndo && patch.scenes) {
            setUndoStack((u) => [...u.slice(-19), ep.scenes]);
            setRedoStack([]);
          }
          const updated: EpisodeProject = {
            ...ep,
            ...patch,
            updatedAt: new Date().toISOString(),
          };
          scheduleSaveEpisode(updated);
          return updated;
        })
      );
    },
    [activeEpisodeId, scheduleSaveEpisode]
  );

  const updateScene = useCallback(
    (sceneId: string, patch: Partial<SceneItem>, pushUndo = false) => {
      setEpisodes((prev) =>
        prev.map((ep) => {
          if (ep.id !== activeEpisodeId) return ep;
          if (pushUndo) {
            setUndoStack((u) => [...u.slice(-19), ep.scenes]);
            setRedoStack([]);
          }
          const nextScenes = ep.scenes.map((sc) =>
            sc.id === sceneId ? { ...sc, ...patch } : sc
          );
          const updated: EpisodeProject = {
            ...ep,
            scenes: nextScenes,
            updatedAt: new Date().toISOString(),
          };
          scheduleSaveEpisode(updated);
          return updated;
        })
      );
    },
    [activeEpisodeId, scheduleSaveEpisode]
  );

  const setScenes = useCallback(
    (scenes: SceneItem[], pushUndo = true) => {
      updateEpisode({ scenes }, pushUndo);
    },
    [updateEpisode]
  );

  const handleUndo = () => {
    if (undoStack.length === 0 || !activeEpisode) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, activeEpisode.scenes]);
    updateEpisode({ scenes: previous }, false);
  };

  const handleRedo = () => {
    if (redoStack.length === 0 || !activeEpisode) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, activeEpisode.scenes]);
    updateEpisode({ scenes: next }, false);
  };

  const handleAutoFitDuration = (): { warning?: string; applied: string } => {
    if (!activeEpisode) return { applied: '' };
    const summary = computeEpisodeTimings(activeEpisode);
    const current = summary.hasAnyAudio ? summary.totalActualAudioSec : summary.totalEstimatedSec;
    const target = activeEpisode.targetDurationSec;

    if (current <= 0 || Math.abs(current - target) < 0.8) {
      return { applied: `Durasi (${current.toFixed(1)} dtk) sudah sesuai target ${target} dtk.` };
    }

    const totalPauses = activeEpisode.scenes.reduce((s, sc) => s + sc.pauseBefore + sc.pauseAfter, 0);
    const speechOnly = Math.max(1, current - totalPauses);
    const ratio = target / current;

    // 1. Adjust pauses gently first (never below 0.05s)
    const pauseFactor = Math.max(0.35, Math.min(1.6, ratio));
    const newPausesTotal = totalPauses * pauseFactor;
    const desiredSpeech = Math.max(1, target - newPausesTotal);
    const rawSpeedMultiplier = speechOnly / desiredSpeech;

    const clampedMultiplier = Math.max(0.85, Math.min(1.22, rawSpeedMultiplier));
    const nextScenes = activeEpisode.scenes.map((sc) => ({
      ...sc,
      pauseBefore: Number(Math.max(0.05, Math.min(2.0, sc.pauseBefore * pauseFactor)).toFixed(2)),
      pauseAfter: Number(Math.max(0.08, Math.min(2.0, sc.pauseAfter * pauseFactor)).toFixed(2)),
      speed: Number(Math.max(0.8, Math.min(1.3, sc.speed * clampedMultiplier)).toFixed(2)),
    }));
    setScenes(nextScenes, true);

    if (rawSpeedMultiplier > 1.25 || rawSpeedMultiplier < 0.78) {
      return {
        applied: '',
        warning: `Target ${target} dtk terlalu jauh dari durasi asli (${current.toFixed(1)} dtk). Penyesuaian dibatasi agar suara tetap alami—tidak ada kata yang dihapus.`,
      };
    }

    return {
      applied: `Jeda & kecepatan disesuaikan (~${clampedMultiplier.toFixed(2)}x) mendekati target ${target} dtk tanpa menghapus kata.`,
    };
  };

  // Episode CRUD
  const handleCreateEpisode = async () => {
    const num = String(episodes.length + 1).padStart(3, '0');
    const now = new Date().toISOString();
    const newEp: EpisodeProject = {
      id: `ep-${Date.now()}`,
      series: 'SAIN — The Lost Island',
      episodeNumber: num,
      title: `Episode Baru ${num}`,
      targetDurationSec: 45,
      voiceProfileId: activeProfile.id,
      generationMode: settings.defaultGenerationMode,
      characterPreset: { ...DEFAULT_CHARACTER_PRESET },
      elevenlabsSettings: {
        stability: 0.48,
        similarityBoost: 0.82,
        style: 0.35,
        useSpeakerBoost: true,
        model: settings.defaultElevenLabsModel,
      },
      geminiSettings: {
        voice: settings.defaultGeminiVoice,
        model: settings.defaultGeminiModel,
      },
      exportSettings: {
        format: settings.defaultFormat,
        sampleRate: settings.defaultSampleRate,
        normalize: true,
        peakLimit: true,
      },
      scenes: [
        {
          id: `scene-${Date.now()}-1`,
          number: 1,
          title: 'Hook',
          text: '',
          emotion: 'Penasaran',
          intensity: 68,
          speed: 1.0,
          energy: 70,
          expressiveness: 75,
          pauseBefore: 0.1,
          pauseAfter: 0.4,
          comedicTiming: false,
          dramaticPause: true,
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
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    await studioDB.saveEpisode(newEp);
    setEpisodes((prev) => [newEp, ...prev]);
    setActiveEpisodeId(newEp.id);
    setSelectedSceneId(newEp.scenes[0].id);
    setActivePage('studio');
  };

  const handleDuplicateEpisode = async (id: string) => {
    const src = episodes.find((e) => e.id === id);
    if (!src) return;
    const now = new Date().toISOString();
    const copy: EpisodeProject = {
      ...src,
      id: `ep-dup-${Date.now()}`,
      episodeNumber: String(episodes.length + 1).padStart(3, '0'),
      title: `${src.title} (Salinan)`,
      scenes: src.scenes.map((s, i) => ({
        ...s,
        id: `scene-dup-${Date.now()}-${i}`,
      })),
      createdAt: now,
      updatedAt: now,
    };
    await studioDB.saveEpisode(copy);
    setEpisodes((prev) => [copy, ...prev]);
  };

  const handleDeleteEpisode = async (id: string) => {
    if (episodes.length <= 1) return;
    await studioDB.deleteEpisode(id);
    const remaining = episodes.filter((e) => e.id !== id);
    setEpisodes(remaining);
    if (activeEpisodeId === id) {
      setActiveEpisodeId(remaining[0].id);
      setSelectedSceneId(remaining[0].scenes[0]?.id ?? null);
    }
  };

  // Profile & Sample CRUD
  const handleSaveProfile = async (profile: VoiceProfile) => {
    await studioDB.saveProfile(profile);
    setProfiles((prev) => {
      const exists = prev.some((p) => p.id === profile.id);
      return exists ? prev.map((p) => (p.id === profile.id ? profile : p)) : [...prev, profile];
    });
  };

  const handleUpdateProfilePatch = async (id: string, patch: Partial<VoiceProfile>) => {
    const existing = profiles.find((p) => p.id === id);
    if (!existing) return;
    const updated: VoiceProfile = { ...existing, ...patch, updatedAt: new Date().toISOString() };
    await handleSaveProfile(updated);
  };

  const handleDeleteProfile = async (id: string) => {
    if (profiles.length <= 1) return;
    await studioDB.deleteProfile(id);
    setProfiles((prev) => prev.filter((p) => p.id !== id));
  };

  const handleAddSample = async (sample: ReferenceSample) => {
    await studioDB.saveSample(sample);
    setSamples((prev) => [sample, ...prev]);
  };

  const handleUpdateSample = async (id: string, patch: Partial<ReferenceSample>) => {
    const target = samples.find((s) => s.id === id);
    if (!target) return;
    const updated = { ...target, ...patch };
    await studioDB.saveSample(updated);
    setSamples((prev) => prev.map((s) => (s.id === id ? updated : s)));
  };

  const handleDeleteSample = async (id: string) => {
    await studioDB.deleteSample(id);
    setSamples((prev) => prev.filter((s) => s.id !== id));
  };

  const handleRecordHistory = async (
    scene: SceneItem,
    provider: 'elevenlabs' | 'gemini' | 'recording',
    model?: string,
    voiceLabel?: string
  ) => {
    if (!activeEpisode || !scene.audio) return;
    const entry: HistoryEntry = {
      id: `hist-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      episodeId: activeEpisode.id,
      episodeTitle: activeEpisode.title,
      sceneId: scene.id,
      sceneNumber: scene.number,
      sceneTitle: scene.title,
      textPreview: scene.text.slice(0, 140),
      emotion: scene.emotion,
      provider,
      model,
      voiceLabel,
      durationSec: scene.audio.durationSec,
      mimeType: scene.audio.mimeType,
      blob: scene.audio.blob,
      waveform: scene.audio.waveform,
      sampleRate: scene.audio.sampleRate,
      createdAt: new Date().toISOString(),
    };
    await studioDB.saveHistory(entry);
    setHistory((prev) => [entry, ...prev].slice(0, 100));
  };

  const handleRestoreHistory = (entry: HistoryEntry) => {
    const ep = episodes.find((e) => e.id === entry.episodeId);
    if (!ep) return;
    setActiveEpisodeId(ep.id);
    setSelectedSceneId(entry.sceneId);
    const asset = {
      id: `restored-${Date.now()}`,
      blob: entry.blob,
      mimeType: entry.mimeType,
      durationSec: entry.durationSec,
      sampleRate: entry.sampleRate,
      waveform: entry.waveform,
      provider: entry.provider,
      model: entry.model,
      voiceLabel: entry.voiceLabel,
      createdAt: new Date().toISOString(),
    };
    setEpisodes((prev) =>
      prev.map((item) => {
        if (item.id !== entry.episodeId) return item;
        const updated = {
          ...item,
          scenes: item.scenes.map((sc) =>
            sc.id === entry.sceneId
              ? { ...sc, audio: asset, trimStart: 0, trimEnd: entry.durationSec }
              : sc
          ),
          updatedAt: new Date().toISOString(),
        };
        studioDB.saveEpisode(updated).catch(() => {});
        return updated;
      })
    );
    setActivePage('studio');
  };

  const handleUpdateSettings = async (patch: Partial<StudioSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    await studioDB.saveSettings(next);
  };

  const handleClearAllData = async () => {
    await studioDB.clearAll();
    const demo = createDemoEpisode();
    await studioDB.saveEpisode(demo);
    await studioDB.saveProfile(DEFAULT_VOICE_PROFILE);
    setEpisodes([demo]);
    setActiveEpisodeId(demo.id);
    setSelectedSceneId(demo.scenes[0].id);
    setProfiles([DEFAULT_VOICE_PROFILE]);
    setSamples([]);
    setHistory([]);
    setSettings(DEFAULT_SETTINGS);
  };

  if (booting || !activeEpisode) {
    return (
      <div className="min-h-screen bg-[#0E1113] flex items-center justify-center text-[#93A2AC] text-sm gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
        Memuat SAIN Voice Studio...
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-[#252D33]">
        <div className="font-display font-extrabold text-lg tracking-tight text-[#E6EDF0] leading-none">
          SAIN
        </div>
        <div className="text-[11px] text-emerald-400 font-medium mt-1">
          Voice Studio
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 flex flex-col gap-1" aria-label="Navigasi Utama">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActivePage(item.id);
                setMobileNavOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-emerald-500/14 text-emerald-300 border border-emerald-500/35'
                  : 'text-[#93A2AC] border border-transparent hover:bg-[#191F24] hover:text-[#E6EDF0]'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-400' : 'text-[#66757F]'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="px-4 py-4 border-t border-[#252D33] text-[11px] text-[#66757F] space-y-1">
        <div className="text-[#CBD5DB] font-medium truncate">SAIN — The Lost Island</div>
        <div>
          Gemini: {serverStatus?.gemini.configured ? 'Siap' : 'Belum diatur'} · ElevenLabs:{' '}
          {serverStatus?.elevenlabs.configured ? 'Siap' : 'Opsional'}
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[#0E1113] text-[#E6EDF0]">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 border-r border-[#252D33] bg-[#111518]">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex bg-black/70">
          <aside className="w-64 bg-[#111518] border-r border-[#252D33] h-full relative">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="absolute top-4 right-3 p-1.5 rounded-lg text-[#93A2AC] hover:text-[#E6EDF0]"
              aria-label="Tutup menu"
            >
              <X className="w-4 h-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        {/* Compact Mobile / Context Header */}
        <header className="h-12 px-4 border-b border-[#252D33] bg-[#111518] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 rounded-lg text-[#93A2AC] hover:text-[#E6EDF0]"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-xs text-[#93A2AC] truncate">
              <span>{NAV_ITEMS.find((n) => n.id === activePage)?.label}</span>
              <span aria-hidden="true" className="mx-2 text-[#465560]">/</span>
              <span className="text-[#E6EDF0] font-medium">
                EP{activeEpisode.episodeNumber} · {activeEpisode.title}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#2E373E] text-[#E6EDF0] hover:border-emerald-500/50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            Ekspor
          </button>
        </header>

        {/* Active Page Viewport */}
        <main className={`flex-1 min-h-0 flex flex-col ${activePage === 'studio' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {activePage === 'dashboard' && (
            <DashboardPage
              episodes={episodes}
              activeEpisode={activeEpisode}
              activeProfile={activeProfile}
              samples={samples}
              serverStatus={serverStatus}
              onNavigate={setActivePage}
              onSelectEpisode={(id) => {
                setActiveEpisodeId(id);
                const ep = episodes.find((e) => e.id === id);
                setSelectedSceneId(ep?.scenes[0]?.id ?? null);
              }}
              onCreateEpisode={handleCreateEpisode}
            />
          )}

          {activePage === 'studio' && (
            <StudioWorkspace
              episode={activeEpisode}
              activeProfile={activeProfile}
              profiles={profiles}
              serverStatus={serverStatus}
              selectedSceneId={selectedSceneId}
              onSelectScene={setSelectedSceneId}
              onUpdateEpisode={updateEpisode}
              onUpdateScene={updateScene}
              onSetScenes={setScenes}
              onUndo={handleUndo}
              onRedo={handleRedo}
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
              onRecordHistory={handleRecordHistory}
              onOpenExport={() => setExportOpen(true)}
              onSelectActiveProfile={(id) => updateEpisode({ voiceProfileId: id })}
            />
          )}

          {activePage === 'referensi' && (
            <ReferenceVoicePage
              samples={samples}
              activeProfile={activeProfile}
              serverStatus={serverStatus}
              onAddSample={handleAddSample}
              onUpdateSample={handleUpdateSample}
              onDeleteSample={handleDeleteSample}
              onUpdateProfile={handleUpdateProfilePatch}
            />
          )}

          {activePage === 'profil' && (
            <VoiceProfilesPage
              profiles={profiles}
              activeProfileId={activeProfile.id}
              characterPreset={activeEpisode.characterPreset}
              serverStatus={serverStatus}
              onSelectActiveProfile={(id) => updateEpisode({ voiceProfileId: id })}
              onSaveProfile={handleSaveProfile}
              onDeleteProfile={handleDeleteProfile}
              onUpdateCharacterPreset={(patch: Partial<CharacterPreset>) =>
                updateEpisode({ characterPreset: { ...activeEpisode.characterPreset, ...patch } })
              }
            />
          )}

          {activePage === 'episode' && (
            <EpisodeLibraryPage
              episodes={episodes}
              activeEpisodeId={activeEpisode.id}
              onSelectEpisode={(id) => {
                setActiveEpisodeId(id);
                const ep = episodes.find((e) => e.id === id);
                setSelectedSceneId(ep?.scenes[0]?.id ?? null);
              }}
              onCreateEpisode={handleCreateEpisode}
              onDuplicateEpisode={handleDuplicateEpisode}
              onDeleteEpisode={handleDeleteEpisode}
              onImportEpisodeJson={async (ep) => {
                await studioDB.saveEpisode(ep);
                setEpisodes((prev) => [ep, ...prev]);
              }}
              onOpenStudio={() => setActivePage('studio')}
            />
          )}

          {activePage === 'riwayat' && (
            <HistoryPage
              history={history}
              onRestoreVersion={handleRestoreHistory}
              onDeleteEntry={async (id) => {
                await studioDB.deleteHistory(id);
                setHistory((prev) => prev.filter((h) => h.id !== id));
              }}
            />
          )}

          {activePage === 'pengaturan' && (
            <SettingsPage
              serverStatus={serverStatus}
              settings={settings}
              profiles={profiles}
              onUpdateSettings={handleUpdateSettings}
              onRefreshStatus={fetchServerStatus}
              onClearAllData={handleClearAllData}
            />
          )}
        </main>

        {/* Bottom Audio Timeline (always accessible in Studio Suara) */}
        {activePage === 'studio' && (
          <AudioTimeline
            episode={activeEpisode}
            selectedSceneId={selectedSceneId}
            onSelectScene={setSelectedSceneId}
            onUpdateScene={updateScene}
            onAutoFitDuration={handleAutoFitDuration}
            onOpenExport={() => setExportOpen(true)}
          />
        )}
      </div>

      {/* Export Modal */}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        episode={activeEpisode}
        onUpdateExportSettings={(patch) =>
          updateEpisode({ exportSettings: { ...activeEpisode.exportSettings, ...patch } })
        }
      />
    </div>
  );
}
