import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, EyeOff, FilterX, Loader2, X } from 'lucide-react';
import { bulkDismissLeads, fetchLeads } from '../api.ts';
import type { DatasetKind, LeadFilters, LeadRecord } from '../types.ts';

interface AutoDismissModalProps {
  open: boolean;
  dataset: DatasetKind;
  initialMinPin: number;
  initialMinCv: number;
  initialIncludeExcluded: boolean;
  onClose: () => void;
  onCompleted: (result: {
    dismissed: number;
    ids: number[];
    summary: string;
  }) => void;
}

function clampScore(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function AutoDismissModal({
  open,
  dataset,
  initialMinPin,
  initialMinCv,
  initialIncludeExcluded,
  onClose,
  onCompleted,
}: AutoDismissModalProps) {
  const [usePin, setUsePin] = useState(true);
  const [pinBelow, setPinBelow] = useState(50);
  const [useCv, setUseCv] = useState(true);
  const [cvBelow, setCvBelow] = useState(40);
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [candidates, setCandidates] = useState<LeadRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPinBelow(initialMinPin > 0 ? initialMinPin : 50);
    setCvBelow(initialMinCv > 0 ? initialMinCv : 40);
    setUsePin(true);
    setUseCv(true);
    setIncludeExcluded(initialIncludeExcluded);
    setError(null);
  }, [open, initialMinPin, initialMinCv, initialIncludeExcluded]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    const query: LeadFilters = {
      dataset,
      status: 'new',
      workMode: 'all',
      locationTier: 'all',
      tag: 'all',
      sourceId: 'all',
      applyMethod: 'all',
      runId: 'all',
      runMode: 'any',
      minPinScore: 0,
      minCvScore: 0,
      includeExcluded,
      search: '',
      sortBy: 'pinScore',
      sortDir: 'asc',
    };

    void fetchLeads(query)
      .then((rows) => {
        if (!cancelled) setCandidates(rows);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, dataset, includeExcluded]);

  const preview = useMemo(() => {
    const activePin = usePin ? pinBelow : null;
    const activeCv = useCv ? cvBelow : null;
    if (activePin === null && activeCv === null) {
      return { matched: [] as LeadRecord[], pinHits: 0, cvHits: 0 };
    }
    let pinHits = 0;
    let cvHits = 0;
    const matched: LeadRecord[] = [];
    for (const lead of candidates) {
      const hitPin = activePin !== null && lead.pinScore < activePin;
      const hitCv = activeCv !== null && lead.cvScore < activeCv;
      if (hitPin) pinHits++;
      if (hitCv) cvHits++;
      if (hitPin || hitCv) matched.push(lead);
    }
    return { matched, pinHits, cvHits };
  }, [candidates, usePin, pinBelow, useCv, cvBelow]);

  if (!open) return null;

  const canSubmit =
    !loading && !submitting && (usePin || useCv) && preview.matched.length > 0;

  const handleConfirm = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    const activePin = usePin ? pinBelow : null;
    const activeCv = useCv ? cvBelow : null;
    try {
      const res = await bulkDismissLeads({
        dataset,
        pinBelow: activePin,
        cvBelow: activeCv,
        includeExcluded,
      });
      const criteriaParts: string[] = [];
      if (activePin !== null) criteriaParts.push(`Pin < ${activePin}`);
      if (activeCv !== null) criteriaParts.push(`CV < ${activeCv}`);
      onCompleted({
        dismissed: res.dismissed,
        ids: res.ids,
        summary: criteriaParts.join(' OR '),
      });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const datasetLabel = dataset === 'accounts' ? 'Curated Accounts' : 'Search / Tags';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-md border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden text-xs">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-100">
            <FilterX className="w-4 h-4 text-rose-400" />
            Batch Dismiss Low-Score Leads
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="flex items-start gap-2 rounded border border-slate-800 bg-slate-950 px-3 py-2 text-[11px] text-slate-300">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Dismisses <strong>new</strong> leads in <strong>{datasetLabel}</strong> where{' '}
              <strong>either</strong> enabled threshold is below your cutoff. Pinned and Applied
              leads are never touched.
            </span>
          </div>

          {/* Pin Score Threshold */}
          <div
            className={`rounded border p-3 space-y-2 transition-colors ${
              usePin
                ? 'border-sky-500/35 bg-slate-950'
                : 'border-slate-800 bg-slate-950/50 opacity-60'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 font-medium text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={usePin}
                  onChange={(e) => setUsePin(e.target.checked)}
                  className="accent-sky-500"
                />
                Pin Score below
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={pinBelow}
                disabled={!usePin}
                onChange={(e) => setPinBelow(clampScore(Number(e.target.value)))}
                className="w-16 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-right tabular-nums text-sky-300 font-semibold focus:outline-none focus:border-sky-500"
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={pinBelow}
              disabled={!usePin}
              onChange={(e) => setPinBelow(Number(e.target.value))}
              className="w-full accent-sky-500"
            />
          </div>

          <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-slate-500">
            <div className="flex-1 h-px bg-slate-800" />
            <span>or (either condition)</span>
            <div className="flex-1 h-px bg-slate-800" />
          </div>

          {/* CV Score Threshold */}
          <div
            className={`rounded border p-3 space-y-2 transition-colors ${
              useCv
                ? 'border-emerald-500/35 bg-slate-950'
                : 'border-slate-800 bg-slate-950/50 opacity-60'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 font-medium text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useCv}
                  onChange={(e) => setUseCv(e.target.checked)}
                  className="accent-emerald-500"
                />
                CV Fit Score below
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={cvBelow}
                disabled={!useCv}
                onChange={(e) => setCvBelow(clampScore(Number(e.target.value)))}
                className="w-16 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-right tabular-nums text-emerald-300 font-semibold focus:outline-none focus:border-emerald-500"
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={cvBelow}
              disabled={!useCv}
              onChange={(e) => setCvBelow(Number(e.target.value))}
              className="w-full accent-emerald-500"
            />
          </div>

          <label className="flex items-center gap-2 text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeExcluded}
              onChange={(e) => setIncludeExcluded(e.target.checked)}
              className="accent-rose-500"
            />
            Include already-excluded new leads
          </label>

          {/* Live Preview */}
          <div className="rounded border border-slate-800 bg-slate-950 p-3 space-y-2">
            {loading ? (
              <div className="flex items-center gap-2 text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Counting matching leads...
              </div>
            ) : !usePin && !useCv ? (
              <div className="text-amber-300">Enable at least one threshold above.</div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-200">
                    Will dismiss{' '}
                    <strong className="tabular-nums text-rose-400">
                      {preview.matched.length}
                    </strong>{' '}
                    of <span className="tabular-nums text-slate-400">{candidates.length}</span> new
                    leads
                  </span>
                  <span className="text-[11px] tabular-nums text-slate-400">
                    {usePin && `Pin < ${pinBelow}: ${preview.pinHits}`}
                    {usePin && useCv && ' · '}
                    {useCv && `CV < ${cvBelow}: ${preview.cvHits}`}
                  </span>
                </div>

                {preview.matched.length > 0 && (
                  <div className="divide-y divide-slate-800/80 border-t border-slate-800 pt-1.5 max-h-36 overflow-y-auto">
                    {preview.matched.slice(0, 5).map((lead) => (
                      <div
                        key={lead.id}
                        className="py-1 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0 truncate text-slate-300">
                          <span className="text-slate-400">@{lead.author}</span> ·{' '}
                          {lead.roles.length > 0 ? lead.roles.join(', ') : 'Unclassified'}
                        </div>
                        <div className="shrink-0 flex items-center gap-1.5 tabular-nums text-[10px]">
                          <span
                            className={
                              usePin && lead.pinScore < pinBelow
                                ? 'text-rose-400 font-semibold'
                                : 'text-slate-400'
                            }
                          >
                            P:{lead.pinScore}
                          </span>
                          <span
                            className={
                              useCv && lead.cvScore < cvBelow
                                ? 'text-rose-400 font-semibold'
                                : 'text-slate-400'
                            }
                          >
                            CV:{lead.cvScore}
                          </span>
                        </div>
                      </div>
                    ))}
                    {preview.matched.length > 5 && (
                      <div className="pt-1 text-[10px] text-slate-500">
                        + {preview.matched.length - 5} more matching leads
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
              {error}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-slate-800 bg-slate-900/95 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-3 py-1.5 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 cursor-pointer disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canSubmit}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-600 text-white font-medium hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <EyeOff className="w-3.5 h-3.5" />
            )}
            Dismiss {preview.matched.length} Lead{preview.matched.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}
