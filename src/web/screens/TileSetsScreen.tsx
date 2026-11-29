import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Link, useNavigate, useParams} from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Copy,
  Download,
  Edit3,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {bulkSplitSymbols, splitGraphemes} from '../../engine/text.ts';
import {
  BUILTIN_ARABIC_SET,
  BUILTIN_ENGLISH_SET,
  exportTileSetJson,
  getTileSetTotals,
  validateTileSetInput,
} from '../../engine/tileset.ts';
import type {
  Direction,
  TileDefinition,
  TileSet,
  TileSetRecord,
  TileSetSummary,
} from '../../engine/types.ts';

function truncateGraphemes(text: string, max: number): string {
  return splitGraphemes(text).slice(0, max).join('');
}

let nextTileRowUid = 1;
function makeRowUid(): string {
  return `tile-row-${nextTileRowUid++}`;
}

interface EditableTileRow {
  uid: string;
  symbol: string;
  countDraft: string;
  pointsDraft: string;
}

function parseDraftInt(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === '') return Number.NaN;
  return Number(trimmed);
}

function toSafePreviewInt(raw: string): number {
  const n = parseDraftInt(raw);
  return Number.isFinite(n) && Number.isInteger(n) && n >= 0 ? n : 0;
}
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {
  createTileSet,
  deleteTileSet,
  getTileSet,
  listTileSets,
  restoreMissingTileSets,
  TileSetConflictError,
  TileSetValidationError,
  updateTileSet,
} from '../net/tilesetApi.ts';
import {useAppStore} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';
import {loadCachedTileSets} from '../tileSetCache.ts';

export const TileSetsLibraryScreen: React.FC = () => {
  const navigate = useNavigate();
  const {room, sendIntent} = useAppStore();

  const [sets, setSets] = useState<TileSetSummary[]>([]);
  const [cachedIds, setCachedIds] = useState<Set<string>>(
    () => new Set(loadCachedTileSets().map((c) => c.id)),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [localeFilter, setLocaleFilter] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<TileSetSummary | null>(null);

  const refreshCachedIds = useCallback(() => {
    setCachedIds(new Set(loadCachedTileSets().map((c) => c.id)));
  }, []);

  const fetchList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listTileSets();
      setSets(data);
      const synced = await restoreMissingTileSets(data);
      setSets(synced.sets);
      refreshCachedIds();
      if (synced.restoredCount > 0) {
        setSyncNotice(STRINGS.tileSets.restoredNotice(synced.restoredCount));
      }
      if (synced.syncWarning) {
        setSyncWarning(synced.syncWarning);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load tile sets.');
    } finally {
      setLoading(false);
    }
  }, [refreshCachedIds]);

  useEffect(() => {
    let cancelled = false;
    listTileSets()
      .then(async (data) => {
        if (cancelled) return;
        setSets(data);
        setError(null);
        const synced = await restoreMissingTileSets(data);
        if (cancelled) return;
        setSets(synced.sets);
        refreshCachedIds();
        if (synced.restoredCount > 0) {
          setSyncNotice(STRINGS.tileSets.restoredNotice(synced.restoredCount));
        }
        if (synced.syncWarning) {
          setSyncWarning(synced.syncWarning);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Failed to load tile sets.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshCachedIds]);

  const locales = useMemo(() => Array.from(new Set(sets.map((s) => s.locale))).sort(), [sets]);

  const filtered = useMemo(() => {
    return sets.filter((s) => {
      if (localeFilter && s.locale !== localeFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        if (!s.name.toLowerCase().includes(q) && !s.locale.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [sets, localeFilter, search]);

  const handleDuplicate = async (id: string) => {
    try {
      const full = await getTileSet(id);
      const created = await createTileSet({
        name: truncateGraphemes(`${full.name} (Copy)`, 40),
        locale: full.locale,
        direction: full.direction,
        tiles: full.tiles,
        blanks: full.blanks,
        rackSize: full.rackSize,
        bingoBonus: full.bingoBonus,
      });
      navigate(`/tilesets/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to duplicate tile set.');
    }
  };

  const handleExport = async (id: string) => {
    try {
      const full = await getTileSet(id);
      const json = exportTileSetJson(full);
      const blob = new Blob([json], {type: 'application/json;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${full.name.replace(/\s+/g, '-').toLowerCase()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.');
    }
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const valid = validateTileSetInput(parsed);
      if (!valid.ok) {
        setError(valid.message);
        return;
      }
      const created = await createTileSet({
        name: valid.tileSet.name,
        locale: valid.tileSet.locale,
        direction: valid.tileSet.direction,
        tiles: valid.tileSet.tiles,
        blanks: valid.tileSet.blanks,
        rackSize: valid.tileSet.rackSize,
        bingoBonus: valid.tileSet.bingoBonus,
      });
      navigate(`/tilesets/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid JSON file.');
    } finally {
      input.value = '';
    }
  };

  const canUseInLobby = Boolean(room && !room.game && room.me.isHost);

  const handleUseInLobby = async (tileSetId: string) => {
    if (!room) return;
    const res = await sendIntent({
      type: 'UPDATE_SETTINGS',
      tileSetId,
      timer: room.lobbySettings.timer,
      scorelessTurnLimit: room.lobbySettings.scorelessTurnLimit,
    });
    if (res.ok) {
      navigate(`/r/${room.roomCode}`);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950">
            {STRINGS.tileSets.title}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Shared server library of letter distributions. Anyone can use or duplicate; your browser
            can edit sets it created.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer">
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            {STRINGS.tileSets.importJson}
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleImportJson}
              className="sr-only"
            />
          </label>
          <Link
            to="/tilesets/new"
            className="inline-flex items-center gap-1.5 min-h-[44px] rounded-lg bg-emerald-900 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            {STRINGS.tileSets.newSet}
          </Link>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={STRINGS.tileSets.searchPlaceholder}
          className="flex-1 min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
        />
        <select
          value={localeFilter}
          onChange={(e) => setLocaleFilter(e.target.value)}
          aria-label="Filter by locale"
          className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 sm:w-48"
        >
          <option value="">{STRINGS.tileSets.allLocales}</option>
          {locales.map((loc) => (
            <option key={loc} value={loc}>
              {loc}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {syncNotice && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 flex items-center justify-between gap-3 text-sm text-emerald-950"
        >
          <span>{syncNotice}</span>
          <button
            type="button"
            onClick={() => setSyncNotice(null)}
            className="text-xs font-semibold underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {syncWarning && (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 flex items-center justify-between gap-3 text-sm text-amber-950"
        >
          <span>{syncWarning}</span>
          <button
            type="button"
            onClick={() => setSyncWarning(null)}
            className="text-xs font-semibold underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading tile sets…</div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          No tile sets match your search.
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <ul className="divide-y divide-slate-100">
            {filtered.map((ts) => (
              <li
                key={ts.id}
                className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <Link
                    to={`/tilesets/${ts.id}`}
                    className="font-display text-base font-bold text-slate-950 hover:text-emerald-900 hover:underline"
                  >
                    <bdi>{ts.name}</bdi>
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
                    <span>{ts.locale}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ts.direction.toUpperCase()}</span>
                    <span aria-hidden="true">·</span>
                    <span>{ts.tileCount} tiles</span>
                    <span aria-hidden="true">·</span>
                    <span>{ts.totalPoints} pts</span>
                    {ts.builtIn && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-slate-700">
                          {STRINGS.tileSets.builtIn}
                        </span>
                      </>
                    )}
                    {ts.canEdit && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-emerald-800">
                          {STRINGS.tileSets.yours}
                        </span>
                      </>
                    )}
                    {!ts.builtIn && cachedIds.has(ts.id) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{STRINGS.tileSets.cachedLocally}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {canUseInLobby && (
                    <button
                      type="button"
                      onClick={() => handleUseInLobby(ts.id)}
                      className="min-h-[38px] rounded-lg bg-emerald-900 px-3 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      {STRINGS.tileSets.useInLobby}
                    </button>
                  )}

                  <Link
                    to={`/tilesets/${ts.id}`}
                    className="inline-flex items-center gap-1 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                    {ts.canEdit ? STRINGS.tileSets.edit : 'View'}
                  </Link>

                  <button
                    type="button"
                    onClick={() => handleDuplicate(ts.id)}
                    className="inline-flex items-center gap-1 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    {STRINGS.tileSets.duplicate}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleExport(ts.id)}
                    className="inline-flex items-center gap-1 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Export
                  </button>

                  {ts.canEdit && (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(ts)}
                      aria-label={`Delete ${ts.name}`}
                      className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.name ?? ''}"?`}
        description="This removes the tile set from the shared server library. Games already in progress keep their snapshotted copy."
        confirmLabel="Delete Tile Set"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await deleteTileSet(deleteTarget.id);
            setDeleteTarget(null);
            fetchList();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Delete failed.');
            setDeleteTarget(null);
          }
        }}
      />
    </main>
  );
};

export const TileSetEditorScreen: React.FC = () => {
  const {id} = useParams<{id: string}>();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();

  const [loading, setLoading] = useState(!isNew);
  const [record, setRecord] = useState<TileSetRecord | null>(null);
  const [name, setName] = useState('Custom Set');
  const [locale, setLocale] = useState('en');
  const [direction, setDirection] = useState<Direction>('ltr');
  const [blanksDraft, setBlanksDraft] = useState('2');
  const [rackSizeDraft, setRackSizeDraft] = useState('7');
  const [bingoBonusDraft, setBingoBonusDraft] = useState('50');
  const [tiles, setTiles] = useState<EditableTileRow[]>(() => [
    {uid: makeRowUid(), symbol: 'A', countDraft: '5', pointsDraft: '1'},
    {uid: makeRowUid(), symbol: 'B', countDraft: '3', pointsDraft: '3'},
  ]);

  const [bulkInput, setBulkInput] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const [conflictRecord, setConflictRecord] = useState<TileSetRecord | null>(null);
  const [saving, setSaving] = useState(false);

  const loadRecord = useCallback(async (targetId: string) => {
    setLoading(true);
    setServerError(null);
    setConflictRecord(null);
    try {
      const rec = await getTileSet(targetId);
      setRecord(rec);
      setName(rec.name);
      setLocale(rec.locale);
      setDirection(rec.direction);
      setBlanksDraft(String(rec.blanks));
      setRackSizeDraft(String(rec.rackSize));
      setBingoBonusDraft(String(rec.bingoBonus));
      setTiles(
        rec.tiles.map((t) => ({
          uid: makeRowUid(),
          symbol: t.symbol,
          countDraft: String(t.count),
          pointsDraft: String(t.points),
        })),
      );
    } catch (e) {
      setServerError(e instanceof Error ? e.message : 'Failed to load tile set.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isNew || !id) return;
    let cancelled = false;
    getTileSet(id)
      .then((rec) => {
        if (cancelled) return;
        setRecord(rec);
        setName(rec.name);
        setLocale(rec.locale);
        setDirection(rec.direction);
        setBlanksDraft(String(rec.blanks));
        setRackSizeDraft(String(rec.rackSize));
        setBingoBonusDraft(String(rec.bingoBonus));
        setTiles(
          rec.tiles.map((t) => ({
            uid: makeRowUid(),
            symbol: t.symbol,
            countDraft: String(t.count),
            pointsDraft: String(t.points),
          })),
        );
        setServerError(null);
        setConflictRecord(null);
      })
      .catch((e) => {
        if (!cancelled) {
          setServerError(e instanceof Error ? e.message : 'Failed to load tile set.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isNew, id]);

  const readOnly = !isNew && record ? !record.canEdit : false;

  const parsedTilesForValidation = useMemo<TileDefinition[]>(
    () =>
      tiles.map((row) => ({
        symbol: row.symbol,
        count: parseDraftInt(row.countDraft),
        points: parseDraftInt(row.pointsDraft),
      })),
    [tiles],
  );

  const liveValidation = useMemo(() => {
    return validateTileSetInput({
      name,
      version: 1,
      locale,
      direction,
      tiles: parsedTilesForValidation,
      blanks: parseDraftInt(blanksDraft),
      rackSize: parseDraftInt(rackSizeDraft),
      bingoBonus: parseDraftInt(bingoBonusDraft),
    });
  }, [
    name,
    locale,
    direction,
    parsedTilesForValidation,
    blanksDraft,
    rackSizeDraft,
    bingoBonusDraft,
  ]);

  const previewSet: TileSet = {
    id: record?.id ?? 'preview',
    name,
    version: 1,
    locale: locale || 'en',
    direction,
    tiles: tiles.map((row) => ({
      symbol: row.symbol,
      count: toSafePreviewInt(row.countDraft),
      points: toSafePreviewInt(row.pointsDraft),
    })),
    blanks: toSafePreviewInt(blanksDraft),
    rackSize: toSafePreviewInt(rackSizeDraft) || 7,
    bingoBonus: toSafePreviewInt(bingoBonusDraft),
  };
  const totals = getTileSetTotals(previewSet);

  const handleBulkAdd = () => {
    if (!bulkInput.trim()) return;
    const added = bulkSplitSymbols(
      bulkInput,
      locale || 'en',
      tiles.map((t) => t.symbol),
    );
    if (added.length > 0) {
      setTiles([
        ...tiles,
        ...added.map((sym) => ({
          uid: makeRowUid(),
          symbol: sym,
          countDraft: '1',
          pointsDraft: '1',
        })),
      ]);
    }
    setBulkInput('');
  };

  const moveRow = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= tiles.length) return;
    const copy = [...tiles];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setTiles(copy);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !liveValidation.ok) return;
    setSaving(true);
    setServerError(null);
    setConflictRecord(null);

    try {
      if (isNew) {
        const created = await createTileSet({
          name: liveValidation.tileSet.name,
          locale: liveValidation.tileSet.locale,
          direction: liveValidation.tileSet.direction,
          tiles: liveValidation.tileSet.tiles,
          blanks: liveValidation.tileSet.blanks,
          rackSize: liveValidation.tileSet.rackSize,
          bingoBonus: liveValidation.tileSet.bingoBonus,
        });
        navigate(`/tilesets/${created.id}`);
      } else if (record) {
        const updated = await updateTileSet(record.id, record.revision, {
          name: liveValidation.tileSet.name,
          locale: liveValidation.tileSet.locale,
          direction: liveValidation.tileSet.direction,
          tiles: liveValidation.tileSet.tiles,
          blanks: liveValidation.tileSet.blanks,
          rackSize: liveValidation.tileSet.rackSize,
          bingoBonus: liveValidation.tileSet.bingoBonus,
        });
        setRecord(updated);
      }
    } catch (err) {
      if (err instanceof TileSetConflictError) {
        setServerError(STRINGS.tileSets.conflictWarning);
        setConflictRecord(err.current ?? null);
      } else if (err instanceof TileSetValidationError) {
        setServerError(err.message);
      } else {
        setServerError(err instanceof Error ? err.message : 'Save failed.');
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 text-center text-sm text-slate-500">
        Loading…
      </main>
    );
  }

  const fieldErrors = liveValidation.ok ? {} : liveValidation.fieldErrors;

  return (
    <main className="mx-auto max-w-5xl px-4 sm:px-6 py-8 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            to="/tilesets"
            className="inline-flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Library
          </Link>
          <span aria-hidden="true" className="text-slate-300">
            /
          </span>
          <h1 className="font-display text-2xl font-bold text-slate-950">
            {isNew ? 'Create Tile Set' : readOnly ? 'View Tile Set' : 'Edit Tile Set'}
          </h1>
        </div>

        <div className="text-sm font-mono tabular-nums text-slate-700">
          Total: <strong>{totals.tileCount}</strong> tiles · <strong>{totals.totalPoints}</strong>{' '}
          pts
        </div>
      </div>

      {readOnly && record && (
        <div className="rounded-xl border border-slate-200 bg-slate-100 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-700">
          <span>
            This tile set is read-only ({record.builtIn ? 'built-in' : 'owned by another browser'}).
            Duplicate it to make your own editable copy.
          </span>
          <button
            type="button"
            onClick={async () => {
              setServerError(null);
              try {
                const dup = await createTileSet({
                  name: truncateGraphemes(`${record.name} (Copy)`, 40),
                  locale: record.locale,
                  direction: record.direction,
                  tiles: record.tiles,
                  blanks: record.blanks,
                  rackSize: record.rackSize,
                  bingoBonus: record.bingoBonus,
                });
                navigate(`/tilesets/${dup.id}`);
              } catch (e) {
                setServerError(e instanceof Error ? e.message : 'Failed to duplicate tile set.');
              }
            }}
            className="min-h-[38px] rounded-lg bg-emerald-900 px-3.5 text-xs font-semibold text-white cursor-pointer"
          >
            Duplicate & Edit
          </button>
        </div>
      )}

      {serverError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-red-800"
        >
          <span>{serverError}</span>
          {conflictRecord && id && (
            <button
              type="button"
              onClick={() => loadRecord(id)}
              className="rounded-lg bg-red-800 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              Reload Latest (rev {conflictRecord.revision})
            </button>
          )}
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 flex flex-col gap-5">
          {/* Metadata */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
              Set Name (1–40 chars)
              <input
                type="text"
                disabled={readOnly}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm disabled:bg-slate-50"
              />
              {fieldErrors.name && (
                <span className="mt-1 block text-xs text-red-700">{fieldErrors.name}</span>
              )}
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Locale (BCP 47, e.g. en, ar, tr)
              <input
                type="text"
                disabled={readOnly}
                value={locale}
                onChange={(e) => setLocale(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm disabled:bg-slate-50"
              />
              {fieldErrors.locale && (
                <span className="mt-1 block text-xs text-red-700">{fieldErrors.locale}</span>
              )}
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Script Direction
              <select
                disabled={readOnly}
                value={direction}
                onChange={(e) => setDirection(e.target.value as Direction)}
                className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm disabled:bg-slate-50"
              >
                <option value="ltr">LTR (Left-to-Right)</option>
                <option value="rtl">RTL (Right-to-Left, mirrored board)</option>
              </select>
            </label>

            <label className="block text-sm font-medium text-slate-700">
              Blanks (0–10)
              <input
                type="number"
                disabled={readOnly}
                min={0}
                max={10}
                value={blanksDraft}
                onChange={(e) => setBlanksDraft(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm tabular-nums disabled:bg-slate-50"
              />
              {fieldErrors.blanks && (
                <span className="mt-1 block text-xs text-red-700">{fieldErrors.blanks}</span>
              )}
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm font-medium text-slate-700">
                Rack (1–10)
                <input
                  type="number"
                  disabled={readOnly}
                  min={1}
                  max={10}
                  value={rackSizeDraft}
                  onChange={(e) => setRackSizeDraft(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm tabular-nums disabled:bg-slate-50"
                />
                {fieldErrors.rackSize && (
                  <span className="mt-1 block text-xs text-red-700">{fieldErrors.rackSize}</span>
                )}
              </label>

              <label className="block text-sm font-medium text-slate-700">
                Bingo (0–200)
                <input
                  type="number"
                  disabled={readOnly}
                  min={0}
                  max={200}
                  value={bingoBonusDraft}
                  onChange={(e) => setBingoBonusDraft(e.target.value)}
                  className="mt-1 w-full min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm tabular-nums disabled:bg-slate-50"
                />
                {fieldErrors.bingoBonus && (
                  <span className="mt-1 block text-xs text-red-700">{fieldErrors.bingoBonus}</span>
                )}
              </label>
            </div>
          </div>

          {/* Bulk Add */}
          {!readOnly && (
            <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col gap-2">
              <label className="text-xs font-semibold text-slate-700">
                Bulk Add Symbols (paste alphabet letters; splits into graphemes automatically)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  dir={direction}
                  value={bulkInput}
                  onChange={(e) => setBulkInput(e.target.value)}
                  placeholder="e.g. ابتثجحخد or ABCDEF"
                  className="flex-1 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm"
                />
                <button
                  type="button"
                  onClick={handleBulkAdd}
                  className="min-h-[44px] rounded-lg border border-slate-300 bg-slate-50 px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                >
                  Add Letters
                </button>
              </div>
            </div>
          )}

          {/* Tile Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-slate-900">
                Tile Definitions ({tiles.length})
              </h2>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() =>
                    setTiles([
                      ...tiles,
                      {uid: makeRowUid(), symbol: '', countDraft: '1', pointsDraft: '1'},
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-900 hover:underline cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add Row
                </button>
              )}
            </div>

            {fieldErrors.tiles && (
              <p className="px-4 py-2 text-xs font-medium text-red-700 bg-red-50">
                {fieldErrors.tiles}
              </p>
            )}

            <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
              {tiles.map((t, idx) => {
                const symErr = fieldErrors[`tiles.${idx}.symbol`];
                const cntErr = fieldErrors[`tiles.${idx}.count`];
                const ptsErr = fieldErrors[`tiles.${idx}.points`];
                return (
                  <div key={t.uid} className="px-4 py-2.5 flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        dir={direction}
                        disabled={readOnly}
                        value={t.symbol}
                        aria-label={`Symbol row ${idx + 1}`}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTiles((prev) =>
                            prev.map((row) => (row.uid === t.uid ? {...row, symbol: val} : row)),
                          );
                        }}
                        className="w-20 min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-center font-bold text-sm disabled:bg-slate-50"
                      />
                      <label className="flex items-center gap-1 text-xs text-slate-600">
                        Qty
                        <input
                          type="number"
                          disabled={readOnly}
                          min={0}
                          max={99}
                          value={t.countDraft}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTiles((prev) =>
                              prev.map((row) =>
                                row.uid === t.uid ? {...row, countDraft: val} : row,
                              ),
                            );
                          }}
                          className="w-16 min-h-[40px] rounded-lg border border-slate-300 px-2 text-sm tabular-nums disabled:bg-slate-50"
                        />
                      </label>
                      <label className="flex items-center gap-1 text-xs text-slate-600">
                        Pts
                        <input
                          type="number"
                          disabled={readOnly}
                          min={0}
                          max={99}
                          value={t.pointsDraft}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTiles((prev) =>
                              prev.map((row) =>
                                row.uid === t.uid ? {...row, pointsDraft: val} : row,
                              ),
                            );
                          }}
                          className="w-16 min-h-[40px] rounded-lg border border-slate-300 px-2 text-sm tabular-nums disabled:bg-slate-50"
                        />
                      </label>

                      {!readOnly && (
                        <div className="ms-auto flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveRow(idx, -1)}
                            aria-label="Move up"
                            className="p-2 rounded border border-slate-200 disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === tiles.length - 1}
                            onClick={() => moveRow(idx, 1)}
                            aria-label="Move down"
                            className="p-2 rounded border border-slate-200 disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setTiles((prev) => prev.filter((row) => row.uid !== t.uid))
                            }
                            aria-label="Delete row"
                            className="p-2 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                    {(symErr || cntErr || ptsErr) && (
                      <div className="text-xs text-red-700">{symErr || cntErr || ptsErr}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {!readOnly && (
            <button
              type="submit"
              disabled={!liveValidation.ok || saving}
              className="w-full min-h-[48px] rounded-lg bg-emerald-900 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
            >
              {saving ? 'Saving…' : isNew ? 'Save to Library' : 'Save Changes'}
            </button>
          )}
        </div>

        {/* Right: Direction-Aware Live Preview */}
        <aside className="lg:col-span-5 flex flex-col gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col gap-4">
            <h2 className="font-display text-sm font-bold text-slate-900">
              Direction & Font Preview ({direction.toUpperCase()})
            </h2>

            <div>
              <div className="text-xs text-slate-500 mb-1.5">Sample Word Row</div>
              <div
                dir={direction}
                className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3"
              >
                {tiles.slice(0, 6).map((t) => (
                  <div
                    key={t.uid}
                    className="relative w-10 h-10 rounded-md border border-amber-300 bg-[#FEF9E7] flex items-center justify-center font-bold text-slate-950"
                  >
                    <span>{t.symbol || '·'}</span>
                    <span className="absolute end-1 bottom-0.5 font-mono text-[9px] text-slate-600 leading-none">
                      {toSafePreviewInt(t.pointsDraft)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 mb-1.5">Full Palette Flow</div>
              <div dir={direction} className="flex flex-wrap gap-1.5">
                {tiles.map((t) => (
                  <span
                    key={t.uid}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-900"
                  >
                    <bdi>{t.symbol || '?'}</bdi>
                    <span className="font-mono text-[10px] text-slate-500">
                      {toSafePreviewInt(t.pointsDraft)}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div>
            {BUILTIN_ENGLISH_SET.name}: {getTileSetTotals(BUILTIN_ENGLISH_SET).tileCount} tiles
            <br />
            {BUILTIN_ARABIC_SET.name}: {getTileSetTotals(BUILTIN_ARABIC_SET).tileCount} tiles
          </div>
        </aside>
      </form>
    </main>
  );
};
