import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ExternalLink,
  KeyRound,
  Loader2,
  Play,
  Plus,
  Search,
  Square,
  Terminal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  addCuratedAccount,
  approveDiscoveredAccount,
  cancelScrapeJob,
  deleteCuratedAccount,
  fetchAccounts,
  fetchSources,
  rejectDiscoveredAccount,
  startAccountDiscovery,
  startScrapeJob,
  toggleCuratedAccount,
  triggerFixLogin,
} from '../api.ts';
import type {
  AccountDiscoveryConfig,
  CuratedAccountEntry,
  DatasetKind,
  DiscoveredAccountRecord,
  ScrapeSnapshot,
  SourceSummary,
} from '../types.ts';

interface ScrapeModalProps {
  open: boolean;
  dataset: DatasetKind;
  onClose: () => void;
  snapshot: ScrapeSnapshot;
  onNotify: (msg: string) => void;
}

function formatFollowers(count: number | null | undefined): string {
  if (count === null || count === undefined) return 'n/a';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

function formatShortDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

export function ScrapeModal({ open, dataset, onClose, snapshot, onNotify }: ScrapeModalProps) {
  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [accounts, setAccounts] = useState<CuratedAccountEntry[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredAccountRecord[]>([]);
  const [discoveryCfg, setDiscoveryCfg] = useState<AccountDiscoveryConfig | null>(null);
  const [newHandle, setNewHandle] = useState('');
  const [showSkipped, setShowSkipped] = useState(false);
  const [lookbackDays, setLookbackDays] = useState(30);
  const [sinceLastScrape, setSinceLastScrape] = useState(true);
  const [headless, setHeadless] = useState(false);
  const [starting, setStarting] = useState(false);
  const [accountBusy, setAccountBusy] = useState(false);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const prevLockOwnerRef = useRef<ScrapeSnapshot['lockOwner']>(snapshot.lockOwner);

  const loadAccounts = useCallback(async () => {
    try {
      const data = await fetchAccounts();
      setAccounts(data.accounts);
      setDiscovered(data.discovered);
      setDiscoveryCfg(data.discovery);
      setLookbackDays(data.lookbackDays);
    } catch {
      // ignore initial load error
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    if (dataset === 'accounts') {
      void loadAccounts();
    } else {
      void fetchSources()
        .then((data) => {
          setSources(data.sources);
          setLookbackDays(data.lookbackDays);
          setSelectedIds(new Set(data.sources.filter((s) => s.enabled).map((s) => s.id)));
        })
        .catch(() => {});
    }
  }, [open, dataset, loadAccounts]);

  // Reload discovered candidates automatically when discovery finishes
  useEffect(() => {
    const wasBusy = prevLockOwnerRef.current === 'scraping';
    prevLockOwnerRef.current = snapshot.lockOwner;
    if (open && dataset === 'accounts' && wasBusy && snapshot.lockOwner === 'idle') {
      void loadAccounts();
    }
  }, [open, dataset, snapshot.lockOwner, loadAccounts]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [snapshot.logs.length]);

  if (!open) return null;

  const isScraping = snapshot.lockOwner === 'scraping';
  const isLogin = snapshot.lockOwner === 'login';
  const needsAuth =
    snapshot.lastSummary?.status === 'paused_auth' ||
    snapshot.lastSummary?.status === 'paused_challenge';

  const enabledHandles = accounts.filter((a) => a.enabled).map((a) => a.handle);
  const isDiscoverMode = snapshot.mode === 'discover_accounts';

  const toggleSource = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleStart = async () => {
    if (dataset === 'accounts') {
      if (enabledHandles.length === 0) {
        onNotify('Enable or add at least one curated account.');
        return;
      }
      setStarting(true);
      try {
        const res = await startScrapeJob({
          dataset: 'accounts',
          handles: enabledHandles,
          lookbackDays,
          sinceLastScrape,
          headless,
        });
        if (!res.ok) onNotify(res.error ?? 'Could not start accounts scrape.');
      } catch (err) {
        onNotify(`Start failed: ${(err as Error).message}`);
      } finally {
        setStarting(false);
      }
      return;
    }

    if (selectedIds.size === 0) {
      onNotify('Select at least one source.');
      return;
    }
    setStarting(true);
    try {
      const res = await startScrapeJob({
        dataset: 'search',
        sourceIds: Array.from(selectedIds),
        lookbackDays,
        sinceLastScrape,
        headless,
      });
      if (!res.ok) onNotify(res.error ?? 'Could not start scrape.');
    } catch (err) {
      onNotify(`Start failed: ${(err as Error).message}`);
    } finally {
      setStarting(false);
    }
  };

  const handleDiscover = async () => {
    setStarting(true);
    try {
      const res = await startAccountDiscovery({ headless });
      if (!res.ok) onNotify(res.error ?? 'Could not start account discovery.');
    } catch (err) {
      onNotify(`Discovery failed: ${(err as Error).message}`);
    } finally {
      setStarting(false);
    }
  };

  const handleAddAccount = async () => {
    const cleaned = newHandle.trim().replace(/^@+/, '');
    if (!cleaned) return;
    setAccountBusy(true);
    try {
      const res = await addCuratedAccount(cleaned);
      setAccounts(res.accounts);
      setNewHandle('');
      onNotify(`Added @${res.account.handle} to config/accounts.json`);
    } catch (err) {
      onNotify(`Add failed: ${(err as Error).message}`);
    } finally {
      setAccountBusy(false);
    }
  };

  const handleToggleAccount = async (handle: string, enabled: boolean) => {
    setAccountBusy(true);
    try {
      const res = await toggleCuratedAccount(handle, enabled);
      setAccounts(res.accounts);
    } catch (err) {
      onNotify(`Toggle failed: ${(err as Error).message}`);
    } finally {
      setAccountBusy(false);
    }
  };

  const handleDeleteAccount = async (handle: string) => {
    setAccountBusy(true);
    try {
      const res = await deleteCuratedAccount(handle);
      setAccounts(res.accounts);
      onNotify(`Removed @${handle}`);
    } catch (err) {
      onNotify(`Remove failed: ${(err as Error).message}`);
    } finally {
      setAccountBusy(false);
    }
  };

  const handleApprove = async (handle: string) => {
    setAccountBusy(true);
    try {
      const res = await approveDiscoveredAccount(handle);
      setAccounts(res.accounts);
      setDiscovered((prev) => prev.map((d) => (d.handle === handle ? res.discovered : d)));
      onNotify(`Approved @${handle} into Curated Accounts.`);
    } catch (err) {
      onNotify(`Approve failed: ${(err as Error).message}`);
    } finally {
      setAccountBusy(false);
    }
  };

  const handleReject = async (handle: string) => {
    setAccountBusy(true);
    try {
      const res = await rejectDiscoveredAccount(handle);
      setDiscovered((prev) => prev.map((d) => (d.handle === handle ? res.discovered : d)));
    } catch (err) {
      onNotify(`Reject failed: ${(err as Error).message}`);
    } finally {
      setAccountBusy(false);
    }
  };

  const handleCancel = async () => {
    try {
      await cancelScrapeJob();
    } catch (err) {
      onNotify(`Cancel failed: ${(err as Error).message}`);
    }
  };

  const handleFixLogin = async () => {
    try {
      const res = await triggerFixLogin();
      onNotify(res.message);
    } catch (err) {
      onNotify(`Fix Login failed: ${(err as Error).message}`);
    }
  };

  const scanPct =
    snapshot.sourceTotal > 0 ? Math.round((snapshot.sourceIndex / snapshot.sourceTotal) * 100) : 0;
  const expandPct =
    snapshot.expandTotal > 0 ? Math.round((snapshot.expandIndex / snapshot.expandTotal) * 100) : 0;

  const visibleDiscovered = discovered.filter((d) =>
    showSkipped ? d.status !== 'approved' : d.passedCriteria && d.status === 'candidate'
  );
  const passedCandidateCount = discovered.filter(
    (d) => d.passedCriteria && d.status === 'candidate'
  ).length;
  const skippedCount = discovered.filter((d) => !d.passedCriteria || d.status === 'rejected').length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-md border border-slate-700 bg-slate-900 shadow-xl overflow-hidden text-xs flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-100">
            {dataset === 'accounts' ? (
              <Users className="w-4 h-4 text-violet-400" />
            ) : (
              <Terminal className="w-4 h-4 text-sky-400" />
            )}
            {dataset === 'accounts' ? 'Curated Accounts Console' : 'Scrape Console'}
            {snapshot.runId !== null && (
              <span className="text-[11px] font-mono text-slate-400">Run #{snapshot.runId}</span>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-100 rounded hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {needsAuth && !isScraping && (
            <div className="rounded border border-amber-500/40 bg-amber-500/10 p-3 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2 text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <div>
                  <div className="font-semibold">
                    {snapshot.lastSummary?.status === 'paused_auth'
                      ? 'Login Expired'
                      : 'Verification / Challenge Detected'}
                  </div>
                  <div className="text-[11px] text-amber-300/90 mt-0.5">
                    {snapshot.lastSummary?.errorMessage ?? 'Open Chromium to log in or verify manually.'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={isLogin}
                onClick={() => void handleFixLogin()}
                className="shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-amber-500 text-slate-950 font-medium hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" /> Fix Login
              </button>
            </div>
          )}

          {/* Controls */}
          <div className="grid grid-cols-3 gap-3 items-end">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Lookback Days</label>
              <input
                type="number"
                min={1}
                max={365}
                disabled={isScraping}
                value={lookbackDays}
                onChange={(e) => setLookbackDays(Math.max(1, Number(e.target.value) || 30))}
                className="w-full rounded bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-slate-100 tabular-nums focus:outline-none focus:border-sky-500 disabled:opacity-50"
              />
            </div>

            <div className="space-y-1 py-0.5">
              <label
                className="flex items-center gap-2 text-slate-300 cursor-pointer select-none"
                title="Use each source/account's newest saved post date (with 12h safety overlap) as the cutoff instead of the full lookback window"
              >
                <input
                  type="checkbox"
                  checked={sinceLastScrape}
                  disabled={isScraping}
                  onChange={(e) => setSinceLastScrape(e.target.checked)}
                  className="accent-emerald-500"
                />
                Since newest saved post
              </label>
              <label className="flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={headless}
                  disabled={isScraping}
                  onChange={(e) => setHeadless(e.target.checked)}
                  className="accent-sky-500"
                />
                Run headless
              </label>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isScraping || isLogin}
                onClick={() => void handleFixLogin()}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                title="Open Chromium manually to refresh your Threads session"
              >
                <KeyRound className="w-3.5 h-3.5" /> Login
              </button>
              {isScraping ? (
                <button
                  type="button"
                  disabled={snapshot.cancelling}
                  onClick={() => void handleCancel()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  {snapshot.cancelling ? 'Stopping...' : 'Cancel'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    starting ||
                    isLogin ||
                    (dataset === 'accounts' ? enabledHandles.length === 0 : selectedIds.size === 0)
                  }
                  onClick={() => void handleStart()}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-white disabled:opacity-50 cursor-pointer font-medium ${
                    dataset === 'accounts'
                      ? 'bg-violet-600 hover:bg-violet-500'
                      : 'bg-sky-600 hover:bg-sky-500'
                  }`}
                >
                  {starting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  {dataset === 'accounts' ? 'Fetch Job Posts' : 'Start Scrape'}
                </button>
              )}
            </div>
          </div>

          {/* Search Sources checklist */}
          {dataset === 'search' && !isScraping && sources.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400 uppercase tracking-wider">
                  Sources ({selectedIds.size}/{sources.length})
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set(sources.map((s) => s.id)))}
                    className="text-sky-400 hover:underline cursor-pointer"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="text-slate-400 hover:underline cursor-pointer"
                  >
                    None
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto rounded border border-slate-800 bg-slate-950 p-2">
                {sources.map((src) => (
                  <label
                    key={src.id}
                    className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-900 cursor-pointer text-[11px]"
                  >
                    <input
                      type="checkbox"
                      checked={selectedIds.has(src.id)}
                      onChange={() => toggleSource(src.id)}
                      className="accent-sky-500"
                    />
                    <span className="truncate text-slate-200">{src.label}</span>
                    {src.lastScrapedAt && (
                      <span
                        className="text-[10px] tabular-nums text-emerald-400/90 shrink-0"
                        title={`Newest saved post: ${src.lastScrapedAt}`}
                      >
                        {formatShortDate(src.lastScrapedAt)}
                      </span>
                    )}
                    <span className="ml-auto text-[10px] uppercase text-slate-500">{src.type}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Curated Accounts manager + discovery */}
          {dataset === 'accounts' && !isScraping && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 uppercase tracking-wider">
                    Curated Accounts ({enabledHandles.length}/{accounts.length} enabled)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newHandle}
                      onChange={(e) => setNewHandle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleAddAccount();
                      }}
                      placeholder="@handle"
                      className="w-36 rounded bg-slate-950 border border-slate-700 px-2 py-0.5 text-[11px] text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-violet-500"
                    />
                    <button
                      type="button"
                      disabled={accountBusy || !newHandle.trim()}
                      onClick={() => void handleAddAccount()}
                      className="flex items-center gap-1 px-2 py-0.5 rounded border border-violet-500/40 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25 disabled:opacity-50 cursor-pointer text-[11px]"
                    >
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  </div>
                </div>

                <div className="max-h-36 overflow-y-auto rounded border border-slate-800 bg-slate-950 p-2 space-y-1">
                  {accounts.length === 0 ? (
                    <div className="text-slate-500 text-[11px] px-1">No curated accounts yet.</div>
                  ) : (
                    accounts.map((acc) => (
                      <div
                        key={acc.handle}
                        className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-900 text-[11px]"
                      >
                        <input
                          type="checkbox"
                          checked={acc.enabled}
                          disabled={accountBusy}
                          onChange={(e) => void handleToggleAccount(acc.handle, e.target.checked)}
                          className="accent-violet-500 cursor-pointer"
                        />
                        <span className="font-mono text-slate-100">@{acc.handle}</span>
                        {acc.lastScrapedAt && (
                          <span
                            className="text-[10px] tabular-nums text-sky-400/90"
                            title={`Newest saved post: ${acc.lastScrapedAt}`}
                          >
                            newest {formatShortDate(acc.lastScrapedAt)}
                          </span>
                        )}
                        {acc.followers !== undefined && acc.followers !== null && (
                          <span className="text-[10px] tabular-nums text-slate-400">
                            {formatFollowers(acc.followers)} followers
                          </span>
                        )}
                        {acc.jobPostRatio !== undefined && acc.jobPostRatio !== null && (
                          <span className="text-[10px] tabular-nums text-emerald-400">
                            {Math.round(acc.jobPostRatio * 100)}% jobs
                          </span>
                        )}
                        <span className="ml-auto text-[10px] uppercase text-slate-500">
                          {acc.addedSource ?? 'manual'}
                        </span>
                        <button
                          type="button"
                          disabled={accountBusy}
                          onClick={() => void handleDeleteAccount(acc.handle)}
                          className="p-0.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                          title={`Remove @${acc.handle}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Discovery panel */}
              <div className="rounded border border-slate-800 bg-slate-950/80 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">
                      Find Hiring Accounts
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      Rules: &gt;= {formatFollowers(discoveryCfg?.minFollowers ?? 5000)} followers · hiring keyword · &gt;={' '}
                      {Math.round((discoveryCfg?.minJobPostRatio ?? 0.6) * 100)}% job posts
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={starting || isLogin}
                    onClick={() => void handleDiscover()}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-violet-500/40 bg-violet-500/15 text-violet-200 hover:bg-violet-500/25 disabled:opacity-50 cursor-pointer font-medium"
                  >
                    <Search className="w-3.5 h-3.5" /> Find Hiring Accounts
                  </button>
                </div>

                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>
                    Candidates passing rules: <strong className="text-emerald-400">{passedCandidateCount}</strong>
                  </span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showSkipped}
                      onChange={(e) => setShowSkipped(e.target.checked)}
                      className="accent-violet-500"
                    />
                    Show skipped / rejected ({skippedCount})
                  </label>
                </div>

                <div className="max-h-36 overflow-y-auto space-y-1.5">
                  {visibleDiscovered.length === 0 ? (
                    <div className="text-[11px] text-slate-500 py-2 text-center">
                      No pending candidates yet. Click Find Hiring Accounts to scan Threads.
                    </div>
                  ) : (
                    visibleDiscovered.map((cand) => (
                      <div
                        key={cand.handle}
                        className="flex items-start justify-between gap-2 rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <a
                              href={`https://www.threads.com/@${cand.handle}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-mono text-sky-300 hover:underline"
                            >
                              @{cand.handle}
                            </a>
                            <span className="text-[10px] tabular-nums text-slate-400">
                              {formatFollowers(cand.followers)} followers
                            </span>
                            <span
                              className={`text-[10px] tabular-nums ${
                                cand.passedCriteria ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              {Math.round(cand.jobPostRatio * 100)}% jobs ({cand.jobPosts}/{cand.sampledPosts})
                            </span>
                            {cand.matchedKeyword && (
                              <span className="px-1 rounded bg-slate-800 text-[10px] text-sky-300">
                                {cand.matchedKeyword}
                              </span>
                            )}
                            {cand.status === 'rejected' && (
                              <span className="px-1 rounded bg-rose-500/15 border border-rose-500/30 text-[10px] uppercase text-rose-300">
                                rejected
                              </span>
                            )}
                          </div>
                          {cand.bio && (
                            <div className="text-[10px] text-slate-400 truncate mt-0.5">{cand.bio}</div>
                          )}
                          {!cand.passedCriteria && cand.rejectReason && (
                            <div className="text-[10px] text-rose-400/90 mt-0.5">{cand.rejectReason}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <a
                            href={`https://www.threads.com/@${cand.handle}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Open @${cand.handle} on Threads in a new tab`}
                            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:text-sky-300 hover:border-sky-500/40 text-[10px]"
                          >
                            Open <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                          {cand.status !== 'approved' && (
                            <button
                              type="button"
                              disabled={accountBusy}
                              onClick={() => void handleApprove(cand.handle)}
                              className="flex items-center gap-0.5 px-2 py-0.5 rounded bg-emerald-600 text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer text-[10px]"
                            >
                              <Check className="w-3 h-3" /> Approve
                            </button>
                          )}
                          {cand.status === 'candidate' && (
                            <button
                              type="button"
                              disabled={accountBusy}
                              onClick={() => void handleReject(cand.handle)}
                              className="px-1.5 py-0.5 rounded border border-slate-700 text-slate-400 hover:text-rose-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer text-[10px]"
                            >
                              Reject
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Live progress bars */}
          {(isScraping || snapshot.phase === 'expanding' || snapshot.phase === 'saving') && (
            <div className="space-y-2 rounded border border-slate-800 bg-slate-950 p-3">
              <div className="flex justify-between text-[11px]">
                <span className="text-sky-300 font-medium capitalize">
                  {isDiscoverMode ? 'Finding Hiring Accounts' : 'Phase'}: {snapshot.phase}{' '}
                  {snapshot.sourceLabel ? `— ${snapshot.sourceLabel}` : ''}
                </span>
                <span className="tabular-nums text-slate-400">
                  {snapshot.postsSeen} {isDiscoverMode ? 'accounts checked' : 'unique posts'}
                </span>
              </div>
              <div className="space-y-1.5">
                <div>
                  <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                    <span>
                      {isDiscoverMode
                        ? 'Search Queries'
                        : snapshot.mode === 'accounts'
                        ? 'Curated Accounts'
                        : 'Feed Sources'}
                    </span>
                    <span className="tabular-nums">
                      {snapshot.sourceIndex}/{snapshot.sourceTotal}
                    </span>
                  </div>
                  <div className="h-1.5 rounded bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-sky-500 transition-all"
                      style={{ width: `${Math.min(100, scanPct)}%` }}
                    />
                  </div>
                </div>
                {snapshot.expandTotal > 0 && (
                  <div>
                    <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                      <span>{isDiscoverMode ? 'Profiles Evaluated' : 'Thread Expansions (1/N)'}</span>
                      <span className="tabular-nums">
                        {snapshot.expandIndex}/{snapshot.expandTotal}
                      </span>
                    </div>
                    <div className="h-1.5 rounded bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${Math.min(100, expandPct)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Live Logs */}
          <div className="space-y-1">
            <div className="text-[11px] text-slate-400 uppercase tracking-wider">Live Log</div>
            <div className="h-44 overflow-y-auto rounded border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] leading-relaxed text-slate-300 space-y-0.5">
              {snapshot.logs.length === 0 ? (
                <div className="text-slate-600">
                  {dataset === 'accounts'
                    ? 'No logs yet. Click Find Hiring Accounts or Fetch Job Posts.'
                    : 'No logs yet. Click Start Scrape to run.'}
                </div>
              ) : (
                snapshot.logs.map((line, i) => (
                  <div key={i} className="whitespace-pre-wrap break-all">
                    {line}
                  </div>
                ))
              )}
              <div ref={logEndRef} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
