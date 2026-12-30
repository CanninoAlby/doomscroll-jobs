import { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  Upload,
} from 'lucide-react';
import {
  completeOnboarding,
  parseCvText,
  triggerRescoreBatch,
  uploadCv,
} from '../api.ts';
import type {
  DraftDefaultLanguage,
  OnboardingProfilePayload,
  RoleFamily,
  SeniorityLevel,
  WorkMode,
} from '../types.ts';
import { extractCvTextInBrowser, isSupportedCvFile, MAX_CV_FILE_BYTES } from '../utils/cvExtract.ts';

export const ROLE_FAMILY_OPTIONS: Array<{ id: RoleFamily; label: string; hint: string }> = [
  { id: 'engineering', label: 'Software Engineering', hint: 'Web, backend, frontend, mobile, DevOps' },
  { id: 'data', label: 'Data & AI', hint: 'Analyst, engineer, BI, ML/AI' },
  { id: 'qa', label: 'QA & Testing', hint: 'Manual, automation, SDET' },
  { id: 'design', label: 'Design & Creative', hint: 'UI/UX, graphic, motion, video' },
  { id: 'product', label: 'Product & Project', hint: 'PM, PO, scrum, coordinator' },
  { id: 'marketing', label: 'Digital Marketing', hint: 'Ads, SEO, social, marketplace' },
  { id: 'content', label: 'Content & Writing', hint: 'Copywriter, editor, PR, tech writer' },
  { id: 'finance', label: 'Finance & Accounting', hint: 'Tax, audit, AP/AR, FP&A' },
  { id: 'admin_ops', label: 'Admin, Ops & Back-Office', hint: 'VA, admin, ops, data entry, legal' },
  { id: 'hr', label: 'HR & People', hint: 'Recruiter, HRBP, people ops' },
  { id: 'sales_bd', label: 'Sales & Business Dev', hint: 'AE, SDR, partnerships' },
  { id: 'support', label: 'Customer Support', hint: 'CS, success, chat/email support' },
];

interface OnboardingWizardProps {
  userEmail: string;
  userName: string;
  onComplete: () => Promise<void>;
}

function splitCsv(raw: string): string[] {
  return raw
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function OnboardingWizard({ userEmail, userName, onComplete }: OnboardingWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [busy, setBusy] = useState(false);
  const [scoringProgress, setScoringProgress] = useState<{ scored: number; remaining: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploadedName, setUploadedName] = useState<string | null>(null);

  const [roleFamilies, setRoleFamilies] = useState<RoleFamily[]>(['engineering']);
  const [targetRolesInput, setTargetRolesInput] = useState('');
  const [workModes, setWorkModes] = useState<WorkMode[]>(['Remote', 'Hybrid']);
  const [seniority, setSeniority] = useState<SeniorityLevel>('any');
  const [defaultLanguage, setDefaultLanguage] = useState<DraftDefaultLanguage>('auto');

  const [fullName, setFullName] = useState(userName);
  const [email, setEmail] = useState(userEmail);
  const [headline, setHeadline] = useState('');
  const [homeCity, setHomeCity] = useState('');
  const [experienceYears, setExperienceYears] = useState('1');
  const [experienceSummary, setExperienceSummary] = useState('');
  const [educationDegree, setEducationDegree] = useState('');
  const [educationStatus, setEducationStatus] = useState('Graduate');
  const [educationGpa, setEducationGpa] = useState('0');
  const [englishLevel, setEnglishLevel] = useState('Working proficiency');
  const [coreSkillsInput, setCoreSkillsInput] = useState('');
  const [secondarySkillsInput, setSecondarySkillsInput] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [cvUrl, setCvUrl] = useState('');
  const [cvFactSheet, setCvFactSheet] = useState('');

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    if (!isSupportedCvFile(file)) {
      setError('Only PDF and DOCX files are supported.');
      return;
    }
    if (file.size > MAX_CV_FILE_BYTES) {
      setError('CV file must be 5 MB or smaller.');
      return;
    }

    setBusy(true);
    try {
      const extractedText = await extractCvTextInBrowser(file);
      await uploadCv(file, extractedText);
      setUploadedName(file.name);

      const { draft } = await parseCvText(extractedText);
      if (draft.fullName) setFullName(draft.fullName);
      if (draft.email) setEmail(draft.email);
      if (draft.headline) setHeadline(draft.headline);
      if (draft.homeCity) setHomeCity(draft.homeCity);
      if (draft.experienceYears > 0) setExperienceYears(String(draft.experienceYears));
      if (draft.experienceSummary) setExperienceSummary(draft.experienceSummary);
      if (draft.educationDegree) setEducationDegree(draft.educationDegree);
      if (draft.educationStatus) setEducationStatus(draft.educationStatus);
      if (draft.educationGpa > 0) setEducationGpa(String(draft.educationGpa));
      if (draft.englishLevel) setEnglishLevel(draft.englishLevel);
      if (draft.roleFamilies.length > 0) setRoleFamilies(draft.roleFamilies);
      if (draft.targetRoles.length > 0) setTargetRolesInput(draft.targetRoles.join(', '));
      if (draft.coreSkills.length > 0) setCoreSkillsInput(draft.coreSkills.join(', '));
      if (draft.secondarySkills.length > 0) setSecondarySkillsInput(draft.secondarySkills.join(', '));
      if (draft.linkedinUrl) setLinkedinUrl(draft.linkedinUrl);
      if (draft.githubUrl) setGithubUrl(draft.githubUrl);
      if (draft.portfolioUrl) setPortfolioUrl(draft.portfolioUrl);
      if (draft.cvFactSheet) setCvFactSheet(draft.cvFactSheet);

      if (draft.usedAi) {
        setNotice('CV uploaded privately and pre-filled using AI. Please answer a few quick questions next.');
      } else {
        setNotice(draft.fallbackReason || 'CV uploaded privately. Please fill in or review your details below.');
      }
      setStep(2);
    } catch (err) {
      setError((err as Error).message || 'Could not process your CV file.');
    } finally {
      setBusy(false);
    }
  };

  const toggleRoleFamily = (id: RoleFamily) => {
    setRoleFamilies((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id]
    );
  };

  const toggleWorkMode = (mode: WorkMode) => {
    setWorkModes((prev) =>
      prev.includes(mode) ? (prev.length > 1 ? prev.filter((x) => x !== mode) : prev) : [...prev, mode]
    );
  };

  const handleFinish = async () => {
    setError(null);
    if (!fullName.trim()) {
      setError('Full name is required.');
      return;
    }
    if (roleFamilies.length === 0) {
      setError('Pick at least one job field.');
      return;
    }

    const payload: OnboardingProfilePayload = {
      roleFamilies,
      targetRoles: splitCsv(targetRolesInput),
      preferredWorkModes: workModes,
      seniority,
      defaultLanguage,
      homeCity: homeCity.trim(),
      preferredCities: homeCity.trim() ? [homeCity.trim()] : [],
      domesticCities: ['jakarta', 'bandung', 'surabaya', 'yogyakarta', 'bali', 'indonesia'],
      experienceYears: Math.max(0, Number.parseFloat(experienceYears) || 0),
      experienceSummary: experienceSummary.trim(),
      educationDegree: educationDegree.trim(),
      educationStatus: educationStatus.trim(),
      educationGpa: Math.max(0, Number.parseFloat(educationGpa) || 0),
      educationGpaScale: 4.0,
      indonesianLevel: 'Native',
      englishLevel: englishLevel.trim() || 'Working proficiency',
      coreSkills: splitCsv(coreSkillsInput),
      secondarySkills: splitCsv(secondarySkillsInput),
      fullName: fullName.trim(),
      email: email.trim(),
      headline: headline.trim(),
      linkedinUrl: linkedinUrl.trim(),
      githubUrl: githubUrl.trim(),
      portfolioUrl: portfolioUrl.trim(),
      cvUrl: cvUrl.trim(),
      cvFactSheet: cvFactSheet.trim(),
    };

    setBusy(true);
    try {
      await completeOnboarding(payload);
      // Bounded chunked scoring pass (capped loops so onboarding finishes quickly)
      let totalScored = 0;
      for (let i = 0; i < 6; i++) {
        const res = await triggerRescoreBatch(25);
        totalScored += res.scored;
        setScoringProgress({ scored: totalScored, remaining: res.remaining });
        if (res.remaining === 0 || res.scored === 0) break;
      }
      await onComplete();
    } catch (err) {
      setError((err as Error).message || 'Could not save your profile.');
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl border border-slate-800 bg-slate-900 rounded-lg p-6">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-5">
          <div>
            <h1 className="text-lg font-semibold text-slate-100">Set up your job profile</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Step {step} of 3 — {step === 1 ? 'Upload your CV' : step === 2 ? 'Job preferences' : 'Confirm extracted facts'}
            </p>
          </div>
          <div className="flex items-center gap-1.5" aria-label={`Step ${step} of 3`}>
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className={`h-1.5 w-8 rounded-full ${n <= step ? 'bg-sky-500' : 'bg-slate-800'}`}
              />
            ))}
          </div>
        </div>

        {notice && (
          <div className="mb-4 flex items-start gap-2 rounded-md border border-emerald-500/30 bg-emerald-950/40 px-3 py-2 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-4">
            <label className="block border border-dashed border-slate-700 hover:border-sky-500 rounded-lg bg-slate-950 p-8 text-center cursor-pointer transition-colors">
              <input
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="sr-only"
                disabled={busy}
                onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
              />
              {busy ? (
                <div className="flex flex-col items-center gap-2 text-slate-300">
                  <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
                  <span className="text-sm font-medium">Reading CV locally and extracting profile...</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <Upload className="w-7 h-7 text-slate-400" />
                  <span className="text-sm font-medium text-slate-100">
                    Click to upload your CV (PDF or DOCX, max 5 MB)
                  </span>
                  <span className="text-xs text-slate-400">
                    Text is extracted in your browser. Your original file is stored privately and only accessible by you.
                  </span>
                </div>
              )}
            </label>

            {uploadedName && (
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <FileText className="w-4 h-4 text-emerald-400" />
                <span>Uploaded: {uploadedName}</span>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-sm font-medium text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                Skip CV and fill manually
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-5">
            <div>
              <p className="text-xs font-medium text-slate-200 mb-2">
                1. Which computer-based job fields match you?
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ROLE_FAMILY_OPTIONS.map((opt) => {
                  const active = roleFamilies.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleRoleFamily(opt.id)}
                      className={`text-left rounded-md border px-3 py-2 transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                        active
                          ? 'border-sky-500 bg-sky-950/50 text-slate-100'
                          : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-medium">{opt.label}</div>
                      <div className="text-[11px] text-slate-400">{opt.hint}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block">
              <span className="text-xs font-medium text-slate-200">
                2. Specific target role titles (comma-separated)
              </span>
              <input
                type="text"
                value={targetRolesInput}
                onChange={(e) => setTargetRolesInput(e.target.value)}
                placeholder="e.g. Digital Marketing Specialist, SEO Analyst"
                className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <span className="text-xs font-medium text-slate-200 block mb-1.5">
                  3. Preferred work mode
                </span>
                <div className="flex gap-2">
                  {(['Remote', 'Hybrid', 'WFO'] as WorkMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleWorkMode(m)}
                      className={`px-3 py-1.5 rounded-md border text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-sky-400 ${
                        workModes.includes(m)
                          ? 'border-sky-500 bg-sky-950/60 text-slate-100'
                          : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block">
                <span className="text-xs font-medium text-slate-200">4. Your city / base</span>
                <input
                  type="text"
                  value={homeCity}
                  onChange={(e) => setHomeCity(e.target.value)}
                  placeholder="e.g. Jakarta, Bandung, Malang"
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block">
                <span className="text-xs font-medium text-slate-200">5. Seniority level</span>
                <select
                  value={seniority}
                  onChange={(e) => setSeniority(e.target.value as SeniorityLevel)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  <option value="any">Any level</option>
                  <option value="intern">Intern</option>
                  <option value="entry">Fresh grad / Entry</option>
                  <option value="mid">Mid-level</option>
                  <option value="senior">Senior</option>
                  <option value="lead">Lead / Manager</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-200">6. Default draft language</span>
                <select
                  value={defaultLanguage}
                  onChange={(e) => setDefaultLanguage(e.target.value as DraftDefaultLanguage)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                >
                  <option value="auto">Auto (match post language)</option>
                  <option value="id">Bahasa Indonesia</option>
                  <option value="en">English</option>
                </select>
              </label>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-sm text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 hover:bg-sky-500 px-4 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                Review facts <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <p className="text-xs text-slate-400">
              Confirm or edit these facts before saving. AI-generated application drafts stay strictly grounded in this summary.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Full name</span>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Contact email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-300">Headline</span>
                <input
                  type="text"
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                  placeholder="e.g. Digital Marketing & SEO Specialist"
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Years of experience</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="60"
                  value={experienceYears}
                  onChange={(e) => setExperienceYears(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Experience summary</span>
                <input
                  type="text"
                  value={experienceSummary}
                  onChange={(e) => setExperienceSummary(e.target.value)}
                  placeholder="e.g. 2 yrs performance ads & SEO"
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Education degree</span>
                <input
                  type="text"
                  value={educationDegree}
                  onChange={(e) => setEducationDegree(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">GPA (optional, 0 if omitted)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="4"
                  value={educationGpa}
                  onChange={(e) => setEducationGpa(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-300">Core skills & tools (comma-separated)</span>
                <input
                  type="text"
                  value={coreSkillsInput}
                  onChange={(e) => setCoreSkillsInput(e.target.value)}
                  placeholder="e.g. Excel, SQL, Meta Ads, Figma, TypeScript"
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-300">Secondary skills (optional)</span>
                <input
                  type="text"
                  value={secondarySkillsInput}
                  onChange={(e) => setSecondarySkillsInput(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">LinkedIn URL</span>
                <input
                  type="url"
                  value={linkedinUrl}
                  onChange={(e) => setLinkedinUrl(e.target.value)}
                  placeholder="https://linkedin.com/in/..."
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Portfolio / GitHub URL</span>
                <input
                  type="url"
                  value={portfolioUrl}
                  onChange={(e) => setPortfolioUrl(e.target.value)}
                  placeholder="https://..."
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Public CV link (optional, for DMs)</span>
                <input
                  type="url"
                  value={cvUrl}
                  onChange={(e) => setCvUrl(e.target.value)}
                  placeholder="https://drive.google.com/..."
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-300">English level</span>
                <input
                  type="text"
                  value={englishLevel}
                  onChange={(e) => setEnglishLevel(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-300">
                  Verified CV fact sheet (keeps AI drafts accurate; do not add phone numbers)
                </span>
                <textarea
                  rows={4}
                  value={cvFactSheet}
                  onChange={(e) => setCvFactSheet(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus-visible:outline-2 focus-visible:outline-sky-400"
                />
              </label>
            </div>

            {scoringProgress && busy && (
              <div className="text-xs text-sky-300 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Scoring job feed ({scoringProgress.scored} done, {scoringProgress.remaining} left)...
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-2 text-sm text-slate-200 focus-visible:outline-2 focus-visible:outline-sky-400"
              >
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleFinish()}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-emerald-400"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                Save & open job feed
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
