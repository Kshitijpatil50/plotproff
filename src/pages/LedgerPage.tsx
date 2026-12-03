import React, { useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  Download,
  Search,
  ExternalLink,
  FileText,
  Filter,
  RefreshCw,
  ArrowUpDown,
  Copy,
  Check,
} from 'lucide-react';
import { MONAD_TESTNET } from '../config';
import type { DeedRecord, PlotDoc, DocumentDoc, WalletDoc } from '../types';
import {
  formatDeedNo,
  shortAddress,
  shortHash,
  formatMon,
  isRealExplorerTx,
  ZERO_ADDRESS,
} from '../utils/crypto';
import { subscribePlots, subscribeWallets, getDocument } from '../services/db';
import { fetchDeedHistory, subscribeChainUpdates } from '../services/blockchain';
import { DocumentViewerModal } from '../components/DocumentViewerModal';

export const LedgerPage: React.FC = () => {
  const [deeds, setDeeds] = useState<DeedRecord[]>([]);
  const [plots, setPlots] = useState<PlotDoc[]>([]);
  const [wallets, setWallets] = useState<Record<string, WalletDoc>>({});
  const [loading, setLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterPlotId, setFilterPlotId] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activeModalDoc, setActiveModalDoc] = useState<DocumentDoc | null>(null);

  const loadDeeds = async () => {
    setLoading(true);
    try {
      const history = await fetchDeedHistory();
      setDeeds(history);
    } catch (e) {
      console.warn('Error loading deeds ledger:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDeeds();
    const unsubPlots = subscribePlots(setPlots);
    const unsubWallets = subscribeWallets(setWallets);
    const unsubChain = subscribeChainUpdates(loadDeeds);
    return () => {
      unsubPlots();
      unsubWallets();
      unsubChain();
    };
  }, []);

  const getSurveyNo = (plotId: bigint | number) => {
    const p = plots.find((item) => item.id === Number(plotId));
    return p ? p.surveyNo : `101/${plotId}`;
  };

  const getPartyDisplay = (addr: string) => {
    if (!addr || addr.toLowerCase() === ZERO_ADDRESS.toLowerCase()) return 'Cadastre Registrar';
    const w = wallets[addr.toLowerCase()];
    return w ? `${w.nick} (${shortAddress(addr)})` : shortAddress(addr);
  };

  const handleCopyValue = (key: string, val: string) => {
    navigator.clipboard?.writeText(val).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    }).catch(() => {});
  };

  const handleOpenDoc = async (docHash: string, plotId: number, isInitial: boolean) => {
    const docItem = await getDocument(docHash as any);
    if (docItem) {
      setActiveModalDoc(docItem);
    } else {
      setActiveModalDoc({
        hash: docHash as any,
        name: `Deed-Document-${shortHash(docHash)}.txt`,
        mime: 'text/plain',
        size: 256,
        kind: isInitial ? 'title' : 'sale',
        plotId,
        createdBy: ZERO_ADDRESS,
        createdAt: Date.now(),
        text: `Document Hash: ${docHash}\nOfficial Monad Testnet Cadastre Deed Record`,
      });
    }
  };

  const filteredDeeds = deeds
    .filter((d) => {
      if (filterPlotId !== 'all' && Number(d.plotId) !== Number(filterPlotId)) {
        return false;
      }

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const deedNoStr = formatDeedNo(d.deedNo).toLowerCase();
      const survey = getSurveyNo(d.plotId).toLowerCase();
      const fromStr = getPartyDisplay(d.from).toLowerCase();
      const toStr = getPartyDisplay(d.to).toLowerCase();
      const docHashStr = d.documentHash.toLowerCase();

      return (
        deedNoStr.includes(q) ||
        survey.includes(q) ||
        fromStr.includes(q) ||
        toStr.includes(q) ||
        d.from.toLowerCase().includes(q) ||
        d.to.toLowerCase().includes(q) ||
        docHashStr.includes(q) ||
        d.deedHash.toLowerCase().includes(q) ||
        (d.transactionHash?.toLowerCase().includes(q) ?? false) ||
        d.plotId.toString().includes(q)
      );
    })
    .sort((a, b) => {
      const diff = Number(a.deedNo) - Number(b.deedNo);
      return sortOrder === 'desc' ? -diff : diff;
    });

  const totalVolumeWei = filteredDeeds.reduce((acc, d) => acc + d.price, 0n);
  const uniquePlotCount = new Set(filteredDeeds.map((d) => Number(d.plotId))).size;
  const initCount = filteredDeeds.filter((d) => d.from.toLowerCase() === ZERO_ADDRESS.toLowerCase()).length;
  const saleCount = filteredDeeds.length - initCount;

  const handleExportCSV = () => {
    const headers = [
      'Deed No',
      'Date',
      'Plot ID',
      'Survey No',
      'From Address',
      'To Address',
      'Price (MON)',
      'Document Hash',
      'Previous Deed Hash',
      'Deed Hash',
      'Transaction Hash',
    ];

    const rows = filteredDeeds.map((d) => [
      formatDeedNo(d.deedNo),
      d.timestamp ? new Date(d.timestamp).toISOString() : d.blockNumber ? `Block #${d.blockNumber}` : 'Confirmed',
      d.plotId.toString(),
      getSurveyNo(d.plotId),
      d.from,
      d.to,
      formatMon(d.price),
      d.documentHash,
      d.prevDeedHash,
      d.deedHash,
      d.transactionHash || '',
    ]);

    const escapeCell = (val: string) => `"${String(val).replace(/"/g, '""')}"`;
    const csvString = [
      headers.map(escapeCell).join(','),
      ...rows.map((row) => row.map(escapeCell).join(',')),
    ].join('\n');

    const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `PlotProof_Cadastre_Deeds_Ledger_${Date.now()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
              Cadastral Title Deeds Ledger
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Immutable ledger of all parcel registrations, escrow conveyances, and notarized deeds.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={loadDeeds}
            className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 transition"
            title="Reload ledger"
            aria-label="Reload ledger"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-600 dark:text-emerald-400' : ''}`} />
          </button>

          <button
            onClick={handleExportCSV}
            className="px-3.5 py-2 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Recorded Deeds
          </span>
          <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1 block">
            {filteredDeeds.length}
          </span>
        </div>
        <div className="p-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Conveyance Volume
          </span>
          <span className="font-mono text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1 block">
            {formatMon(totalVolumeWei)} <span className="text-xs font-semibold text-slate-500">MON</span>
          </span>
        </div>
        <div className="p-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Parcels Represented
          </span>
          <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1 block">
            {uniquePlotCount}
          </span>
        </div>
        <div className="p-4">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
            Registrations · Sales
          </span>
          <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums mt-1 block">
            {initCount} <span className="text-slate-400">·</span> {saleCount}
          </span>
        </div>
      </div>

      {/* Search, Filter & Sort Toolbar */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Deed No, Survey No, Trader, Wallet Address, or Hash..."
            className="w-full bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Filter className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Parcel:</span>
          </div>
          <select
            value={filterPlotId}
            onChange={(e) => setFilterPlotId(e.target.value)}
            className="bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 font-mono"
          >
            <option value="all">All Parcels</option>
            {plots.map((p) => (
              <option key={p.id} value={p.id.toString()}>
                Plot #{p.id} (Survey {p.surveyNo})
              </option>
            ))}
          </select>

          <button
            onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            className="px-3 py-2 bg-slate-50 dark:bg-[#090d16] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center gap-1.5 whitespace-nowrap transition"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
            <span>{sortOrder === 'desc' ? 'Newest First' : 'Oldest First'}</span>
          </button>
        </div>
      </div>

      {/* Deeds Table */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#0d1322] border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase font-mono text-[11px] tracking-wider">
                <th className="py-3 px-4 font-semibold">Deed No</th>
                <th className="py-3 px-4 font-semibold">Type</th>
                <th className="py-3 px-4 font-semibold">Date / Block</th>
                <th className="py-3 px-4 font-semibold">Parcel / Survey</th>
                <th className="py-3 px-4 font-semibold">From</th>
                <th className="py-3 px-4 font-semibold">To</th>
                <th className="py-3 px-4 font-semibold text-right">Price (MON)</th>
                <th className="py-3 px-4 font-semibold">Document</th>
                <th className="py-3 px-4 font-semibold text-right">Hash / Tx</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {filteredDeeds.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-500 dark:text-slate-400">
                    <p className="font-medium text-slate-700 dark:text-slate-300">No matching deeds found</p>
                    <p className="text-xs mt-1">
                      Adjust your search query or clear the parcel filter to see all anchored deeds.
                    </p>
                  </td>
                </tr>
              ) : (
                filteredDeeds.map((deed) => {
                  const isInitial = deed.from.toLowerCase() === ZERO_ADDRESS.toLowerCase();
                  const surveyNo = getSurveyNo(deed.plotId);
                  const deedKey = String(deed.deedNo);

                  return (
                    <tr
                      key={deedKey}
                      className="h-[46px] hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition"
                    >
                      <td className="py-2.5 px-4 font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                        {formatDeedNo(deed.deedNo)}
                      </td>

                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`text-[11px] font-semibold uppercase tracking-wider ${
                            isInitial
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {isInitial ? 'Registration' : 'Conveyance'}
                        </span>
                      </td>

                      <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 whitespace-nowrap font-mono text-[11px] tabular-nums">
                        {deed.timestamp
                          ? new Date(deed.timestamp).toLocaleDateString()
                          : deed.blockNumber
                          ? `Block #${deed.blockNumber}`
                          : 'Confirmed'}
                      </td>

                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <a
                          href={`#/plot/${deed.plotId}`}
                          className="font-semibold text-slate-900 dark:text-white hover:text-emerald-600 dark:hover:text-emerald-400 tabular-nums transition"
                        >
                          Plot #{Number(deed.plotId)} · {surveyNo}
                        </a>
                      </td>

                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 font-mono text-[11px] whitespace-nowrap">
                        {getPartyDisplay(deed.from)}
                      </td>

                      <td className="py-2.5 px-4 text-emerald-700 dark:text-emerald-400 font-mono text-[11px] whitespace-nowrap">
                        {getPartyDisplay(deed.to)}
                      </td>

                      <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                        {formatMon(deed.price)}
                      </td>

                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <button
                          onClick={() => handleOpenDoc(deed.documentHash, Number(deed.plotId), isInitial)}
                          className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-50 dark:bg-[#090d16] px-2 py-1 rounded border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition font-mono text-[11px]"
                        >
                          <FileText className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          <span>{shortHash(deed.documentHash)}</span>
                        </button>
                      </td>

                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => handleCopyValue(deedKey, deed.transactionHash || deed.deedHash)}
                            className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded transition"
                            title="Copy Deed / Transaction Hash"
                            aria-label="Copy Hash"
                          >
                            {copiedKey === deedKey ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {deed.transactionHash && isRealExplorerTx(deed.transactionHash) ? (
                            <a
                              href={`${MONAD_TESTNET.blockExplorers.default.url}/tx/${deed.transactionHash}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded transition"
                              title="View on MonadVision"
                              aria-label="View on MonadVision"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          ) : deed.transactionHash ? (
                            <span
                              className="text-[10px] font-mono text-slate-400 dark:text-slate-500 px-1"
                              title={`Simulated tx: ${deed.transactionHash}`}
                            >
                              Sim
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            <tfoot>
              <tr className="bg-slate-50 dark:bg-[#0d1322] border-t border-slate-200 dark:border-slate-800 font-mono text-xs font-bold text-slate-900 dark:text-white">
                <td className="py-3.5 px-4 tabular-nums" colSpan={4}>
                  {filteredDeeds.length} Deed Record{filteredDeeds.length === 1 ? '' : 's'}
                </td>
                <td colSpan={2} className="py-3.5 px-4 text-right text-slate-500 dark:text-slate-400 font-normal">
                  Total Conveyance Volume
                </td>
                <td className="py-3.5 px-4 text-right text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {formatMon(totalVolumeWei)} MON
                </td>
                <td colSpan={2}></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {activeModalDoc && (
        <DocumentViewerModal
          document={activeModalDoc}
          onClose={() => setActiveModalDoc(null)}
        />
      )}
    </div>
  );
};
