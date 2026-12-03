import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ShieldCheck,
  AlertTriangle,
  FileText,
  Printer,
  Upload,
  ExternalLink,
  CheckCircle,
  Copy,
  Check,
  MapPin,
  Clock,
  Layers,
  ArrowRight,
  RefreshCw,
  Lock,
  Coins,
} from 'lucide-react';
import { CONTRACT_ADDRESS, MONAD_TESTNET } from '../config';
import type {
  PlotDoc,
  WalletDoc,
  DisputeDoc,
  DocumentDoc,
  DeedRecord,
  OnChainPlot,
  OnChainSale,
  PlotStatus,
} from '../types';
import {
  formatDeedNo,
  shortAddress,
  shortHash,
  formatMon,
  computeDocumentHash,
  isRealExplorerTx,
  ZERO_ADDRESS,
  ZERO_HASH,
} from '../utils/crypto';
import {
  getPlotDoc,
  subscribeWallets,
  subscribePlots,
  subscribeDisputes,
  getDocument,
} from '../services/db';
import {
  fetchPlotState,
  fetchSaleState,
  fetchDeedHistory,
  verifyBoundary,
  verifyChainOfTitle,
  subscribeChainUpdates,
} from '../services/blockchain';
import { LeafletMap } from '../components/LeafletMap';
import { NFTCard } from '../components/NFTCard';
import { DocumentViewerModal } from '../components/DocumentViewerModal';

interface PlotPageProps {
  plotId: number;
}

export const PlotPage: React.FC<PlotPageProps> = ({ plotId }) => {
  const [plotDoc, setPlotDoc] = useState<PlotDoc | null>(null);
  const [allPlots, setAllPlots] = useState<PlotDoc[]>([]);
  const [wallets, setWallets] = useState<Record<string, WalletDoc>>({});
  const [disputes, setDisputes] = useState<Record<number, DisputeDoc>>({});
  const [onChain, setOnChain] = useState<OnChainPlot | null>(null);
  const [sale, setSale] = useState<OnChainSale | null>(null);
  const [deeds, setDeeds] = useState<DeedRecord[]>([]);
  const [mapViewMode, setMapViewMode] = useState<'parcel' | 'grid'>('parcel');
  const [gridStatuses, setGridStatuses] = useState<Record<number, PlotStatus>>({});
  const [boundaryCheck, setBoundaryCheck] = useState<{
    valid: boolean;
    registered: boolean;
    computedHash: string | null;
    onChainHash: string | null;
    reason?: string;
  }>({ valid: false, registered: false, computedHash: null, onChainHash: null });

  const [loading, setLoading] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [activeModalDoc, setActiveModalDoc] = useState<DocumentDoc | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [docVerifyStates, setDocVerifyStates] = useState<Record<string, 'matched' | 'mismatch' | 'loading'>>({});
  const [dropCheckResult, setDropCheckResult] = useState<{
    checked: boolean;
    matched: boolean;
    deedNo?: bigint;
    hash?: string;
    fileName?: string;
  }>({ checked: false, matched: false });

  const loadSeqRef = React.useRef(0);

  const loadPlotData = async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const pDoc = await getPlotDoc(plotId);
      const [cPlot, cSale, cDeeds, bCheck] = await Promise.all([
        fetchPlotState(plotId),
        fetchSaleState(plotId),
        fetchDeedHistory(plotId),
        verifyBoundary(plotId),
      ]);

      if (seq !== loadSeqRef.current) return;
      setPlotDoc(pDoc);
      setOnChain(cPlot);
      setSale(cSale);
      setDeeds(cDeeds);
      setBoundaryCheck(bCheck);
    } catch (err) {
      console.warn('Error loading plot data:', err);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    setDropCheckResult({ checked: false, matched: false });
    setDocVerifyStates({});
    setActiveModalDoc(null);
    loadPlotData();

    const unsubWallets = subscribeWallets(setWallets);
    const unsubPlots = subscribePlots(setAllPlots);
    const unsubDisputes = subscribeDisputes(setDisputes);
    const unsubChain = subscribeChainUpdates(loadPlotData);
    return () => {
      unsubWallets();
      unsubPlots();
      unsubDisputes();
      unsubChain();
    };
  }, [plotId]);

  useEffect(() => {
    if (mapViewMode !== 'grid' || allPlots.length === 0) return;
    let cancelled = false;
    (async () => {
      const statusMap: Record<number, PlotStatus> = {};
      await Promise.all(
        allPlots.map(async (p) => {
          try {
            const [cp, cs] = await Promise.all([fetchPlotState(p.id), fetchSaleState(p.id)]);
            statusMap[p.id] = cp.frozen ? 'disputed_frozen' : cs.active ? 'sale_pending' : 'clear';
          } catch {
            statusMap[p.id] = 'clear';
          }
        })
      );
      if (!cancelled) setGridStatuses(statusMap);
    })();
    return () => {
      cancelled = true;
    };
  }, [mapViewMode, allPlots, onChain, sale]);

  useEffect(() => {
    let cancelled = false;
    const current = allPlots.find((p) => p.id === plotId);
    if (current) {
      setPlotDoc(current);
      verifyBoundary(plotId)
        .then((res) => {
          if (!cancelled) setBoundaryCheck(res);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [allPlots, plotId]);

  let status: PlotStatus = 'clear';
  if (onChain?.frozen) {
    status = 'disputed_frozen';
  } else if (sale?.active) {
    status = 'sale_pending';
  }

  const getPartyDisplay = (addr: string) => {
    if (!addr || addr.toLowerCase() === ZERO_ADDRESS.toLowerCase()) return 'Cadastre Registrar';
    const lower = addr.toLowerCase();
    const w = wallets[lower];
    return w ? `${w.nick} (${shortAddress(addr)})` : shortAddress(addr);
  };

  const chainIntegrity = verifyChainOfTitle(plotId, deeds, onChain?.titleHead);

  const handleVerifyDeedDoc = async (docHash: string) => {
    setDocVerifyStates((prev) => ({ ...prev, [docHash]: 'loading' }));
    const docItem = await getDocument(docHash as any);
    if (!docItem) {
      setDocVerifyStates((prev) => ({ ...prev, [docHash]: 'mismatch' }));
      return;
    }

    let computed = '';
    try {
      if (docItem.dataBase64) {
        const bin = atob(docItem.dataBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        computed = computeDocumentHash(bytes);
      } else if (docItem.text) {
        computed = computeDocumentHash(docItem.text);
      }
    } catch {
      computed = '';
    }

    if (computed && computed.toLowerCase() === docHash.toLowerCase()) {
      setDocVerifyStates((prev) => ({ ...prev, [docHash]: 'matched' }));
    } else {
      setDocVerifyStates((prev) => ({ ...prev, [docHash]: 'mismatch' }));
    }
  };

  const handleOpenDoc = async (docHash: string, kind: 'title' | 'sale' = 'sale') => {
    const docItem = await getDocument(docHash as any);
    if (docItem) {
      setActiveModalDoc(docItem);
    } else {
      setActiveModalDoc({
        hash: docHash as any,
        name: `Deed-Document-${shortHash(docHash)}.txt`,
        mime: 'text/plain',
        size: 256,
        kind,
        plotId,
        createdBy: onChain?.owner || ZERO_ADDRESS,
        createdAt: Date.now(),
        text: `Document Hash: ${docHash}\nRegistered in Monad Testnet Cadastre for Plot #${plotId}`,
      });
    }
  };

  const checkDroppedFile = async (file: File) => {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const computedHash = computeDocumentHash(bytes);

    const matchingDeed = deeds.find(
      (d) => d.documentHash.toLowerCase() === computedHash.toLowerCase()
    );

    setDropCheckResult({
      checked: true,
      matched: !!matchingDeed,
      deedNo: matchingDeed?.deedNo,
      hash: computedHash,
      fileName: file.name,
    });
  };

  const handleFileDrop = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await checkDroppedFile(file);
  };

  const handlePrint = () => {
    window.print();
  };

  const currentUrl = typeof window !== 'undefined' ? window.location.href : `/#/plot/${plotId}`;
  const parcelIds =
    allPlots.length > 0
      ? allPlots.map((p) => p.id)
      : Array.from({ length: 12 }, (_, i) => i + 1);
  const plotStatusesMap = React.useMemo(() => ({ [plotId]: status }), [plotId, status]);

  const areaSqm = onChain?.areaSqm || plotDoc?.areaSqm || 650;
  const surveyNo = onChain?.surveyNo || plotDoc?.surveyNo || `101/${plotId}`;
  const village = onChain?.village || plotDoc?.village || 'Shivajinagar';

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Printable Title Certificate View (Hidden on screen, shown in print) */}
      <div className="hidden print-only certificate-sheet font-serif">
        <div className="border-4 border-slate-900 p-8 space-y-6">
          <div className="text-center border-b-2 border-slate-900 pb-4">
            <h1 className="text-3xl font-extrabold uppercase tracking-widest text-slate-950">
              Official Title Deed Certificate
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Monad Blitz Blockchain Cadastre & Land Title Registry
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <p><strong>Parcel Plot ID:</strong> #{plotId}</p>
              <p><strong>Survey Number:</strong> {surveyNo}</p>
              <p><strong>Village / Sector:</strong> {village}</p>
              <p><strong>Cadastral Area:</strong> {areaSqm} sq m</p>
            </div>
            <div>
              <p><strong>Registered Titleholder:</strong> {onChain?.owner || 'Pending registration'}</p>
              <p><strong>Contract Address:</strong> {CONTRACT_ADDRESS}</p>
              <p><strong>Chain:</strong> Monad Testnet (Chain ID 10143)</p>
              <p><strong>Certificate Date:</strong> {new Date().toLocaleDateString()}</p>
            </div>
          </div>

          <div className="border border-slate-400 p-3 bg-slate-50 text-xs font-mono">
            <p><strong>Cryptographic Boundary Hash:</strong> {onChain?.boundaryHash || plotDoc?.boundaryHash}</p>
            <p><strong>Title Head Hash:</strong> {onChain?.titleHead || ZERO_HASH}</p>
            <p>
              <strong>Chain of Title Verification:</strong>{' '}
              {deeds.length === 0
                ? 'PENDING REGISTRATION (0 deeds)'
                : chainIntegrity.intact
                ? `INTACT (${chainIntegrity.count} verified deeds)`
                : 'BROKEN'}
            </p>
          </div>

          <div>
            <h3 className="font-bold text-sm uppercase mb-2">Recorded Chain of Title Deeds:</h3>
            <table className="w-full text-xs border border-slate-300">
              <thead>
                <tr className="bg-slate-100 text-left">
                  <th className="p-1 border">Deed No</th>
                  <th className="p-1 border">From</th>
                  <th className="p-1 border">To</th>
                  <th className="p-1 border">Price (MON)</th>
                  <th className="p-1 border">Document Hash</th>
                </tr>
              </thead>
              <tbody>
                {deeds.map((d) => (
                  <tr key={String(d.deedNo)}>
                    <td className="p-1 border font-mono">{formatDeedNo(d.deedNo)}</td>
                    <td className="p-1 border font-mono">{shortAddress(d.from)}</td>
                    <td className="p-1 border font-mono">{shortAddress(d.to)}</td>
                    <td className="p-1 border">{formatMon(d.price)}</td>
                    <td className="p-1 border font-mono">{shortHash(d.documentHash)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-between items-end pt-6 border-t border-slate-900">
            <div className="w-24 h-24">
              <QRCodeSVG value={currentUrl} size={96} />
            </div>
            <div className="text-right text-xs">
              <p className="font-bold">Land Registrar Witness Signature</p>
              <div className="h-8"></div>
              <p className="border-t border-slate-500 pt-1">Cryptographically Attested on Monad</p>
            </div>
          </div>
        </div>
      </div>

      {/* Screen Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5 no-print">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight tabular-nums">
              Plot #{plotId} · Survey {surveyNo}
            </h1>
            <button
              onClick={loadPlotData}
              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 transition shrink-0"
              title="Refresh on-chain record"
              aria-label="Refresh on-chain record"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-600 dark:text-emerald-400' : ''}`} />
            </button>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5 tabular-nums">
            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>
              {village}, Pune Cadastre · {areaSqm} m² (~{Math.round(areaSqm * 10.7639)} sq ft)
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {/* Status Seal */}
          {status === 'clear' && (
            <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-300">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div className="leading-tight">
                <span className="text-xs font-bold uppercase tracking-wider block">Clear Title</span>
                <span className="text-[11px] text-emerald-700/90 dark:text-emerald-300/80 block">
                  Unencumbered · Transferable
                </span>
              </div>
            </div>
          )}

          {status === 'sale_pending' && (
            <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-yellow-50 dark:bg-yellow-950/40 border border-yellow-300 dark:border-yellow-500/40 text-yellow-950 dark:text-yellow-200">
              <Clock className="w-4 h-4 text-yellow-600 dark:text-yellow-400 shrink-0" />
              <div className="leading-tight">
                <span className="text-xs font-bold uppercase tracking-wider block">Sale Pending</span>
                <span className="text-[11px] text-yellow-800/90 dark:text-yellow-300/80 block">
                  Escrow active · Awaiting witness
                </span>
              </div>
            </div>
          )}

          {status === 'disputed_frozen' && (
            <div className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-500/40 text-red-900 dark:text-red-300">
              <Lock className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              <div className="leading-tight">
                <span className="text-xs font-bold uppercase tracking-wider block">Disputed · Frozen</span>
                <span className="text-[11px] text-red-700/90 dark:text-red-300/80 block">
                  Transfers locked by contract
                </span>
              </div>
            </div>
          )}

          <button
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-[#faf6f0] dark:bg-[#16120e] hover:bg-[#f2eadf] dark:hover:bg-[#221a13] text-[#6b4226] dark:text-[#e6b88a] border border-[#d6c2ab] dark:border-[#4a3728] rounded-xl text-xs font-semibold transition whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4 text-[#7c4a26] dark:text-yellow-400 shrink-0" />
            <span className="hidden sm:inline">Print Certificate</span>
          </button>
        </div>
      </div>

      {/* Parcel Index Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-thin no-print">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6b4226] dark:text-[#d9b38c] pr-2 shrink-0">
          Parcels
        </span>
        {parcelIds.map((id) => (
          <a
            key={id}
            href={`#/plot/${id}`}
            className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold tabular-nums transition shrink-0 ${
              id === plotId
                ? 'bg-yellow-400 text-slate-950 border border-yellow-500 font-bold'
                : 'bg-white dark:bg-[#111827] hover:bg-[#faf6f0] dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-[#d6c2ab] dark:border-slate-800'
            }`}
          >
            #{id}
          </a>
        ))}
      </div>

      {/* Missing / Unseeded Parcel Notice */}
      {!loading && !plotDoc && !onChain?.exists && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/60 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              Parcel <strong>#{plotId}</strong> has not been surveyed in this cadastre yet. Select an existing parcel above or inspect Plot #1.
            </span>
          </div>
          <a
            href="#/plot/1"
            className="px-3 py-1.5 bg-white dark:bg-[#111827] border border-amber-300 dark:border-amber-700 rounded-lg text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-slate-800 transition whitespace-nowrap shrink-0"
          >
            Go to Plot #1
          </a>
        </div>
      )}

      {/* Main Spatial + Cryptographic Inspection Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start no-print">
        {/* Left Column (8 cols) */}
        <div className="lg:col-span-8 space-y-5">
          {/* Map Frame */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-blue-600 dark:text-sky-400 shrink-0" />
                <h2 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  Geofenced Cadastral Boundary
                </h2>
              </div>
              <div className="flex items-center gap-3">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-0.5 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setMapViewMode('parcel')}
                    className={`px-2.5 py-1 rounded-md transition ${
                      mapViewMode === 'parcel'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    This Parcel
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapViewMode('grid')}
                    className={`px-2.5 py-1 rounded-md transition ${
                      mapViewMode === 'grid'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    All Cadastre ({allPlots.length})
                  </button>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums hidden sm:inline">
                  {plotDoc?.polygon?.length || 4} Vertices
                </span>
              </div>
            </div>

            <LeafletMap
              plots={mapViewMode === 'grid' ? allPlots : []}
              highlightPolygon={mapViewMode === 'parcel' ? plotDoc?.polygon : undefined}
              selectedPlotId={plotId}
              plotStatuses={mapViewMode === 'grid' ? gridStatuses : plotStatusesMap}
              onPlotClick={(id) => {
                if (id !== plotId) {
                  window.location.hash = `#/plot/${id}`;
                }
              }}
              heightClass="h-[360px] sm:h-[420px]"
            />
          </div>

          {/* Active Escrow Conveyance Context */}
          {status === 'sale_pending' && sale?.active && (
            <div className="bg-yellow-50/80 dark:bg-yellow-950/30 border border-yellow-300 dark:border-yellow-600/50 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Coins className="w-5 h-5 text-yellow-600 dark:text-yellow-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5 text-xs">
                  <h3 className="font-bold text-sm text-yellow-950 dark:text-yellow-200">
                    Active Sale Escrow · {formatMon(sale.price)} MON
                  </h3>
                  <p className="text-yellow-900/90 dark:text-yellow-300/90">
                    Buyer: <span className="font-semibold">{getPartyDisplay(sale.buyer)}</span> ·{' '}
                    <span className="font-semibold">
                      {sale.paid ? 'Escrow Funded (Ready for Witness)' : 'Awaiting Buyer Deposit'}
                    </span>
                  </p>
                </div>
              </div>
              <button
                onClick={() => handleOpenDoc(sale.documentHash, 'sale')}
                className="px-3 py-1.5 bg-white dark:bg-[#111827] hover:bg-yellow-100/70 dark:hover:bg-slate-800 text-yellow-950 dark:text-yellow-200 border border-yellow-400 dark:border-yellow-600 rounded-lg text-xs font-semibold transition inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" />
                <span>Inspect Sale Agreement</span>
              </button>
            </div>
          )}

          {/* Active Dispute Context */}
          {status === 'disputed_frozen' && (
            <div className="bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-700/60 rounded-xl p-4 flex items-start gap-3">
              <Lock className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5 text-xs">
                <h3 className="font-bold text-sm text-red-950 dark:text-red-200">
                  Title Frozen by Active Dispute
                </h3>
                <p className="text-red-900/90 dark:text-red-300/90">
                  Reason: {disputes[plotId]?.reason || 'Active smart-contract title freeze recorded on-chain.'}
                </p>
                {disputes[plotId]?.by && (
                  <p className="font-mono text-[11px] text-red-800/80 dark:text-red-400/80">
                    Filed by: {getPartyDisplay(disputes[plotId].by)} · Transfers locked until Registrar resolution.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Unified Cryptographic Audit Panel */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
            {/* Row 1: Boundary Integrity */}
            <div
              className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                boundaryCheck.registered && !boundaryCheck.valid
                  ? 'bg-red-50/70 dark:bg-red-950/30'
                  : ''
              }`}
            >
              <div className="flex items-start gap-3">
                {!boundaryCheck.registered ? (
                  <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                ) : boundaryCheck.valid ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <h3 className="font-semibold text-sm text-slate-900 dark:text-white">
                    {!boundaryCheck.registered
                      ? 'Pending On-Chain Notarization'
                      : boundaryCheck.valid
                      ? 'Boundary matches on-chain cryptographic record'
                      : 'Boundary Alert: Map coordinates diverge from on-chain hash'}
                  </h3>
                  {boundaryCheck.registered && !boundaryCheck.valid ? (
                    <div className="text-[11px] font-mono mt-1 space-y-0.5 text-red-700 dark:text-red-300">
                      <p>Map Computed: {shortHash(boundaryCheck.computedHash || '')}</p>
                      <p>On-Chain Truth: {shortHash(boundaryCheck.onChainHash || '')}</p>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                      Boundary Hash: {shortHash(boundaryCheck.computedHash || plotDoc?.boundaryHash || onChain?.boundaryHash)}
                    </p>
                  )}
                </div>
              </div>
              <span
                className={`text-xs font-mono font-medium shrink-0 ${
                  !boundaryCheck.registered
                    ? 'text-amber-700 dark:text-amber-400'
                    : boundaryCheck.valid
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {boundaryCheck.registered ? (boundaryCheck.valid ? 'Keccak-256 Verified' : 'Hash Mismatch') : 'Awaiting Registrar'}
              </span>
            </div>

            {/* Row 2: Chain-of-Title Integrity */}
            <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                {!onChain?.exists && deeds.length === 0 ? (
                  <Clock className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
                ) : chainIntegrity.intact ? (
                  <CheckCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <h3 className="font-semibold text-sm text-slate-900 dark:text-white">
                    {!onChain?.exists && deeds.length === 0
                      ? 'Awaiting initial cadastre registration on Monad'
                      : chainIntegrity.intact
                      ? `Chain of title intact (${chainIntegrity.count} verified deed${chainIntegrity.count === 1 ? '' : 's'})`
                      : chainIntegrity.error || `Chain broken at deed ${chainIntegrity.brokenAtDeed}`}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                    Genesis Root: {shortHash(ZERO_HASH)}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
                Title Head: {shortHash(onChain?.titleHead || ZERO_HASH)}
              </span>
            </div>
          </div>

          {/* Instant Document Verification */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-blue-600 dark:text-sky-400 shrink-0" />
                <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                  Document Authenticity Check
                </h3>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Local browser Keccak-256 verification
              </span>
            </div>

            <label
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={async (e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                const file = e.dataTransfer.files?.[0];
                if (file) {
                  await checkDroppedFile(file);
                }
              }}
              className={`border border-dashed rounded-lg p-5 flex flex-col items-center justify-center text-center cursor-pointer transition ${
                isDraggingFile
                  ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                  : 'border-slate-300 dark:border-slate-700 hover:border-blue-500/70 bg-slate-50 dark:bg-[#090d16]'
              }`}
            >
              <FileText className="w-7 h-7 text-blue-500 dark:text-sky-400 mb-1.5" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Drop a PDF, TXT, or Sale Agreement here or click to browse
              </span>
              <span className="text-[11px] text-slate-500 mt-0.5">
                Compares file hash directly against every anchored deed on Plot #{plotId}
              </span>
              <input
                type="file"
                className="hidden"
                onChange={handleFileDrop}
              />
            </label>

            {dropCheckResult.checked && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-center gap-2.5 ${
                  dropCheckResult.matched
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                    : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-700 text-red-800 dark:text-red-300'
                }`}
              >
                {dropCheckResult.matched ? (
                  <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                )}
                <div>
                  {dropCheckResult.matched ? (
                    <span>
                      Verified match: <strong>{dropCheckResult.fileName}</strong> matches{' '}
                      <strong className="font-mono">{formatDeedNo(dropCheckResult.deedNo!)}</strong>.
                    </span>
                  ) : (
                    <span>
                      No match: digest <span className="font-mono">{shortHash(dropCheckResult.hash)}</span> is not anchored on Plot #{plotId}.
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column (4 cols) */}
        <div className="lg:col-span-4 space-y-5">
          <NFTCard
            plotId={plotId}
            surveyNo={surveyNo}
            village={village}
            areaSqm={areaSqm}
            owner={onChain?.owner || ZERO_ADDRESS}
            tokenURI={onChain?.tokenURI}
            boundaryHash={onChain?.boundaryHash || plotDoc?.boundaryHash}
          />

          {/* On-Site Physical Peg QR */}
          <div className="bg-[#faf6f0] dark:bg-[#16120e] border border-[#d6c2ab] dark:border-[#4a3728] rounded-xl p-5 text-center space-y-3.5">
            <h3 className="text-xs font-bold text-[#6b4226] dark:text-[#e6b88a] uppercase tracking-wider">
              On-Site Physical Peg QR
            </h3>
            <div className="bg-white p-3 rounded-lg inline-block border border-[#c7ad91] dark:border-[#5c3a21]">
              <QRCodeSVG
                value={currentUrl}
                size={156}
                level="M"
                includeMargin={false}
              />
            </div>
            <p className="text-xs text-[#6b4226]/85 dark:text-[#d9b38c] leading-relaxed">
              Field stake marker for parcel verification. Scanning opens live ownership and chain of custody.
            </p>
            <div className="pt-3 border-t border-[#d6c2ab] dark:border-[#4a3728] flex justify-center">
              <button
                onClick={() => {
                  navigator.clipboard?.writeText(currentUrl).then(() => {
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2000);
                  }).catch(() => {});
                }}
                className="px-3.5 py-1.5 bg-white hover:bg-[#f2eadf] dark:bg-[#1f1710] dark:hover:bg-[#2a2016] text-[#6b4226] dark:text-[#e6b88a] border border-[#d6c2ab] dark:border-[#4a3728] text-xs font-medium rounded-lg transition inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Copied Plot Link' : 'Copy Plot Link'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Chain of Title Timeline */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden no-print">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Chain of Title
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Historical conveyances linked sequentially via document digest and parent deed hash.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            {deeds.length} Recorded Deed{deeds.length === 1 ? '' : 's'}
          </span>
        </div>

        {deeds.length === 0 ? (
          <div className="p-10 text-center">
            <FileText className="w-9 h-9 text-slate-400 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">No Deeds Recorded Yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Once notarized by the Registrar or conveyed via escrow, deeds appear here chronologically.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {deeds.map((deed) => {
              const isInitial = deed.from.toLowerCase() === ZERO_ADDRESS.toLowerCase();
              const verifyStatus = docVerifyStates[deed.documentHash];

              return (
                <div
                  key={String(deed.deedNo)}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-[#faf6f0] dark:bg-[#211811] border border-[#d6c2ab] dark:border-[#4a3728] flex items-center justify-center font-mono font-bold text-xs text-[#6b4226] dark:text-yellow-400 tabular-nums shrink-0">
                      #{Number(deed.deedNo)}
                    </div>

                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-sm font-bold text-[#6b4226] dark:text-[#e6b88a]">
                          {formatDeedNo(deed.deedNo)}
                        </span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span
                          className={`font-semibold uppercase tracking-wider text-[11px] ${
                            isInitial
                              ? 'text-blue-600 dark:text-sky-400'
                              : 'text-yellow-700 dark:text-yellow-400'
                          }`}
                        >
                          {isInitial ? 'Cadastre Registration' : 'Sale Conveyance'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <span className="text-slate-500 dark:text-slate-400">From</span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{getPartyDisplay(deed.from)}</span>
                        <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="text-slate-500 dark:text-slate-400">To</span>
                        <span className="font-semibold text-blue-700 dark:text-sky-400">{getPartyDisplay(deed.to)}</span>
                        <span className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-mono font-bold text-yellow-700 dark:text-yellow-400 tabular-nums">
                          {formatMon(deed.price)} MON
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono flex flex-wrap items-center gap-x-2">
                        <span>Doc: {shortHash(deed.documentHash)}</span>
                        <span>·</span>
                        <span>Prev: {shortHash(deed.prevDeedHash)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Deed Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={() => handleOpenDoc(deed.documentHash, isInitial ? 'title' : 'sale')}
                      className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-[#faf6f0] dark:hover:bg-slate-700 text-[#6b4226] dark:text-slate-200 border border-[#d6c2ab] dark:border-slate-700 rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#7c4a26] dark:text-[#e6b88a]" />
                      <span>View Document</span>
                    </button>

                    <button
                      onClick={() => handleVerifyDeedDoc(deed.documentHash)}
                      className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 text-blue-700 dark:text-sky-300 border border-blue-200 dark:border-slate-700 rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <CheckCircle className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" />
                      <span>Verify Hash</span>
                    </button>

                    {verifyStatus === 'matched' && (
                      <span className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold inline-flex items-center gap-1 px-2">
                        <Check className="w-3.5 h-3.5" />
                        <span>Matched</span>
                      </span>
                    )}

                    {verifyStatus === 'mismatch' && (
                      <span className="text-xs text-red-700 dark:text-red-400 font-semibold inline-flex items-center gap-1 px-2">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Mismatch</span>
                      </span>
                    )}

                    {deed.transactionHash && isRealExplorerTx(deed.transactionHash) ? (
                      <a
                        href={`${MONAD_TESTNET.blockExplorers.default.url}/tx/${deed.transactionHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                        title="View transaction on MonadVision"
                        aria-label="View transaction on MonadVision"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    ) : deed.transactionHash ? (
                      <span
                        className="text-[11px] font-mono text-slate-400 dark:text-slate-500 px-1.5"
                        title={`Local simulator transaction ${deed.transactionHash}`}
                      >
                        Sim Tx
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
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
