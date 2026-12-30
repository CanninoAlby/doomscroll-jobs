import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  FilterX,
  GalleryVerticalEnd,
  Loader2,
  Pin,
  RefreshCw,
  Search,
  Settings,
  Table2,
  Users,
} from 'lucide-react';
import {
  bulkRestoreLeads,
  fetchLeads,
  fetchMe,
  fetchProfileSummary,
  fetchRuns,
  fetchRuntimeMeta,
  fetchStats,
  fetchTracker,
  markLeadOpened,
  triggerRescoreBatch,
  updateLead,
} from './api.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { AutoDismissModal } from './components/AutoDismissModal.tsx';
import { CloudSettingsView } from './components/CloudSettingsView.tsx';
import { LeadDrawer } from './components/LeadDrawer.tsx';
import { LeadFeed } from './components/LeadFeed.tsx';
import { LeadTable } from './components/LeadTable.tsx';
import { OnboardingWizard } from './components/OnboardingWizard.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { Sparkline } from './components/Sparkline.tsx';
import { TrackerView } from './components/TrackerView.tsx';
import type {
  AiUsageSummary,
  AppRuntimeInfo,
  CvMetadata,
  DatasetKind,
  LeadFilters,
  LeadRecord,
  LeadStatus,
  ProfileSummaryResponse,
  RunRecord,
  StatsResponse,
  UserSessionInfo,
} from './types.ts';

const UI_STATE_KEY = 'thread-scrapper:ui-state:v1';
const ACTIVE_VIEW_KEY = 'thread-scrapper:active-view:v1';

type ActiveView = 'search' | 'accounts' | 'tracker' | 'settings';
type BrowseMode = 'table' | 'feed';

interface ToastState {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface FeedUndoAction {
  lead: LeadRecord;
  prevStatus: LeadStatus;
  prevIndex: number;
  removedFromQueue: boolean;
}

function loadActiveView(): ActiveView {
  try {
    const val = window.localStorage.getItem(ACTIVE_VIEW_KEY);
    if (val === 'tracker' || val === 'accounts' || val === 'search' || val === 'settings') return val;
  } catch {
    // ignore storage errors
  }
  return 'search';
}

const INITIAL_FILTERS: LeadFilters = {
  dataset: 'search',
  status: 'all',
  workMode: 'all',
  locationTier: 'all',
  tag: 'all',
  sourceId: 'all',
  applyMethod: 'all',
  runId: 'all',
  runMode: 'any',
  minPinScore: 0,
  minCvScore: 0,
  includeExcluded: false,
  search: '',
  sortBy: 'pinScore',
  sortDir: 'desc',
};

interface PersistedUiState {
  filters?: Partial<LeadFilters>;
  sidebarCollapsed?: boolean;
  selectedLeadId?: number | null;
  browseMode?: BrowseMode;
}

function loadUiState(): PersistedUiState {
  try {
    const raw = window.localStorage.getItem(UI_STATE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as PersistedUiState;
  } catch {
    return {};
  }
}

function saveUiState(state: {
  filters: LeadFilters;
  sidebarCollapsed: boolean;
  selectedLeadId: number | null;
  browseMode: BrowseMode;
}): void {
  try {
    window.localStorage.setItem(UI_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>(loadActiveView);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => loadUiState().sidebarCollapsed ?? true
  );
  const [browseMode, setBrowseMode] = useState<BrowseMode>(
    () => (loadUiState().browseMode === 'table' ? 'table' : 'feed')
  );
  const [feedActiveId, setFeedActiveId] = useState<number | null>(null);
  const [feedUndo, setFeedUndo] = useState<FeedUndoAction | null>(null);
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [filters, setFilters] = useState<LeadFilters>(() => ({
    ...INITIAL_FILTERS,
    ...(loadUiState().filters ?? {}),
  }));
  const [leads, setLeads] = useState<LeadRecord[]>([]);
  const [trackerPinned, setTrackerPinned] = useState<LeadRecord[]>([]);
  const [trackerApplied, setTrackerApplied] = useState<LeadRecord[]>([]);
  const [trackerTotalCount, setTrackerTotalCount] = useState(0);
  const [trackerDatasetFilter, setTrackerDatasetFilter] = useState<DatasetKind | 'all'>('all');
  const [trackerSearch, setTrackerSearch] = useState('');
  const [trackerSortBy, setTrackerSortBy] = useState<'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt'>('pinScore');
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [profileSummary, setProfileSummary] = useState<ProfileSummaryResponse | null>(null);
  const [selectedLead, setSelectedLead] = useState<LeadRecord | null>(null);
  const persistedSelectedIdRef = useRef<number | null>(loadUiState().selectedLeadId ?? null);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [autoDismissOpen, setAutoDismissOpen] = useState(false);
  const refreshRef = useRef<() => Promise<void>>(async () => {});

  const [runtimeMeta, setRuntimeMeta] = useState<AppRuntimeInfo | null>(null);
  const [authUser, setAuthUser] = useState<UserSessionInfo | null>(null);
  const [authCv, setAuthCv] = useState<CvMetadata | null>(null);
  const [authAiUsage, setAuthAiUsage] = useState<AiUsageSummary | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [cloudRescoring, setCloudRescoring] = useState<{ scored: number; remaining: number } | null>(null);

  const appReady =
    runtimeMeta !== null && authUser !== null && authUser.onboardingCompleted;

  const loadMe = useCallback(async () => {
    try {
      const me = await fetchMe();
      setAuthUser(me.user);
      setAuthCv(me.cv);
      setAuthAiUsage(me.aiUsage);
    } catch {
      setAuthUser(null);
      setAuthCv(null);
      setAuthAiUsage(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const meta = await fetchRuntimeMeta();
        if (!active) return;
        setRuntimeMeta(meta);
        await loadMe();
      } catch (err) {
        if (active) showToast(`Startup error: ${(err as Error).message}`);
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadMe]);

  const showToast = (msg: string, action?: { label: string; onAction: () => void }) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast({ message: msg, actionLabel: action?.label, onAction: action?.onAction });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, action ? 5000 : 3000);
  };

  const refreshTracker = useCallback(async () => {
    try {
      const [filtered, unfiltered] = await Promise.all([
        fetchTracker({
          dataset: trackerDatasetFilter,
          search: trackerSearch,
          sortBy: trackerSortBy,
          sortDir: 'desc',
        }),
        fetchTracker({ dataset: 'all' }),
      ]);
      setTrackerPinned(filtered.pinned);
      setTrackerApplied(filtered.applied);
      setTrackerTotalCount(unfiltered.pinned.length + unfiltered.applied.length);
      if (activeView === 'tracker') {
        const allItems = [...filtered.pinned, ...filtered.applied];
        setSelectedLead((prev) => (prev ? allItems.find((l) => l.id === prev.id) ?? null : null));
      }
    } catch (err) {
      showToast(`Tracker error: ${(err as Error).message}`);
    }
  }, [trackerDatasetFilter, trackerSearch, trackerSortBy, activeView]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [leadsData, statsData, runsData, trackerData] = await Promise.all([
        fetchLeads(filters),
        fetchStats(filters),
        fetchRuns(filters.dataset),
        fetchTracker({ dataset: 'all' }),
      ]);
      setLeads(leadsData);
      setStats(statsData);
      setRuns(runsData);
      setTrackerTotalCount(trackerData.pinned.length + trackerData.applied.length);
      if (activeView !== 'tracker') {
        setSelectedLead((prev) => {
          if (prev) return leadsData.find((l) => l.id === prev.id) ?? null;
          const restoreId = persistedSelectedIdRef.current;
          if (restoreId !== null) {
            persistedSelectedIdRef.current = null;
            return leadsData.find((l) => l.id === restoreId) ?? null;
          }
          return null;
        });
      }
    } catch (err) {
      showToast(`Error: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, [filters, activeView]);

  const refreshProfileSummary = useCallback(async () => {
    try {
      setProfileSummary(await fetchProfileSummary());
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    if (!appReady) return;
    void refreshProfileSummary();
  }, [appReady, refreshProfileSummary]);

  useEffect(() => {
    if (!appReady) return;
    refreshRef.current = activeView === 'tracker' ? refreshTracker : refresh;
    void refresh();
  }, [appReady, refresh, activeView, refreshTracker]);

  useEffect(() => {
    if (!appReady || activeView !== 'tracker') return;
    void refreshTracker();
  }, [appReady, activeView, refreshTracker]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_VIEW_KEY, activeView);
    } catch {
      // ignore storage errors
    }
  }, [activeView]);

  useEffect(() => {
    saveUiState({
      filters,
      sidebarCollapsed,
      selectedLeadId: selectedLead?.id ?? null,
      browseMode,
    });
  }, [filters, sidebarCollapsed, selectedLead?.id, browseMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (autoDismissOpen) setAutoDismissOpen(false);
        else if (selectedLead) setSelectedLead(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [autoDismissOpen, selectedLead]);

  const handleFilterChange = (patch: Partial<LeadFilters>) => {
    setFeedUndo(null);
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleDatasetChange = (dataset: DatasetKind) => {
    setActiveView(dataset);
    if (dataset === filters.dataset && activeView !== 'tracker' && activeView !== 'settings') return;
    setSelectedLead(null);
    setFeedActiveId(null);
    setFeedUndo(null);
    setFilters((prev) => ({
      ...prev,
      dataset,
      tag: 'all',
      sourceId: 'all',
      runId: 'all',
      runMode: 'any',
    }));
  };

  const handleOpenSettings = () => {
    if (activeView === 'settings') {
      setSelectedLead(null);
      setActiveView(filters.dataset);
      return;
    }
    setSelectedLead(null);
    setActiveView('settings');
  };

  const handleOpenTracker = () => {
    if (activeView === 'tracker') return;
    setSelectedLead(null);
    setActiveView('tracker');
  };

  const handleSort = (col: LeadFilters['sortBy']) => {
    setFilters((prev) => ({
      ...prev,
      sortBy: col,
      sortDir: prev.sortBy === col && prev.sortDir === 'desc' ? 'asc' : 'desc',
    }));
  };

  const handleLeadChanged = (updated: LeadRecord) => {
    setLeads((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
    setTrackerPinned((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
    setTrackerApplied((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
    setSelectedLead((prev) => (prev?.id === updated.id ? updated : prev));
  };

  const handleMarkOpened = (lead: LeadRecord) => {
    if (lead.openedAt) return;
    const optimistic: LeadRecord = { ...lead, openedAt: new Date().toISOString() };
    handleLeadChanged(optimistic);
    void markLeadOpened(lead.id)
      .then((updated) => handleLeadChanged(updated))
      .catch(() => {
        // non-fatal; server stays source of truth on next refresh
      });
  };

  const handleSelectLead = (lead: LeadRecord) => {
    setSelectedLead(lead.openedAt ? lead : { ...lead, openedAt: new Date().toISOString() });
    handleMarkOpened(lead);
  };

  const handleUpdateLead = async (
    id: number,
    status: LeadStatus,
    notes?: string,
    opts?: { anchorInFeed?: boolean; advanceInFeed?: boolean }
  ) => {
    try {
      const prevIdx = leads.findIndex((l) => l.id === id);
      const prevLead = prevIdx >= 0 ? leads[prevIdx] : null;
      const updated = await updateLead(id, status, notes);
      if (activeView === 'tracker') {
        await refreshTracker();
        if (selectedLead?.id === id) {
          setSelectedLead(
            updated.status === 'pinned' || updated.status === 'applied' ? updated : null
          );
        }
        showToast(`Lead #${id} marked ${status}`);
      } else {
        const leavesQueue =
          !opts?.anchorInFeed && filters.status !== 'all' && updated.status !== filters.status;
        const nextLeads = leavesQueue
          ? leads.filter((l) => l.id !== id)
          : leads.map((l) => (l.id === id ? updated : l));
        setLeads(nextLeads);

        if (opts?.advanceInFeed && prevIdx >= 0) {
          const nextCandidate = leavesQueue
            ? nextLeads[Math.min(prevIdx, nextLeads.length - 1)]
            : nextLeads[prevIdx + 1] ?? nextLeads[prevIdx];
          setFeedActiveId(nextCandidate?.id ?? null);
        }

        if (selectedLead?.id === id) {
          setSelectedLead(leavesQueue || opts?.advanceInFeed ? null : updated);
        }

        const [nextStats, trackerData] = await Promise.all([
          fetchStats(filters),
          fetchTracker({ dataset: 'all' }),
        ]);
        setStats(nextStats);
        setTrackerTotalCount(trackerData.pinned.length + trackerData.applied.length);

        if (browseMode === 'feed' && prevLead && prevLead.status !== updated.status) {
          const undoPayload: FeedUndoAction = {
            lead: prevLead,
            prevStatus: prevLead.status,
            prevIndex: prevIdx,
            removedFromQueue: leavesQueue,
          };
          setFeedUndo(undoPayload);
          showToast(`Lead #${id} marked ${status}`, {
            label: 'Undo (Z)',
            onAction: () => {
              void handleUndoFeedAction(undoPayload);
            },
          });
        } else {
          showToast(`Lead #${id} marked ${status}`);
        }
      }
    } catch (err) {
      showToast(`Update failed: ${(err as Error).message}`);
    }
  };

  const handleUndoFeedAction = async (target?: FeedUndoAction) => {
    const action = target ?? feedUndo;
    if (!action) return;
    setFeedUndo(null);
    try {
      const restored = await updateLead(action.lead.id, action.prevStatus);
      setLeads((prev) => {
        if (prev.some((l) => l.id === restored.id)) {
          return prev.map((l) => (l.id === restored.id ? restored : l));
        }
        const copy = [...prev];
        const insertAt = Math.max(0, Math.min(action.prevIndex, copy.length));
        copy.splice(insertAt, 0, restored);
        return copy;
      });
      setFeedActiveId(restored.id);
      const [nextStats, trackerData] = await Promise.all([
        fetchStats(filters),
        fetchTracker({ dataset: 'all' }),
      ]);
      setStats(nextStats);
      setTrackerTotalCount(trackerData.pinned.length + trackerData.applied.length);
      showToast(`Restored lead #${restored.id} to ${action.prevStatus}`);
    } catch (err) {
      showToast(`Undo failed: ${(err as Error).message}`);
    }
  };

  const handleSwitchBrowseMode = (mode: BrowseMode) => {
    if (mode === browseMode) return;
    if (mode === 'feed') {
      const initialId = selectedLead?.id ?? leads[0]?.id ?? null;
      setFeedActiveId(initialId);
      setSelectedLead(null);
    }
    setBrowseMode(mode);
  };

  const runCloudRescoreLoop = useCallback(async (maxBatches = 12): Promise<number> => {
    let total = 0;
    try {
      for (let i = 0; i < maxBatches; i++) {
        const res = await triggerRescoreBatch(25);
        total += res.scored;
        if (res.scored > 0 || res.remaining > 0) {
          setCloudRescoring({ scored: total, remaining: res.remaining });
        }
        if (res.remaining === 0 || res.scored === 0) break;
      }
    } finally {
      setCloudRescoring(null);
    }
    return total;
  }, []);

  useEffect(() => {
    if (!appReady) return;
    void (async () => {
      const scored = await runCloudRescoreLoop(3);
      if (scored > 0) {
        await refresh();
      }
    })();
  }, [appReady, runCloudRescoreLoop, refresh]);

  const handleRescore = async () => {
    try {
      const scored = await runCloudRescoreLoop(12);
      showToast(scored > 0 ? `Scored ${scored} leads` : 'All leads already up to date.');
      await refresh();
    } catch (err) {
      showToast(`Rescore failed: ${(err as Error).message}`);
    }
  };

  const runChronological = [...runs].reverse();
  const seenSeries = runChronological.map((r) => r.postsSeen);
  const passedSeries = runChronological.map((r) => r.postsPassed);
  const highlightRunId =
    filters.runId !== 'all' ? Number(filters.runId) : stats?.latestCompletedRunId ?? null;

  if (authLoading || runtimeMeta === null) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-950 text-slate-300 text-sm gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
        Loading DoomScroll Jobs...
      </div>
    );
  }

  if (!authUser) {
    return (
      <AuthGate
        googleOAuthEnabled={runtimeMeta.features.googleOAuth}
        publicSignupEnabled={Boolean(runtimeMeta.features.publicSignup)}
        turnstileSiteKey={runtimeMeta.turnstileSiteKey ?? null}
        onAuthenticated={loadMe}
      />
    );
  }

  if (!authUser.onboardingCompleted) {
    return (
      <OnboardingWizard
        userEmail={authUser.email}
        userName={authUser.name}
        onComplete={async () => {
          await loadMe();
          await refreshProfileSummary();
          await refresh();
        }}
      />
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      {/* Top Bar */}
      <header className="h-12 shrink-0 border-b border-slate-800 bg-slate-900 px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <GalleryVerticalEnd className="w-4 h-4 text-sky-400" />
            <span className="font-semibold text-sm tracking-tight">DoomScroll Jobs</span>
            {runtimeMeta.lastIngestAt && (
              <span
                title={`Shared job pool last updated ${runtimeMeta.lastIngestAt}`}
                className="hidden lg:inline-block text-[10px] text-slate-400 border border-slate-800 bg-slate-950 px-1.5 py-0.5 rounded"
              >
                Pool {new Date(runtimeMeta.lastIngestAt).toLocaleDateString()}
              </span>
            )}
          </div>
          <div className="flex items-center rounded border border-slate-700 bg-slate-950 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => handleDatasetChange('search')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded cursor-pointer transition-colors ${
                activeView === 'search'
                  ? 'bg-sky-600 text-white font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Search className="w-3.5 h-3.5" /> Search / Tags
            </button>
            <button
              type="button"
              onClick={() => handleDatasetChange('accounts')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded cursor-pointer transition-colors ${
                activeView === 'accounts'
                  ? 'bg-violet-600 text-white font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Users className="w-3.5 h-3.5" /> Curated Accounts
            </button>
            <button
              type="button"
              onClick={handleOpenTracker}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded cursor-pointer transition-colors ${
                activeView === 'tracker'
                  ? 'bg-emerald-600 text-white font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Pin className="w-3.5 h-3.5" /> Pinned &amp; Applied
              <span
                className={`px-1.5 py-0 rounded-full text-[10px] font-semibold tabular-nums ${
                  activeView === 'tracker'
                    ? 'bg-emerald-950/50 text-emerald-100'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {trackerTotalCount}
              </span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            onClick={handleRescore}
            disabled={Boolean(cloudRescoring)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            {cloudRescoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
            {cloudRescoring ? `Scoring ${cloudRescoring.scored}...` : 'Rescore'}
          </button>
          <button
            onClick={() => void (activeView === 'tracker' ? refreshTracker() : refresh())}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-sky-600 text-white hover:bg-sky-500 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <button
            type="button"
            onClick={handleOpenSettings}
            title="General Settings"
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border cursor-pointer transition-colors ${
              activeView === 'settings'
                ? 'border-sky-500 bg-sky-500/20 text-sky-200'
                : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Settings className="w-3.5 h-3.5" /> Settings
          </button>
        </div>
      </header>

      {/* High-density KPI + Sparkline Strip (hidden on Pinned & Applied tracker and Settings screens) */}
      {activeView !== 'tracker' && activeView !== 'settings' && (
      <div className="shrink-0 border-b border-slate-800 bg-slate-950 px-4 py-2 grid grid-cols-6 gap-3 text-xs">
        <div className="rounded border border-slate-800 bg-slate-900/70 px-3 py-1.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Active Leads</div>
          <div className="text-base font-semibold tabular-nums text-slate-100">
            {stats ? stats.total - stats.excluded : 0}
          </div>
        </div>
        <div className="rounded border border-slate-800 bg-slate-900/70 px-3 py-1.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Pinned / Applied</div>
          <div className="text-base font-semibold tabular-nums text-sky-400">
            {stats ? `${stats.byStatus.pinned} / ${stats.byStatus.applied}` : '0 / 0'}
          </div>
        </div>
        <div className="rounded border border-slate-800 bg-slate-900/70 px-3 py-1.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Avg Pin / CV</div>
          <div className="text-base font-semibold tabular-nums text-emerald-400">
            {stats ? `${stats.avgPinScore} / ${stats.avgCvScore}` : '0 / 0'}
          </div>
        </div>
        <div className="rounded border border-slate-800 bg-slate-900/70 px-3 py-1.5">
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Remote / E. Java</div>
          <div className="text-base font-semibold tabular-nums text-slate-200">
            {stats ? `${stats.remoteCount} / ${stats.eastJavaCount}` : '0 / 0'}
          </div>
        </div>
        <div className="rounded border border-slate-800 bg-slate-900/70 px-3 py-1.5 flex items-center justify-between">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Seen / Run</div>
            <div className="text-sm font-semibold tabular-nums text-slate-300">
              {runs[0]?.postsSeen ?? 0}
            </div>
          </div>
          <Sparkline values={seenSeries} color="#94a3b8" />
        </div>
        <div className="rounded border border-slate-800 bg-slate-900/70 px-3 py-1.5 flex items-center justify-between">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Passed / Run</div>
            <div className="text-sm font-semibold tabular-nums text-emerald-400">
              {runs[0]?.postsPassed ?? 0}
            </div>
          </div>
          <Sparkline values={passedSeries} color="#10b981" />
        </div>
      </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex-1 flex min-h-0">
        {activeView === 'settings' ? (
          <div className="flex-1 overflow-y-auto">
            <CloudSettingsView
              cv={authCv}
              aiUsage={authAiUsage}
              onRefreshMe={loadMe}
              onProfileSaved={async () => {
                await loadMe();
                await refreshProfileSummary();
                await refresh();
              }}
              onSignedOut={() => {
                setAuthUser(null);
                setAuthCv(null);
                setAuthAiUsage(null);
                setLeads([]);
                setSelectedLead(null);
                setActiveView('search');
              }}
              onNotify={showToast}
            />
          </div>
        ) : activeView === 'tracker' ? (
          <TrackerView
            pinned={trackerPinned}
            applied={trackerApplied}
            selectedId={selectedLead?.id ?? null}
            datasetFilter={trackerDatasetFilter}
            search={trackerSearch}
            sortBy={trackerSortBy}
            onDatasetFilterChange={setTrackerDatasetFilter}
            onSearchChange={setTrackerSearch}
            onSortChange={setTrackerSortBy}
            onSelect={handleSelectLead}
            onOpenExternal={handleMarkOpened}
            onQuickStatus={(id, status) => void handleUpdateLead(id, status)}
          />
        ) : (
          <>
            <Sidebar
              collapsed={sidebarCollapsed}
              onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
              filters={filters}
              onChange={handleFilterChange}
              stats={stats}
              runs={runs}
              profileSummary={profileSummary}
            />

            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
              {/* Table / Feed View Switcher Bar */}
              <div className="h-9 shrink-0 border-b border-slate-800 bg-slate-900/70 px-3 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5">
                  <div className="flex items-center rounded border border-slate-700 bg-slate-950 p-0.5">
                    <button
                      type="button"
                      onClick={() => handleSwitchBrowseMode('table')}
                      className={`flex items-center gap-1.5 px-2 py-0.5 rounded cursor-pointer transition-colors ${
                        browseMode === 'table'
                          ? 'bg-slate-800 text-slate-100 font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Table2 className="w-3.5 h-3.5" /> Table
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchBrowseMode('feed')}
                      className={`flex items-center gap-1.5 px-2 py-0.5 rounded cursor-pointer transition-colors ${
                        browseMode === 'feed'
                          ? 'bg-sky-600 text-white font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <GalleryVerticalEnd className="w-3.5 h-3.5" /> Feed
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {leads.length} lead{leads.length === 1 ? '' : 's'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAutoDismissOpen(true)}
                    title="Batch-dismiss new leads where Pin score OR CV score is below a threshold"
                    className="flex items-center gap-1 px-2 py-0.5 rounded border border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 text-[11px] font-medium cursor-pointer transition-colors"
                  >
                    <FilterX className="w-3 h-3" /> Batch Dismiss
                  </button>
                </div>

                {browseMode === 'feed' && (
                  <div className="hidden lg:flex items-center gap-2.5 text-[10px] text-slate-400">
                    <span>
                      <kbd className="px-1 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">↑↓</kbd> Job
                    </span>
                    <span>
                      <kbd className="px-1 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">←→</kbd> Poster
                    </span>
                    <span>
                      <kbd className="px-1 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">P</kbd> Pin
                    </span>
                    <span>
                      <kbd className="px-1 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">D</kbd> Dismiss
                    </span>
                    <span>
                      <kbd className="px-1 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">O</kbd> Thread
                    </span>
                    <span>
                      <kbd className="px-1 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">↵</kbd> Apply
                    </span>
                    <span>
                      <kbd className="px-1 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono">Z</kbd> Undo
                    </span>
                  </div>
                )}
              </div>

              {browseMode === 'table' ? (
                <LeadTable
                  leads={leads}
                  selectedId={selectedLead?.id ?? null}
                  highlightRunId={highlightRunId}
                  onSelect={handleSelectLead}
                  onOpenExternal={handleMarkOpened}
                  onQuickStatus={(id, status) => void handleUpdateLead(id, status)}
                  sortBy={filters.sortBy}
                  sortDir={filters.sortDir}
                  onSort={handleSort}
                />
              ) : (
                <LeadFeed
                  leads={leads}
                  activeId={feedActiveId}
                  highlightRunId={highlightRunId}
                  drawerOpen={Boolean(selectedLead)}
                  shortcutsPaused={autoDismissOpen || drawerExpanded}
                  canUndo={Boolean(feedUndo)}
                  onActiveChange={setFeedActiveId}
                  onPinToggle={(lead) =>
                    void handleUpdateLead(
                      lead.id,
                      lead.status === 'pinned' ? 'new' : 'pinned',
                      undefined,
                      { anchorInFeed: true }
                    )
                  }
                  onDismiss={(lead) =>
                    void handleUpdateLead(lead.id, 'dismissed', undefined, {
                      advanceInFeed: true,
                    })
                  }
                  onOpenApply={handleSelectLead}
                  onOpenThread={handleMarkOpened}
                  onUndo={() => void handleUndoFeedAction()}
                  onCloseDrawer={() => setSelectedLead(null)}
                />
              )}
            </div>
          </>
        )}

        {activeView !== 'settings' && (
          <LeadDrawer
            lead={selectedLead}
            mode={activeView !== 'tracker' && browseMode === 'feed' ? 'apply' : 'detail'}
            onClose={() => setSelectedLead(null)}
            onUpdate={(id, status, notes) =>
              void handleUpdateLead(id, status, notes, {
                anchorInFeed:
                  browseMode === 'feed' && (status === 'pinned' || status === 'new'),
                advanceInFeed: browseMode === 'feed' && status === 'dismissed',
              })
            }
            onLeadChanged={handleLeadChanged}
            onOpenExternal={handleMarkOpened}
            onExpandedChange={setDrawerExpanded}
          />
        )}
      </div>

      <AutoDismissModal
        open={autoDismissOpen}
        dataset={filters.dataset}
        initialMinPin={filters.minPinScore}
        initialMinCv={filters.minCvScore}
        initialIncludeExcluded={filters.includeExcluded}
        onClose={() => setAutoDismissOpen(false)}
        onCompleted={({ dismissed, ids, summary }) => {
          setFeedUndo(null);
          if (selectedLead && ids.includes(selectedLead.id)) {
            setSelectedLead(null);
          }
          void refresh();
          showToast(
            `Batch-dismissed ${dismissed} lead${dismissed === 1 ? '' : 's'} (${summary})`,
            ids.length > 0
              ? {
                  label: 'Undo',
                  onAction: () => {
                    void bulkRestoreLeads(ids)
                      .then((r) => {
                        showToast(`Restored ${r.restored} lead${r.restored === 1 ? '' : 's'} to new`);
                        void refresh();
                      })
                      .catch((err) => showToast(`Restore failed: ${(err as Error).message}`));
                  },
                }
              : undefined
          );
        }}
      />

      {/* Non-shifting floating toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-[60] px-3 py-2 rounded-md border border-sky-500/40 bg-slate-900/95 shadow-lg text-xs text-sky-200 flex items-center gap-3">
          <span>{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              onClick={() => {
                toast.onAction?.();
              }}
              className="px-2 py-0.5 rounded bg-sky-600 text-white hover:bg-sky-500 font-medium cursor-pointer"
            >
              {toast.actionLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
