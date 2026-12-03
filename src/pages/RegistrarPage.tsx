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
  Layers,
  Users,
} from 'lucide-react';
import { MONAD_TESTNET, MAP_CENTER } from '../config';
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
  isRealExplorerTx,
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
  const [plotStates, setPlotStates] = useState<
    Record<number, { plot: OnChainPlot; sale: OnChainSale }>
  >({});
  const [registryTab, setRegistryTab] = useState<'parcels' | 'wallets'>('parcels');
  const [quickAssignTargets, setQuickAssignTargets] = useState<Record<number, string>>({});
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);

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

  const [tamperedPlotId, setTamperedPlotId] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('pp_tamper_backup');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return typeof parsed?.plotId === 'number' ? parsed.plotId : null;
    } catch {
      return null;
    }
  });
  const [originalPolygon, setOriginalPolygon] = useState<[number, number][] | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('pp_tamper_backup');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed?.originalPolygon) ? parsed.originalPolygon : null;
    } catch {
      return null;
    }
  });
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

  useEffect(() => {
    if (keyError && isLoopRunning) {
      setIsLoopRunning(false);
      addLog(`Autonomous loop paused: ${keyError}`, 'error');
    }
  }, [keyError, isLoopRunning]);

  const scanSalesAndDisputes = async () => {
    if (plots.length === 0) {
      setPlotStates({});
      setReadySales([]);
      setDisputedPlots([]);
      return;
    }

    const ready: Array<{ plotId: number; doc: PlotDoc; sale: OnChainSale; plot: OnChainPlot }> = [];
    const disp: Array<{ plotId: number; doc: PlotDoc; dispute: DisputeDoc }> = [];
    const nextPlotStates: Record<number, { plot: OnChainPlot; sale: OnChainSale }> = {};

    for (const p of plots) {
      try {
        const [cPlot, cSale] = await Promise.all([
          fetchPlotState(p.id),
          fetchSaleState(p.id),
        ]);

        nextPlotStates[p.id] = { plot: cPlot, sale: cSale };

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

    setPlotStates(nextPlotStates);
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

        // Immediately persist dripped=true so subsequent plot assignment failures cannot trigger double-drip
        await saveWallet({
          ...targetWallet,
          dripped: true,
          ts: Date.now(),
        });

        let assignedPlotId: number | null = targetWallet.assignedPlot;

        if (autoAssignPlotRef.current && targetWallet.assignedPlot === null) {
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

        if (assignedPlotId !== targetWallet.assignedPlot) {
          await saveWallet({
            ...targetWallet,
            dripped: true,
            assignedPlot: assignedPlotId,
            ts: Date.now(),
          });
        }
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
    const trimmedSurvey = manualSurveyNo.trim();
    const trimmedVillage = manualVillage.trim();
    const trimmedOwner = manualOwner.trim();

    if (!inMemoryKey || manualPolygon.length < 4 || !/^0x[a-fA-F0-9]{40}$/.test(trimmedOwner)) {
      addLog('Select 4 map corners and a valid owner wallet address.', 'error');
      return;
    }
    if (!trimmedSurvey || !trimmedVillage) {
      addLog('Survey Number and Village / Sector are required.', 'error');
      return;
    }

    setBusyActionKey('manual_reg');
    try {
      const ownerAddr = trimmedOwner as Address;
      const nextId = plots.length > 0 ? Math.max(...plots.map((p) => p.id)) + 1 : 1;
      const boundaryHash = computeBoundaryHash(manualPolygon);
      const areaSqm = computePolygonAreaSqm(manualPolygon);

      addLog(`Registering manual Plot #${nextId} (Survey ${trimmedSurvey})...`, 'info');

      const titleText = generateTitleRecordText({
        plotId: nextId,
        surveyNo: trimmedSurvey,
        village: trimmedVillage,
        areaSqm,
        owner: ownerAddr,
        boundaryHash,
        date: new Date().toISOString(),
      });
      const titleDocHash = computeDocumentHash(titleText);

      await saveDocument({
        hash: titleDocHash,
        name: `Title-Record-Survey-${trimmedSurvey.replace('/', '-')}.txt`,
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
        name: `Survey Plot ${trimmedSurvey}`,
        surveyNo: trimmedSurvey,
        village: trimmedVillage,
        areaSqm,
        polygon: manualPolygon,
        boundaryHash,
        titleDocHash,
        createdAt: Date.now(),
      };
      await savePlot(plotDoc);

      const regTx = await callRegisterPlot(inMemoryKey as `0x${string}`, {
        plotId: nextId,
        owner: ownerAddr,
        surveyNo: trimmedSurvey,
        village: trimmedVillage,
        areaSqm,
        boundaryHash,
        titleDocHash,
      });

      addLog(`Manual Plot #${nextId} tokenized and recorded.`, 'success', regTx);
      setIsManualDrawing(false);
      setManualPolygon([]);
      setManualSurveyNo(`202/${nextId + 1}`);
      refreshRegistrarState();
      scanSalesAndDisputes();
    } catch (err: any) {
      addLog(`Manual registration error: ${formatContractError(err)}`, 'error');
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleApproveSale = async (plotId: number) => {
    if (!inMemoryKey) return;
    setBusyActionKey(`approve_${plotId}`);
    try {
      addLog(`Attesting deed and approving sale for Plot #${plotId}...`, 'info');
      const txHash = await callApproveSale(inMemoryKey as `0x${string}`, plotId);
      addLog(`Sale approved and deed recorded into chain of title.`, 'success', txHash);
      await refreshRegistrarState();
      await scanSalesAndDisputes();
    } catch (err: any) {
      addLog(`Approve error: ${formatContractError(err)}`, 'error');
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleResolveDispute = async (plotId: number, cancelSale: boolean) => {
    if (!inMemoryKey) return;
    setBusyActionKey(`resolve_${plotId}`);
    try {
      addLog(`Resolving dispute on Plot #${plotId} (Cancel sale: ${cancelSale})...`, 'info');
      const txHash = await callResolveDispute(inMemoryKey as `0x${string}`, plotId, cancelSale);
      await removeDispute(plotId);
      addLog(`Dispute resolved and title freeze lifted.`, 'success', txHash);
      await refreshRegistrarState();
      await scanSalesAndDisputes();
    } catch (err: any) {
      addLog(`Resolve dispute error: ${formatContractError(err)}`, 'error');
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleTamperMap = async () => {
    if (plots.length === 0 || tamperedPlotId) return;
    const target = plots[0];
    setTamperedPlotId(target.id);
    setOriginalPolygon([...target.polygon]);
    try {
      localStorage.setItem(
        'pp_tamper_backup',
        JSON.stringify({ plotId: target.id, originalPolygon: target.polygon })
      );
    } catch {}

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
    try {
      localStorage.removeItem('pp_tamper_backup');
    } catch {}
    setTamperedPlotId(null);
    setOriginalPolygon(null);
  };

  const handleConfirmReset = async () => {
    setIsLoopRunning(false);
    inFlightDripsRef.current.clear();
    setTamperedPlotId(null);
    setOriginalPolygon(null);
    try {
      localStorage.removeItem('pp_tamper_backup');
    } catch {}
    addLog('Resetting demo registry collections...', 'info');
    await resetDemoData();
    setShowResetConfirm(false);
    addLog('Demo reset complete: 12 unassigned plots re-seeded.', 'success');
    await refreshRegistrarState();
    await scanSalesAndDisputes();
  };

  const handleQuickAssignPlot = async (plotDoc: PlotDoc, targetAddr: string) => {
    if (!inMemoryKey || !/^0x[a-fA-F0-9]{40}$/.test(targetAddr)) {
      addLog('Select a valid trader wallet address before minting.', 'error');
      return;
    }

    const actionKey = `assign_${plotDoc.id}`;
    setBusyActionKey(actionKey);
    try {
      const ownerAddr = targetAddr as Address;
      addLog(`Minting Plot #${plotDoc.id} (Survey ${plotDoc.surveyNo}) to ${shortAddress(ownerAddr)}...`, 'info');

      const titleText = generateTitleRecordText({
        plotId: plotDoc.id,
        surveyNo: plotDoc.surveyNo,
        village: plotDoc.village,
        areaSqm: plotDoc.areaSqm,
        owner: ownerAddr,
        boundaryHash: plotDoc.boundaryHash,
        date: new Date().toISOString(),
      });
      const titleDocHash = computeDocumentHash(titleText);

      await saveDocument({
        hash: titleDocHash,
        name: `Title-Record-Plot-${plotDoc.id}.txt`,
        mime: 'text/plain',
        size: titleText.length,
        kind: 'title',
        plotId: plotDoc.id,
        createdBy: registrarAddress || ZERO_ADDRESS,
        createdAt: Date.now(),
        text: titleText,
      });

      const regTx = await callRegisterPlot(inMemoryKey as `0x${string}`, {
        plotId: plotDoc.id,
        owner: ownerAddr,
        surveyNo: plotDoc.surveyNo,
        village: plotDoc.village,
        areaSqm: plotDoc.areaSqm,
        boundaryHash: plotDoc.boundaryHash,
        titleDocHash,
      });

      const existingWallet = wallets[ownerAddr.toLowerCase()];
      if (existingWallet && existingWallet.assignedPlot === null) {
        await saveWallet({
          ...existingWallet,
          assignedPlot: plotDoc.id,
          ts: Date.now(),
        });
      }

      addLog(`Plot #${plotDoc.id} registered and minted to ${existingWallet?.nick || shortAddress(ownerAddr)}.`, 'success', regTx);
      await refreshRegistrarState();
      await scanSalesAndDisputes();
    } catch (err: any) {
      addLog(`Quick-assign error: ${formatContractError(err)}`, 'error');
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleManualDrip = async (targetWallet: WalletDoc) => {
    if (!inMemoryKey) return;
    const actionKey = `drip_${targetWallet.address.toLowerCase()}`;
    setBusyActionKey(actionKey);
    try {
      addLog(`Manual Drip: Sending 0.3 MON to ${targetWallet.nick} (${shortAddress(targetWallet.address)})...`, 'info');
      const dripTx = await sendNativeDrip(inMemoryKey as `0x${string}`, targetWallet.address, '0.3');
      setDripCount((c) => c + 1);
      await saveWallet({
        ...targetWallet,
        dripped: true,
        ts: Date.now(),
      });
      addLog(`Manual 0.3 MON drip sent to ${targetWallet.nick}.`, 'success', dripTx);
      await refreshRegistrarState();
    } catch (err: any) {
      addLog(`Manual drip error: ${formatContractError(err)}`, 'error');
    } finally {
      setBusyActionKey(null);
    }
  };

  const handleUseSampleSurveyCoords = () => {
    const idx = plots.length;
    const offsetLat = ((idx % 4) - 1.5) * 0.00055;
    const offsetLng = (Math.floor(idx / 4) - 1) * 0.00055;
    const baseLat = MAP_CENTER[0] + offsetLat;
    const baseLng = MAP_CENTER[1] + offsetLng;
    setManualPolygon([
      [baseLat, baseLng],
      [baseLat, baseLng + 0.00028],
      [baseLat - 0.00022, baseLng + 0.00028],
      [baseLat - 0.00022, baseLng],
    ]);
    setManualSurveyNo(`202/${idx + 1}`);
    if (!manualOwner && walletList.length > 0) {
      setManualOwner(walletList[0].address);
    }
  };

  const walletList = Object.values(wallets);
  const pendingWalletCount = walletList.filter((w) => !w.dripped).length;
  const fundedWalletCount = walletList.length - pendingWalletCount;
  const manualAreaSqm = manualPolygon.length === 4 ? computePolygonAreaSqm(manualPolygon) : 0;
  const manualBoundaryHash = manualPolygon.length === 4 ? computeBoundaryHash(manualPolygon) : '';

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Flat 2-Zone Station Header */}
      <div className="bg-white dark:bg-[#111827] border border-[#d6c2ab] dark:border-[#4a3728] rounded-xl flex flex-col md:flex-row md:items-center justify-between divide-y md:divide-y-0 md:divide-x divide-[#e8dcd0] dark:divide-[#3d2e22]">
        <div className="p-5 flex items-center gap-4 flex-1">
          <div className="w-12 h-12 rounded-xl bg-[#faf6f0] dark:bg-[#231911] border border-[#d6c2ab] dark:border-[#5c3a21] flex items-center justify-center text-[#7c4a26] dark:text-yellow-400 shrink-0">
            <Landmark className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                Cadastral Registrar Witness Station
              </h1>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-xs font-mono font-semibold text-yellow-700 dark:text-yellow-400">
                Notary Console
              </span>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span
                className={`text-xs font-mono font-medium ${
                  isRealContractConfigured()
                    ? 'text-blue-700 dark:text-sky-400'
                    : 'text-[#7c4a26] dark:text-[#d9b38c]'
                }`}
              >
                {isRealContractConfigured() ? 'Monad Testnet Live' : 'Local Simulator Mode'}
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
              <span className="text-xs font-bold text-yellow-700 dark:text-yellow-400 font-mono">MON</span>
            </div>
            {balance < 12000000000000000000n && balance > 0n && (
              <p className="text-[11px] text-yellow-700 dark:text-yellow-400 mt-1 inline-flex items-center gap-1">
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
                <Coins className="w-4 h-4 text-yellow-600 dark:text-yellow-400 shrink-0" />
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
                className="rounded border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090d16] text-blue-600 focus:ring-0"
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
                    : 'bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-bold'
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
                className="px-3.5 py-2 bg-[#faf6f0] hover:bg-[#f2eadf] dark:bg-[#1a140f] dark:hover:bg-[#241b13] text-[#6b4226] dark:text-[#e6b88a] border border-[#d6c2ab] dark:border-[#4a3728] rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" />
                <span>Seed 12 Demo Plots</span>
              </button>
            </div>
          </div>

          {/* Manual 4-Corner Surveyor Tool */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Manual 4-Corner Cadastre Survey
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {isManualDrawing && (
                  <button
                    type="button"
                    onClick={handleUseSampleSurveyCoords}
                    className="px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition whitespace-nowrap"
                  >
                    Use Sample Coords
                  </button>
                )}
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
            </div>

            {isManualDrawing && (
              <div className="space-y-4">
                <LeafletMap
                  isDrawing={true}
                  highlightPolygon={manualPolygon.length === 4 ? manualPolygon : undefined}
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
                        disabled={!inMemoryKey || !manualOwner.trim() || !manualSurveyNo.trim() || !manualVillage.trim() || busyActionKey !== null}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg transition disabled:opacity-50"
                      >
                        {busyActionKey === 'manual_reg' ? 'Registering...' : 'Register & Tokenize Plot'}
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
                      disabled={!inMemoryKey || busyActionKey !== null}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg transition disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {busyActionKey === `approve_${item.plotId}` ? 'Approving...' : 'Approve Deed'}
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
                        disabled={!inMemoryKey || busyActionKey !== null}
                        className="px-2.5 py-1 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-medium disabled:opacity-50"
                      >
                        {busyActionKey === `resolve_${item.plotId}` ? 'Resolving...' : 'Resolve (Keep Sale)'}
                      </button>
                      <button
                        onClick={() => handleResolveDispute(item.plotId, true)}
                        disabled={!inMemoryKey || busyActionKey !== null}
                        className="px-2.5 py-1 bg-red-600 hover:bg-red-500 text-white rounded-lg text-[11px] font-semibold disabled:opacity-50"
                      >
                        {busyActionKey === `resolve_${item.plotId}` ? 'Resolving...' : 'Resolve (Cancel Sale)'}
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
                      isRealExplorerTx(log.txHash) ? (
                        <a
                          href={`${MONAD_TESTNET.blockExplorers.default.url}/tx/${log.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-600 dark:text-blue-400 hover:underline ml-1.5 inline-flex items-center gap-0.5"
                        >
                          <span>tx</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500 ml-1.5">
                          ({shortHash(log.txHash)})
                        </span>
                      )
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Cadastre Registry & Trader Directory */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Cadastre Registry &amp; Trader Directory
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Inspect on-chain parcel status, mint unassigned plots to traders, or drip starter MON manually.
            </p>
          </div>

          <div className="inline-flex items-center bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => setRegistryTab('parcels')}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition inline-flex items-center gap-1.5 ${
                registryTab === 'parcels'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Parcels ({plots.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setRegistryTab('wallets')}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition inline-flex items-center gap-1.5 ${
                registryTab === 'wallets'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Trader Wallets ({walletList.length})</span>
            </button>
          </div>
        </div>

        {registryTab === 'parcels' ? (
          plots.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No cadastre plots seeded yet. Click &ldquo;Seed 12 Demo Plots&rdquo; above to initialize parcels.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#faf6f0] dark:bg-[#15110d] border-b border-[#e8dcd0] dark:border-[#3d2e22] text-[11px] font-semibold uppercase tracking-wider text-[#6b4226] dark:text-[#d9b38c]">
                    <th className="py-2.5 px-4">Parcel</th>
                    <th className="py-2.5 px-4">Sector &amp; Area</th>
                    <th className="py-2.5 px-4">On-Chain Status</th>
                    <th className="py-2.5 px-4">Legal Owner</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {plots.map((p) => {
                    const state = plotStates[p.id];
                    const exists = Boolean(state?.plot?.exists);
                    const frozen = Boolean(state?.plot?.frozen);
                    const saleActive = Boolean(state?.sale?.active);
                    const salePaid = Boolean(state?.sale?.paid);
                    const ownerAddr = state?.plot?.owner;
                    const ownerNick = ownerAddr ? wallets[ownerAddr.toLowerCase()]?.nick : undefined;
                    const selectedTarget =
                      quickAssignTargets[p.id] ?? (walletList.length > 0 ? walletList[0].address : '');
                    const isBusy = busyActionKey === `assign_${p.id}`;

                    return (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          <a href={`#/plot/${p.id}`} className="text-[#7c4a26] dark:text-[#e6b88a] hover:text-blue-600 dark:hover:text-sky-400 underline decoration-[#d6c2ab] dark:decoration-slate-700">
                            Plot #{p.id}
                          </a>{' '}
                          <span className="text-slate-400 font-normal">·</span>{' '}
                          <span className="font-mono text-slate-600 dark:text-slate-300">{p.surveyNo}</span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {p.village} · {p.areaSqm} m²
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {!exists ? (
                            <span className="text-slate-500 dark:text-slate-400 font-mono">Unassigned</span>
                          ) : frozen ? (
                            <span className="text-red-600 dark:text-red-400 font-semibold">Frozen · Disputed</span>
                          ) : saleActive ? (
                            <span className="text-yellow-700 dark:text-yellow-400 font-semibold">
                              Sale Active {salePaid ? '(Escrow Paid)' : '(Awaiting Buyer)'}
                            </span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Clear Title</span>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-blue-700 dark:text-sky-400 whitespace-nowrap">
                          {exists && ownerAddr ? (
                            <span>
                              {ownerNick ? `${ownerNick} · ` : ''}
                              {shortAddress(ownerAddr)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {!exists ? (
                            walletList.length > 0 ? (
                              <div className="inline-flex items-center gap-1.5">
                                <select
                                  aria-label={`Select target wallet for Plot #${p.id}`}
                                  value={selectedTarget}
                                  onChange={(e) =>
                                    setQuickAssignTargets((prev) => ({ ...prev, [p.id]: e.target.value }))
                                  }
                                  className="bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-mono text-slate-800 dark:text-slate-200"
                                >
                                  {walletList.map((w) => (
                                    <option key={w.address} value={w.address}>
                                      {w.nick} ({shortAddress(w.address)})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => handleQuickAssignPlot(p, selectedTarget)}
                                  disabled={!inMemoryKey || !selectedTarget || busyActionKey !== null}
                                  className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-[11px] font-semibold transition disabled:opacity-50"
                                >
                                  {isBusy ? 'Minting...' : 'Mint to Wallet'}
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">Open /#/me to create wallet</span>
                            )
                          ) : (
                            <a
                              href={`#/plot/${p.id}`}
                              className="px-2.5 py-1 bg-[#faf6f0] hover:bg-[#f2eadf] dark:bg-[#1a140f] dark:hover:bg-[#241b13] border border-[#d6c2ab] dark:border-[#4a3728] text-[#6b4226] dark:text-[#e6b88a] rounded-lg text-[11px] font-medium inline-block"
                            >
                              Open Deed
                            </a>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : walletList.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No trader wallets detected yet. Open the Trader Wallet page to generate a burner signer.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#faf6f0] dark:bg-[#15110d] border-b border-[#e8dcd0] dark:border-[#3d2e22] text-[11px] font-semibold uppercase tracking-wider text-[#6b4226] dark:text-[#d9b38c]">
                  <th className="py-2.5 px-4">Trader Alias</th>
                  <th className="py-2.5 px-4">Wallet Address</th>
                  <th className="py-2.5 px-4">Starter Drip</th>
                  <th className="py-2.5 px-4">Assigned Plot</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {walletList.map((w) => {
                  const isDripping = busyActionKey === `drip_${w.address.toLowerCase()}`;
                  return (
                    <tr key={w.address} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {w.nick}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {shortAddress(w.address)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {w.dripped ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Funded (0.3+ MON)</span>
                        ) : (
                          <span className="text-yellow-700 dark:text-yellow-400 font-semibold">Pending Starter MON</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {w.assignedPlot !== null ? (
                          <a href={`#/plot/${w.assignedPlot}`} className="text-blue-600 dark:text-sky-400 hover:underline">
                            Plot #{w.assignedPlot}
                          </a>
                        ) : (
                          <span className="text-slate-400">None</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleManualDrip(w)}
                          disabled={!inMemoryKey || busyActionKey !== null}
                          className="px-2.5 py-1 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-lg text-[11px] font-bold transition disabled:opacity-50 inline-flex items-center gap-1"
                        >
                          <Coins className="w-3 h-3" />
                          <span>{isDripping ? 'Sending...' : 'Send 0.3 MON'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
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
