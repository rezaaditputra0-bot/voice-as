import type { SceneItem } from '../types/studio';

export interface TakeGroup {
  key: string;
  label: string;
  scenes: SceneItem[];
  spokenScenes: SceneItem[];
  totalChars: number;
  hasExplicitTakeTag: boolean;
}

const TAKE_PREFIX_RE = /^(T\d{1,2})\s*[·\-–:]\s*/i;
const QUOTA_STORAGE_KEY = 'sain_gemini_tts_daily_usage_v1';
export const GEMINI_FREE_TIER_DAILY_LIMIT = 10;

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface LocalDailyUsage {
  date: string;
  count: number;
  limitHit: boolean;
}

export function getLocalDailyTtsUsage(): LocalDailyUsage {
  const today = todayKey();
  try {
    const raw = localStorage.getItem(QUOTA_STORAGE_KEY);
    if (!raw) return { date: today, count: 0, limitHit: false };
    const parsed = JSON.parse(raw) as Partial<LocalDailyUsage>;
    if (parsed.date !== today) return { date: today, count: 0, limitHit: false };
    return {
      date: today,
      count: Math.max(0, Number(parsed.count || 0)),
      limitHit: Boolean(parsed.limitHit),
    };
  } catch {
    return { date: today, count: 0, limitHit: false };
  }
}

export function recordLocalDailyTtsUsage(increment = 1, limitHit = false): LocalDailyUsage {
  const current = getLocalDailyTtsUsage();
  const next: LocalDailyUsage = {
    date: current.date,
    count: current.count + increment,
    limitHit: limitHit || current.limitHit,
  };
  try {
    localStorage.setItem(QUOTA_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

/**
 * Group scenes into Take batches:
 * - If titles start with explicit tags like "T01 · ...", group by that tag (e.g. EP002 PDF has T01..T07).
 * - Otherwise auto-group into safe chunks of up to 5 spoken scenes / ~1,800 chars per request.
 */
export function groupScenesIntoTakes(scenes: SceneItem[]): TakeGroup[] {
  if (scenes.length === 0) return [];
  const hasExplicit = scenes.some((s) => TAKE_PREFIX_RE.test(s.title.trim()));

  if (hasExplicit) {
    const groups: TakeGroup[] = [];
    let current: TakeGroup | null = null;

    for (const scene of scenes) {
      const m = scene.title.trim().match(TAKE_PREFIX_RE);
      const prevKey: string = current ? current.key : 'T01';
      const key: string = m ? m[1].toUpperCase() : prevKey;
      if (!current || current.key !== key) {
        const cleanTitle = m ? scene.title.trim().replace(TAKE_PREFIX_RE, '').trim() : scene.title.trim();
        current = {
          key,
          label: `${key} · ${cleanTitle || 'Take'}`,
          scenes: [],
          spokenScenes: [],
          totalChars: 0,
          hasExplicitTakeTag: true,
        };
        groups.push(current);
      }
      current.scenes.push(scene);
      if (scene.text.trim()) {
        current.spokenScenes.push(scene);
        current.totalChars += scene.text.trim().length;
      }
    }
    return groups;
  }

  // Auto-chunk into groups of <= 5 spoken scenes and <= 1800 characters
  const groups: TakeGroup[] = [];
  let bucket: SceneItem[] = [];
  let spokenCount = 0;
  let charSum = 0;
  let takeIndex = 1;

  const flush = () => {
    if (bucket.length === 0) return;
    const spoken = bucket.filter((s) => s.text.trim().length > 0);
    const firstNum = String(bucket[0].number).padStart(2, '0');
    const lastNum = String(bucket[bucket.length - 1].number).padStart(2, '0');
    const key = `G${String(takeIndex).padStart(2, '0')}`;
    groups.push({
      key,
      label: bucket.length > 1
        ? `Take ${String(takeIndex).padStart(2, '0')} · Adegan ${firstNum}–${lastNum}`
        : `Take ${String(takeIndex).padStart(2, '0')} · Adegan ${firstNum}`,
      scenes: bucket,
      spokenScenes: spoken,
      totalChars: spoken.reduce((a, b) => a + b.text.trim().length, 0),
      hasExplicitTakeTag: false,
    });
    takeIndex++;
    bucket = [];
    spokenCount = 0;
    charSum = 0;
  };

  for (const scene of scenes) {
    const len = scene.text.trim().length;
    if (len > 0 && spokenCount > 0 && (spokenCount >= 5 || charSum + len > 1800)) {
      flush();
    }
    bucket.push(scene);
    if (len > 0) {
      spokenCount++;
      charSum += len;
    }
  }
  flush();

  return groups;
}
