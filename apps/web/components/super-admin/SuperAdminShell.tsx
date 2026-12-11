'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { AuthSession } from '../../lib/auth/session';
import { useAuth } from '../../lib/auth/AuthContext';
import {
  LayoutDashboard,
  Building2,
  Users,
  Puzzle,
  CreditCard,
  BarChart3,
  Shield,
  Ticket,
  HeartPulse,
  Bell,
  Crown,
  Settings,
  LogOut,
  Menu,
  Sun,
  Moon,
  Monitor,
  ChevronDown,
  Vault,
  MonitorCheck,
  Activity,
  Plug2,
  TrendingDown,
  Zap,
  Repeat,
  Target,
  FileText,
  LogIn,
  ShieldAlert,
  Server,
  AlertTriangle,
  Receipt,
} from 'lucide-react';
import clsx from 'clsx';
import { useTheme } from 'next-themes';

const WithUsBrandMark = ({ className = 'h-6 w-auto' }: { className?: string }) => (
  <div className="relative flex items-center select-none flex-shrink-0">
    <Image
      src="/withus_black_full.png"
      alt="WithUs"
      width={108}
      height={24}
      unoptimized
      className={clsx(className, 'object-contain dark:hidden')}
    />
    <Image
      src="/withus_white_full.png"
      alt="WithUs"
      width={108}
      height={24}
      unoptimized
      className={clsx(className, 'object-contain hidden dark:block')}
    />
  </div>
);

const WithUsEmblem = ({ className = 'w-6 h-6' }: { className?: string }) => (
  <div className="relative flex items-center justify-center select-none flex-shrink-0">
    <Image
      src="/withus_black_emblem.png"
      alt="WithUs"
      width={24}
      height={24}
      unoptimized
      className={clsx(className, 'object-contain dark:hidden')}
    />
    <Image
      src="/withus_white_emblem.png"
      alt="WithUs"
      width={24}
      height={24}
      unoptimized
      className={clsx(className, 'object-contain hidden dark:block')}
    />
  </div>
);

type NavChild = { name: string; href: string; icon: React.ElementType };
type NavItem = {
  name: string;
  href: string;
  icon: React.ElementType;
  exact?: boolean;
  children?: NavChild[];
};
type NavGroup = {
  category: string;
  items: NavItem[];
};

const navGroups: NavGroup[] = [
  {
    category: 'Overview',
    items: [
      {
        name: 'Dashboard',
        href: '/superadmin',
        icon: LayoutDashboard,
        exact: true,
      },
      {
        name: 'Organizations',
        href: '/superadmin/organizations',
        icon: Building2,
      },
      {
        name: 'Users',
        href: '/superadmin/users',
        icon: Users,
        children: [
          { name: 'All Users', href: '/superadmin/users', icon: Users },
          {
            name: 'User Activity',
            href: '/superadmin/users?tab=activity',
            icon: Activity,
          },
        ],
      },
      {
        name: 'WITHUS Platforms',
        href: '/superadmin/platforms',
        icon: Puzzle,
        children: [
          {
            name: 'Platform Ecosystem',
            href: '/superadmin/platforms',
            icon: Puzzle,
          },
          {
            name: 'Integration Connections',
            href: '/superadmin/platforms?tab=connections',
            icon: Plug2,
          },
        ],
      },
    ],
  },
  {
    category: 'Vaults & Billing',
    items: [
      {
        name: 'Vault Analytics',
        href: '/superadmin/vaults',
        icon: Vault,
      },
      {
        name: 'Sessions',
        href: '/superadmin/sessions',
        icon: MonitorCheck,
      },
      {
        name: 'Subscriptions',
        href: '/superadmin/subscriptions',
        icon: CreditCard,
        children: [
          {
            name: 'Overview',
            href: '/superadmin/subscriptions',
            icon: CreditCard,
          },
          {
            name: 'Customers',
            href: '/superadmin/subscriptions?tab=customers',
            icon: Building2,
          },
          {
            name: 'Payments & Revenue',
            href: '/superadmin/subscriptions?tab=revenue',
            icon: Receipt,
          },
          {
            name: 'Churn & Compliance',
            href: '/superadmin/subscriptions?tab=churn',
            icon: TrendingDown,
          },
        ],
      },
    ],
  },
  {
    category: 'Governance & Health',
    items: [
      {
        name: 'Analytics',
        href: '/superadmin/analytics',
        icon: BarChart3,
        children: [
          {
            name: 'All Metrics',
            href: '/superadmin/analytics',
            icon: BarChart3,
          },
          {
            name: 'Activation',
            href: '/superadmin/analytics?tab=activation',
            icon: Zap,
          },
          {
            name: 'Retention',
            href: '/superadmin/analytics?tab=retention',
            icon: Repeat,
          },
          {
            name: 'Conversion & Churn',
            href: '/superadmin/analytics?tab=conversion',
            icon: Target,
          },
        ],
      },
      {
        name: 'Security & Audit',
        href: '/superadmin/audit',
        icon: Shield,
        children: [
          {
            name: 'Org Audit Logs',
            href: '/superadmin/audit',
            icon: FileText,
          },
          {
            name: 'Login Activity',
            href: '/superadmin/audit?tab=login',
            icon: LogIn,
          },
          {
            name: 'Security Events',
            href: '/superadmin/audit?tab=security',
            icon: ShieldAlert,
          },
          {
            name: 'Super Admin Log',
            href: '/superadmin/audit?tab=platform',
            icon: Crown,
          },
        ],
      },
      {
        name: 'System Health',
        href: '/superadmin/health',
        icon: HeartPulse,
        children: [
          {
            name: 'Overview',
            href: '/superadmin/health',
            icon: HeartPulse,
          },
          {
            name: 'Integrations',
            href: '/superadmin/health?tab=integrations',
            icon: Plug2,
          },
          {
            name: 'Server & Runtime',
            href: '/superadmin/health?tab=server',
            icon: Server,
          },
          {
            name: 'Errors',
            href: '/superadmin/health?tab=errors',
            icon: AlertTriangle,
          },
        ],
      },
      {
        name: 'Notifications',
        href: '/superadmin/notifications',
        icon: Bell,
      },
    ],
  },
  {
    category: 'Admin & System',
    items: [
      {
        name: 'Support',
        href: '/superadmin/support',
        icon: Ticket,
      },
      {
        name: 'Admin Management',
        href: '/superadmin/admin',
        icon: Crown,
      },
      {
        name: 'Settings',
        href: '/superadmin/settings',
        icon: Settings,
      },
    ],
  },
];

const navItems: NavItem[] = navGroups.flatMap((group) => group.items);

export function SuperAdminShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { refreshContext, user } = useAuth();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showDisplacedModal, setShowDisplacedModal] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(
    new Set(),
  );

  // ── Inactivity auto-logout (matches DashboardShell 10-min rule) ──────────
  const INACTIVITY_MS = 10 * 60 * 1000;
  const WARNING_MS = 60 * 1000;
  const [showIdleWarning, setShowIdleWarning] = useState(false);
  const [idleCountdown, setIdleCountdown] = useState(60);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warningTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const forceLogoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const queryString = searchParams?.toString()
    ? `?${searchParams.toString()}`
    : '';
  const fullPath = pathname + queryString;

  // Close mobile drawer when route changes
  useEffect(() => {
    setIsMobileOpen(false);
  }, [fullPath]);

  useEffect(() => {
    setMounted(true);
    const saved = localStorage.getItem('sa_sidebar_collapsed');
    if (saved === 'true') setIsCollapsed(true);

    const active = navItems.find((item) =>
      item.exact ? pathname === item.href : pathname.startsWith(item.href),
    );
    if (active?.children) {
      setExpandedSections((prev) => {
        const next = new Set(prev);
        next.add(active.name);
        return next;
      });
    }
  }, [pathname]);

  // Session displacement polling
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const { apiClient } = await import('../../lib/api/client');
        const res = await apiClient.get('/auth/session-status');
        if (!cancelled && res.data?.displaced) {
          setShowDisplacedModal(true);
        }
      } catch {
        // Global interceptor handles 401/network errors
      }
    };
    const initialDelay = setTimeout(poll, 5000);
    const interval = setInterval(poll, 30000);
    return () => {
      cancelled = true;
      clearTimeout(initialDelay);
      clearInterval(interval);
    };
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      const { apiClient } = await import('../../lib/api/client');
      await apiClient.post('/auth/logout', {});
    } catch {
      // Ignore network failure during logout
    } finally {
      AuthSession.clear();
      refreshContext();
      router.push('/login');
    }
  }, [refreshContext, router]);

  const clearIdleTimers = useCallback(() => {
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    if (warningTimerRef.current) clearInterval(warningTimerRef.current);
    if (forceLogoutTimerRef.current) clearTimeout(forceLogoutTimerRef.current);
  }, []);

  const resetIdleTimer = useCallback(() => {
    if (showIdleWarning) return;
    clearIdleTimers();
    idleTimerRef.current = setTimeout(() => {
      setShowIdleWarning(true);
      setIdleCountdown(60);
      warningTimerRef.current = setInterval(() => {
        setIdleCountdown((prev) => {
          if (prev <= 1) {
            if (warningTimerRef.current) clearInterval(warningTimerRef.current);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      forceLogoutTimerRef.current = setTimeout(() => {
        handleLogout();
      }, WARNING_MS);
    }, INACTIVITY_MS - WARNING_MS);
  }, [showIdleWarning, clearIdleTimers, handleLogout, INACTIVITY_MS, WARNING_MS]);

  useEffect(() => {
    const events = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
    ] as const;
    const handler = () => resetIdleTimer();
    events.forEach((e) => window.addEventListener(e, handler, { passive: true }));
    resetIdleTimer();
    return () => {
      events.forEach((e) => window.removeEventListener(e, handler));
      clearIdleTimers();
    };
  }, [resetIdleTimer, clearIdleTimers]);

  const toggleSidebar = () => {
    const next = !isCollapsed;
    setIsCollapsed(next);
    localStorage.setItem('sa_sidebar_collapsed', String(next));
  };

  const handleMenuClick = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setIsMobileOpen((prev) => !prev);
    } else {
      toggleSidebar();
    }
  };

  const toggleSection = (name: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const cycleTheme = () => {
    if (theme === 'light') setTheme('dark');
    else if (theme === 'dark') setTheme('system');
    else setTheme('light');
  };

  const activeItem = navItems.find((item) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href),
  );

  return (
    <div className="flex h-[100dvh] bg-[#F5F5F7] dark:bg-[#000000] font-sans overflow-hidden relative selection:bg-[#0071E3] selection:text-white">
      {/* Mobile Drawer Backdrop */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 backdrop-blur-sm md:hidden transition-opacity"
          onClick={() => setIsMobileOpen(false)}
        />
      )}

      {/* Session Displaced Modal */}
      {showDisplacedModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white dark:bg-[#1C1C1E] rounded-2xl shadow-xl border border-[#E5E5EA] dark:border-[#2C2C2E] p-7 max-w-sm w-full mx-4 text-center">
            <div className="w-12 h-12 rounded-xl bg-[#FF9500]/10 text-[#FF9500] flex items-center justify-center mx-auto mb-4">
              <Monitor className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] mb-1.5 tracking-tight">
              New login detected
            </h2>
            <p className="text-xs text-[#86868B] dark:text-[#8E8E93] leading-relaxed mb-5 font-normal">
              Your WITHUS account is now active on another device. Sign in again to continue here.
            </p>
            <button
              onClick={async () => {
                try {
                  const { apiClient } = await import('../../lib/api/client');
                  await apiClient.post('/auth/logout', {});
                } catch {
                  // Ignore
                } finally {
                  AuthSession.clear();
                  window.location.href = '/login?reason=displaced';
                }
              }}
              className="w-full py-2 text-xs font-medium rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white transition-colors shadow-sm"
            >
              Sign in again
            </button>
          </div>
        </div>
      )}

      {/* Apple macOS Style Sidebar */}
      <aside
        className={clsx(
          'flex flex-col transition-all duration-200 select-none overflow-hidden',
          'border-r border-[#E5E5EA] dark:border-[#2C2C2E] bg-[#F6F6F6] dark:bg-[#1E1E1E]',
          'fixed inset-y-0 left-0 z-50 md:static md:z-auto',
          isMobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
          isCollapsed ? 'md:w-[68px]' : 'w-[250px] md:w-[240px]',
        )}
      >
        {/* Sidebar Header */}
        <div
          className={clsx(
            'h-14 flex items-center border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex-shrink-0 px-4',
            isCollapsed && !isMobileOpen ? 'justify-center px-2' : 'justify-between',
          )}
        >
          <Link
            href="/superadmin"
            className="flex items-center gap-2 min-w-0 hover:opacity-85 transition-opacity"
            onClick={() => setIsMobileOpen(false)}
            title="WithUs Global Admin"
          >
            {isCollapsed && !isMobileOpen ? (
              <WithUsEmblem className="w-6 h-6" />
            ) : (
              <WithUsBrandMark className="h-6 w-auto" />
            )}
          </Link>

          {(!isCollapsed || isMobileOpen) && (
            <button
              onClick={handleMenuClick}
              className="w-7 h-7 rounded-md flex items-center justify-center text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              title="Collapse sidebar"
            >
              <svg
                className="w-3.5 h-3.5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M15 19l-7-7 7-7"
                />
              </svg>
            </button>
          )}
        </div>

        {/* Global Admin Identity Pill */}
        {(!isCollapsed || isMobileOpen) && (
          <div className="px-3 pt-3 pb-1 flex-shrink-0">
            <div className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-lg bg-[#0071E3]/10 text-[#0071E3] dark:bg-[#0071E3]/20 dark:text-[#3898FF] font-semibold text-xs flex items-center justify-center flex-shrink-0 border border-[#0071E3]/15">
                <Crown className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] truncate leading-tight">
                  Global Admin
                </p>
                <p className="text-[10px] text-[#86868B] dark:text-[#8E8E93] font-medium flex items-center gap-1.5 mt-0.5 truncate">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#34C759] flex-shrink-0" />
                  <span className="truncate">{user?.email || 'Platform Operator'}</span>
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Categorized Navigation */}
        <div className="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-4 custom-scrollbar">
          {navGroups.map((group, groupIdx) => (
            <div key={group.category} className="space-y-0.5">
              {!isCollapsed || isMobileOpen ? (
                <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#8E8E93] select-none">
                  {group.category}
                </div>
              ) : (
                groupIdx > 0 && (
                  <div className="h-px bg-[#E5E5EA] dark:bg-[#2C2C2E] my-2 mx-2" />
                )
              )}

              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const isActive = item.exact
                    ? pathname === item.href
                    : pathname.startsWith(item.href);
                  const hasChildren = !!item.children?.length;
                  const isExpanded = expandedSections.has(item.name);
                  const IconComponent = item.icon;

                  if (isCollapsed && !isMobileOpen) {
                    return (
                      <Link
                        key={item.name}
                        href={item.href}
                        title={item.name}
                        className={clsx(
                          'relative w-full h-9 rounded-lg flex items-center justify-center transition-colors',
                          isActive
                            ? 'bg-[#0071E3] text-white shadow-sm'
                            : 'text-[#6E6E73] dark:text-[#AEAEB2] hover:text-[#1D1D1F] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]',
                        )}
                      >
                        <IconComponent className="w-4 h-4 flex-shrink-0" />
                      </Link>
                    );
                  }

                  return (
                    <div key={item.name} className="space-y-0.5">
                      <div
                        className={clsx(
                          'group flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors select-none',
                          isActive
                            ? 'bg-black/[0.06] dark:bg-white/[0.12] text-[#1D1D1F] dark:text-white font-semibold'
                            : 'text-[#424245] dark:text-[#AEAEB2] font-medium hover:text-[#1D1D1F] dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]',
                        )}
                      >
                        <Link
                          href={item.href}
                          onClick={() => {
                            if (hasChildren) {
                              setExpandedSections((prev) => {
                                const next = new Set(prev);
                                next.add(item.name);
                                return next;
                              });
                            }
                          }}
                          className="flex-1 flex items-center min-w-0 py-0.5"
                        >
                          <IconComponent
                            className={clsx(
                              'w-4 h-4 mr-2.5 flex-shrink-0 transition-colors',
                              isActive
                                ? 'text-[#0071E3] dark:text-[#3898FF]'
                                : 'text-[#86868B] dark:text-[#8E8E93] group-hover:text-[#1D1D1F] dark:group-hover:text-white',
                            )}
                          />
                          <span className="truncate">{item.name}</span>
                        </Link>

                        {hasChildren && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              toggleSection(item.name);
                            }}
                            className="p-1 ml-1 rounded hover:bg-black/[0.06] dark:hover:bg-white/10 transition-colors flex-shrink-0"
                            title={isExpanded ? 'Collapse' : 'Expand'}
                          >
                            <ChevronDown
                              className={clsx(
                                'w-3.5 h-3.5 transition-transform duration-200 text-[#86868B]',
                                isExpanded ? 'rotate-0' : '-rotate-90',
                              )}
                            />
                          </button>
                        )}
                      </div>

                      {hasChildren && isExpanded && (
                        <div className="ml-4 pl-2.5 mt-0.5 mb-1 space-y-0.5 border-l border-[#E5E5EA] dark:border-[#38383A]">
                          {item.children?.map((child) => {
                            const isChildActive = fullPath === child.href;
                            const ChildIcon = child.icon;

                            return (
                              <Link
                                key={child.href}
                                href={child.href}
                                className={clsx(
                                  'flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[11px] transition-colors group',
                                  isChildActive
                                    ? 'bg-[#0071E3]/10 text-[#0071E3] dark:text-[#3898FF] font-semibold'
                                    : 'text-[#6E6E73] dark:text-[#8E8E93] font-medium hover:text-[#1D1D1F] dark:hover:text-white hover:bg-black/[0.03] dark:hover:bg-white/[0.05]',
                                )}
                              >
                                <ChildIcon
                                  className={clsx(
                                    'w-3.5 h-3.5 flex-shrink-0 transition-colors',
                                    isChildActive
                                      ? 'text-[#0071E3] dark:text-[#3898FF]'
                                      : 'text-[#86868B] group-hover:text-[#1D1D1F] dark:group-hover:text-white',
                                  )}
                                />
                                <span className="truncate">{child.name}</span>
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* Bottom Log Out */}
        <div className="p-2.5 border-t border-[#E5E5EA] dark:border-[#2C2C2E] bg-[#F6F6F6] dark:bg-[#1E1E1E] flex-shrink-0">
          <button
            onClick={() => setShowLogoutConfirm(true)}
            className={clsx(
              'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-[#86868B] dark:text-[#8E8E93] hover:text-[#FF3B30] dark:hover:text-[#FF453A] hover:bg-red-500/10 transition-colors',
              isCollapsed && !isMobileOpen ? 'justify-center px-0' : 'justify-start',
            )}
            title="Log Out"
          >
            <LogOut className="w-4 h-4 flex-shrink-0" />
            {(!isCollapsed || isMobileOpen) && <span>Log Out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Container */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        {/* Top Toolbar (matches DashboardShell) */}
        <header className="h-14 bg-white/90 dark:bg-[#1C1C1E]/90 backdrop-blur-md border-b border-[#E5E5EA] dark:border-[#2C2C2E] flex items-center px-4 sm:px-6 md:px-8 gap-4 justify-between flex-shrink-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={handleMenuClick}
              className={clsx(
                'p-1.5 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/10 transition-colors rounded-lg',
                !isCollapsed && 'md:hidden',
              )}
              title="Toggle sidebar"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="font-normal text-[#86868B] dark:text-[#8E8E93] truncate hidden sm:inline">
                Platform Admin
              </span>
              <span className="text-[#C7C7CC] dark:text-[#48484A] hidden sm:inline">
                /
              </span>
              <h1 className="text-xs sm:text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] tracking-tight truncate">
                {activeItem?.name || 'Global Admin'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 flex-shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0071E3]/10 text-[#0071E3] dark:text-[#3898FF] text-[11px] font-semibold tracking-wide">
              GLOBAL ADMIN
            </span>

            {mounted && (
              <button
                onClick={cycleTheme}
                className="w-8 h-8 rounded-lg border border-[#E5E5EA] dark:border-[#38383A] bg-white dark:bg-[#2C2C2E] text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#F5F5F7] dark:hover:bg-[#38383A] transition-colors flex items-center justify-center text-xs shadow-sm"
                title={`Active Theme: ${theme || 'system'} (Click to cycle)`}
              >
                {theme === 'light' && (
                  <Sun className="w-3.5 h-3.5 text-[#FF9500]" />
                )}
                {theme === 'dark' && (
                  <Moon className="w-3.5 h-3.5 text-[#0071E3]" />
                )}
                {(theme === 'system' || !theme) && (
                  <Monitor className="w-3.5 h-3.5 text-[#86868B]" />
                )}
              </button>
            )}

            <button
              onClick={() => router.push('/superadmin/notifications')}
              className="w-8 h-8 rounded-lg border border-[#E5E5EA] dark:border-[#38383A] bg-white dark:bg-[#2C2C2E] text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#F5F5F7] dark:hover:bg-[#38383A] transition-colors flex items-center justify-center shadow-sm"
              title="Platform Alerts & Notifications"
            >
              <Bell className="w-3.5 h-3.5" />
            </button>

            <div className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#34C759]/10 text-[#34C759] text-[11px] font-medium tracking-wide">
              <span className="w-1.5 h-1.5 rounded-full bg-[#34C759]" />
              <span>LIVE</span>
            </div>
          </div>
        </header>

        {/* Responsive Apple Canvas */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 bg-[#F5F5F7] dark:bg-[#000000] relative custom-scrollbar">
          {children}
        </main>
      </div>

      {/* Logout Confirmation Modal */}
      {showLogoutConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm">
          <div className="bg-white dark:bg-[#1C1C1E] border border-[#E5E5EA] dark:border-[#2C2C2E] p-6 max-w-sm w-full mx-4 rounded-2xl shadow-xl space-y-4">
            <h3 className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              Sign Out
            </h3>
            <p className="text-xs text-[#86868B] dark:text-[#8E8E93] leading-relaxed font-normal">
              Are you sure you want to end your WITHUS Global Admin session?
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                onClick={() => setShowLogoutConfirm(false)}
                className="px-4 py-2 text-xs font-medium text-[#1D1D1F] dark:text-[#F5F5F7] bg-[#F5F5F7] dark:bg-[#2C2C2E] border border-[#E5E5EA] dark:border-[#38383A] rounded-lg hover:bg-[#E5E5EA] dark:hover:bg-[#38383A] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setShowLogoutConfirm(false);
                  handleLogout();
                }}
                className="px-4 py-2 text-xs font-medium text-white bg-[#FF3B30] hover:bg-[#FF3B30]/90 rounded-lg transition-colors shadow-sm"
              >
                Log Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inactivity Auto-Logout Modal */}
      {showIdleWarning && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="bg-white dark:bg-[#1C1C1E] rounded-2xl shadow-xl border border-[#E5E5EA] dark:border-[#2C2C2E] p-7 max-w-sm w-full mx-4 text-center">
            <div className="w-12 h-12 rounded-xl bg-[#FF9500]/10 text-[#FF9500] flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] mb-1.5 tracking-tight">
              Session timing out
            </h2>
            <p className="text-xs text-[#86868B] dark:text-[#8E8E93] leading-relaxed mb-5 font-normal">
              You have been inactive. Automatically signing out in{' '}
              <span className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] tabular-nums">
                {idleCountdown}s
              </span>
              .
            </p>
            <div className="flex gap-2.5">
              <button
                onClick={() => {
                  clearIdleTimers();
                  setShowIdleWarning(false);
                  handleLogout();
                }}
                className="flex-1 py-2 text-xs font-medium rounded-lg border border-[#E5E5EA] dark:border-[#38383A] bg-[#F5F5F7] dark:bg-[#2C2C2E] text-[#1D1D1F] dark:text-[#F5F5F7] hover:bg-[#E5E5EA] dark:hover:bg-[#38383A] transition-colors"
              >
                Log Out Now
              </button>
              <button
                onClick={() => {
                  clearIdleTimers();
                  setShowIdleWarning(false);
                }}
                className="flex-1 py-2 text-xs font-medium rounded-lg bg-[#0071E3] hover:bg-[#0077ED] text-white transition-colors shadow-sm"
              >
                Stay Signed In
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
