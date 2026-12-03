import React, { useState, useEffect } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { Navbar } from './components/Navbar';
import { PlotPage } from './pages/PlotPage';
import { MePage } from './pages/MePage';
import { RegistrarPage } from './pages/RegistrarPage';
import { ScreenPage } from './pages/ScreenPage';
import { LedgerPage } from './pages/LedgerPage';

export default function App() {
  const [currentRoute, setCurrentRoute] = useState<string>(
    typeof window !== 'undefined' ? window.location.hash || '#/plot/1' : '#/plot/1'
  );

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash || '#/plot/1';
      setCurrentRoute(hash);
    };

    window.addEventListener('hashchange', handleHashChange);
    if (!window.location.hash) {
      window.location.hash = '#/plot/1';
    }

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  const normalizedRoute = currentRoute.split('?')[0].replace(/\/+$/, '') || '#/plot/1';

  const renderCurrentPage = () => {
    if (normalizedRoute === '#/plot' || normalizedRoute.startsWith('#/plot/')) {
      const idStr = normalizedRoute.replace('#/plot/', '').replace('#/plot', '');
      const plotId = parseInt(idStr, 10);
      return <PlotPage plotId={!isNaN(plotId) && plotId >= 1 ? plotId : 1} />;
    }

    if (normalizedRoute === '#/me') {
      return <MePage />;
    }

    if (normalizedRoute === '#/registrar') {
      return <RegistrarPage />;
    }

    if (normalizedRoute === '#/screen') {
      return <ScreenPage />;
    }

    if (normalizedRoute === '#/ledger') {
      return <LedgerPage />;
    }

    return <PlotPage plotId={1} />;
  };

  const isScreenView = normalizedRoute === '#/screen';

  return (
    <ThemeProvider>
      <div className="min-h-screen bg-[#f8fafc] text-slate-900 dark:bg-[#090d16] dark:text-slate-100 flex flex-col selection:bg-emerald-500 selection:text-white transition-colors duration-200">
        {!isScreenView && <Navbar currentRoute={currentRoute} />}

        <main className="flex-1 pb-20 md:pb-10">
          {renderCurrentPage()}
        </main>

        {!isScreenView && (
          <footer className="border-t border-[#d6c2ab] dark:border-[#3d2e22] bg-white dark:bg-[#0d1322] py-5 text-xs text-slate-500 dark:text-slate-400 no-print transition-colors duration-200">
            <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
              <span className="font-medium text-[#6b4226] dark:text-[#d9b38c]">
                PlotProof · Immutable Cadastre &amp; Title Deed Registry
              </span>
              <span className="font-mono text-[11px] tabular-nums text-blue-700 dark:text-sky-400">
                Monad Testnet · Chain ID 10143
              </span>
            </div>
          </footer>
        )}
      </div>
    </ThemeProvider>
  );
}
