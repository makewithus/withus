'use client';

import React from 'react';
import Link from 'next/link';
import { SupportCard } from '../../../components/common/SupportCard';
import {
  SuperAdminPageHeader,
  SuperAdminCard,
} from '../../../components/super-admin/SuperAdminUi';
import {
  HeartPulse,
  Bell,
  CreditCard,
  Shield,
  ArrowRight,
  Mail,
} from 'lucide-react';

const TRIAGE_LINKS = [
  {
    title: 'System Health & Error Events',
    desc: 'Inspect API/DB/Redis status, failed payments, and integration errors.',
    href: '/superadmin/health?tab=errors',
    icon: HeartPulse,
  },
  {
    title: 'Active Operational Alerts',
    desc: 'Review failed revocations, past-due billing, and stale approval queues.',
    href: '/superadmin/notifications',
    icon: Bell,
  },
  {
    title: 'Billing & Payment Ledger',
    desc: 'Verify customer subscription tiers, payment statuses, and compliance state.',
    href: '/superadmin/subscriptions?tab=revenue',
    icon: CreditCard,
  },
  {
    title: 'Global Security Audit Trail',
    desc: 'Investigate login activity, session revocations, and rejected requests.',
    href: '/superadmin/audit?tab=security',
    icon: Shield,
  },
];

export default function SupportPage() {
  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <SuperAdminPageHeader
        eyebrow="SUPPORT & ESCALATIONS"
        title="Support & Help Center"
        description="Direct support email channel and quick operational triage links for customer escalations."
      />

      <SupportCard />

      <SuperAdminCard className="p-5 flex items-start gap-3.5">
        <div className="w-9 h-9 rounded-xl bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center flex-shrink-0">
          <Mail className="w-4 h-4" />
        </div>
        <div className="space-y-1">
          <h2 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
            Email Support Channel
          </h2>
          <p className="text-xs text-[#86868B] leading-relaxed">
            WITHUS support requests are handled directly via{' '}
            <a
              href="mailto:support@makewithus.in"
              className="text-[#0071E3] font-medium hover:underline"
            >
              support@makewithus.in
            </a>{' '}
            (no separate internal ticketing database is enabled). Use the diagnostics shortcuts below to triage customer issues by organization or user.
          </p>
        </div>
      </SuperAdminCard>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {TRIAGE_LINKS.map((item) => {
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href} className="block group">
              <SuperAdminCard className="p-5 flex items-start justify-between gap-4 hover:border-[#D2D2D7] dark:hover:border-[#38383A] transition-colors h-full">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center flex-shrink-0">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7] group-hover:text-[#0071E3] transition-colors">
                      {item.title}
                    </h3>
                    <p className="text-xs text-[#86868B] mt-1 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#86868B] group-hover:text-[#0071E3] transition-colors flex-shrink-0 mt-1" />
              </SuperAdminCard>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
