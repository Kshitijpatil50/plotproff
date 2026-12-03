import React, { useEffect, useState, useRef } from 'react';
import { parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  Landmark,
  Key,
  Coins,
  CheckCircle,
  AlertTriangle,
  Play,
  Square,
  Sparkles,
  Trash2,
  ExternalLink,
  Edit3,
  Eye,
  EyeOff,
  X,
} from 'lucide-react';
import { MONAD_TESTNET } from '../config';
import type {
  PlotDoc,
  WalletDoc,
  DisputeDoc,
  OnChainPlot,
  OnChainSale,
  Address,
} from '../types';
import {
  formatMon,
  shortAddress,
  shortHash,
  computeBoundaryHash,
  computePolygonAreaSqm,
  computeDocumentHash,
  generateTitleRecordText,
  ZERO_ADDRESS,
} from '../utils/crypto';
import {
  subscribeWallets,
  subscribePlots,
  subscribeDisputes,
  savePlot,
  saveWallet,
  removeDispute,
  saveDocument,
  seedDemoPlots,
  resetDemoData,
} from '../services/db';
import {
  fetchBalance,
  fetchRegistrarAddress,
  fetchPlotState,
  fetchSaleState,
  sendNativeDrip,
  callRegisterPlot,
  callApproveSale,
  callResolveDispute,
  formatContractError,
  isRealContractConfigured,
  subscribeChainUpdates,
} from '../services/blockchain';
import { LeafletMap } from '../components/LeafletMap';

export const RegistrarPage: React.FC = () => {
  const [inMemoryKey, setInMemoryKey] = useState<string>('');
  const [showKey, setShowKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [registrarAddress, setRegistrarAddress] = useState<Address | null>(null);
  const [balance, setBalance] = useState<bigint>(0n);

  const [wallets, setWallets] = useState<Record<string, WalletDoc>>({});
  const [plots, setPlots] = useState<PlotDoc[]>([]);
  const [disputes, setDisputes] = useState<Record<number, DisputeDoc>>({});

  const [readySales, setReadySales] = useState<
    Array<{ plotId: number; doc: PlotDoc; sale: OnChainSale; plot: OnChainPlot }>
  >([]);
  const [disputedPlots, setDisputedPlots] = useState<
    Array<{ plotId: number; doc: PlotDoc; dispute: DisputeDoc }>
  >([]);

  const [isLoopRunning, setIsLoopRunning] = useState<boolean>(false);
  const [autoAssignPlot, setAutoAssignPlot] = useState<boolean>(true);
  const [dripCount, setDripCount] = useState<number>(0);
  const isLoopExecutingRef = useRef<boolean>(false);
  const inFlightDripsRef = useRef<Set<string>>(new Set());
  const walletsRef = useRef(wallets);
  const plotsRef = useRef(plots);
  const autoAssignPlotRef = useRef(autoAssignPlot);
  const registrarAddressRef = useRef(registrarAddress);
  const keyErrorRef = useRef(keyError);

  walletsRef.current = wallets;
  plotsRef.current = plots;
  autoAssignPlotRef.current = autoAssignPlot;
  registrarAddressRef.current = registrarAddress;
  keyErrorRef.current = keyError;

  const [isManualDrawing, setIsManualDrawing] = useState(false);
  const [manualPolygon, setManualPolygon] = useState<[number, number][]>([]);
  const [manualOwner, setManualOwner] = useState<string>('');
  const [manualSurveyNo, setManualSurveyNo] = useState<string>('202/1');
  const [manualVillage, setManualVillage] = useState<string>('Shivajinagar');

  const [tamperedPlotId, setTamperedPlotId] = useState<number | null>(null);
  const [originalPolygon, setOriginalPolygon] = useState<[number, number][] | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const [logs, setLogs] = useState<
    Array<{ id: string; time: string; msg: string; type: 'info' | 'success' | 'error'; txHash?: string }>
  >([]);

  const addLog = (msg: string, type: 'info' | 'success' | 'error' = 'info', txHash?: string) => {
    const time = new Date().toLocaleTimeString();
    setLogs((prev) => [{ id: `${Date.now()}_${Math.random()}`, time, msg, type, txHash }, ...prev.slice(0, 49)]);
  };

  useEffect(() => {
    const unsubWallets = subscribeWallets(setWallets);
    const unsubPlots = subscribePlots(setPlots);
    const unsubDisputes = subscribeDisputes(setDisputes);
    return () => {
      unsubWallets();
      unsubPlots();
      unsubDisputes();
    };
  }, []);

  useEffect(() => {
    if (!showResetConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowResetConfirm(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showResetConfirm]);

  const refreshRegistrarState = async () => {
    if (!inMemoryKey || !inMemoryKey.startsWith('0x') || inMemoryKey.length !== 66) {
      setRegistrarAddress(null);
      setKeyError(null);
      setBalance(0n);
      return;
    }

    try {
      const account = privateKeyToAccount(inMemoryKey as `0x${string}`);
      const derivedAddr = account.address as Address;
      setRegistrarAddress(derivedAddr);

      const bal = await fetchBalance(derivedAddr, parseEther('100'));
      setBalance(bal);

      if (isRealContractConfigured()) {
        const expectedRegistrar = await fetchRegistrarAddress();
        if (derivedAddr.toLowerCase() !== expectedRegistrar.toLowerCase()) {
          setKeyError(`Key address (${shortAddress(derivedAddr)}) does not match on-chain registrar (${shortAddress(expectedRegistrar)}).`);
        } else {
          setKeyError(null);
        }
      } else {
        setKeyError(null);
      }
    } catch {
      setKeyError('Invalid private key format.');
      setRegistrarAddress(null);
      setBalance(0n);
    }
  };

  useEffect(() => {
    refreshRegistrarState();
  }, [inMemoryKey]);

  const scanSalesAndDisputes = async () => {
    if (plots.length === 0) return;

    const ready: Array<{ plotId: number; doc: PlotDoc; sale: OnChainSale; plot: OnChainPlot }> = [];
    const disp: Array<{ plotId: number; doc: PlotDoc; dispute: DisputeDoc }> = [];

    for (const p of plots) {
      try {
        const [cPlot, cSale] = await Promise.all([
          fetchPlotState(p.id),
          fetchSaleState(p.id),
        ]);

        if (cSale.active && cSale.paid) {
          ready.push({ plotId: p.id, doc: p, sale: cSale, plot: cPlot });
        }

        if (cPlot.frozen || disputes[p.id]) {
          disp.push({
            plotId: p.id,
            doc: p,
            dispute: disputes[p.id] || {
              plotId: p.id,
              reason: 'On-chain dispute freeze active',
              by: ZERO_ADDRESS,
              ts: Date.now(),
            },
          });
        }
      } catch (e) {
        console.warn('Error scanning plot:', e);
      }
    }

    setReadySales(ready);
    setDisputedPlots(disp);
  };

  useEffect(() => {
    scanSalesAndDisputes();
    const unsubChain = subscribeChainUpdates(() => {
      refreshRegistrarState();
      scanSalesAndDisputes();
    });
    return () => unsubChain();
  }, [plots, disputes, inMemoryKey]);

  const handleSeedPlots = async () => {
    addLog('Generating 12 geofenced cadastre plots...', 'info');
    await seedDemoPlots();
    addLog('12 cadastre plots seeded around Pune coordinates.', 'success');
  };

  useEffect(() => {
    if (!isLoopRunning || !inMemoryKey) return;

    const runDripStep = async () => {
      if (isLoopExecutingRef.current || keyErrorRef.current) return;

      const currentWallets = walletsRef.current;
      const currentPlots = plotsRef.current;

      const pendingList = Object.values(currentWallets).filter(
        (w) => !w.dripped && !inFlightDripsRef.current.has(w.address.toLowerCase())
      );

      if (pendingList.length === 0) return;

      const targetWallet = pendingList[0];
      const targetAddr = targetWallet.address;
      const targetKey = targetAddr.toLowerCase();
      inFlightDripsRef.current.add(targetKey);
      isLoopExecutingRef.current = true;

      let dripConfirmed = false;
      try {
        addLog(`Autonomous Drip: Sending 0.3 MON to ${targetWallet.nick} (${shortAddress(targetAddr)})...`, 'info');

        const dripTx = await sendNativeDrip(inMemoryKey as `0x${string}`, targetAddr, '0.3');
        dripConfirmed = true;
        addLog(`Drip confirmed on Monad.`, 'success', dripTx);
        setDripCount((c) => c + 1);

        let assignedPlotId: number | null = null;

        if (autoAssignPlotRef.current) {
          for (const p of currentPlots) {
            const pState = await fetchPlotState(p.id);
            if (!pState.exists) {
              assignedPlotId = p.id;
              addLog(`Auto-assigning Plot #${p.id} (Survey ${p.surveyNo}) to ${targetWallet.nick}...`, 'info');

              const titleText = generateTitleRecordText({
                plotId: p.id,
                surveyNo: p.surveyNo,
                village: p.village,
                areaSqm: p.areaSqm,
                owner: targetAddr,
                boundaryHash: p.boundaryHash,
                date: new Date().toISOString(),
              });
              const titleDocHash = computeDocumentHash(titleText);

              await saveDocument({
                hash: titleDocHash,
                name: `Title-Record-Plot-${p.id}.txt`,
                mime: 'text/plain',
                size: titleText.length,
                kind: 'title',
                plotId: p.id,
                createdBy: registrarAddressRef.current || ZERO_ADDRESS,
                createdAt: Date.now(),
                text: titleText,
              });

              const regTx = await callRegisterPlot(inMemoryKey as `0x${string}`, {
                plotId: p.id,
                owner: targetAddr,
                surveyNo: p.surveyNo,
                village: p.village,
                areaSqm: p.areaSqm,
                boundaryHash: p.boundaryHash,
                titleDocHash,
              });

              addLog(`Plot #${p.id} registered as NFT with Title Deed.`, 'success', regTx);
              break;
            }
          }
        }

        await saveWallet({
          ...targetWallet,
          dripped: true,
          assignedPlot: assignedPlotId,
          ts: Date.now(),
        });
      } catch (err: any) {
        if (!dripConfirmed) {
          inFlightDripsRef.current.delete(targetKey);
        }
        addLog(`Drip loop error: ${formatContractError(err)}`, 'error');
      } finally {
        isLoopExecutingRef.current = false;
        refreshRegistrarState();
        scanSalesAndDisputes();
      }
    };

    runDripStep();
    const interval = setInterval(runDripStep, 2500);
    return () => clearInterval(interval);
  }, [isLoopRunning, inMemoryKey]);

  const handleRegisterManualPlot = async () => {
    if (!inMemoryKey || manualPolygon.length < 4 || !/^0x[a-fA-F0-9]{40}$/.test(manualOwner.trim())) {
      addLog('Select 4 map corners and a valid owner wallet address.', 'error');
      return;
    }

    try {
      const ownerAddr = manualOwner.trim() as Address;
      const nextId = plots.length > 0 ? Math.max(...plots.map((p) => p.id)) + 1 : 1;
      const boundaryHash = computeBoundaryHash(manualPolygon);
      const areaSqm = computePolygonAreaSqm(manualPolygon);

      addLog(`Registering manual Plot #${nextId} (Survey ${manualSurveyNo})...`, 'info');

      const titleText = generateTitleRecordText({
        plotId: nextId,
        surveyNo: manualSurveyNo,
        village: manualVillage,
        areaSqm,
        owner: ownerAddr,
        boundaryHash,
        date: new Date().toISOString(),
      });
      const titleDocHash = computeDocumentHash(titleText);

      const regTx = await callRegisterPlot(inMemoryKey as `0x${string}`, {
        plotId: nextId,
        owner: ownerAddr,
        surveyNo: manualSurveyNo,
        village: manualVillage,
        areaSqm,
        boundaryHash,
        titleDocHash,
      });

      await saveDocument({
        hash: titleDocHash,
        name: `Title-Record-Survey-${manualSurveyNo.replace('/', '-')}.txt`,
        mime: 'text/plain',
        size: titleText.length,
        kind: 'title',
        plotId: nextId,
        createdBy: registrarAddress || ZERO_ADDRESS,
        createdAt: Date.now(),
        text: titleText,
      });

      const plotDoc: PlotDoc = {
        id: nextId,
        name: `Survey Plot ${manualSurveyNo}`,
        surveyNo: manualSurveyNo,
        village: manualVillage,
        areaSqm,
        polygon: manualPolygon,
        boundaryHash,
        titleDocHash,
        createdAt: Date.now(),
      };
      await savePlot(plotDoc);

      addLog(`Manual Plot #${nextId} tokenized and recorded.`, 'success', regTx);
      setIsManualDrawing(false);
      setManualPolygon([]);
      refreshRegistrarState();
      scanSalesAndDisputes();
    } catch (err: any) {
      addLog(`Manual registration error: ${formatContractError(err)}`, 'error');
    }
  };

  const handleApproveSale = async (plotId: number) => {
    if (!inMemoryKey) return;
    try {
      addLog(`Attesting deed and approving sale for Plot #${plotId}...`, 'info');
      const txHash = await callApproveSale(inMemoryKey as `0x${string}`, plotId);
      addLog(`Sale approved and deed recorded into chain of title.`, 'success', txHash);
      scanSalesAndDisputes();
    } catch (err: any) {
      addLog(`Approve error: ${formatContractError(err)}`, 'error');
    }
  };

  const handleResolveDispute = async (plotId: number, cancelSale: boolean) => {
    if (!inMemoryKey) return;
    try {
      addLog(`Resolving dispute on Plot #${plotId} (Cancel sale: ${cancelSale})...`, 'info');
      const txHash = await callResolveDispute(inMemoryKey as `0x${string}`, plotId, cancelSale);
      await removeDispute(plotId);
      addLog(`Dispute resolved and title freeze lifted.`, 'success', txHash);
      scanSalesAndDisputes();
    } catch (err: any) {
      addLog(`Resolve dispute error: ${formatContractError(err)}`, 'error');
    }
  };

  const handleTamperMap = async () => {
    if (plots.length === 0) return;
    const target = plots[0];
    setTamperedPlotId(target.id);
    setOriginalPolygon([...target.polygon]);

    const tampered: [number, number][] = target.polygon.map(([lat, lng]) => [
      lat + 0.0003,
      lng + 0.0003,
    ]);

    await savePlot({
      ...target,
      polygon: tampered,
    });
    addLog(`DEMO TAMPER: Plot #${target.id} polygon shifted by ~30 meters off-chain.`, 'error');
  };

  const handleRestoreMap = async () => {
    if (tamperedPlotId && originalPolygon) {
      const target = plots.find((p) => p.id === tamperedPlotId);
      if (target) {
        await savePlot({
          ...target,
          polygon: originalPolygon,
        });
        addLog(`DEMO RESTORE: Plot #${target.id} polygon restored to authentic coordinates.`, 'success');
      }
    }
    setTamperedPlotId(null);
    setOriginalPolygon(null);
  };

  const handleConfirmReset = async () => {
    setIsLoopRunning(false);
    inFlightDripsRef.current.clear();
    setTamperedPlotId(null);
    setOriginalPolygon(null);
    addLog('Resetting demo registry collections...', 'info');
    await resetDemoData();
    setShowResetConfirm(false);
    addLog('Demo reset complete: 12 unassigned plots re-seeded.', 'success');
    await refreshRegistrarState();
    await scanSalesAndDisputes();
  };

  const walletList = Object.values(wallets);
  const pendingWalletCount = walletList.filter((w) => !w.dripped).length;
  const fundedWalletCount = walletList.length - pendingWalletCount;
  const manualAreaSqm = manualPolygon.length === 4 ? computePolygonAreaSqm(manualPolygon) : 0;
  const manualBoundaryHash = manualPolygon.length === 4 ? computeBoundaryHash(manualPolygon) : '';

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Flat 2-Zone Station Header */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col md:flex-row md:items-center justify-between divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5 flex items-center gap-4 flex-1">
          <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
            <Landmark className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                Cadastral Registrar Witness Station
              </h1>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-xs font-mono font-medium text-amber-700 dark:text-amber-400">
                Notary Console
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Attests official title deeds, settles escrow conveyances, and manages starter drips.
            </p>
          </div>
        </div>

        <div className="p-5 flex items-center justify-between md:justify-end gap-6 md:min-w-[280px]">
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold block">
              Registrar Balance
            </span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                {formatMon(balance)}
              </span>
              <span className="text-xs font-bold text-amber-600 dark:text-amber-400 font-mono">MON</span>
            </div>
            {balance < 12000000000000000000n && balance > 0n && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 inline-flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" />
                <span>Low balance (&lt;12 MON)</span>
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Registrar Private Key Card */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Key className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Registrar Private Key Authentication
            </h2>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
            Session Memory Only · Never Persisted
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
          <div className="md:col-span-9 relative">
            <input
              type={showKey ? 'text' : 'password'}
              value={inMemoryKey}
              onChange={(e) => setInMemoryKey(e.target.value.trim())}
              placeholder="0x... (throwaway Monad testnet registrar key)"
              className="w-full bg-slate-50 dark:bg-[#090d16] border border-slate-300 dark:border-slate-700 rounded-lg pl-3.5 pr-10 py-2 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={() => setShowKey((s) => !s)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              aria-label={showKey ? 'Hide private key' : 'Show private key'}
            >
              {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <div className="md:col-span-3">
            <button
              onClick={() => setInMemoryKey('0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d')}
              className="w-full py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition whitespace-nowrap"
            >
              Load Demo Key
            </button>
          </div>
        </div>

        {registrarAddress && !keyError && (
          <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/80 rounded-lg text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="truncate">
              Authenticated Signer: <strong className="font-mono">{registrarAddress}</strong>
            </span>
          </div>
        )}

        {keyError && (
          <div className="p-2.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/80 rounded-lg text-xs text-red-800 dark:text-red-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            <span>{keyError}</span>
          </div>
        )}
      </div>

      {/* Main Operations Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column (7 cols) */}
        <div className="lg:col-span-7 space-y-5">
          {/* Autonomous Drip & Assign Loop */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Coins className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Autonomous Drip & Assign Loop
                </h3>
              </div>
              <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                Queue: {pendingWalletCount} pending · {fundedWalletCount} funded · {dripCount} sent
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Monitors incoming trader wallets, drips 0.3 MON starter gas, and optionally notarizes an unassigned cadastre parcel NFT.
            </p>

            <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                id="autoAssign"
                checked={autoAssignPlot}
                onChange={(e) => setAutoAssignPlot(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090d16] text-emerald-600 focus:ring-0"
              />
              <label htmlFor="autoAssign" className="cursor-pointer font-medium">
                Auto-assign unassigned cadastre plot to newly funded trader
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                onClick={() => setIsLoopRunning(!isLoopRunning)}
                disabled={!inMemoryKey}
                className={`px-4 py-2 rounded-lg text-xs font-semibold transition inline-flex items-center gap-2 disabled:opacity-50 whitespace-nowrap ${
                  isLoopRunning
                    ? 'bg-red-600 hover:bg-red-500 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {isLoopRunning ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Stop Autonomous Loop</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Start Drip + Assign Loop</span>
                  </>
                )}
              </button>

              <button
                onClick={handleSeedPlots}
                className="px-3.5 py-2 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Seed 12 Demo Plots</span>
              </button>
            </div>
          </div>

          {/* Manual 4-Corner Surveyor Tool */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Manual 4-Corner Cadastre Survey
                </h3>
              </div>
              <button
                onClick={() => {
                  setIsManualDrawing(!isManualDrawing);
                  setManualPolygon([]);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                  isManualDrawing
                    ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-700'
                    : 'bg-blue-600 hover:bg-blue-500 text-white'
                }`}
              >
                {isManualDrawing ? 'Cancel Survey' : 'Start 4-Corner Survey'}
              </button>
            </div>

            {isManualDrawing && (
              <div className="space-y-4">
                <LeafletMap
                  isDrawing={true}
                  onPolygonDrawn={(pts) => setManualPolygon(pts)}
                  onDrawingReset={() => setManualPolygon([])}
                  heightClass="h-64"
                />

                {manualPolygon.length === 4 && (
                  <div className="p-4 bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800 font-mono text-[11px]">
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold tabular-nums">
                        Computed Area: {manualAreaSqm} m² (~{Math.round(manualAreaSqm * 10.7639)} sq ft)
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        Boundary Hash: {shortHash(manualBoundaryHash)}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-slate-600 dark:text-slate-400 block mb-1 font-medium">Survey Number</label>
                        <input
                          type="text"
                          value={manualSurveyNo}
                          onChange={(e) => setManualSurveyNo(e.target.value)}
                          className="w-full bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-white font-mono"
                        />
                      </div>
                      <div>
                        <label className="text-slate-600 dark:text-slate-400 block mb-1 font-medium">Village / Sector</label>
                        <input
                          type="text"
                          value={manualVillage}
                          onChange={(e) => setManualVillage(e.target.value)}
                          className="w-full bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-slate-600 dark:text-slate-400 block mb-1 font-medium">
                        Initial Owner Address
                      </label>
                      {walletList.length > 0 && (
                        <select
                          value={walletList.some((w) => w.address === manualOwner) ? manualOwner : ''}
                          onChange={(e) => {
                            if (e.target.value) setManualOwner(e.target.value);
                          }}
                          className="w-full mb-2 bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-white font-mono"
                        >
                          <option value="">Choose registered trader wallet or enter 0x below...</option>
                          {walletList.map((w) => (
                            <option key={w.address} value={w.address}>
                              {w.nick} ({shortAddress(w.address)})
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        type="text"
                        value={manualOwner}
                        onChange={(e) => setManualOwner(e.target.value)}
                        placeholder="0x... initial owner wallet"
                        className="w-full bg-white dark:bg-[#111827] border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-slate-900 dark:text-white font-mono"
                      />
                    </div>

                    <div className="pt-1 flex justify-end">
                      <button
                        onClick={handleRegisterManualPlot}
                        disabled={!inMemoryKey || !manualOwner.trim()}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg transition disabled:opacity-50"
                      >
                        Register & Tokenize Plot
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Demo Controls & Reset */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Integrity Demonstrations & Registry Reset
            </h3>

            <div className="flex flex-wrap items-center gap-2.5">
              {!tamperedPlotId ? (
                <button
                  onClick={handleTamperMap}
                  className="px-3.5 py-2 bg-red-50 hover:bg-red-100 dark:bg-red-950/60 dark:hover:bg-red-900/60 border border-red-200 dark:border-red-700 text-red-700 dark:text-red-300 rounded-lg text-xs font-semibold transition inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                  <span>Simulate Map Tamper (Plot #1)</span>
                </button>
              ) : (
                <button
                  onClick={handleRestoreMap}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>Restore Map Coordinates</span>
                </button>
              )}

              <button
                onClick={() => setShowResetConfirm(true)}
                className="px-3.5 py-2 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                <span>Reset Demo Registry</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column (5 cols) */}
        <div className="lg:col-span-5 space-y-5">
          {/* Ready to Approve Sales */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                Ready for Witness Attestation ({readySales.length})
              </h3>
            </div>

            {readySales.length === 0 ? (
              <p className="p-5 text-xs text-slate-500">No paid escrow sales awaiting registrar attestation.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {readySales.map((item) => (
                  <div
                    key={item.plotId}
                    className="p-4 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate">
                        Plot #{item.plotId} · Survey {item.doc.surveyNo}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono text-[11px] tabular-nums mt-0.5">
                        Buyer: {shortAddress(item.sale.buyer)} · {formatMon(item.sale.price)} MON
                      </div>
                    </div>
                    <button
                      onClick={() => handleApproveSale(item.plotId)}
                      disabled={!inMemoryKey}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg transition disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      Approve Deed
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Disputed Plots */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                Disputed Plots ({disputedPlots.length})
              </h3>
            </div>

            {disputedPlots.length === 0 ? (
              <p className="p-5 text-xs text-slate-500">No active title disputes.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {disputedPlots.map((item) => (
                  <div
                    key={item.plotId}
                    className="p-4 bg-red-50/40 dark:bg-red-950/20 space-y-2 text-xs"
                  >
                    <div className="flex justify-between items-center">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        Plot #{item.plotId} · Survey {item.doc.surveyNo}
                      </span>
                      <span className="text-[11px] text-red-700 dark:text-red-400 font-mono font-semibold">
                        FROZEN
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 italic">"{item.dispute.reason}"</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        onClick={() => handleResolveDispute(item.plotId, false)}
                        disabled={!inMemoryKey}
                        className="px-2.5 py-1 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-medium disabled:opacity-50"
                      >
                        Resolve (Keep Sale)
                      </button>
                      <button
                        onClick={() => handleResolveDispute(item.plotId, true)}
                        disabled={!inMemoryKey}
                        className="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white rounded-lg text-[11px] font-semibold disabled:opacity-50"
                      >
                        Resolve (Cancel Sale)
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Live Operations Audit Console */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                Operations Audit Console
              </h3>
              {logs.length > 0 && (
                <button
                  onClick={() => setLogs([])}
                  className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white font-mono"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg p-3 h-64 overflow-y-auto font-mono text-[11px] space-y-1.5 scrollbar-thin">
              {logs.length === 0 ? (
                <span className="text-slate-400 dark:text-slate-600">Operations log idle.</span>
              ) : (
                logs.map((log) => (
                  <div key={log.id} className="leading-snug">
                    <span className="text-slate-400 dark:text-slate-500 mr-2 tabular-nums">[{log.time}]</span>
                    <span
                      className={
                        log.type === 'success'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : log.type === 'error'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-700 dark:text-slate-300'
                      }
                    >
                      {log.msg}
                    </span>
                    {log.txHash && (
                      <a
                        href={`${MONAD_TESTNET.blockExplorers.default.url}/tx/${log.txHash}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 dark:text-blue-400 hover:underline ml-1.5 inline-flex items-center gap-0.5"
                      >
                        <span>tx</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Reset Confirmation Modal */}
      {showResetConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowResetConfirm(false);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
                <AlertTriangle className="w-4 h-4" />
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                  Reset Demo Collections?
                </h3>
              </div>
              <button
                onClick={() => setShowResetConfirm(false)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg"
                aria-label="Close reset dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="p-5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Clears off-chain demo collections (plots, wallets, disputes, blocked records, documents) and re-seeds 12 fresh unassigned cadastre parcels.
            </p>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0d1322] flex justify-end gap-2">
              <button
                onClick={() => setShowResetConfirm(false)}
                className="px-3.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-xs font-medium"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmReset}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-semibold transition"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
