'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Loader2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Shield,
  Clock,
  FileText,
  ArrowRight,
  MonitorSmartphone,
  // Building2,
  AlertCircle,
} from 'lucide-react';
import type { AuthProvidersAvailability /* , SsoDiscoverResponse */ } from '@repo/types';
import Link from 'next/link';
import { apiClient } from '../../lib/api/client';
import { applySessionWithPreferredOrg } from '../../lib/auth/session';
import { organizationsApi } from '../../lib/api/organizations';
import { useToast } from '../../components/common/Toast';
import { useAuth } from '../../lib/auth/AuthContext';

const AUTH_FALLBACK_ERROR = 'Sign-in could not be completed. Please try again.';

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  google_cancelled: 'Google sign-in was cancelled.',
  google_failed: 'Google sign-in could not be completed. Please try again.',
  google_state_mismatch: 'Your Google sign-in session expired. Please try again.',
  google_email_unverified: 'Your Google account email is not verified.',
  google_not_configured: 'Google sign-in is not available right now.',
  microsoft_cancelled: 'Microsoft sign-in was cancelled.',
  microsoft_failed: 'Microsoft sign-in could not be completed. Please try again.',
  microsoft_state_mismatch: 'Your Microsoft sign-in session expired. Please try again.',
  microsoft_email_unverified: 'Your Microsoft account email is not verified.',
  microsoft_not_configured: 'Microsoft sign-in is not available in this environment.',
  github_cancelled: 'GitHub sign-in was cancelled.',
  github_failed: 'GitHub sign-in could not be completed. Please try again.',
  github_state_mismatch: 'Your GitHub sign-in session expired. Please try again.',
  github_email_unverified: 'Please verify a primary email address on your GitHub account.',
  github_not_configured: 'GitHub sign-in is not available in this environment.',
  sso_cancelled: 'Company SSO sign-in was cancelled.',
  sso_failed: 'Company SSO sign-in could not be completed. Please try again.',
  sso_state_mismatch: 'Your Company SSO session expired. Please try again.',
  sso_email_unverified: 'Your identity provider did not share a verified work email.',
  sso_not_configured: 'Company SSO is not enabled for your email domain.',
  sso_domain_mismatch:
    'Your signed-in account domain does not match this company’s configured SSO domain.',
  sso_user_not_invited:
    'You have not been invited to this workspace yet. Ask your workspace owner for an invite.',
  sso_seat_limit_reached:
    'This workspace has reached its seat limit. Ask your workspace owner to upgrade or free a seat.',
  account_disabled: 'This account has been deactivated. Contact your administrator.',
  invite_invalid: 'This invitation is invalid or has expired. Ask your admin to resend it.',
  invite_email_mismatch:
    'This invitation was sent to a different email. Sign in with the invited account.',
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { refreshContext } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [keepSignedIn, setKeepSignedIn] = useState(true);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [authBannerError, setAuthBannerError] = useState('');
  const [providers, setProviders] = useState<AuthProvidersAvailability | null>(null);
  const [loginMode, setLoginMode] = useState<'password' | 'otp'>('password');
  const [otpStep, setOtpStep] = useState<'email' | 'code'>('email');
  const [otpCode, setOtpCode] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  /* Temporarily disabled: Company SSO / Okta login state & handlers
  const [ssoOpen, setSsoOpen] = useState(false);
  const [ssoEmail, setSsoEmail] = useState('');
  const [ssoLoading, setSsoLoading] = useState(false);
  const [ssoError, setSsoError] = useState('');
  */

  const redirectParam = searchParams.get('redirect') || '';
  const isDisplaced = searchParams.get('reason') === 'displaced';

  // Fetch configured OAuth providers (non-blocking).
  useEffect(() => {
    apiClient
      .get<AuthProvidersAvailability>('/auth/providers')
      .then(({ data }) => {
        if (data) setProviders(data);
      })
      .catch(() => {
        // Keep buttons visible with safe default handling on click
      });
  }, []);

  // External OAuth / SSO failures arrive as fixed codes; only mapped copy is ever shown.
  useEffect(() => {
    const errorParam = searchParams.get('error');
    if (!errorParam) return;
    const mapped = AUTH_ERROR_MESSAGES[errorParam] ?? AUTH_FALLBACK_ERROR;
    setAuthBannerError(mapped);
    toast('error', mapped);

    // Drop the code from the URL so a refresh doesn't re-show the toast.
    const params = new URLSearchParams(searchParams.toString());
    params.delete('error');
    const query = params.toString();
    router.replace(query ? `/login?${query}` : '/login');
  }, [searchParams, toast, router]);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = setTimeout(() => setOtpCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [otpCooldown]);

  const startOAuth = (provider: 'google' | 'microsoft' | 'github') => {
    const target = redirectParam
      ? `/api/v1/auth/${provider}?redirect=${encodeURIComponent(redirectParam)}`
      : `/api/v1/auth/${provider}`;
    window.location.href = target;
  };

  /* Temporarily disabled: Company SSO / Okta discovery handlers
  const handleOpenCompanySso = () => {
    setSsoError('');
    if (!ssoEmail && email.includes('@')) {
      setSsoEmail(email.trim());
    }
    setSsoOpen((prev) => !prev);
  };

  const handleSsoDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = ssoEmail.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setSsoError('Enter your work email address (e.g. name@company.com).');
      return;
    }
    setSsoLoading(true);
    setSsoError('');
    try {
      const qs = redirectParam
        ? `?redirect=${encodeURIComponent(redirectParam)}`
        : '';
      const { data } = await apiClient.post<SsoDiscoverResponse>(
        `/auth/sso/discover${qs}`,
        { email: trimmed },
      );
      if (data?.enabled && data.loginUrl) {
        window.location.href = data.loginUrl;
        return;
      }
      setSsoError(
        'No Company SSO is configured for that email domain. Sign in with password or ask your workspace owner.',
      );
    } catch (err: unknown) {
      setSsoError(
        err instanceof Error
          ? err.message
          : 'Could not look up Company SSO for that email.',
      );
    } finally {
      setSsoLoading(false);
    }
  };
  */

  const completeLoginSession = async (data: {
    user?: { fullName?: string; isSuperAdmin?: boolean; [k: string]: unknown };
    organization?: Record<string, unknown> | null;
  }) => {
    if (!data?.user) {
      toast('error', 'Invalid response from server. Please try again.');
      return;
    }
    const sessionUser = {
      ...data.user,
      isSuperAdmin: data.user.isSuperAdmin ?? false,
    };
    await applySessionWithPreferredOrg(
      sessionUser as Parameters<typeof applySessionWithPreferredOrg>[0],
      data.organization as Parameters<typeof applySessionWithPreferredOrg>[1],
      () => organizationsApi.getMemberships(),
      redirectParam.includes('/invite/'),
    );
    refreshContext();
    toast('success', `Welcome back, ${data.user?.fullName?.split(' ')[0] || 'there'}!`);
    if (data.user.isSuperAdmin) {
      router.push('/superadmin');
    } else {
      router.push(redirectParam || '/dashboard');
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!email.trim()) {
      toast('warning', 'Please enter your email address.');
      return;
    }
    if (!password.trim()) {
      toast('warning', 'Please enter your password.');
      return;
    }

    setLoading(true);
    try {
      const response = await apiClient.post('/auth/login', { email, password });
      await completeLoginSession(response.data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Login failed. Please try again.';
      toast('error', msg);
    } finally {
      setLoading(false);
    }
  };

  const requestEmailOtpCode = async () => {
    const trimmed = email.trim();
    if (!trimmed) {
      toast('warning', 'Please enter your email address.');
      return;
    }
    setLoading(true);
    setAuthBannerError('');
    try {
      const { data } = await apiClient.post<{
        success: boolean;
        message: string;
        cooldownSeconds?: number;
      }>('/auth/email-otp/request', { email: trimmed });
      setOtpStep('code');
      setOtpCode('');
      setOtpCooldown(data?.cooldownSeconds ?? 60);
      toast('success', "If you don't get a code, wait a minute or use your password.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not send sign-in code. Please try again.';
      toast('error', msg);
    } finally {
      setLoading(false);
    }
  };

  const handleOtpDigitChange = (index: number, raw: string) => {
    const digits = raw.replace(/\D/g, '');
    if (!digits) {
      setOtpCode(otpCode.slice(0, index) + otpCode.slice(index + 1));
      return;
    }
    if (digits.length > 1) {
      const start = digits.length >= 6 ? 0 : Math.min(index, otpCode.length);
      const next = (
        otpCode.slice(0, start) +
        digits +
        otpCode.slice(start + digits.length)
      ).slice(0, 6);
      setOtpCode(next);
      otpInputRefs.current[Math.min(start + digits.length, 5)]?.focus();
      return;
    }
    const targetIdx = Math.min(index, otpCode.length);
    const next = (
      otpCode.slice(0, targetIdx) +
      digits +
      otpCode.slice(targetIdx + 1)
    ).slice(0, 6);
    setOtpCode(next);
    if (targetIdx < 5) otpInputRefs.current[targetIdx + 1]?.focus();
  };

  const handleOtpKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (e.key === 'Backspace' && !otpCode[index] && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (
    index: number,
    e: React.ClipboardEvent<HTMLInputElement>,
  ) => {
    e.preventDefault();
    const digits = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!digits) return;
    if (digits.length >= 6) {
      setOtpCode(digits);
      otpInputRefs.current[5]?.focus();
      return;
    }
    const start = Math.min(index, otpCode.length);
    const next = (
      otpCode.slice(0, start) +
      digits +
      otpCode.slice(start + digits.length)
    ).slice(0, 6);
    setOtpCode(next);
    otpInputRefs.current[Math.min(start + digits.length, 5)]?.focus();
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpStep === 'email') {
      await requestEmailOtpCode();
      return;
    }
    const cleanCode = otpCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      toast('warning', 'Enter the 6-digit code sent to your email.');
      return;
    }
    setLoading(true);
    setAuthBannerError('');
    try {
      const response = await apiClient.post('/auth/email-otp/verify', {
        email: email.trim(),
        code: cleanCode,
      });
      await completeLoginSession(response.data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invalid or expired sign-in code.';
      setAuthBannerError(msg);
      toast('error', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen min-h-[100dvh] w-full relative flex flex-col overflow-x-hidden text-white font-geist antialiased selection:bg-white selection:text-zinc-950">
      {/* WithUs Hero Rainbow Blue Atmosphere */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden bg-gradient-to-b from-[#2b416c] to-[#5879b0]">
        <picture>
          <source srcSet="/shadow-bg.webp" type="image/webp" />
          <img
            src="/shadow-bg.png"
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover mix-blend-color-burn opacity-70"
          />
        </picture>
        <picture>
          <source srcSet="/sun-halo.webp" type="image/webp" />
          <img
            src="/sun-halo.png"
            alt=""
            className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-center opacity-90 mix-blend-screen"
          />
        </picture>
        <div
          className="pointer-events-none absolute h-screen w-[16rem] rounded-full right-[24rem] top-0 rotate-45 opacity-40"
          style={{
            background: '#ffffff',
            boxShadow: '0 6.719px 50.393px 0 #ffffff inset',
            filter: 'blur(200px)',
          }}
        />
      </div>

      {/* Top Navbar */}
      <header className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 flex items-center justify-between relative z-20 shrink-0">
        {/* Logo */}
        <Link href="/" className="flex items-center hover:opacity-90 transition-opacity group">
          <img
            src="/withus_white_full.png"
            alt="WithUs"
            className="h-8 sm:h-9 w-auto object-contain select-none group-hover:scale-105 transition-transform"
          />
        </Link>

        {/* Right Switcher */}
        <div className="flex items-center gap-2 text-xs">
          <Link
            href={redirectParam ? `/register?redirect=${encodeURIComponent(redirectParam)}` : '/register'}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border border-white/30 hover:border-white/70 hover:bg-white/10 text-white font-medium transition-all shadow-sm backdrop-blur-md"
          >
            <span>{redirectParam?.includes('/invite') ? 'Create Account' : 'Create Workspace'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </header>

      {/* Main Two-Sided Content Area */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-3 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
        {/* Left Column: Product Showcase */}
        <div className="lg:col-span-6 xl:col-span-7 flex flex-col justify-center space-y-6 sm:space-y-7 select-none max-w-xl mx-auto lg:mx-0 text-center lg:text-left">
          {/* Badge: Thin line + uppercase tracking text */}
          <div className="flex items-center gap-3 justify-center lg:justify-start">
            <div className="w-9 h-[1.5px] bg-white/60" />
            <span className="text-xs font-bold tracking-[0.22em] uppercase text-white/90">
              DELEGATED ACCESS PLATFORM
            </span>
          </div>

          {/* Main Headline with font-geist */}
          <h1 className="font-geist text-4xl sm:text-5xl lg:text-[56px] font-medium tracking-tight text-white leading-[1.08] drop-shadow-[0_2px_12px_rgba(0,0,0,0.35)]">
            Give access<br />
            without giving<br />
            away <span className="text-sky-300 drop-shadow-[0_0_24px_rgba(125,211,252,0.45)]">control.</span>
          </h1>

          {/* Subtitle */}
          <p className="text-sm sm:text-base lg:text-[17px] text-white/90 leading-relaxed font-normal max-w-lg mx-auto lg:mx-0 drop-shadow-[0_1px_4px_rgba(0,0,0,0.3)]">
            Manage delegated access to GitHub, Vercel, Stripe, and government portals with scoped sessions, automatic OTP extraction, and zero raw credential exposure.
          </p>

          {/* 4 Feature Items Stacked Vertically with Subtitles */}
          <div className="space-y-4 pt-1 max-w-md mx-auto lg:mx-0 text-left">
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-white/[0.12] border border-white/20 flex items-center justify-center flex-shrink-0 shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]">
                <Lock className="w-4 h-4 text-white" />
              </div>
              <div>
                <p className="text-sm sm:text-[15px] font-medium text-white tracking-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)]">Passwordless access</p>
                <p className="text-xs sm:text-[13px] text-white/80 font-medium">No shared credentials</p>
              </div>
            </div>

            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-white/[0.12] border border-white/20 flex items-center justify-center flex-shrink-0 shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]">
                <Shield className="w-4 h-4 text-white" />
              </div>
              <div>
                <p className="text-sm sm:text-[15px] font-medium text-white tracking-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)]">Scoped permissions</p>
                <p className="text-xs sm:text-[13px] text-white/80 font-medium">Least privilege access</p>
              </div>
            </div>

            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-white/[0.12] border border-white/20 flex items-center justify-center flex-shrink-0 shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]">
                <Clock className="w-4 h-4 text-white" />
              </div>
              <div>
                <p className="text-sm sm:text-[15px] font-medium text-white tracking-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)]">Auto expiry sessions</p>
                <p className="text-xs sm:text-[13px] text-white/80 font-medium">Time-bound access</p>
              </div>
            </div>

            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-white/[0.12] border border-white/20 flex items-center justify-center flex-shrink-0 shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]">
                <FileText className="w-4 h-4 text-white" />
              </div>
              <div>
                <p className="text-sm sm:text-[15px] font-medium text-white tracking-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)]">Immutable audit trails</p>
                <p className="text-xs sm:text-[13px] text-white/80 font-medium">Complete session logs</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Premium Frosted Glass Card */}
        <div className="lg:col-span-6 xl:col-span-5 flex justify-center w-full">
          <div className="w-full max-w-[430px] rounded-[32px] p-6 sm:p-9 lg:py-7 bg-white/[0.10] backdrop-blur-2xl border border-white/25 shadow-[0_28px_60px_-12px_rgba(0,0,0,0.45),inset_0_1px_1px_rgba(255,255,255,0.35)] text-white">
            {/* Card Header with Logo */}
            <div className="text-center mb-6 lg:mb-5">
              <div className="flex justify-center mb-3">
                <img
                  src="/withus_white_full.png"
                  alt="WithUs"
                  className="h-7 sm:h-8 w-auto object-contain select-none"
                />
              </div>
              <h2 className="text-2xl sm:text-[26px] font-medium tracking-tight text-white">
                {loginMode === 'otp'
                  ? otpStep === 'code'
                    ? 'Check your email'
                    : 'Sign in with code'
                  : 'Welcome back'}
              </h2>
              <p className="text-xs sm:text-sm text-white/80 mt-1 font-normal">
                {loginMode === 'otp'
                  ? otpStep === 'code'
                    ? 'Enter the 6-digit verification code'
                    : "We'll send a one-time code to your inbox"
                  : 'Sign in to your workspace'}
              </p>
            </div>

            {/* Invite Banner */}
            {redirectParam?.includes('/invite') && (
              <div className="mb-5 p-3.5 bg-white/15 border border-white/25 rounded-2xl text-center text-xs leading-relaxed">
                <p className="text-white font-medium mb-0.5">Invited to join a workspace?</p>
                <p className="text-white/80 text-[11px]">
                  Sign in with your invited email, or{' '}
                  <Link href={`/register?redirect=${encodeURIComponent(redirectParam)}`} className="text-white font-medium underline underline-offset-2">
                    create an account
                  </Link>.
                </p>
              </div>
            )}

            {/* Displaced Banner */}
            {isDisplaced && (
              <div className="mb-5 p-3.5 bg-amber-500/20 border border-amber-500/30 rounded-2xl text-xs leading-relaxed">
                <div className="flex items-start gap-2.5">
                  <MonitorSmartphone className="w-4 h-4 text-amber-300 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium text-amber-200">Active on another device</p>
                    <p className="text-amber-200/80 text-[11px]">
                      Your account was opened elsewhere. Sign in again to resume.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* External Auth Error Banner */}
            {authBannerError && (
              <div role="alert" className="mb-4 p-3 bg-rose-500/20 border border-rose-400/35 rounded-2xl text-xs flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-200 flex-shrink-0 mt-0.5" />
                <p className="text-rose-100 leading-snug">{authBannerError}</p>
              </div>
            )}

            {/* Form */}
            <form
              onSubmit={loginMode === 'password' ? handleLogin : handleOtpSubmit}
              className="space-y-4"
            >
              {/* Email Address (hidden in OTP code step — replaced by compact recipient chip) */}
              {!(loginMode === 'otp' && otpStep === 'code') && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-white/90">
                    EMAIL ADDRESS
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-white/70" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      style={{ colorScheme: 'dark' }}
                      className="w-full h-11 pl-10 pr-4 bg-white/[0.12] hover:bg-white/[0.16] focus:bg-white/[0.20] border border-white/25 focus:border-white/60 focus:ring-2 focus:ring-white/20 rounded-full text-sm font-medium text-white placeholder:text-white/50 focus:outline-none transition-all shadow-[inset_0_1px_2px_rgba(0,0,0,0.15)] [color-scheme:dark]"
                      placeholder="name@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {loginMode === 'password' ? (
                <>
                  {/* Password */}
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-white/90">
                      PASSWORD
                    </label>
                    <div className="relative">
                      <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-white/70" />
                      <input
                        type={showPassword ? "text" : "password"}
                        required
                        autoComplete="current-password"
                        style={{ colorScheme: 'dark' }}
                        className="w-full h-11 pl-10 pr-10 bg-white/[0.12] hover:bg-white/[0.16] focus:bg-white/[0.20] border border-white/25 focus:border-white/60 focus:ring-2 focus:ring-white/20 rounded-full text-sm font-medium text-white placeholder:text-white/50 focus:outline-none transition-all shadow-[inset_0_1px_2px_rgba(0,0,0,0.15)] [color-scheme:dark]"
                        placeholder="••••••••"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-white/70 hover:text-white transition-colors"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Keep me signed in & Forgot Password */}
                  <div className="flex items-center justify-between text-xs pt-0.5">
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={keepSignedIn}
                        onChange={(e) => setKeepSignedIn(e.target.checked)}
                        className="w-4 h-4 rounded bg-white/10 border-white/30 text-zinc-950 focus:ring-0 cursor-pointer"
                      />
                      <span className="text-white/90 font-medium">Keep me signed in</span>
                    </label>

                    <Link
                      href="/forgot-password"
                      className="text-white/90 hover:text-white transition-colors font-medium hover:underline"
                    >
                      Forgot password?
                    </Link>
                  </div>

                  {/* Submit CTA Button */}
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full h-12 mt-2 bg-white hover:bg-white/95 active:scale-[0.99] text-zinc-950 font-bold text-xs uppercase tracking-wider rounded-full shadow-[0_4px_20px_rgba(255,255,255,0.2)] hover:shadow-[0_6px_25px_rgba(255,255,255,0.35)] transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <><Loader2 className="w-4 h-4 animate-spin text-zinc-950" /> Signing in...</>
                    ) : (
                      <>Sign In <ArrowRight className="w-4 h-4" /></>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setAuthBannerError('');
                      setOtpStep('email');
                      setOtpCode('');
                      setLoginMode('otp');
                    }}
                    className="w-full h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/20 flex items-center justify-center gap-2 transition-all shadow-sm active:scale-[0.98] text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    <Mail className="w-4 h-4 text-white/85" />
                    <span>Sign in with email code</span>
                  </button>
                </>
              ) : (
                <>
                  {otpStep === 'code' && (
                    <div className="space-y-4">
                      {/* Compact Recipient Chip with inline Change */}
                      <div className="flex items-center justify-between gap-2.5 pl-3.5 pr-1.5 py-1.5 rounded-full bg-white/[0.10] border border-white/20">
                        <div className="flex items-center gap-2 min-w-0">
                          <Mail className="w-3.5 h-3.5 text-white/70 flex-shrink-0" />
                          <span className="text-xs font-medium text-white truncate">
                            {email}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => {
                            setOtpStep('email');
                            setOtpCode('');
                            setAuthBannerError('');
                          }}
                          className="flex-shrink-0 px-3 py-1 rounded-full bg-white/[0.14] hover:bg-white/[0.24] text-[11px] font-semibold text-white transition-colors cursor-pointer disabled:opacity-50"
                        >
                          Change
                        </button>
                      </div>

                      {/* 6 Modular Frosted-Glass Digit Boxes */}
                      <div className="space-y-2">
                        <label className="block text-[11px] font-bold uppercase tracking-wider text-white/90">
                          VERIFICATION CODE
                        </label>
                        <div
                          role="group"
                          aria-label="6-digit sign-in code"
                          className="grid grid-cols-6 gap-2 sm:gap-2.5"
                        >
                          {Array.from({ length: 6 }, (_, idx) => {
                            const digit = otpCode[idx] ?? '';
                            return (
                              <input
                                key={idx}
                                ref={(el) => {
                                  otpInputRefs.current[idx] = el;
                                }}
                                type="text"
                                aria-label={`Digit ${idx + 1} of 6`}
                                inputMode="numeric"
                                autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                                autoFocus={idx === 0}
                                style={{ colorScheme: 'dark' }}
                                className={`w-full h-12 rounded-xl text-center font-geist tabular-nums text-lg font-semibold text-white backdrop-blur-sm border focus:outline-none focus:bg-white/[0.20] focus:border-white/75 focus:ring-2 focus:ring-white/25 transition-all shadow-[inset_0_1px_2px_rgba(0,0,0,0.16)] [color-scheme:dark] ${
                                  digit
                                    ? 'bg-white/[0.16] border-white/45'
                                    : 'bg-white/[0.10] hover:bg-white/[0.14] border-white/25'
                                }`}
                                value={digit}
                                onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                                onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                                onPaste={(e) => handleOtpPaste(idx, e)}
                              />
                            );
                          })}
                        </div>
                        <p className="text-xs text-white/70 font-normal text-center pt-0.5 leading-snug">
                          Expires in 10 min · Wait a minute if not received.
                        </p>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full h-12 mt-1 bg-white hover:bg-white/95 active:scale-[0.99] text-zinc-950 font-bold text-xs uppercase tracking-wider rounded-full shadow-[0_4px_20px_rgba(255,255,255,0.2)] hover:shadow-[0_6px_25px_rgba(255,255,255,0.35)] transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-zinc-950" />
                        {otpStep === 'email' ? 'Sending code...' : 'Verifying...'}
                      </>
                    ) : otpStep === 'email' ? (
                      'Send 6-digit code'
                    ) : (
                      'Verify & Sign In'
                    )}
                  </button>

                  {/* Balanced 2-sided footer actions */}
                  <div className="flex items-center justify-between text-xs px-1 pt-1.5 pb-1">
                    {otpStep === 'code' ? (
                      <button
                        type="button"
                        disabled={loading || otpCooldown > 0}
                        onClick={requestEmailOtpCode}
                        className="inline-flex items-center gap-1.5 text-white/90 hover:text-white font-medium hover:underline disabled:text-white/60 disabled:no-underline cursor-pointer disabled:cursor-default tabular-nums"
                      >
                        {otpCooldown > 0 ? (
                          <>
                            <Clock className="w-3.5 h-3.5 text-white/55" />
                            <span>Resend in {otpCooldown}s</span>
                          </>
                        ) : (
                          <span>Resend code</span>
                        )}
                      </button>
                    ) : (
                      <span className="text-xs font-normal text-white/70">
                        Existing WITHUS accounts only
                      </span>
                    )}

                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setAuthBannerError('');
                        setOtpCode('');
                        setOtpStep('email');
                        setLoginMode('password');
                      }}
                      className="text-xs text-white/90 hover:text-white font-medium hover:underline cursor-pointer disabled:opacity-50"
                    >
                      Use password
                    </button>
                  </div>
                </>
              )}

              {/* Social OAuth & Company SSO */}
              <div className={`flex items-center ${loginMode === 'otp' ? 'my-5' : 'my-4'}`}>
                <div className="flex-1 border-t border-white/20" />
                <span className="px-3 text-[10px] font-bold tracking-[0.15em] text-white/60 uppercase shrink-0 select-none">
                  OR CONTINUE WITH
                </span>
                <div className="flex-1 border-t border-white/20" />
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => startOAuth('google')}
                  className="h-11 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/20 flex items-center justify-center gap-2 transition-all shadow-sm active:scale-[0.98] text-xs font-semibold text-white cursor-pointer"
                  title={
                    providers && !providers.google
                      ? 'Google sign-in is not configured'
                      : 'Continue with Google'
                  }
                >
                  <div className="w-5 h-5 rounded-full bg-white flex items-center justify-center shadow-xs flex-shrink-0">
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                      />
                    </svg>
                  </div>
                  <span className="truncate">Google</span>
                </button>

                <button
                  type="button"
                  onClick={() => startOAuth('microsoft')}
                  className="h-11 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/20 flex items-center justify-center gap-2 transition-all shadow-sm active:scale-[0.98] text-xs font-semibold text-white cursor-pointer"
                  title={
                    providers && !providers.microsoft
                      ? 'Microsoft sign-in is not configured'
                      : 'Continue with Microsoft'
                  }
                >
                  <div className="w-5 h-5 rounded-full bg-white flex items-center justify-center shadow-xs flex-shrink-0">
                    <svg className="w-3 h-3" viewBox="0 0 21 21">
                      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
                      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
                      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
                      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
                    </svg>
                  </div>
                  <span className="truncate">Microsoft</span>
                </button>

                <button
                  type="button"
                  onClick={() => startOAuth('github')}
                  className="h-11 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/20 flex items-center justify-center gap-2 transition-all shadow-sm active:scale-[0.98] text-xs font-semibold text-white cursor-pointer"
                  title={
                    providers && !providers.github
                      ? 'GitHub sign-in is not configured'
                      : 'Continue with GitHub'
                  }
                >
                  <div className="w-5 h-5 rounded-full bg-white flex items-center justify-center shadow-xs flex-shrink-0">
                    <svg className="w-4 h-4 text-[#181717]" fill="currentColor" viewBox="2.75 4.85 18.5 18.5" aria-hidden="true">
                      <path
                        d="M8.839 21.521c.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 018.839 21.521z"
                      />
                    </svg>
                  </div>
                  <span className="truncate">GitHub</span>
                </button>
              </div>

              {/* Temporarily disabled: Company SSO / Okta login UI
              <button
                type="button"
                onClick={handleOpenCompanySso}
                className="w-full h-11 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/20 flex items-center justify-center gap-2.5 transition-all shadow-sm active:scale-[0.98] text-xs font-semibold text-white tracking-wide cursor-pointer"
              >
                <Building2 className="w-4 h-4 text-sky-200" />
                <span>Sign in with Company SSO</span>
              </button>
              */}
            </form>

            {/* Temporarily disabled: Enterprise SSO Domain Discovery Panel
            {ssoOpen && (
              <form
                onSubmit={handleSsoDiscover}
                className="mt-4 p-4 rounded-2xl bg-white/[0.10] border border-white/25 space-y-3"
              >
                <div>
                  <p className="text-xs font-semibold text-white">
                    Company Single Sign-On
                  </p>
                  <p className="text-[11px] text-white/75 mt-0.5 leading-snug">
                    Enter your work email to open your company’s Okta, Microsoft Entra, or SAML login.
                  </p>
                </div>
                <input
                  type="email"
                  required
                  style={{ colorScheme: 'dark' }}
                  placeholder="you@company.com"
                  value={ssoEmail}
                  onChange={(e) => {
                    setSsoEmail(e.target.value);
                    setSsoError('');
                  }}
                  className="w-full h-10 px-4 bg-white/[0.12] border border-white/25 focus:border-white/60 rounded-full text-xs font-medium text-white placeholder:text-white/50 focus:outline-none [color-scheme:dark]"
                />
                {ssoError && (
                  <p className="text-[11px] text-rose-200 leading-snug">{ssoError}</p>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={ssoLoading}
                    className="flex-1 h-9 rounded-full bg-white hover:bg-white/95 text-zinc-950 font-bold text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 disabled:opacity-50"
                  >
                    {ssoLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Checking...
                      </>
                    ) : (
                      <>
                        Continue to SSO
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSsoOpen(false)}
                    className="px-3.5 h-9 rounded-full border border-white/25 hover:bg-white/10 text-[11px] font-medium text-white/85"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
            */}

            {/* Bottom Card Switcher */}
            <div className="text-center text-xs text-white/85 mt-6 pt-1 font-medium">
              Don't have an account?{' '}
              <Link
                href={redirectParam ? `/register?redirect=${encodeURIComponent(redirectParam)}` : '/register'}
                className="text-white font-medium underline-offset-4 hover:underline transition-colors"
              >
                Create Workspace
              </Link>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 sm:py-4 relative z-20 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-white/75 shrink-0">
        <div>&copy; {new Date().getFullYear()} WithUs Inc. All rights reserved.</div>
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1">
          <Link href="/privacy" className="hover:text-white transition-colors">Privacy</Link>
          <Link href="/terms" className="hover:text-white transition-colors">Terms</Link>
          <Link href="/security" className="hover:text-white transition-colors">Security</Link>
          <Link href="/cookie-policy" className="hover:text-white transition-colors">Cookies</Link>
        </div>
      </footer>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
