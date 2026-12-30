import {
  CheckCircle2,
  EyeOff,
  Filter,
  Inbox,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  LeadFilters,
  LeadStatus,
  ProfileSummaryResponse,
  RunRecord,
  StatsResponse,
  WorkMode,
} from '../types.ts';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  filters: LeadFilters;
  onChange: (patch: Partial<LeadFilters>) => void;
  stats: StatsResponse | null;
  runs: RunRecord[];
  profileSummary?: ProfileSummaryResponse | null;
}

const STATUS_ITEMS: Array<{ id: LeadStatus | 'all'; label: string; icon: typeof Inbox }> = [
  { id: 'all', label: 'All Leads', icon: Inbox },
  { id: 'new', label: 'New', icon: Filter },
  { id: 'pinned', label: 'Pinned', icon: Pin },
  { id: 'applied', label: 'Applied', icon: CheckCircle2 },
  { id: 'dismissed', label: 'Dismissed', icon: EyeOff },
];

export function Sidebar({
  collapsed,
  onToggleCollapse,
  filters,
  onChange,
  stats,
  runs,
  profileSummary,
}: SidebarProps) {
  if (collapsed) {
    return (
      <aside className="w-12 shrink-0 border-r border-slate-800 bg-slate-900 flex flex-col items-center py-3 gap-3">
        <button
          onClick={onToggleCollapse}
          className="p-1.5 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          title="Expand sidebar"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
        <div className="w-6 h-px bg-slate-800" />
        {STATUS_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = filters.status === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onChange({ status: item.id })}
              title={item.label}
              className={`p-1.5 rounded cursor-pointer ${
                active
                  ? 'bg-sky-500/15 text-sky-400'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
            </button>
          );
        })}
      </aside>
    );
  }

  const getCount = (id: LeadStatus | 'all'): number => {
    if (!stats) return 0;
    if (id === 'all') return filters.includeExcluded ? stats.total : stats.total - stats.excluded;
    return stats.byStatus[id];
  };

  return (
    <aside className="w-60 shrink-0 border-r border-slate-800 bg-slate-900 flex flex-col overflow-y-auto">
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-800">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-slate-300 uppercase">
          <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400" />
          Filters
        </div>
        <button
          onClick={onToggleCollapse}
          className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          title="Collapse sidebar"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      <div className="p-3 space-y-4 text-xs">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
          <input
            type="text"
            value={filters.search}
            onChange={(e) => onChange({ search: e.target.value })}
            placeholder="Role, stack, author, city, tag..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded bg-slate-950 border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="space-y-1">
          <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider px-1">
            Queue Status
          </div>
          {STATUS_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = filters.status === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onChange({ status: item.id })}
                className={`w-full flex items-center justify-between px-2 py-1.5 rounded cursor-pointer transition-colors ${
                  active
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </span>
                <span className="tabular-nums text-[11px] text-slate-400">{getCount(item.id)}</span>
              </button>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
            Scrape Run
          </label>
          <select
            value={filters.runId}
            onChange={(e) => onChange({ runId: e.target.value, runMode: e.target.value === 'all' ? 'any' : filters.runMode })}
            className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Runs</option>
            {runs.map((r) => (
              <option key={r.id} value={String(r.id)}>
                Run #{r.id} ({r.status} · +{r.postsNew} new)
              </option>
            ))}
          </select>
          {filters.runId !== 'all' && (
            <select
              value={filters.runMode}
              onChange={(e) => onChange({ runMode: e.target.value as 'any' | 'new' | 'updated' })}
              className="w-full px-2 py-1 rounded bg-slate-950 border border-slate-800 text-slate-300 text-[11px] focus:outline-none focus:border-sky-500"
            >
              <option value="any">Seen in run (any)</option>
              <option value="new">New only</option>
              <option value="updated">Updated only</option>
            </select>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
            Work Mode
          </label>
          <select
            value={filters.workMode}
            onChange={(e) => onChange({ workMode: e.target.value as WorkMode | 'all' })}
            className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Modes</option>
            <option value="Remote">Remote</option>
            <option value="Hybrid">Hybrid</option>
            <option value="WFO">WFO</option>
            <option value="Unknown">Unknown</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
            Location Tier
          </label>
          <select
            value={filters.locationTier}
            onChange={(e) => onChange({ locationTier: e.target.value })}
            className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Locations</option>
            <option value="indonesia">Indonesia (All)</option>
            <option value="home">
              {profileSummary?.homeCity
                ? `${profileSummary.homeCity.charAt(0).toUpperCase()}${profileSummary.homeCity.slice(1)} (Home)`
                : 'Home City'}
            </option>
            <option value="east-java">
              {profileSummary?.preferredCities?.length
                ? `Preferred (${profileSummary.preferredCities.slice(0, 2).join(', ')})`
                : 'Preferred Cities'}
            </option>
            <option value="remote">Remote</option>
            <option value="domestic">Domestic</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
            Apply Channel
          </label>
          <select
            value={filters.applyMethod}
            onChange={(e) => onChange({ applyMethod: e.target.value })}
            className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Channels</option>
            {(stats?.applyMethods ?? []).map((item) => (
              <option key={item.value} value={item.value}>
                {item.value === 'Email' ? 'Email Application' : item.value} ({item.count})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
            Source Tag
          </label>
          <select
            value={filters.tag}
            onChange={(e) => onChange({ tag: e.target.value })}
            className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Tags</option>
            {(stats?.tags ?? []).map((item) => (
              <option key={item.value} value={item.value}>
                {item.value === '__none__' ? '(no tag / keyword search)' : item.value} ({item.count})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-slate-500 uppercase tracking-wider block">
            Scraper Feed
          </label>
          <select
            value={filters.sourceId}
            onChange={(e) => onChange({ sourceId: e.target.value })}
            className="w-full px-2 py-1.5 rounded bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="all">All Sources</option>
            {(stats?.sources ?? []).map((item) => (
              <option key={item.value} value={item.value}>
                {item.value} ({item.count})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2 pt-1 border-t border-slate-800">
          <div>
            <div className="flex justify-between text-[11px] mb-1">
              <span className="text-slate-400">Min Pin Score</span>
              <span className="tabular-nums text-sky-400 font-medium">{filters.minPinScore}</span>
            </div>
            <input
              type="range"
              min={0}
              max={95}
              step={5}
              value={filters.minPinScore}
              onChange={(e) => onChange({ minPinScore: Number(e.target.value) })}
              className="w-full accent-sky-500"
            />
          </div>
          <div>
            <div className="flex justify-between text-[11px] mb-1">
              <span className="text-slate-400">Min CV Fit</span>
              <span className="tabular-nums text-emerald-400 font-medium">{filters.minCvScore}</span>
            </div>
            <input
              type="range"
              min={0}
              max={95}
              step={5}
              value={filters.minCvScore}
              onChange={(e) => onChange({ minCvScore: Number(e.target.value) })}
              className="w-full accent-emerald-500"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 pt-2 border-t border-slate-800 text-slate-400 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={filters.includeExcluded}
            onChange={(e) => onChange({ includeExcluded: e.target.checked })}
            className="accent-rose-500"
          />
          Show excluded leads
          {filters.includeExcluded && stats && stats.excluded > 0 && (
            <span className="ml-auto tabular-nums text-[10px] text-rose-400">
              +{stats.excluded}
            </span>
          )}
        </label>

        <button
          onClick={() =>
            onChange({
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
            })
          }
          className="w-full py-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
        >
          Reset Filters
        </button>
      </div>
    </aside>
  );
}
