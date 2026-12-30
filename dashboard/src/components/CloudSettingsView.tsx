import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deleteAccount,
  deleteCv,
  fetchByokSettings,
  fetchCloudProfile,
  saveByokSettings,
  saveCloudProfile,
  signOut,
  triggerRescoreBatch,
  uploadCv,
} from '../api.ts';
import type {
  AiUsageSummary,
  ByokSettingsView,
  CvMetadata,
  DraftDefaultLanguage,
  OnboardingProfilePayload,
  RoleFamily,
  SeniorityLevel,
  WorkMode,
} from '../types.ts';
import { extractCvTextInBrowser, isSupportedCvFile, MAX_CV_FILE_BYTES } from '../utils/cvExtract.ts';
import { ROLE_FAMILY_OPTIONS } from './OnboardingWizard.tsx';

interface CloudSettingsViewProps {
  cv: CvMetadata | null;
  aiUsage: AiUsageSummary | null;
  onRefreshMe: () => Promise<void>;
  onProfileSaved: () => Promise<void>;
  onSignedOut: () => void;
  onNotify: (msg: string) => void;
}

function splitCsv(raw: string): string[] {
  return raw
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function CloudSettingsView({
  cv,
  aiUsage,
  onRefreshMe,
  onProfileSaved,
  onSignedOut,
  onNotify,
}: CloudSettingsViewProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<OnboardingProfilePayload | null>(null);
  const [targetRolesInput, setTargetRolesInput] = useState('');
  const [coreSkillsInput, setCoreSkillsInput] = useState('');
  const [secondarySkillsInput, setSecondarySkillsInput] = useState('');

  const [byok, setByok] = useState<ByokSettingsView>({
    byokEnabled: false,
    byokApiUrl: '',
    byokModel: '',
    hasApiKey: false,
    autoLlmDraft: false,
  });
  const [newApiKey, setNewApiKey] = useState('');
  const [usage, setUsage] = useState<AiUsageSummary | null>(aiUsage);
  const [cvBusy, setCvBusy] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [profRes, byokRes] = await Promise.all([fetchCloudProfile(), fetchByokSettings()]);
      if (profRes.onboardingPayload) {
        setProfile(profRes.onboardingPayload);
        setTargetRolesInput(profRes.onboardingPayload.targetRoles.join(', '));
        setCoreSkillsInput(profRes.onboardingPayload.coreSkills.join(', '));
        setSecondarySkillsInput(profRes.onboardingPayload.secondarySkills.join(', '));
      }
      setByok(byokRes.settings);
      setUsage(byokRes.aiUsage);
    } catch (err) {
      setError((err as Error).message || 'Could not load settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveProfile = async () => {
    if (!profile) return;
    setSaving(true);
    setError(null);
    try {
      const next: OnboardingProfilePayload = {
        ...profile,
        targetRoles: splitCsv(targetRolesInput),
        coreSkills: splitCsv(coreSkillsInput),
        secondarySkills: splitCsv(secondarySkillsInput),
      };
      await saveCloudProfile(next);
      let scored = 0;
      for (let i = 0; i < 6; i++) {
        const res = await triggerRescoreBatch(25);
        scored += res.scored;
        if (res.remaining === 0 || res.scored === 0) break;
      }
      onNotify(`Profile saved & rescored ${scored} posts.`);
      await onProfileSaved();
    } catch (err) {
      setError((err as Error).message || 'Could not save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleReplaceCv = async (file: File | null) => {
    if (!file) return;
    if (!isSupportedCvFile(file) || file.size > MAX_CV_FILE_BYTES) {
      setError('Upload a PDF or DOCX file up to 5 MB.');
      return;
    }
    setCvBusy(true);
    setError(null);
    try {
      const text = await extractCvTextInBrowser(file);
      await uploadCv(file, text);
      await onRefreshMe();
      onNotify('Private CV updated.');
    } catch (err) {
      setError((err as Error).message || 'Failed to upload CV.');
    } finally {
      setCvBusy(false);
    }
  };

  const handleDeleteCv = async () => {
    setCvBusy(true);
    setError(null);
    try {
      await deleteCv();
      await onRefreshMe();
      onNotify('Stored CV deleted. Your profile fields remain intact.');
    } catch (err) {
      setError((err as Error).message || 'Failed to delete CV.');
    } finally {
      setCvBusy(false);
    }
  };

  const handleSaveByok = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await saveByokSettings({
        byokEnabled: byok.byokEnabled,
        byokApiUrl: byok.byokApiUrl,
        byokModel: byok.byokModel,
        ...(newApiKey.trim() ? { byokApiKey: newApiKey.trim() } : {}),
        autoLlmDraft: byok.autoLlmDraft,
      });
      setByok(res.settings);
      setNewApiKey('');
      onNotify('AI settings saved.');
    } catch (err) {
      setError((err as Error).message || 'Failed to save AI settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    try {
      const res = await saveByokSettings({
        byokEnabled: false,
        byokApiUrl: byok.byokApiUrl,
        byokModel: byok.byokModel,
        clearApiKey: true,
        autoLlmDraft: byok.autoLlmDraft,
      });
      setByok(res.settings);
      setNewApiKey('');
      onNotify('Stored BYOK API key cleared.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAccount();
      onSignedOut();
    } catch (err) {
      setError((err as Error).message || 'Could not delete account.');
      setDeleting(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    onSignedOut();
  };

  if (loading) {
    return (
      <div className="p-8 text-sm text-slate-400 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading account settings...
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Account & Preferences</h2>
          <p className="text-xs text-slate-400">
            Manage your job-matching profile, private CV, AI quota, and account data.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <LogOut className="w-3.5 h-3.5" /> Sign out
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* Profile & role families */}
      {profile && (
        <section className="rounded-lg border border-slate-800 bg-slate-900 p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-100">Job Matching Profile</h3>
          <div>
            <span className="text-xs text-slate-400 block mb-2">Target role families</span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {ROLE_FAMILY_OPTIONS.map((opt) => {
                const active = profile.roleFamilies.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      setProfile((prev) =>
                        prev
                          ? {
                              ...prev,
                              roleFamilies: prev.roleFamilies.includes(opt.id)
                                ? prev.roleFamilies.length > 1
                                  ? prev.roleFamilies.filter((r) => r !== opt.id)
                                  : prev.roleFamilies
                                : [...prev.roleFamilies, opt.id],
                            }
                          : prev
                      )
                    }
                    className={`text-left rounded border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                      active
                        ? 'border-sky-500 bg-sky-950/60 text-slate-100'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs text-slate-300">Specific target roles</span>
              <input
                type="text"
                value={targetRolesInput}
                onChange={(e) => setTargetRolesInput(e.target.value)}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-300">Home city</span>
              <input
                type="text"
                value={profile.homeCity}
                onChange={(e) => setProfile({ ...profile, homeCity: e.target.value, preferredCities: e.target.value.trim() ? [e.target.value.trim()] : [] })}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs text-slate-300">Core skills (comma-separated)</span>
              <input
                type="text"
                value={coreSkillsInput}
                onChange={(e) => setCoreSkillsInput(e.target.value)}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs text-slate-300">Secondary skills</span>
              <input
                type="text"
                value={secondarySkillsInput}
                onChange={(e) => setSecondarySkillsInput(e.target.value)}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-300">Work modes</span>
              <div className="flex gap-1.5 mt-1">
                {(['Remote', 'Hybrid', 'WFO'] as WorkMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() =>
                      setProfile((prev) =>
                        prev
                          ? {
                              ...prev,
                              preferredWorkModes: prev.preferredWorkModes.includes(m)
                                ? prev.preferredWorkModes.length > 1
                                  ? prev.preferredWorkModes.filter((x) => x !== m)
                                  : prev.preferredWorkModes
                                : [...prev.preferredWorkModes, m],
                            }
                          : prev
                      )
                    }
                    className={`px-2.5 py-1 rounded border text-xs ${
                      profile.preferredWorkModes.includes(m)
                        ? 'border-sky-500 bg-sky-950/60 text-slate-100'
                        : 'border-slate-700 bg-slate-950 text-slate-400'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs text-slate-300">Seniority</span>
                <select
                  value={profile.seniority}
                  onChange={(e) => setProfile({ ...profile, seniority: e.target.value as SeniorityLevel })}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                >
                  <option value="any">Any</option>
                  <option value="intern">Intern</option>
                  <option value="entry">Entry</option>
                  <option value="mid">Mid</option>
                  <option value="senior">Senior</option>
                  <option value="lead">Lead</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs text-slate-300">Draft lang</span>
                <select
                  value={profile.defaultLanguage}
                  onChange={(e) => setProfile({ ...profile, defaultLanguage: e.target.value as DraftDefaultLanguage })}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
                >
                  <option value="auto">Auto</option>
                  <option value="id">ID</option>
                  <option value="en">EN</option>
                </select>
              </label>
            </div>
            <label className="block sm:col-span-2">
              <span className="text-xs text-slate-300">Public CV link (optional, inserted in drafts)</span>
              <input
                type="url"
                value={profile.cvUrl}
                onChange={(e) => setProfile({ ...profile, cvUrl: e.target.value })}
                placeholder="https://drive.google.com/..."
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs text-slate-300">Verified CV fact sheet</span>
              <textarea
                rows={4}
                value={profile.cvFactSheet}
                onChange={(e) => setProfile({ ...profile, cvFactSheet: e.target.value })}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProfile()}
              className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 hover:bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-sky-400"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Save & rescore feed
            </button>
          </div>
        </section>
      )}

      {/* Private CV storage */}
      <section className="rounded-lg border border-slate-800 bg-slate-900 p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-100">Private CV File</h3>
        {cv ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-800 bg-slate-950 p-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-100 truncate">{cv.filename}</div>
                <div className="text-[11px] text-slate-400">
                  {Math.round(cv.sizeBytes / 1024)} KB • Private (only accessible by you)
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <a
                href="/api/cv"
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs text-slate-200"
              >
                <Download className="w-3.5 h-3.5" /> Download
              </a>
              <button
                type="button"
                disabled={cvBusy}
                onClick={() => void handleDeleteCv()}
                className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-950/50 hover:bg-rose-900/60 px-2.5 py-1 text-xs text-rose-200"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete CV
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-400">No CV file stored privately on this account.</p>
        )}

        <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 cursor-pointer">
          <Upload className="w-3.5 h-3.5" />
          {cvBusy ? 'Uploading...' : cv ? 'Replace CV (PDF/DOCX)' : 'Upload CV (PDF/DOCX)'}
          <input
            type="file"
            accept=".pdf,.docx"
            className="sr-only"
            disabled={cvBusy}
            onChange={(e) => void handleReplaceCv(e.target.files?.[0] ?? null)}
          />
        </label>
      </section>

      {/* AI Quota & BYOK */}
      <section className="rounded-lg border border-slate-800 bg-slate-900 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
            <KeyRound className="w-4 h-4 text-sky-400" /> AI Drafting & Daily Quota
          </h3>
          {usage && (
            <span className="text-[11px] text-slate-400">
              CV Parse: {usage.cvParseUsed}/{usage.cvParseLimit} • Drafts: {usage.draftLlmUsed}/{usage.draftLlmLimit} today
            </span>
          )}
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={byok.byokEnabled}
            onChange={(e) => setByok({ ...byok, byokEnabled: e.target.checked })}
            className="rounded border-slate-600 bg-slate-950"
          />
          Use my own OpenAI-compatible API key (BYOK — bypasses platform daily limits)
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="text-xs text-slate-300">API URL</span>
            <input
              type="url"
              value={byok.byokApiUrl}
              onChange={(e) => setByok({ ...byok, byokApiUrl: e.target.value })}
              placeholder="https://api.openai.com/v1/chat/completions"
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-300">Model</span>
            <input
              type="text"
              value={byok.byokModel}
              onChange={(e) => setByok({ ...byok, byokModel: e.target.value })}
              placeholder="gpt-4o-mini"
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs text-slate-300">
              API Key {byok.hasApiKey ? '(stored encrypted — leave blank to keep)' : '(never shown after saving)'}
            </span>
            <input
              type="password"
              value={newApiKey}
              onChange={(e) => setNewApiKey(e.target.value)}
              placeholder={byok.hasApiKey ? '••••••••••••' : 'sk-...'}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
            />
          </label>
        </div>

        <div className="flex items-center justify-between gap-2">
          {byok.hasApiKey ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleClearKey()}
              className="text-xs text-rose-300 hover:text-rose-200"
            >
              Remove stored key
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveByok()}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-100"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Save AI settings
          </button>
        </div>
      </section>

      {/* Danger zone: account deletion */}
      <section className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-5 space-y-3">
        <h3 className="text-sm font-semibold text-rose-200">Delete Account</h3>
        <p className="text-xs text-slate-300">
          Permanently deletes your login, profile, saved notes, drafts, scores, AI usage counters, and private CV file. Shared job posts and other users are unaffected.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder='Type "DELETE" to confirm'
            className="rounded border border-rose-500/40 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
          />
          <button
            type="button"
            disabled={deleting || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
            onClick={() => void handleDeleteAccount()}
            className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-40 px-3 py-1.5 text-xs font-medium text-white"
          >
            {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            Permanently delete account
          </button>
        </div>
      </section>
    </div>
  );
}
