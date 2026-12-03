import React, { useEffect, useState } from 'react';
import {
  Shield,
  User,
  Landmark,
  Tv,
  FileSpreadsheet,
  Settings,
  ExternalLink,
  X,
  Check,
  Sun,
  Moon,
} from 'lucide-react';
import { CONTRACT_ADDRESS, DEPLOY_BLOCK, MONAD_TESTNET } from '../config';
import { useTheme } from '../context/ThemeContext';

interface NavbarProps {
  currentRoute: string;
}

export const Navbar: React.FC<NavbarProps> = ({ currentRoute }) => {
  const { theme, toggleTheme } = useTheme();
  const [showSettings, setShowSettings] = useState(false);
  const [contractInput, setContractInput] = useState(
    typeof window !== 'undefined' ? localStorage.getItem('pp_contract_address') || CONTRACT_ADDRESS : CONTRACT_ADDRESS
  );
  const [deployBlockInput, setDeployBlockInput] = useState(
    typeof window !== 'undefined' ? localStorage.getItem('pp_deploy_block') || String(DEPLOY_BLOCK) : String(DEPLOY_BLOCK)
  );
  const [savedNotice, setSavedNotice] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  useEffect(() => {
    if (!showSettings) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsError(null);
        setShowSettings(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [showSettings]);

  const saveSettings = () => {
    const trimmedContract = contractInput.trim() || '0x_PLACEHOLDER';
    const trimmedBlock = deployBlockInput.trim() || '0';

    if (
      trimmedContract !== '0x_PLACEHOLDER' &&
      !/^0x[a-fA-F0-9]{40}$/.test(trimmedContract)
    ) {
      setSettingsError('Contract address must be 0x_PLACEHOLDER or a valid 42-character 0x hex address.');
      return;
    }

    if (!/^\d+$/.test(trimmedBlock)) {
      setSettingsError('Deployment block number must be a valid non-negative integer.');
      return;
    }

    setSettingsError(null);
    if (typeof window !== 'undefined') {
      localStorage.setItem('pp_contract_address', trimmedContract);
      localStorage.setItem('pp_deploy_block', trimmedBlock);
      setSavedNotice(true);
      setTimeout(() => {
        window.location.reload();
      }, 600);
    }
  };

  const resetDefaults = () => {
    setContractInput('0x_PLACEHOLDER');
    setDeployBlockInput('0');
    setSettingsError(null);
  };

  const navLinks = [
    { href: '#/plot/1', label: 'Public Deed', shortLabel: 'Deeds', icon: Shield },
    { href: '#/me', label: 'Trader Wallet', shortLabel: 'Wallet', icon: User },
    { href: '#/ledger', label: 'Deeds Ledger', shortLabel: 'Ledger', icon: FileSpreadsheet },
    { href: '#/registrar', label: 'Registrar', shortLabel: 'Registrar', icon: Landmark },
    { href: '#/screen', label: 'Stage Screen', shortLabel: 'Screen', icon: Tv },
  ];

  const isLinkActive = (href: string) => {
    if (href.startsWith('#/plot') && currentRoute.startsWith('#/plot')) return true;
    return currentRoute === href;
  };

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#0d1322]/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800/80 text-slate-900 dark:text-slate-100 no-print transition-colors duration-200">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Brand Logo */}
          <a href="#/plot/1" className="flex items-center gap-2.5 shrink-0 group">
            <div className="w-8 h-8 rounded-lg bg-[#5c3a21] dark:bg-[#4a2e1b] border border-yellow-500/50 flex items-center justify-center text-yellow-300 transition-colors group-hover:bg-[#6e4628]">
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" strokeWidth="2.2">
                <rect x="4" y="4" width="16" height="16" rx="2" stroke="#facc15" />
                <path d="M4 11h16" stroke="#60a5fa" />
                <path d="M11 4v16" stroke="#facc15" />
              </svg>
            </div>
            <span className="font-display font-bold text-slate-900 dark:text-white text-base tracking-tight whitespace-nowrap">
              PlotProof
            </span>
          </a>

          {/* Desktop Navigation Links */}
          <nav className="hidden md:flex items-center h-full gap-1 lg:gap-2">
            {navLinks.map((item) => {
              const Icon = item.icon;
              const active = isLinkActive(item.href);
              return (
                <a
                  key={item.href}
                  href={item.href}
                  className={`relative h-full inline-flex items-center gap-1.5 px-3 text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'text-blue-700 dark:text-sky-400 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600 dark:text-sky-400' : ''}`} />
                  <span>{item.label}</span>
                  {active && (
                    <span className="absolute bottom-0 left-2 right-2 h-0.5 bg-yellow-500 dark:bg-yellow-400 rounded-t-full" />
                  )}
                </a>
              );
            })}
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 transition border border-slate-200 dark:border-slate-800 text-xs font-medium whitespace-nowrap shrink-0"
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-slate-700 shrink-0" />
              )}
              <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>

            <button
              onClick={() => setShowSettings(true)}
              className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 transition border border-slate-200 dark:border-slate-800 shrink-0"
              title="Chain Settings & Contract Address"
              aria-label="Chain Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Navigation Dock */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 dark:bg-[#0d1322]/95 backdrop-blur-lg border-t border-slate-200 dark:border-slate-800 px-2 flex items-center justify-around no-print transition-colors duration-200">
        {navLinks.map((item) => {
          const Icon = item.icon;
          const active = isLinkActive(item.href);
          return (
            <a
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center min-h-[44px] px-2 rounded-lg text-[10px] font-semibold whitespace-nowrap shrink-0 transition ${
                active
                  ? 'text-blue-700 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5 shrink-0" />
              <span>{item.shortLabel}</span>
            </a>
          );
        })}
      </nav>

      {/* Settings Modal */}
      {showSettings && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSettingsError(null);
              setShowSettings(false);
            }
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                  Monad Testnet Configuration
                </h3>
              </div>
              <button
                onClick={() => {
                  setSettingsError(null);
                  setShowSettings(false);
                }}
                className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                aria-label="Close Settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div>
                <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1.5">
                  Contract Address (Monad Testnet)
                </label>
                <input
                  type="text"
                  value={contractInput}
                  onChange={(e) => setContractInput(e.target.value)}
                  placeholder="0x_PLACEHOLDER"
                  className="w-full bg-slate-50 dark:bg-[#090d16] border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100 font-mono text-xs focus:outline-none focus:border-emerald-500"
                />
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Leave <code className="text-emerald-600 dark:text-emerald-400">0x_PLACEHOLDER</code> to run the local cadastre simulator, or paste a deployed Monad Testnet contract address.
                </p>
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 font-medium mb-1.5">
                  Deployment Block Number
                </label>
                <input
                  type="text"
                  value={deployBlockInput}
                  onChange={(e) => setDeployBlockInput(e.target.value)}
                  placeholder="0"
                  className="w-full bg-slate-50 dark:bg-[#090d16] border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100 font-mono text-xs tabular-nums focus:outline-none focus:border-emerald-500"
                />
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Start block used by <code className="text-emerald-600 dark:text-emerald-400">getLogs</code> for fast deed indexation.
                </p>
              </div>

              <div className="bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 text-slate-600 dark:text-slate-400">
                <div className="px-3 py-2 flex justify-between">
                  <span>Chain ID</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-200">10143 (Monad Testnet)</span>
                </div>
                <div className="px-3 py-2 flex justify-between">
                  <span>RPC Endpoint</span>
                  <span className="font-mono text-slate-900 dark:text-slate-200">https://testnet-rpc.monad.xyz</span>
                </div>
                <div className="px-3 py-2 flex justify-between items-center">
                  <span>Block Explorer</span>
                  <a
                    href={MONAD_TESTNET.blockExplorers.default.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 font-medium"
                  >
                    <span>MonadVision</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              {settingsError && (
                <div className="p-2.5 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-300 text-xs">
                  {settingsError}
                </div>
              )}

              {savedNotice && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-lg text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>Configuration saved. Reloading registry...</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0d1322] flex items-center justify-between gap-2">
              <button
                onClick={resetDefaults}
                className="px-3 py-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg text-xs font-medium hover:bg-slate-200/60 dark:hover:bg-slate-800 transition whitespace-nowrap"
              >
                Reset to Simulator
              </button>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setSettingsError(null);
                    setShowSettings(false);
                  }}
                  className="px-3.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg font-medium text-xs transition whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  onClick={saveSettings}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-semibold text-xs transition inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save & Reload</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
