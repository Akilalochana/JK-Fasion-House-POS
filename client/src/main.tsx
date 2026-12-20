import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { AuthProvider, useAuth, atLeast, type Role } from './lib/auth.tsx';
import { ToastProvider, Spinner } from './components/ui.tsx';
import { Layout } from './components/Layout.tsx';
import { LoginPage, ChangePasswordPage } from './pages/Login.tsx';
import { PosPage } from './pages/POS.tsx';
import { SalesPage } from './pages/Sales.tsx';
import { ShiftPage } from './pages/Shift.tsx';
import { CustomersPage } from './pages/Customers.tsx';
import { DashboardPage } from './pages/Dashboard.tsx';
import { AnalyticsPage } from './pages/Analytics.tsx';
import { ProductsPage } from './pages/Products.tsx';
import { LabelsPage } from './pages/Labels.tsx';
import { PurchasesPage } from './pages/Purchases.tsx';
import { SuppliersPage } from './pages/Suppliers.tsx';
import { ExpensesPage } from './pages/Expenses.tsx';
import { ReportsPage } from './pages/Reports.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { PrintReceipt, PrintShift, PrintLabels, PrintPurchase } from './print/PrintPages.tsx';

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

function Guard({ min, children }: { min: Role; children: ReactNode }) {
  const { user } = useAuth();
  if (!atLeast(user, min)) return <Navigate to="/pos" replace />;
  return <>{children}</>;
}

function App() {
  const { user, ready } = useAuth();
  if (!ready) return <Spinner />;
  if (!user) return <LoginPage />;
  if (user.must_change_password) return <ChangePasswordPage forced />;
  const home = atLeast(user, 'manager') ? '/dashboard' : '/pos';
  return (
    <Routes>
      <Route path="/print/receipt/:id" element={<PrintReceipt />} />
      <Route path="/print/shift/:id" element={<PrintShift />} />
      <Route path="/print/purchase/:id" element={<PrintPurchase />} />
      <Route path="/print/labels" element={<PrintLabels />} />
      <Route element={<Layout />}>
        <Route path="/pos" element={<PosPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/shift" element={<ShiftPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/password" element={<ChangePasswordPage />} />
        <Route path="/dashboard" element={<Guard min="manager"><DashboardPage /></Guard>} />
        <Route path="/analytics" element={<Guard min="manager"><AnalyticsPage /></Guard>} />
        <Route path="/products" element={<Guard min="manager"><ProductsPage /></Guard>} />
        <Route path="/labels" element={<Guard min="manager"><LabelsPage /></Guard>} />
        <Route path="/purchases" element={<Guard min="manager"><PurchasesPage /></Guard>} />
        <Route path="/suppliers" element={<Guard min="manager"><SuppliersPage /></Guard>} />
        <Route path="/expenses" element={<Guard min="manager"><ExpensesPage /></Guard>} />
        <Route path="/reports" element={<Guard min="manager"><ReportsPage /></Guard>} />
        <Route path="/settings" element={<Guard min="manager"><SettingsPage /></Guard>} />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
