export type TourRoleScope = 'all' | 'admin' | 'member';

export interface TourStop {
  id: string;
  selector?: string;
  href?: string;
  badge: string;
  title: string;
  /** Role-tailored plain-English explanation */
  description: string | { admin: string; member: string };
  actionLabel?: string;
  roles: TourRoleScope;
}

export const ONBOARDING_TOUR_VERSION = 1;
export const ONBOARDING_TOUR_EVENT = 'withus:start-onboarding-tour';

export const TOUR_STOPS: TourStop[] = [
  {
    id: 'welcome',
    badge: 'Quick Start',
    title: 'Welcome to your WITHUS workspace',
    description: {
      admin:
        'Let’s take a 45-second walk through how WITHUS lets you share company logins safely — without ever texting or emailing passwords.',
      member:
        'Let’s take a 45-second look at how you sign in to shared work accounts without needing to ask for passwords.',
    },
    roles: 'all',
  },
  {
    id: 'nav-vaults',
    selector: '[data-tour="nav-vaults"]',
    href: '/vaults',
    badge: 'Saved Accounts',
    title: 'Keep logins in Saved Accounts (Vaults)',
    description: {
      admin:
        'Save credentials once for tools like GitHub, Vercel, Razorpay, Shopify, or GST/MCA portals. Passwords stay encrypted and hidden from teammates.',
      member:
        'Browse the work accounts available in your team workspace and request temporary access whenever you need to sign in.',
    },
    actionLabel: 'Open Vaults',
    roles: 'all',
  },
  {
    id: 'nav-sessions',
    selector: '[data-tour="nav-sessions"]',
    href: '/sessions',
    badge: 'Share Access Safely',
    title: 'Grant time-bound Shared Access',
    description: {
      admin:
        'Share access with a teammate for a set window (1 hour, 1 day, or single use) and revoke it anytime in one click.',
      member:
        'See every account currently shared with you, how much time remains, and launch access safely.',
    },
    actionLabel: 'Open Sessions',
    roles: 'all',
  },
  {
    id: 'nav-extension',
    selector: '[data-tour="nav-extension"]',
    href: '/extension',
    badge: 'Auto Sign-In',
    title: 'Install the Browser Extension',
    description:
      'Add the WITHUS Chrome extension once. When you open a shared site, WITHUS fills the login and verification code automatically without exposing the password.',
    actionLabel: 'View Extension',
    roles: 'all',
  },
  {
    id: 'nav-approvals',
    selector: '[data-tour="nav-approvals"]',
    href: '/approvals',
    badge: 'Approve Requests',
    title: 'Approve access & OTP requests',
    description: {
      admin:
        'Review teammate access requests here in one click. You can also turn on OTP Approval here so verification codes wait for your go-ahead.',
      member:
        'Track any access or verification-code requests waiting on an Owner or Admin right here.',
    },
    actionLabel: 'Open Approvals',
    roles: 'all',
  },
  {
    id: 'nav-integrations',
    selector: '[data-tour="nav-integrations"]',
    href: '/settings/integrations',
    badge: 'Auto OTP Setup',
    title: 'Connect Gmail for automatic OTPs',
    description:
      'Connect your inbox once so WITHUS can fetch portal verification codes behind the scenes — without ever showing your emails to teammates.',
    actionLabel: 'Open Integrations',
    roles: 'admin',
  },
  {
    id: 'nav-activity',
    selector: '[data-tour="nav-activity"]',
    href: '/activity',
    badge: 'Activity History',
    title: 'Watch live team usage & audit trail',
    description:
      'Check who is actively signed in right now under Activity, or review every login, approval, and OTP read in the permanent Audit Log.',
    actionLabel: 'Open Activity',
    roles: 'admin',
  },
  {
    id: 'nav-team',
    selector: '[data-tour="nav-team"]',
    href: '/settings/members',
    badge: 'Team Control',
    title: 'Invite & offboard teammates cleanly',
    description:
      'Invite colleagues by email, set their role, or offboard someone in one click to shut down all their shared sessions immediately.',
    actionLabel: 'Manage Team',
    roles: 'admin',
  },
  {
    id: 'nav-guide',
    selector: '[data-tour="topbar-guide"]',
    href: '/guide',
    badge: 'Help Anytime',
    title: 'Replay this tour or read the User Guide',
    description:
      'Need a refresher later? Click this Guide icon or Quick Tour anytime to replay the walkthrough or download the PDF handbook.',
    actionLabel: 'Open User Guide',
    roles: 'all',
  },
];

export function getTourStopsForRole(role?: string | null): TourStop[] {
  const isAdmin = role === 'OWNER' || role === 'ADMIN';
  return TOUR_STOPS.filter(
    (s) => s.roles === 'all' || (isAdmin ? s.roles === 'admin' : s.roles === 'member'),
  );
}

export function resolveTourDescription(
  stop: TourStop,
  role?: string | null,
): string {
  if (typeof stop.description === 'string') return stop.description;
  const isAdmin = role === 'OWNER' || role === 'ADMIN';
  return isAdmin ? stop.description.admin : stop.description.member;
}

export function triggerOnboardingTour(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ONBOARDING_TOUR_EVENT));
  }
}

