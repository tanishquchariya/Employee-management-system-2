import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BriefcaseBusiness,
  CalendarDays,
  ChevronDown,
  CircleDollarSign,
  Clock3,
  LayoutDashboard,
  Search,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';

const metrics = [
  { label: 'Total employees', value: '248', delta: '+12 this month', up: true, icon: Users, tone: 'blue' },
  { label: 'Present today', value: '231', delta: '93.1% attendance', up: true, icon: Clock3, tone: 'green' },
  { label: 'On leave', value: '08', delta: 'Across 4 departments', up: false, icon: CalendarDays, tone: 'amber' },
  { label: 'Monthly payroll', value: '₹42.8L', delta: 'Next run · 28 Dec', up: true, icon: CircleDollarSign, tone: 'violet' },
];

const people = [
  { initials: 'AK', name: 'Ananya Kapoor', role: 'Product Designer', dept: 'Design', status: 'Present', color: 'bg-pink-100 text-pink-700' },
  { initials: 'RV', name: 'Rohan Verma', role: 'Engineering Lead', dept: 'Engineering', status: 'On leave', color: 'bg-blue-100 text-blue-700' },
  { initials: 'PS', name: 'Priya Sharma', role: 'HR Executive', dept: 'People', status: 'Present', color: 'bg-amber-100 text-amber-700' },
  { initials: 'MK', name: 'Mohit Kumar', role: 'Finance Analyst', dept: 'Finance', status: 'Present', color: 'bg-emerald-100 text-emerald-700' },
];

const activity = [
  { title: 'Leave request submitted', detail: 'Ananya Kapoor · Casual leave', time: '10 min ago', dot: 'bg-blue-500' },
  { title: 'New employee onboarded', detail: 'Karan Mehta · Engineering', time: '42 min ago', dot: 'bg-emerald-500' },
  { title: 'Timesheet needs approval', detail: 'Sprint 24 · Product team', time: '1 hour ago', dot: 'bg-amber-500' },
];

const bars = [42, 58, 48, 72, 63, 82, 69, 91, 74, 86, 66, 94];

export default function DashboardPreviewPage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white px-4 py-6 lg:flex">
          <div className="mb-9 flex items-center gap-3 px-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white"><BriefcaseBusiness size={20} /></div>
            <div><div className="font-bold tracking-tight">Al Khomasi</div><div className="text-xs text-slate-500">People & Operations</div></div>
          </div>
          <div className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Workspace</div>
          <nav className="space-y-1">
            <div className="flex items-center gap-3 rounded-xl bg-blue-50 px-3 py-2.5 text-sm font-semibold text-blue-700"><LayoutDashboard size={17} /> Dashboard</div>
            {['Employees', 'Attendance', 'Leave management', 'Payroll', 'Reports'].map((item) => <div key={item} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-slate-500"><span className="h-4 w-[17px] rounded border border-slate-300" />{item}</div>)}
          </nav>
          <div className="mt-auto rounded-2xl bg-slate-50 p-4">
            <div className="mb-1 text-xs font-semibold text-slate-700">Preview workspace</div>
            <p className="text-xs leading-5 text-slate-500">Sample data is shown here. Sign in to access your organisation’s live information.</p>
            <Link to="/login" className="mt-3 inline-flex text-xs font-semibold text-blue-700 hover:text-blue-800">Go to sign in →</Link>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <header className="sticky top-0 z-10 flex h-[72px] items-center justify-between border-b border-slate-200 bg-white/90 px-5 backdrop-blur sm:px-8">
            <div className="relative hidden w-72 sm:block"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} /><input aria-label="Search preview" placeholder="Search anything..." className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm outline-none placeholder:text-slate-400" /></div>
            <div className="ml-auto flex items-center gap-3">
              <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-amber-700">Sample preview</span>
              <button aria-label="Notifications" className="relative rounded-xl p-2 text-slate-500 hover:bg-slate-100"><Bell size={19} /><span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white" /></button>
              <div className="flex items-center gap-2 border-l border-slate-200 pl-3"><div className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">AD</div><div className="hidden sm:block"><div className="text-xs font-semibold">Admin preview</div><div className="text-[11px] text-slate-500">HR Admin</div></div><ChevronDown size={14} className="text-slate-400" /></div>
            </div>
          </header>

          <div className="mx-auto max-w-[1440px] space-y-6 p-5 sm:p-8">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div><div className="mb-1 text-xs font-medium text-slate-400">Workspace / <span className="text-slate-600">Dashboard</span></div><h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">Good morning, Admin <span aria-hidden="true">👋</span></h1><p className="mt-1 text-sm text-slate-500">Here’s what’s happening across your organisation today.</p></div>
              <button className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-600 shadow-sm">December 2026 <ChevronDown size={14} className="ml-2 inline" /></button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {metrics.map(({ label, value, delta, up, icon: Icon, tone }) => <article key={label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm shadow-slate-200/50">
                <div className="flex items-start justify-between"><div className={`flex h-10 w-10 items-center justify-center rounded-xl ${tone === 'blue' ? 'bg-blue-50 text-blue-600' : tone === 'green' ? 'bg-emerald-50 text-emerald-600' : tone === 'amber' ? 'bg-amber-50 text-amber-600' : 'bg-violet-50 text-violet-600'}`}><Icon size={19} /></div><span className="text-[11px] font-medium text-slate-400">This month</span></div>
                <div className="mt-5 text-[27px] font-bold tracking-tight">{value}</div><div className="mt-0.5 text-sm text-slate-500">{label}</div><div className="mt-3 flex items-center gap-1 text-xs font-medium text-slate-500">{up ? <ArrowUpRight size={14} className="text-emerald-600" /> : <ArrowDownRight size={14} className="text-amber-600" />}{delta}</div>
              </article>)}
            </div>

            <div className="grid gap-5 xl:grid-cols-[1.55fr_1fr]">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm shadow-slate-200/50 sm:p-6">
                <div className="flex items-start justify-between"><div><h2 className="font-semibold">Workforce overview</h2><p className="mt-1 text-xs text-slate-500">Headcount trend · 2026</p></div><button className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600">This year <ChevronDown size={12} className="ml-1 inline" /></button></div>
                <div className="mt-7 flex h-48 items-end gap-2 border-b border-l border-slate-100 px-2 sm:gap-4">{bars.map((height, i) => <div key={i} className="group relative flex h-full flex-1 items-end"><div className={`w-full rounded-t-md ${i === 11 ? 'bg-blue-600' : 'bg-blue-100'} transition-colors group-hover:bg-blue-400`} style={{ height: `${height}%` }} /></div>)}</div>
                <div className="mt-2 flex justify-between pl-2 text-[10px] text-slate-400"><span>Jan</span><span>Mar</span><span>May</span><span>Jul</span><span>Sep</span><span>Dec</span></div>
              </section>
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm shadow-slate-200/50 sm:p-6">
                <div className="flex items-start justify-between"><div><h2 className="font-semibold">Today’s activity</h2><p className="mt-1 text-xs text-slate-500">Recent updates across your team</p></div><button className="text-xs font-semibold text-blue-700">View all</button></div>
                <div className="mt-5 divide-y divide-slate-100">{activity.map((item) => <div key={item.title} className="flex gap-3 py-4 first:pt-1 last:pb-1"><span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.dot}`} /><div className="min-w-0 flex-1"><div className="text-sm font-medium">{item.title}</div><div className="mt-1 truncate text-xs text-slate-500">{item.detail}</div></div><span className="shrink-0 text-[10px] text-slate-400">{item.time}</span></div>)}</div>
              </section>
            </div>

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm shadow-slate-200/50">
              <div className="flex items-center justify-between px-5 py-5 sm:px-6"><div><h2 className="font-semibold">People at a glance</h2><p className="mt-1 text-xs text-slate-500">A sample of your workforce</p></div><button className="text-xs font-semibold text-blue-700">View employees →</button></div>
              <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="border-y border-slate-100 bg-slate-50/70 text-[10px] uppercase tracking-wider text-slate-400"><tr><th className="px-5 py-3 font-semibold sm:px-6">Employee</th><th className="px-4 py-3 font-semibold">Department</th><th className="px-4 py-3 font-semibold">Status today</th></tr></thead><tbody className="divide-y divide-slate-100">{people.map((person) => <tr key={person.name}><td className="px-5 py-3.5 sm:px-6"><div className="flex items-center gap-3"><span className={`flex h-9 w-9 items-center justify-center rounded-full text-[11px] font-bold ${person.color}`}>{person.initials}</span><span><span className="block font-medium text-slate-800">{person.name}</span><span className="mt-0.5 block text-xs text-slate-500">{person.role}</span></span></div></td><td className="px-4 py-3.5 text-slate-600">{person.dept}</td><td className="px-4 py-3.5"><span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${person.status === 'Present' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{person.status}</span></td></tr>)}</tbody></table></div>
            </section>
            <p className="pb-2 text-center text-[11px] text-slate-400">Preview only · All figures and people shown are sample data, not live organisation records.</p>
          </div>
        </main>
      </div>
    </div>
  );
}
