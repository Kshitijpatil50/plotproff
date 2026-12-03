import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowRight,
  ExternalLink,
  Sun,
  Moon,
  ArrowLeft,
} from 'lucide-react';
import { MONAD_TESTNET } from '../config';
import { useTheme } from '../context/ThemeContext';
import type { PlotDoc, BlockedDoc, DeedRecord, PlotStatus } from '../types';
import { formatDeedNo, shortAddress, formatMon, isRealExplorerTx, ZERO_ADDRESS } from '../utils/crypto';
import { subscribePlots, subscribeBlocked } from '../services/db';
import {
  fetchPlotState,
  fetchSaleState,
  fetchDeedHistory,
  subscribeChainUpdates,
} from '../services/blockchain';
import { LeafletMap } from '../components/LeafletMap';

export const ScreenPage: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const [plots, setPlots] = useState<PlotDoc[]>([]);
  const [plotStatuses, setPlotStatuses] = useState<Record<number, PlotStatus>>({});
  const [blockedList, setBlockedList] = useState<BlockedDoc[]>([]);
  const [deeds, setDeeds] = useState<DeedRecord[]>([]);
  const [tokenizedCount, setTokenizedCount] = useState<number>(0);
  const [pulsePlotId, setPulsePlotId] = useState<number | null>(null);
  const lastDeedNoRef = React.useRef<bigint>(0n);
  const pulseTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const unsubPlots = subscribePlots(setPlots);
    const unsubBlocked = subscribeBlocked(setBlockedList);
    return () => {
      unsubPlots();
      unsubBlocked();
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    };
  }, []);

  const refreshScreenState = async () => {
    if (plots.length === 0) return;

    try {
      const deedHistory = await fetchDeedHistory();
      setDeeds(deedHistory);

      if (deedHistory.length > 0) {
        const latest = deedHistory[deedHistory.length - 1];
        if (lastDeedNoRef.current > 0n && latest.deedNo > lastDeedNoRef.current) {
          setPulsePlotId(Number(latest.plotId));
          if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
          pulseTimerRef.current = setTimeout(() => setPulsePlotId(null), 4500);
        }
        lastDeedNoRef.current = latest.deedNo;
      } else {
        lastDeedNoRef.current = 0n;
      }

      const statusMap: Record<number, PlotStatus> = {};
      let tokCount = 0;

      for (const p of plots) {
        const [cPlot, cSale] = await Promise.all([
          fetchPlotState(p.id),
          fetchSaleState(p.id),
        ]);

        if (cPlot.exists) {
          tokCount++;
        }

        if (cPlot.frozen) {
          statusMap[p.id] = 'disputed_frozen';
        } else if (cSale.active) {
          statusMap[p.id] = 'sale_pending';
        } else {
          statusMap[p.id] = 'clear';
        }
      }

      setPlotStatuses(statusMap);
      setTokenizedCount(tokCount);
    } catch (e) {
      console.warn('Error refreshing screen state:', e);
    }
  };

  useEffect(() => {
    refreshScreenState();
    const unsubChain = subscribeChainUpdates(refreshScreenState);
    const interval = setInterval(refreshScreenState, 6000);
    return () => {
      clearInterval(interval);
      unsubChain();
    };
  }, [plots]);

  const baseAppUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '/';
  const meUrl = `${baseAppUrl}#/me`;
  const samplePlotUrl = `${baseAppUrl}#/plot/1`;

  const getSurveyForPlot = (plotId: bigint | number) => {
    const p = plots.find((item) => item.id === Number(plotId));
    return p ? p.surveyNo : `101/${plotId}`;
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] dark:bg-[#090d16] text-slate-900 dark:text-slate-100 transition-colors duration-200">
      <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Stage Broadcast Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                PlotProof <span className="text-[#7c4a26] dark:text-[#e6b88a]">Live Cadastre Stage</span>
              </h1>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-xs font-mono font-semibold text-blue-700 dark:text-sky-400 uppercase tracking-wider">
                Monad Consensus
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Real-time parcel boundaries, immutable deed transfers, and contract escrow verification.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-sky-400"></span>
              <span>Registered</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-yellow-500 dark:bg-yellow-400"></span>
              <span>Escrow</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-red-500 dark:bg-red-400"></span>
              <span>Frozen</span>
            </span>

            <button
              onClick={toggleTheme}
              className="ml-1 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition font-sans font-medium whitespace-nowrap"
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {theme === 'dark' ? (
                <Sun className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-slate-700" />
              )}
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>

            <a
              href="#/plot/1"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition font-sans font-medium whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Exit Stage</span>
            </a>
          </div>
        </div>

        {/* Unified 3-Metric Telemetry Strip (No background watermarks) */}
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="p-6">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
              Plots Tokenized
            </span>
            <div className="text-4xl sm:text-5xl font-bold text-[#7c4a26] dark:text-[#e6b88a] font-mono tabular-nums mt-2 tracking-tight">
              {tokenizedCount}
            </div>
            <p className="text-xs text-[#6b4226] dark:text-[#d9b38c] mt-1.5 font-medium">
              On-chain ERC-721 cadastre parcels
            </p>
          </div>

          <div className="p-6">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
              Deeds Recorded
            </span>
            <div className="text-4xl sm:text-5xl font-bold text-blue-700 dark:text-sky-400 font-mono tabular-nums mt-2 tracking-tight">
              {deeds.length}
            </div>
            <p className="text-xs text-blue-600 dark:text-sky-400 mt-1.5 font-medium">
              Cryptographically chained conveyances
            </p>
          </div>

          <div className="p-6">
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
              Double Sales Blocked
            </span>
            <div className="text-4xl sm:text-5xl font-bold text-red-600 dark:text-red-400 font-mono tabular-nums mt-2 tracking-tight">
              {blockedList.length}
            </div>
            <p className="text-xs text-red-600 dark:text-red-300 mt-1.5 font-medium">
              Enforced by contract SaleActive guard
            </p>
          </div>
        </div>

        {/* Main Stage Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8">
            <LeafletMap
              plots={plots}
              plotStatuses={plotStatuses}
              heightClass="h-[460px] sm:h-[520px]"
              pulsePlotId={pulsePlotId}
              onPlotClick={(id) => {
                window.location.hash = `#/plot/${id}`;
              }}
            />
          </div>

          <div className="lg:col-span-4 space-y-5">
            <div className="bg-white dark:bg-[#111827] border border-yellow-300 dark:border-yellow-600/40 rounded-xl p-6 text-center space-y-4">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-yellow-700 dark:text-yellow-400 block font-mono">
                Scan to Trade Live
              </span>
              <div className="bg-white p-3.5 rounded-lg inline-block border border-yellow-300 dark:border-yellow-600/50">
                <QRCodeSVG value={meUrl} size={184} level="M" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display font-bold text-slate-900 dark:text-white text-base">
                  Claim Burner Trader Wallet
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Opens your mobile signer on Monad Testnet and requests starter MON + parcel allocation.
                </p>
              </div>
            </div>

            <div className="bg-[#faf6f0] dark:bg-[#16120e] border border-[#d6c2ab] dark:border-[#4a3728] rounded-xl p-4 flex items-center gap-4">
              <div className="bg-white p-1.5 rounded-lg shrink-0 border border-[#c7ad91] dark:border-[#5c3a21]">
                <QRCodeSVG value={samplePlotUrl} size={60} level="L" />
              </div>
              <div className="min-w-0">
                <span className="text-xs font-bold text-[#6b4226] dark:text-[#e6b88a] block">
                  Sample Deed · Plot #1
                </span>
                <p className="text-[11px] text-[#6b4226]/80 dark:text-[#d9b38c] mt-0.5">
                  Inspect boundary verification and full deed history.
                </p>
                <a
                  href="#/plot/1"
                  className="text-xs text-blue-600 dark:text-sky-400 hover:underline font-mono mt-1 inline-flex items-center gap-1"
                >
                  <span>Open Deed #1</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        </div>

        {/* Live Deed Conveyance Stream */}
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider font-mono">
              Live Deed Conveyance Stream · Monad Testnet
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {deeds.length} Verified Deed{deeds.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto scrollbar-thin">
            {deeds.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 text-center font-mono">
                Awaiting deed recordings from Registrar station...
              </p>
            ) : (
              [...deeds].reverse().map((deed) => {
                const isInitial = deed.from.toLowerCase() === ZERO_ADDRESS.toLowerCase();
                const surveyNo = getSurveyForPlot(deed.plotId);

                return (
                  <div
                    key={String(deed.deedNo)}
                    className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs font-mono hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-600 dark:text-slate-300">
                      <span className="font-bold text-[#7c4a26] dark:text-[#e6b88a] tabular-nums">
                        {formatDeedNo(deed.deedNo)}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span
                        className={`uppercase text-[11px] font-semibold ${
                          isInitial
                            ? 'text-blue-600 dark:text-sky-400'
                            : 'text-yellow-700 dark:text-yellow-400'
                        }`}
                      >
                        {isInitial ? 'Registration' : 'Sale'}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <strong className="text-slate-900 dark:text-white">{shortAddress(deed.from)}</strong>
                      <ArrowRight className="w-3 h-3 text-slate-400 inline" />
                      <strong className="text-blue-700 dark:text-sky-400">{shortAddress(deed.to)}</strong>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <strong className="text-yellow-700 dark:text-yellow-400 tabular-nums">{formatMon(deed.price)} MON</strong>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span>Survey {surveyNo}</span>
                    </div>

                    <div className="flex items-center gap-2 text-slate-500 shrink-0">
                      <span className="text-[11px] tabular-nums">
                        {deed.timestamp
                          ? new Date(deed.timestamp).toLocaleTimeString()
                          : deed.blockNumber
                          ? `Block #${deed.blockNumber}`
                          : 'Confirmed'}
                      </span>
                      {deed.transactionHash && isRealExplorerTx(deed.transactionHash) ? (
                        <a
                          href={`${MONAD_TESTNET.blockExplorers.default.url}/tx/${deed.transactionHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-slate-400 hover:text-slate-900 dark:hover:text-white"
                          title="View on MonadVision"
                          aria-label="View transaction on MonadVision"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      ) : deed.transactionHash ? (
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">Sim</span>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
