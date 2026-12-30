import { toSafeHttpUrl } from '@doomscroll/shared';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Mail,
  Pin,
} from 'lucide-react';
import type { LeadFilters, LeadRecord, LeadStatus } from '../types.ts';

interface LeadTableProps {
  leads: LeadRecord[];
  selectedId: number | null;
  highlightRunId: number | null;
  onSelect: (lead: LeadRecord) => void;
  onOpenExternal: (lead: LeadRecord) => void;
  onQuickStatus: (id: number, status: LeadStatus) => void;
  sortBy: LeadFilters['sortBy'];
  sortDir: LeadFilters['sortDir'];
  onSort: (col: LeadFilters['sortBy']) => void;
}

function scoreColor(score: number): string {
  if (score >= 75) return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30';
  if (score >= 50) return 'text-sky-400 bg-sky-500/10 border-sky-500/30';
  if (score >= 30) return 'text-amber-400 bg-amber-500/10 border-amber-500/30';
  return 'text-slate-400 bg-slate-800 border-slate-700';
}

function statusPill(status: LeadStatus): string {
  switch (status) {
    case 'pinned':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'applied':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'dismissed':
      return 'bg-slate-800 text-slate-500 border-slate-700';
    default:
      return 'bg-slate-800/80 text-slate-300 border-slate-700';
  }
}

export function LeadTable({
  leads,
  selectedId,
  highlightRunId,
  onSelect,
  onOpenExternal,
  onQuickStatus,
  sortBy,
  sortDir,
  onSort,
}: LeadTableProps) {
  const renderSortIcon = (col: LeadFilters['sortBy']) => {
    if (sortBy !== col) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 inline ml-0.5" />
    ) : (
      <ArrowUp className="w-3 h-3 inline ml-0.5" />
    );
  };

  if (leads.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-slate-500 text-sm p-8">
        <p className="font-medium text-slate-300">No leads match current filters</p>
        <p className="text-xs mt-1">Run `npm run scrape` (or `npm run seed-fixture` to preview with your 6 pins).</p>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto">
      <table className="w-full text-left border-collapse text-xs">
        <thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
          <tr>
            <th className="py-2 px-2 w-12 cursor-pointer hover:text-slate-100 whitespace-nowrap" onClick={() => onSort('pinScore')}>
              Pin {renderSortIcon('pinScore')}
            </th>
            <th className="py-2 px-2 w-12 cursor-pointer hover:text-slate-100 whitespace-nowrap" onClick={() => onSort('cvScore')}>
              CV {renderSortIcon('cvScore')}
            </th>
            <th className="py-2 px-2">Roles / Author</th>
            <th className="py-2 px-2 w-28 whitespace-nowrap">Location</th>
            <th className="py-2 px-2 w-44">Stack Fit / Gaps</th>
            <th className="py-2 px-2 w-32">Exp / Salary</th>
            <th className="py-2 px-2 w-20 whitespace-nowrap">Apply</th>
            <th className="py-2 px-2 w-22 cursor-pointer hover:text-slate-100 whitespace-nowrap" onClick={() => onSort('postedAt')}>
              Date {renderSortIcon('postedAt')}
            </th>
            <th className="py-2 px-2 w-20 whitespace-nowrap">Status</th>
            <th className="py-2 px-2 w-24 text-right whitespace-nowrap">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/80">
          {leads.map((lead) => {
            const selected = lead.id === selectedId;
            const opened = Boolean(lead.openedAt);
            return (
              <tr
                key={lead.id}
                onClick={() => onSelect(lead)}
                className={`cursor-pointer transition-colors ${
                  lead.excluded ? 'opacity-50' : opened && !selected ? 'opacity-70' : ''
                } ${selected ? 'bg-sky-950/40' : 'hover:bg-slate-900/80'}`}
              >
                <td className="py-2 px-2.5">
                  <span
                    className={`inline-block w-10 text-center py-0.5 rounded border tabular-nums font-semibold ${scoreColor(lead.pinScore)}`}
                  >
                    {lead.pinScore}
                  </span>
                </td>
                <td className="py-2 px-2.5">
                  <span
                    className={`inline-block w-10 text-center py-0.5 rounded border tabular-nums font-semibold ${scoreColor(lead.cvScore)}`}
                    title={
                      lead.roles.length >= 2
                        ? 'Multi-role post — CV Fit is a post-level upper bound. Click row for per-role breakdown.'
                        : 'CV Fit score'
                    }
                  >
                    {lead.cvScore}
                  </span>
                  {lead.roles.length >= 2 && (
                    <span className="block text-[9px] text-amber-400/80 text-center mt-0.5">
                      {lead.roles.length} roles
                    </span>
                  )}
                </td>
                <td className="py-2 px-2.5 max-w-xs">
                  <div className="font-medium text-slate-100 truncate flex items-center gap-1.5">
                    <span className="truncate">
                      {lead.roles.length > 0 ? lead.roles.join(', ') : 'Unclassified'}
                    </span>
                    {highlightRunId !== null && lead.firstSeenRunId === highlightRunId && (
                      <span className="shrink-0 px-1 py-0 text-[9px] font-semibold uppercase rounded bg-sky-500/20 text-sky-300 border border-sky-500/40">
                        NEW
                      </span>
                    )}
                    {highlightRunId !== null &&
                      lead.firstSeenRunId !== highlightRunId &&
                      lead.updatedInRunId === highlightRunId && (
                        <span className="shrink-0 px-1 py-0 text-[9px] font-semibold uppercase rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                          UPDATED
                        </span>
                      )}
                    {opened && lead.openedAt && (
                      <span
                        title={`Opened ${new Date(lead.openedAt).toLocaleString()}`}
                        className="shrink-0 inline-flex items-center gap-0.5 px-1 py-0 text-[9px] font-medium rounded bg-slate-800 text-slate-400 border border-slate-700"
                      >
                        <Eye className="w-2.5 h-2.5" /> Opened
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-0.5 truncate">
                    <span>@{lead.author}</span>
                    {lead.companyText && <span className="text-slate-500">· {lead.companyText}</span>}
                    {lead.tag && (
                      <span className="px-1 rounded bg-slate-800 text-slate-400">{lead.tag}</span>
                    )}
                    {lead.excluded && lead.excludeReason && (
                      <span className="px-1 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                        {lead.excludeReason}
                      </span>
                    )}
                  </div>
                </td>
                <td className="py-2 px-2.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-200">{lead.location}</span>
                    {lead.locationTier === 'home' && (
                      <span className="px-1 py-0 text-[10px] rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        HOME
                      </span>
                    )}
                    {lead.locationTier === 'east-java' && (
                      <span className="px-1 py-0 text-[10px] rounded bg-emerald-500/10 text-emerald-300">
                        JATIM
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 whitespace-nowrap">
                    {lead.workMode}
                    {lead.englishFriendlyRemote ? ' · EN OK' : ''}
                  </div>
                </td>
                <td className="py-2 px-2.5">
                  <div className="flex flex-wrap gap-1">
                    {lead.coreSkills.slice(0, 4).map((s) => (
                      <span
                        key={s}
                        className="px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 text-[10px]"
                      >
                        {s}
                      </span>
                    ))}
                    {lead.gapSkills.slice(0, 2).map((s) => (
                      <span
                        key={s}
                        className="px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 text-[10px]"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="py-2 px-2.5 text-[11px]">
                  {lead.experienceText && (
                    <div
                      className={
                        lead.experienceGap === 'fit'
                          ? 'text-emerald-300'
                          : lead.experienceGap === 'stretch'
                          ? 'text-amber-300'
                          : 'text-slate-300'
                      }
                    >
                      {lead.experienceText}
                    </div>
                  )}
                  {lead.salaryText && <div className="text-slate-300 truncate">{lead.salaryText}</div>}
                  {lead.gpaMin !== null && (
                    <div className={lead.gpaStatus === 'clears' ? 'text-emerald-400' : 'text-rose-400'}>
                      GPA ≥ {lead.gpaMin} ({lead.gpaStatus})
                    </div>
                  )}
                  {!lead.experienceText && !lead.salaryText && lead.gpaMin === null && (
                    <span className="text-slate-600">—</span>
                  )}
                </td>
                <td className="py-2 px-2.5">
                  <div className="flex flex-wrap gap-1">
                    {lead.applyMethods.length > 0 ? (
                      lead.applyMethods.map((m) => {
                        const isEmail = m === 'Email';
                        const isDm = m === 'DM';
                        const isForm = m === 'Form';
                        const cls = isEmail
                          ? 'bg-violet-500/15 text-violet-300 border-violet-500/35'
                          : isDm
                          ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                          : isForm
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-slate-800 text-slate-300 border-slate-700';
                        return (
                          <span
                            key={m}
                            title={isEmail && lead.applyEmails.length > 0 ? lead.applyEmails.join(', ') : m}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${cls}`}
                          >
                            {isEmail && <Mail className="w-2.5 h-2.5" />}
                            {m}
                          </span>
                        );
                      })
                    ) : (
                      <span className="text-slate-600">—</span>
                    )}
                  </div>
                </td>
                <td className="py-2 px-2.5 tabular-nums text-[11px] text-slate-400 whitespace-nowrap">
                  {(lead.postedAt ?? lead.lastSeenAt).slice(0, 10)}
                </td>
                <td className="py-2 px-2.5">
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] uppercase ${statusPill(lead.status)}`}>
                    {lead.status}
                  </span>
                </td>
                <td className="py-2 px-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                  <div className="inline-flex items-center gap-0.5">
                    <button
                      title="Pin"
                      onClick={() => onQuickStatus(lead.id, lead.status === 'pinned' ? 'new' : 'pinned')}
                      className={`p-1 rounded cursor-pointer ${
                        lead.status === 'pinned'
                          ? 'text-sky-400 bg-sky-500/15'
                          : 'text-slate-500 hover:text-sky-300 hover:bg-slate-800'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      title="Mark Applied"
                      onClick={() => onQuickStatus(lead.id, 'applied')}
                      className={`p-1 rounded cursor-pointer ${
                        lead.status === 'applied'
                          ? 'text-emerald-400 bg-emerald-500/15'
                          : 'text-slate-500 hover:text-emerald-300 hover:bg-slate-800'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      title="Dismiss"
                      onClick={() => onQuickStatus(lead.id, 'dismissed')}
                      className="p-1 rounded text-slate-500 hover:text-rose-300 hover:bg-slate-800 cursor-pointer"
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                    </button>
                    {toSafeHttpUrl(lead.url) && (
                      <a
                        href={toSafeHttpUrl(lead.url)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => onOpenExternal(lead)}
                        title="Open on Threads"
                        className="p-1 rounded text-slate-500 hover:text-slate-100 hover:bg-slate-800"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
