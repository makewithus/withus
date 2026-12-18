'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '../../lib/auth/AuthContext';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  KeyRound,
  Lock,
  Mail,
  Puzzle,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import clsx from 'clsx';
import { triggerOnboardingTour } from '../../lib/onboarding/tour-stops';

type GuideSection = 'overview' | 'owner' | 'collaborator' | 'reference';

const CHROME_STORE_URL =
  'https://chromewebstore.google.com/detail/withus-vault/ecelghkaoeljmiljchcefnhchbcfmoge';
const GUIDE_PDF_PATH = '/downloads/WITHUS-User-Guide.pdf';

const SECTIONS: { key: GuideSection; label: string }[] = [
  { key: 'overview', label: 'Start Here' },
  { key: 'owner', label: 'Owners & Admins' },
  { key: 'collaborator', label: 'Collaborators' },
  { key: 'reference', label: 'Reference & FAQ' },
];

const PLATFORM_GROUPS = [
  {
    group: 'Development & Infrastructure',
    items: ['GitHub', 'Vercel', 'GoDaddy'],
  },
  {
    group: 'Marketing, Social & Email',
    items: ['LinkedIn', 'Shopify', 'Gmail'],
  },
  {
    group: 'Government & Compliance',
    items: ['GST Portal', 'MCA Portal', 'Udyam Portal', 'Income Tax Portal'],
  },
  {
    group: 'Payments',
    items: ['Razorpay', 'Stripe'],
  },
];

const WORKSPACE_MENU = [
  {
    category: 'Workspace',
    items: [
      { name: 'Dashboard', desc: 'Your workspace at a glance.' },
      { name: 'Vaults', desc: 'Saved logins, one vault per tool.' },
      { name: 'Sessions', desc: 'Granted or received access, live or past.' },
      { name: 'Activity', desc: 'Live extension presence across the team.' },
      { name: 'Approvals', desc: 'Access requests waiting for your review.' },
    ],
  },
  {
    category: 'Platform & Security',
    items: [
      { name: 'Browser Extension', desc: 'Chrome extension that autofills logins.' },
      { name: 'Integrations', desc: 'Inbox & provider APIs for OTP and revocation.' },
      { name: 'Audit Log', desc: 'Permanent log of every access and session.' },
    ],
  },
  {
    category: 'Organization',
    items: [
      { name: 'Team', desc: 'Invite and manage workspace members.' },
      { name: 'Permission Matrix', desc: 'Role permissions overview.' },
      { name: 'Billing', desc: 'Plan tier and payment ledger.' },
      { name: 'Settings', desc: 'Workspace configuration.' },
    ],
  },
];

const TROUBLESHOOTING_ROWS = [
  {
    problem: 'I did not get the invite email',
    action:
      'Check your spam or promotions folder. Still missing? Ask your owner to resend the invite under Team.',
    who: 'Collaborator',
  },
  {
    problem: 'The login was not filled in',
    action:
      'Confirm WithUs Vault is installed and signed in with your WITHUS email and password, then open the tool’s login page.',
    who: 'Collaborator',
  },
  {
    problem: '"No access" or nothing happens',
    action:
      'Your session may have expired, been revoked, or reached its use limit. Check My Delegated Access on the Sessions page, then ask your owner.',
    who: 'Collaborator',
  },
  {
    problem: 'The email OTP code was not entered',
    action:
      'Wait a few seconds — codes can take a moment to arrive. If it still fails, ask your owner to check Gmail under Integrations.',
    who: 'Owner',
  },
  {
    problem: 'I picked the wrong person or limits',
    action:
      'Revoke the active session immediately on the Sessions page and grant a new one with the right limits.',
    who: 'Owner',
  },
  {
    problem: 'Someone left the team',
    action:
      'Use Offboard / remove under Team to revoke active sessions, remove access, and rotate any password viewed via Password Reveal.',
    who: 'Owner',
  },
  {
    problem: 'My tool is not on the list',
    action:
      'See the 12 supported WITHUS platforms. Custom portals by URL are planned in a future release.',
    who: 'Both',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Can a collaborator ever see the password?',
    a: 'Only if the owner explicitly chose Password Reveal. With Browser Extension (recommended), the password stays encrypted and is never shown in the portal.',
  },
  {
    q: 'Can I end access early?',
    a: 'Yes. Click Revoke on the Sessions page at any time. Access ends immediately with instant kill-switch revocation.',
  },
  {
    q: 'Who can see what was done?',
    a: 'Every access grant, reveal, session end, and approval is written to the immutable Audit Log for owners and admins to review.',
  },
  {
    q: 'What happens when access expires?',
    a: 'Access stops automatically on expiry (or when Max Reveals is reached). The teammate must request access again or receive a fresh grant.',
  },
  {
    q: 'Do I have to forward email OTP codes?',
    a: 'No. When Gmail is connected under Integrations, WITHUS fetches the verification code from the workspace inbox and enters it inside Chrome automatically.',
  },
  {
    q: 'How is stored credential data protected?',
    a: 'Secrets use AES-256-GCM envelope encryption (unique per-credential key wrapped by the workspace key), TLS in transit, and Argon2id password hashing.',
  },
];

export function UserGuideContent() {
  const searchParams = useSearchParams();
  const { user, organization } = useAuth();
  const roleParam = searchParams?.get('role');

  const defaultSection: GuideSection = useMemo(() => {
    if (roleParam === 'collaborator' || roleParam === 'member') return 'collaborator';
    if (roleParam === 'owner' || roleParam === 'admin') return 'owner';
    if (roleParam === 'reference') return 'reference';
    if (organization?.role === 'MEMBER') return 'collaborator';
    if (organization?.role === 'OWNER' || organization?.role === 'ADMIN') return 'owner';
    return 'overview';
  }, [roleParam, organization?.role]);

  const [activeSection, setActiveSection] = useState<GuideSection>(defaultSection);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setActiveSection(defaultSection);
  }, [defaultSection]);

  const q = searchQuery.trim().toLowerCase();
  const showAllMatches = Boolean(q);

  const matchesText = (...texts: string[]) => {
    if (!q) return true;
    return texts.some((t) => t.toLowerCase().includes(q));
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
      {/* Standard WITHUS Top Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-1">
        <div>
          <div className="text-[11px] font-semibold text-[#86868B] dark:text-[#8E8E93] uppercase tracking-wider mb-0.5">
            ONBOARDING DOCUMENTATION
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
            How to Use WITHUS
          </h1>
          <p className="text-xs sm:text-sm text-[#636366] dark:text-[#AEAEB2] mt-0.5 font-normal max-w-2xl">
            Give access without giving away control — a practical guide for workspace owners and invited collaborators.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
          {user && (
            <button
              type="button"
              onClick={triggerOnboardingTour}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] transition-colors shadow-sm"
            >
              <Compass className="w-3.5 h-3.5 text-[#0071E3]" />
              <span>Quick Tour</span>
            </button>
          )}
          <a
            href={GUIDE_PDF_PATH}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] bg-white dark:bg-[#1C1C1E] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] transition-colors shadow-sm"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#0071E3]" />
            <span>View PDF</span>
          </a>
          <a
            href={GUIDE_PDF_PATH}
            download="WITHUS-User-Guide.pdf"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download PDF</span>
          </a>
        </div>
      </div>

      {/* Single-Row Navigation & Search Bar */}
      <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-3 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {SECTIONS.map((sec) => {
            const isSelected = !showAllMatches && activeSection === sec.key;
            return (
              <button
                key={sec.key}
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setActiveSection(sec.key);
                }}
                className={clsx(
                  'px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors',
                  isSelected
                    ? 'bg-[#0071E3] text-white shadow-sm'
                    : 'bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#E5E5EA] dark:hover:bg-[#38383A]',
                )}
              >
                {sec.label}
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72 flex-shrink-0">
          <Search className="w-3.5 h-3.5 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search steps, FAQ, troubleshooting..."
            className="w-full h-9 pl-8 pr-8 rounded-lg bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] text-xs text-[#1D1D1F] dark:text-[#F5F5F7] placeholder:text-[#86868B] focus:outline-none focus:ring-2 focus:ring-[#0071E3]/40"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* ────────────────── START HERE / OVERVIEW ────────────────── */}
      {(activeSection === 'overview' || showAllMatches) && (
        <div className="space-y-5">
          {matchesText(
            'share the login password vercel gst razorpay owner collaborator otp audit',
          ) && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0071E3]">
                  WITHUS in One Minute
                </p>
                <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Share the login, not the password.
                </h2>
                <p className="text-xs text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                  Your team signs in to tools like Vercel, the GST Portal, or Razorpay without anyone ever handing over a password or email OTP.
                </p>
                <p className="text-xs text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                  You decide who gets in, to what, for how long, and how many times. WITHUS handles the login inside Chrome, logs every session, and lets you revoke access in one click.
                </p>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveSection('owner');
                  }}
                  className="text-left rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] hover:border-[#0071E3]/50 p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-colors flex flex-col justify-between gap-4 group"
                >
                  <div className="space-y-2">
                    <span className="inline-block px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold uppercase tracking-wider">
                      Part A · Owners &amp; Admins
                    </span>
                    <h3 className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] group-hover:text-[#0071E3] transition-colors">
                      A. I give access
                    </h3>
                    <p className="text-xs text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                      Save logins in encrypted Vaults, grant time-bound limited access, and switch off any session at any moment.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3]">
                    Read Owner Guide <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveSection('collaborator');
                  }}
                  className="text-left rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] hover:border-[#34C759]/50 p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] transition-colors flex flex-col justify-between gap-4 group"
                >
                  <div className="space-y-2">
                    <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold uppercase tracking-wider">
                      Part B · Collaborators &amp; CAs
                    </span>
                    <h3 className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] group-hover:text-[#0071E3] transition-colors">
                      B. I use access
                    </h3>
                    <p className="text-xs text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                      Open the website login page as usual. WithUs Vault fills your login and email verification code automatically.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3]">
                    Read Collaborator Guide <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* 5-step Lifecycle */}
          {matchesText('request approve work audit expire 9 seconds') && (
            <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                  How Access Works — Request to Expiry
                </h2>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#0071E3] bg-[#0071E3]/10 px-2.5 py-1 rounded-full self-start sm:self-auto">
                  <Clock className="w-3 h-3" /> ~9 seconds per sign-in in practice
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {[
                  {
                    step: '01',
                    title: 'Request',
                    tag: 'Collaborator',
                    desc: 'Ask for access and state why and for how long.',
                  },
                  {
                    step: '02',
                    title: 'Approve',
                    tag: 'Owner',
                    desc: 'Pick the login, set expiry and use limit, then grant.',
                  },
                  {
                    step: '03',
                    title: 'Work',
                    tag: 'WITHUS',
                    desc: 'Fills login & email code. Password stays hidden.',
                  },
                  {
                    step: '04',
                    title: 'Audit',
                    tag: 'WITHUS',
                    desc: 'Every session and use is recorded cleanly.',
                  },
                  {
                    step: '05',
                    title: 'Expire',
                    tag: 'Automatic',
                    desc: 'Ends on schedule, or owner revokes in 1 click.',
                  },
                ].map((item) => (
                  <div
                    key={item.step}
                    className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold font-number text-[#0071E3]">
                        Step {item.step}
                      </span>
                      <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#38383A] text-[#636366] dark:text-[#AEAEB2]">
                        {item.tag}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Before you start checklist */}
          {matchesText('checklist before you start chrome extension invite inbox vault') && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  Owner Readiness Checklist
                </p>
                <ul className="space-y-2.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {[
                    'A WITHUS workspace with you as the Owner or Admin',
                    'Team members invited and active under Team',
                    'Your tool logins saved in Vaults (one vault per tool)',
                    'Workspace Gmail inbox connected under Integrations for email OTP codes',
                    'Five minutes to grant your first delegated session',
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-[#34C759] flex-shrink-0 mt-0.5" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  Collaborator Readiness Checklist
                </p>
                <ul className="space-y-2.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {[
                    'Your invite email from WITHUS to create your profile',
                    'Google Chrome browser on your computer',
                    'WithUs Vault extension signed in with your WITHUS account',
                    'Active delegated session granted by your workspace owner',
                    'No platform passwords to remember or write down',
                  ].map((line) => (
                    <li key={line} className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-[#34C759] flex-shrink-0 mt-0.5" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ────────────────── PART A · OWNER / ADMIN ────────────────── */}
      {(activeSection === 'owner' || showAllMatches) && (
        <div className="space-y-5">
          {matchesText('set up once team vaults integrations grant access sessions approvals audit log') && (
            <>
              {/* One-time setup */}
              <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Part A · Set Up Once
                  </span>
                  <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] mt-0.5">
                    Prepare your team, vaults, and inbox
                  </h2>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {[
                    {
                      step: 'Step 1 · Team',
                      title: 'Add your people',
                      desc: 'Open Team and invite each person who needs tool access. Only active team members appear when granting sessions.',
                      href: user ? '/settings/members' : null,
                      cta: 'Open Team',
                    },
                    {
                      step: 'Step 2 · Vaults',
                      title: 'Save each login once',
                      desc: 'Open Vaults, create a vault per tool (e.g. Vercel, GST), and save its login as a secret. Encrypted at rest with AES-256-GCM.',
                      href: user ? '/vaults' : null,
                      cta: 'Open Vaults',
                    },
                    {
                      step: 'Step 3 · Inbox',
                      title: 'Let WITHUS read OTP codes',
                      desc: 'Connect your workspace Gmail inbox under Integrations so WITHUS fetches 6-digit verification codes without sharing inbox access.',
                      href: user ? '/settings/integrations' : null,
                      cta: 'Open Integrations',
                    },
                  ].map((card) => (
                    <div
                      key={card.step}
                      className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-[#0071E3]">
                          {card.step}
                        </span>
                        <h3 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {card.title}
                        </h3>
                        <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                          {card.desc}
                        </p>
                      </div>
                      {card.href && (
                        <Link
                          href={card.href}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] hover:underline"
                        >
                          {card.cta} <ArrowRight className="w-3 h-3" />
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Grant Access 3 Steps */}
              <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                      Granting Access in 3 Steps
                    </span>
                    <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] mt-0.5">
                      Sessions → + Create Delegated Session
                    </h2>
                  </div>
                  {user && (
                    <Link
                      href="/sessions"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors self-start sm:self-auto"
                    >
                      <span>Open Sessions</span>
                      <ArrowRight className="w-3 h-3" />
                    </Link>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-2">
                    <span className="text-[11px] font-bold text-[#0071E3]">1 · Choose Who &amp; What</span>
                    <ul className="space-y-1.5 text-xs text-[#636366] dark:text-[#AEAEB2]">
                      <li>
                        <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Team Member:</strong> Pick who receives temporary access.
                      </li>
                      <li>
                        <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Resource Type:</strong> Pick Vault Secret, GitHub Repo, or Vercel Project.
                      </li>
                      <li>
                        <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Vault:</strong> Select the tool vault (e.g. Vercel).
                      </li>
                    </ul>
                  </div>

                  <div className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-2">
                    <span className="text-[11px] font-bold text-[#0071E3]">2 · Pick Login &amp; Mode</span>
                    <ul className="space-y-1.5 text-xs text-[#636366] dark:text-[#AEAEB2]">
                      <li>
                        <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Secret:</strong> Choose the saved account credential.
                      </li>
                      <li>
                        <strong className="text-[#34C759]">Browser Extension (Recommended):</strong> Autofills in Chrome; password stays hidden.
                      </li>
                      <li>
                        <strong className="text-[#FF9500]">Password Reveal:</strong> Shows raw password in portal only if required.
                      </li>
                      <li>
                        <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Access Mode:</strong> Full Access or Restricted modules.
                      </li>
                    </ul>
                  </div>

                  <div className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-2">
                    <span className="text-[11px] font-bold text-[#0071E3]">3 · Set Limits &amp; Grant</span>
                    <ul className="space-y-1.5 text-xs text-[#636366] dark:text-[#AEAEB2]">
                      <li>
                        <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Reason:</strong> Short audit note for why access was shared.
                      </li>
                      <li>
                        <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Expires In (Hours):</strong> Automatic timeout duration.
                      </li>
                      <li>
                        <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Max Reveals:</strong> Cap on how many times it can be used.
                      </li>
                      <li>
                        Click <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Grant Access</strong> — live immediately under Access I&apos;ve Granted.
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Control & Workspace Menu */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                    Stay in Control
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3.5 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-1">
                      <p className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">01 · Approve</p>
                      <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2]">
                        Review incoming collaborator requests under Approvals and customize limits before approving.
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-1">
                      <p className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">02 · Watch</p>
                      <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2]">
                        Track remaining time, use counts, and live extension presence under Sessions &amp; Activity.
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-1">
                      <p className="font-semibold text-[#FF3B30]">03 · Revoke (Kill-Switch)</p>
                      <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2]">
                        Need to stop a session early? Revoke in one click under Sessions — ends access immediately.
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-1">
                      <p className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">04 · Audit</p>
                      <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2]">
                        Audit Log permanently records every grant, autofill, reveal, and revocation.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                    Workspace Sidebar Map
                  </h3>
                  <div className="space-y-3">
                    {WORKSPACE_MENU.map((group) => (
                      <div key={group.category}>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-[#0071E3] mb-1">
                          {group.category}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                          {group.items.map((item) => (
                            <div key={item.name}>
                              <span className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                                {item.name}:
                              </span>{' '}
                              <span className="text-[#636366] dark:text-[#AEAEB2]">{item.desc}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ────────────────── PART B · COLLABORATOR ────────────────── */}
      {(activeSection === 'collaborator' || showAllMatches) && (
        <div className="space-y-5">
          {matchesText('collaborator invite chrome extension profile sign in otp session dos donts') && (
            <>
              {/* 5-step onboarding */}
              <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                      Part B · Collaborators, Freelancers, Agencies &amp; CAs
                    </span>
                    <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] mt-0.5">
                      Get started in 5 steps (One-time setup)
                    </h2>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={CHROME_STORE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-medium transition-colors"
                    >
                      <Puzzle className="w-3.5 h-3.5" />
                      <span>Get WithUs Vault</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    {user && (
                      <Link
                        href="/extension"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#D2D2D7] dark:border-[#38383A] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E]"
                      >
                        Extension Setup
                      </Link>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  {[
                    {
                      n: '01',
                      title: 'Check your email',
                      desc: 'Open your WITHUS invitation email and click Accept Invitation.',
                    },
                    {
                      n: '02',
                      title: 'Create your profile',
                      desc: 'Choose a password for WITHUS (or sign in if you already have one).',
                    },
                    {
                      n: '03',
                      title: 'Add the extension',
                      desc: 'Install WithUs Vault in Chrome from the Chrome Web Store.',
                    },
                    {
                      n: '04',
                      title: 'Log in to extension',
                      desc: 'Click the WITHUS toolbar icon and sign in with the same credentials.',
                    },
                    {
                      n: '05',
                      title: 'Open your platform',
                      desc: 'Visit the work tool (e.g. vercel.com/login) — extension handles login & code.',
                    },
                  ].map((step) => (
                    <div
                      key={step.n}
                      className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-1.5"
                    >
                      <span className="text-xs font-bold font-number text-[#0071E3]">
                        Step {step.n}
                      </span>
                      <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {step.title}
                      </p>
                      <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                        {step.desc}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Automatic Sign-in Flow + Visibility */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                    What Happens During Sign-In
                  </h3>
                  <ol className="space-y-2.5 text-xs text-[#636366] dark:text-[#AEAEB2]">
                    <li>
                      <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">1. Open the login page as usual:</strong> Navigate directly to the platform login screen (e.g. Vercel or GitHub).
                    </li>
                    <li>
                      <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">2. WITHUS recognises your session:</strong> You see &ldquo;WithUs session detected… Logging you in…&rdquo;.
                    </li>
                    <li>
                      <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">3. Credentials are autofilled:</strong> Email/username and password are filled automatically without revealing secrets.
                    </li>
                    <li>
                      <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">4. Email OTP handled automatically:</strong> For email-OTP tools, you see &ldquo;Fetching verification code…&rdquo; — WITHUS enters the code and completes login.
                    </li>
                  </ol>
                </div>

                <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold text-[#34C759] flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" /> You Get
                      </h4>
                      <ul className="space-y-1.5 text-[11px] text-[#636366] dark:text-[#AEAEB2]">
                        <li>• One-click sign-in to assigned tools</li>
                        <li>• Email verification codes entered automatically</li>
                        <li>• Live remaining time &amp; uses under My Delegated Access</li>
                      </ul>
                    </div>
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold text-[#FF3B30] flex items-center gap-1.5">
                        <XCircle className="w-4 h-4" /> Kept Hidden
                      </h4>
                      <ul className="space-y-1.5 text-[11px] text-[#636366] dark:text-[#AEAEB2]">
                        <li>• Raw password (unless Password Reveal was chosen)</li>
                        <li>• Email OTP code &amp; workspace inbox</li>
                        <li>• Anything to write down, copy, or leak</li>
                      </ul>
                    </div>
                  </div>
                  <div className="pt-3 border-t border-[#E5E5EA] dark:border-[#2C2C2E] text-[11px] text-[#636366] dark:text-[#AEAEB2]">
                    <strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">Session rules:</strong> Access is time-bound, use-limited (counted under Status / Uses), immediately revocable by your owner, and recorded in the workspace audit log.
                  </div>
                </div>
              </div>

              {/* Do's and Don'ts */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-2.5">
                  <h3 className="text-xs font-semibold text-[#248A3D] dark:text-[#30D158] uppercase tracking-wider">
                    Do&apos;s for Collaborators
                  </h3>
                  <ul className="space-y-2 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {[
                      'Stay logged in to WithUs Vault, then open the tool’s normal login page',
                      'Ask only for the access and hours the job needs',
                      'Give a clear reason when requesting access',
                      'Check My Delegated Access on the Sessions page for remaining time and uses',
                      'Let your owner know when work finishes so the session can be closed',
                    ].map((d) => (
                      <li key={d} className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-[#34C759] flex-shrink-0 mt-0.5" />
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-2.5">
                  <h3 className="text-xs font-semibold text-[#FF3B30] uppercase tracking-wider">
                    Don&apos;ts for Collaborators
                  </h3>
                  <ul className="space-y-2 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {[
                      'Do not ask for the password or OTP code over chat or email',
                      'Do not save delegated logins inside your personal Chrome password manager',
                      'Do not share your WITHUS account or signed-in browser profile',
                      'Do not change the tool’s password, recovery email, or 2FA settings',
                      'Do not attempt to use access after it has expired or been revoked',
                    ].map((d) => (
                      <li key={d} className="flex items-start gap-2">
                        <XCircle className="w-4 h-4 text-[#FF3B30] flex-shrink-0 mt-0.5" />
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ────────────────── PART C · REFERENCE ────────────────── */}
      {(activeSection === 'reference' || showAllMatches) && (
        <div className="space-y-5">
          {/* Supported Platforms */}
          {matchesText(
            'platforms github vercel godaddy gmail shopify stripe razorpay linkedin mca gst udyam income tax',
          ) && (
            <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0071E3]">
                    Part C · Supported Platforms
                  </span>
                  <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] mt-0.5">
                    Works with 12 supported platforms your business uses
                  </h2>
                </div>
                <span className="text-[11px] font-medium text-[#636366] dark:text-[#AEAEB2]">
                  Free: 2 platforms · Pro &amp; Business: All 12
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {PLATFORM_GROUPS.map((g) => (
                  <div
                    key={g.group}
                    className="p-3.5 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-2"
                  >
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                      {g.group}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {g.items.map((item) => (
                        <span
                          key={item}
                          className="px-2 py-1 rounded-md bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#38383A] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7]"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Security Built In */}
          {matchesText('security aes-256-gcm envelope argon2id https tls audit') && (
            <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#0071E3]" /> Security, Built In at Every Layer
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {[
                  { icon: Lock, title: 'AES-256-GCM', desc: 'Logins encrypted before database storage.' },
                  { icon: KeyRound, title: 'Envelope Keys', desc: 'Each credential uses its own wrapped key.' },
                  { icon: Users, title: 'Controlled Access', desc: 'Role-based, time-bound, and revocable.' },
                  { icon: Puzzle, title: 'Secure Extension', desc: 'Autofills logins while passwords stay hidden.' },
                  { icon: FileText, title: 'Audit Logs', desc: 'Every grant, reveal, and session logged.' },
                  { icon: Shield, title: 'HTTPS / TLS', desc: 'All portal, API, and extension traffic encrypted.' },
                  { icon: UserCheck, title: 'Argon2id', desc: 'Strong memory-hard hashing for account passwords.' },
                  { icon: Sparkles, title: 'In Short', desc: 'Your team gets in. Your passwords stay with you.' },
                ].map((s) => (
                  <div
                    key={s.title}
                    className="p-3.5 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-1"
                  >
                    <s.icon className="w-3.5 h-3.5 text-[#0071E3]" />
                    <p className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">{s.title}</p>
                    <p className="text-[11px] text-[#636366] dark:text-[#AEAEB2]">{s.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Troubleshooting */}
          {matchesText('troubleshooting invite spam autofill otp revoke offboard') && (
            <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
              <div className="px-5 py-3.5 border-b border-[#E5E5EA] dark:border-[#2C2C2E]">
                <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Troubleshooting: If Something Does Not Work
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E] text-xs">
                  <thead className="bg-[#F5F5F7]/70 dark:bg-[#2C2C2E]/40">
                    <tr>
                      <th className="px-5 py-2.5 text-left text-[11px] font-semibold text-[#86868B] uppercase tracking-wider">
                        Problem
                      </th>
                      <th className="px-5 py-2.5 text-left text-[11px] font-semibold text-[#86868B] uppercase tracking-wider">
                        What to Do
                      </th>
                      <th className="px-5 py-2.5 text-right text-[11px] font-semibold text-[#86868B] uppercase tracking-wider">
                        Who Fixes It
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5EA] dark:divide-[#2C2C2E]">
                    {TROUBLESHOOTING_ROWS.map((row) => (
                      <tr key={row.problem}>
                        <td className="px-5 py-3 font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] whitespace-nowrap">
                          {row.problem}
                        </td>
                        <td className="px-5 py-3 text-[#636366] dark:text-[#AEAEB2] leading-relaxed">
                          {row.action}
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-md bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[10px] font-semibold uppercase text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {row.who}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* FAQ */}
          {matchesText('faq password reveal revoke audit expire otp data safe') && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {FAQ_ITEMS.map((item) => (
                <div
                  key={item.q}
                  className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-1.5"
                >
                  <h3 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] flex items-center gap-1.5">
                    <HelpCircle className="w-3.5 h-3.5 text-[#0071E3] flex-shrink-0" />
                    <span>{item.q}</span>
                  </h3>
                  <p className="text-xs text-[#636366] dark:text-[#AEAEB2] leading-relaxed">{item.a}</p>
                </div>
              ))}
            </div>
          )}

          {/* One-page Cheat Sheet */}
          {matchesText('cheat sheet steps owner collaborator') && (
            <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-5 shadow-[0_1px_3px_rgba(0,0,0,0.03)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93]">
                  Quick Reference · WITHUS on One Page
                </h2>
                <a
                  href={GUIDE_PDF_PATH}
                  download="WITHUS-User-Guide.pdf"
                  className="text-xs font-medium text-[#0071E3] hover:underline inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> Download PDF
                </a>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Owner · Give Access in 5 Steps
                  </p>
                  <ol className="space-y-1.5 text-[#636366] dark:text-[#AEAEB2]">
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">1. Set up:</strong> Add people under Team. Save logins in Vaults.</li>
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">2. Open the form:</strong> Sessions → + Create Delegated Session.</li>
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">3. Choose:</strong> Team member → Vault Secret → Vault → Secret.</li>
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">4. Limit:</strong> Browser Extension · Expiry in hours · Max Reveals.</li>
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">5. Grant &amp; watch:</strong> Grant Access, monitor Sessions, revoke anytime.</li>
                  </ol>
                </div>

                <div className="p-4 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E]/60 border border-[#E5E5EA] dark:border-[#38383A] space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    Collaborator · Get Started in 5 Steps
                  </p>
                  <ol className="space-y-1.5 text-[#636366] dark:text-[#AEAEB2]">
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">1. Check your email:</strong> Open the WITHUS invite and click the link.</li>
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">2. Create profile:</strong> Pick a WITHUS password, or sign in.</li>
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">3. Add extension:</strong> Install WithUs Vault from the Chrome Web Store.</li>
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">4. Log in to extension:</strong> Use your same WITHUS email and password.</li>
                    <li><strong className="text-[#1D1D1F] dark:text-[#F5F5F7]">5. Open your platform:</strong> The extension autofills login &amp; OTP automatically.</li>
                  </ol>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Support Footer */}
      <div className="rounded-xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-4 shadow-[0_1px_3px_rgba(0,0,0,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs text-[#636366] dark:text-[#AEAEB2]">
          <Mail className="w-4 h-4 text-[#0071E3] flex-shrink-0" />
          <span>
            Questions about your workspace? Contact{' '}
            <a href="mailto:support@makewithus.in" className="text-[#0071E3] font-medium hover:underline">
              support@makewithus.in
            </a>{' '}
            or{' '}
            <a href="mailto:contact@makewithus.in" className="text-[#0071E3] font-medium hover:underline">
              contact@makewithus.in
            </a>
            .
          </span>
        </div>
        <a
          href={GUIDE_PDF_PATH}
          download="WITHUS-User-Guide.pdf"
          className="text-xs font-medium text-[#0071E3] hover:underline inline-flex items-center gap-1 flex-shrink-0"
        >
          <BookOpen className="w-3.5 h-3.5" /> Save PDF Copy
        </a>
      </div>
    </div>
  );
}
