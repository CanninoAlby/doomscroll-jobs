import { toSafeHttpUrl } from '@doomscroll/shared';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Mail,
  MessageSquare,
  Pin,
  Search,
  StickyNote,
} from 'lucide-react';
import type { DatasetKind, LeadRecord, LeadStatus } from '../types.ts';

interface TrackerViewProps {
  pinned: LeadRecord[];
  applied: LeadRecord[];
  selectedId: number | null;
  datasetFilter: DatasetKind | 'all';
  search: string;
  sortBy: 'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt';
  onDatasetFilterChange: (ds: DatasetKind | 'all') => void;
  onSearchChange: (val: string) => void;
  onSortChange: (sortBy: 'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt') => void;
  onSelect: (lead: LeadRecord) => void;
  onOpenExternal: (lead: LeadRecord) => void;
  onQuickStatus: (id: number, status: LeadStatus) => void;
}

function scoreColor(score: number): string {
  if (score >= 70) return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  if (score >= 45) return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
  return 'bg-slate-800 text-slate-400 border-slate-700';
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

interface TrackerCardProps {
  lead: LeadRecord;
  selected: boolean;
  column: 'pinned' | 'applied';
  onSelect: (lead: LeadRecord) => void;
  onOpenExternal: (lead: LeadRecord) => void;
  onQuickStatus: (id: number, status: LeadStatus) => void;
}

function TrackerCard({
  lead,
  selected,
  column,
  onSelect,
  onOpenExternal,
  onQuickStatus,
}: TrackerCardProps) {
  const postedLabel = formatDate(lead.postedAt);
  const hasDm = Boolean(lead.dmDraft?.trim());
  const hasEmail = Boolean(lead.emailBodyDraft?.trim() || lead.emailSubjectDraft?.trim());
  const opened = Boolean(lead.openedAt);

  return (
    <div
      onClick={() => onSelect(lead)}
      className={`rounded-md border p-3 cursor-pointer transition-colors space-y-2 ${
        selected
          ? 'border-sky-500/70 bg-sky-950/35'
          : 'border-slate-800 bg-slate-900/75 hover:border-slate-700 hover:bg-slate-900'
      } ${lead.excluded ? 'opacity-75' : opened && !selected ? 'opacity-80' : ''}`}
    >
      {/* Top row: scores + title + badges */}
      <div className="flex items-start gap-2.5">
        <div className="flex flex-col gap-1 shrink-0">
          <span
            className={`w-9 text-center py-0.5 rounded border text-[11px] font-semibold tabular-nums ${scoreColor(lead.pinScore)}`}
            title="Pin Match"
          >
            {lead.pinScore}
          </span>
          <span
            className={`w-9 text-center py-0.5 rounded border text-[10px] font-medium tabular-nums ${scoreColor(lead.cvScore)}`}
            title="CV Fit"
          >
            {lead.cvScore}
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <div className="font-medium text-xs text-slate-100 leading-snug line-clamp-2">
              {lead.roles.length > 0 ? lead.roles.join(', ') : 'Unclassified Role'}
            </div>
            <span
              className={`shrink-0 px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase border ${
                lead.dataset === 'accounts'
                  ? 'bg-violet-500/15 text-violet-300 border-violet-500/35'
                  : 'bg-sky-500/15 text-sky-300 border-sky-500/35'
              }`}
            >
              {lead.dataset === 'accounts' ? 'Account' : 'Search'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-400">
            <span className="truncate max-w-[140px]">@{lead.author}</span>
            {lead.companyText && <span className="text-slate-500 truncate max-w-[150px]">· {lead.companyText}</span>}
            <span>·</span>
            <span>{lead.location}</span>
            <span className="text-slate-500">({lead.workMode})</span>
            {postedLabel && (
              <>
                <span>·</span>
                <span className="tabular-nums text-slate-500">{postedLabel}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
            {lead.applyMethods.map((m) => (
              <span
                key={m}
                className="px-1.5 py-0 rounded bg-slate-950 border border-slate-700 text-slate-300"
              >
                {m}
              </span>
            ))}
            {hasDm && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300">
                <MessageSquare className="w-2.5 h-2.5" /> DM draft
              </span>
            )}
            {hasEmail && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded bg-violet-500/10 border border-violet-500/30 text-violet-300">
                <Mail className="w-2.5 h-2.5" /> Email draft
              </span>
            )}
            {lead.roles.length >= 2 && (
              <span className="px-1.5 py-0 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300">
                {lead.roles.length} roles
              </span>
            )}
            {lead.excluded && (
              <span className="px-1.5 py-0 rounded bg-rose-500/15 border border-rose-500/35 text-rose-300">
                excluded{lead.excludeReason ? `: ${lead.excludeReason}` : ''}
              </span>
            )}
            {opened && lead.openedAt && (
              <span
                title={`Opened ${new Date(lead.openedAt).toLocaleString()}`}
                className="inline-flex items-center gap-0.5 px-1.5 py-0 rounded bg-slate-800 border border-slate-700 text-slate-400"
              >
                <Eye className="w-2.5 h-2.5" /> Opened
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Notes preview */}
      {lead.notes.trim() && (
        <div className="flex items-start gap-1.5 rounded bg-slate-950/80 border border-slate-800 px-2 py-1.5 text-[11px] text-slate-300">
          <StickyNote className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
          <span className="line-clamp-2 whitespace-pre-wrap">{lead.notes}</span>
        </div>
      )}

      {/* Inline quick actions */}
      <div className="flex items-center gap-1.5 pt-1 border-t border-slate-800/70 text-[11px]">
        {column === 'pinned' ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickStatus(lead.id, 'applied');
            }}
            className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30 cursor-pointer"
          >
            <CheckCircle2 className="w-3 h-3" /> Mark Applied
          </button>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickStatus(lead.id, 'pinned');
            }}
            className="flex items-center gap-1 px-2 py-1 rounded bg-sky-600/20 border border-sky-500/40 text-sky-300 hover:bg-sky-600/30 cursor-pointer"
          >
            <Pin className="w-3 h-3" /> Move to Pinned
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onQuickStatus(lead.id, 'dismissed');
          }}
          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-400 hover:text-rose-300 hover:border-rose-500/40 cursor-pointer"
          title="Dismiss lead"
        >
          <EyeOff className="w-3 h-3" /> Dismiss
        </button>

        {toSafeHttpUrl(lead.url) && (
          <a
            href={toSafeHttpUrl(lead.url)!}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.stopPropagation();
              onOpenExternal(lead);
            }}
            className="ml-auto flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:text-sky-300 hover:border-sky-500/40"
          >
            Open <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
}

export function TrackerView({
  pinned,
  applied,
  selectedId,
  datasetFilter,
  search,
  sortBy,
  onDatasetFilterChange,
  onSearchChange,
  onSortChange,
  onSelect,
  onOpenExternal,
  onQuickStatus,
}: TrackerViewProps) {
  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-slate-950">
      {/* Compact filter bar */}
      <div className="shrink-0 border-b border-slate-800 bg-slate-900/50 px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap text-xs">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search roles, companies, authors, notes..."
              className="w-72 rounded bg-slate-950 border border-slate-800 pl-8 pr-2.5 py-1.5 text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="flex items-center rounded border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
            {(
              [
                ['all', 'All Sources'],
                ['search', 'Search / Tags'],
                ['accounts', 'Curated Accounts'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => onDatasetFilterChange(value)}
                className={`px-2 py-1 rounded cursor-pointer ${
                  datasetFilter === value
                    ? 'bg-slate-700 text-slate-100 font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-slate-400">Sort:</span>
          <select
            value={sortBy}
            onChange={(e) =>
              onSortChange(e.target.value as 'pinScore' | 'cvScore' | 'postedAt' | 'lastSeenAt')
            }
            className="rounded bg-slate-950 border border-slate-800 px-2 py-1 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="pinScore">Pin Match</option>
            <option value="cvScore">CV Fit</option>
            <option value="postedAt">Newest Posted</option>
            <option value="lastSeenAt">Last Updated</option>
          </select>
          <span className="text-slate-500 tabular-nums ml-2">
            {pinned.length} pinned · {applied.length} applied
          </span>
        </div>
      </div>

      {/* Side-by-side 2 columns */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-800">
        {/* Pinned Column */}
        <section className="flex flex-col min-h-0">
          <div className="shrink-0 px-4 py-2 border-b border-slate-800 bg-slate-900/40 flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-sky-300">
              <Pin className="w-3.5 h-3.5" /> Pinned
            </div>
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/35 text-[10px] font-semibold tabular-nums text-sky-300">
              {pinned.length}
            </span>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {pinned.length === 0 ? (
              <div className="rounded border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                No pinned leads match this filter.
              </div>
            ) : (
              pinned.map((lead) => (
                <TrackerCard
                  key={lead.id}
                  lead={lead}
                  selected={lead.id === selectedId}
                  column="pinned"
                  onSelect={onSelect}
                  onOpenExternal={onOpenExternal}
                  onQuickStatus={onQuickStatus}
                />
              ))
            )}
          </div>
        </section>

        {/* Applied Column */}
        <section className="flex flex-col min-h-0">
          <div className="shrink-0 px-4 py-2 border-b border-slate-800 bg-slate-900/40 flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" /> Applied
            </div>
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold tabular-nums text-emerald-300">
              {applied.length}
            </span>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
            {applied.length === 0 ? (
              <div className="rounded border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                No applied leads match this filter.
              </div>
            ) : (
              applied.map((lead) => (
                <TrackerCard
                  key={lead.id}
                  lead={lead}
                  selected={lead.id === selectedId}
                  column="applied"
                  onSelect={onSelect}
                  onOpenExternal={onOpenExternal}
                  onQuickStatus={onQuickStatus}
                />
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
