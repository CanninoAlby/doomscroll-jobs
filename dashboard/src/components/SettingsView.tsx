import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Cpu,
  Globe,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  Zap,
} from 'lucide-react';
import {
  fetchSettings,
  previewDmSettings,
  saveAccountsSettings,
  saveDmProfileSettings,
  saveEnvSettings,
  saveProfileAndScoringSettings,
  saveSourcesSettings,
  testLlmConnection,
} from '../api.ts';
import type {
  AccountsSettingsConfig,
  DmLanguage,
  DmPreviewResponse,
  DmProfileConfig,
  DraftDefaultLanguage,
  EnvSettingsView,
  ProfileConfig,
  ScoringConfig,
  SettingsPayload,
  SourceConfig,
  SourcesFileConfig,
  TestLlmResponse,
} from '../types.ts';
import {
  ErrorBox,
  ExclusionRulesEditor,
  Field,
  INPUT_CLS,
  NumberInput,
  PatternListEditor,
  RoleRulesEditor,
  SectionActionBar,
  SkillRulesEditor,
  TagListEditor,
} from './settings/primitives.tsx';

type SettingsSection = 'scraper' | 'accounts' | 'dm' | 'scoring' | 'llm';

interface SettingsViewProps {
  onNotify: (msg: string) => void;
  onRescore: () => Promise<void>;
  onProfileUpdated: () => void;
  onDirtyChange?: (hasDirty: boolean) => void;
}

const PIN_WEIGHT_META: Record<
  keyof ScoringConfig['pinWeights'],
  { label: string; hint: string }
> = {
  hiringIntent: { label: 'Clearly Hiring', hint: 'Post says hiring / loker' },
  roleMatch: { label: 'Tech Job Title', hint: 'Matches a tech role below' },
  fullStackWebBoost: { label: 'Top-Choice Role Bonus', hint: 'Extra pts for priority roles' },
  locationOrRemote: { label: 'Location or Remote', hint: 'Mentions a city or remote' },
  applyChannel: { label: 'Clear Way to Apply', hint: 'Has DM, form, email, or link' },
  structuredDetails: { label: 'Detailed Post', hint: 'Lists pay, exp, degree, or stack' },
  preferredTag: { label: 'Favorite Tag', hint: 'Uses a tag from your list' },
  nonDevRolePenalty: { label: 'Non-Tech Penalty', hint: 'Subtracts pts for non-tech' },
};

const CV_WEIGHT_META: Record<
  keyof ScoringConfig['cvWeights'],
  { label: string; hint: string }
> = {
  remoteBonus: { label: 'Remote Job', hint: 'No need to relocate' },
  homeOrEastJavaBonus: { label: 'Your City / Nearby', hint: 'Matches home or preferred city' },
  domesticIndonesiaBonus: { label: 'Other City in Country', hint: 'May require relocating' },
  coreSkillPerHit: { label: 'Each Core Skill Found', hint: 'Points per main skill matched' },
  coreSkillCap: { label: 'Max Core Skill Points', hint: 'Limit from main skills total' },
  secondarySkillPerHit: { label: 'Each Bonus Skill Found', hint: 'Points per extra skill matched' },
  secondarySkillCap: { label: 'Max Bonus Skill Points', hint: 'Limit from extra skills total' },
  roleAffinityFullStackBackend: { label: 'Best-Fit Role', hint: 'Full-stack / Backend / .NET / SWE' },
  roleAffinityOtherDev: { label: 'Other Tech Role', hint: 'Related tech/engineering job' },
  experienceFitBonus: { label: 'Matches Your Experience', hint: 'Within your years of exp' },
  gpaClearBonus: { label: 'Meets GPA Requirement', hint: 'Your GPA is high enough' },
  englishRemoteBonus: { label: 'English Remote Bonus', hint: 'Global remote job in English' },
};

const APPLY_CHANNEL_META: Record<'dm' | 'form' | 'email' | 'ats', string> = {
  dm: 'Direct Message (DM)',
  form: 'Application Form (Google Forms, etc.)',
  email: 'Email Address',
  ats: 'Job Site / Portal (LinkedIn, Glints, etc.)',
};

function fmtSeconds(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  return `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s`;
}

const ANGLE_KEYS: Array<{ key: 'ai' | 'mobile' | 'backend' | 'enterprise' | 'web'; label: string }> = [
  { key: 'ai', label: 'AI / Automation' },
  { key: 'backend', label: 'Backend / API / Auth' },
  { key: 'web', label: 'Full Stack / Web / SaaS' },
  { key: 'mobile', label: 'Mobile / Android' },
  { key: 'enterprise', label: 'Enterprise / Fintech / ERP' },
];

function extractErrors(err: unknown): string[] {
  if (err && typeof err === 'object' && 'errors' in err && Array.isArray((err as { errors?: unknown }).errors)) {
    return (err as { errors: string[] }).errors;
  }
  return [(err as Error)?.message || 'Save failed.'];
}

export function SettingsView({
  onNotify,
  onRescore,
  onProfileUpdated,
  onDirtyChange,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSection>('scraper');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<SettingsPayload | null>(null);

  // Editable states
  const [sources, setSources] = useState<SourcesFileConfig | null>(null);
  const [sourceRowIds, setSourceRowIds] = useState<number[]>([]);
  const nextSourceRowId = useState(() => ({ current: 1 }))[0];
  const [accounts, setAccounts] = useState<AccountsSettingsConfig | null>(null);
  const [dmProfile, setDmProfile] = useState<DmProfileConfig | null>(null);
  const [profile, setProfile] = useState<ProfileConfig | null>(null);
  const [scoring, setScoring] = useState<ScoringConfig | null>(null);
  const [envView, setEnvView] = useState<EnvSettingsView | null>(null);
  const [envApiKeyInput, setEnvApiKeyInput] = useState('');
  const [envClearApiKey, setEnvClearApiKey] = useState(false);

  // Skills live tester + rules editor mode
  const [skillSampleText, setSkillSampleText] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [rulesMode, setRulesMode] = useState<'visual' | 'json'>('visual');
  const [rolesJson, setRolesJson] = useState('');
  const [exclusionsJson, setExclusionsJson] = useState('');
  const [intentJson, setIntentJson] = useState('');
  const [applyChannelsJson, setApplyChannelsJson] = useState('');

  // Dirty flags
  const [dirty, setDirty] = useState<Record<SettingsSection, boolean>>({
    scraper: false,
    accounts: false,
    dm: false,
    scoring: false,
    llm: false,
  });
  const anyDirty = Object.values(dirty).some(Boolean);
  const [saving, setSaving] = useState<Record<SettingsSection, boolean>>({
    scraper: false,
    accounts: false,
    dm: false,
    scoring: false,
    llm: false,
  });
  const [errors, setErrors] = useState<Record<SettingsSection, string[]>>({
    scraper: [],
    accounts: [],
    dm: [],
    scoring: [],
    llm: [],
  });
  const [rescoreNeeded, setRescoreNeeded] = useState(false);
  const [rescoring, setRescoring] = useState(false);

  // DM Preview state
  const [previewLeadId, setPreviewLeadId] = useState<number | null>(null);
  const [previewKind, setPreviewKind] = useState<'dm' | 'email'>('dm');
  const [previewLang, setPreviewLang] = useState<DmLanguage | undefined>(undefined);
  const [previewResult, setPreviewResult] = useState<DmPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewLlmLoading, setPreviewLlmLoading] = useState(false);
  const [previewErrors, setPreviewErrors] = useState<string[]>([]);

  // LLM Test state
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<TestLlmResponse | null>(null);

  const syncScoringAdvancedJson = (s: ScoringConfig) => {
    setRolesJson(JSON.stringify(s.roles, null, 2));
    setExclusionsJson(JSON.stringify(s.negativeHardExclusions, null, 2));
    setIntentJson(JSON.stringify(s.hiringIntentPatterns, null, 2));
    setApplyChannelsJson(JSON.stringify(s.applyChannelPatterns, null, 2));
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const payload = await fetchSettings();
      setData(payload);
      setSources(payload.sources);
      setSourceRowIds(payload.sources.sources.map(() => nextSourceRowId.current++));
      setAccounts(payload.accounts);
      setDmProfile({
        ...payload.dmProfile,
        draftPreferences: {
          defaultLanguage: payload.dmProfile.draftPreferences?.defaultLanguage ?? 'auto',
          dmMaxWords: payload.dmProfile.draftPreferences?.dmMaxWords ?? 180,
          emailMaxWords: payload.dmProfile.draftPreferences?.emailMaxWords ?? 260,
          customToneNotes: payload.dmProfile.draftPreferences?.customToneNotes ?? '',
          emailSubjectTemplateId:
            payload.dmProfile.draftPreferences?.emailSubjectTemplateId ?? 'Lamaran {role} - {fullName}',
          emailSubjectTemplateEn:
            payload.dmProfile.draftPreferences?.emailSubjectTemplateEn ?? 'Application: {role} - {fullName}',
        },
      });
      setProfile(payload.profile);
      setScoring(payload.scoring);
      syncScoringAdvancedJson(payload.scoring);
      setEnvView(payload.env);
      setEnvApiKeyInput('');
      setEnvClearApiKey(false);
      setDirty({ scraper: false, accounts: false, dm: false, scoring: false, llm: false });
      setErrors({ scraper: [], accounts: [], dm: [], scoring: [], llm: [] });
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    onDirtyChange?.(anyDirty);
  }, [anyDirty, onDirtyChange]);

  useEffect(() => {
    return () => {
      onDirtyChange?.(false);
    };
  }, [onDirtyChange]);

  useEffect(() => {
    if (!anyDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [anyDirty]);

  const markDirty = (sec: SettingsSection) => {
    setDirty((prev) => ({ ...prev, [sec]: true }));
  };

  const previewSeqRef = useState(() => ({ current: 0 }))[0];

  const runPreview = useCallback(
    async (opts?: { useLlm?: boolean }) => {
      if (!dmProfile) return;
      const useLlm = Boolean(opts?.useLlm);
      const seq = ++previewSeqRef.current;
      if (useLlm) setPreviewLlmLoading(true);
      else setPreviewLoading(true);
      setPreviewErrors([]);
      try {
        const res = await previewDmSettings({
          dmProfile,
          leadId: previewLeadId,
          language: previewLang,
          kind: previewKind,
          useLlm,
        });
        if (seq !== previewSeqRef.current) return;
        setPreviewResult(res);
        if (useLlm && res.llmError) {
          onNotify(`LLM fallback: ${res.llmError}`);
        }
      } catch (err) {
        if (seq !== previewSeqRef.current) return;
        setPreviewErrors(extractErrors(err));
      } finally {
        if (seq === previewSeqRef.current) {
          setPreviewLoading(false);
          setPreviewLlmLoading(false);
        }
      }
    },
    [dmProfile, previewLeadId, previewLang, previewKind, onNotify, previewSeqRef]
  );

  // Instant deterministic preview when DM tab is open and user edits (debounced, skips invalid partial edits)
  useEffect(() => {
    if (section !== 'dm' || !dmProfile) return;
    const t = setTimeout(() => {
      if (!dmProfile.fullName.trim()) {
        setPreviewErrors(['Enter a Full Name to update preview.']);
        return;
      }
      void runPreview({ useLlm: false });
    }, 350);
    return () => clearTimeout(t);
  }, [section, dmProfile, previewLeadId, previewLang, previewKind]);

  const handleSaveSources = async () => {
    if (!sources) return;
    setSaving((s) => ({ ...s, scraper: true }));
    setErrors((e) => ({ ...e, scraper: [] }));
    try {
      const res = await saveSourcesSettings(sources);
      setSources(res.sources);
      setDirty((d) => ({ ...d, scraper: false }));
      onNotify('Saved Scraper & Sources (config/sources.json).');
    } catch (err) {
      setErrors((e) => ({ ...e, scraper: extractErrors(err) }));
    } finally {
      setSaving((s) => ({ ...s, scraper: false }));
    }
  };

  const handleSaveAccounts = async () => {
    if (!accounts) return;
    setSaving((s) => ({ ...s, accounts: true }));
    setErrors((e) => ({ ...e, accounts: [] }));
    try {
      const res = await saveAccountsSettings(accounts);
      setAccounts(res.accounts);
      setDirty((d) => ({ ...d, accounts: false }));
      onNotify('Saved Account Discovery settings (config/accounts.json).');
    } catch (err) {
      setErrors((e) => ({ ...e, accounts: extractErrors(err) }));
    } finally {
      setSaving((s) => ({ ...s, accounts: false }));
    }
  };

  const handleSaveDm = async () => {
    if (!dmProfile) return;
    setSaving((s) => ({ ...s, dm: true }));
    setErrors((e) => ({ ...e, dm: [] }));
    try {
      const res = await saveDmProfileSettings(dmProfile);
      setDmProfile(res.dmProfile);
      setData((prev) => (prev ? { ...prev, isLocalDmProfile: true } : prev));
      setDirty((d) => ({ ...d, dm: false }));
      onNotify('Saved DM & Email Profile (config/dm-profile.local.json).');
    } catch (err) {
      setErrors((e) => ({ ...e, dm: extractErrors(err) }));
    } finally {
      setSaving((s) => ({ ...s, dm: false }));
    }
  };

  const handleSaveProfileAndScoring = async () => {
    if (!profile || !scoring) return;
    let mergedScoring: ScoringConfig = scoring;
    if (rulesMode === 'json') {
      try {
        const roles = JSON.parse(rolesJson) as ScoringConfig['roles'];
        const negativeHardExclusions = JSON.parse(exclusionsJson) as ScoringConfig['negativeHardExclusions'];
        const hiringIntentPatterns = JSON.parse(intentJson) as ScoringConfig['hiringIntentPatterns'];
        const applyChannelPatterns = JSON.parse(applyChannelsJson) as ScoringConfig['applyChannelPatterns'];
        mergedScoring = {
          ...scoring,
          roles,
          negativeHardExclusions,
          hiringIntentPatterns,
          applyChannelPatterns,
        };
      } catch (err) {
        setErrors((e) => ({
          ...e,
          scoring: [`Advanced JSON syntax error: ${(err as Error).message}`],
        }));
        return;
      }
    }

    setSaving((s) => ({ ...s, scoring: true }));
    setErrors((e) => ({ ...e, scoring: [] }));
    try {
      const res = await saveProfileAndScoringSettings({ profile, scoring: mergedScoring });
      setProfile(res.profile);
      setScoring(res.scoring);
      syncScoringAdvancedJson(res.scoring);
      setDirty((d) => ({ ...d, scoring: false }));
      setRescoreNeeded(true);
      onProfileUpdated();
      onNotify('Saved CV Profile & Scoring. Rescore recommended.');
    } catch (err) {
      setErrors((e) => ({ ...e, scoring: extractErrors(err) }));
    } finally {
      setSaving((s) => ({ ...s, scoring: false }));
    }
  };

  const handleSaveEnv = async () => {
    if (!envView) return;
    setSaving((s) => ({ ...s, llm: true }));
    setErrors((e) => ({ ...e, llm: [] }));
    try {
      const res = await saveEnvSettings({
        llmProvider: envView.llmProvider,
        opencodeModel: envView.opencodeModel,
        llmEnabled: envView.llmEnabled,
        llmApiUrl: envView.llmApiUrl,
        llmModel: envView.llmModel,
        threadsHeadless: envView.threadsHeadless,
        ...(envClearApiKey
          ? { clearApiKey: true }
          : envApiKeyInput.trim()
          ? { llmApiKey: envApiKeyInput.trim() }
          : {}),
      });
      setEnvView(res.env);
      setEnvApiKeyInput('');
      setEnvClearApiKey(false);
      setDirty((d) => ({ ...d, llm: false }));
      onNotify('Saved LLM & Runtime settings to .env (hot-reloaded).');
    } catch (err) {
      setErrors((e) => ({ ...e, llm: extractErrors(err) }));
    } finally {
      setSaving((s) => ({ ...s, llm: false }));
    }
  };

  const handleTestLlm = async () => {
    if (!envView) return;
    setTestingLlm(true);
    setLlmTestResult(null);
    try {
      const res = await testLlmConnection({
        llmProvider: envView.llmProvider,
        opencodeModel: envView.opencodeModel,
        llmApiUrl: envView.llmApiUrl,
        llmModel: envView.llmModel,
        llmApiKey: envApiKeyInput.trim() || undefined,
      });
      setLlmTestResult(res);
    } catch (err) {
      setLlmTestResult({
        ok: false,
        provider: envView.llmProvider,
        model: envView.llmProvider === 'http' ? envView.llmModel : envView.opencodeModel,
        latencyMs: 0,
        error: (err as Error).message,
      });
    } finally {
      setTestingLlm(false);
    }
  };

  const handleTriggerRescore = async () => {
    setRescoring(true);
    try {
      await onRescore();
      setRescoreNeeded(false);
    } finally {
      setRescoring(false);
    }
  };

  const updateSource = (idx: number, patch: Partial<SourceConfig>) => {
    if (!sources) return;
    setSources({
      ...sources,
      sources: sources.sources.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    });
    markDirty('scraper');
  };

  const addSource = () => {
    if (!sources) return;
    const nextIdx = sources.sources.length + 1;
    setSourceRowIds((prev) => [...prev, nextSourceRowId.current++]);
    setSources({
      ...sources,
      sources: [
        ...sources.sources,
        {
          id: `search-custom-${nextIdx}`,
          type: 'search',
          label: `Custom Search ${nextIdx}`,
          query: '',
          useAfterDate: true,
          enabled: true,
        },
      ],
    });
    markDirty('scraper');
  };

  const removeSource = (idx: number) => {
    if (!sources) return;
    setSourceRowIds((prev) => prev.filter((_, i) => i !== idx));
    setSources({
      ...sources,
      sources: sources.sources.filter((_, i) => i !== idx),
    });
    markDirty('scraper');
  };

  const updateAngle = (
    key: 'ai' | 'mobile' | 'backend' | 'enterprise' | 'web',
    lang: 'id' | 'en',
    val: string
  ) => {
    if (!dmProfile) return;
    const prevAngles = dmProfile.angleHighlights ?? {};
    const prevPair = prevAngles[key] ?? { id: '', en: '' };
    setDmProfile({
      ...dmProfile,
      angleHighlights: {
        ...prevAngles,
        [key]: { ...prevPair, [lang]: val },
      },
    });
    markDirty('dm');
  };

  const NAV_ITEMS: Array<{ id: SettingsSection; label: string; sub: string; icon: typeof Search }> = [
    { id: 'scraper', label: 'Search & Feeds', sub: 'What & how far to search', icon: Globe },
    { id: 'accounts', label: 'Hiring Accounts', sub: 'Rules for finding accounts', icon: Users },
    { id: 'dm', label: 'DM & Email Drafts', sub: 'Your bio & message style', icon: Mail },
    { id: 'scoring', label: 'CV Profile & Scoring', sub: 'Skills & job ranking', icon: UserCheck },
    { id: 'llm', label: 'AI & Browser', sub: 'AI helper & window mode', icon: Cpu },
  ];

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-slate-400 gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-sky-400" /> Loading settings...
      </div>
    );
  }

  if (loadError || !data || !sources || !accounts || !dmProfile || !profile || !scoring || !envView) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-xs text-rose-300 p-6">
        <div>Failed to load settings: {loadError ?? 'Unknown error'}</div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="px-3 py-1.5 rounded bg-sky-600 text-white hover:bg-sky-500 cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-slate-950">
      {/* Left Settings Sidebar */}
      <aside className="w-60 shrink-0 border-r border-slate-800 bg-slate-900 flex flex-col">
        <div className="px-3 py-2.5 border-b border-slate-800 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            General Settings
          </span>
          <button
            type="button"
            onClick={() => {
              if (anyDirty && !window.confirm('Discard unsaved settings changes and reload from disk?')) {
                return;
              }
              void loadAll();
            }}
            title="Reload settings from disk"
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
        <nav className="p-2 space-y-1 flex-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full text-left px-2.5 py-2 rounded border transition-colors cursor-pointer flex items-center gap-2.5 ${
                  active
                    ? 'bg-sky-500/15 border-sky-500/30 text-sky-200'
                    : 'border-transparent text-slate-300 hover:bg-slate-800/70'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-400' : 'text-slate-500'}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate flex items-center gap-1.5">
                    {item.label}
                    {dirty[item.id] && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="Unsaved changes" />
                    )}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">{item.sub}</div>
                </div>
              </button>
            );
          })}
        </nav>
        <div className="p-3 border-t border-slate-800 text-[10px] text-slate-500 leading-relaxed">
          Saves directly to your local gitignored config files and hot-reloads in memory.
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-5">
        <div className="max-w-5xl mx-auto space-y-4">
          {rescoreNeeded && (
            <div className="rounded border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="text-emerald-200">
                CV Profile or Scoring changed. Rescore existing leads to recalculate Pin &amp; CV Fit scores.
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setRescoreNeeded(false)}
                  className="px-2 py-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={rescoring}
                  onClick={() => void handleTriggerRescore()}
                  className="flex items-center gap-1.5 px-3 py-1 rounded bg-emerald-600 text-white font-medium hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                >
                  {rescoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                  Rescore Existing Leads
                </button>
              </div>
            </div>
          )}

          {/* SECTION 1: SCRAPER & SOURCES */}
          {section === 'scraper' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Search &amp; Feeds</h2>
                <p className="text-xs text-slate-400">
                  Choose which Threads searches to run, how far back to check, and how fast to browse so your account stays safe.
                </p>
              </div>

              <ErrorBox errors={errors.scraper} />

              <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  How Much to Collect
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Days to Look Back" hint="e.g. 30 = past month">
                    <NumberInput
                      value={sources.lookbackDays}
                      min={1}
                      max={365}
                      onChange={(v) => {
                        setSources({ ...sources, lookbackDays: v ?? 30 });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Scroll Limit per Feed" hint="more = deeper, slower">
                    <NumberInput
                      value={sources.maxScrollsPerSource}
                      min={1}
                      max={500}
                      onChange={(v) => {
                        setSources({ ...sources, maxScrollsPerSource: v ?? 30 });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Threads to Open (Replies)" hint="reads full 1/N posts">
                    <NumberInput
                      value={sources.maxThreadExpansionsPerRun}
                      min={0}
                      max={500}
                      onChange={(v) => {
                        setSources({ ...sources, maxThreadExpansionsPerRun: v ?? 60 });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Stop After N Good Jobs" hint="blank = no limit">
                    <NumberInput
                      value={sources.maxAcceptedPerSource}
                      min={0}
                      max={2000}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setSources({ ...sources, maxAcceptedPerSource: v });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Max Posts Checked / Feed" hint="blank = no limit">
                    <NumberInput
                      value={sources.maxPostsPerSource}
                      min={0}
                      max={5000}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setSources({ ...sources, maxPostsPerSource: v });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Stop If Feed Goes Cold" hint="irrelevant posts in a row">
                    <NumberInput
                      value={sources.maxPostsSinceLastAccepted}
                      min={0}
                      max={2000}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setSources({ ...sources, maxPostsSinceLastAccepted: v });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Stop After Old Posts" hint="too-old posts in a row">
                    <NumberInput
                      value={sources.maxConsecutiveOldPosts}
                      min={0}
                      max={500}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setSources({ ...sources, maxConsecutiveOldPosts: v });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Stop After Saved Posts" hint="already-seen in a row">
                    <NumberInput
                      value={sources.maxConsecutiveExistingPosts}
                      min={0}
                      max={500}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setSources({ ...sources, maxConsecutiveExistingPosts: v });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Hide Duplicate Reposts" hint="days window (0 = off)">
                    <NumberInput
                      value={sources.dedupeWindowDays}
                      min={0}
                      max={365}
                      onChange={(v) => {
                        setSources({ ...sources, dedupeWindowDays: v ?? 14 });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                </div>
              </div>

              <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Browsing Speed &amp; Safety Pauses
                  </div>
                  <span className="text-[10px] text-slate-500">
                    In milliseconds (1000 = 1 second). Slower pauses help avoid rate limits.
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-3">
                  <Field label="Min Pause" hint={fmtSeconds(sources.pacing.minDelayMs)}>
                    <NumberInput
                      value={sources.pacing.minDelayMs}
                      min={0}
                      max={60000}
                      step={100}
                      onChange={(v) => {
                        setSources({
                          ...sources,
                          pacing: { ...sources.pacing, minDelayMs: v ?? 1800 },
                        });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Max Pause" hint={fmtSeconds(sources.pacing.maxDelayMs)}>
                    <NumberInput
                      value={sources.pacing.maxDelayMs}
                      min={0}
                      max={120000}
                      step={100}
                      onChange={(v) => {
                        setSources({
                          ...sources,
                          pacing: { ...sources.pacing, maxDelayMs: v ?? 4200 },
                        });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Wait After Scroll" hint={fmtSeconds(sources.pacing.scrollWaitMs)}>
                    <NumberInput
                      value={sources.pacing.scrollWaitMs}
                      min={0}
                      max={60000}
                      step={100}
                      onChange={(v) => {
                        setSources({
                          ...sources,
                          pacing: { ...sources.pacing, scrollWaitMs: v ?? 2200 },
                        });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                  <Field label="Pause Between Feeds" hint={fmtSeconds(sources.pacing.betweenSourcesMs)}>
                    <NumberInput
                      value={sources.pacing.betweenSourcesMs}
                      min={0}
                      max={120000}
                      step={200}
                      onChange={(v) => {
                        setSources({
                          ...sources,
                          pacing: { ...sources.pacing, betweenSourcesMs: v ?? 4000 },
                        });
                        markDirty('scraper');
                      }}
                    />
                  </Field>
                </div>
              </div>

              <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Search Feeds ({sources.sources.length})
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Check the box on the left to enable a search. &quot;Recent only&quot; skips older posts automatically.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={addSource}
                    className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-950 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Feed
                  </button>
                </div>
                <div className="grid grid-cols-[auto_150px_90px_1fr_1fr_auto_auto] gap-2 px-2.5 text-[10px] text-slate-500">
                  <span className="w-3.5">On</span>
                  <span>Short ID</span>
                  <span>Kind</span>
                  <span>Name</span>
                  <span>Search text or hashtag</span>
                  <span>Recent only</span>
                  <span className="w-5" />
                </div>
                <div className="space-y-2">
                  {sources.sources.map((src, idx) => (
                    <div
                      key={sourceRowIds[idx] ?? `src-${idx}`}
                      className="rounded border border-slate-800 bg-slate-950 p-2.5 space-y-2 text-xs"
                    >
                      <div className="grid grid-cols-[auto_150px_90px_1fr_1fr_auto_auto] gap-2 items-center">
                        <input
                          type="checkbox"
                          checked={src.enabled}
                          onChange={(e) => updateSource(idx, { enabled: e.target.checked })}
                          className="accent-sky-500 cursor-pointer"
                          title="Turn this feed on or off"
                        />
                        <input
                          type="text"
                          value={src.id}
                          onChange={(e) => updateSource(idx, { id: e.target.value })}
                          placeholder="short-id"
                          className={`${INPUT_CLS} font-mono text-[11px]`}
                        />
                        <select
                          value={src.type}
                          onChange={(e) =>
                            updateSource(idx, { type: e.target.value === 'tag' ? 'tag' : 'search' })
                          }
                          className={INPUT_CLS}
                        >
                          <option value="search">Search</option>
                          <option value="tag">Hashtag</option>
                        </select>
                        <input
                          type="text"
                          value={src.label}
                          onChange={(e) => updateSource(idx, { label: e.target.value })}
                          placeholder="Display name"
                          className={INPUT_CLS}
                        />
                        <input
                          type="text"
                          value={src.query}
                          onChange={(e) => updateSource(idx, { query: e.target.value })}
                          placeholder="e.g. hiring developer"
                          className={INPUT_CLS}
                        />
                        <label
                          title="Limit search to posts newer than your cutoff date"
                          className="flex items-center gap-1 text-[10px] text-slate-400 whitespace-nowrap cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(src.useAfterDate)}
                            onChange={(e) => updateSource(idx, { useAfterDate: e.target.checked })}
                            className="accent-emerald-500"
                          />
                          Recent
                        </label>
                        <button
                          type="button"
                          onClick={() => removeSource(idx)}
                          className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                          title="Remove feed"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {src.type === 'tag' && (
                        <div className="pl-6 flex items-center gap-2">
                          <span className="text-[10px] text-slate-500 whitespace-nowrap">
                            Threads tag ID (optional — only if copied from a Threads tag URL):
                          </span>
                          <input
                            type="text"
                            value={src.tagId ?? ''}
                            onChange={(e) => updateSource(idx, { tagId: e.target.value })}
                            placeholder="Optional number"
                            className={`${INPUT_CLS} max-w-[180px] font-mono text-[11px] py-1`}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <SectionActionBar
                dirty={dirty.scraper}
                saving={saving.scraper}
                onSave={() => void handleSaveSources()}
                onReset={() => {
                  setSources(structuredClone(data.defaults.sources));
                  markDirty('scraper');
                  onNotify('Loaded sources.example.json defaults. Click Save Section to apply.');
                }}
              />
            </div>
          )}

          {/* SECTION 2: ACCOUNT DISCOVERY */}
          {section === 'accounts' && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">Hiring Accounts</h2>
                  <p className="text-xs text-slate-400">
                    Set limits for checking your saved job-posting accounts and rules for suggesting new ones.
                  </p>
                </div>
                <div className="rounded border border-slate-800 bg-slate-900 px-3 py-1.5 text-[11px] text-slate-300 shrink-0 tabular-nums">
                  Saved accounts: <strong className="text-violet-300">{data.enabledAccountCount}</strong> / {data.curatedAccountCount} turned on
                </div>
              </div>

              <ErrorBox errors={errors.accounts} />

              <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Limits per Account
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Days to Look Back" hint="e.g. 30 = past month">
                    <NumberInput
                      value={accounts.lookbackDays}
                      min={1}
                      max={365}
                      onChange={(v) => {
                        setAccounts({ ...accounts, lookbackDays: v ?? 30 });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field label="Scroll Limit / Account" hint="more = deeper, slower">
                    <NumberInput
                      value={accounts.maxScrollsPerAccount}
                      min={1}
                      max={500}
                      onChange={(v) => {
                        setAccounts({ ...accounts, maxScrollsPerAccount: v ?? 40 });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field label="Stop After N Good Jobs" hint="blank = no limit">
                    <NumberInput
                      value={accounts.maxAcceptedPerAccount}
                      min={0}
                      max={5000}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setAccounts({ ...accounts, maxAcceptedPerAccount: v });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field label="Max Main Posts Checked" hint="blank = no limit">
                    <NumberInput
                      value={accounts.maxRootPostsPerAccount}
                      min={0}
                      max={5000}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setAccounts({ ...accounts, maxRootPostsPerAccount: v });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field label="Stop After Old Posts" hint="too-old posts in a row">
                    <NumberInput
                      value={accounts.maxConsecutiveOldPosts}
                      min={0}
                      max={500}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setAccounts({ ...accounts, maxConsecutiveOldPosts: v });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field label="Stop After Saved Posts" hint="already-seen in a row">
                    <NumberInput
                      value={accounts.maxConsecutiveExistingPosts}
                      min={0}
                      max={500}
                      allowBlank
                      placeholder="No limit"
                      onChange={(v) => {
                        setAccounts({ ...accounts, maxConsecutiveExistingPosts: v });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                </div>
              </div>

              <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-4">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    When to Suggest a New Account
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Used when you click &quot;Find Accounts&quot; to spot active recruiters or job boards.
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-3">
                  <Field label="Min Followers" hint="skip tiny accounts">
                    <NumberInput
                      value={accounts.discovery.minFollowers}
                      min={0}
                      max={100000000}
                      step={500}
                      onChange={(v) => {
                        setAccounts({
                          ...accounts,
                          discovery: { ...accounts.discovery, minFollowers: v ?? 0 },
                        });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field
                    label="Job Post Share"
                    hint={`${Math.round((accounts.discovery.minJobPostRatio ?? 0) * 100)}% of posts`}
                  >
                    <NumberInput
                      value={accounts.discovery.minJobPostRatio}
                      min={0}
                      max={1}
                      step={0.05}
                      onChange={(v) => {
                        setAccounts({
                          ...accounts,
                          discovery: { ...accounts.discovery, minJobPostRatio: v ?? 0.6 },
                        });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field label="Min Posts Checked" hint="before deciding">
                    <NumberInput
                      value={accounts.discovery.minSampledPosts}
                      min={1}
                      max={50}
                      onChange={(v) => {
                        setAccounts({
                          ...accounts,
                          discovery: { ...accounts.discovery, minSampledPosts: v ?? 3 },
                        });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field label="Max Posts Checked" hint="per account">
                    <NumberInput
                      value={accounts.discovery.maxSamplePosts}
                      min={1}
                      max={100}
                      onChange={(v) => {
                        setAccounts({
                          ...accounts,
                          discovery: { ...accounts.discovery, maxSamplePosts: v ?? 8 },
                        });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                  <Field label="Accounts per Run" hint="max to review">
                    <NumberInput
                      value={accounts.discovery.maxCandidatesPerRun}
                      min={1}
                      max={200}
                      onChange={(v) => {
                        setAccounts({
                          ...accounts,
                          discovery: { ...accounts.discovery, maxCandidatesPerRun: v ?? 25 },
                        });
                        markDirty('accounts');
                      }}
                    />
                  </Field>
                </div>

                <Field
                  label="Search Terms to Find Accounts"
                  hint="Phrases searched on Threads to discover job-posting accounts"
                >
                  <TagListEditor
                    values={accounts.discovery.queries}
                    onChange={(next) => {
                      setAccounts({
                        ...accounts,
                        discovery: { ...accounts.discovery, queries: next },
                      });
                      markDirty('accounts');
                    }}
                    placeholder="Add search phrase (e.g. loker IT)..."
                  />
                </Field>

                <Field
                  label="Words to Look For in Bio"
                  hint="Accounts with these words in their bio look like recruiters or job boards"
                >
                  <TagListEditor
                    values={accounts.discovery.hiringBioKeywords}
                    onChange={(next) => {
                      setAccounts({
                        ...accounts,
                        discovery: { ...accounts.discovery, hiringBioKeywords: next },
                      });
                      markDirty('accounts');
                    }}
                    placeholder="Add bio word (e.g. hiring, loker)..."
                  />
                </Field>
              </div>

              <SectionActionBar
                dirty={dirty.accounts}
                saving={saving.accounts}
                onSave={() => void handleSaveAccounts()}
                onReset={() => {
                  setAccounts(structuredClone(data.defaults.accounts));
                  markDirty('accounts');
                  onNotify('Loaded accounts.example.json defaults. Click Save Section to apply.');
                }}
              />
            </div>
          )}

          {/* SECTION 3: DM & EMAIL DRAFTS */}
          {section === 'dm' && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">DM &amp; Email Drafts</h2>
                  <p className="text-xs text-slate-400">
                    Your contact links, bilingual bio lines, fact sheet, angle highlights, and draft preferences (<code className="text-slate-300">config/dm-profile.local.json</code>).
                  </p>
                </div>
                {!data.isLocalDmProfile && (
                  <span className="px-2 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-[11px] text-amber-300">
                    Using example template — save to create local profile
                  </span>
                )}
              </div>

              <ErrorBox errors={errors.dm} />

              <div className="grid grid-cols-[1.25fr_1fr] gap-4 items-start">
                <div className="space-y-4">
                  {/* Contact & Links */}
                  <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Your Details &amp; Links
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Full Name">
                        <input
                          type="text"
                          value={dmProfile.fullName}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, fullName: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Email">
                        <input
                          type="email"
                          value={dmProfile.email}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, email: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="LinkedIn URL">
                        <input
                          type="url"
                          value={dmProfile.linkedinUrl}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, linkedinUrl: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="GitHub URL">
                        <input
                          type="url"
                          value={dmProfile.githubUrl}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, githubUrl: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="CV URL">
                        <input
                          type="url"
                          value={dmProfile.cvUrl}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, cvUrl: e.target.value });
                            markDirty('dm');
                          }}
                          placeholder="https://drive.google.com/..."
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Portfolio URL" hint="optional">
                        <input
                          type="url"
                          value={dmProfile.portfolioUrl}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, portfolioUrl: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Short Role Title" hint="e.g. Backend Developer">
                        <input
                          type="text"
                          value={dmProfile.headline}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, headline: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Main Tools / Stack" hint="shown first in your intro">
                        <input
                          type="text"
                          value={dmProfile.primaryStack ?? ''}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, primaryStack: e.target.value });
                            markDirty('dm');
                          }}
                          placeholder="e.g. TypeScript & Node.js"
                          className={INPUT_CLS}
                        />
                      </Field>
                    </div>
                  </div>

                  {/* Bio lines EN/ID */}
                  <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Bio Lines (English &amp; Bahasa Indonesia)
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Location (EN)">
                        <input
                          type="text"
                          value={dmProfile.locationLabel ?? ''}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, locationLabel: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Location (ID)">
                        <input
                          type="text"
                          value={dmProfile.locationLabelId ?? ''}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, locationLabelId: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Education Line (EN)">
                        <input
                          type="text"
                          value={dmProfile.educationLine ?? ''}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, educationLine: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Education Line (ID)">
                        <input
                          type="text"
                          value={dmProfile.educationLineId ?? ''}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, educationLineId: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Experience Summary (EN)">
                        <input
                          type="text"
                          value={dmProfile.experienceSummary ?? ''}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, experienceSummary: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Experience Summary (ID)">
                        <input
                          type="text"
                          value={dmProfile.experienceSummaryId ?? ''}
                          onChange={(e) => {
                            setDmProfile({ ...dmProfile, experienceSummaryId: e.target.value });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        />
                      </Field>
                    </div>
                  </div>

                  {/* Draft Preferences */}
                  <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Draft Preferences &amp; Templates
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                      <Field label="Default Language">
                        <select
                          value={dmProfile.draftPreferences?.defaultLanguage ?? 'auto'}
                          onChange={(e) => {
                            setDmProfile({
                              ...dmProfile,
                              draftPreferences: {
                                ...dmProfile.draftPreferences,
                                defaultLanguage: e.target.value as DraftDefaultLanguage,
                              },
                            });
                            markDirty('dm');
                          }}
                          className={INPUT_CLS}
                        >
                          <option value="auto">Auto-detect from post</option>
                          <option value="id">Bahasa Indonesia (ID)</option>
                          <option value="en">English (EN)</option>
                        </select>
                      </Field>
                      <Field label="DM Length (max words)" hint="guide for AI drafts">
                        <NumberInput
                          value={dmProfile.draftPreferences?.dmMaxWords ?? 180}
                          min={40}
                          max={600}
                          onChange={(v) => {
                            setDmProfile({
                              ...dmProfile,
                              draftPreferences: {
                                ...dmProfile.draftPreferences,
                                dmMaxWords: v ?? 180,
                              },
                            });
                            markDirty('dm');
                          }}
                        />
                      </Field>
                      <Field label="Email Length (max words)" hint="guide for AI drafts">
                        <NumberInput
                          value={dmProfile.draftPreferences?.emailMaxWords ?? 260}
                          min={60}
                          max={800}
                          onChange={(v) => {
                            setDmProfile({
                              ...dmProfile,
                              draftPreferences: {
                                ...dmProfile.draftPreferences,
                                emailMaxWords: v ?? 260,
                              },
                            });
                            markDirty('dm');
                          }}
                        />
                      </Field>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Email Subject Template (ID)" hint="{role}, {fullName}">
                        <input
                          type="text"
                          value={dmProfile.draftPreferences?.emailSubjectTemplateId ?? ''}
                          onChange={(e) => {
                            setDmProfile({
                              ...dmProfile,
                              draftPreferences: {
                                ...dmProfile.draftPreferences,
                                emailSubjectTemplateId: e.target.value,
                              },
                            });
                            markDirty('dm');
                          }}
                          placeholder="Lamaran {role} - {fullName}"
                          className={INPUT_CLS}
                        />
                      </Field>
                      <Field label="Email Subject Template (EN)" hint="{role}, {fullName}">
                        <input
                          type="text"
                          value={dmProfile.draftPreferences?.emailSubjectTemplateEn ?? ''}
                          onChange={(e) => {
                            setDmProfile({
                              ...dmProfile,
                              draftPreferences: {
                                ...dmProfile.draftPreferences,
                                emailSubjectTemplateEn: e.target.value,
                              },
                            });
                            markDirty('dm');
                          }}
                          placeholder="Application: {role} - {fullName}"
                          className={INPUT_CLS}
                        />
                      </Field>
                    </div>
                    <Field label="Custom Writing Style Notes" hint="optional — e.g. keep it friendly & brief">
                      <textarea
                        rows={2}
                        value={dmProfile.draftPreferences?.customToneNotes ?? ''}
                        onChange={(e) => {
                          setDmProfile({
                            ...dmProfile,
                            draftPreferences: {
                              ...dmProfile.draftPreferences,
                              customToneNotes: e.target.value,
                            },
                          });
                          markDirty('dm');
                        }}
                        placeholder="e.g. Keep it warm and concise; mention open-source work only when relevant."
                        className={INPUT_CLS}
                      />
                    </Field>
                  </div>

                  {/* Verified Fact Sheet */}
                  <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-2">
                    <Field
                      label="Your Background Notes (for AI Drafts)"
                      hint="AI only uses facts written here — it won't make things up"
                    >
                      <textarea
                        rows={6}
                        value={dmProfile.cvFactSheet ?? ''}
                        onChange={(e) => {
                          setDmProfile({ ...dmProfile, cvFactSheet: e.target.value });
                          markDirty('dm');
                        }}
                        className={`${INPUT_CLS} font-mono text-[11px] leading-relaxed`}
                      />
                    </Field>
                  </div>

                  {/* Angle Highlights */}
                  <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Extra Highlight Sentences (Optional)
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Automatically included when a job post mentions that topic.
                      </div>
                    </div>
                    {ANGLE_KEYS.map(({ key, label }) => (
                      <div key={key} className="space-y-1.5 border-t border-slate-800/80 pt-2.5 first:border-t-0 first:pt-0">
                        <div className="text-[11px] font-medium text-sky-300">{label}</div>
                        <div className="grid grid-cols-2 gap-2">
                          <textarea
                            rows={2}
                            value={dmProfile.angleHighlights?.[key]?.en ?? ''}
                            onChange={(e) => updateAngle(key, 'en', e.target.value)}
                            placeholder="English highlight sentence..."
                            className={INPUT_CLS}
                          />
                          <textarea
                            rows={2}
                            value={dmProfile.angleHighlights?.[key]?.id ?? ''}
                            onChange={(e) => updateAngle(key, 'id', e.target.value)}
                            placeholder="Bahasa Indonesia highlight sentence..."
                            className={INPUT_CLS}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right Sticky Live Preview Pane */}
                <div className="sticky top-0 rounded border border-slate-800 bg-slate-900 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                      Live Draft Preview
                    </div>
                    <div className="flex items-center rounded border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreviewKind('dm')}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          previewKind === 'dm' ? 'bg-sky-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        DM
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewKind('email')}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          previewKind === 'email' ? 'bg-sky-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        Email
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-[1fr_90px] gap-2">
                    <select
                      value={previewLeadId ?? ''}
                      onChange={(e) =>
                        setPreviewLeadId(e.target.value ? Number(e.target.value) : null)
                      }
                      className={INPUT_CLS}
                    >
                      <option value="">Built-in Sample Lead</option>
                      {data.sampleLeads.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={previewLang ?? ''}
                      onChange={(e) =>
                        setPreviewLang(
                          e.target.value === 'id' || e.target.value === 'en'
                            ? e.target.value
                            : undefined
                        )
                      }
                      className={INPUT_CLS}
                    >
                      <option value="">Default</option>
                      <option value="en">EN</option>
                      <option value="id">ID</option>
                    </select>
                  </div>

                  <ErrorBox errors={previewErrors} />

                  {previewResult && (
                    <div className="space-y-2 text-[11px]">
                      {previewKind === 'email' && (
                        <div className="rounded border border-slate-800 bg-slate-950 px-2.5 py-1.5">
                          <span className="text-slate-500">Subject: </span>
                          <span className="text-slate-100 font-medium">
                            {previewResult.email.subject}
                          </span>
                        </div>
                      )}
                      <div className="rounded border border-slate-800 bg-slate-950 p-3 whitespace-pre-wrap text-slate-200 leading-relaxed max-h-72 overflow-y-auto">
                        {previewLoading ? (
                          <span className="text-slate-500 flex items-center gap-1.5">
                            <Loader2 className="w-3 h-3 animate-spin" /> Updating preview...
                          </span>
                        ) : previewKind === 'email' ? (
                          previewResult.email.body
                        ) : (
                          previewResult.dm.draft
                        )}
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span>
                          Role: <strong className="text-slate-300">{previewKind === 'email' ? previewResult.email.role : previewResult.dm.role}</strong> · Lang: <strong className="text-slate-300">{(previewKind === 'email' ? previewResult.email.language : previewResult.dm.language).toUpperCase()}</strong>
                        </span>
                        <button
                          type="button"
                          disabled={previewLlmLoading}
                          onClick={() => void runPreview({ useLlm: true })}
                          title="Uses currently saved LLM & Runtime settings (.env)"
                          className="flex items-center gap-1 px-2 py-1 rounded border border-violet-500/40 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20 disabled:opacity-50 cursor-pointer"
                        >
                          {previewLlmLoading ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3" />
                          )}
                          Test with LLM
                        </button>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        LLM preview uses your saved provider in LLM &amp; Runtime.
                      </div>

                      {previewResult.llmText && (
                        <div className="space-y-1 pt-2 border-t border-slate-800">
                          <div className="text-[10px] font-semibold text-violet-300">
                            LLM Output ({previewResult.llmModel ?? 'active provider'})
                          </div>
                          <div className="rounded border border-violet-500/30 bg-violet-950/20 p-3 whitespace-pre-wrap text-slate-100 leading-relaxed max-h-60 overflow-y-auto">
                            {previewResult.llmText}
                          </div>
                        </div>
                      )}
                      {previewResult.llmError && (
                        <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[10px] text-amber-200">
                          LLM note: {previewResult.llmError}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <SectionActionBar
                dirty={dirty.dm}
                saving={saving.dm}
                onSave={() => void handleSaveDm()}
                onReset={() => {
                  setDmProfile(structuredClone(data.defaults.dmProfile));
                  markDirty('dm');
                  onNotify('Loaded dm-profile.example.json defaults. Click Save Section to apply.');
                }}
              />
            </div>
          )}

          {/* SECTION 4: CV PROFILE & SCORING */}
          {section === 'scoring' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">CV Profile &amp; Scoring</h2>
                <p className="text-xs text-slate-400">
                  Tune location matching, skills, thresholds, and weights (<code className="text-slate-300">config/profile.json</code> &amp; <code className="text-slate-300">config/scoring.json</code>).
                </p>
              </div>

              <ErrorBox errors={errors.scoring} />

              {/* Location & Background */}
              <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Profile &amp; Location
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Home City">
                    <input
                      type="text"
                      value={profile.location.homeCity}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          location: { ...profile.location, homeCity: e.target.value },
                        });
                        markDirty('scoring');
                      }}
                      className={INPUT_CLS}
                    />
                  </Field>
                  <Field label="Years Experience (approx)">
                    <NumberInput
                      value={profile.experience.yearsApproximate}
                      min={0}
                      max={60}
                      step={0.5}
                      onChange={(v) => {
                        setProfile({
                          ...profile,
                          experience: { ...profile.experience, yearsApproximate: v ?? 0 },
                        });
                        markDirty('scoring');
                      }}
                    />
                  </Field>
                  <Field label="Experience Summary">
                    <input
                      type="text"
                      value={profile.experience.summary}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          experience: { ...profile.experience, summary: e.target.value },
                        });
                        markDirty('scoring');
                      }}
                      className={INPUT_CLS}
                    />
                  </Field>
                  <Field label="Degree">
                    <input
                      type="text"
                      value={profile.education.degree}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          education: { ...profile.education, degree: e.target.value },
                        });
                        markDirty('scoring');
                      }}
                      className={INPUT_CLS}
                    />
                  </Field>
                  <Field label="Education Status">
                    <input
                      type="text"
                      value={profile.education.status}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          education: { ...profile.education, status: e.target.value },
                        });
                        markDirty('scoring');
                      }}
                      className={INPUT_CLS}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="GPA">
                      <NumberInput
                        value={profile.education.gpa}
                        min={0}
                        max={profile.education.gpaScale}
                        step={0.01}
                        onChange={(v) => {
                          setProfile({
                            ...profile,
                            education: { ...profile.education, gpa: v ?? 0 },
                          });
                          markDirty('scoring');
                        }}
                      />
                    </Field>
                    <Field label="Scale">
                      <NumberInput
                        value={profile.education.gpaScale}
                        min={1}
                        max={10}
                        step={0.1}
                        onChange={(v) => {
                          setProfile({
                            ...profile,
                            education: { ...profile.education, gpaScale: v ?? 4 },
                          });
                          markDirty('scoring');
                        }}
                      />
                    </Field>
                  </div>
                  <Field label="Indonesian Level">
                    <input
                      type="text"
                      value={profile.languages.indonesian}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          languages: { ...profile.languages, indonesian: e.target.value },
                        });
                        markDirty('scoring');
                      }}
                      className={INPUT_CLS}
                    />
                  </Field>
                  <Field label="English Level">
                    <input
                      type="text"
                      value={profile.languages.english}
                      onChange={(e) => {
                        setProfile({
                          ...profile,
                          languages: { ...profile.languages, english: e.target.value },
                        });
                        markDirty('scoring');
                      }}
                      className={INPUT_CLS}
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Preferred Cities">
                    <TagListEditor
                      values={profile.location.preferredCities}
                      onChange={(next) => {
                        setProfile({
                          ...profile,
                          location: { ...profile.location, preferredCities: next },
                        });
                        markDirty('scoring');
                      }}
                      placeholder="Add preferred city..."
                    />
                  </Field>
                  <Field label="Domestic Cities">
                    <TagListEditor
                      values={profile.location.domesticCities}
                      onChange={(next) => {
                        setProfile({
                          ...profile,
                          location: { ...profile.location, domesticCities: next },
                        });
                        markDirty('scoring');
                      }}
                      placeholder="Add domestic city..."
                    />
                  </Field>
                </div>
              </div>

              {/* Skills Editors */}
              <div className="space-y-3">
                <div className="rounded border border-slate-800 bg-slate-900/70 p-3 space-y-1.5">
                  <Field
                    label="Test Skill Matching (optional)"
                    hint="Paste a sample job post to see matched skills highlight below"
                  >
                    <input
                      type="text"
                      value={skillSampleText}
                      onChange={(e) => setSkillSampleText(e.target.value)}
                      placeholder="e.g. Hiring Backend Dev: Node.js, TypeScript, PostgreSQL, Docker, AWS..."
                      className={INPUT_CLS}
                    />
                  </Field>
                </div>
                <SkillRulesEditor
                  title="Core Skills"
                  hint="Your main skills (worth the most points). Type plain words like typescript or node.js — use Advanced for custom rules."
                  rules={profile.skills.core}
                  sampleText={skillSampleText}
                  onChange={(next) => {
                    setProfile({ ...profile, skills: { ...profile.skills, core: next } });
                    markDirty('scoring');
                  }}
                />
                <SkillRulesEditor
                  title="Secondary Skills"
                  hint="Bonus skills you also know (worth moderate points)."
                  rules={profile.skills.secondary}
                  sampleText={skillSampleText}
                  onChange={(next) => {
                    setProfile({ ...profile, skills: { ...profile.skills, secondary: next } });
                    markDirty('scoring');
                  }}
                />
                <SkillRulesEditor
                  title="Watchlist / Gap Skills"
                  hint="Skills you want to spot on posts (does not change your score)."
                  rules={profile.skills.watchlistGaps}
                  sampleText={skillSampleText}
                  onChange={(next) => {
                    setProfile({ ...profile, skills: { ...profile.skills, watchlistGaps: next } });
                    markDirty('scoring');
                  }}
                />
              </div>

              {/* Thresholds & Weights */}
              <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Score Cutoffs
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Minimum Score to Keep a Job" hint="lower = more jobs shown">
                    <NumberInput
                      value={scoring.thresholds.minPassPinScore}
                      min={0}
                      max={100}
                      onChange={(v) => {
                        setScoring({
                          ...scoring,
                          thresholds: { ...scoring.thresholds, minPassPinScore: v ?? 45 },
                        });
                        markDirty('scoring');
                      }}
                    />
                  </Field>
                  <Field label="Top-Pick Score" hint="highlighted as high priority">
                    <NumberInput
                      value={scoring.thresholds.highPriorityPinScore}
                      min={0}
                      max={100}
                      onChange={(v) => {
                        setScoring({
                          ...scoring,
                          thresholds: { ...scoring.thresholds, highPriorityPinScore: v ?? 70 },
                        });
                        markDirty('scoring');
                      }}
                    />
                  </Field>
                  <Field
                    label="Target CV Match (guide only)"
                    hint="use the dashboard slider to filter"
                  >
                    <NumberInput
                      value={scoring.thresholds.minPassCvScore}
                      min={0}
                      max={100}
                      onChange={(v) => {
                        setScoring({
                          ...scoring,
                          thresholds: { ...scoring.thresholds, minPassCvScore: v ?? 25 },
                        });
                        markDirty('scoring');
                      }}
                    />
                  </Field>
                </div>

                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 pt-2 border-t border-slate-800">
                  How Jobs Are Ranked (Pin Score)
                </div>
                <div className="grid grid-cols-4 gap-3">
                  {(Object.keys(scoring.pinWeights) as Array<keyof ScoringConfig['pinWeights']>).map(
                    (k) => (
                      <Field
                        key={k}
                        label={PIN_WEIGHT_META[k]?.label ?? k}
                        hint={PIN_WEIGHT_META[k]?.hint}
                      >
                        <NumberInput
                          value={scoring.pinWeights[k]}
                          min={-100}
                          max={100}
                          onChange={(v) => {
                            setScoring({
                              ...scoring,
                              pinWeights: { ...scoring.pinWeights, [k]: v ?? 0 },
                            });
                            markDirty('scoring');
                          }}
                        />
                      </Field>
                    )
                  )}
                </div>

                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 pt-2 border-t border-slate-800">
                  How Well a Job Matches Your CV (CV Score)
                </div>
                <div className="grid grid-cols-4 gap-3">
                  {(Object.keys(scoring.cvWeights) as Array<keyof ScoringConfig['cvWeights']>).map(
                    (k) => (
                      <Field
                        key={k}
                        label={CV_WEIGHT_META[k]?.label ?? k}
                        hint={CV_WEIGHT_META[k]?.hint}
                      >
                        <NumberInput
                          value={scoring.cvWeights[k]}
                          min={-100}
                          max={100}
                          onChange={(v) => {
                            setScoring({
                              ...scoring,
                              cvWeights: { ...scoring.cvWeights, [k]: v ?? 0 },
                            });
                            markDirty('scoring');
                          }}
                        />
                      </Field>
                    )
                  )}
                </div>

                <div className="pt-2 border-t border-slate-800">
                  <Field
                    label="Preferred Tags"
                    hint="Auto-lowercased to match Threads tags reliably"
                  >
                    <TagListEditor
                      values={scoring.preferredTags}
                      normalize={(v) => v.toLowerCase()}
                      onChange={(next) => {
                        setScoring({ ...scoring, preferredTags: next });
                        markDirty('scoring');
                      }}
                      placeholder="Add tag (e.g. techthreads, lokerit)..."
                    />
                  </Field>
                </div>
              </div>

              {/* Collapsible Scoring Rules (Visual + optional JSON) */}
              <div className="rounded border border-slate-800 bg-slate-900/70 overflow-hidden">
                <div className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-800/40">
                  <button
                    type="button"
                    onClick={() => setAdvancedOpen((o) => !o)}
                    className="flex-1 flex items-center gap-1.5 text-left text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    {advancedOpen ? (
                      <ChevronDown className="w-4 h-4 text-sky-400" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    )}
                    Matching Rules (Roles, Exclusions, Intent &amp; Apply Channels)
                  </button>
                  {advancedOpen && (
                    <div className="flex items-center rounded border border-slate-700 bg-slate-950 p-0.5 text-[10px] shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (rulesMode === 'json') {
                            try {
                              const parsedRoles = JSON.parse(rolesJson) as ScoringConfig['roles'];
                              const parsedExcl = JSON.parse(exclusionsJson) as ScoringConfig['negativeHardExclusions'];
                              const parsedIntent = JSON.parse(intentJson) as ScoringConfig['hiringIntentPatterns'];
                              const parsedApply = JSON.parse(applyChannelsJson) as ScoringConfig['applyChannelPatterns'];
                              setScoring({
                                ...scoring,
                                roles: parsedRoles,
                                negativeHardExclusions: parsedExcl,
                                hiringIntentPatterns: parsedIntent,
                                applyChannelPatterns: parsedApply,
                              });
                              setErrors((e) => ({ ...e, scoring: [] }));
                            } catch (err) {
                              setErrors((e) => ({
                                ...e,
                                scoring: [`Cannot switch to Visual — fix JSON first: ${(err as Error).message}`],
                              }));
                              return;
                            }
                          }
                          setRulesMode('visual');
                        }}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          rulesMode === 'visual' ? 'bg-sky-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        Visual
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (rulesMode === 'visual') {
                            syncScoringAdvancedJson(scoring);
                          }
                          setRulesMode('json');
                        }}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          rulesMode === 'json' ? 'bg-sky-600 text-white' : 'text-slate-400'
                        }`}
                      >
                        JSON
                      </button>
                    </div>
                  )}
                </div>
                {advancedOpen && rulesMode === 'visual' && (
                  <div className="p-4 border-t border-slate-800 space-y-5">
                    <Field
                      label="Hiring Intent Keywords / Patterns"
                      hint="Post must match at least one to pass"
                    >
                      <PatternListEditor
                        patterns={scoring.hiringIntentPatterns}
                        placeholder="Add hiring phrase (e.g. we are hiring, loker it) & Enter..."
                        onChange={(next) => {
                          setScoring({ ...scoring, hiringIntentPatterns: next });
                          markDirty('scoring');
                        }}
                      />
                    </Field>

                    <div className="space-y-2 border-t border-slate-800 pt-4">
                      <div className="text-[11px] font-semibold text-slate-200">
                        How People Can Apply
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        {(['dm', 'form', 'email', 'ats'] as const).map((ch) => (
                          <Field key={ch} label={APPLY_CHANNEL_META[ch]}>
                            <PatternListEditor
                              patterns={scoring.applyChannelPatterns[ch]}
                              compact
                              placeholder="Add keyword or website..."
                              onChange={(next) => {
                                setScoring({
                                  ...scoring,
                                  applyChannelPatterns: {
                                    ...scoring.applyChannelPatterns,
                                    [ch]: next,
                                  },
                                });
                                markDirty('scoring');
                              }}
                            />
                          </Field>
                        ))}
                      </div>
                    </div>

                    <div className="border-t border-slate-800 pt-4">
                      <RoleRulesEditor
                        roles={scoring.roles}
                        onChange={(next) => {
                          setScoring({ ...scoring, roles: next });
                          markDirty('scoring');
                        }}
                      />
                    </div>

                    <div className="border-t border-slate-800 pt-4">
                      <ExclusionRulesEditor
                        rules={scoring.negativeHardExclusions}
                        onChange={(next) => {
                          setScoring({ ...scoring, negativeHardExclusions: next });
                          markDirty('scoring');
                        }}
                      />
                    </div>
                  </div>
                )}
                {advancedOpen && rulesMode === 'json' && (
                  <div className="p-4 border-t border-slate-800 space-y-3">
                    <Field label="roles[]">
                      <textarea
                        rows={7}
                        value={rolesJson}
                        onChange={(e) => {
                          setRolesJson(e.target.value);
                          markDirty('scoring');
                        }}
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />
                    </Field>
                    <Field label="negativeHardExclusions[]">
                      <textarea
                        rows={7}
                        value={exclusionsJson}
                        onChange={(e) => {
                          setExclusionsJson(e.target.value);
                          markDirty('scoring');
                        }}
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />
                    </Field>
                    <Field label="hiringIntentPatterns[]">
                      <textarea
                        rows={5}
                        value={intentJson}
                        onChange={(e) => {
                          setIntentJson(e.target.value);
                          markDirty('scoring');
                        }}
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />
                    </Field>
                    <Field label="applyChannelPatterns">
                      <textarea
                        rows={6}
                        value={applyChannelsJson}
                        onChange={(e) => {
                          setApplyChannelsJson(e.target.value);
                          markDirty('scoring');
                        }}
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />
                    </Field>
                  </div>
                )}
              </div>

              <SectionActionBar
                dirty={dirty.scoring}
                saving={saving.scoring}
                saveLabel="Save Profile & Scoring"
                onSave={() => void handleSaveProfileAndScoring()}
                onReset={() => {
                  setProfile(structuredClone(data.defaults.profile));
                  setScoring(structuredClone(data.defaults.scoring));
                  syncScoringAdvancedJson(data.defaults.scoring);
                  markDirty('scoring');
                  onNotify('Loaded profile/scoring example defaults. Click Save to apply.');
                }}
              />
            </div>
          )}

          {/* SECTION 5: LLM & RUNTIME */}
          {section === 'llm' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">AI &amp; Browser</h2>
                <p className="text-xs text-slate-400">
                  Choose which AI writes your message drafts and sorts jobs, and whether the browser window stays hidden while searching.
                </p>
              </div>

              <ErrorBox errors={errors.llm} />

              <div className="rounded border border-slate-800 bg-slate-900/70 p-4 space-y-4">
                <Field label="AI Service for Drafts & Job Sorting">
                  <select
                    value={envView.llmProvider}
                    onChange={(e) => {
                      setEnvView({
                        ...envView,
                        llmProvider: e.target.value === 'http' ? 'http' : 'opencode',
                      });
                      markDirty('llm');
                    }}
                    className={INPUT_CLS}
                  >
                    <option value="opencode">OpenCode (uses your local login)</option>
                    <option value="http">Custom AI Server / API (OpenAI-compatible)</option>
                  </select>
                </Field>

                <div
                  className={`rounded border p-3 space-y-2 transition-opacity ${
                    envView.llmProvider === 'opencode'
                      ? 'border-sky-500/40 bg-sky-500/5'
                      : 'border-slate-800 bg-slate-950/40 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-200">OpenCode Settings</span>
                    {envView.llmProvider === 'opencode' && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px]">
                        In use
                      </span>
                    )}
                  </div>
                  <Field label="Model Name" hint="leave default unless you want another model">
                    <input
                      type="text"
                      value={envView.opencodeModel}
                      onChange={(e) => {
                        setEnvView({ ...envView, opencodeModel: e.target.value });
                        markDirty('llm');
                      }}
                      className={`${INPUT_CLS} font-mono text-[11px]`}
                    />
                  </Field>
                </div>

                <div
                  className={`rounded border p-3 space-y-3 transition-opacity ${
                    envView.llmProvider === 'http' || envView.llmEnabled
                      ? 'border-sky-500/40 bg-sky-500/5'
                      : 'border-slate-800 bg-slate-950/40 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-200">Custom AI Server Settings</span>
                    {envView.llmProvider === 'http' ? (
                      <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px]">
                        In use (drafts &amp; sorting)
                      </span>
                    ) : envView.llmEnabled ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">
                        Used while searching
                      </span>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Server Address (URL)" hint="e.g. Ollama or OpenAI endpoint">
                      <input
                        type="url"
                        value={envView.llmApiUrl}
                        onChange={(e) => {
                          setEnvView({ ...envView, llmApiUrl: e.target.value });
                          markDirty('llm');
                        }}
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />
                    </Field>
                    <Field label="Model Name">
                      <input
                        type="text"
                        value={envView.llmModel}
                        onChange={(e) => {
                          setEnvView({ ...envView, llmModel: e.target.value });
                          markDirty('llm');
                        }}
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />
                    </Field>
                  </div>

                  <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
                    <Field
                      label="API Key"
                      hint={envView.hasApiKey ? 'Saved securely (hidden)' : 'Optional for local apps like Ollama'}
                    >
                      <input
                        type="password"
                        value={envApiKeyInput}
                        disabled={envClearApiKey}
                        onChange={(e) => {
                          setEnvApiKeyInput(e.target.value);
                          markDirty('llm');
                        }}
                        placeholder={
                          envClearApiKey
                            ? 'Will be removed when you save'
                            : envView.hasApiKey
                            ? '•••••••• (leave blank to keep current key)'
                            : 'Paste API key if your provider requires one...'
                        }
                        className={INPUT_CLS}
                      />
                    </Field>
                    {envView.hasApiKey && (
                      <label className="flex items-center gap-1.5 pb-1.5 text-[11px] text-rose-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={envClearApiKey}
                          onChange={(e) => {
                            setEnvClearApiKey(e.target.checked);
                            if (e.target.checked) setEnvApiKeyInput('');
                            markDirty('llm');
                          }}
                          className="accent-rose-500"
                        />
                        Remove key
                      </label>
                    )}
                  </div>
                </div>

                <div className="border-t border-slate-800 pt-3 flex flex-wrap items-center gap-6 text-xs">
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={envView.llmEnabled}
                      onChange={(e) => {
                        setEnvView({ ...envView, llmEnabled: e.target.checked });
                        markDirty('llm');
                      }}
                      className="accent-sky-500"
                    />
                    Also use Custom AI Server while scraping to extract extra details
                  </label>
                  <label className="flex items-center gap-2 text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={envView.threadsHeadless}
                      onChange={(e) => {
                        setEnvView({ ...envView, threadsHeadless: e.target.checked });
                        markDirty('llm');
                      }}
                      className="accent-sky-500"
                    />
                    Hide browser window while scraping (runs in background)
                  </label>
                </div>

                <div className="border-t border-slate-800 pt-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={testingLlm}
                    onClick={() => void handleTestLlm()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-violet-500/40 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20 disabled:opacity-50 cursor-pointer text-xs"
                  >
                    {testingLlm ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Zap className="w-3.5 h-3.5" />
                    )}
                    Test LLM Connection
                  </button>
                  {llmTestResult && (
                    <div
                      className={`text-[11px] px-2.5 py-1 rounded border ${
                        llmTestResult.ok
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                      }`}
                    >
                      {llmTestResult.ok
                        ? `OK (${llmTestResult.provider} · ${llmTestResult.model} · ${llmTestResult.latencyMs}ms): "${llmTestResult.sample}"`
                        : `Failed (${llmTestResult.provider} · ${llmTestResult.model}): ${llmTestResult.error}`}
                    </div>
                  )}
                </div>
              </div>

              <SectionActionBar
                dirty={dirty.llm}
                saving={saving.llm}
                saveLabel="Save LLM & Runtime"
                onSave={() => void handleSaveEnv()}
              />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
