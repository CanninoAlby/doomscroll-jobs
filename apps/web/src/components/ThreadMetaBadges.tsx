import {
  Activity,
  Heart,
  Layers,
  MessageCircle,
  Repeat2,
  Send,
} from 'lucide-react';
import type { ParsedThreadChrome } from '../utils/threadChrome.ts';

interface ThreadMetaBadgesProps {
  parsed: ParsedThreadChrome;
}

export function ThreadMetaBadges({ parsed }: ThreadMetaBadgesProps) {
  const { threadPart, threadLength, engagement } = parsed;
  if (!threadLength && !engagement) return null;

  return (
    <div className="flex items-center gap-1.5 flex-wrap text-[10px] tabular-nums">
      {threadLength !== null && (
        <span
          title={`Threads pagination indicator (${threadPart ?? 1} of ${threadLength})`}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-700"
        >
          <Layers className="w-2.5 h-2.5 text-sky-400" />
          {threadPart !== null ? `${threadPart}/${threadLength}` : `${threadLength} parts`}
        </span>
      )}

      {engagement && engagement.labeled && (
        <div
          title="Parsed from Threads' 4 trailing action-bar counters (assumed order: Like, Reply, Repost, Share — verify on Threads)"
          className="inline-flex items-center gap-2 px-1.5 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-800"
        >
          <span className="inline-flex items-center gap-0.5">
            <Heart className="w-2.5 h-2.5 text-rose-400/90" /> {engagement.likes}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <MessageCircle className="w-2.5 h-2.5 text-sky-400/90" /> {engagement.replies}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <Repeat2 className="w-2.5 h-2.5 text-emerald-400/90" /> {engagement.reposts}
          </span>
          <span className="inline-flex items-center gap-0.5">
            <Send className="w-2.5 h-2.5 text-slate-400" /> {engagement.shares}
          </span>
        </div>
      )}

      {engagement && !engagement.labeled && (
        <span
          title="Raw trailing engagement counts from saved text (Threads omits zero-count icons, so individual metrics cannot be labeled safely)"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800"
        >
          <Activity className="w-2.5 h-2.5 text-slate-400" />
          {engagement.rawNumbers.join(' · ')}
        </span>
      )}
    </div>
  );
}
