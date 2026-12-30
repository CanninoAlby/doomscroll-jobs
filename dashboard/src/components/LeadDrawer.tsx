import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  EyeOff,
  Image as ImageIcon,
  Info,
  Link2,
  Mail,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Pin,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  fetchDmDraftInfo,
  fetchLeadDetail,
  generateDmDraft,
  generateEmailDraft,
  prefillDmInBrowser,
  saveDmDraft,
  saveEmailDraft,
} from '../api.ts';
import type { DmLanguage, DmWarning, LeadRecord, LeadStatus, PerRoleCvFitItem } from '../types.ts';
import { parseThreadChrome } from '../utils/threadChrome.ts';
import { LinkedText } from './LinkedText.tsx';
import { ThreadMetaBadges } from './ThreadMetaBadges.tsx';

interface LeadDrawerProps {
  lead: LeadRecord | null;
  mode?: 'detail' | 'apply';
  cloudMode?: boolean;
  browserBusyReason: string | null;
  onClose: () => void;
  onUpdate: (id: number, status: LeadStatus, notes: string) => void;
  onLeadChanged: (lead: LeadRecord) => void;
  onOpenExternal: (lead: LeadRecord) => void;
  onExpandedChange?: (expanded: boolean) => void;
}

export function LeadDrawer({
  lead,
  mode = 'detail',
  cloudMode = false,
  browserBusyReason,
  onClose,
  onUpdate,
  onLeadChanged,
  onOpenExternal,
  onExpandedChange,
}: LeadDrawerProps) {
  const isApplyMode = mode === 'apply';
  const [notes, setNotes] = useState('');
  const [draft, setDraft] = useState('');
  const [language, setLanguage] = useState<DmLanguage>('en');
  const [selectedRole, setSelectedRole] = useState('');
  const [warnings, setWarnings] = useState<DmWarning[]>([]);
  const [dmBusy, setDmBusy] = useState(false);
  const [dmFeedback, setDmFeedback] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<string | null>(null);
  const [copiedEmailPart, setCopiedEmailPart] = useState<'subject' | 'body' | null>(null);
  const [copiedEmailAddr, setCopiedEmailAddr] = useState<string | null>(null);
  const [noteSaved, setNoteSaved] = useState(false);
  const [posterIndex, setPosterIndex] = useState<number | null>(null);
  const [posterZoom, setPosterZoom] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [perRoleScores, setPerRoleScores] = useState<PerRoleCvFitItem[]>([]);

  const toggleExpanded = () => setExpanded((prev) => !prev);

  useEffect(() => {
    onExpandedChange?.(Boolean(lead) && expanded);
  }, [lead, expanded, onExpandedChange]);
  const [autoLlm, setAutoLlm] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('thread-scrapper:auto-llm') === 'true';
    } catch {
      return false;
    }
  });

  const toggleAutoLlm = (next: boolean) => {
    setAutoLlm(next);
    try {
      window.localStorage.setItem('thread-scrapper:auto-llm', String(next));
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    setNotes(lead?.notes ?? '');
    setDraft(lead?.dmDraft ?? '');
    setLanguage(lead?.dmLanguage ?? 'en');
    setSelectedRole(lead?.dmSelectedRole ?? lead?.roles[0] ?? 'Developer / Software Engineer');
    setWarnings([]);
    setDmFeedback(null);
    setCopied(false);
    setEmailSubject(lead?.emailSubjectDraft ?? '');
    setEmailBody(lead?.emailBodyDraft ?? '');
    setEmailFeedback(null);
    setCopiedEmailPart(null);
    setCopiedEmailAddr(null);
    setNoteSaved(false);
    setPosterIndex(null);
    setPosterZoom(false);
    setExpanded(false);
    setShowBreakdown(false);
    setPerRoleScores([]);

    if (lead) {
      void fetchDmDraftInfo(lead.id)
        .then((info) => {
          setWarnings(info.warnings);
          if (info.language) setLanguage(info.language);
          if (info.role) setSelectedRole(info.role);
        })
        .catch(() => {});
      if (lead.roles.length >= 2) {
        void fetchLeadDetail(lead.id)
          .then((detail) => setPerRoleScores(detail.perRoleCvFit))
          .catch(() => {});
      }
    }
  }, [lead?.id]);

  useEffect(() => {
    if (posterIndex === null || !lead?.mediaUrls?.length) return;
    const total = lead.mediaUrls.length;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        setPosterIndex(null);
        setPosterZoom(false);
      } else if (e.key === 'ArrowRight' && total > 1) {
        setPosterIndex((i) => (i === null ? 0 : (i + 1) % total));
        setPosterZoom(false);
      } else if (e.key === 'ArrowLeft' && total > 1) {
        setPosterIndex((i) => (i === null ? 0 : (i - 1 + total) % total));
        setPosterZoom(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [posterIndex, lead?.mediaUrls?.length]);

  if (!lead) return null;

  const rootParsed = parseThreadChrome(lead.rawText, lead.author);
  const parsedReplies = lead.threadParts.map((part) => parseThreadChrome(part, lead.author));
  const showHeaderTopic =
    Boolean(rootParsed.headerTopic) &&
    rootParsed.headerTopic!.toLowerCase() !== (lead.tag ?? '').toLowerCase();
  const displayPartCount = Math.max(1 + lead.threadParts.length, rootParsed.threadLength ?? 0);

  const handleGenerate = async (langOverride?: DmLanguage, roleOverride?: string, useLlm = false) => {
    setDmBusy(true);
    setDmFeedback(useLlm ? 'Drafting via OpenCode free model...' : null);
    try {
      const res = await generateDmDraft(lead.id, {
        language: langOverride,
        role: roleOverride,
        useLlm,
      });
      setDraft(res.draft);
      setLanguage(res.language);
      setSelectedRole(res.role);
      setWarnings(res.warnings);
      setDmFeedback(
        res.usedLlm
          ? `Draft generated via ${res.llmModel ?? 'OpenCode'} & saved.`
          : res.llmError
          ? `Fallback to template (${res.llmError}).`
          : 'Draft generated & saved.'
      );
      onLeadChanged(res.lead);
    } catch (err) {
      setDmFeedback(`Failed: ${(err as Error).message}`);
    } finally {
      setDmBusy(false);
    }
  };

  const handleSaveDraft = async () => {
    setDmBusy(true);
    try {
      const res = await saveDmDraft(lead.id, { draft, language, role: selectedRole });
      setWarnings(res.warnings);
      setDmFeedback('Draft saved to SQLite.');
      onLeadChanged(res.lead);
    } catch (err) {
      setDmFeedback(`Save failed: ${(err as Error).message}`);
    } finally {
      setDmBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!draft.trim()) return;
    await navigator.clipboard.writeText(draft);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handlePrefill = async () => {
    if (!draft.trim()) {
      setDmFeedback('Generate or write a draft first.');
      return;
    }
    setDmBusy(true);
    setDmFeedback('Opening Chromium profile...');
    try {
      const res = await prefillDmInBrowser(lead.id, draft);
      setDmFeedback(res.message);
    } catch (err) {
      setDmFeedback(`Pre-fill failed: ${(err as Error).message}`);
    } finally {
      setDmBusy(false);
    }
  };

  const handleGenerateEmail = async (langOverride?: DmLanguage, useLlm = false) => {
    setEmailBusy(true);
    setEmailFeedback(useLlm ? 'Drafting email via OpenCode free model...' : null);
    try {
      const res = await generateEmailDraft(lead.id, {
        language: langOverride,
        role: selectedRole,
        useLlm,
      });
      setEmailSubject(res.subject);
      setEmailBody(res.body);
      setLanguage(res.language);
      setSelectedRole(res.role);
      setWarnings(res.warnings);
      setEmailFeedback(
        res.usedLlm
          ? `Email generated via ${res.llmModel ?? 'OpenCode'} & saved.`
          : res.llmError
          ? `Fallback to template (${res.llmError}).`
          : 'Email draft generated & saved.'
      );
      onLeadChanged(res.lead);
    } catch (err) {
      setEmailFeedback(`Failed: ${(err as Error).message}`);
    } finally {
      setEmailBusy(false);
    }
  };

  const handleSaveEmail = async () => {
    setEmailBusy(true);
    try {
      const res = await saveEmailDraft(lead.id, {
        subject: emailSubject,
        body: emailBody,
        language,
        role: selectedRole,
      });
      setEmailFeedback('Email draft saved to SQLite.');
      onLeadChanged(res.lead);
    } catch (err) {
      setEmailFeedback(`Save failed: ${(err as Error).message}`);
    } finally {
      setEmailBusy(false);
    }
  };

  const handleCopyEmailPart = async (part: 'subject' | 'body') => {
    const val = part === 'subject' ? emailSubject : emailBody;
    if (!val.trim()) return;
    await navigator.clipboard.writeText(val);
    setCopiedEmailPart(part);
    setTimeout(() => setCopiedEmailPart(null), 1800);
  };

  const hasEmails = lead.applyEmails.length > 0;

  const perRoleSection = lead.roles.length >= 2 && perRoleScores.length > 0 && (
    <div className="rounded border border-amber-500/25 bg-amber-950/15 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
          Per-Role CV Fit Estimate ({perRoleScores.length} roles)
        </div>
        <span className="text-[10px] text-amber-200/80">isolated per line</span>
      </div>
      <div className="space-y-1.5">
        {perRoleScores.map((item) => (
          <div
            key={item.role}
            className="rounded border border-slate-800/90 bg-slate-950/80 px-2.5 py-1.5 flex items-start justify-between gap-2 text-[11px]"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-medium text-slate-100">{item.role}</span>
                {!item.isTech && (
                  <span className="px-1 rounded bg-slate-800 text-[9px] uppercase text-slate-400">
                    non-tech
                  </span>
                )}
                {item.workMode && (
                  <span className="px-1 rounded bg-sky-500/15 text-[9px] text-sky-300">
                    {item.workMode}
                  </span>
                )}
                {item.experience && (
                  <span className="text-[10px] text-slate-400">{item.experience}</span>
                )}
              </div>
              {item.skills.length > 0 && (
                <div className="text-[10px] text-emerald-300/90 mt-0.5 truncate">
                  Matched: {item.skills.join(', ')}
                </div>
              )}
            </div>
            <span
              className={`shrink-0 px-1.5 py-0.5 rounded border tabular-nums font-semibold text-[11px] ${
                item.score >= 55
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : item.score >= 30
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {item.score}
            </span>
          </div>
        ))}
      </div>
    </div>
  );

  const scoreBreakdownGrid = (
    <div className="grid grid-cols-2 gap-3">
      <div className="rounded border border-slate-800 bg-slate-950 p-3">
        <div className="text-[11px] text-slate-400 uppercase tracking-wider">Pin Match</div>
        <div className="text-2xl font-bold text-sky-400 tabular-nums mt-0.5">{lead.pinScore}</div>
        <div className="mt-2 space-y-1">
          {lead.pinBreakdown.map((b, i) => (
            <div key={`${b.key}-${i}`} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-300 truncate" title={b.detail}>
                {b.label}
              </span>
              <span className={`tabular-nums font-medium ${b.points >= 0 ? 'text-sky-300' : 'text-rose-400'}`}>
                {b.points >= 0 ? `+${b.points}` : b.points}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded border border-slate-800 bg-slate-950 p-3">
        <div className="text-[11px] text-slate-400 uppercase tracking-wider">CV Fit</div>
        <div className="text-2xl font-bold text-emerald-400 tabular-nums mt-0.5">{lead.cvScore}</div>
        <div className="mt-2 space-y-1">
          {lead.cvBreakdown.length > 0 ? (
            lead.cvBreakdown.map((b, i) => (
              <div key={`${b.key}-${i}`} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-300 truncate" title={b.detail}>
                  {b.label}
                </span>
                <span className="tabular-nums font-medium text-emerald-300">+{b.points}</span>
              </div>
            ))
          ) : (
            <div className="text-[11px] text-slate-500">No CV signals matched</div>
          )}
        </div>
      </div>
    </div>
  );

  const dmDraftSection = (
    <div className="rounded border border-sky-500/25 bg-slate-950 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-sky-400 flex items-center gap-1.5">
          <MessageSquarePlus className="w-3.5 h-3.5" /> Easy Apply DM Draft
        </div>
        <div className="flex items-center rounded border border-slate-700 overflow-hidden text-[10px]">
          <button
            type="button"
            onClick={() => void handleGenerate('id', selectedRole)}
            disabled={dmBusy}
            className={`px-2 py-0.5 cursor-pointer ${
              language === 'id' ? 'bg-sky-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            ID
          </button>
          <button
            type="button"
            onClick={() => void handleGenerate('en', selectedRole)}
            disabled={dmBusy}
            className={`px-2 py-0.5 cursor-pointer ${
              language === 'en' ? 'bg-sky-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            EN
          </button>
        </div>
      </div>

      {lead.roles.length > 1 && (
        <select
          value={selectedRole}
          onChange={(e) => {
            const nextRole = e.target.value;
            setSelectedRole(nextRole);
            void handleGenerate(language, nextRole);
          }}
          className="w-full px-2 py-1 rounded bg-slate-900 border border-slate-800 text-slate-200 text-[11px] focus:outline-none focus:border-sky-500"
        >
          {lead.roles.map((r) => (
            <option key={r} value={r}>
              Pitch role: {r}
            </option>
          ))}
        </select>
      )}

      {warnings.length > 0 && (
        <div className="space-y-1">
          {warnings.map((w, idx) => (
            <div
              key={`${w.code}-${idx}`}
              className="flex items-start gap-1.5 px-2 py-1 rounded bg-amber-500/10 border border-amber-500/25 text-amber-300 text-[10px]"
            >
              <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
              <span>{w.message}</span>
            </div>
          ))}
        </div>
      )}

      <textarea
        rows={isApplyMode ? 9 : 7}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Click Generate Draft to prepare a tailored DM using your CV profile..."
        className="w-full rounded bg-slate-900 border border-slate-800 p-2 text-[11px] leading-relaxed text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
      />

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <button
          type="button"
          disabled={dmBusy}
          onClick={() => void handleGenerate(undefined, selectedRole, autoLlm)}
          className="flex items-center gap-1 px-2 py-1 rounded bg-sky-600 text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
        >
          <MessageSquarePlus className="w-3 h-3" /> {draft ? 'Regenerate' : 'Generate'}
        </button>
        <button
          type="button"
          disabled={dmBusy}
          onClick={() => void handleGenerate(language, selectedRole, true)}
          title="Generate via local OpenCode free model (falls back to template on error)"
          className="flex items-center gap-1 px-2 py-1 rounded border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 disabled:opacity-50 cursor-pointer"
        >
          <Sparkles className="w-3 h-3" /> LLM
        </button>
        <button
          type="button"
          disabled={dmBusy || !draft.trim()}
          onClick={() => void handleSaveDraft()}
          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          <Save className="w-3 h-3" /> Save
        </button>
        <button
          type="button"
          disabled={!draft.trim()}
          onClick={() => void handleCopy()}
          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
        {cloudMode ? (
          <a
            href={`https://www.threads.com/@${encodeURIComponent(lead.author.replace(/^@+/, ''))}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onOpenExternal(lead)}
            title="Open Threads profile in a new tab to paste your draft manually (never auto-sends)"
            className="flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 ml-auto"
          >
            <ExternalLink className="w-3 h-3" /> Open Profile
          </a>
        ) : (
          <button
            type="button"
            disabled={dmBusy || !draft.trim() || Boolean(browserBusyReason)}
            title={browserBusyReason ?? 'Open Threads/IG profile in Chromium and pre-fill draft (never clicks Send)'}
            onClick={() => void handlePrefill()}
            className="flex items-center gap-1 px-2 py-1 rounded border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer ml-auto"
          >
            <Send className="w-3 h-3" /> Open &amp; Pre-fill
          </button>
        )}
      </div>

      <div className="flex items-center justify-between text-[10px] text-slate-500">
        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-400">
          <input
            type="checkbox"
            checked={autoLlm}
            onChange={(e) => toggleAutoLlm(e.target.checked)}
            className="accent-sky-500"
          />
          {cloudMode ? 'Auto-LLM on Generate' : 'Auto-LLM on Generate (OpenCode)'}
        </label>
        <span className="tabular-nums">{draft.length} chars</span>
      </div>

      {dmFeedback && (
        <div className="text-[11px] px-2 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-200">
          {dmFeedback}
        </div>
      )}
    </div>
  );

  const emailDraftSection = hasEmails && (
    <div className="rounded border border-violet-500/30 bg-violet-950/20 p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
          <Mail className="w-3.5 h-3.5" /> Email Application Draft
        </div>
        <div className="flex items-center rounded border border-slate-700 overflow-hidden text-[10px]">
          <button
            type="button"
            onClick={() => void handleGenerateEmail('id')}
            disabled={emailBusy}
            className={`px-2 py-0.5 cursor-pointer ${
              language === 'id' ? 'bg-violet-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            ID
          </button>
          <button
            type="button"
            onClick={() => void handleGenerateEmail('en')}
            disabled={emailBusy}
            className={`px-2 py-0.5 cursor-pointer ${
              language === 'en' ? 'bg-violet-600 text-white' : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            EN
          </button>
        </div>
      </div>

      {lead.emailSubjectHint && (
        <div className="text-[11px] text-slate-300">
          <span className="text-slate-500">Subject hint:</span>{' '}
          <span className="font-mono text-violet-200">{lead.emailSubjectHint}</span>
        </div>
      )}

      <div className="space-y-1.5">
        {lead.applyEmails.map((email) => {
          const subject =
            emailSubject.trim() ||
            lead.emailSubjectHint ||
            `Application: ${selectedRole || lead.roles[0] || 'Developer'}`;
          const gmailUrl =
            `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}` +
            `&su=${encodeURIComponent(subject)}` +
            (emailBody.trim() ? `&body=${encodeURIComponent(emailBody)}` : '');
          return (
            <div
              key={email}
              className="flex items-center justify-between gap-2 rounded bg-slate-950 border border-slate-800 px-2.5 py-1.5"
            >
              <span className="font-mono text-[11px] text-violet-200 truncate">{email}</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(email);
                    setCopiedEmailAddr(email);
                    setTimeout(() => setCopiedEmailAddr(null), 1600);
                  }}
                  className="px-1.5 py-0.5 rounded border border-slate-700 text-[10px] text-slate-300 hover:bg-slate-800 cursor-pointer inline-flex items-center gap-0.5"
                >
                  {copiedEmailAddr === email ? (
                    <>
                      <Check className="w-2.5 h-2.5 text-emerald-400" /> Copied
                    </>
                  ) : (
                    'Copy'
                  )}
                </button>
                <a
                  href={gmailUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-1.5 py-0.5 rounded bg-violet-600 text-[10px] text-white hover:bg-violet-500"
                  title="Open Gmail compose in a new tab with recipient, subject & body pre-filled"
                >
                  Gmail
                </a>
              </div>
            </div>
          );
        })}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={emailSubject}
            onChange={(e) => setEmailSubject(e.target.value)}
            placeholder="Email subject..."
            className="flex-1 rounded bg-slate-950 border border-slate-800 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-violet-500"
          />
          <button
            type="button"
            disabled={!emailSubject.trim()}
            onClick={() => void handleCopyEmailPart('subject')}
            className="px-2 py-1 rounded border border-slate-700 bg-slate-900 text-[10px] text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            {copiedEmailPart === 'subject' ? 'Copied' : 'Copy Subj'}
          </button>
        </div>
        <textarea
          rows={isApplyMode ? 8 : 7}
          value={emailBody}
          onChange={(e) => setEmailBody(e.target.value)}
          placeholder="Click Generate to draft a formal application email..."
          className="w-full rounded bg-slate-950 border border-slate-800 p-2 text-[11px] leading-relaxed text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-violet-500"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <button
          type="button"
          disabled={emailBusy}
          onClick={() => void handleGenerateEmail(undefined, autoLlm)}
          className="flex items-center gap-1 px-2 py-1 rounded bg-violet-600 text-white hover:bg-violet-500 disabled:opacity-50 cursor-pointer"
        >
          <Mail className="w-3 h-3" /> {emailBody ? 'Regenerate' : 'Generate'}
        </button>
        <button
          type="button"
          disabled={emailBusy}
          onClick={() => void handleGenerateEmail(language, true)}
          title="Generate email via local OpenCode free model (falls back to template on error)"
          className="flex items-center gap-1 px-2 py-1 rounded border border-violet-500/40 bg-violet-500/10 text-violet-300 hover:bg-violet-500/20 disabled:opacity-50 cursor-pointer"
        >
          <Sparkles className="w-3 h-3" /> LLM
        </button>
        <button
          type="button"
          disabled={emailBusy || (!emailSubject.trim() && !emailBody.trim())}
          onClick={() => void handleSaveEmail()}
          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          <Save className="w-3 h-3" /> Save
        </button>
        <button
          type="button"
          disabled={!emailBody.trim()}
          onClick={() => void handleCopyEmailPart('body')}
          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          {copiedEmailPart === 'body' ? (
            <Check className="w-3 h-3 text-emerald-400" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
          {copiedEmailPart === 'body' ? 'Copied' : 'Copy Body'}
        </button>
      </div>

      <div className="text-[10px] text-slate-500">
        Remember to attach your CV PDF before sending in your mail client.
      </div>

      {emailFeedback && (
        <div className="text-[11px] px-2 py-1.5 rounded bg-slate-900 border border-slate-700 text-slate-200">
          {emailFeedback}
        </div>
      )}
    </div>
  );

  const notesSection = (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
          Notes
        </label>
        <button
          onClick={() => {
            onUpdate(lead.id, lead.status, notes);
            setNoteSaved(true);
            setTimeout(() => setNoteSaved(false), 1600);
          }}
          className="flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300 cursor-pointer"
        >
          {noteSaved ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" /> Saved
            </>
          ) : (
            <>
              <Save className="w-3 h-3" /> Save
            </>
          )}
        </button>
      </div>
      <textarea
        rows={3}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Interview status, DM sent date, recruiter notes..."
        className="w-full rounded bg-slate-950 border border-slate-800 p-2 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
      />
    </div>
  );

  const collapsibleBreakdownSection = (
    <div className="rounded border border-slate-800 bg-slate-950/60 overflow-hidden">
      <button
        type="button"
        onClick={() => setShowBreakdown((prev) => !prev)}
        className="w-full px-3 py-2 flex items-center justify-between text-[11px] text-slate-300 hover:bg-slate-800/50 cursor-pointer"
      >
        <span className="font-medium uppercase tracking-wider text-slate-400">
          Score Breakdown &amp; Extra Fit Notes
        </span>
        {showBreakdown ? (
          <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
        )}
      </button>
      {showBreakdown && (
        <div className="px-3 pb-3 pt-1 space-y-3 border-t border-slate-800/80">
          {scoreBreakdownGrid}
          {(lead.eligibilityText || lead.educationText || lead.sourceIds.length > 0) && (
            <div className="rounded border border-slate-800 bg-slate-950 p-2.5 space-y-1 text-[11px]">
              {lead.eligibilityText && (
                <div>
                  <span className="text-slate-500">Eligibility:</span>{' '}
                  <span className="text-slate-200">{lead.eligibilityText}</span>
                </div>
              )}
              {lead.educationText && (
                <div>
                  <span className="text-slate-500">Education:</span>{' '}
                  <span className="text-slate-200">{lead.educationText}</span>
                </div>
              )}
              {lead.sourceIds.length > 0 && (
                <div>
                  <span className="text-slate-500">Source:</span>{' '}
                  <span className="text-slate-300">{lead.sourceIds.join(', ')}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const panelContent = (
    <aside
      className={
        expanded
          ? `w-full ${
              isApplyMode ? (hasEmails ? 'max-w-5xl' : 'max-w-2xl') : 'max-w-5xl'
            } max-h-[90vh] rounded-md border border-slate-700 bg-slate-900 shadow-2xl flex flex-col overflow-hidden`
          : 'w-[390px] xl:w-[460px] shrink-0 border-l border-slate-800 bg-slate-900 flex flex-col overflow-hidden'
      }
    >
      <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-slate-800 shrink-0">
        {isApplyMode ? (
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
              <Send className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Easy Apply</span>
            </div>
            <div className="text-xs text-slate-400 truncate mt-0.5">
              @{lead.author} · {lead.roles.length > 0 ? lead.roles.join(', ') : 'Unclassified Role'}
            </div>
          </div>
        ) : (
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-100 truncate">
              {lead.roles.length > 0 ? lead.roles.join(', ') : 'Unclassified Role'}
            </div>
            <div className="text-xs text-slate-400 flex items-center gap-2 mt-0.5 flex-wrap">
              <span>@{lead.author}</span>
              <span>·</span>
              <span>{lead.location} ({lead.workMode})</span>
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
              {rootParsed.isRelativeAge && rootParsed.postedRelative && (
                <span
                  title={`Relative age when scraped (first seen ${lead.firstSeenAt.slice(0, 10)})`}
                  className="text-[11px] text-slate-400 tabular-nums"
                >
                  · {rootParsed.postedRelative}
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5 truncate">
              Source: {lead.sourceIds.join(', ')}
            </div>
          </div>
        )}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleExpanded}
            title={expanded ? 'Dock to right sidebar' : 'Expand to centered modal'}
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button
            onClick={onClose}
            title="Close (Esc)"
            className="p-1 rounded text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 border-b border-slate-800 flex items-center gap-2 text-xs">
        {isApplyMode ? (
          <>
            <button
              onClick={() => onUpdate(lead.id, 'applied', notes)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border cursor-pointer font-medium ${
                lead.status === 'applied'
                  ? 'bg-emerald-500/25 border-emerald-500/50 text-emerald-200'
                  : 'bg-emerald-600/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-600/30'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> {lead.status === 'applied' ? 'Applied' : 'Mark Applied'}
            </button>
            <button
              onClick={() => onUpdate(lead.id, 'pinned', notes)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border cursor-pointer ${
                lead.status === 'pinned'
                  ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                  : 'bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Pin className="w-3.5 h-3.5" /> Pin
            </button>
            <button
              onClick={() => onUpdate(lead.id, 'dismissed', notes)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded border bg-slate-950 border-slate-700 text-slate-300 hover:text-rose-300 hover:bg-slate-800 cursor-pointer"
            >
              <EyeOff className="w-3.5 h-3.5" /> Dismiss
            </button>
            <button
              onClick={() => onUpdate(lead.id, 'new', notes)}
              className="flex items-center gap-1 px-2 py-1 rounded border bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-100 cursor-pointer"
              title="Reset to New"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            {expanded && (
              <a
                href={lead.url}
                target="_blank"
                rel="noreferrer"
                onClick={() => onOpenExternal(lead)}
                className="ml-auto flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 text-white hover:bg-sky-500"
              >
                Open <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </>
        ) : (
          <>
            <button
              onClick={() => onUpdate(lead.id, 'pinned', notes)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border cursor-pointer ${
                lead.status === 'pinned'
                  ? 'bg-sky-500/20 border-sky-500/40 text-sky-300'
                  : 'bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Pin className="w-3.5 h-3.5" /> Pin
            </button>
            <button
              onClick={() => onUpdate(lead.id, 'applied', notes)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded border cursor-pointer ${
                lead.status === 'applied'
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                  : 'bg-slate-950 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Applied
            </button>
            <button
              onClick={() => onUpdate(lead.id, 'dismissed', notes)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded border bg-slate-950 border-slate-700 text-slate-300 hover:text-rose-300 hover:bg-slate-800 cursor-pointer"
            >
              <EyeOff className="w-3.5 h-3.5" /> Dismiss
            </button>
            <button
              onClick={() => onUpdate(lead.id, 'new', notes)}
              className="flex items-center gap-1 px-2 py-1 rounded border bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-100 cursor-pointer"
              title="Reset to New"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <a
              href={lead.url}
              target="_blank"
              rel="noreferrer"
              onClick={() => onOpenExternal(lead)}
              className="ml-auto flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 text-white hover:bg-sky-500"
            >
              Open <ExternalLink className="w-3 h-3" />
            </a>
          </>
        )}
      </div>

      {isApplyMode ? (
        <div
          className={
            expanded && hasEmails
              ? 'flex-1 overflow-y-auto p-4 text-xs grid grid-cols-1 lg:grid-cols-2 gap-4 items-start'
              : 'flex-1 overflow-y-auto p-4 space-y-4 text-xs'
          }
        >
          <div className="space-y-4 min-w-0">
            {perRoleSection}
            {dmDraftSection}
          </div>
          <div className="space-y-4 min-w-0">
            {emailDraftSection}
            {notesSection}
            {collapsibleBreakdownSection}
          </div>
        </div>
      ) : (
        <div
          className={
            expanded
              ? 'flex-1 overflow-y-auto p-4 text-xs grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-5 items-start'
              : 'flex-1 overflow-y-auto p-4 space-y-4 text-xs'
          }
        >
          <div className="space-y-4 min-w-0">
            {lead.dataset === 'accounts' && (
              <div className="flex items-start gap-2 rounded border border-violet-500/30 bg-violet-500/10 px-2.5 py-2 text-[11px] text-violet-200">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-violet-400" />
                <span>Curated Account — verify actual company apply channel in poster/links.</span>
              </div>
            )}

            {scoreBreakdownGrid}
            {perRoleSection}

            <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded border border-slate-800 bg-slate-950 p-3 text-[11px]">
              <div>
                <span className="text-slate-500">Company:</span>{' '}
                <span className="text-slate-200">{lead.companyText ?? '—'}</span>
              </div>
              <div>
                <span className="text-slate-500">Salary:</span>{' '}
                <span className="text-slate-200">{lead.salaryText ?? '—'}</span>
              </div>
              <div>
                <span className="text-slate-500">Experience:</span>{' '}
                <span className="text-slate-200">
                  {lead.experienceText
                    ? lead.experienceText.replace(/^(?:experience|pengalaman)\s*[:\-]\s*/i, '')
                    : '—'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Eligibility:</span>{' '}
                <span className="text-slate-200">{lead.eligibilityText ?? 'Unspecified'}</span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500">Education:</span>{' '}
                <span className="text-slate-200">
                  {lead.educationText ?? '—'}
                  {lead.gpaMin !== null ? ` (GPA ≥ ${lead.gpaMin} · ${lead.gpaStatus})` : ''}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500">Apply Via:</span>{' '}
                <span className="text-slate-200">{lead.applyMethods.join(', ') || 'Check replies'}</span>
              </div>
            </div>

            {lead.mediaUrls && lead.mediaUrls.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  <span className="flex items-center gap-1">
                    <ImageIcon className="w-3.5 h-3.5" /> Attached Posters ({lead.mediaUrls.length})
                  </span>
                  <span className="text-[10px] normal-case text-slate-500">Click to inspect full size</span>
                </div>
                <div
                  className={`grid gap-2 ${
                    lead.mediaUrls.length === 1
                      ? 'grid-cols-1'
                      : expanded && lead.mediaUrls.length >= 3
                      ? 'grid-cols-3'
                      : 'grid-cols-2'
                  }`}
                >
                  {lead.mediaUrls.map((imgUrl, idx) => (
                    <button
                      key={imgUrl}
                      type="button"
                      onClick={() => {
                        setPosterIndex(idx);
                        setPosterZoom(false);
                      }}
                      className="group relative block rounded overflow-hidden border border-slate-800 bg-slate-950 hover:border-violet-500/70 cursor-pointer text-left"
                      title={`Inspect poster ${idx + 1} full size`}
                    >
                      <img
                        src={imgUrl}
                        alt={`Poster ${idx + 1} from @${lead.author}`}
                        loading="lazy"
                        className={`w-full object-contain bg-slate-950 ${
                          lead.mediaUrls.length === 1
                            ? 'max-h-[28rem]'
                            : expanded
                            ? 'h-56'
                            : 'h-48'
                        }`}
                      />
                      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-slate-950/85 text-[10px] text-slate-200 border border-slate-700 flex items-center gap-1 opacity-85 group-hover:opacity-100">
                        <ZoomIn className="w-2.5 h-2.5" /> View
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {lead.links.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 flex items-center gap-1">
                  <Link2 className="w-3.5 h-3.5" /> Extracted Links
                </div>
                <div className="space-y-1">
                  {lead.links.map((link) => (
                    <a
                      key={link}
                      href={link}
                      target="_blank"
                      rel="noreferrer"
                      className="block truncate text-sky-400 hover:underline bg-slate-950 px-2.5 py-1.5 rounded border border-slate-800"
                    >
                      {link}
                    </a>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Original Thread ({displayPartCount} part{displayPartCount > 1 ? 's' : ''}
                  {rootParsed.threadLength && 1 + lead.threadParts.length < rootParsed.threadLength
                    ? ` · ${1 + lead.threadParts.length} saved`
                    : ''}
                  )
                </div>
                <ThreadMetaBadges parsed={rootParsed} />
              </div>
              <div className="rounded border border-slate-800 bg-slate-950 p-3 whitespace-pre-wrap leading-relaxed text-slate-200">
                <LinkedText text={rootParsed.cleanText} knownLinks={lead.links} />
              </div>
              {parsedReplies.map((replyParsed, idx) => (
                <div
                  key={idx}
                  className="rounded border border-slate-800 bg-slate-950/70 p-3 whitespace-pre-wrap leading-relaxed text-slate-300"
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

          <div className="space-y-4 min-w-0">
            {dmDraftSection}
            {emailDraftSection}
            {notesSection}
          </div>
        </div>
      )}

      {/* Full-Poster Lightbox Viewer */}
      {!isApplyMode && posterIndex !== null && lead.mediaUrls[posterIndex] && (
        <div
          data-poster-lightbox="true"
          className="fixed inset-0 z-[70] bg-slate-950/92 backdrop-blur-xs flex flex-col"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPosterIndex(null);
              setPosterZoom(false);
            }
          }}
        >
          <div className="h-12 shrink-0 border-b border-slate-800 bg-slate-900/95 px-4 flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2 text-slate-200 min-w-0">
              <ImageIcon className="w-4 h-4 text-violet-400 shrink-0" />
              <span className="font-medium truncate">@{lead.author}</span>
              <span className="text-slate-400 tabular-nums shrink-0">
                Poster {posterIndex + 1} / {lead.mediaUrls.length}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPosterZoom((z) => !z)}
                className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-950 text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                {posterZoom ? (
                  <>
                    <ZoomOut className="w-3.5 h-3.5" /> Fit
                  </>
                ) : (
                  <>
                    <ZoomIn className="w-3.5 h-3.5" /> Zoom
                  </>
                )}
              </button>
              <a
                href={lead.mediaUrls[posterIndex]}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-950 text-slate-200 hover:text-sky-300 hover:border-sky-500/40"
              >
                Open Original <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                onClick={() => {
                  setPosterIndex(null);
                  setPosterZoom(false);
                }}
                className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                title="Close (Esc)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className={`relative flex-1 min-h-0 flex items-center justify-center p-4 ${
              posterZoom ? 'overflow-auto items-start' : 'overflow-hidden'
            }`}
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setPosterIndex(null);
                setPosterZoom(false);
              }
            }}
          >
            {lead.mediaUrls.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setPosterIndex((posterIndex - 1 + lead.mediaUrls.length) % lead.mediaUrls.length);
                  setPosterZoom(false);
                }}
                className="fixed left-4 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-slate-900/90 border border-slate-700 text-slate-100 hover:bg-slate-800 cursor-pointer shadow-lg z-10"
                title="Previous poster (Left Arrow)"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={lead.mediaUrls[posterIndex]}
              alt={`Full poster ${posterIndex + 1} from @${lead.author}`}
              onClick={() => setPosterZoom((z) => !z)}
              className={`rounded border border-slate-800 bg-slate-900 shadow-2xl transition-all ${
                posterZoom
                  ? 'max-w-none w-auto cursor-zoom-out'
                  : 'max-h-[85vh] max-w-[88vw] object-contain cursor-zoom-in'
              }`}
            />

            {lead.mediaUrls.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setPosterIndex((posterIndex + 1) % lead.mediaUrls.length);
                  setPosterZoom(false);
                }}
                className="fixed right-4 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-slate-900/90 border border-slate-700 text-slate-100 hover:bg-slate-800 cursor-pointer shadow-lg z-10"
                title="Next poster (Right Arrow)"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );

  if (expanded) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 lg:p-6"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {panelContent}
      </div>
    );
  }

  return panelContent;
}
