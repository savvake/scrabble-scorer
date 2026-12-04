import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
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

  // Upload modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [uploadLocale, setUploadLocale] = useState(activeTileSet.locale || 'en');
  const [uploadRawText, setUploadRawText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Test Word modal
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
      setDictionaries(await fetchMergedDictionaries());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load dictionaries.');
    } finally {
      setLoading(false);
    }
  }, [fetchMergedDictionaries]);

  useEffect(() => {
    let cancelled = false;
    fetchMergedDictionaries()
      .then((merged) => {
        if (!cancelled) setDictionaries(merged);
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
        // If server validation explicitly rejected payload (not offline), surface error unless offline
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
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-950">
            {STRINGS.dictionaries.title}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">{STRINGS.dictionaries.subtitle}</p>
        </div>

        <button
          type="button"
          onClick={() => {
            setUploadLocale(activeTileSet.locale || 'en');
            setUploadError(null);
            setUploadOpen(true);
          }}
          className="inline-flex items-center gap-2 min-h-[44px] rounded-lg border border-emerald-950 bg-emerald-900 px-4 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
        >
          <Upload className="w-4 h-4" aria-hidden="true" />
          {STRINGS.dictionaries.uploadAction}
        </button>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded border border-emerald-400 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer ms-4"
          >
            {STRINGS.play.dismiss}
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="rounded border border-red-300 bg-white px-2.5 py-1 text-xs font-semibold text-red-800 hover:bg-red-100 cursor-pointer ms-4"
          >
            {STRINGS.play.dismiss}
          </button>
        </div>
      )}

      {/* Search & Language Filter */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={STRINGS.dictionaries.searchPlaceholder}
            aria-label={STRINGS.dictionaries.searchPlaceholder}
            className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white ps-9 pe-3 text-sm text-slate-900 focus:border-emerald-800 focus:outline-none"
          />
        </div>
        <select
          value={localeFilter}
          onChange={(e) => setLocaleFilter(e.target.value)}
          aria-label={STRINGS.dictionaries.allLocales}
          className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-emerald-800 focus:outline-none"
        >
          <option value="">{STRINGS.dictionaries.allLocales}</option>
          {locales.map((loc) => (
            <option key={loc} value={loc}>
              {loc}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading dictionaries…
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          No matching dictionaries found. Upload a `.txt` word list to get started.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((dict) => (
            <article
              key={dict.id}
              className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                    <h2 className="font-display text-base font-bold text-slate-950 truncate">
                      <bdi>{dict.name}</bdi>
                    </h2>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-mono font-semibold text-slate-800">
                      {dict.locale}
                    </span>
                    {dict.builtIn ? (
                      <span className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                        {STRINGS.dictionaries.builtIn}
                      </span>
                    ) : (
                      <span className="rounded border border-blue-300 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-900">
                        {STRINGS.dictionaries.yours}
                      </span>
                    )}
                    {dict.cachedLocally && (
                      <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                        {STRINGS.dictionaries.offlineReady}
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-2 text-xs text-slate-600 tabular-nums">
                  {dict.wordCount.toLocaleString()} words
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setTestTarget(dict);
                    setTestWordInput('');
                    setTestResult(null);
                    setTestError(null);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" aria-hidden="true" />
                  {STRINGS.dictionaries.testWordAction}
                </button>

                {dict.id === BUILTIN_WESPA_DICTIONARY_ID && !dict.cachedLocally && (
                  <button
                    type="button"
                    disabled={cachingBuiltIn}
                    onClick={() => void handleCacheWespa()}
                    className="inline-flex items-center gap-1.5 min-h-[38px] rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    {cachingBuiltIn
                      ? STRINGS.dictionaries.caching
                      : STRINGS.dictionaries.cacheOffline}
                  </button>
                )}

                {dict.canDelete && !dict.builtIn && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(dict)}
                    className="ms-auto inline-flex items-center gap-1 min-h-[38px] rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {STRINGS.dictionaries.delete}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Upload Word List Modal */}
      {uploadOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-dict-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <form
            onSubmit={handleUploadSubmit}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto"
          >
            <h2 id="upload-dict-title" className="font-display text-lg font-bold text-slate-950">
              {STRINGS.dictionaries.uploadModalTitle}
            </h2>

            {uploadError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800"
              >
                {uploadError}
              </div>
            )}

            <label className="block text-xs font-semibold text-slate-700">
              {STRINGS.dictionaries.nameLabel}
              <input
                type="text"
                required
                maxLength={80}
                value={uploadName}
                onChange={(e) => setUploadName(e.target.value)}
                placeholder="e.g. Arabic ODS / Custom House List"
                className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-emerald-800 focus:outline-none"
              />
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                {STRINGS.dictionaries.localeLabel}
                <input
                  type="text"
                  required
                  maxLength={16}
                  value={uploadLocale}
                  onChange={(e) => setUploadLocale(e.target.value)}
                  placeholder="en, ar, fr, es…"
                  className="mt-1 w-full min-h-[42px] rounded-lg border border-slate-300 px-3 text-sm font-mono text-slate-900 focus:border-emerald-800 focus:outline-none"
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
                        ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {code}
                  </button>
                ))}
              </div>
            </div>

            <label className="block text-xs font-semibold text-slate-700">
              {STRINGS.dictionaries.fileLabel}
              <input
                type="file"
                accept=".txt,text/plain"
                onChange={handleFilePick}
                className="mt-1 block w-full text-xs text-slate-700 file:me-3 file:min-h-[38px] file:rounded-lg file:border file:border-slate-300 file:bg-slate-100 file:px-3 file:text-xs file:font-semibold file:text-slate-800 hover:file:bg-slate-200 cursor-pointer"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-700">
              Or paste words (one per line)
              <textarea
                rows={4}
                value={uploadRawText}
                onChange={(e) => setUploadRawText(e.target.value)}
                placeholder={'APPLE\nORANGE\nQI'}
                className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-xs font-mono text-slate-900 focus:border-emerald-800 focus:outline-none"
              />
            </label>

            {parsedPreview && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 flex flex-col gap-1.5">
                <div className="font-semibold text-slate-900 tabular-nums">
                  Parsed {parsedPreview.words.length.toLocaleString()} valid words (
                  {parsedPreview.duplicatesRemoved} duplicates removed,{' '}
                  {parsedPreview.ignoredLines} ignored).
                </div>
                {parsedPreview.unknownCharExamples.length > 0 && (
                  <div className="flex items-start gap-1.5 text-amber-900">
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

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading}
                className="min-h-[42px] rounded-lg border border-emerald-950 bg-emerald-900 px-4 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {uploading ? 'Saving…' : 'Save Dictionary'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Standalone Test Word Modal */}
      {testTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="test-word-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <form
            onSubmit={handleTestWordSubmit}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl flex flex-col gap-4"
          >
            <div>
              <h2 id="test-word-title" className="font-display text-lg font-bold text-slate-950">
                {STRINGS.dictionaries.testWordModalTitle}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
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
                className="flex-1 min-h-[44px] rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-emerald-800 focus:outline-none"
              />
              <button
                type="submit"
                disabled={testing || !testWordInput.trim()}
                className="min-h-[44px] rounded-lg border border-emerald-950 bg-emerald-900 px-4 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {testing ? 'Checking…' : STRINGS.dictionaries.testWordSubmit}
              </button>
            </div>

            {testError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
                {testError}
              </div>
            )}

            {testResult && (
              <div
                className={`rounded-lg border px-3 py-2.5 text-sm font-semibold flex items-center gap-2 ${
                  testResult.valid
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                    : 'border-red-300 bg-red-50 text-red-900'
                }`}
              >
                {testResult.valid ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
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
                className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
            </div>
          </form>
        </div>
      )}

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
    </main>
  );
};
