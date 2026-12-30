import React, { useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Copy,
  Trash2,
  ArrowRight,
  Download,
  Upload,
  AlertCircle,
} from 'lucide-react';
import type { EpisodeProject } from '../types/studio';
import { computeEpisodeTimings, triggerDownload } from '../lib/audioEngine';

interface EpisodeLibraryPageProps {
  episodes: EpisodeProject[];
  activeEpisodeId: string;
  onSelectEpisode: (id: string) => void;
  onCreateEpisode: () => void;
  onDuplicateEpisode: (id: string) => void;
  onDeleteEpisode: (id: string) => void;
  onImportEpisodeJson: (ep: EpisodeProject) => Promise<void>;
  onOpenStudio: () => void;
}

export const EpisodeLibraryPage: React.FC<EpisodeLibraryPageProps> = ({
  episodes,
  activeEpisodeId,
  onSelectEpisode,
  onCreateEpisode,
  onDuplicateEpisode,
  onDeleteEpisode,
  onImportEpisodeJson,
  onOpenStudio,
}) => {
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return episodes;
    return episodes.filter(
      (ep) =>
        ep.title.toLowerCase().includes(q) ||
        ep.episodeNumber.includes(q) ||
        ep.scenes.some((s) => s.text.toLowerCase().includes(q))
    );
  }, [episodes, query]);

  const handleExportOne = (ep: EpisodeProject) => {
    const clean = {
      ...ep,
      scenes: ep.scenes.map(({ audio: _a, history: _h, ...rest }) => rest),
    };
    const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' });
    triggerDownload(blob, `SAIN_EP${ep.episodeNumber.padStart(3, '0')}_PROJECT.json`);
  };

  const handleImport = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as EpisodeProject;
      if (!parsed.title || !Array.isArray(parsed.scenes)) {
        throw new Error('Format JSON proyek tidak valid.');
      }
      await onImportEpisodeJson({
        ...parsed,
        id: `ep-import-${Date.now()}`,
        scenes: parsed.scenes.map((s, i) => ({
          ...s,
          id: `scene-imp-${Date.now()}-${i}`,
          audio: undefined,
          history: [],
        })),
        updatedAt: new Date().toISOString(),
      });
      setNote(`Proyek "${parsed.title}" berhasil diimpor.`);
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Gagal membaca file JSON.');
    }
  };

  return (
    <div className="p-5 sm:p-7 max-w-6xl mx-auto flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#E6EDF0]">Pustaka Episode</h1>
          <p className="text-sm text-[#93A2AC] mt-1">
            Kelola seluruh episode serial SAIN — The Lost Island dan cadangkan proyek secara manual.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={importRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => handleImport(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#1A2024] border border-[#323D45] text-[#E6EDF0] hover:border-emerald-500/40"
          >
            <Upload className="w-3.5 h-3.5" />
            Impor JSON
          </button>
          <button
            type="button"
            onClick={onCreateEpisode}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400"
          >
            <Plus className="w-4 h-4" />
            Episode Baru
          </button>
        </div>
      </div>

      {/* Persistence Warning */}
      <div className="rounded-lg bg-[#14181B] border border-[#252D33] px-4 py-2.5 text-xs text-[#93A2AC] flex items-center gap-2">
        <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
        <span>
          Semua episode dan audio tersimpan lokal di browser (IndexedDB). Data dapat hilang jika penyimpanan browser dibersihkan—gunakan fitur ekspor JSON secara berkala untuk cadangan.
        </span>
      </div>

      {note && <p className="text-xs text-emerald-300">{note}</p>}

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-[#66757F] absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari judul, nomor episode, atau isi naskah..."
          className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-[#14181B] border border-[#252D33] text-[#E6EDF0] focus:outline-none focus:border-emerald-500/50"
        />
      </div>

      {/* List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map((ep) => {
          const isCurrent = ep.id === activeEpisodeId;
          const timings = computeEpisodeTimings(ep);
          const ready = ep.scenes.filter((s) => Boolean(s.audio?.blob)).length;
          return (
            <article
              key={ep.id}
              className={`rounded-xl border p-5 flex flex-col gap-3 transition-colors ${
                isCurrent ? 'bg-emerald-500/6 border-emerald-500/45' : 'bg-[#14181B] border-[#252D33]'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-mono text-emerald-400">
                    {ep.series} · EP{ep.episodeNumber}
                  </div>
                  <h2 className="text-base font-semibold text-[#E6EDF0] mt-0.5 truncate">{ep.title}</h2>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-[#93A2AC] shrink-0">
                  {ready}/{ep.scenes.length} audio
                </span>
              </div>

              <div className="text-xs text-[#93A2AC] flex items-center gap-2 flex-wrap">
                <span>Target {ep.targetDurationSec} dtk</span>
                <span aria-hidden="true">·</span>
                <span>Est {timings.totalEstimatedSec.toFixed(1)} dtk</span>
                <span aria-hidden="true">·</span>
                <span>Diubah {new Date(ep.updatedAt).toLocaleDateString('id-ID')}</span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#252D33] mt-auto flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    onSelectEpisode(ep.id);
                    onOpenStudio();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-500 text-[#07130E] hover:bg-emerald-400"
                >
                  Lanjutkan Edit
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onDuplicateEpisode(ep.id)}
                    className="p-2 rounded-lg text-[#93A2AC] hover:text-[#E6EDF0] hover:bg-[#1E252A]"
                    title="Duplikasi episode"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportOne(ep)}
                    className="p-2 rounded-lg text-[#93A2AC] hover:text-[#E6EDF0] hover:bg-[#1E252A]"
                    title="Ekspor JSON proyek"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  {episodes.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteEpisode(ep.id)}
                      className="p-2 rounded-lg text-[#93A2AC] hover:text-rose-400 hover:bg-rose-500/10"
                      title="Hapus episode"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
