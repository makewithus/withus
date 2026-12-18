'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Compass, ExternalLink, Sparkles, X } from 'lucide-react';
import { useAuth } from '../../lib/auth/AuthContext';
import { useProfile, useUpdateOnboardingState } from '../../hooks/useProfile';
import { billingApi } from '../../lib/api/billing';
import {
  getTourStopsForRole,
  ONBOARDING_TOUR_EVENT,
  ONBOARDING_TOUR_VERSION,
  resolveTourDescription,
} from '../../lib/onboarding/tour-stops';

interface OnboardingTourProps {
  /** 'api' persists completion per user across devices; 'local' uses browser localStorage (Demo mode). */
  persistenceMode?: 'api' | 'local';
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const DEMO_TOUR_STORAGE_KEY = 'withus_demo_tour_done';
const CARD_WIDTH = 360;
const CARD_ESTIMATED_HEIGHT = 250;

export function OnboardingTour({ persistenceMode = 'api' }: OnboardingTourProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, organization, isLoading: authLoading } = useAuth();
  const { data: profile, isLoading: profileLoading } = useProfile();
  const { mutate: saveOnboarding } = useUpdateOnboardingState();

  const role = (organization as { role?: string } | null)?.role ?? null;
  const stops = useMemo(() => getTourStopsForRole(role), [role]);

  const [isOpen, setIsOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const [complianceReady, setComplianceReady] = useState(false);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  const dismissedForSessionRef = useRef(false);
  const currentStop = stops[stepIndex] ?? stops[0];

  const isExemptRoute =
    !pathname ||
    pathname.startsWith('/superadmin') ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/register') ||
    pathname.startsWith('/auth');

  // Ensure ComplianceGate finishes before auto-opening the walkthrough.
  const evaluateCompliance = useCallback(async () => {
    if (authLoading || !user || !organization?.id || isExemptRoute) {
      setComplianceReady(false);
      return;
    }
    if (user.isSuperAdmin && pathname === '/superadmin') {
      setComplianceReady(false);
      return;
    }
    if (role === 'MEMBER') {
      setComplianceReady(true);
      return;
    }
    try {
      const status = await billingApi.getComplianceStatus(organization.id);
      const blockingModal =
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[data-compliance-gate="blocking"]'));
      const ok =
        !blockingModal &&
        status.complianceState === 'COMPLIANT' &&
        status.activeUserCount <= status.userLimit;
      setComplianceReady(ok);
    } catch {
      // Non-fatal: wait until compliance modal isn't on screen.
      setComplianceReady(false);
    }
  }, [authLoading, user, organization?.id, isExemptRoute, pathname, role]);

  useEffect(() => {
    evaluateCompliance();
    const onComplianceUpdate = () => {
      setTimeout(() => {
        evaluateCompliance();
      }, 200);
    };
    window.addEventListener('withus:compliance-updated', onComplianceUpdate);
    return () => {
      window.removeEventListener('withus:compliance-updated', onComplianceUpdate);
    };
  }, [evaluateCompliance]);

  // Auto-open once for first-time Web users after compliance clears.
  useEffect(() => {
    if (dismissedForSessionRef.current || isOpen || !complianceReady || isExemptRoute) {
      return;
    }

    if (persistenceMode === 'local') {
      try {
        if (localStorage.getItem(DEMO_TOUR_STORAGE_KEY)) return;
      } catch {
        return;
      }
      const timer = setTimeout(() => {
        setStepIndex(0);
        setIsOpen(true);
      }, 450);
      return () => clearTimeout(timer);
    }

    if (profileLoading || !profile) return;
    const state = profile.onboardingState;
    if (state?.webCompletedAt || state?.webSkippedAt) return;

    const timer = setTimeout(() => {
      setStepIndex(0);
      setIsOpen(true);
    }, 450);
    return () => clearTimeout(timer);
  }, [
    complianceReady,
    isExemptRoute,
    isOpen,
    persistenceMode,
    profileLoading,
    profile,
  ]);

  // Listen for manual replay triggers from Guide page or Topbar button.
  useEffect(() => {
    const onManualStart = () => {
      dismissedForSessionRef.current = false;
      setStepIndex(0);
      setIsOpen(true);
    };
    window.addEventListener(ONBOARDING_TOUR_EVENT, onManualStart);
    return () => window.removeEventListener(ONBOARDING_TOUR_EVENT, onManualStart);
  }, []);

  // Measure target element rect & keep synchronized with scroll / resize.
  const measureTarget = useCallback(() => {
    if (typeof window === 'undefined') return;
    setViewport({ width: window.innerWidth, height: window.innerHeight });

    if (!isOpen || !currentStop?.selector) {
      setRect(null);
      return;
    }

    const el = document.querySelector<HTMLElement>(currentStop.selector);
    if (!el) {
      setRect(null);
      return;
    }

    const r = el.getBoundingClientRect();
    if (
      r.width <= 0 ||
      r.height <= 0 ||
      r.right <= 0 ||
      r.left >= window.innerWidth
    ) {
      setRect(null);
      return;
    }

    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const fresh = el.getBoundingClientRect();
    const pad = 4;
    setRect({
      top: Math.max(4, fresh.top - pad),
      left: Math.max(4, fresh.left - pad),
      width: fresh.width + pad * 2,
      height: fresh.height + pad * 2,
    });
  }, [isOpen, currentStop]);

  useEffect(() => {
    if (!isOpen) return;
    measureTarget();
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [isOpen, measureTarget]);

  const persistCompletion = useCallback(
    (status: 'completed' | 'skipped') => {
      dismissedForSessionRef.current = true;
      setIsOpen(false);

      if (persistenceMode === 'local') {
        try {
          localStorage.setItem(DEMO_TOUR_STORAGE_KEY, status);
        } catch {
          // Ignore storage restrictions
        }
        return;
      }

      saveOnboarding({
        surface: 'web',
        status,
        version: ONBOARDING_TOUR_VERSION,
      });
    },
    [persistenceMode, saveOnboarding],
  );

  // Keyboard navigation (Escape, ArrowRight, ArrowLeft)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        persistCompletion('skipped');
      } else if (e.key === 'ArrowRight') {
        if (stepIndex < stops.length - 1) setStepIndex((i) => i + 1);
        else persistCompletion('completed');
      } else if (e.key === 'ArrowLeft') {
        if (stepIndex > 0) setStepIndex((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, stepIndex, stops.length, persistCompletion]);

  if (!isOpen || !currentStop) return null;

  const isLastStep = stepIndex === stops.length - 1;
  const description = resolveTourDescription(currentStop, role);

  // Compute safe popover card position so it never clips off viewport.
  let cardStyle: React.CSSProperties;
  if (!rect || viewport.width < 640) {
    cardStyle = {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: `min(${CARD_WIDTH}px, calc(100vw - 32px))`,
    };
  } else if (rect.left < 280 && rect.left + rect.width + 16 + CARD_WIDTH <= viewport.width - 16) {
    // Sidebar item: place cleanly to the right of the spotlighted row
    const top = Math.min(
      Math.max(16, rect.top - 16),
      viewport.height - CARD_ESTIMATED_HEIGHT - 16,
    );
    cardStyle = {
      top,
      left: rect.left + rect.width + 16,
      width: CARD_WIDTH,
    };
  } else {
    // Topbar or mid-canvas element: place cleanly below (or above if near bottom)
    const spaceBelow = viewport.height - (rect.top + rect.height);
    const top =
      spaceBelow >= CARD_ESTIMATED_HEIGHT + 24
        ? rect.top + rect.height + 14
        : Math.max(16, rect.top - CARD_ESTIMATED_HEIGHT - 14);
    const left = Math.min(
      Math.max(16, rect.left + rect.width / 2 - CARD_WIDTH / 2),
      viewport.width - CARD_WIDTH - 16,
    );
    cardStyle = {
      top,
      left,
      width: CARD_WIDTH,
    };
  }

  return (
    <div
      className="fixed inset-0 z-[9980]"
      role="dialog"
      aria-modal="true"
      aria-label={`Workspace tour: ${currentStop.title}`}
    >
      {/* Dimmed backdrop when centered without target rect; otherwise spotlight box-shadow dims everything outside the cutout */}
      {!rect ? (
        <div
          className="fixed inset-0 bg-black/55 backdrop-blur-[2px] transition-opacity"
          onClick={() => persistCompletion('skipped')}
        />
      ) : (
        <>
          <div
            className="fixed inset-0 bg-transparent"
            onClick={() => persistCompletion('skipped')}
          />
          <div
            className="fixed pointer-events-none rounded-xl transition-all duration-200 border-2 border-[#0071E3] ring-4 ring-[#0071E3]/25"
            style={{
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
              boxShadow: '0 0 0 9999px rgba(9, 9, 11, 0.56)',
            }}
          />
        </>
      )}

      {/* Popover Tour Card (WITHUS Apple/Jira style Light & Dark surface) */}
      <div
        className="fixed z-[9985] rounded-2xl bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#38383A] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.45)] p-5 transition-all duration-200"
        style={cardStyle}
      >
        {/* Top pill & Close */}
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#0071E3]/10 text-[#0071E3] text-[10px] font-semibold tracking-wide uppercase">
            {stepIndex === 0 ? (
              <Sparkles className="w-3 h-3" />
            ) : (
              <Compass className="w-3 h-3" />
            )}
            <span>{currentStop.badge}</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-[#86868B] dark:text-[#8E8E93]">
              {stepIndex + 1} of {stops.length}
            </span>
            <button
              type="button"
              onClick={() => persistCompletion('skipped')}
              className="p-1 rounded-lg text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white hover:bg-[#F5F5F7] dark:hover:bg-[#2C2C2E] transition-colors"
              aria-label="Close tour"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Title & Plain-English Copy */}
        <h3 className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] tracking-tight">
          {currentStop.title}
        </h3>
        <p className="text-xs text-[#636366] dark:text-[#AEAEB2] leading-relaxed mt-1.5">
          {description}
        </p>

        {/* Optional Quick Jump link */}
        {currentStop.href && (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => {
                router.push(currentStop.href!);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0071E3] hover:underline"
            >
              <span>{currentStop.actionLabel || 'Open page'}</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Progress Dots */}
        <div className="flex items-center gap-1 mt-4 mb-4">
          {stops.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStepIndex(idx)}
              aria-label={`Go to step ${idx + 1}: ${s.badge}`}
              className={`h-1.5 rounded-full transition-all ${
                idx === stepIndex
                  ? 'w-5 bg-[#0071E3]'
                  : idx < stepIndex
                    ? 'w-1.5 bg-[#0071E3]/45'
                    : 'w-1.5 bg-[#E5E5EA] dark:bg-[#3A3A3C]'
              }`}
            />
          ))}
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E5E5EA] dark:border-[#2C2C2E]">
          <button
            type="button"
            onClick={() => persistCompletion('skipped')}
            className="text-[11px] font-medium text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-[#F5F5F7] transition-colors"
          >
            Skip tour
          </button>

          <div className="flex items-center gap-2">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E5E5EA] dark:border-[#38383A] bg-[#F5F5F7] dark:bg-[#2C2C2E] text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#E5E5EA] dark:hover:bg-[#3A3A3C] transition-colors"
              >
                <ArrowLeft className="w-3 h-3" />
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLastStep) persistCompletion('completed');
                else setStepIndex((i) => i + 1);
              }}
              className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white text-xs font-semibold shadow-sm transition-colors"
            >
              <span>{isLastStep ? 'Done' : 'Next'}</span>
              {!isLastStep && <ArrowRight className="w-3 h-3" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
