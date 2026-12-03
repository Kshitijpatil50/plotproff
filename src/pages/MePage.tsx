import React, { useEffect, useState } from 'react';
import { parseEther } from 'viem';
import {
  Coins,
  AlertOctagon,
  XCircle,
  ShieldAlert,
  ExternalLink,
  Check,
  Copy,
  Clock,
  Upload,
  Eye,
  X,
  FileText,
  UserPlus,
} from 'lucide-react';
import { MONAD_TESTNET } from '../config';
import type {
  PlotDoc,
  WalletDoc,
  DocumentDoc,
  OnChainPlot,
  OnChainSale,
  Address,
  Hash,
} from '../types';
import {
  formatMon,
  shortAddress,
  shortHash,
  computeDocumentHash,
  generateSaleAgreementText,
  isRealExplorerTx,
} from '../utils/crypto';
import {
  subscribeWallets,
  subscribePlots,
  saveWallet,
  saveDispute,
  saveBlocked,
  saveDocument,
  getDocument,
} from '../services/db';
import {
  getOrCreateBurnerWallet,
  getBurnerProfiles,
  switchBurnerProfile,
  createNewBurnerProfile,
  fetchBalance,
  fetchPlotState,
  fetchSaleState,
  callProposeSale,
  callPayForPlot,
  callCancelSale,
  callRaiseDispute,
  formatContractError,
  subscribeChainUpdates,
} from '../services/blockchain';
import { NFTCard } from '../components/NFTCard';
import { DocumentViewerModal } from '../components/DocumentViewerModal';

export const MePage: React.FC = () => {
  const [burner, setBurner] = useState<{ account: any; privateKey: `0x${string}` } | null>(null);
  const [profiles, setProfiles] = useState<Array<{ address: Address; privateKey: `0x${string}` }>>([]);
  const [balance, setBalance] = useState<bigint>(0n);
  const [nickname, setNickname] = useState('');
  const [isEditingNick, setIsEditingNick] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);

  const [allWallets, setAllWallets] = useState<Record<string, WalletDoc>>({});
  const [walletsLoaded, setWalletsLoaded] = useState(false);
  const [plots, setPlots] = useState<PlotDoc[]>([]);
  const [myPlots, setMyPlots] = useState<Array<{ doc: PlotDoc; onChain: OnChainPlot; sale: OnChainSale }>>([]);
  const [incomingOffers, setIncomingOffers] = useState<Array<{ plotId: number; doc: PlotDoc; sale: OnChainSale }>>([]);

  const [isTxPending, setIsTxPending] = useState(false);
  const [txNotice, setTxNotice] = useState<{ type: 'success' | 'error' | 'blocked'; msg: string; txHash?: string } | null>(null);
  const [activeModalDoc, setActiveModalDoc] = useState<DocumentDoc | null>(null);

  // Propose Sale Modal State
  const [sellModalPlot, setSellModalPlot] = useState<{ plotId: number; surveyNo: string } | null>(null);
  const [sellBuyerAddr, setSellBuyerAddr] = useState<string>('');
  const [sellPriceMon, setSellPriceMon] = useState<string>('0.01');
  const [customSaleDoc, setCustomSaleDoc] = useState<{ name: string; mime: string; bytes?: Uint8Array } | null>(null);
  const [showAgreementPreview, setShowAgreementPreview] = useState(false);

  // Dispute Modal State
  const [disputeModalPlotId, setDisputeModalPlotId] = useState<number | null>(null);
  const [disputeReason, setDisputeReason] = useState<string>('');

  useEffect(() => {
    const w = getOrCreateBurnerWallet();
    setBurner(w);
    setProfiles(getBurnerProfiles());
  }, []);

  useEffect(() => {
    const unsubWallets = subscribeWallets((map) => {
      setAllWallets(map);
      setWalletsLoaded(true);
    });
    const unsubPlots = subscribePlots(setPlots);
    return () => {
      unsubWallets();
      unsubPlots();
    };
  }, []);

  useEffect(() => {
    if (!sellModalPlot && !disputeModalPlotId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSellModalPlot(null);
        setDisputeModalPlotId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sellModalPlot, disputeModalPlotId]);

  const balanceSeqRef = React.useRef(0);
  const plotsRefreshSeqRef = React.useRef(0);

  const refreshBalance = async () => {
    if (!burner) return;
    const seq = ++balanceSeqRef.current;
    const addr = burner.account.address as Address;
    const b = await fetchBalance(addr);
    if (seq === balanceSeqRef.current) {
      setBalance(b);
    }
  };

  useEffect(() => {
    if (!burner || !walletsLoaded) return;
    const addr = burner.account.address as Address;
    const existing = allWallets[addr.toLowerCase()];

    if (existing) {
      if (!isEditingNick) {
        setNickname(existing.nick);
      }
    } else {
      const defaultNick = `Trader-${addr.substring(2, 6)}`;
      setNickname(defaultNick);
      saveWallet({
        address: addr,
        nick: defaultNick,
        dripped: false,
        assignedPlot: null,
        ts: Date.now(),
      });
    }
    refreshBalance();
  }, [burner, walletsLoaded, allWallets]);

  const refreshPlotsState = async () => {
    if (!burner) return;
    const seq = ++plotsRefreshSeqRef.current;
    if (plots.length === 0) {
      setMyPlots([]);
      setIncomingOffers([]);
      return;
    }

    const myAddr = burner.account.address.toLowerCase();
    const ownedList: Array<{ doc: PlotDoc; onChain: OnChainPlot; sale: OnChainSale }> = [];
    const offersList: Array<{ plotId: number; doc: PlotDoc; sale: OnChainSale }> = [];

    for (const p of plots) {
      try {
        const [cPlot, cSale] = await Promise.all([
          fetchPlotState(p.id),
          fetchSaleState(p.id),
        ]);

        if (cPlot.owner.toLowerCase() === myAddr) {
          ownedList.push({ doc: p, onChain: cPlot, sale: cSale });
        }

        if (cSale.active && cSale.buyer.toLowerCase() === myAddr) {
          offersList.push({ plotId: p.id, doc: p, sale: cSale });
        }
      } catch (e) {
        console.warn('Error reading plot state:', e);
      }
    }

    if (seq === plotsRefreshSeqRef.current) {
      setMyPlots(ownedList);
      setIncomingOffers(offersList);
    }
  };

  useEffect(() => {
    if (!burner) return;
    refreshPlotsState();
    const unsubChain = subscribeChainUpdates(() => {
      refreshBalance();
      refreshPlotsState();
    });
    return () => unsubChain();
  }, [plots, burner]);

  const handleSaveNickname = async () => {
    if (!burner || !nickname.trim()) return;
    const addr = burner.account.address as Address;
    const existing = allWallets[addr.toLowerCase()];
    await saveWallet({
      address: addr,
      nick: nickname.trim(),
      dripped: existing ? existing.dripped : false,
      assignedPlot: existing ? existing.assignedPlot : null,
      ts: Date.now(),
    });
    setIsEditingNick(false);
  };

  const handleSwitchProfile = (privateKey: `0x${string}`) => {
    const switched = switchBurnerProfile(privateKey);
    setMyPlots([]);
    setIncomingOffers([]);
    setBurner(switched);
    setProfiles(getBurnerProfiles());
    setIsEditingNick(false);
    setTxNotice(null);
    setSellModalPlot(null);
    setDisputeModalPlotId(null);
  };

  const handleCreateNewProfile = () => {
    const created = createNewBurnerProfile();
    setMyPlots([]);
    setIncomingOffers([]);
    setBurner(created);
    setProfiles(getBurnerProfiles());
    setIsEditingNick(false);
    setSellModalPlot(null);
    setDisputeModalPlotId(null);
    setTxNotice({
      type: 'success',
      msg: `Created trader account ${shortAddress(created.account.address)}. Drip starter MON from Registrar to fund.`,
    });
  };

  const handleInspectAgreement = async (docHash: Hash, plotId: number) => {
    const doc = await getDocument(docHash);
    if (doc) {
      setActiveModalDoc(doc);
    } else {
      setTxNotice({
        type: 'error',
        msg: `Agreement payload (${shortHash(docHash)}) for Plot #${plotId} is not present in local cache.`,
      });
    }
  };

  const handleOpenSellModal = (plotId: number, surveyNo: string) => {
    setSellModalPlot({ plotId, surveyNo });
    const otherWallets = Object.values(allWallets).filter(
      (w) => w.address.toLowerCase() !== burner?.account.address.toLowerCase()
    );
    setSellBuyerAddr(otherWallets.length > 0 ? otherWallets[0].address : '');
    setSellPriceMon('0.01');
    setCustomSaleDoc(null);
    setShowAgreementPreview(false);
  };

  const uint8ToBase64 = (bytes: Uint8Array): string => {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  };

  const getDraftAgreementPreview = () => {
    if (!burner || !sellModalPlot) return '';
    const sellerNick = nickname || shortAddress(burner.account.address);
    const trimmedBuyer = sellBuyerAddr.trim() || '0x0000000000000000000000000000000000000000';
    const buyerDoc = allWallets[trimmedBuyer.toLowerCase()];
    const buyerNick = buyerDoc ? buyerDoc.nick : shortAddress(trimmedBuyer);
    return generateSaleAgreementText({
      plotId: sellModalPlot.plotId,
      surveyNo: sellModalPlot.surveyNo,
      sellerNick,
      sellerAddress: burner.account.address,
      buyerNick,
      buyerAddress: trimmedBuyer,
      priceMon: sellPriceMon.trim() || '0.01',
      date: new Date().toISOString().split('T')[0],
    });
  };

  const executeProposeSale = async () => {
    if (!burner || !sellModalPlot) return;
    const trimmedBuyer = sellBuyerAddr.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(trimmedBuyer)) {
      setTxNotice({ type: 'error', msg: 'Enter a valid 42-character buyer address starting with 0x.' });
      return;
    }

    const trimmedPrice = sellPriceMon.trim();
    let priceWei = 0n;
    try {
      priceWei = parseEther(trimmedPrice);
    } catch {
      priceWei = 0n;
    }
    if (priceWei <= 0n || priceWei > (1n << 128n) - 1n) {
      setTxNotice({ type: 'error', msg: 'Enter a valid positive sale price in MON (up to 18 decimals).' });
      return;
    }

    setIsTxPending(true);
    setTxNotice(null);

    try {
      const sellerNick = nickname || shortAddress(burner.account.address);
      const buyerDoc = allWallets[trimmedBuyer.toLowerCase()];
      const buyerNick = buyerDoc ? buyerDoc.nick : shortAddress(trimmedBuyer);

      let docText = '';
      let docHash: Hash;
      let docName = `Sale-Agreement-Plot-${sellModalPlot.plotId}.txt`;
      let docMime = 'text/plain';
      let docSize = 0;
      let base64Data: string | undefined = undefined;

      if (customSaleDoc && customSaleDoc.bytes) {
        docHash = computeDocumentHash(customSaleDoc.bytes);
        docName = customSaleDoc.name;
        docMime = customSaleDoc.mime;
        docSize = customSaleDoc.bytes.length;
        base64Data = uint8ToBase64(customSaleDoc.bytes);
      } else {
        docText = generateSaleAgreementText({
          plotId: sellModalPlot.plotId,
          surveyNo: sellModalPlot.surveyNo,
          sellerNick,
          sellerAddress: burner.account.address,
          buyerNick,
          buyerAddress: trimmedBuyer,
          priceMon: trimmedPrice,
          date: new Date().toISOString(),
        });
        docHash = computeDocumentHash(docText);
        docSize = docText.length;
      }

      await saveDocument({
        hash: docHash,
        name: docName,
        mime: docMime,
        size: docSize,
        kind: 'sale',
        plotId: sellModalPlot.plotId,
        createdBy: burner.account.address,
        createdAt: Date.now(),
        text: docText || undefined,
        dataBase64: base64Data,
      });

      const txHash = await callProposeSale(burner.privateKey, {
        plotId: sellModalPlot.plotId,
        buyer: trimmedBuyer as Address,
        price: priceWei,
        saleDocHash: docHash,
      });

      setTxNotice({
        type: 'success',
        msg: `Sale agreement proposed on-chain · Document hash ${shortHash(docHash)}.`,
        txHash,
      });
      setSellModalPlot(null);
      await refreshPlotsState();
    } catch (err: any) {
      const msg = formatContractError(err);
      setTxNotice({ type: 'error', msg });
    } finally {
      setIsTxPending(false);
    }
  };

  const handleDoubleSaleChallenge = async (plotId: number, surveyNo: string) => {
    if (!burner) return;
    setIsTxPending(true);
    setTxNotice(null);

    try {
      const mockAltBuyer = '0x9999999999999999999999999999999999999999' as Address;
      const docText = generateSaleAgreementText({
        plotId,
        surveyNo,
        sellerNick: nickname,
        sellerAddress: burner.account.address,
        buyerNick: 'Secondary Alternate Buyer',
        buyerAddress: mockAltBuyer,
        priceMon: '0.02',
        date: new Date().toISOString(),
      });
      const docHash = computeDocumentHash(docText);

      await callProposeSale(burner.privateKey, {
        plotId,
        buyer: mockAltBuyer,
        price: parseEther('0.02'),
        saleDocHash: docHash,
      });

      setTxNotice({
        type: 'success',
        msg: 'Transaction passed unexpectedly.',
      });
    } catch (err: any) {
      const friendlyMsg = formatContractError(err);
      await saveBlocked({
        plotId,
        by: burner.account.address,
        error: friendlyMsg,
        ts: Date.now(),
      });

      setTxNotice({
        type: 'blocked',
        msg: `Double-sale blocked by contract: ${friendlyMsg}`,
      });
    } finally {
      setIsTxPending(false);
    }
  };

  const handlePayForPlot = async (plotId: number, price: bigint) => {
    if (!burner) return;
    setIsTxPending(true);
    setTxNotice(null);

    try {
      const txHash = await callPayForPlot(burner.privateKey, {
        plotId,
        price,
      });
      setTxNotice({
        type: 'success',
        msg: 'Escrow deposit funded. Awaiting Registrar witness approval to finalize deed.',
        txHash,
      });
      await refreshBalance();
      await refreshPlotsState();
    } catch (err) {
      const msg = formatContractError(err);
      setTxNotice({ type: 'error', msg });
    } finally {
      setIsTxPending(false);
    }
  };

  const handleCancelSale = async (plotId: number) => {
    if (!burner) return;
    setIsTxPending(true);
    setTxNotice(null);

    try {
      const txHash = await callCancelSale(burner.privateKey, plotId);
      setTxNotice({
        type: 'success',
        msg: 'Pending sale cancelled cleanly.',
        txHash,
      });
      await refreshBalance();
      await refreshPlotsState();
    } catch (err) {
      const msg = formatContractError(err);
      setTxNotice({ type: 'error', msg });
    } finally {
      setIsTxPending(false);
    }
  };

  const executeRaiseDispute = async () => {
    if (!burner || !disputeModalPlotId || !disputeReason.trim()) return;
    setIsTxPending(true);
    setTxNotice(null);

    try {
      const reasonHash = computeDocumentHash(disputeReason.trim());
      const txHash = await callRaiseDispute(burner.privateKey, disputeModalPlotId, reasonHash);

      await saveDispute({
        plotId: disputeModalPlotId,
        reason: disputeReason.trim(),
        by: burner.account.address,
        ts: Date.now(),
      });

      setTxNotice({
        type: 'success',
        msg: 'Dispute recorded. Parcel is now frozen on-chain until resolved by Registrar.',
        txHash,
      });
      setDisputeModalPlotId(null);
      setDisputeReason('');
      await refreshPlotsState();
    } catch (err) {
      const msg = formatContractError(err);
      setTxNotice({ type: 'error', msg });
    } finally {
      setIsTxPending(false);
    }
  };

  const isDripped = burner && allWallets[burner.account.address.toLowerCase()]?.dripped;
  const otherWalletsList = Object.values(allWallets).filter(
    (w) => w.address.toLowerCase() !== burner?.account.address.toLowerCase()
  );
  const trimmedSellBuyer = sellBuyerAddr.trim();
  const isSelfBuyer =
    Boolean(burner && trimmedSellBuyer) &&
    trimmedSellBuyer.toLowerCase() === burner?.account.address.toLowerCase();
  const isValidBuyerAddr = /^0x[a-fA-F0-9]{40}$/.test(trimmedSellBuyer);
  const trimmedSellPrice = sellPriceMon.trim();
  let isValidSalePrice = false;
  try {
    if (trimmedSellPrice && !/[eE]/.test(trimmedSellPrice)) {
      const parsed = parseEther(trimmedSellPrice);
      isValidSalePrice = parsed > 0n && parsed <= (1n << 128n) - 1n;
    }
  } catch {
    isValidSalePrice = false;
  }

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Flat 2-Zone Trader Ledger Header */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col md:flex-row md:items-center justify-between divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
        {/* Identity Zone */}
        <div className="p-5 flex items-center gap-4 flex-1">
          <div className="w-12 h-12 rounded-xl bg-[#5c3a21] dark:bg-[#4a2e1b] border border-yellow-500/50 flex items-center justify-center text-yellow-300 font-bold text-lg font-mono shrink-0">
            {nickname.slice(0, 2).toUpperCase() || 'TR'}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {isEditingNick ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveNickname();
                      if (e.key === 'Escape') {
                        const existing = burner ? allWallets[burner.account.address.toLowerCase()] : undefined;
                        if (existing) setNickname(existing.nick);
                        setIsEditingNick(false);
                      }
                    }}
                    className="bg-slate-50 dark:bg-[#090d16] border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 font-semibold"
                    placeholder="Trader alias"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={handleSaveNickname}
                    disabled={!nickname.trim()}
                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold disabled:opacity-50"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const existing = burner ? allWallets[burner.account.address.toLowerCase()] : undefined;
                      if (existing) setNickname(existing.nick);
                      setIsEditingNick(false);
                    }}
                    className="px-2 py-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 text-xs font-medium"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white truncate">
                    {nickname || 'Trader'}
                  </h1>
                  <button
                    onClick={() => setIsEditingNick(true)}
                    className="text-xs text-blue-600 dark:text-sky-400 hover:underline font-medium"
                  >
                    Rename
                  </button>
                </div>
              )}
              <span className="text-xs text-slate-400 dark:text-slate-600">·</span>
              <span className="text-xs font-mono text-[#7c4a26] dark:text-[#d9b38c]">Burner Signer</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span className="font-mono text-xs text-slate-600 dark:text-slate-400">
                {shortAddress(burner?.account.address)}
              </span>
              <button
                onClick={() => {
                  if (burner && navigator.clipboard) {
                    navigator.clipboard.writeText(burner.account.address).then(() => {
                      setCopiedAddr(true);
                      setTimeout(() => setCopiedAddr(false), 2000);
                    }).catch(() => {});
                  }
                }}
                className="text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition"
                title="Copy full address"
                aria-label="Copy wallet address"
              >
                {copiedAddr ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>

              {profiles.length > 0 && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Switch local trader wallet"
                      value={burner?.privateKey || ''}
                      onChange={(e) => {
                        if (e.target.value) handleSwitchProfile(e.target.value as `0x${string}`);
                      }}
                      className="bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] font-mono text-slate-700 dark:text-slate-200 focus:outline-none focus:border-blue-500"
                    >
                      {profiles.map((p) => {
                        const w = allWallets[p.address.toLowerCase()];
                        const label = w?.nick || `Trader-${p.address.substring(2, 6)}`;
                        return (
                          <option key={p.privateKey} value={p.privateKey}>
                            {label} ({shortAddress(p.address)})
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      onClick={handleCreateNewProfile}
                      className="px-2 py-1 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-900/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-sky-300 rounded-lg text-[11px] font-medium transition inline-flex items-center gap-1 whitespace-nowrap"
                      title="Create a second trader burner wallet in this browser to test Buyer/Seller flows"
                    >
                      <UserPlus className="w-3 h-3 text-blue-600 dark:text-sky-400" />
                      <span>New Trader</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Balance & Portfolio Summary Zone */}
        <div className="p-5 flex items-center justify-between md:justify-end gap-6 md:min-w-[340px]">
          <div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold block">
              Native Balance
            </span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                {formatMon(balance)}
              </span>
              <span className="text-xs font-bold text-yellow-700 dark:text-yellow-400 font-mono">MON</span>
            </div>
            {!isDripped && balance === 0n && (
              <div className="flex items-center gap-1.5 text-[11px] text-yellow-700 dark:text-yellow-400 mt-1">
                <Clock className="w-3 h-3 shrink-0" />
                <span>Awaiting starter MON drip</span>
              </div>
            )}
          </div>

          <div className="text-right border-l border-slate-200 dark:border-slate-800 pl-6">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-semibold block">
              Portfolio
            </span>
            <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-1 block">
              {myPlots.length} Plot{myPlots.length === 1 ? '' : 's'}
            </span>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {incomingOffers.length} Pending Offer{incomingOffers.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>
      </div>

      {/* Transaction / Contract Guard Notice */}
      {txNotice && (
        <div
          className={`p-4 rounded-xl border flex items-start justify-between gap-3 ${
            txNotice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-700 text-red-900 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-3">
            {txNotice.type === 'success' ? (
              <Check className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : txNotice.type === 'blocked' ? (
              <AlertOctagon className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="text-sm font-semibold">{txNotice.msg}</p>
              {txNotice.txHash && (
                isRealExplorerTx(txNotice.txHash) ? (
                  <a
                    href={`${MONAD_TESTNET.blockExplorers.default.url}/tx/${txNotice.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-emerald-700 dark:text-emerald-400 underline font-mono mt-1 inline-flex items-center gap-1"
                  >
                    <span>View on MonadVision</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-1 block">
                    Simulator Tx · {shortHash(txNotice.txHash)}
                  </span>
                )
              )}
            </div>
          </div>
          <button
            onClick={() => setTxNotice(null)}
            className="text-slate-500 hover:text-slate-900 dark:hover:text-white p-1"
            aria-label="Dismiss alert"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Incoming Purchase Offers */}
      {incomingOffers.length > 0 && (
        <div className="bg-white dark:bg-[#111827] border border-yellow-300 dark:border-yellow-500/40 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-yellow-200 dark:border-yellow-500/20 bg-yellow-50/70 dark:bg-yellow-950/20 flex items-center gap-2">
            <Coins className="w-4 h-4 text-yellow-600 dark:text-yellow-400" />
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Incoming Land Purchase Offers ({incomingOffers.length})
            </h2>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {incomingOffers.map((item) => {
              const alreadyPaid = item.sale.paid;
              const hasInsufficientFunds = !alreadyPaid && balance < item.sale.price;

              return (
                <div
                  key={item.plotId}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white text-sm">
                        Plot #{item.plotId} · Survey {item.doc.surveyNo}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="text-xs font-mono font-bold text-yellow-700 dark:text-yellow-400 tabular-nums">
                        {formatMon(item.sale.price)} MON
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {alreadyPaid
                        ? 'Escrow deposit confirmed. Awaiting Registrar witness signature to finalize transfer.'
                        : 'Sale deed proposed. Deposit exact MON into contract escrow to lock purchase.'}
                    </p>
                    {hasInsufficientFunds && (
                      <p className="text-[11px] text-red-600 dark:text-red-400 font-medium mt-1 tabular-nums">
                        Insufficient MON balance ({formatMon(balance)} MON available · {formatMon(item.sale.price)} MON required).
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleInspectAgreement(item.sale.documentHash, item.plotId)}
                      className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 text-blue-700 dark:text-sky-300 border border-blue-200 dark:border-slate-700 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" />
                      <span>View Agreement</span>
                    </button>

                    <a
                      href={`#/plot/${item.plotId}`}
                      className="px-3 py-1.5 bg-[#faf6f0] dark:bg-[#1a140f] hover:bg-[#f2eadf] dark:hover:bg-[#241b13] text-[#6b4226] dark:text-[#e6b88a] border border-[#d6c2ab] dark:border-[#4a3728] rounded-lg text-xs font-medium whitespace-nowrap"
                    >
                      Inspect Plot
                    </a>

                    {!alreadyPaid ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCancelSale(item.plotId)}
                          disabled={isTxPending}
                          className="px-3 py-1.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition disabled:opacity-50 whitespace-nowrap"
                        >
                          Decline
                        </button>
                        <button
                          onClick={() => handlePayForPlot(item.plotId, item.sale.price)}
                          disabled={isTxPending || hasInsufficientFunds}
                          className="px-3.5 py-1.5 bg-yellow-400 hover:bg-yellow-300 text-slate-950 rounded-lg text-xs font-bold transition disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Coins className="w-3.5 h-3.5" />
                          <span>Pay {formatMon(item.sale.price)} MON</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleCancelSale(item.plotId)}
                        disabled={isTxPending}
                        className="px-3 py-1.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium transition disabled:opacity-50 whitespace-nowrap"
                      >
                        Cancel Escrow
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Owned Plots Section */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            My Registered Land Tokens ({myPlots.length})
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            ERC-721 title deeds anchored on Monad Testnet
          </span>
        </div>

        {myPlots.length === 0 ? (
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2.5">
            <ShieldAlert className="w-10 h-10 text-slate-400 dark:text-slate-600 mx-auto" />
            <h3 className="text-sm font-bold text-slate-700 dark:text-slate-300">No Plots Assigned Yet</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              When the Registrar station is active, new burner wallets receive 0.3 MON starter funds and an initial cadastre plot assignment.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {myPlots.map(({ doc, onChain, sale }) => {
              const isFrozen = onChain.frozen;
              const hasActiveSale = sale.active;

              return (
                <div
                  key={doc.id}
                  className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 rounded-xl p-4 space-y-3.5 flex flex-col justify-between transition"
                >
                  <NFTCard
                    plotId={doc.id}
                    surveyNo={onChain.surveyNo || doc.surveyNo}
                    village={onChain.village || doc.village}
                    areaSqm={onChain.areaSqm || doc.areaSqm}
                    owner={onChain.owner}
                    tokenURI={onChain.tokenURI}
                    compact={true}
                  />

                  <div className="text-xs border-y border-slate-100 dark:border-slate-800 py-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Status</span>
                      {isFrozen ? (
                        <span className="text-red-700 dark:text-red-400 font-semibold">Disputed · Frozen</span>
                      ) : hasActiveSale ? (
                        <span className="text-yellow-700 dark:text-yellow-400 font-semibold tabular-nums">
                          Sale Active · {formatMon(sale.price)} MON {sale.paid ? '(Paid)' : ''}
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Clear Title</span>
                      )}
                    </div>

                    {hasActiveSale && (
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[#6b4226] dark:text-[#d9b38c] font-mono truncate">
                          Buyer: {allWallets[sale.buyer.toLowerCase()]?.nick || shortAddress(sale.buyer)}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleInspectAgreement(sale.documentHash, doc.id)}
                          className="text-blue-700 dark:text-sky-400 hover:underline font-medium inline-flex items-center gap-1 shrink-0"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Agreement</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <a
                        href={`#/plot/${doc.id}`}
                        className="py-2 text-center bg-[#faf6f0] hover:bg-[#f2eadf] dark:bg-[#1a140f] dark:hover:bg-[#241b13] border border-[#d6c2ab] dark:border-[#4a3728] text-[#6b4226] dark:text-[#e6b88a] rounded-lg text-xs font-medium transition whitespace-nowrap"
                      >
                        Inspect Deed
                      </a>

                      {!hasActiveSale && !isFrozen ? (
                        <button
                          onClick={() => handleOpenSellModal(doc.id, doc.surveyNo)}
                          disabled={isTxPending}
                          className="py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold transition disabled:opacity-50 whitespace-nowrap"
                        >
                          Propose Sale
                        </button>
                      ) : hasActiveSale ? (
                        <button
                          onClick={() => handleCancelSale(doc.id)}
                          disabled={isTxPending}
                          className="py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-semibold transition disabled:opacity-50 whitespace-nowrap"
                        >
                          Cancel Sale
                        </button>
                      ) : null}
                    </div>

                    {hasActiveSale && !isFrozen && (
                      <button
                        onClick={() => handleDoubleSaleChallenge(doc.id, doc.surveyNo)}
                        disabled={isTxPending}
                        className="w-full py-2 bg-red-50 hover:bg-red-100 dark:bg-red-950/50 dark:hover:bg-red-900/50 border border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-300 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1.5"
                        title="Demonstrate smart-contract SaleActive guard"
                      >
                        <AlertOctagon className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                        <span>Double-Sale Guard Test</span>
                      </button>
                    )}

                    {!isFrozen && (
                      <button
                        onClick={() => {
                          setDisputeModalPlotId(doc.id);
                          setDisputeReason('Boundary peg encroachment by adjacent property owner.');
                        }}
                        className="w-full py-1 text-slate-500 hover:text-red-600 dark:hover:text-red-400 text-[11px] font-medium transition text-center"
                      >
                        Raise Title Dispute
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Propose Sale Modal */}
      {sellModalPlot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSellModalPlot(null);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                Propose Sale Agreement · Survey {sellModalPlot.surveyNo}
              </h3>
              <button
                onClick={() => setSellModalPlot(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1.5 font-medium">
                  Buyer Address
                </label>
                {otherWalletsList.length > 0 && (
                  <select
                    value={otherWalletsList.some((w) => w.address === sellBuyerAddr) ? sellBuyerAddr : ''}
                    onChange={(e) => {
                      if (e.target.value) setSellBuyerAddr(e.target.value);
                    }}
                    className="w-full mb-2 bg-slate-50 dark:bg-[#090d16] border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500"
                  >
                    <option value="">Select registered trader or enter custom 0x below...</option>
                    {otherWalletsList.map((w) => (
                      <option key={w.address} value={w.address}>
                        {w.nick} ({shortAddress(w.address)})
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={sellBuyerAddr}
                  onChange={(e) => setSellBuyerAddr(e.target.value)}
                  placeholder="0x... buyer wallet address"
                  className="w-full bg-slate-50 dark:bg-[#090d16] border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500"
                />
                {trimmedSellBuyer.length > 0 && !isValidBuyerAddr && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    Enter a valid 42-character EVM address starting with 0x.
                  </p>
                )}
                {isSelfBuyer && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    Buyer address cannot match your own seller address (contract BadBuyer guard).
                  </p>
                )}
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1.5 font-medium">
                  Agreed Escrow Price (MON)
                </label>
                <input
                  type="text"
                  value={sellPriceMon}
                  onChange={(e) => setSellPriceMon(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#090d16] border border-slate-300 dark:border-slate-700 rounded-lg px-3 py-2 text-slate-900 dark:text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500"
                  placeholder="0.01"
                />
                {trimmedSellPrice.length > 0 && !isValidSalePrice && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    Enter a positive decimal MON price (e.g. 0.05, max 18 decimals).
                  </p>
                )}
              </div>

              <div className="p-3.5 bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Title Conveyance Agreement
                  </span>
                  <div className="flex items-center gap-3">
                    {!customSaleDoc && (
                      <button
                        type="button"
                        onClick={() => setShowAgreementPreview((v) => !v)}
                        className="text-slate-600 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 inline-flex items-center gap-1 font-medium"
                      >
                        <Eye className="w-3 h-3" />
                        <span>{showAgreementPreview ? 'Hide Draft' : 'Preview Draft'}</span>
                      </button>
                    )}
                    <label className="text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer inline-flex items-center gap-1 font-medium">
                      <Upload className="w-3 h-3" />
                      <span>Upload Custom File</span>
                      <input
                        type="file"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file) {
                            if (file.size > 512 * 1024) {
                              setTxNotice({
                                type: 'error',
                                msg: 'Custom agreement file must be 512 KB or smaller.',
                              });
                              return;
                            }
                            const buf = await file.arrayBuffer();
                            setCustomSaleDoc({
                              name: file.name,
                              mime: file.type || 'application/octet-stream',
                              bytes: new Uint8Array(buf),
                            });
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>

                {customSaleDoc ? (
                  <div className="flex items-center justify-between text-[11px] text-emerald-700 dark:text-emerald-300 font-mono">
                    <span className="truncate">Attached: {customSaleDoc.name}</span>
                    <button
                      type="button"
                      onClick={() => setCustomSaleDoc(null)}
                      className="text-red-600 dark:text-red-400 hover:underline ml-2 shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                ) : showAgreementPreview ? (
                  <pre className="p-2.5 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded text-[11px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-40 overflow-y-auto">
                    {getDraftAgreementPreview()}
                  </pre>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono leading-relaxed">
                    Generates standardized conveyance contract, hashes with Keccak-256, and anchors digest as saleDocHash.
                  </p>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0d1322] flex justify-end gap-2">
              <button
                onClick={() => setSellModalPlot(null)}
                className="px-3.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-xs font-medium"
              >
                Cancel
              </button>
              <button
                onClick={executeProposeSale}
                disabled={isTxPending || !isValidBuyerAddr || isSelfBuyer || !isValidSalePrice}
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold transition disabled:opacity-50"
              >
                {isTxPending ? 'Signing on Monad...' : 'Sign & Propose Sale'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dispute Modal */}
      {disputeModalPlotId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDisputeModalPlotId(null);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />
                <h3 className="font-display font-bold text-sm text-slate-900 dark:text-white">
                  Raise Dispute on Plot #{disputeModalPlotId}
                </h3>
              </div>
              <button
                onClick={() => setDisputeModalPlotId(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg"
                aria-label="Close dispute modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Writes an immutable reason hash to Monad and freezes the parcel until resolved by the Registrar witness.
              </p>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1.5 font-medium">
                  Dispute Reason
                </label>
                <textarea
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  rows={3}
                  className="w-full bg-slate-50 dark:bg-[#090d16] border border-slate-300 dark:border-slate-700 rounded-lg p-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-red-500"
                  placeholder="Describe basis for boundary or title dispute..."
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0d1322] flex justify-end gap-2">
              <button
                onClick={() => setDisputeModalPlotId(null)}
                className="px-3.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-xs font-medium"
              >
                Cancel
              </button>
              <button
                onClick={executeRaiseDispute}
                disabled={isTxPending || !disputeReason.trim()}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-semibold transition disabled:opacity-50"
              >
                {isTxPending ? 'Freezing Plot...' : 'Confirm & Freeze Plot'}
              </button>
            </div>
          </div>
        </div>
      )}

      <DocumentViewerModal
        document={activeModalDoc}
        onClose={() => setActiveModalDoc(null)}
      />
    </div>
  );
};
