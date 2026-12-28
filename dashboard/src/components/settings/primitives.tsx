import { useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { SkillRule } from '../../types.ts';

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
  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={value ?? ''}
      placeholder={placeholder}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === '' && allowBlank) {
          onChange(undefined);
          return;
        }
        const n = Number(raw);
        if (Number.isFinite(n)) onChange(n);
      }}
      className={NUM_INPUT_CLS}
    />
  );
}

export function TagListEditor({
  values,
  onChange,
  placeholder = 'Add item and press Enter...',
}: {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState('');

  const add = () => {
    const cleaned = draft.trim();
    if (!cleaned) return;
    if (!values.includes(cleaned)) {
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

export function SkillRulesEditor({
  title,
  hint,
  rules,
  onChange,
}: {
  title: string;
  hint: string;
  rules: SkillRule[];
  onChange: (next: SkillRule[]) => void;
}) {
  const updateRule = (idx: number, patch: Partial<SkillRule>) => {
    onChange(rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const addRule = () => {
    onChange([...rules, { name: '', patterns: [''] }]);
  };

  return (
    <div className="rounded border border-slate-800 bg-slate-950/60 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold text-slate-200">{title}</div>
          <div className="text-[10px] text-slate-500">{hint}</div>
        </div>
        <button
          type="button"
          onClick={addRule}
          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 text-[11px] text-slate-200 hover:bg-slate-800 cursor-pointer"
        >
          <Plus className="w-3 h-3" /> Add Skill
        </button>
      </div>
      <div className="space-y-1.5">
        {rules.length === 0 && (
          <div className="text-[11px] text-slate-600">No skills configured.</div>
        )}
        {rules.map((rule, idx) => (
          <div key={idx} className="grid grid-cols-[180px_1fr_auto] gap-2 items-start">
            <input
              type="text"
              value={rule.name}
              onChange={(e) => updateRule(idx, { name: e.target.value })}
              placeholder="Skill name (e.g. TypeScript)"
              className={INPUT_CLS}
            />
            <textarea
              rows={Math.max(1, Math.min(3, rule.patterns.length))}
              value={rule.patterns.join('\n')}
              onChange={(e) =>
                updateRule(idx, {
                  patterns: e.target.value
                    .split(/\r?\n/)
                    .map((s) => s.trim())
                    .filter((s, i, arr) => s.length > 0 || (arr.length === 1 && i === 0)),
                })
              }
              placeholder="One regex pattern per line"
              className={`${INPUT_CLS} font-mono text-[11px]`}
            />
            <button
              type="button"
              onClick={() => onChange(rules.filter((_, i) => i !== idx))}
              className="p-1.5 rounded text-slate-500 hover:text-rose-400 hover:bg-slate-900 cursor-pointer"
              title="Remove skill"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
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
