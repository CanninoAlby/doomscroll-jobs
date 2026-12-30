export const CHECKPOINT_OVERLAP_MS = 12 * 3_600_000;

/**
 * Computes the effective oldest post timestamp cutoff for a single source or account.
 * Uses the checkpoint timestamp minus a safety overlap buffer when enabled and newer
 * than `lookbackDays`; otherwise falls back cleanly to `lookbackDays`.
 */
export function resolveEffectiveCutoff(options: {
  lookbackDays: number;
  lastScrapedAt: string | null;
  useCheckpoint: boolean;
  nowMs?: number;
  overlapMs?: number;
}): {
  cutoffMs: number;
  cutoffIso: string;
  source: 'checkpoint' | 'lookback';
  afterDate: string;
} {
  const nowMs = options.nowMs ?? Date.now();
  const overlapMs = options.overlapMs ?? CHECKPOINT_OVERLAP_MS;
  const lookbackCutoffMs = nowMs - (options.lookbackDays + 1) * 86_400_000;

  if (options.useCheckpoint && options.lastScrapedAt) {
    const parsed = Date.parse(options.lastScrapedAt);
    if (Number.isFinite(parsed)) {
      const cpCutoffMs = parsed - overlapMs;
      if (cpCutoffMs > lookbackCutoffMs) {
        return {
          cutoffMs: cpCutoffMs,
          cutoffIso: new Date(cpCutoffMs).toISOString(),
          source: 'checkpoint',
          afterDate: new Date(cpCutoffMs).toISOString().slice(0, 10),
        };
      }
    }
  }

  return {
    cutoffMs: lookbackCutoffMs,
    cutoffIso: new Date(lookbackCutoffMs).toISOString(),
    source: 'lookback',
    afterDate: new Date(nowMs - options.lookbackDays * 86_400_000).toISOString().slice(0, 10),
  };
}

export interface ScrollGuardConfig {
  /** Cap on accepted posts per source/account. 0 = unlimited within lookbackDays. */
  maxAccepted: number;
  /** Stop after N consecutive posts older than lookbackDays. 0 = disabled. */
  maxConsecutiveOld: number;
  /** Stop after N consecutive posts that already exist in DB. 0 = disabled. */
  maxConsecutiveExisting: number;
  /** Stop after N consecutive non-accepted posts since the last accepted post. 0 = disabled. */
  maxSinceLastAccepted: number;
  /** Stop after N consecutive scrolls that yielded 0 newly encountered posts. */
  maxStaleScrolls: number;
}

export type ScrollStopReason =
  | null
  | 'accepted_cap'
  | 'date_limit'
  | 'existing_limit'
  | 'dry_spell'
  | 'stale_feed';

export class ScrollGuard {
  public acceptedCount = 0;
  public consecutiveOld = 0;
  public consecutiveExisting = 0;
  public sinceLastAccepted = 0;
  public staleScrolls = 0;

  constructor(private readonly cfg: ScrollGuardConfig) {}

  recordPost(input: {
    isOld: boolean;
    existsInDb: boolean;
    isAccepted?: boolean;
  }): ScrollStopReason {
    if (input.isOld) {
      this.consecutiveOld++;
    } else {
      this.consecutiveOld = 0;
    }

    if (input.existsInDb) {
      this.consecutiveExisting++;
    } else {
      this.consecutiveExisting = 0;
    }

    if (this.cfg.maxSinceLastAccepted > 0 || this.cfg.maxAccepted > 0) {
      if (input.isAccepted) {
        this.acceptedCount++;
        this.sinceLastAccepted = 0;
      } else {
        this.sinceLastAccepted++;
      }
    }

    return this.checkPostStop();
  }

  recordScroll(newPostsSeen: number): ScrollStopReason {
    this.staleScrolls = newPostsSeen === 0 ? this.staleScrolls + 1 : 0;
    if (this.staleScrolls >= this.cfg.maxStaleScrolls) {
      return 'stale_feed';
    }
    return null;
  }

  private checkPostStop(): ScrollStopReason {
    if (this.cfg.maxAccepted > 0 && this.acceptedCount >= this.cfg.maxAccepted) {
      return 'accepted_cap';
    }
    if (this.cfg.maxConsecutiveOld > 0 && this.consecutiveOld >= this.cfg.maxConsecutiveOld) {
      return 'date_limit';
    }
    if (
      this.cfg.maxConsecutiveExisting > 0 &&
      this.consecutiveExisting >= this.cfg.maxConsecutiveExisting
    ) {
      return 'existing_limit';
    }
    if (
      this.cfg.maxSinceLastAccepted > 0 &&
      this.sinceLastAccepted >= this.cfg.maxSinceLastAccepted
    ) {
      return 'dry_spell';
    }
    return null;
  }

  describeStop(reason: ScrollStopReason, lookbackDays: number): string {
    switch (reason) {
      case 'accepted_cap':
        return `reached accepted cap (${this.acceptedCount}/${this.cfg.maxAccepted})`;
      case 'date_limit':
        return `reached date limit (${this.consecutiveOld} consecutive posts older than ${lookbackDays}d)`;
      case 'existing_limit':
        return `reached existing-data limit (${this.consecutiveExisting} consecutive already-in-DB posts)`;
      case 'dry_spell':
        return `reached dry-spell limit (${this.sinceLastAccepted} posts since last accepted)`;
      case 'stale_feed':
        return `feed ended (${this.staleScrolls} empty scrolls)`;
      default:
        return 'reached max scroll safety cap';
    }
  }
}
