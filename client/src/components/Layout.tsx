import { NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard, ShoppingCart, Receipt, Package, Truck, Users, Wallet, BarChart3, Settings, LogOut, Clock, Tags, Building2, type LucideIcon } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useAuth, atLeast, useSettings, type Role } from '../lib/auth.tsx';
import { api } from '../lib/api.ts';
import { cx } from './ui.tsx';

const NAV: { to: string; label: string; icon: LucideIcon; min: Role }[] = [
  { to: '/pos', label: 'Billing', icon: ShoppingCart, min: 'cashier' },
  { to: '/sales', label: 'Bills', icon: Receipt, min: 'cashier' },
  { to: '/shift', label: 'Shift / Day end', icon: Clock, min: 'cashier' },
  { to: '/customers', label: 'Customers', icon: Users, min: 'cashier' },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, min: 'manager' },
  { to: '/products', label: 'Items & Stock', icon: Package, min: 'manager' },
  { to: '/labels', label: 'Barcode labels', icon: Tags, min: 'manager' },
  { to: '/purchases', label: 'Purchases (GRN)', icon: Truck, min: 'manager' },
  { to: '/suppliers', label: 'Suppliers', icon: Building2, min: 'manager' },
  { to: '/expenses', label: 'Expenses', icon: Wallet, min: 'manager' },
  { to: '/reports', label: 'Reports', icon: BarChart3, min: 'manager' },
  { to: '/settings', label: 'Settings', icon: Settings, min: 'manager' },
];

export function Layout() {
  const { user, logout } = useAuth();
  const { data: settings } = useSettings();
  const shift = useQuery({ queryKey: ['shift-current'], queryFn: () => api.get('/shifts/current'), refetchInterval: 60_000 });
  const open = !!shift.data?.summary;
  return (
    <div className="flex h-full">
      <aside className="no-print flex w-56 shrink-0 flex-col bg-slate-900 text-slate-300">
        <div className="px-4 py-4">
          <div className="text-lg font-bold text-white">GeniusPOS</div>
          <div className="truncate text-xs text-slate-400">{settings?.shop_name}</div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2">
          {NAV.filter((n) => atLeast(user, n.min)).map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) => cx('flex items-center gap-3 rounded-lg px-3 py-2 text-sm', isActive ? 'bg-indigo-600 text-white' : 'hover:bg-slate-800 hover:text-white')}
            >
              <n.icon className="h-4 w-4" />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-800 p-3 text-xs">
          <div className="flex items-center gap-2">
            <span className={cx('h-2 w-2 rounded-full', open ? 'bg-emerald-400' : 'bg-amber-400')} />
            <span>
              {user?.counter} · {open ? 'Shift open' : 'No shift'}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between">
            <div>
              <div className="font-semibold text-white">{user?.full_name}</div>
              <div className="capitalize text-slate-400">{user?.role}</div>
            </div>
            <button onClick={logout} className="rounded-lg p-2 hover:bg-slate-800 hover:text-white" title="Log out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}

export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx('mx-auto max-w-7xl p-6', className)}>{children}</div>;
}
