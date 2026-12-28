import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Code2,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { ExclusionRule, RoleRule, SkillRule } from '../../types.ts';
import {
  decodePattern,
  keywordToPattern,
  testPatternsAgainstText,
  validateRegexPattern,
} from './patternHelpers.ts';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-300">{label}</span>
        {hint && <span className="text-[10px] text-slate-500">{hint}</span>}
      </div>
      {children}
    </label>
  );
}

export const INPUT_CLS =
  'w-full rounded bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500';

export const NUM_INPUT_CLS = `${INPUT_CLS} tabular-nums`;

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  allowBlank = false,
  placeholder,
}: {
  value: number | undefined;
  onChange: (val: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  allowBlank?: boolean;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string>(value !== undefined ? String(value) : '');
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(value !== undefined ? String(value) : '');
    }
  }, [value, focused]);

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={focused ? draft : value !== undefined ? String(value) : ''}
      placeholder={placeholder}
      onFocus={() => {
        setFocused(true);
        setDraft(value !== undefined ? String(value) : '');
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw === '') {
          if (allowBlank) onChange(undefined);
          return;
        }
        const n = Number(raw);
        if (Number.isFinite(n)) onChange(n);
      }}
      onBlur={() => {
        setFocused(false);
        if (draft === '' && !allowBlank) {
          setDraft(value !== undefined ? String(value) : '');
        }
      }}
      className={NUM_INPUT_CLS}
    />
  );
}

export function TagListEditor({
  values,
  onChange,
  placeholder = 'Add item and press Enter...',
  normalize,
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  normalize?: (value: string) => string;
}) {
  const [draft, setDraft] = useState('');

  const add = () => {
    const raw = draft.trim();
    const cleaned = normalize ? normalize(raw) : raw;
    if (!cleaned) return;
    if (!values.some((v) => v.toLowerCase() === cleaned.toLowerCase())) {
      onChange([...values, cleaned]);
    }
    setDraft('');
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5 min-h-[28px] rounded border border-slate-800 bg-slate-950 p-1.5">
        {values.length === 0 && (
          <span className="text-[11px] text-slate-600 px-1">None</span>
        )}
        {values.map((tag, idx) => (
          <span
            key={`${tag}-${idx}`}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-[11px] text-slate-200"
          >
            {tag}
            <button
              type="button"
              onClick={() => onChange(values.filter((_, i) => i !== idx))}
              className="text-slate-400 hover:text-rose-300 cursor-pointer"
              title={`Remove ${tag}`}
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          placeholder={placeholder}
          className={INPUT_CLS}
        />
        <button
          type="button"
          onClick={add}
          className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer text-xs"
        >
          <Plus className="w-3.5 h-3.5" /> Add
        </button>
      </div>
    </div>
  );
}

/**
 * Dual-mode pattern editor:
 * - Simple mode (default): human-friendly keyword chips; typing a plain term auto-converts to safe regex.
 *   Existing complex regex patterns stay preserved as distinct `regex` chips.
 * - Regex mode: raw multi-line textarea with local draft state (so Enter always inserts a newline)
 *   and inline validation errors.
 */
export function PatternListEditor({
  patterns,
  onChange,
  placeholder = 'Add keyword or alias (e.g. node.js) and press Enter...',
  defaultRegexMode = false,
  compact = false,
}: {
  patterns: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  defaultRegexMode?: boolean;
  compact?: boolean;
}) {
  const [regexMode, setRegexMode] = useState(defaultRegexMode);
  const [chipDraft, setChipDraft] = useState('');
  const [rawDraft, setRawDraft] = useState(() => patterns.join('\n'));
  const [rawFocused, setRawFocused] = useState(false);

  useEffect(() => {
    if (!rawFocused) {
      setRawDraft(patterns.join('\n'));
    }
  }, [patterns, rawFocused]);

  const invalidCount = patterns.filter((p) => p.trim() && validateRegexPattern(p) !== null).length;

  const addKeyword = () => {
    const cleaned = chipDraft.trim();
    if (!cleaned) return;
    // Allow pasting comma-separated plain terms when not looking like a regex
    const looksRegex = /[\\()[\]{}|*+?^$]/.test(cleaned);
    const nextPatterns = [...patterns];
    if (looksRegex) {
      if (!nextPatterns.includes(cleaned)) nextPatterns.push(cleaned);
    } else {
      for (const part of cleaned.split(',')) {
        const term = part.trim();
        if (!term) continue;
        const p = keywordToPattern(term);
        if (p && !nextPatterns.includes(p)) nextPatterns.push(p);
      }
    }
    onChange(nextPatterns);
    setChipDraft('');
  };

  const toggleMode = () => {
    if (!regexMode) {
      setRawDraft(patterns.join('\n'));
    }
    setRegexMode((m) => !m);
  };

  if (regexMode) {
    return (
      <div className="space-y-1">
        <div className="flex items-start gap-1.5">
          <textarea
            rows={Math.max(compact ? 2 : 3, Math.min(8, rawDraft.split(/\r?\n/).length + 1))}
            value={rawDraft}
            onFocus={() => setRawFocused(true)}
            onChange={(e) => {
              const val = e.target.value;
              setRawDraft(val);
              const cleaned = val
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter((s) => s.length > 0);
              onChange(cleaned);
            }}
            onBlur={() => {
              setRawFocused(false);
              setRawDraft(patterns.join('\n'));
            }}
            placeholder="One regex pattern per line (press Enter for a new line)"
            className={`${INPUT_CLS} font-mono text-[11px] leading-relaxed ${
              invalidCount > 0 ? 'border-rose-500/70 focus:border-rose-400' : ''
            }`}
          />
          <button
            type="button"
            onClick={toggleMode}
            title="Switch to simple keyword chips"
            className="shrink-0 flex items-center gap-1 px-2 py-1.5 rounded border border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25 cursor-pointer text-[10px]"
          >
            <Tag className="w-3 h-3" /> Simple
          </button>
        </div>
        {invalidCount > 0 && (
          <div className="text-[10px] text-rose-300">
            {invalidCount} invalid regex pattern{invalidCount > 1 ? 's' : ''} — fix before saving.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-start gap-1.5">
        <div
          className={`flex-1 flex flex-wrap gap-1.5 min-h-[30px] rounded border bg-slate-950 p-1.5 ${
            invalidCount > 0 ? 'border-rose-500/60' : 'border-slate-800'
          }`}
        >
          {patterns.length === 0 && (
            <span className="text-[11px] text-slate-600 px-1">No keywords yet</span>
          )}
          {patterns.map((pat, idx) => {
            const decoded = decodePattern(pat);
            const chipCls = decoded.error
              ? 'bg-rose-500/15 border-rose-500/50 text-rose-200'
              : decoded.isRegex
              ? 'bg-amber-500/10 border-amber-500/35 text-amber-200 font-mono text-[10px]'
              : 'bg-slate-800 border-slate-700 text-slate-100 text-[11px]';
            return (
              <span
                key={`${pat}-${idx}`}
                title={
                  decoded.error
                    ? `Invalid regex: ${decoded.error}`
                    : decoded.isRegex
                    ? `Regex pattern: ${decoded.raw}`
                    : `Matches "${decoded.label}" (${decoded.raw})`
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border max-w-full ${chipCls}`}
              >
                {decoded.isRegex && !decoded.error && (
                  <span className="text-[9px] uppercase tracking-wider text-amber-400/90 font-sans shrink-0">
                    regex
                  </span>
                )}
                {decoded.error && (
                  <AlertCircle className="w-3 h-3 text-rose-400 shrink-0" />
                )}
                <span className="truncate max-w-[260px]">{decoded.label}</span>
                <button
                  type="button"
                  onClick={() => onChange(patterns.filter((_, i) => i !== idx))}
                  className="text-slate-400 hover:text-rose-300 cursor-pointer shrink-0"
                  title="Remove"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            );
          })}
        </div>
        <button
          type="button"
          onClick={toggleMode}
          title="Switch to advanced pattern text"
          className="shrink-0 flex items-center gap-1 px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer text-[10px]"
        >
          <Code2 className="w-3 h-3" /> Advanced
        </button>
      </div>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={chipDraft}
          onChange={(e) => setChipDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addKeyword();
            }
          }}
          placeholder={placeholder}
          className={`${INPUT_CLS} ${compact ? 'py-1 text-[11px]' : ''}`}
        />
        <button
          type="button"
          onClick={addKeyword}
          className="shrink-0 flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer text-[11px]"
        >
          <Plus className="w-3 h-3" /> Add
        </button>
      </div>
    </div>
  );
}

function useRowIds(length: number): [number[], () => number, (idx: number) => void] {
  const nextIdRef = useRef(1);
  const [ids, setIds] = useState<number[]>(() =>
    Array.from({ length }, () => nextIdRef.current++)
  );

  useEffect(() => {
    setIds((prev) => {
      if (prev.length === length) return prev;
      if (prev.length < length) {
        return [
          ...prev,
          ...Array.from({ length: length - prev.length }, () => nextIdRef.current++),
        ];
      }
      return prev.slice(0, length);
    });
  }, [length]);

  const appendId = () => {
    const id = nextIdRef.current++;
    setIds((prev) => [...prev, id]);
    return id;
  };

  const removeId = (idx: number) => {
    setIds((prev) => prev.filter((_, i) => i !== idx));
  };

  return [ids, appendId, removeId];
}

export function SkillRulesEditor({
  title,
  hint,
  rules,
  sampleText = '',
  onChange,
}: {
  title: string;
  hint: string;
  rules: SkillRule[];
  sampleText?: string;
  onChange: (next: SkillRule[]) => void;
}) {
  const [rowIds, appendId, removeId] = useRowIds(rules.length);

  const updateRule = (idx: number, patch: Partial<SkillRule>) => {
    onChange(rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addRule = () => {
    appendId();
    onChange([...rules, { name: '', patterns: [] }]);
  };

  const removeRule = (idx: number) => {
    removeId(idx);
    onChange(rules.filter((_, i) => i !== idx));
  };

  return (
    <div className="rounded border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold text-slate-200">{title}</div>
          <div className="text-[10px] text-slate-500">{hint}</div>
        </div>
        <button
          type="button"
          onClick={addRule}
          className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-900 text-[11px] text-slate-200 hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <Plus className="w-3 h-3" /> Add Skill
        </button>
      </div>
      <div className="space-y-2">
        {rules.length === 0 && (
          <div className="text-[11px] text-slate-600">No skills configured.</div>
        )}
        {rules.map((rule, idx) => {
          const matched = sampleText.trim()
            ? testPatternsAgainstText(rule.patterns, sampleText)
            : false;
          const missingName = !rule.name.trim();
          const missingPatterns = rule.patterns.length === 0;
          return (
            <div
              key={rowIds[idx] ?? `skill-${idx}`}
              className={`rounded border p-2 grid grid-cols-[175px_1fr_auto] gap-2.5 items-start ${
                matched
                  ? 'border-emerald-500/50 bg-emerald-500/5'
                  : missingName || missingPatterns
                  ? 'border-amber-500/35 bg-slate-900/40'
                  : 'border-slate-800/80 bg-slate-900/40'
              }`}
            >
              <div className="space-y-1">
                <input
                  type="text"
                  value={rule.name}
                  onChange={(e) => updateRule(idx, { name: e.target.value })}
                  placeholder="Skill name (e.g. Node.js)"
                  className={INPUT_CLS}
                />
                {matched && (
                  <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-500/20 text-[9px] font-medium text-emerald-300">
                    Matched sample
                  </span>
                )}
              </div>
              <PatternListEditor
                patterns={rule.patterns}
                compact
                placeholder="Type alias (e.g. node.js, nodejs) & Enter..."
                onChange={(next) => updateRule(idx, { patterns: next })}
              />
              <button
                type="button"
                onClick={() => removeRule(idx)}
                className="p-1.5 rounded text-slate-500 hover:text-rose-400 hover:bg-slate-800 cursor-pointer"
                title="Remove skill"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function RoleRulesEditor({
  roles,
  onChange,
}: {
  roles: RoleRule[];
  onChange: (next: RoleRule[]) => void;
}) {
  const [rowIds, appendId, removeId] = useRowIds(roles.length);

  const updateRole = (idx: number, patch: Partial<RoleRule>) => {
    onChange(roles.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-200">Roles ({roles.length})</span>
        <button
          type="button"
          onClick={() => {
            appendId();
            onChange([
              ...roles,
              {
                id: `role-${roles.length + 1}`,
                label: '',
                category: 'dev',
                priority: 'normal',
                patterns: [],
              },
            ]);
          }}
          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 text-[11px] text-slate-200 hover:bg-slate-800 cursor-pointer"
        >
          <Plus className="w-3 h-3" /> Add Role
        </button>
      </div>
      <div className="space-y-2">
        {roles.map((role, idx) => (
          <div
            key={rowIds[idx] ?? `role-${idx}`}
            className="rounded border border-slate-800 bg-slate-950/70 p-2.5 space-y-2"
          >
            <div className="grid grid-cols-[140px_1fr_120px_115px_auto] gap-2 items-center">
              <input
                type="text"
                value={role.id}
                onChange={(e) => updateRole(idx, { id: e.target.value })}
                placeholder="role-id"
                className={`${INPUT_CLS} font-mono text-[11px]`}
              />
              <input
                type="text"
                value={role.label}
                onChange={(e) => updateRole(idx, { label: e.target.value })}
                placeholder="Display label"
                className={INPUT_CLS}
              />
              <select
                value={role.category}
                onChange={(e) =>
                  updateRole(idx, {
                    category:
                      e.target.value === 'eng'
                        ? 'eng'
                        : e.target.value === 'non-dev'
                        ? 'non-dev'
                        : 'dev',
                  })
                }
                className={INPUT_CLS}
              >
                <option value="dev">Software Dev</option>
                <option value="eng">Other Tech</option>
                <option value="non-dev">Non-Tech</option>
              </select>
              <select
                value={role.priority}
                onChange={(e) =>
                  updateRole(idx, {
                    priority:
                      e.target.value === 'boost'
                        ? 'boost'
                        : e.target.value === 'penalty'
                        ? 'penalty'
                        : 'normal',
                  })
                }
                className={INPUT_CLS}
              >
                <option value="boost">Top Priority</option>
                <option value="normal">Normal</option>
                <option value="penalty">Lower Score</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  removeId(idx);
                  onChange(roles.filter((_, i) => i !== idx));
                }}
                className="p-1.5 rounded text-slate-500 hover:text-rose-400 hover:bg-slate-900 cursor-pointer"
                title="Remove role"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <PatternListEditor
              patterns={role.patterns}
              compact
              placeholder="Add role keyword (e.g. backend developer) & Enter..."
              onChange={(next) => updateRole(idx, { patterns: next })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ExclusionRulesEditor({
  rules,
  onChange,
}: {
  rules: ExclusionRule[];
  onChange: (next: ExclusionRule[]) => void;
}) {
  const [rowIds, appendId, removeId] = useRowIds(rules.length);

  const updateRule = (idx: number, patch: Partial<ExclusionRule>) => {
    onChange(rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-200">
          Hard Exclusions ({rules.length})
        </span>
        <button
          type="button"
          onClick={() => {
            appendId();
            onChange([...rules, { reason: `custom-exclusion-${rules.length + 1}`, patterns: [] }]);
          }}
          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 text-[11px] text-slate-200 hover:bg-slate-800 cursor-pointer"
        >
          <Plus className="w-3 h-3" /> Add Exclusion
        </button>
      </div>
      <div className="space-y-2">
        {rules.map((rule, idx) => (
          <div
            key={rowIds[idx] ?? `excl-${idx}`}
            className="rounded border border-slate-800 bg-slate-950/70 p-2.5 space-y-2"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={rule.reason}
                onChange={(e) => updateRule(idx, { reason: e.target.value })}
                placeholder="exclusion-reason-id"
                className={`${INPUT_CLS} font-mono text-[11px]`}
              />
              <button
                type="button"
                onClick={() => {
                  removeId(idx);
                  onChange(rules.filter((_, i) => i !== idx));
                }}
                className="p-1.5 rounded text-slate-500 hover:text-rose-400 hover:bg-slate-900 cursor-pointer shrink-0"
                title="Remove exclusion"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
            <PatternListEditor
              patterns={rule.patterns}
              compact
              placeholder="Add phrase or regex to exclude & Enter..."
              onChange={(next) => updateRule(idx, { patterns: next })}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ErrorBox({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <div className="rounded border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200 space-y-1">
      <div className="flex items-center gap-1.5 font-semibold text-rose-300">
        <AlertCircle className="w-3.5 h-3.5" /> Validation failed
      </div>
      <ul className="list-disc list-inside space-y-0.5 text-[11px]">
        {errors.map((err, idx) => (
          <li key={idx}>{err}</li>
        ))}
      </ul>
    </div>
  );
}

export function SectionActionBar({
  dirty,
  saving,
  onSave,
  onReset,
  resetLabel = 'Reset to Example',
  saveLabel = 'Save Section',
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onReset?: () => void;
  resetLabel?: string;
  saveLabel?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-800">
      <div className="text-[11px]">
        {dirty ? (
          <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-medium">
            Unsaved changes
          </span>
        ) : (
          <span className="text-slate-500">All changes saved</span>
        )}
      </div>
      <div className="flex items-center gap-2">
        {onReset && (
          <button
            type="button"
            disabled={saving}
            onClick={onReset}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" /> {resetLabel}
          </button>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={onSave}
          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-sky-600 text-white font-medium hover:bg-sky-500 disabled:opacity-50 cursor-pointer text-xs"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          {saveLabel}
        </button>
      </div>
    </div>
  );
}
