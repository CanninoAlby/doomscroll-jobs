import { toSafeHttpUrl } from '@doomscroll/shared';
import { useEffect, useRef, useState } from 'react';
import type { TouchEvent } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Info,
  Link2,
  Mail,
  Pin,
  Send,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LeadRecord, LeadStatus } from '../types.ts';
import { parseThreadChrome } from '../utils/threadChrome.ts';
import { LinkedText } from './LinkedText.tsx';
import { ThreadMetaBadges } from './ThreadMetaBadges.tsx';

interface LeadFeedProps {
  leads: LeadRecord[];
  activeId: number | null;
  highlightRunId: number | null;
  drawerOpen: boolean;
  shortcutsPaused: boolean;
  canUndo: boolean;
  onActiveChange: (id: number | null) => void;
  onPinToggle: (lead: LeadRecord) => void;
  onDismiss: (lead: LeadRecord) => void;
  onOpenApply: (lead: LeadRecord) => void;
  onOpenThread: (lead: LeadRecord) => void;
  onUndo: () => void;
  onCloseDrawer?: () => void;
}

function scoreTone(score: number): string {
  if (score >= 75) return 'text-emerald-300 bg-emerald-500/15 border-emerald-500/40';
  if (score >= 50) return 'text-sky-300 bg-sky-500/15 border-sky-500/40';
  if (score >= 30) return 'text-amber-300 bg-amber-500/15 border-amber-500/40';
  return 'text-slate-400 bg-slate-800 border-slate-700';
}

function statusBadge(status: LeadStatus): { cls: string; label: string } {
  switch (status) {
    case 'pinned':
      return { cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40', label: 'PINNED' };
    case 'applied':
      return { cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40', label: 'APPLIED' };
    case 'dismissed':
      return { cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35', label: 'DISMISSED' };
    default:
      return { cls: 'bg-slate-800/90 text-slate-300 border-slate-700', label: 'NEW' };
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

export function LeadFeed({
  leads,
  activeId,
  highlightRunId,
  drawerOpen,
  shortcutsPaused,
  canUndo,
  onActiveChange,
  onPinToggle,
  onDismiss,
  onOpenApply,
  onOpenThread,
  onUndo,
  onCloseDrawer,
}: LeadFeedProps) {
  const [posterIndex, setPosterIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxZoom, setLightboxZoom] = useState(false);
  const textScrollRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; inScrollableText: boolean } | null>(null);

  const resolvedIndex =
    leads.length === 0
      ? -1
      : Math.max(
          0,
          activeId !== null ? leads.findIndex((l) => l.id === activeId) : 0
        );
  const lead = resolvedIndex >= 0 ? leads[resolvedIndex] : null;
  const mediaUrls = lead?.mediaUrls ?? [];
  const hasPosters = mediaUrls.length > 0;
  const safePosterIndex = hasPosters ? Math.min(posterIndex, mediaUrls.length - 1) : 0;

  // Keep activeId in sync with the current list (e.g. after filter changes or initial load)
  useEffect(() => {
    if (!lead) {
      if (activeId !== null) onActiveChange(null);
      return;
    }
    if (lead.id !== activeId) {
      onActiveChange(lead.id);
    }
  }, [lead, activeId, onActiveChange]);

  // Reset per-card carousel / lightbox / scroll position when switching leads
  useEffect(() => {
    setPosterIndex(0);
    setLightboxOpen(false);
    setLightboxZoom(false);
    if (textScrollRef.current) {
      textScrollRef.current.scrollTop = 0;
    }
  }, [lead?.id]);

  // Capture-phase handler when Feed's own poster lightbox is open so Esc doesn't leak out
  useEffect(() => {
    if (!lightboxOpen || !hasPosters) return;
    const total = mediaUrls.length;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        setLightboxOpen(false);
        setLightboxZoom(false);
      } else if (e.key === 'ArrowRight' && total > 1) {
        e.stopPropagation();
        e.preventDefault();
        setPosterIndex((i) => (i + 1) % total);
        setLightboxZoom(false);
      } else if (e.key === 'ArrowLeft' && total > 1) {
        e.stopPropagation();
        e.preventDefault();
        setPosterIndex((i) => (i - 1 + total) % total);
        setLightboxZoom(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightboxOpen, hasPosters, mediaUrls.length]);

  const goPrevLead = () => {
    if (resolvedIndex <= 0) return;
    if (drawerOpen && onCloseDrawer) onCloseDrawer();
    onActiveChange(leads[resolvedIndex - 1].id);
  };

  const goNextLead = () => {
    if (resolvedIndex < 0 || resolvedIndex >= leads.length - 1) return;
    if (drawerOpen && onCloseDrawer) onCloseDrawer();
    onActiveChange(leads[resolvedIndex + 1].id);
  };

  const goPrevPoster = () => {
    if (mediaUrls.length <= 1) return;
    setPosterIndex((i) => (i - 1 + mediaUrls.length) % mediaUrls.length);
  };

  const goNextPoster = () => {
    if (mediaUrls.length <= 1) return;
    setPosterIndex((i) => (i + 1) % mediaUrls.length);
  };

  const triggerOpenThread = (target: LeadRecord) => {
    const safeUrl = toSafeHttpUrl(target.url);
    if (!safeUrl) return;
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
    onOpenThread(target);
  };

  // Feed navigation & action keyboard shortcuts
  useEffect(() => {
    if (!lead || shortcutsPaused || lightboxOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;
      if (document.querySelector('[data-poster-lightbox="true"]')) return;

      const key = e.key;
      if (key === 'ArrowDown' || key === 'j' || key === 'J') {
        e.preventDefault();
        goNextLead();
      } else if (key === 'ArrowUp' || key === 'k' || key === 'K') {
        e.preventDefault();
        goPrevLead();
      } else if (key === 'ArrowRight') {
        if (mediaUrls.length > 1) {
          e.preventDefault();
          goNextPoster();
        }
      } else if (key === 'ArrowLeft') {
        if (mediaUrls.length > 1) {
          e.preventDefault();
          goPrevPoster();
        }
      } else if (key === 'p' || key === 'P') {
        e.preventDefault();
        onPinToggle(lead);
      } else if (key === 'd' || key === 'D') {
        e.preventDefault();
        onDismiss(lead);
      } else if (key === 'o' || key === 'O') {
        e.preventDefault();
        triggerOpenThread(lead);
      } else if (key === 'Enter') {
        // Avoid hijacking Enter when focus is already on an explicit button/link
        const target = e.target;
        if (target instanceof HTMLElement && (target.tagName === 'BUTTON' || target.tagName === 'A')) {
          return;
        }
        e.preventDefault();
        onOpenApply(lead);
      } else if (key === 'z' || key === 'Z') {
        if (canUndo) {
          e.preventDefault();
          onUndo();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    const inScrollableText =
      textScrollRef.current !== null &&
      e.target instanceof Node &&
      textScrollRef.current.contains(e.target) &&
      textScrollRef.current.scrollHeight > textScrollRef.current.clientHeight;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY, inScrollableText };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    const threshold = 55;

    if (absX > threshold && absX > absY * 1.4 && mediaUrls.length > 1) {
      if (dx < 0) goNextPoster();
      else goPrevPoster();
    } else if (!start.inScrollableText && absY > threshold && absY > absX * 1.4) {
      if (dy < 0) goNextLead();
      else goPrevLead();
    }
  };

  if (leads.length === 0 || !lead) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-slate-500 text-sm p-8 gap-3">
        <p className="font-medium text-slate-300">No leads match current filters</p>
        <p className="text-xs">Adjust filters or press Undo if you just dismissed the last item.</p>
        {canUndo && (
          <button
            type="button"
            onClick={onUndo}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 text-xs cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" /> Undo last action (Z)
          </button>
        )}
      </div>
    );
  }

  const badge = statusBadge(lead.status);
  const progressPct = leads.length > 0 ? ((resolvedIndex + 1) / leads.length) * 100 : 0;
  const isNewInRun = highlightRunId !== null && lead.firstSeenRunId === highlightRunId;
  const isUpdatedInRun =
    highlightRunId !== null &&
    lead.firstSeenRunId !== highlightRunId &&
    lead.updatedInRunId === highlightRunId;
  const isOpened = Boolean(lead.openedAt);
  const rootParsed = parseThreadChrome(lead.rawText, lead.author);
  const parsedReplies = lead.threadParts.map((part) => parseThreadChrome(part, lead.author));
  const showHeaderTopic =
    Boolean(rootParsed.headerTopic) &&
    rootParsed.headerTopic!.toLowerCase() !== (lead.tag ?? '').toLowerCase();
  const displayPartCount = Math.max(1 + lead.threadParts.length, rootParsed.threadLength ?? 0);

  return (
    <div
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-slate-950 overflow-hidden"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Slim queue progress bar */}
      <div className="h-0.5 shrink-0 bg-slate-900 overflow-hidden">
        <div
          className="h-full bg-sky-500 transition-all duration-200"
          style={{ width: `${Math.min(100, progressPct)}%` }}
        />
      </div>

      {/* Centered Feed Stage + Right Vertical Action Rail */}
      <div className="flex-1 min-h-0 flex items-stretch justify-center gap-3 p-3 overflow-hidden">
        {/* Card */}
        <article
          className={`flex-1 min-w-0 min-h-0 rounded-lg border border-slate-800 bg-slate-900/90 shadow-xl overflow-hidden flex ${
            hasPosters ? 'max-w-6xl' : 'max-w-3xl'
          }`}
        >
          {/* Left: Poster Carousel (only when mediaUrls exist) */}
          {hasPosters && (
            <div className="w-[46%] min-w-[280px] max-w-[560px] shrink-0 bg-slate-950 border-r border-slate-800 flex flex-col min-h-0">
              <div className="relative flex-1 min-h-0 flex items-center justify-center p-2 overflow-hidden group">
                <img
                  key={mediaUrls[safePosterIndex]}
                  src={mediaUrls[safePosterIndex]}
                  alt={`Poster ${safePosterIndex + 1} from @${lead.author}`}
                  onClick={() => {
                    setLightboxOpen(true);
                    setLightboxZoom(false);
                  }}
                  className="max-h-full max-w-full object-contain rounded cursor-zoom-in select-none"
                />

                {/* Top-left poster badge */}
                <div className="absolute top-3 left-3 flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-950/85 border border-slate-700/80 text-[11px] text-slate-200 tabular-nums backdrop-blur-xs">
                  <ImageIcon className="w-3 h-3 text-violet-400" />
                  <span>
                    {safePosterIndex + 1} / {mediaUrls.length}
                  </span>
                </div>

                {/* Top-right zoom button */}
                <button
                  type="button"
                  onClick={() => {
                    setLightboxOpen(true);
                    setLightboxZoom(false);
                  }}
                  title="Inspect poster full size"
                  className="absolute top-3 right-3 p-1.5 rounded bg-slate-950/85 border border-slate-700/80 text-slate-200 hover:border-sky-500/60 hover:text-sky-300 cursor-pointer opacity-80 group-hover:opacity-100 backdrop-blur-xs"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>

                {/* Carousel Left / Right arrows */}
                {mediaUrls.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={goPrevPoster}
                      title="Previous poster (←)"
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-2 rounded-full bg-slate-950/85 border border-slate-700 text-slate-100 hover:bg-slate-800 hover:border-sky-500/50 cursor-pointer shadow-lg backdrop-blur-xs"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={goNextPoster}
                      title="Next poster (→)"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 rounded-full bg-slate-950/85 border border-slate-700 text-slate-100 hover:bg-slate-800 hover:border-sky-500/50 cursor-pointer shadow-lg backdrop-blur-xs"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>

              {/* Compact thumbnail strip for multi-poster posts */}
              {mediaUrls.length > 1 && (
                <div className="shrink-0 border-t border-slate-800/90 bg-slate-900/70 px-2.5 py-2 flex items-center justify-center gap-1.5 overflow-x-auto">
                  {mediaUrls.map((url, idx) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => setPosterIndex(idx)}
                      title={`Poster ${idx + 1}`}
                      className={`h-11 w-11 shrink-0 rounded overflow-hidden border transition-all cursor-pointer ${
                        idx === safePosterIndex
                          ? 'border-sky-400 ring-1 ring-sky-400/60 opacity-100'
                          : 'border-slate-700 opacity-55 hover:opacity-90'
                      }`}
                    >
                      <img src={url} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Right (or Single Reading Column for text-only): Structured Header, Metadata & Thread Text */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {/* Header */}
            <header className="shrink-0 px-4 py-3 border-b border-slate-800 bg-slate-900 flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h2 className="text-sm font-semibold text-slate-100 leading-snug">
                    {lead.roles.length > 0 ? lead.roles.join(', ') : 'Unclassified Role'}
                  </h2>
                  <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold tracking-wide ${badge.cls}`}>
                    {badge.label}
                  </span>
                  {isNewInRun && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[10px] font-semibold">
                      NEW RUN
                    </span>
                  )}
                  {isUpdatedInRun && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-semibold">
                      UPDATED
                    </span>
                  )}
                  {isOpened && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700 text-[10px]">
                      <Eye className="w-2.5 h-2.5" /> Opened
                    </span>
                  )}
                  {lead.excluded && lead.excludeReason && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/35 text-[10px]">
                      Excluded: {lead.excludeReason}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-400 flex-wrap">
                  <span className="font-medium text-slate-200">@{lead.author}</span>
                  {lead.companyText && <span className="text-slate-300">· {lead.companyText}</span>}
                  <span>·</span>
                  <span>
                    {lead.location} ({lead.workMode})
                    {lead.englishFriendlyRemote ? ' · EN OK' : ''}
                  </span>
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
                  {lead.tag && (
                    <span className="px-1.5 py-0 text-[10px] rounded bg-slate-800 text-slate-300 border border-slate-700">
                      #{lead.tag}
                    </span>
                  )}
                  {showHeaderTopic && (
                    <span
                      title="Topic / flair extracted from Threads card header"
                      className="px-1.5 py-0 text-[10px] rounded bg-slate-800/70 text-slate-300 border border-slate-700/80"
                    >
                      {rootParsed.headerTopic}
                    </span>
                  )}
                  <span className="tabular-nums text-[11px] text-slate-500">
                    {(lead.postedAt ?? lead.lastSeenAt).slice(0, 10)}
                    {rootParsed.isRelativeAge && rootParsed.postedRelative && (
                      <span
                        title={`Relative age when scraped (first seen ${lead.firstSeenAt.slice(0, 10)})`}
                        className="ml-1 text-slate-400"
                      >
                        ({rootParsed.postedRelative})
                      </span>
                    )}
                  </span>
                </div>
              </div>

              {/* Pin & CV Scores */}
              <div className="shrink-0 flex items-center gap-1.5">
                <div className={`px-2 py-1 rounded border text-center min-w-[46px] ${scoreTone(lead.pinScore)}`}>
                  <div className="text-[9px] uppercase tracking-wider opacity-80 leading-none">Pin</div>
                  <div className="text-sm font-bold tabular-nums leading-tight mt-0.5">{lead.pinScore}</div>
                </div>
                <div
                  className={`px-2 py-1 rounded border text-center min-w-[46px] ${scoreTone(lead.cvScore)}`}
                  title={lead.roles.length >= 2 ? 'Multi-role upper bound — open Apply for per-role CV fit' : 'CV Fit score'}
                >
                  <div className="text-[9px] uppercase tracking-wider opacity-80 leading-none">CV</div>
                  <div className="text-sm font-bold tabular-nums leading-tight mt-0.5">{lead.cvScore}</div>
                </div>
              </div>
            </header>

            {/* Compact Metadata Strip */}
            <div className="shrink-0 px-4 py-2 border-b border-slate-800/80 bg-slate-950/60 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
              <span className="text-slate-400">
                Exp:{' '}
                <span className={lead.experienceGap === 'fit' ? 'text-emerald-300' : lead.experienceGap === 'stretch' ? 'text-amber-300' : 'text-slate-200'}>
                  {lead.experienceText
                    ? lead.experienceText.replace(/^(?:experience|pengalaman)\s*[:\-]\s*/i, '')
                    : '—'}
                </span>
              </span>
              <span className="text-slate-400">
                Salary: <span className="text-slate-200">{lead.salaryText ?? '—'}</span>
              </span>
              {lead.gpaMin !== null && (
                <span className={lead.gpaStatus === 'clears' ? 'text-emerald-400' : 'text-rose-400'}>
                  GPA ≥ {lead.gpaMin} ({lead.gpaStatus})
                </span>
              )}
              <div className="flex items-center gap-1 flex-wrap ml-auto">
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
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium ${cls}`}
                      >
                        {isEmail && <Mail className="w-2.5 h-2.5" />}
                        {m}
                      </span>
                    );
                  })
                ) : (
                  <span className="text-slate-500">Check replies</span>
                )}
              </div>
            </div>

            {/* Skill pills row */}
            {(lead.coreSkills.length > 0 || lead.secondarySkills.length > 0 || lead.gapSkills.length > 0) && (
              <div className="shrink-0 px-4 py-1.5 border-b border-slate-800/70 bg-slate-950/35 flex flex-wrap gap-1">
                {lead.coreSkills.map((s) => (
                  <span key={`c-${s}`} className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 text-[10px]">
                    {s}
                  </span>
                ))}
                {lead.secondarySkills.slice(0, 6).map((s) => (
                  <span key={`s-${s}`} className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/20 text-[10px]">
                    {s}
                  </span>
                ))}
                {lead.gapSkills.map((s) => (
                  <span key={`g-${s}`} className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 text-[10px]">
                    {s}
                  </span>
                ))}
              </div>
            )}

            {/* Scrollable Body */}
            <div
              ref={textScrollRef}
              className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3 text-xs"
            >
              {lead.dataset === 'accounts' && (
                <div className="flex items-start gap-2 rounded border border-violet-500/30 bg-violet-500/10 px-2.5 py-1.5 text-[11px] text-violet-200">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-violet-400" />
                  <span>Curated Account — verify actual apply channel in poster or links.</span>
                </div>
              )}

              {lead.llmSummary && (
                <div className="rounded border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-[11px] text-sky-100 leading-relaxed">
                  {lead.llmSummary}
                </div>
              )}

              {lead.links.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 flex items-center gap-1">
                    <Link2 className="w-3 h-3" /> Links ({lead.links.length})
                  </div>
                  <div className="space-y-1">
                    {lead.links.map((link) => {
                      const safe = toSafeHttpUrl(link);
                      if (!safe) return null;
                      return (
                        <a
                          key={link}
                          href={safe}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block truncate text-[11px] text-sky-400 hover:underline bg-slate-950 px-2.5 py-1.5 rounded border border-slate-800"
                        >
                          {link}
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                    Original Thread ({displayPartCount} part{displayPartCount > 1 ? 's' : ''}
                    {rootParsed.threadLength && 1 + lead.threadParts.length < rootParsed.threadLength
                      ? ` · ${1 + lead.threadParts.length} saved`
                      : ''}
                    )
                  </div>
                  <ThreadMetaBadges parsed={rootParsed} />
                </div>
                <div className="rounded border border-slate-800 bg-slate-950 p-3 whitespace-pre-wrap leading-relaxed text-[13px] text-slate-100">
                  <LinkedText text={rootParsed.cleanText} knownLinks={lead.links} />
                </div>
                {parsedReplies.map((replyParsed, idx) => (
                  <div
                    key={idx}
                    className="rounded border border-slate-800 bg-slate-950/70 p-3 whitespace-pre-wrap leading-relaxed text-[12px] text-slate-300"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                      <span className="text-[10px] text-slate-500 uppercase">
                        Reply #{replyParsed.threadPart ?? idx + 2}
                        {replyParsed.isRelativeAge && replyParsed.postedRelative
                          ? ` · ${replyParsed.postedRelative}`
                          : ''}
                      </span>
                      <ThreadMetaBadges parsed={replyParsed} />
                    </div>
                    <LinkedText text={replyParsed.cleanText} knownLinks={lead.links} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </article>

        {/* Vertical Right-Side Action Rail */}
        <div className="w-[74px] shrink-0 flex flex-col items-center justify-between py-1 gap-2 select-none">
          {/* Prev / Position / Next */}
          <div className="flex flex-col items-center gap-1.5 w-full">
            <button
              type="button"
              onClick={goPrevLead}
              disabled={resolvedIndex <= 0}
              title="Previous listing (↑ / K)"
              className="w-full py-2 rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed flex flex-col items-center gap-0.5 cursor-pointer"
            >
              <ChevronUp className="w-4 h-4" />
              <span className="text-[9px] uppercase tracking-wider">Prev</span>
            </button>

            <div className="text-[11px] font-semibold tabular-nums text-slate-300 py-0.5">
              {resolvedIndex + 1} <span className="text-slate-600">/</span> {leads.length}
            </div>

            <button
              type="button"
              onClick={goNextLead}
              disabled={resolvedIndex >= leads.length - 1}
              title="Next listing (↓ / J)"
              className="w-full py-2 rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed flex flex-col items-center gap-0.5 cursor-pointer"
            >
              <ChevronDown className="w-4 h-4" />
              <span className="text-[9px] uppercase tracking-wider">Next</span>
            </button>
          </div>

          {/* Core Interactions: Pin, Dismiss, Thread, Detail */}
          <div className="flex flex-col items-center gap-2 w-full">
            <button
              type="button"
              onClick={() => onPinToggle(lead)}
              title="Pin / Unpin — stays on card (P)"
              className={`w-full py-2.5 rounded-lg border flex flex-col items-center gap-1 cursor-pointer transition-colors ${
                lead.status === 'pinned'
                  ? 'border-sky-500/60 bg-sky-500/20 text-sky-300'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-sky-500/40 hover:text-sky-300 hover:bg-slate-800'
              }`}
            >
              <Pin className="w-4 h-4" />
              <span className="text-[10px] font-medium">{lead.status === 'pinned' ? 'Pinned' : 'Pin'}</span>
              <kbd className="text-[9px] text-slate-500 font-mono">P</kbd>
            </button>

            <button
              type="button"
              onClick={() => onDismiss(lead)}
              title="Dismiss and advance to next (D)"
              className={`w-full py-2.5 rounded-lg border flex flex-col items-center gap-1 cursor-pointer transition-colors ${
                lead.status === 'dismissed'
                  ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-rose-500/40 hover:text-rose-300 hover:bg-slate-800'
              }`}
            >
              <EyeOff className="w-4 h-4" />
              <span className="text-[10px] font-medium">Dismiss</span>
              <kbd className="text-[9px] text-slate-500 font-mono">D</kbd>
            </button>

            <button
              type="button"
              onClick={() => triggerOpenThread(lead)}
              title="Open original Threads post in new tab (O)"
              className="w-full py-2.5 rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300 hover:bg-slate-800 flex flex-col items-center gap-1 cursor-pointer transition-colors"
            >
              <ExternalLink className="w-4 h-4" />
              <span className="text-[10px] font-medium">Thread</span>
              <kbd className="text-[9px] text-slate-500 font-mono">O</kbd>
            </button>

            <button
              type="button"
              onClick={() => onOpenApply(lead)}
              title="Open Easy Apply panel (Enter)"
              className={`w-full py-2.5 rounded-lg border flex flex-col items-center gap-1 cursor-pointer transition-colors ${
                drawerOpen
                  ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-200 hover:bg-slate-800'
              }`}
            >
              <Send className="w-4 h-4" />
              <span className="text-[10px] font-medium">Apply</span>
              <kbd className="text-[9px] text-slate-500 font-mono">↵</kbd>
            </button>

            {lead.status === 'applied' && (
              <div className="flex items-center gap-1 text-[10px] text-emerald-400">
                <CheckCircle2 className="w-3 h-3" /> Sent
              </div>
            )}
          </div>

          {/* Undo */}
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo last status change (Z)"
            className="w-full py-2 rounded-lg border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-25 disabled:cursor-not-allowed flex flex-col items-center gap-0.5 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span className="text-[9px] uppercase tracking-wider">Undo</span>
          </button>
        </div>
      </div>

      {/* Feed Poster Lightbox */}
      {lightboxOpen && hasPosters && (
        <div
          data-poster-lightbox="true"
          className="fixed inset-0 z-[70] bg-slate-950/92 backdrop-blur-xs flex flex-col"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setLightboxOpen(false);
              setLightboxZoom(false);
            }
          }}
        >
          <div className="h-12 shrink-0 border-b border-slate-800 bg-slate-900/95 px-4 flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2 text-slate-200 min-w-0">
              <ImageIcon className="w-4 h-4 text-violet-400 shrink-0" />
              <span className="font-medium truncate">@{lead.author}</span>
              <span className="text-slate-400 tabular-nums shrink-0">
                Poster {safePosterIndex + 1} / {mediaUrls.length}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setLightboxZoom((z) => !z)}
                className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                {lightboxZoom ? (
                  <>
                    <ZoomOut className="w-3.5 h-3.5" /> Fit
                  </>
                ) : (
                  <>
                    <ZoomIn className="w-3.5 h-3.5" /> Zoom
                  </>
                )}
              </button>
              {toSafeHttpUrl(mediaUrls[safePosterIndex]) && (
                <a
                  href={toSafeHttpUrl(mediaUrls[safePosterIndex])!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-950 text-slate-200 hover:text-sky-300 hover:border-sky-500/40"
                >
                  Open Original <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => {
                  setLightboxOpen(false);
                  setLightboxZoom(false);
                }}
                title="Close (Esc)"
                className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className={`relative flex-1 min-h-0 flex items-center justify-center p-4 ${
              lightboxZoom ? 'overflow-auto items-start' : 'overflow-hidden'
            }`}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setLightboxOpen(false);
                setLightboxZoom(false);
              }
            }}
          >
            {mediaUrls.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  goPrevPoster();
                  setLightboxZoom(false);
                }}
                title="Previous poster (←)"
                className="fixed left-4 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-slate-900/90 border border-slate-700 text-slate-100 hover:bg-slate-800 cursor-pointer shadow-lg z-10"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={mediaUrls[safePosterIndex]}
              alt={`Full poster ${safePosterIndex + 1} from @${lead.author}`}
              onClick={() => setLightboxZoom((z) => !z)}
              className={`rounded border border-slate-800 bg-slate-900 shadow-2xl transition-all ${
                lightboxZoom
                  ? 'max-w-none w-auto cursor-zoom-out'
                  : 'max-h-[85vh] max-w-[88vw] object-contain cursor-zoom-in'
              }`}
            />

            {mediaUrls.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  goNextPoster();
                  setLightboxZoom(false);
                }}
                title="Next poster (→)"
                className="fixed right-4 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-slate-900/90 border border-slate-700 text-slate-100 hover:bg-slate-800 cursor-pointer shadow-lg z-10"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
