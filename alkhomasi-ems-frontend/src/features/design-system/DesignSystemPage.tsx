import React, { useState } from 'react';
import { envConfig } from '../../config/env.config';
import {
  Palette,
  Type,
  Layout,
  MousePointer,
  CreditCard,
  Tag,
  Smile,
  Maximize2,
  Sliders,
  SlidersHorizontal,
  PanelLeft,
  Table as TableIcon,
  ChevronRight,
  Search,
  ChevronDown,
  Calendar as CalendarIcon,
  BarChart3,
  Bell,
  X,
  Sparkles,
  HelpCircle,
  FileX,
  ShieldAlert,
  Loader2,
  Copy,
  Moon,
  Sun,
  Eye,
  EyeOff,
  Filter,
  MoreHorizontal,
  Plus,
  Trash2,
  Download,
  Share2,
  CheckCircle2,
  AlertTriangle,
  Info,
  Building2,
  Clock,
  Lock,
  User,
  Users,
  Settings,
  PieChart,
  TrendingUp,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  PieChart as RePieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { useConfirm } from '../../hooks/useConfirm';
import { notify } from '../../lib/notify';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

// UI components
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge } from '../../components/ui/Badge';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '../../components/ui/Card';
import { Select } from '../../components/ui/Select';
import { Dialog } from '../../components/ui/Dialog';
import { Drawer } from '../../components/ui/Drawer';
import { Calendar } from '../../components/ui/Calendar';
import { DatePicker } from '../../components/ui/DatePicker';
import { Skeleton } from '../../components/ui/Skeleton';
import { Pagination } from '../../components/ui/Pagination';
import { EmptyState } from '../../components/ui/EmptyState';

// Enterprise Form System
import {
  Form,
  FormInput,
  FormPasswordInput,
  FormTextarea,
  FormSelect,
  FormMultiSelect,
  FormDatePicker,
  FormCheckbox,
  FormRadioGroup,
  FormSwitch,
  FormImageUpload,
  FormFileUpload,
  FormSubmitButton,
} from '../../components/ui/form';

// Standalone Pages for Preview
import { NotFoundPage } from '../pages/NotFoundPage';
import { ForbiddenPage } from '../pages/ForbiddenPage';
import { LoadingPage } from '../pages/LoadingPage';

const showcaseSchema = z.object({
  fullName: z.string().min(2, 'Full name must be at least 2 characters'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  bio: z.string().min(10, 'Bio must be at least 10 characters'),
  department: z.string().min(1, 'Department selection is required'),
  skills: z.array(z.string()).min(1, 'Select at least one skill'),
  joiningDate: z.date({ message: 'Date is required' }),
  notifications: z.boolean(),
  employmentType: z.enum(['fulltime', 'contractor', 'intern']),
  terms: z.boolean().refine((val) => val === true, 'You must accept the terms'),
  avatar: z.string().optional(),
  document: z.instanceof(File).optional(),
});

type ShowcaseFormData = z.infer<typeof showcaseSchema>;

const EnterpriseFormDemo: React.FC = () => {
  const { toast } = useToast();
  const form = useForm<ShowcaseFormData>({
    resolver: zodResolver(showcaseSchema),
    defaultValues: {
      fullName: '',
      password: '',
      bio: '',
      department: '',
      skills: ['React', 'TypeScript'],
      joiningDate: new Date(),
      notifications: true,
      employmentType: 'fulltime',
      terms: true,
    },
  });

  const onSubmit = (data: ShowcaseFormData) => {
    toast.success('Form Submitted Successfully', `Validated credentials for ${data.fullName}`);
  };

  return (
    <Form form={form} onSubmit={onSubmit} className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <FormInput name="fullName" label="Text Input" placeholder="e.g. Eleanor Vance" required />
        <FormPasswordInput name="password" label="Password Input" required />
        <FormSelect
          name="department"
          label="Select Input"
          options={[
            { value: 'eng', label: 'Engineering' },
            { value: 'hr', label: 'Human Resources' },
            { value: 'design', label: 'UI/UX Design' },
          ]}
          required
        />
        <FormMultiSelect
          name="skills"
          label="Multi Select Input"
          options={[
            { value: 'React', label: 'React' },
            { value: 'TypeScript', label: 'TypeScript' },
            { value: 'Tailwind', label: 'Tailwind CSS' },
            { value: 'Node.js', label: 'Node.js' },
          ]}
          required
        />
        <FormDatePicker name="joiningDate" label="Date Picker Input" required />
        <FormRadioGroup
          name="employmentType"
          label="Radio Group Input"
          options={[
            { value: 'fulltime', label: 'Full Time' },
            { value: 'contractor', label: 'Contractor' },
            { value: 'intern', label: 'Intern' },
          ]}
          required
        />
      </div>

      <FormTextarea name="bio" label="Textarea Input" placeholder="Write a brief professional bio..." rows={2} required />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <FormImageUpload name="avatar" label="Image Upload Component" helperText="PNG or JPG up to 5MB" />
        <FormFileUpload name="document" label="File Upload Component" helperText="PDF or DOCX up to 10MB" />
      </div>

      <div className="flex flex-wrap items-center gap-6 border-t pt-3">
        <FormCheckbox name="terms" label="Checkbox (Accept terms and policy)" />
        <FormSwitch name="notifications" label="Switch (Enable email digests)" />
      </div>

      <div className="flex justify-end pt-2 border-t">
        <FormSubmitButton className="px-6">Submit Form & Validate</FormSubmitButton>
      </div>
    </Form>
  );
};

export const DesignSystemPage: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const { toast } = useToast();
  const confirm = useConfirm();

  const [activeTab, setActiveTab] = useState<string>('all');
  const [_copiedToken, setCopiedToken] = useState<string | null>(null);

  // Interactive component states
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [drawerPosition, setDrawerPosition] = useState<'right' | 'left' | 'bottom'>('right');
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<Date>(new Date());
  const [selectedDatePickerDate, setSelectedDatePickerDate] = useState<Date | undefined>(new Date());
  const [showCommandPalette, setShowCommandPalette] = useState(false);

  // Form states
  const [showPassword, setShowPassword] = useState(false);
  const [switchState, setSwitchState] = useState(true);
  const [checkboxState, setCheckboxState] = useState(true);
  const [_radioState, _setRadioState] = useState('option1');
  const [selectValue, setSelectValue] = useState('full-time');

  // Table & Pagination state
  const [tablePage, setTablePage] = useState(1);
  const [tableSearch, setTableSearch] = useState('');
  const [selectedRows, setSelectedRows] = useState<string[]>(['1', '3']);

  // Icon filter search
  const [iconSearch, setIconSearch] = useState('');

  // Page View Modal (404, 403, Loading)
  const [previewPage, setPreviewPage] = useState<'none' | '404' | '403' | 'loading'>('none');

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedToken(text);
    toast.success('Copied to Clipboard', text);
    setTimeout(() => setCopiedToken(null), 2000);
  };

  const sections = [
    { id: 'colors', name: 'Color Palette', icon: Palette },
    { id: 'typography', name: 'Typography', icon: Type },
    { id: 'spacing', name: 'Spacing & Radius', icon: Layout },
    { id: 'buttons', name: 'Buttons', icon: MousePointer },
    { id: 'inputs', name: 'Inputs & Controls', icon: SlidersHorizontal },
    { id: 'form-system', name: 'Enterprise Form System', icon: Sparkles },
    { id: 'cards', name: 'Cards & Containers', icon: CreditCard },
    { id: 'badges', name: 'Badges & Status', icon: Tag },
    { id: 'icons', name: 'Icon Library', icon: Smile },
    { id: 'dialogs', name: 'Dialogs & Modals', icon: Maximize2 },
    { id: 'drawer', name: 'Drawer & Slide-over', icon: Sliders },
    { id: 'sidebar', name: 'Sidebar Navigation', icon: PanelLeft },
    { id: 'tables', name: 'Data Tables', icon: TableIcon },
    { id: 'pagination', name: 'Pagination', icon: ChevronRight },
    { id: 'search', name: 'Search & Command ⌘K', icon: Search },
    { id: 'dropdown', name: 'Dropdown & Menus', icon: ChevronDown },
    { id: 'calendar', name: 'Calendar & DatePicker', icon: CalendarIcon },
    { id: 'charts', name: 'Charts & Analytics', icon: BarChart3 },
    { id: 'toasts', name: 'Toast Notifications', icon: Bell },
    { id: 'skeletons', name: 'Skeleton Loaders', icon: Sparkles },
    { id: 'empty', name: 'Empty States', icon: HelpCircle },
    { id: 'pages', name: 'System Pages (404/403/Loading)', icon: FileX },
  ];

  // Chart Sample Data
  const chartData = [
    { name: 'Jan', revenue: 4000, expenses: 2400, headcount: 24 },
    { name: 'Feb', revenue: 5200, expenses: 2800, headcount: 28 },
    { name: 'Mar', revenue: 6100, expenses: 3200, headcount: 31 },
    { name: 'Apr', revenue: 7800, expenses: 3900, headcount: 35 },
    { name: 'May', revenue: 8900, expenses: 4100, headcount: 40 },
    { name: 'Jun', revenue: 9800, expenses: 4500, headcount: 46 },
  ];

  const pieData = [
    { name: 'Engineering', value: 45, color: '#6366f1' },
    { name: 'Product', value: 20, color: '#8b5cf6' },
    { name: 'Marketing', value: 15, color: '#ec4899' },
    { name: 'HR & Ops', value: 20, color: '#10b981' },
  ];

  // Table Sample Data
  const tableData = [
    { id: '1', name: 'Sarah Jenkins', role: 'Staff Engineer', dept: 'Engineering', status: 'Active', salary: '₹14,50,000' },
    { id: '2', name: 'Marcus Chen', role: 'Product Manager', dept: 'Product', status: 'Active', salary: '₹13,00,000' },
    { id: '3', name: 'Elena Rostova', role: 'HR Specialist', dept: 'HR & Ops', status: 'On Leave', salary: '₹8,80,000' },
    { id: '4', name: 'David Miller', role: 'UI/UX Designer', dept: 'Design', status: 'Active', salary: '₹11,50,000' },
    { id: '5', name: 'Aisha Patel', role: 'DevOps Lead', dept: 'Engineering', status: 'Inactive', salary: '₹15,00,000' },
  ];

  // Icons list for library
  const sampleIcons = [
    { name: 'Palette', icon: Palette, category: 'Design' },
    { name: 'Type', icon: Type, category: 'Design' },
    { name: 'Building2', icon: Building2, category: 'Business' },
    { name: 'Users', icon: Users, category: 'Business' },
    { name: 'Clock', icon: Clock, category: 'Time' },
    { name: 'Calendar', icon: CalendarIcon, category: 'Time' },
    { name: 'Lock', icon: Lock, category: 'Security' },
    { name: 'User', icon: User, category: 'User' },
    { name: 'Settings', icon: Settings, category: 'System' },
    { name: 'Bell', icon: Bell, category: 'System' },
    { name: 'BarChart3', icon: BarChart3, category: 'Data' },
    { name: 'PieChart', icon: PieChart, category: 'Data' },
    { name: 'Search', icon: Search, category: 'Actions' },
    { name: 'Filter', icon: Filter, category: 'Actions' },
    { name: 'Share2', icon: Share2, category: 'Actions' },
    { name: 'Download', icon: Download, category: 'Actions' },
    { name: 'Plus', icon: Plus, category: 'Actions' },
    { name: 'Trash2', icon: Trash2, category: 'Actions' },
  ].filter((i) => i.name.toLowerCase().includes(iconSearch.toLowerCase()));

  return (
    <div className="space-y-8 pb-16">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-6 rounded-2xl bg-card border border-border shadow-2xs relative overflow-hidden">
        <div className="space-y-1 z-10">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
              System Specification v2.4
            </span>
            <span className="text-xs text-muted-foreground font-mono">EMS-DS-2026</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            Enterprise Design System
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-xl">
            A comprehensive, high-contrast tokenized component library designed for {envConfig.appTitle}. Every component supports Light and Dark themes natively.
          </p>
        </div>

        {/* Theme Switcher & Quick Controls */}
        <div className="flex items-center gap-3 z-10 shrink-0">
          <Button
            variant="outline"
            onClick={toggleTheme}
            className="gap-2 bg-background hover:bg-accent cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-slate-700 dark:text-slate-400" />
            )}
            <span className="text-xs font-bold capitalize">Theme: {theme}</span>
          </Button>
          <Button onClick={() => setShowCommandPalette(true)} className="gap-2 shadow-md">
            <Search className="h-4 w-4" />
            <span className="text-xs">Quick Search (⌘K)</span>
          </Button>
        </div>

        {/* Decorative background accent */}
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-gradient-to-l from-primary/10 via-primary/5 to-transparent pointer-events-none" />
      </div>

      {/* Sticky Filter Bar / Navigation Tabs */}
      <div className="sticky top-16 z-20 bg-background/90 backdrop-blur-md border-b border-border py-2 -mx-4 px-4 sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-1">
          <button
            onClick={() => setActiveTab('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
              activeTab === 'all'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'bg-muted/50 hover:bg-accent text-muted-foreground hover:text-foreground'
            }`}
          >
            View All Tokens
          </button>
          {sections.map((sec) => {
            const Icon = sec.icon;
            return (
              <button
                key={sec.id}
                onClick={() => {
                  setActiveTab(sec.id);
                  const el = document.getElementById(sec.id);
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  activeTab === sec.id
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-muted/40 hover:bg-accent text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{sec.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 1: COLOR PALETTE */}
      <section id="colors" className="space-y-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Palette className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">01. Color Palette & Semantic Tokens</h2>
          </div>
          <span className="text-xs text-muted-foreground font-mono">Tailwind HSL Variables</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {[
            { name: 'Primary', token: '--primary', bg: 'bg-primary', text: 'text-primary-foreground', hex: 'hsl(var(--primary))' },
            { name: 'Secondary', token: '--secondary', bg: 'bg-secondary', text: 'text-secondary-foreground', hex: 'hsl(var(--secondary))' },
            { name: 'Card', token: '--card', bg: 'bg-card', text: 'text-card-foreground', hex: 'hsl(var(--card))', border: true },
            { name: 'Background', token: '--background', bg: 'bg-background', text: 'text-foreground', hex: 'hsl(var(--background))', border: true },
            { name: 'Muted', token: '--muted', bg: 'bg-muted', text: 'text-muted-foreground', hex: 'hsl(var(--muted))' },
            { name: 'Accent', token: '--accent', bg: 'bg-accent', text: 'text-accent-foreground', hex: 'hsl(var(--accent))' },
            { name: 'Success', token: 'emerald-500', bg: 'bg-emerald-500', text: 'text-white', hex: '#10b981' },
            { name: 'Warning', token: 'amber-500', bg: 'bg-amber-500', text: 'text-white', hex: '#f59e0b' },
            { name: 'Danger', token: '--destructive', bg: 'bg-destructive', text: 'text-destructive-foreground', hex: 'hsl(var(--destructive))' },
            { name: 'Info', token: 'blue-500', bg: 'bg-blue-500', text: 'text-white', hex: '#3b82f6' },
            { name: 'Border', token: '--border', bg: 'bg-border', text: 'text-foreground', hex: 'hsl(var(--border))' },
            { name: 'Popover', token: '--popover', bg: 'bg-popover', text: 'text-popover-foreground', hex: 'hsl(var(--popover))', border: true },
          ].map((c) => (
            <div
              key={c.name}
              onClick={() => copyToClipboard(c.token)}
              className="p-3 rounded-xl border border-border bg-card hover:shadow-md transition-all cursor-pointer group space-y-2"
            >
              <div
                className={`h-12 w-full rounded-lg ${c.bg} ${c.text} flex items-center justify-center font-bold text-xs shadow-2xs ${
                  c.border ? 'border border-border' : ''
                }`}
              >
                {c.name}
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="text-muted-foreground truncate">{c.token}</span>
                <Copy className="h-3 w-3 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 2: TYPOGRAPHY */}
      <section id="typography" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Type className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">02. Typography & Type Scale</h2>
          </div>
          <span className="text-xs text-muted-foreground font-mono">Inter / System Sans</span>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card space-y-5">
          <div className="space-y-2 border-b pb-4">
            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
              Display Headings
            </span>
            <div className="space-y-2">
              <h1 className="text-4xl font-extrabold tracking-tight text-foreground">
                H1. Enterprise Workforce Management (36px)
              </h1>
              <h2 className="text-3xl font-bold tracking-tight text-foreground">
                H2. Performance Review Cycle Q3 (30px)
              </h2>
              <h3 className="text-2xl font-bold tracking-tight text-foreground">
                H3. Employee Directory & Profiles (24px)
              </h3>
              <h4 className="text-xl font-semibold tracking-tight text-foreground">
                H4. Department Budget Allocation (20px)
              </h4>
              <h5 className="text-lg font-semibold text-foreground">
                H5. Attendance & Time Logs (18px)
              </h5>
              <h6 className="text-base font-semibold text-foreground">
                H6. System Audit Permissions (16px)
              </h6>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                Body & Paragraph Sizes
              </span>
              <p className="text-base font-normal text-foreground">
                Body Lead (16px): High contrast text engineered for long form analytical dashboards and policy documents.
              </p>
              <p className="text-sm font-normal text-foreground">
                Body Regular (14px): Standard component text used across tables, forms, list items, and cards.
              </p>
              <p className="text-xs font-normal text-muted-foreground">
                Body Small (12px): Secondary text used for timestamps, metadata descriptions, and helper captions.
              </p>
              <p className="text-[10px] font-medium text-muted-foreground">
                Caption Micro (10px): Badge text, status tags, and uppercase headers.
              </p>
            </div>

            <div className="space-y-2">
              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                Code & Monospace Tokens
              </span>
              <div className="p-3 rounded-xl bg-muted/60 font-mono text-xs text-foreground space-y-1">
                <p className="text-primary font-bold">const userRole = 'ADMIN_EXECUTIVE';</p>
                <p className="text-muted-foreground">// Permission verification matrix</p>
                <p>if (hasPermission('EMS_PAYROLL_READ')) {'{'}</p>
                <p className="pl-4">renderSalarySlip(employeeId);</p>
                <p>{'}'}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3: SPACING & RADIUS */}
      <section id="spacing" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Layout className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">03. Spacing Grid & Border Radius</h2>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Radius Box */}
          <div className="p-5 rounded-2xl border border-border bg-card space-y-3">
            <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Border Radius Tokens
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'sm (4px)', class: 'rounded-sm' },
                { label: 'md (6px)', class: 'rounded-md' },
                { label: 'lg (8px)', class: 'rounded-lg' },
                { label: 'xl (12px)', class: 'rounded-xl' },
                { label: '2xl (16px)', class: 'rounded-2xl' },
                { label: 'full (Pill)', class: 'rounded-full' },
              ].map((r) => (
                <div
                  key={r.label}
                  className={`h-14 ${r.class} border-2 border-primary/40 bg-primary/10 flex items-center justify-center text-[11px] font-bold text-primary`}
                >
                  {r.label}
                </div>
              ))}
            </div>
          </div>

          {/* Spacing Box */}
          <div className="p-5 rounded-2xl border border-border bg-card space-y-3">
            <h3 className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Spacing Rhythm Scale
            </h3>
            <div className="space-y-2">
              {[
                { name: 'space-1 (4px)', width: 'w-1' },
                { name: 'space-2 (8px)', width: 'w-2' },
                { name: 'space-4 (16px)', width: 'w-4' },
                { name: 'space-6 (24px)', width: 'w-6' },
                { name: 'space-8 (32px)', width: 'w-8' },
                { name: 'space-12 (48px)', width: 'w-12' },
              ].map((s) => (
                <div key={s.name} className="flex items-center gap-3">
                  <span className="text-[11px] font-mono text-muted-foreground w-28 shrink-0">
                    {s.name}
                  </span>
                  <div className={`h-3 bg-primary rounded-xs ${s.width}`} />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4: BUTTONS */}
      <section id="buttons" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <MousePointer className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">04. Buttons & Interactive Controls</h2>
          </div>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card space-y-6">
          {/* Variants */}
          <div className="space-y-2">
            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
              Button Variants
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="default">Primary Default</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="outline">Outline</Button>
              <Button variant="destructive">Destructive</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="link">Link Button</Button>
            </div>
          </div>

          {/* Sizes & Icons */}
          <div className="space-y-2 border-t pt-4">
            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
              Sizes & Icon Combinations
            </span>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" className="gap-1.5">
                <Plus className="h-3.5 w-3.5" />
                Small (sm)
              </Button>
              <Button size="default" className="gap-2">
                <Download className="h-4 w-4" />
                Default Size
              </Button>
              <Button size="lg" className="gap-2">
                <Sparkles className="h-5 w-5" />
                Large (lg)
              </Button>
              <Button size="icon" variant="outline" title="Settings">
                <Settings className="h-4 w-4" />
              </Button>
              <Button isLoading variant="default">
                Processing...
              </Button>
              <Button disabled variant="secondary">
                Disabled State
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 5: INPUTS & CONTROLS */}
      <section id="inputs" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">05. Inputs, Forms & Toggles</h2>
          </div>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {/* Text Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">Standard Text Input</label>
            <Input placeholder="Enter employee full name..." />
          </div>

          {/* Password Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">Password Field</label>
            <div className="relative">
              <Input
                type={showPassword ? 'text' : 'password'}
                defaultValue="secretPass123!"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {/* Select Dropdown */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">Select Menu</label>
            <Select value={selectValue} onChange={(e) => setSelectValue(e.target.value)}>
              <option value="full-time">Full-Time Employee</option>
              <option value="part-time">Part-Time Contractor</option>
              <option value="intern">Internship Context</option>
            </Select>
          </div>

          {/* Checkboxes */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-foreground">Checkboxes</label>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={checkboxState}
                  onChange={(e) => setCheckboxState(e.target.checked)}
                  className="rounded text-primary focus:ring-primary h-4 w-4 border-input"
                />
                <span>Enable Email Notifications</span>
              </label>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer opacity-50">
                <input type="checkbox" disabled checked className="rounded h-4 w-4" />
                <span>Disabled Mandatory Option</span>
              </label>
            </div>
          </div>

          {/* Switch Toggle */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-foreground">Switch Toggle</label>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setSwitchState(!switchState)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                  switchState ? 'bg-primary' : 'bg-muted border border-border'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    switchState ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
              <span className="text-xs font-medium text-foreground">
                {switchState ? 'Two-Factor Authentication Active' : 'Disabled'}
              </span>
            </div>
          </div>

          {/* Error State Input */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-red-500">Validation Error State</label>
            <Input error="Email address is already registered in organization" defaultValue="invalid-email@" />
          </div>
        </div>
      </section>

      {/* SECTION 05B: ENTERPRISE FORM SYSTEM */}
      <section id="form-system" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">05b. Enterprise Form System (React Hook Form + Zod)</h2>
          </div>
          <span className="text-xs text-muted-foreground font-mono">React Hook Form + Zod</span>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
          <div className="text-xs text-muted-foreground">
            Unified, reusable form system with real-time Zod schema validation, accessible labels, consistent error states, and light/dark theme support across all input types.
          </div>
          <EnterpriseFormDemo />
        </div>
      </section>

      {/* SECTION 6: CARDS & CONTAINERS */}
      <section id="cards" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">06. Cards & Metric Containers</h2>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* KPI Card */}
          <Card className="hover:border-primary/50 transition-all cursor-pointer group">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-xs font-bold text-muted-foreground uppercase">
                Active Workforce
              </CardTitle>
              <Users className="h-4 w-4 text-primary group-hover:scale-110 transition-transform" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-black text-foreground">248 Staff</div>
              <div className="flex items-center gap-1 text-xs text-emerald-500 font-bold mt-1">
                <TrendingUp className="h-3.5 w-3.5" />
                <span>+12.4% from last month</span>
              </div>
            </CardContent>
          </Card>

          {/* Action Card */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Payroll Disbursement</CardTitle>
              <CardDescription className="text-xs">
                Monthly cycle ready for approval
              </CardDescription>
            </CardHeader>
            <CardFooter className="flex justify-between">
              <Badge variant="warning">Pending Signoff</Badge>
              <Button size="sm">Review Slip</Button>
            </CardFooter>
          </Card>

          {/* Border Accent Card */}
          <Card className="border-l-4 border-l-primary bg-card">
            <CardHeader>
              <CardTitle className="text-sm">System Security Matrix</CardTitle>
              <CardDescription className="text-xs">
                Role-based authorization rules enforced across all API endpoints.
              </CardDescription>
            </CardHeader>
          </Card>
        </div>
      </section>

      {/* SECTION 7: BADGES & STATUS */}
      <section id="badges" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Tag className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">07. Badges & Live Status Indicators</h2>
          </div>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
          <div className="space-y-2">
            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
              Badge Variants
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default">Default Primary</Badge>
              <Badge variant="secondary">Secondary</Badge>
              <Badge variant="outline">Outline</Badge>
              <Badge variant="destructive">Destructive</Badge>
              <Badge variant="warning">Warning / Pending</Badge>
            </div>
          </div>

          <div className="space-y-2 border-t pt-4">
            <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
              Pulsing Status Dots
            </span>
            <div className="flex flex-wrap items-center gap-6">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>Online / Active</span>
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                <span>Away / On Leave</span>
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
                <span>Busy / Terminated</span>
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
                <span>Offline</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 8: ICON LIBRARY */}
      <section id="icons" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Smile className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">08. Lucide Icon Matrix</h2>
          </div>
          <div className="w-48">
            <Input
              placeholder="Search icons..."
              value={iconSearch}
              onChange={(e) => setIconSearch(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
          {sampleIcons.map((ic) => {
            const Icon = ic.icon;
            return (
              <div
                key={ic.name}
                onClick={() => copyToClipboard(`<${ic.name} className="h-5 w-5" />`)}
                className="p-3 rounded-xl border border-border bg-card hover:border-primary hover:bg-accent/50 flex flex-col items-center justify-center gap-2 transition-all cursor-pointer group text-center"
              >
                <Icon className="h-6 w-6 text-muted-foreground group-hover:text-primary group-hover:scale-110 transition-transform" />
                <span className="text-[11px] font-bold text-foreground truncate w-full">
                  {ic.name}
                </span>
                <span className="text-[9px] text-muted-foreground">{ic.category}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* SECTION 9: DIALOGS & MODALS */}
      <section id="dialogs" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Maximize2 className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">09. Dialogs & Modal Overlays</h2>
          </div>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card flex flex-wrap items-center gap-3">
          <Button onClick={() => setIsDialogOpen(true)} className="gap-2">
            <Maximize2 className="h-4 w-4" />
            Open Standard Dialog
          </Button>

          <Dialog
            isOpen={isDialogOpen}
            onClose={() => setIsDialogOpen(false)}
            title="System Policy Update"
            description="All employees must confirm compliance with updated data privacy guidelines."
            footer={
              <>
                <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
                  Cancel
                </Button>
                <Button onClick={() => setIsDialogOpen(false)}>I Agree & Confirm</Button>
              </>
            }
          >
            <div className="space-y-3 text-xs text-muted-foreground leading-relaxed">
              <p>
                {envConfig.appTitle} enforces strict AES-256 encrypted role authorization across all workspace departments and API routes.
              </p>
              <div className="p-3 rounded-xl bg-muted border border-border text-foreground font-mono">
                Security Policy ID: SEC-CONF-2026-X8
              </div>
            </div>
          </Dialog>
        </div>
      </section>

      {/* SECTION 10: DRAWER */}
      <section id="drawer" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Sliders className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">10. Drawer & Slide-over Panels</h2>
          </div>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            onClick={() => {
              setDrawerPosition('right');
              setIsDrawerOpen(true);
            }}
          >
            Open Right Drawer
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setDrawerPosition('left');
              setIsDrawerOpen(true);
            }}
          >
            Open Left Drawer
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setDrawerPosition('bottom');
              setIsDrawerOpen(true);
            }}
          >
            Open Bottom Sheet
          </Button>

          <Drawer
            isOpen={isDrawerOpen}
            onClose={() => setIsDrawerOpen(false)}
            title="Employee Audit Trail"
            description="Detailed activity logs for Sarha Jenkins"
            position={drawerPosition}
            footer={
              <Button onClick={() => setIsDrawerOpen(false)} size="sm">
                Close Drawer
              </Button>
            }
          >
            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-xl border border-border bg-muted/40">
                <p className="font-bold text-foreground">Promoted to Staff Engineer</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Aug 02, 2026 by Admin</p>
              </div>
              <div className="p-3 rounded-xl border border-border bg-muted/40">
                <p className="font-bold text-foreground">Salary Adjustment Approved</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Jul 15, 2026 by HR</p>
              </div>
            </div>
          </Drawer>
        </div>
      </section>

      {/* SECTION 11: DATA TABLES */}
      <section id="tables" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <TableIcon className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">11. High-Density Data Tables</h2>
          </div>
          <div className="w-52">
            <Input
              placeholder="Filter table rows..."
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 border-b border-border text-muted-foreground font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="p-3.5 w-10">
                    <input type="checkbox" className="rounded" />
                  </th>
                  <th className="p-3.5">Employee</th>
                  <th className="p-3.5">Department</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5">Annual Compensation</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {tableData
                  .filter((r) => r.name.toLowerCase().includes(tableSearch.toLowerCase()))
                  .map((row) => (
                    <tr key={row.id} className="hover:bg-accent/40 transition-colors">
                      <td className="p-3.5">
                        <input
                          type="checkbox"
                          checked={selectedRows.includes(row.id)}
                          onChange={() => {
                            setSelectedRows((prev) =>
                              prev.includes(row.id)
                                ? prev.filter((i) => i !== row.id)
                                : [...prev, row.id]
                            );
                          }}
                          className="rounded"
                        />
                      </td>
                      <td className="p-3.5 font-bold text-foreground">{row.name}</td>
                      <td className="p-3.5 text-muted-foreground">{row.dept}</td>
                      <td className="p-3.5">
                        <Badge
                          variant={
                            row.status === 'Active'
                              ? 'default'
                              : row.status === 'On Leave'
                              ? 'warning'
                              : 'destructive'
                          }
                        >
                          {row.status}
                        </Badge>
                      </td>
                      <td className="p-3.5 font-mono text-foreground font-semibold">{row.salary}</td>
                      <td className="p-3.5 text-right">
                        <Button size="icon" variant="ghost" className="h-7 w-7">
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          <div className="p-3 border-t border-border bg-muted/20">
            <Pagination currentPage={tablePage} totalPages={4} onPageChange={setTablePage} />
          </div>
        </div>
      </section>

      {/* SECTION 12: CALENDAR & DATEPICKER */}
      <section id="calendar" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <CalendarIcon className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">12. Calendar & DatePicker Controls</h2>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
          <div className="p-5 rounded-2xl border border-border bg-card space-y-3">
            <h3 className="text-xs font-bold text-foreground uppercase">Interactive Calendar</h3>
            <Calendar
              selectedDate={selectedCalendarDate}
              onSelectDate={setSelectedCalendarDate}
              highlightDates={{
                '2026-08-05': 'success',
                '2026-08-12': 'warning',
                '2026-08-20': 'danger',
              }}
            />
          </div>

          <div className="p-5 rounded-2xl border border-border bg-card space-y-4">
            <h3 className="text-xs font-bold text-foreground uppercase">DatePicker Popovers</h3>
            <div className="space-y-2">
              <label className="text-xs font-semibold text-muted-foreground">Select Start Date</label>
              <DatePicker
                value={selectedDatePickerDate}
                onChange={setSelectedDatePickerDate}
                placeholder="Pick date..."
              />
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 13: CHARTS */}
      <section id="charts" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">13. Recharts Theme-Aware Data Visuals</h2>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Area Chart */}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="text-sm">Revenue vs Expenses</CardTitle>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="name" stroke="#888888" fontSize={12} />
                  <YAxis stroke="#888888" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'hsl(var(--card))',
                      borderColor: 'hsl(var(--border))',
                      borderRadius: '12px',
                      color: 'hsl(var(--card-foreground))',
                    }}
                  />
                  <Area type="monotone" dataKey="revenue" stroke="#6366f1" fill="#6366f1" fillOpacity={0.2} />
                  <Area type="monotone" dataKey="expenses" stroke="#f43f5e" fill="#f43f5e" fillOpacity={0.1} />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Pie / Donut Chart */}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Headcount by Dept</CardTitle>
            </CardHeader>
            <CardContent className="h-64 flex items-center justify-center">
              <ResponsiveContainer width="100%" height="100%">
                <RePieChart>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={80}
                    paddingAngle={4}
                    dataKey="value"
                  >
                    {pieData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip />
                </RePieChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* SECTION 14: TOAST NOTIFICATIONS */}
      <section id="toasts" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">14. Notification Toasts</h2>
          </div>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card flex flex-wrap items-center gap-3">
          <Button
            onClick={() => toast.success('Employee Onboarded', 'Sarah Jenkins added to Engineering team.')}
            className="bg-emerald-600 hover:bg-emerald-700 text-white gap-2"
          >
            <CheckCircle2 className="h-4 w-4" />
            Trigger Success Toast
          </Button>

          <Button
            onClick={() => toast.error('Disbursement Failed', 'Bank server timed out during payroll payout.')}
            variant="destructive"
            className="gap-2"
          >
            <AlertTriangle className="h-4 w-4" />
            Trigger Error Toast
          </Button>

          <Button
            onClick={() => toast.warning('Leave Approvals Pending', '2 department leave requests await your review.')}
            variant="outline"
            className="border-amber-500/50 text-amber-600 dark:text-amber-400 gap-2"
          >
            <AlertTriangle className="h-4 w-4" />
            Trigger Warning Toast
          </Button>

          <Button
            onClick={() => toast.info('System Audit Log', 'Permissions updated for Admin user role.')}
            variant="secondary"
            className="gap-2"
          >
            <Info className="h-4 w-4" />
            Trigger Info Toast
          </Button>

          <Button
            onClick={() => {
              const id = toast.loading('Syncing Cloud Database...', 'Establishing secure SSL handshake');
              setTimeout(() => {
                toast.success({ id, title: 'Sync Completed', description: 'All 1,240 records synchronized.' });
              }, 2500);
            }}
            variant="outline"
            className="gap-2"
          >
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            Trigger Loading Toast
          </Button>

          <Button
            onClick={() => {
              toast.promise(
                new Promise((resolve) => setTimeout(() => resolve('Report Generated'), 2000)),
                {
                  loading: 'Exporting Payroll Data...',
                  success: (res) => `${res}: Download complete.`,
                  error: 'Export failed',
                }
              );
            }}
            variant="outline"
            className="gap-2 border-primary/40 text-primary"
          >
            <Sparkles className="h-4 w-4" />
            Trigger Promise Toast
          </Button>

          <Button
            onClick={async () => {
              const confirmed = await confirm({
                title: 'Confirm Critical Operation',
                message: 'Are you sure you want to proceed with purging obsolete system records? This action cannot be undone.',
                variant: 'danger',
                confirmText: 'Purge Records',
                cancelText: 'Cancel',
              });
              if (confirmed) {
                notify.deleted('Purged Records', 'All selected archived items removed.');
              } else {
                notify.info('Operation Cancelled', 'No records were modified.');
              }
            }}
            variant="outline"
            className="gap-2 border-destructive/40 text-destructive hover:bg-destructive/10"
          >
            <AlertTriangle className="h-4 w-4" />
            Trigger Confirmation Dialog
          </Button>

          <Button
            onClick={() => toast.dismiss()}
            variant="ghost"
            className="gap-2 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
            Dismiss All
          </Button>
        </div>
      </section>

      {/* SECTION 15: SKELETON LOADERS */}
      <section id="skeletons" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">15. Skeleton Shimmer Loaders</h2>
          </div>
        </div>

        <div className="p-5 rounded-2xl border border-border bg-card grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-3">
            <Skeleton className="h-10 w-10 rounded-full" />
            <Skeleton className="h-4 w-3/4 rounded-md" />
            <Skeleton className="h-3 w-1/2 rounded-md" />
          </div>
          <div className="space-y-3">
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-4 w-full rounded-md" />
          </div>
          <div className="space-y-3">
            <Skeleton className="h-8 w-24 rounded-lg" />
            <Skeleton className="h-4 w-full rounded-md" />
            <Skeleton className="h-4 w-2/3 rounded-md" />
          </div>
        </div>
      </section>

      {/* SECTION 16: EMPTY STATE */}
      <section id="empty" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">16. Empty State Component</h2>
          </div>
        </div>

        <EmptyState
          title="No Leave Applications Found"
          description="There are currently no active leave applications requiring your manager approval for this review cycle."
          actionLabel="Apply for Leave"
          onAction={() => toast.info('Opening Leave Application Dialog')}
          secondaryActionLabel="Refresh Table"
          onSecondaryAction={() => toast.info('Refreshed Data')}
        />
      </section>

      {/* SECTION 17: SYSTEM PAGES (404, 403, LOADING) */}
      <section id="pages" className="space-y-4 pt-4">
        <div className="flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-2">
            <FileX className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold text-foreground">17. System Error & Loading Pages</h2>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card
            onClick={() => setPreviewPage('404')}
            className="p-5 hover:border-primary transition-all cursor-pointer group text-center space-y-2"
          >
            <div className="h-12 w-12 rounded-2xl bg-red-500/10 text-red-500 flex items-center justify-center mx-auto group-hover:scale-110 transition-transform">
              <FileX className="h-6 w-6" />
            </div>
            <h3 className="font-bold text-sm text-foreground">404 Not Found Page</h3>
            <p className="text-xs text-muted-foreground">Preview missing route fallback interface</p>
          </Card>

          <Card
            onClick={() => setPreviewPage('403')}
            className="p-5 hover:border-amber-500 transition-all cursor-pointer group text-center space-y-2"
          >
            <div className="h-12 w-12 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mx-auto group-hover:scale-110 transition-transform">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <h3 className="font-bold text-sm text-foreground">403 Forbidden Page</h3>
            <p className="text-xs text-muted-foreground">Preview restricted access role matrix</p>
          </Card>

          <Card
            onClick={() => setPreviewPage('loading')}
            className="p-5 hover:border-primary transition-all cursor-pointer group text-center space-y-2"
          >
            <div className="h-12 w-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto group-hover:scale-110 transition-transform">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
            <h3 className="font-bold text-sm text-foreground">Full Loading Page</h3>
            <p className="text-xs text-muted-foreground">Preview system boot & sync animation</p>
          </Card>
        </div>

        {/* Modal Page Previews */}
        {previewPage !== 'none' && (
          <Dialog
            isOpen={true}
            onClose={() => setPreviewPage('none')}
            title={`Standalone Page Preview (${String(previewPage).toUpperCase()})`}
            maxWidth="4xl"
          >
            {previewPage === '404' && <NotFoundPage />}
            {previewPage === '403' && <ForbiddenPage />}
            {previewPage === 'loading' && <LoadingPage onComplete={() => setPreviewPage('none')} />}
          </Dialog>
        )}
      </section>

      {/* Global Command Palette Modal (⌘K) */}
      <Dialog
        isOpen={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        title="Global Command Palette"
        description="Search system shortcuts, navigate features, or execute actions"
        maxWidth="lg"
      >
        <div className="space-y-3">
          <Input placeholder="Type a command or search..." autoFocus className="h-10 text-sm" />
          <div className="space-y-1 text-xs">
            {sections.slice(0, 6).map((sec) => {
              const Icon = sec.icon;
              return (
                <button
                  key={sec.id}
                  onClick={() => {
                    setShowCommandPalette(false);
                    const el = document.getElementById(sec.id);
                    if (el) el.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-accent text-foreground transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-2">
                    <Icon className="h-4 w-4 text-primary" />
                    <span className="font-medium">{sec.name}</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground font-mono">Jump to token</span>
                </button>
              );
            })}
          </div>
        </div>
      </Dialog>
    </div>
  );
};
