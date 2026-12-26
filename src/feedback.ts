import type { LeadRecord, ScoringConfig } from './types.js';

export interface FeedbackReport {
  generatedAt: string;
  pinnedCount: number;
  dismissedCount: number;
  topPinnedTags: Array<{ token: string; count: number }>;
  topPinnedRoles: Array<{ role: string; count: number }>;
  topDismissedRoles: Array<{ role: string; count: number }>;
  topPinnedSkills: Array<{ skill: string; count: number }>;
  topDismissedSkills: Array<{ skill: string; count: number }>;
  suggestedWeightAdjustments: Array<{
    field: string;
    current: number | string;
    suggested: string;
    reason: string;
  }>;
}

function countItems(items: string[]): Array<{ key: string; count: number }> {
  const map = new Map<string, number>();
  for (const item of items) {
    const key = item.trim();
    if (!key) continue;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return Array.from(map.entries())
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
}

/**
 * Generates manual-review weight adjustment suggestions from pinned/dismissed leads.
 * Never auto-mutates config/scoring.json.
 */
export function buildFeedbackReport(leads: LeadRecord[], scoring: ScoringConfig): FeedbackReport {
  const pinned = leads.filter((l) => l.status === 'pinned' || l.status === 'applied');
  const dismissed = leads.filter((l) => l.status === 'dismissed');

  const topPinnedTags = countItems(pinned.map((l) => l.tag ?? '')).map((x) => ({
    token: x.key,
    count: x.count,
  }));
  const topPinnedRoles = countItems(pinned.flatMap((l) => l.roles)).map((x) => ({
    role: x.key,
    count: x.count,
  }));
  const topDismissedRoles = countItems(dismissed.flatMap((l) => l.roles)).map((x) => ({
    role: x.key,
    count: x.count,
  }));
  const topPinnedSkills = countItems(pinned.flatMap((l) => [...l.coreSkills, ...l.gapSkills])).map(
    (x) => ({ skill: x.key, count: x.count })
  );
  const topDismissedSkills = countItems(
    dismissed.flatMap((l) => [...l.coreSkills, ...l.gapSkills])
  ).map((x) => ({ skill: x.key, count: x.count }));

  const suggestions: FeedbackReport['suggestedWeightAdjustments'] = [];

  if (pinned.length >= 2) {
    const avgPinnedPinScore =
      pinned.reduce((sum, l) => sum + l.pinScore, 0) / pinned.length;
    if (avgPinnedPinScore < scoring.thresholds.highPriorityPinScore - 10) {
      suggestions.push({
        field: 'thresholds.highPriorityPinScore',
        current: scoring.thresholds.highPriorityPinScore,
        suggested: `${Math.max(50, Math.round(avgPinnedPinScore))}`,
        reason: `Average Pin Match score of your pinned/applied leads is ${avgPinnedPinScore.toFixed(1)}.`,
      });
    }

    const remoteShare = pinned.filter((l) => l.workMode === 'Remote').length / pinned.length;
    if (remoteShare >= 0.6) {
      suggestions.push({
        field: 'cvWeights.remoteBonus',
        current: scoring.cvWeights.remoteBonus,
        suggested: `${scoring.cvWeights.remoteBonus + 6}`,
        reason: `${Math.round(remoteShare * 100)}% of pinned/applied leads are Remote.`,
      });
    }

    const unknownTagCandidates = topPinnedTags.filter(
      (t) => !scoring.preferredTags.some((pt) => pt.toLowerCase() === t.token.toLowerCase())
    );
    if (unknownTagCandidates.length > 0) {
      suggestions.push({
        field: 'preferredTags',
        current: `${scoring.preferredTags.length} tags`,
        suggested: `Consider adding: ${unknownTagCandidates.map((t) => t.token).join(', ')}`,
        reason: 'These tags recur on leads you pinned or applied to.',
      });
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    pinnedCount: pinned.length,
    dismissedCount: dismissed.length,
    topPinnedTags,
    topPinnedRoles,
    topDismissedRoles,
    topPinnedSkills,
    topDismissedSkills,
    suggestedWeightAdjustments: suggestions,
  };
}
