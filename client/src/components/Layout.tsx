import { NavLink, Outlet } from 'react-router-dom';
import { LayoutDashboard, ShoppingCart, Receipt, Package, Truck, Users, Wallet, BarChart3, Settings, LogOut, Clock, Tags, Building2, PanelLeftClose, PanelLeftOpen, ChartColumn, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth, atLeast, useShop, type Role } from '../lib/auth.tsx';
import { api } from '../lib/api.ts';
import { cx } from './ui.tsx';

const NAV: { to: string; label: string; icon: LucideIcon; min: Role }[] = [
  { to: '/pos', label: 'Billing', icon: ShoppingCart, min: 'cashier' },
  { to: '/sales', label: 'Bills', icon: Receipt, min: 'cashier' },
  { to: '/shift', label: 'Shift / Day end', icon: Clock, min: 'cashier' },
  { to: '/customers', label: 'Customers', icon: Users, min: 'cashier' },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, min: 'manager' },
  { to: '/analytics', label: 'Analytics (charts)', icon: ChartColumn, min: 'manager' },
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
  const shop = useShop();
  const shift = useQuery({ queryKey: ['shift-current'], queryFn: () => api.get('/shifts/current'), refetchInterval: 60_000 });
  const open = !!shift.data?.summary;
  // Menu shows icons only on small screens (or when the user collapses it) to give pages more room.
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem('pos_menu_collapsed');
    return saved ? saved === '1' : window.innerWidth < 1280;
  });
  const toggle = () =>
    setCollapsed((c) => {
      localStorage.setItem('pos_menu_collapsed', c ? '0' : '1');
      return !c;
    });
  return (
    <div className="flex h-full">
      <aside className={cx('no-print flex shrink-0 flex-col bg-slate-900 text-slate-300 transition-[width]', collapsed ? 'w-16' : 'w-56')}>
        <div className={cx('flex items-center py-4', collapsed ? 'justify-center px-2' : 'justify-between px-4')}>
          {!collapsed && (
            <div className="min-w-0">
              <div className="text-base font-bold leading-tight text-white">{shop?.name}</div>
              {shop?.address && <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-slate-400">{shop.address}</div>}
            </div>
          )}
          <button onClick={toggle} className="rounded-lg p-2 hover:bg-slate-800 hover:text-white" title={collapsed ? 'Show menu names' : 'Make menu smaller'}>
            {collapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2">
          {NAV.filter((n) => atLeast(user, n.min)).map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              title={n.label}
              className={({ isActive }) =>
                cx('flex items-center gap-3 rounded-lg py-2 text-sm', collapsed ? 'justify-center px-2' : 'px-3', isActive ? 'bg-indigo-600 text-white' : 'hover:bg-slate-800 hover:text-white')
              }
            >
              <n.icon className={collapsed ? 'h-5 w-5' : 'h-4 w-4'} />
              {!collapsed && <span className="truncate">{n.label}</span>}
            </NavLink>
          ))}
        </nav>
        <div className={cx('border-t border-slate-800 text-xs', collapsed ? 'p-2' : 'p-3')}>
          <div className={cx('flex items-center gap-2', collapsed && 'justify-center')} title={`${user?.counter} · ${open ? 'Shift open' : 'No shift'}`}>
            <span className={cx('h-2 w-2 shrink-0 rounded-full', open ? 'bg-emerald-400' : 'bg-amber-400')} />
            {!collapsed && (
              <span className="truncate">
                {user?.counter} · {open ? 'Shift open' : 'No shift'}
              </span>
            )}
          </div>
          <div className={cx('mt-2 flex items-center', collapsed ? 'justify-center' : 'justify-between gap-2')}>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate font-semibold text-white">{user?.full_name}</div>
                <div className="capitalize text-slate-400">{user?.role}</div>
              </div>
            )}
            <button onClick={logout} className="rounded-lg p-2 hover:bg-slate-800 hover:text-white" title={`Log out ${user?.full_name ?? ''}`}>
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
      {/* @container: pages size themselves by the space they really have (not the whole window) */}
      <main className="@container min-w-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
    </div>
  );
}

export function Page({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx('mx-auto max-w-7xl p-4 @3xl:p-6', className)}>{children}</div>;
}
