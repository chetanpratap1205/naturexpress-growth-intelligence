'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Send,
  Landmark,
  MessageSquareText,
  CalendarClock,
  Settings,
  ShieldCheck,
  Menu,
  X,
  Building2,
  LogOut,
  Bot,
  Radar,
  Zap,
  BookOpen,
  MessageCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/', label: 'Daily Intelligence', icon: LayoutDashboard },
  { href: '/quick-paste', label: 'Quick Paste', icon: Zap },
  { href: '/contacts', label: 'Connections', icon: Users },
  { href: '/outreach', label: 'Outreach Workspace', icon: Send },
  { href: '/whatsapp', label: 'WhatsApp Queue', icon: MessageCircle },
  { href: '/conversations', label: 'Conversations', icon: MessageSquareText },
  { href: '/discovery', label: 'Target Discovery', icon: Radar },
  { href: '/investors', label: 'Investor Pipeline', icon: Landmark },
  { href: '/playbook', label: 'Sales Playbook', icon: BookOpen },
  { href: '/automation', label: 'Automation Centre', icon: Bot },
  { href: '/follow-ups', label: 'Follow-ups', icon: CalendarClock },
  { href: '/settings', label: 'Settings & Setup', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  if (pathname === '/login') {
    return <>{children}</>;
  }

  return (
    <div className="min-h-screen flex bg-[#F7F9FC] text-slate-800">
      {/* Mobile Header */}
      <header className="lg:hidden fixed top-0 inset-x-0 h-14 z-40 bg-white border-b border-slate-200 px-4 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-md bg-blue-600 text-white flex items-center justify-center font-semibold text-xs tracking-tight">
            NX
          </div>
          <div className="leading-tight">
            <div className="text-sm font-semibold text-slate-900">NatureXpress</div>
            <div className="text-[11px] text-slate-500">Revenue Intelligence</div>
          </div>
        </Link>
        <button
          onClick={() => setMobileOpen((v) => !v)}
          className="p-2 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {/* Mobile Drawer Backdrop */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-slate-900/20 backdrop-blur-[1px]"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* White Enterprise Sidebar */}
      <aside
        className={cn(
          'fixed lg:sticky top-0 left-0 z-50 h-screen w-60 shrink-0 bg-white border-r border-slate-200 flex flex-col transition-transform duration-150',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0',
        )}
      >
        <div className="h-16 px-4 border-b border-slate-200 flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-md bg-blue-600 text-white flex items-center justify-center font-semibold text-xs tracking-tight shrink-0">
            NX
          </div>
          <div className="min-w-0 leading-tight">
            <div className="text-sm font-semibold text-slate-900 truncate">
              NatureXpress
            </div>
            <div className="text-[11px] font-medium text-blue-600 truncate">
              Relationship Intelligence
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2.5 py-3.5 space-y-0.5">
          <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Revenue Ops
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] font-medium transition-colors',
                  active
                    ? 'bg-blue-50 text-blue-700 border border-blue-100'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 border border-transparent',
                )}
              >
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    active ? 'text-blue-600' : 'text-slate-400',
                  )}
                />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}

          <div className="pt-5 px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Business Verticals
          </div>
          <div className="space-y-0.5">
            {[
              { name: 'Doctor Diary', product: 'doctor-diary' },
              { name: 'TaxoBrain', product: 'taxobrain' },
              { name: 'EUDR Compliance', product: 'eudr-compliance' },
            ].map((v) => (
              <Link
                key={v.product}
                href={`/contacts?product=${v.product}`}
                onClick={() => setMobileOpen(false)}
                className="flex items-center gap-2 py-1.5 px-2.5 rounded-md text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium"
              >
                <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{v.name}</span>
              </Link>
            ))}
          </div>
        </nav>

        <div className="p-3 border-t border-slate-200 bg-[#F8FAFC] space-y-2">
          <div className="flex items-start gap-2 text-[11px] text-slate-600 leading-snug">
            <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-800">Human-Approved Ops</div>
              <div className="text-slate-500">
                No LinkedIn scraping or auto-sending.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              await fetch('/api/auth/local', { method: 'DELETE' });
              router.push('/login');
            }}
            className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-600 transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 pt-14 lg:pt-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {children}
        </div>
      </main>
    </div>
  );
}
