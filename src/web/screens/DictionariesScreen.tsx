import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {createPortal} from 'react-dom';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Search,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  BUILTIN_WESPA_DICTIONARY_ID,
  normalizeDictionaryWord,
  parseWordListText,
} from '../../engine/dictionary.ts';
import {isValidLocale} from '../../engine/text.ts';
import type {DictionarySummary} from '../../engine/types.ts';
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {
  checkServerDictionaryWord,
  deleteOfflineDictionary,
  deleteServerDictionary,
  listOfflineDictionaries,
  listServerDictionaries,
  loadBuiltInWespaWords,
  loadDictionaryWordsForLocalJudge,
  saveOfflineDictionary,
  uploadServerDictionary,
} from '../dictionaryStore.ts';
import {useAppStore} from '../store/appStore.ts';
import {STRINGS} from '../strings.ts';

export const DictionariesScreen: React.FC = () => {
  const {room, localLobby} = useAppStore();
  const activeTileSet = room?.lobbySettings.tileSet ?? localLobby.lobbySettings.tileSet;

  const [dictionaries, setDictionaries] = useState<DictionarySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [localeFilter, setLocaleFilter] = useState('');
  const [cachingBuiltIn, setCachingBuiltIn] = useState(false);

  // Accordion toggles
  const [checkerOpen, setCheckerOpen] = useState(true);
  const [listsOpen, setListsOpen] = useState(true);

  // Inline Quick Word Checker
  const [quickDictId, setQuickDictId] = useState<string>('');
  const [quickWord, setQuickWord] = useState('');
  const [quickChecking, setQuickChecking] = useState(false);
  const [quickResult, setQuickResult] = useState<{
    word: string;
    normalized: string;
    valid: boolean;
  } | null>(null);

  // Upload modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [uploadLocale, setUploadLocale] = useState(activeTileSet.locale || 'en');
  const [uploadRawText, setUploadRawText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Test Word modal (for standalone inspection / test compatibility)
  const [testTarget, setTestTarget] = useState<DictionarySummary | null>(null);
  const [testWordInput, setTestWordInput] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    word: string;
    normalized: string;
    valid: boolean;
  } | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<DictionarySummary | null>(null);

  const fetchMergedDictionaries = useCallback(async (): Promise<DictionarySummary[]> => {
    const offline = await listOfflineDictionaries();
    const server = await listServerDictionaries().catch(() => [] as DictionarySummary[]);
    const byId = new Map<string, DictionarySummary>();
    for (const d of offline) {
      byId.set(d.id, d);
    }
    for (const s of server) {
      const existing = byId.get(s.id);
      byId.set(s.id, {
        ...s,
        cachedLocally: existing?.cachedLocally ?? false,
        canDelete: s.canDelete || Boolean(existing?.canDelete),
      });
    }
    return Array.from(byId.values()).sort((a, b) => {
      if (a.builtIn !== b.builtIn) return a.builtIn ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchMergedDictionaries();
      setDictionaries(list);
      if (!quickDictId && list.length > 0) {
        setQuickDictId(list[0].id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load dictionaries.');
    } finally {
      setLoading(false);
    }
  }, [fetchMergedDictionaries, quickDictId]);

  useEffect(() => {
    let cancelled = false;
    fetchMergedDictionaries()
      .then((merged) => {
        if (!cancelled) {
          setDictionaries(merged);
          if (merged.length > 0) {
            setQuickDictId((prev) => prev || merged[0].id);
          }
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load dictionaries.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchMergedDictionaries]);

  const locales = useMemo(
    () => Array.from(new Set(dictionaries.map((d) => d.locale))).sort(),
    [dictionaries],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dictionaries.filter((d) => {
      if (localeFilter && d.locale.toLowerCase() !== localeFilter.toLowerCase()) return false;
      if (q && !d.name.toLowerCase().includes(q) && !d.locale.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [dictionaries, localeFilter, search]);

  const parsedPreview = useMemo(() => {
    if (!uploadRawText.trim()) return null;
    const loc = isValidLocale(uploadLocale.trim()) ? uploadLocale.trim() : 'en';
    return parseWordListText(uploadRawText, loc, activeTileSet);
  }, [uploadRawText, uploadLocale, activeTileSet]);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    const text = await file.text();
    setUploadRawText(text);
    if (!uploadName.trim()) {
      setUploadName(file.name.replace(/\.txt$/i, '').slice(0, 60));
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = uploadName.trim();
    const cleanLocale = uploadLocale.trim();
    if (!cleanName) {
      setUploadError('Enter a dictionary name.');
      return;
    }
    if (!isValidLocale(cleanLocale)) {
      setUploadError('Enter a valid BCP-47 language code (for example en, ar, fr).');
      return;
    }
    if (!uploadRawText.trim()) {
      setUploadError('Select a .txt word list file or paste words.');
      return;
    }

    setUploading(true);
    setUploadError(null);
    try {
      let assignedId: string | undefined;
      try {
        const srv = await uploadServerDictionary({
          name: cleanName,
          locale: cleanLocale,
          rawText: uploadRawText,
        });
        assignedId = srv.id;
      } catch (srvErr) {
        if (
          typeof navigator !== 'undefined' &&
          navigator.onLine &&
          srvErr instanceof Error &&
          !srvErr.message.includes('Failed to fetch')
        ) {
          throw srvErr;
        }
      }

      const saved = await saveOfflineDictionary(
        {
          id: assignedId,
          name: cleanName,
          locale: cleanLocale,
          rawText: uploadRawText,
        },
        activeTileSet,
      );

      setUploadOpen(false);
      setUploadName('');
      setUploadRawText('');
      setNotice(
        `Saved "${saved.summary.name}" (${saved.summary.wordCount.toLocaleString()} words).`,
      );
      await loadList();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to save dictionary.');
    } finally {
      setUploading(false);
    }
  };

  const handleCacheWespa = async () => {
    setCachingBuiltIn(true);
    setError(null);
    try {
      await loadBuiltInWespaWords();
      setNotice('Built-in WESPA dictionary downloaded for offline Single-Device judging.');
      await loadList();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to cache built-in dictionary.');
    } finally {
      setCachingBuiltIn(false);
    }
  };

  const handleQuickCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    const word = quickWord.trim();
    if (!word || !quickDictId) return;
    const target = dictionaries.find((d) => d.id === quickDictId);
    if (!target) return;

    setQuickChecking(true);
    setQuickResult(null);
    try {
      const localWords = await loadDictionaryWordsForLocalJudge(target.id).catch(() => null);
      if (localWords) {
        const normalized = normalizeDictionaryWord(word, target.locale);
        setQuickResult({
          word,
          normalized,
          valid: normalized.length >= 2 && localWords.has(normalized),
        });
      } else {
        const res = await checkServerDictionaryWord(target.id, word);
        setQuickResult({
          word: res.word,
          normalized: res.normalized,
          valid: res.valid,
        });
      }
    } catch {
      setQuickResult({
        word,
        normalized: word.toUpperCase(),
        valid: false,
      });
    } finally {
      setQuickChecking(false);
    }
  };

  const handleTestWordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testTarget || !testWordInput.trim()) return;
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const localWords = await loadDictionaryWordsForLocalJudge(testTarget.id).catch(() => null);
      if (localWords) {
        const normalized = normalizeDictionaryWord(testWordInput, testTarget.locale);
        setTestResult({
          word: testWordInput.trim(),
          normalized,
          valid: normalized.length >= 2 && localWords.has(normalized),
        });
      } else {
        const res = await checkServerDictionaryWord(testTarget.id, testWordInput);
        setTestResult({
          word: res.word,
          normalized: res.normalized,
          valid: res.valid,
        });
      }
    } catch (e) {
      setTestError(e instanceof Error ? e.message : 'Could not check word.');
    } finally {
      setTesting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setError(null);
    try {
      try {
        await deleteServerDictionary(deleteTarget.id);
      } catch {
        // Might exist offline-only
      }
      await deleteOfflineDictionary(deleteTarget.id);
      setDeleteTarget(null);
      await loadList();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete dictionary.');
      setDeleteTarget(null);
    }
  };

  return (
    <article
      aria-label={STRINGS.dictionaries.title}
      className="h-full min-h-0 flex flex-col justify-between gap-2.5 overflow-hidden rounded-2xl border-2 border-[#5c3e27] bg-[#382518]/95 p-3.5 sm:p-4 text-[#f4ebd0] shadow-xl"
    >
      {/* Header Row */}
      <div className="shrink-0 flex items-center justify-between gap-2 pb-2 border-b border-[#4d3320]">
        <div className="flex items-center gap-2 min-w-0">
          <BookOpen className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
            {STRINGS.dictionaries.title}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            setUploadLocale(activeTileSet.locale || 'en');
            setUploadError(null);
            setUploadOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-800 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer shrink-0"
        >
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{STRINGS.dictionaries.uploadAction}</span>
        </button>
      </div>

      {/* Notice / Error banners */}
      {notice && (
        <div className="shrink-0 flex items-center justify-between rounded-lg border border-emerald-700 bg-emerald-950/80 px-2.5 py-1.5 text-xs font-medium text-emerald-200">
          <span className="truncate">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ms-2 text-[11px] font-semibold underline text-emerald-300 hover:text-white"
          >
            {STRINGS.play.dismiss}
          </button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="shrink-0 flex items-center justify-between rounded-lg border border-red-700 bg-red-950/80 px-2.5 py-1.5 text-xs font-medium text-red-200"
        >
          <span className="truncate">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="ms-2 text-[11px] font-semibold underline text-red-300 hover:text-white"
          >
            {STRINGS.play.dismiss}
          </button>
        </div>
      )}

      {/* Accordion 1: Quick Word Checker */}
      <section className="shrink-0 rounded-xl border border-[#4d3320] bg-[#24170f]/90 overflow-hidden">
        <button
          type="button"
          onClick={() => setCheckerOpen((v) => !v)}
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-[#e0d0b8] hover:bg-[#2e1d13] cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            Quick Word Checker
          </span>
          {checkerOpen ? (
            <ChevronUp className="w-3.5 h-3.5 text-[#a89078]" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[#a89078]" />
          )}
        </button>

        {checkerOpen && (
          <form onSubmit={handleQuickCheck} className="p-2.5 pt-0 flex flex-col gap-2">
            <div className="flex gap-1.5">
              <select
                value={quickDictId}
                onChange={(e) => {
                  setQuickDictId(e.target.value);
                  setQuickResult(null);
                }}
                aria-label="Target dictionary"
                className="w-1/2 min-h-[34px] rounded-lg border border-[#5c3e27] bg-amber-100 shadow-[inset_0_2px_4px_rgba(0,0,0,0.25)] text-slate-900 italic px-2 text-xs focus:border-emerald-500 focus:outline-none truncate"
              >
                {dictionaries.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.locale})
                  </option>
                ))}
              </select>
              <div className="w-1/2 flex gap-1">
                <input
                  type="text"
                  value={quickWord}
                  onChange={(e) => {
                    setQuickWord(e.target.value);
                    setQuickResult(null);
                  }}
                  placeholder={STRINGS.dictionaries.testWordPlaceholder}
                  aria-label="Test word"
                  className="flex-1 min-w-0 min-h-[34px] rounded-lg border border-[#5c3e27] bg-amber-100 shadow-[inset_0_2px_4px_rgba(0,0,0,0.25)] text-slate-900 px-2 text-xs uppercase placeholder-[#88705c] focus:border-emerald-500 focus:outline-none font-mono"
                />
                <button
                  type="submit"
                  disabled={quickChecking || !quickWord.trim()}
                  className="min-h-[34px] rounded-lg border border-emerald-600 bg-emerald-800 px-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  {quickChecking ? '…' : 'Check'}
                </button>
              </div>
            </div>

            {quickResult && (
              <div
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold flex items-center gap-1.5 ${
                  quickResult.valid
                    ? 'border-emerald-700 bg-emerald-400 text-emerald-900'
                    : 'border-red-700 bg-red-500 text-white'
                }`}
              >
                {quickResult.valid ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-slate-900 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-white shrink-0" />
                )}
                <span>
                  <bdi>{quickResult.normalized}</bdi>:{' '}
                  {quickResult.valid
                    ? STRINGS.dictionaries.testWordValid
                    : STRINGS.dictionaries.testWordInvalid}
                </span>
              </div>
            )}
          </form>
        )}
      </section>

      {/* Accordion 2: Word Lists Library (scroll-contained inside) */}
      <section className="flex-1 min-h-0 flex flex-col rounded-xl border border-[#4d3320] bg-[#24170f]/90 overflow-hidden">
        <button
          type="button"
          onClick={() => setListsOpen((v) => !v)}
          className="shrink-0 w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-[#e0d0b8] hover:bg-[#2e1d13] cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            Word Lists ({dictionaries.length})
          </span>
          {listsOpen ? (
            <ChevronUp className="w-3.5 h-3.5 text-[#a89078]" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[#a89078]" />
          )}
        </button>

        {listsOpen && (
          <div className="flex-1 min-h-0 flex flex-col p-2.5 pt-0 gap-2">
            {/* Search row */}
            <div className="shrink-0 flex gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-3 h-3 text-[#a89078] absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={STRINGS.dictionaries.searchPlaceholder}
                  aria-label={STRINGS.dictionaries.searchPlaceholder}
                  className="w-full min-h-[30px] rounded-lg border border-[#5c3e27] bg-amber-100 shadow-[inset_0_2px_4px_rgba(0,0,0,0.25)] text-slate-900 ps-7 pe-2 text-xs placeholder-[#88705c] focus:border-emerald-500 focus:outline-none"
                />
              </div>
              {locales.length > 1 && (
                <select
                  value={localeFilter}
                  onChange={(e) => setLocaleFilter(e.target.value)}
                  aria-label={STRINGS.dictionaries.allLocales}
                  className="min-h-[30px] rounded-lg border border-[#5c3e27] bg-[#1a110a] px-2 text-xs text-[#f4ebd0] focus:border-emerald-500 focus:outline-none shrink-0"
                >
                  <option value="">{STRINGS.dictionaries.allLocales}</option>
                  {locales.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Scrollable list */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pe-1 scrollbar-thin">
              {loading ? (
                <div className="p-4 text-center text-xs text-[#a89078]">Loading dictionaries…</div>
              ) : filtered.length === 0 ? (
                <div className="p-4 text-center text-xs text-[#a89078]">
                  No matching dictionaries.
                </div>
              ) : (
                filtered.map((dict) => (
                  <article
                    key={dict.id}
                    className="rounded-lg border border-[#4d3320] bg-[#1d120a] p-2 flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className="font-semibold text-xs text-white truncate">
                          <bdi>{dict.name}</bdi>
                        </span>
                        <span className="rounded border border-[#5c3e27] bg-[#2a1a0f] px-1.5 py-0.2 text-[10px] font-mono text-[#e0d0b8]">
                          {dict.locale}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 text-[10px]">
                        {dict.builtIn ? (
                          <span className="rounded bg-amber-800 border border-amber-500 px-1.5 py-0.5 text-white font-semibold">
                            {STRINGS.dictionaries.builtIn}
                          </span>
                        ) : (
                          <span className="rounded bg-amber-950/80 border border-amber-700 px-1.5 py-0.5 text-amber-300 font-semibold">
                            {STRINGS.dictionaries.yours}
                          </span>
                        )}
                        {dict.cachedLocally && (
                          <span className="rounded bg-blue-950/80 border border-blue-700 px-1.5 py-0.5 text-blue-300 font-semibold">
                            {STRINGS.dictionaries.offlineReady}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#a89078]">
                      <span className="tabular-nums">{dict.wordCount.toLocaleString()} words</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setTestTarget(dict);
                            setTestWordInput('');
                            setTestResult(null);
                            setTestError(null);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#5c3e27] bg-[#2a1a0f] px-2 py-0.5 text-[10px] font-semibold text-[#f4ebd0] hover:bg-[#3d2516] cursor-pointer"
                        >
                          <Search className="w-2.5 h-2.5 text-emerald-400" aria-hidden="true" />
                          <span>{STRINGS.dictionaries.testWordAction}</span>
                        </button>

                        {dict.id === BUILTIN_WESPA_DICTIONARY_ID && !dict.cachedLocally && (
                          <button
                            type="button"
                            disabled={cachingBuiltIn}
                            onClick={() => void handleCacheWespa()}
                            className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-950/80 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>
                              {cachingBuiltIn
                                ? STRINGS.dictionaries.caching
                                : STRINGS.dictionaries.cacheOffline}
                            </span>
                          </button>
                        )}

                        {dict.canDelete && !dict.builtIn && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(dict)}
                            className="inline-flex items-center gap-0.5 rounded border border-rose-800 bg-rose-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-900 cursor-pointer"
                            aria-label={`Delete ${dict.name}`}
                          >
                            <Trash2 className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>{STRINGS.dictionaries.delete}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>
        )}
      </section>

      {/* Upload Word List Modal via Portal */}
      {uploadOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-dict-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          >
            <form
              onSubmit={handleUploadSubmit}
              className="w-full max-w-lg rounded-2xl border-2 border-[#5c3e27] bg-[#2a1a0f] p-5 sm:p-6 text-[#f4ebd0] shadow-2xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
            >
              <h2 id="upload-dict-title" className="font-display text-lg font-bold text-white">
                {STRINGS.dictionaries.uploadModalTitle}
              </h2>

              {uploadError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-700 bg-red-950/80 px-3 py-2 text-xs font-semibold text-red-200"
                >
                  {uploadError}
                </div>
              )}

              <label className="block text-xs font-semibold text-[#e0d0b8]">
                {STRINGS.dictionaries.nameLabel}
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={uploadName}
                  onChange={(e) => setUploadName(e.target.value)}
                  placeholder="e.g. Arabic ODS / Custom House List"
                  className="mt-1 w-full min-h-[40px] rounded-lg border border-[#5c3e27] bg-[#1a110a] px-3 text-sm text-white placeholder-[#88705c] focus:border-emerald-500 focus:outline-none"
                />
              </label>

              <div>
                <label className="block text-xs font-semibold text-[#e0d0b8]">
                  {STRINGS.dictionaries.localeLabel}
                  <input
                    type="text"
                    required
                    maxLength={16}
                    value={uploadLocale}
                    onChange={(e) => setUploadLocale(e.target.value)}
                    placeholder="en, ar, fr, es…"
                    className="mt-1 w-full min-h-[40px] rounded-lg border border-[#5c3e27] bg-[#1a110a] px-3 text-sm font-mono text-white placeholder-[#88705c] focus:border-emerald-500 focus:outline-none"
                  />
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {['en', 'ar', 'fr', 'es', 'de'].map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setUploadLocale(code)}
                      className={`rounded border px-2 py-0.5 text-[11px] font-mono font-semibold cursor-pointer ${
                        uploadLocale.trim().toLowerCase() === code
                          ? 'border-emerald-600 bg-emerald-800 text-white'
                          : 'border-[#5c3e27] bg-[#1a110a] text-[#a89078] hover:text-white'
                      }`}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block text-xs font-semibold text-[#e0d0b8]">
                {STRINGS.dictionaries.fileLabel}
                <input
                  type="file"
                  accept=".txt,text/plain"
                  onChange={handleFilePick}
                  className="mt-1 block w-full text-xs text-[#a89078] file:me-3 file:min-h-[36px] file:rounded-lg file:border file:border-[#5c3e27] file:bg-[#1a110a] file:px-3 file:text-xs file:font-semibold file:text-[#f4ebd0] hover:file:bg-[#2e1d13] cursor-pointer"
                />
              </label>

              <label className="block text-xs font-semibold text-[#e0d0b8]">
                Or paste words (one per line)
                <textarea
                  rows={4}
                  value={uploadRawText}
                  onChange={(e) => setUploadRawText(e.target.value)}
                  placeholder={'APPLE\nORANGE\nQI'}
                  className="mt-1 w-full rounded-lg border border-[#5c3e27] bg-[#1a110a] p-2.5 text-xs font-mono text-white placeholder-[#88705c] focus:border-emerald-500 focus:outline-none"
                />
              </label>

              {parsedPreview && (
                <div className="rounded-lg border border-[#4d3320] bg-[#1a110a] p-3 text-xs text-[#e0d0b8] flex flex-col gap-1.5">
                  <div className="font-semibold text-white tabular-nums">
                    Parsed {parsedPreview.words.length.toLocaleString()} valid words (
                    {parsedPreview.duplicatesRemoved} duplicates removed,{' '}
                    {parsedPreview.ignoredLines} ignored).
                  </div>
                  {parsedPreview.unknownCharExamples.length > 0 && (
                    <div className="flex items-start gap-1.5 text-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        {STRINGS.dictionaries.unknownCharWarning}{' '}
                        <strong className="font-mono">
                          {parsedPreview.unknownCharExamples.join(', ')}
                        </strong>
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-[#4d3320]">
                <button
                  type="button"
                  onClick={() => setUploadOpen(false)}
                  className="min-h-[38px] rounded-lg border border-[#5c3e27] bg-[#1a110a] px-4 text-xs font-semibold text-[#e0d0b8] hover:bg-[#382518] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="min-h-[38px] rounded-lg border border-emerald-600 bg-emerald-800 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  {uploading ? 'Saving…' : 'Save Dictionary'}
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      {/* Standalone Test Word Modal via Portal */}
      {testTarget &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="test-word-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          >
            <form
              onSubmit={handleTestWordSubmit}
              className="w-full max-w-md rounded-2xl border-2 border-[#5c3e27] bg-[#2a1a0f] p-5 sm:p-6 text-[#f4ebd0] shadow-2xl flex flex-col gap-4"
            >
              <div>
                <h2 id="test-word-title" className="font-display text-lg font-bold text-white">
                  {STRINGS.dictionaries.testWordModalTitle}
                </h2>
                <p className="text-xs text-[#a89078] mt-0.5">
                  <bdi>{testTarget.name}</bdi> ({testTarget.locale})
                </p>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  autoFocus
                  value={testWordInput}
                  onChange={(e) => {
                    setTestWordInput(e.target.value);
                    setTestResult(null);
                  }}
                  placeholder={STRINGS.dictionaries.testWordPlaceholder}
                  className="flex-1 min-h-[42px] rounded-lg border border-[#5c3e27] bg-[#1a110a] px-3 text-sm text-white placeholder-[#88705c] focus:border-emerald-500 focus:outline-none uppercase font-mono"
                />
                <button
                  type="submit"
                  disabled={testing || !testWordInput.trim()}
                  className="min-h-[42px] rounded-lg border border-emerald-600 bg-emerald-800 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {testing ? 'Checking…' : STRINGS.dictionaries.testWordSubmit}
                </button>
              </div>

              {testError && (
                <div className="rounded-lg border border-red-700 bg-red-950/80 px-3 py-2 text-xs font-semibold text-red-200">
                  {testError}
                </div>
              )}

              {testResult && (
                <div
                  className={`rounded-lg border px-3 py-2 text-sm font-semibold flex items-center gap-2 ${
                    testResult.valid
                      ? 'border-emerald-700 bg-emerald-950/80 text-emerald-200'
                      : 'border-red-700 bg-red-950/80 text-red-200'
                  }`}
                >
                  {testResult.valid ? (
                    <CheckCircle2
                      className="w-4 h-4 text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <XCircle className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
                  )}
                  <span>
                    <bdi>{testResult.normalized}</bdi>:{' '}
                    {testResult.valid
                      ? STRINGS.dictionaries.testWordValid
                      : STRINGS.dictionaries.testWordInvalid}
                  </span>
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setTestTarget(null)}
                  className="min-h-[38px] rounded-lg border border-[#5c3e27] bg-[#1a110a] px-4 text-xs font-semibold text-[#e0d0b8] hover:bg-[#382518] cursor-pointer"
                >
                  Close
                </button>
              </div>
            </form>
          </div>,
          document.body,
        )}

      {/* Delete Target Confirm */}
      {deleteTarget && (
        <ConfirmDialog
          open
          title="Delete Dictionary"
          description={`Remove "${deleteTarget.name}" (${deleteTarget.locale}) from the dictionary library?`}
          confirmLabel="Delete"
          destructive
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void handleDeleteConfirm()}
        />
      )}
    </article>
  );
};
