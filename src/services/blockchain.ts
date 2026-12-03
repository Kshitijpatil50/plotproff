import {
  createPublicClient,
  createWalletClient,
  http,
  fallback,
  custom,
  formatEther,
  parseEther,
  type Account,
  type PublicClient,
  type WalletClient,
  type Transport,
  decodeEventLog,
} from 'viem';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import {
  CONTRACT_ADDRESS,
  DEPLOY_BLOCK,
  MONAD_TESTNET,
  PLOTPROOF_ABI,
  CONTRACT_ERRORS,
} from '../config';
import type {
  Address,
  Hash,
  OnChainPlot,
  OnChainSale,
  DeedRecord,
  NFTMetadata,
} from '../types';
import {
  computeBoundaryHash,
  computeDeedHash,
  computeDocumentHash,
  ZERO_ADDRESS,
  ZERO_HASH,
} from '../utils/crypto';
import { getPlotDoc, saveDocument } from './db';

// Sanitize errors so private keys are never logged or displayed
export function formatContractError(err: unknown): string {
  if (!err) return 'Unknown error occurred.';
  const str = String((err as any)?.message || err);
  
  // Look for custom error names in string
  for (const [key, friendlyMsg] of Object.entries(CONTRACT_ERRORS)) {
    if (str.includes(key)) {
      return friendlyMsg;
    }
  }

  // Redact any potential 64-hex char private keys
  const sanitized = str.replace(/0x[a-fA-F0-9]{64}/g, '0x[REDACTED]');
  if (sanitized.includes('insufficient funds')) {
    return 'Insufficient MON balance in wallet for gas or payment.';
  }
  if (sanitized.includes('User rejected')) {
    return 'Transaction rejected by user.';
  }
  return sanitized.length > 180 ? `${sanitized.substring(0, 180)}...` : sanitized;
}

// Check if a real contract address is configured
export function isRealContractConfigured(): boolean {
  return (
    typeof CONTRACT_ADDRESS === 'string' &&
    CONTRACT_ADDRESS !== '0x_PLACEHOLDER' &&
    CONTRACT_ADDRESS.startsWith('0x') &&
    CONTRACT_ADDRESS.length === 42
  );
}

// Viem Public Client
export function getPublicClient(): PublicClient {
  return createPublicClient({
    chain: MONAD_TESTNET,
    transport: fallback([
      http(MONAD_TESTNET.rpcUrls.default.http[0], { timeout: 10_000 }),
      http(MONAD_TESTNET.rpcUrls.fallback.http[0], { timeout: 10_000 }),
    ]),
  }) as any as PublicClient;
}

// Transaction lock mutex - strictly ONE transaction in flight per client
let isTxLockActive = false;
export function isTransactionLockActive(): boolean {
  return isTxLockActive;
}

export async function withTransactionLock<T>(action: () => Promise<T>): Promise<T> {
  if (isTxLockActive) {
    throw new Error('A transaction is already in progress. Monad requires waiting for previous receipt.');
  }
  isTxLockActive = true;
  try {
    return await action();
  } finally {
    isTxLockActive = false;
  }
}

// ============================================================================
// BURNER WALLET MANAGEMENT (/#/me)
// ============================================================================

const BURNER_PROFILES_KEY = 'pp_wallet_profiles';

function readStoredProfiles(): `0x${string}`[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(BURNER_PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((k): k is `0x${string}` => typeof k === 'string' && k.startsWith('0x') && k.length === 66);
  } catch {
    return [];
  }
}

function saveStoredProfiles(keys: `0x${string}`[]) {
  if (typeof window === 'undefined') return;
  try {
    const unique = Array.from(new Set(keys));
    localStorage.setItem(BURNER_PROFILES_KEY, JSON.stringify(unique));
  } catch (e) {
    console.warn('LocalStorage unavailable for burner profiles:', e);
  }
}

export function getOrCreateBurnerWallet(): { account: Account; privateKey: `0x${string}` } {
  if (typeof window === 'undefined') {
    const pk = generatePrivateKey();
    return { account: privateKeyToAccount(pk), privateKey: pk };
  }

  let pk = localStorage.getItem('pp_wallet') as `0x${string}` | null;
  if (!pk || !pk.startsWith('0x') || pk.length !== 66) {
    pk = generatePrivateKey();
    try {
      localStorage.setItem('pp_wallet', pk);
    } catch (e) {
      console.warn('LocalStorage unavailable for burner wallet:', e);
    }
  }

  const profiles = readStoredProfiles();
  if (!profiles.includes(pk)) {
    saveStoredProfiles([...profiles, pk]);
  }

  return { account: privateKeyToAccount(pk), privateKey: pk };
}

export function getBurnerProfiles(): Array<{ address: Address; privateKey: `0x${string}` }> {
  const active = getOrCreateBurnerWallet();
  const keys = readStoredProfiles();
  if (!keys.includes(active.privateKey)) {
    keys.push(active.privateKey);
    saveStoredProfiles(keys);
  }
  return keys.map((k) => ({
    address: privateKeyToAccount(k).address as Address,
    privateKey: k,
  }));
}

export function switchBurnerProfile(privateKey: `0x${string}`): { account: Account; privateKey: `0x${string}` } {
  if (typeof window !== 'undefined') {
    localStorage.setItem('pp_wallet', privateKey);
    const profiles = readStoredProfiles();
    if (!profiles.includes(privateKey)) {
      saveStoredProfiles([...profiles, privateKey]);
    }
  }
  return { account: privateKeyToAccount(privateKey), privateKey };
}

export function createNewBurnerProfile(): { account: Account; privateKey: `0x${string}` } {
  const pk = generatePrivateKey();
  if (typeof window !== 'undefined') {
    localStorage.setItem('pp_wallet', pk);
    const profiles = readStoredProfiles();
    saveStoredProfiles([...profiles, pk]);
  }
  return { account: privateKeyToAccount(pk), privateKey: pk };
}

export function createWalletClientFromAccount(account: Account) {
  return createWalletClient({
    account,
    chain: MONAD_TESTNET,
    transport: fallback([
      http(MONAD_TESTNET.rpcUrls.default.http[0]),
      http(MONAD_TESTNET.rpcUrls.fallback.http[0]),
    ]),
  });
}

// ============================================================================
// MOCK SIMULATOR STORE (Active when contract is 0x_PLACEHOLDER)
// Persisted in localStorage so state survives reloads & syncs across tabs
// ============================================================================

interface MockPlotState {
  owner: Address;
  surveyNo: string;
  village: string;
  areaSqm: number;
  boundaryHash: Hash;
  frozen: boolean;
  exists: boolean;
  titleHead: Hash;
}

interface MockSaleState {
  buyer: Address;
  price: bigint;
  paid: boolean;
  active: boolean;
  documentHash: Hash;
}

interface MockChainState {
  plots: Record<number, MockPlotState>;
  sales: Record<number, MockSaleState>;
  deeds: DeedRecord[];
  deedCounter: bigint;
  balances: Record<string, string>; // lowercase address -> wei string
}

const SIMULATOR_CHAIN_KEY = 'pp_mock_chain_v1';

const chainBroadcast =
  typeof window !== 'undefined' && 'BroadcastChannel' in window
    ? new BroadcastChannel('plotproof_events')
    : null;

function createInitialMockChain(): MockChainState {
  const plots: Record<number, MockPlotState> = {};
  for (let id = 1; id <= 12; id++) {
    plots[id] = {
      owner: ZERO_ADDRESS,
      surveyNo: `101/${id}`,
      village: 'Shivajinagar',
      areaSqm: 650,
      boundaryHash: ZERO_HASH,
      frozen: false,
      exists: false,
      titleHead: ZERO_HASH,
    };
  }
  return {
    plots,
    sales: {},
    deeds: [],
    deedCounter: 1n,
    balances: {},
  };
}

let memoryChainFallback: MockChainState = createInitialMockChain();

function readMockChain(): MockChainState {
  if (typeof window === 'undefined') return memoryChainFallback;
  try {
    const raw = localStorage.getItem(SIMULATOR_CHAIN_KEY);
    if (!raw) {
      const fresh = createInitialMockChain();
      writeMockChain(fresh, false);
      return fresh;
    }
    const parsed = JSON.parse(raw);
    const sales: Record<number, MockSaleState> = {};
    for (const [k, v] of Object.entries(parsed.sales || {})) {
      const sv = v as any;
      sales[Number(k)] = {
        ...sv,
        price: BigInt(sv.price || '0'),
      };
    }
    const deeds: DeedRecord[] = (parsed.deeds || []).map((d: any) => ({
      ...d,
      deedNo: BigInt(d.deedNo || '0'),
      plotId: BigInt(d.plotId || '0'),
      price: BigInt(d.price || '0'),
      blockNumber: d.blockNumber ? BigInt(d.blockNumber) : undefined,
    }));
    return {
      plots: parsed.plots || createInitialMockChain().plots,
      sales,
      deeds,
      deedCounter: BigInt(parsed.deedCounter || '1'),
      balances: parsed.balances || {},
    };
  } catch {
    return createInitialMockChain();
  }
}

function writeMockChain(state: MockChainState, broadcastUpdate = true) {
  memoryChainFallback = state;
  if (typeof window === 'undefined') return;
  try {
    const serializedSales: Record<string, any> = {};
    for (const [k, v] of Object.entries(state.sales)) {
      serializedSales[k] = {
        ...v,
        price: v.price.toString(),
      };
    }
    const serializedDeeds = state.deeds.map((d) => ({
      ...d,
      deedNo: d.deedNo.toString(),
      plotId: d.plotId.toString(),
      price: d.price.toString(),
      blockNumber: d.blockNumber !== undefined ? d.blockNumber.toString() : undefined,
    }));
    localStorage.setItem(
      SIMULATOR_CHAIN_KEY,
      JSON.stringify({
        plots: state.plots,
        sales: serializedSales,
        deeds: serializedDeeds,
        deedCounter: state.deedCounter.toString(),
        balances: state.balances,
      })
    );
    if (broadcastUpdate) {
      window.dispatchEvent(new CustomEvent('plotproof:chain-updated'));
      chainBroadcast?.postMessage({ collectionName: 'chain' });
    }
  } catch (err) {
    console.warn('Failed to persist simulator chain state:', err);
  }
}

export function subscribeChainUpdates(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = () => callback();
  const onStorage = (e: StorageEvent) => {
    if (e.key === SIMULATOR_CHAIN_KEY) callback();
  };
  const onMessage = (e: MessageEvent) => {
    if (e.data?.collectionName === 'chain') callback();
  };

  window.addEventListener('plotproof:chain-updated', onCustom);
  window.addEventListener('storage', onStorage);
  chainBroadcast?.addEventListener('message', onMessage);

  return () => {
    window.removeEventListener('plotproof:chain-updated', onCustom);
    window.removeEventListener('storage', onStorage);
    chainBroadcast?.removeEventListener('message', onMessage);
  };
}

function escapeXml(unsafe: string): string {
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

// Generates an on-chain SVG data URI for NFT
export function generateCadastreNFTURI(plotId: number, surveyNo: string, village: string, areaSqm: number, owner: string): string {
  const safeSurvey = escapeXml(surveyNo);
  const safeVillage = escapeXml(village);
  const safeOwner = owner && owner.toLowerCase() !== ZERO_ADDRESS.toLowerCase()
    ? `${owner.slice(0, 6)}...${owner.slice(-4)}`
    : 'Unassigned';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="100%" height="100%">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0b1120" />
        <stop offset="100%" stop-color="#111827" />
      </linearGradient>
      <linearGradient id="parcel" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#10b981" stop-opacity="0.28" />
        <stop offset="100%" stop-color="#059669" stop-opacity="0.08" />
      </linearGradient>
    </defs>
    <rect width="400" height="400" fill="url(#bg)"/>
    <g stroke="#1e293b" stroke-width="1">
      <line x1="0" y1="80" x2="400" y2="80"/>
      <line x1="0" y1="160" x2="400" y2="160"/>
      <line x1="0" y1="240" x2="400" y2="240"/>
      <line x1="0" y1="320" x2="400" y2="320"/>
      <line x1="80" y1="0" x2="80" y2="400"/>
      <line x1="160" y1="0" x2="160" y2="400"/>
      <line x1="240" y1="0" x2="240" y2="400"/>
      <line x1="320" y1="0" x2="320" y2="400"/>
    </g>
    <rect x="20" y="20" width="360" height="360" fill="none" stroke="#334155" stroke-width="1.5"/>
    <path d="M 20,38 L 20,20 L 38,20 M 362,20 L 380,20 L 380,38 M 20,362 L 20,380 L 38,380 M 362,380 L 380,380 L 380,362" fill="none" stroke="#10b981" stroke-width="2"/>
    <polygon points="115,135 280,115 305,265 135,280" fill="url(#parcel)" stroke="#10b981" stroke-width="2.5"/>
    <circle cx="115" cy="135" r="4.5" fill="#ecfdf5" stroke="#10b981" stroke-width="2"/>
    <circle cx="280" cy="115" r="4.5" fill="#ecfdf5" stroke="#10b981" stroke-width="2"/>
    <circle cx="305" cy="265" r="4.5" fill="#ecfdf5" stroke="#10b981" stroke-width="2"/>
    <circle cx="135" cy="280" r="4.5" fill="#ecfdf5" stroke="#10b981" stroke-width="2"/>
    <text x="36" y="48" fill="#94a3b8" font-family="monospace" font-size="11" letter-spacing="1.5">PLOTPROOF CADASTRE · MONAD</text>
    <text x="36" y="76" fill="#f8fafc" font-family="sans-serif" font-size="22" font-weight="700">Parcel #${plotId} · ${safeSurvey}</text>
    <line x1="36" y1="306" x2="364" y2="306" stroke="#1e293b" stroke-width="1"/>
    <text x="36" y="330" fill="#cbd5e1" font-family="monospace" font-size="11">${safeVillage} · ${areaSqm} sq m</text>
    <text x="36" y="352" fill="#10b981" font-family="monospace" font-size="11">Titleholder: ${safeOwner}</text>
  </svg>`;

  const metadata: NFTMetadata = {
    name: `PlotProof Cadastre Deed #${plotId}`,
    description: `Official on-chain verified land title deed token for Survey No. ${surveyNo}, ${village} on Monad testnet.`,
    image: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    attributes: [
      { trait_type: 'Plot ID', value: plotId },
      { trait_type: 'Survey Number', value: surveyNo },
      { trait_type: 'Village', value: village },
      { trait_type: 'Area (sq m)', value: areaSqm },
      { trait_type: 'Blockchain', value: 'Monad Testnet' },
    ],
  };

  return `data:application/json;utf8,${encodeURIComponent(JSON.stringify(metadata))}`;
}

// ============================================================================
// READ ON-CHAIN / SIMULATED STATE
// ============================================================================

export async function fetchPlotState(plotId: number): Promise<OnChainPlot> {
  if (isRealContractConfigured()) {
    const client = getPublicClient();
    try {
      let owner: Address = ZERO_ADDRESS;
      let exists = false;
      try {
        owner = (await client.readContract({
          address: CONTRACT_ADDRESS,
          abi: PLOTPROOF_ABI,
          functionName: 'ownerOf',
          args: [BigInt(plotId)],
        })) as Address;
        exists = true;
      } catch {
        exists = false;
      }

      let surveyNo = '';
      let village = '';
      let areaSqm = 0;
      let boundaryHash = ZERO_HASH;
      let frozen = false;

      if (exists) {
        const info = (await client.readContract({
          address: CONTRACT_ADDRESS,
          abi: PLOTPROOF_ABI,
          functionName: 'plotInfo',
          args: [BigInt(plotId)],
        })) as [string, string, number, Hash, boolean];

        surveyNo = info[0];
        village = info[1];
        areaSqm = Number(info[2]);
        boundaryHash = info[3];
        frozen = info[4];
      }

      let titleHead = ZERO_HASH;
      try {
        titleHead = (await client.readContract({
          address: CONTRACT_ADDRESS,
          abi: PLOTPROOF_ABI,
          functionName: 'titleHead',
          args: [BigInt(plotId)],
        })) as Hash;
      } catch {}

      let tokenURI = '';
      try {
        tokenURI = (await client.readContract({
          address: CONTRACT_ADDRESS,
          abi: PLOTPROOF_ABI,
          functionName: 'tokenURI',
          args: [BigInt(plotId)],
        })) as string;
      } catch {
        tokenURI = generateCadastreNFTURI(plotId, surveyNo || `Plot ${plotId}`, village || 'Monad', areaSqm || 600, owner);
      }

      return {
        owner,
        surveyNo,
        village,
        areaSqm,
        boundaryHash,
        frozen,
        exists,
        titleHead,
        tokenURI,
      };
    } catch (err) {
      console.warn(`Contract read failed for plot ${plotId}:`, err);
      return {
        owner: ZERO_ADDRESS,
        surveyNo: `101/${plotId}`,
        village: 'Shivajinagar',
        areaSqm: 650,
        boundaryHash: ZERO_HASH,
        frozen: false,
        exists: false,
        titleHead: ZERO_HASH,
        tokenURI: generateCadastreNFTURI(plotId, `101/${plotId}`, 'Shivajinagar', 650, ZERO_ADDRESS),
      };
    }
  }

  const chain = readMockChain();
  const mock = chain.plots[plotId];
  if (!mock || !mock.exists) {
    return {
      owner: ZERO_ADDRESS,
      surveyNo: `101/${plotId}`,
      village: 'Shivajinagar',
      areaSqm: 650,
      boundaryHash: ZERO_HASH,
      frozen: false,
      exists: false,
      titleHead: ZERO_HASH,
      tokenURI: generateCadastreNFTURI(plotId, `101/${plotId}`, 'Shivajinagar', 650, ZERO_ADDRESS),
    };
  }

  return {
    ...mock,
    tokenURI: generateCadastreNFTURI(plotId, mock.surveyNo, mock.village, mock.areaSqm, mock.owner),
  };
}

export async function fetchSaleState(plotId: number): Promise<OnChainSale> {
  if (isRealContractConfigured()) {
    const client = getPublicClient();
    try {
      const s = (await client.readContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'sales',
        args: [BigInt(plotId)],
      })) as [Address, bigint, boolean, boolean, Hash];

      return {
        buyer: s[0],
        price: s[1],
        paid: s[2],
        active: s[3],
        documentHash: s[4],
      };
    } catch (err) {
      console.warn(`Contract read sales failed for plot ${plotId}:`, err);
      return {
        buyer: ZERO_ADDRESS,
        price: 0n,
        paid: false,
        active: false,
        documentHash: ZERO_HASH,
      };
    }
  }

  const chain = readMockChain();
  return (
    chain.sales[plotId] || {
      buyer: ZERO_ADDRESS,
      price: 0n,
      paid: false,
      active: false,
      documentHash: ZERO_HASH,
    }
  );
}

export async function fetchBalance(address: Address, defaultSimulatedBalance?: bigint): Promise<bigint> {
  if (isRealContractConfigured()) {
    try {
      const client = getPublicClient();
      return await client.getBalance({ address });
    } catch {
      return 0n;
    }
  }

  const chain = readMockChain();
  const key = address.toLowerCase();
  if (chain.balances[key] !== undefined) {
    return BigInt(chain.balances[key]);
  }
  if (defaultSimulatedBalance !== undefined) {
    return defaultSimulatedBalance;
  }
  return 0n;
}

export async function fetchRegistrarAddress(): Promise<Address> {
  if (isRealContractConfigured()) {
    try {
      const client = getPublicClient();
      return (await client.readContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'registrar',
      })) as Address;
    } catch {}
  }
  return '0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1';
}

// ============================================================================
// DEEDS & CHAIN OF TITLE VERIFICATION
// ============================================================================

export async function fetchDeedHistory(plotId?: number): Promise<DeedRecord[]> {
  if (isRealContractConfigured()) {
    try {
      const client = getPublicClient();
      const logs = await client.getLogs({
        address: CONTRACT_ADDRESS,
        event: PLOTPROOF_ABI.find((x) => x.type === 'event' && x.name === 'DeedRecorded') as any,
        fromBlock: DEPLOY_BLOCK,
        args: plotId ? { plotId: BigInt(plotId) } : undefined,
      });

      const records: DeedRecord[] = [];
      const seen = new Set<string>();
      const blockTsCache = new Map<bigint, number>();

      for (const log of logs as any[]) {
        const key = `${log.transactionHash}_${log.args.deedNo}`;
        if (seen.has(key)) continue;
        seen.add(key);

        let timestamp: number | undefined;
        if (log.blockNumber !== undefined && log.blockNumber !== null) {
          if (blockTsCache.has(log.blockNumber)) {
            timestamp = blockTsCache.get(log.blockNumber);
          } else {
            try {
              const blk = await client.getBlock({ blockNumber: log.blockNumber });
              timestamp = Number(blk.timestamp) * 1000;
              blockTsCache.set(log.blockNumber, timestamp);
            } catch {
              timestamp = undefined;
            }
          }
        }

        records.push({
          deedNo: log.args.deedNo!,
          plotId: log.args.plotId!,
          from: log.args.from!,
          to: log.args.to!,
          price: log.args.price!,
          documentHash: log.args.documentHash!,
          prevDeedHash: log.args.prevDeedHash!,
          deedHash: log.args.deedHash!,
          blockNumber: log.blockNumber,
          transactionHash: log.transactionHash,
          timestamp,
        });
      }

      return records.sort((a, b) => Number(a.deedNo - b.deedNo));
    } catch (err) {
      console.warn('getLogs DeedRecorded failed:', err);
      return [];
    }
  }

  const chain = readMockChain();
  const filtered = plotId
    ? chain.deeds.filter((d) => Number(d.plotId) === plotId)
    : chain.deeds;
  return [...filtered].sort((a, b) => Number(a.deedNo - b.deedNo));
}

/**
 * Verifies chain-of-title integrity:
 * 1. Checks that first deed's prevDeedHash == ZERO_HASH
 * 2. Recomputes each deedHash via computeDeedHash
 * 3. Checks that each deed's prevDeedHash == previous deed's deedHash
 * 4. Checks that the last deedHash == onChainTitleHead
 */
export function verifyChainOfTitle(
  plotId: number,
  deeds: DeedRecord[],
  onChainTitleHead?: Hash
): { intact: boolean; brokenAtDeed?: bigint; count: number; error?: string } {
  if (!deeds || deeds.length === 0) {
    return { intact: false, count: 0, error: 'No title deeds recorded yet.' };
  }

  for (let i = 0; i < deeds.length; i++) {
    const deed = deeds[i];

    if (i === 0) {
      if (deed.prevDeedHash.toLowerCase() !== ZERO_HASH.toLowerCase()) {
        return {
          intact: false,
          brokenAtDeed: deed.deedNo,
          count: deeds.length,
          error: `Initial deed #${deed.deedNo} for Plot #${plotId} does not originate from root zero hash.`,
        };
      }
    } else {
      const prev = deeds[i - 1];
      if (deed.prevDeedHash.toLowerCase() !== prev.deedHash.toLowerCase()) {
        return {
          intact: false,
          brokenAtDeed: deed.deedNo,
          count: deeds.length,
          error: `Chain broken at Deed ${deed.deedNo}: previous deed hash mismatch.`,
        };
      }
    }

    const expectedHash = computeDeedHash(
      deed.deedNo,
      deed.plotId,
      deed.from,
      deed.to,
      deed.price,
      deed.documentHash,
      deed.prevDeedHash
    );

    if (expectedHash.toLowerCase() !== deed.deedHash.toLowerCase()) {
      return {
        intact: false,
        brokenAtDeed: deed.deedNo,
        count: deeds.length,
        error: `Deed #${deed.deedNo} payload tampered: hash calculation does not match consensus record.`,
      };
    }
  }

  if (onChainTitleHead && onChainTitleHead !== ZERO_HASH) {
    const lastDeed = deeds[deeds.length - 1];
    if (lastDeed.deedHash.toLowerCase() !== onChainTitleHead.toLowerCase()) {
      return {
        intact: false,
        brokenAtDeed: lastDeed.deedNo,
        count: deeds.length,
        error: `Latest recorded deed does not match the active on-chain title head pointer.`,
      };
    }
  }

  return { intact: true, count: deeds.length };
}

/**
 * Verifies that the polygon stored in Firestore matches on-chain boundaryHash
 */
export async function verifyBoundary(plotId: number): Promise<{
  valid: boolean;
  registered: boolean;
  computedHash: Hash | null;
  onChainHash: Hash | null;
  reason?: string;
}> {
  const plotDoc = await getPlotDoc(plotId);
  if (!plotDoc || !plotDoc.polygon || plotDoc.polygon.length < 3) {
    return {
      valid: false,
      registered: false,
      computedHash: null,
      onChainHash: null,
      reason: 'No valid cadastral polygon coordinates found in registry.',
    };
  }

  const computedHash = computeBoundaryHash(plotDoc.polygon);
  const onChain = await fetchPlotState(plotId);

  if (!onChain.exists || onChain.boundaryHash === ZERO_HASH) {
    return {
      valid: false,
      registered: false,
      computedHash,
      onChainHash: onChain.boundaryHash,
      reason: 'Plot is pending initial on-chain notarization.',
    };
  }

  const matches = computedHash.toLowerCase() === onChain.boundaryHash.toLowerCase();
  return {
    valid: matches,
    registered: true,
    computedHash,
    onChainHash: onChain.boundaryHash,
    reason: matches
      ? 'Boundary matches the on-chain cryptographic record'
      : 'WARNING: map polygon coordinates do not match the on-chain hash!',
  };
}

// ============================================================================
// MUTATIVE CONTRACT CALLS WITH STRICT SEQUENTIAL RECEIPT CONFIRMATION
// ============================================================================

export async function sendNativeDrip(
  registrarPrivateKey: `0x${string}`,
  toAddress: Address,
  amountEther: string = '0.3'
): Promise<Hash> {
  return withTransactionLock(async () => {
    const account = privateKeyToAccount(registrarPrivateKey);
    const client = createWalletClientFromAccount(account);
    const publicClient = getPublicClient();

    if (isRealContractConfigured()) {
      const hash = await client.sendTransaction({
        to: toAddress,
        value: parseEther(amountEther),
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('Drip transaction reverted on-chain.');
      }
      return hash;
    }

    await new Promise((r) => setTimeout(r, 450));
    const chain = readMockChain();
    const amountWei = parseEther(amountEther);
    const regKey = account.address.toLowerCase();
    const targetKey = toAddress.toLowerCase();

    const regBal = chain.balances[regKey] !== undefined ? BigInt(chain.balances[regKey]) : parseEther('100');
    if (regBal < amountWei) {
      throw new Error('insufficient funds');
    }
    const targetBal = chain.balances[targetKey] !== undefined ? BigInt(chain.balances[targetKey]) : 0n;

    chain.balances[regKey] = (regBal - amountWei).toString();
    chain.balances[targetKey] = (targetBal + amountWei).toString();
    writeMockChain(chain);

    return `0xdrip_${Date.now().toString(16)}` as Hash;
  });
}

export async function callRegisterPlot(
  registrarPrivateKey: `0x${string}`,
  params: {
    plotId: number;
    owner: Address;
    surveyNo: string;
    village: string;
    areaSqm: number;
    boundaryHash: Hash;
    titleDocHash: Hash;
  }
): Promise<Hash> {
  return withTransactionLock(async () => {
    const account = privateKeyToAccount(registrarPrivateKey);
    const client = createWalletClientFromAccount(account);
    const publicClient = getPublicClient();

    if (isRealContractConfigured()) {
      const hash = await client.writeContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'registerPlot',
        args: [
          BigInt(params.plotId),
          params.owner,
          params.surveyNo,
          params.village,
          params.areaSqm,
          params.boundaryHash,
          params.titleDocHash,
        ],
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('Registration transaction reverted.');
      }
      return hash;
    }

    await new Promise((r) => setTimeout(r, 500));
    const chain = readMockChain();
    if (chain.plots[params.plotId]?.exists) {
      throw new Error('PlotExists');
    }

    const deedNo = chain.deedCounter++;
    const prevDeedHash = ZERO_HASH;
    const deedHash = computeDeedHash(
      deedNo,
      BigInt(params.plotId),
      ZERO_ADDRESS,
      params.owner,
      0n,
      params.titleDocHash,
      prevDeedHash
    );
    const txHash = `0xreg_${Date.now().toString(16)}` as Hash;

    chain.plots[params.plotId] = {
      owner: params.owner,
      surveyNo: params.surveyNo,
      village: params.village,
      areaSqm: params.areaSqm,
      boundaryHash: params.boundaryHash,
      frozen: false,
      exists: true,
      titleHead: deedHash,
    };

    chain.deeds.push({
      deedNo,
      plotId: BigInt(params.plotId),
      from: ZERO_ADDRESS,
      to: params.owner,
      price: 0n,
      documentHash: params.titleDocHash,
      prevDeedHash,
      deedHash,
      transactionHash: txHash,
      timestamp: Date.now(),
    });

    writeMockChain(chain);
    return txHash;
  });
}

export async function callProposeSale(
  sellerPrivateKey: `0x${string}`,
  params: {
    plotId: number;
    buyer: Address;
    price: bigint;
    saleDocHash: Hash;
  }
): Promise<Hash> {
  return withTransactionLock(async () => {
    const account = privateKeyToAccount(sellerPrivateKey);
    const client = createWalletClientFromAccount(account);
    const publicClient = getPublicClient();

    if (isRealContractConfigured()) {
      const hash = await client.writeContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'proposeSale',
        args: [
          BigInt(params.plotId),
          params.buyer,
          params.price,
          params.saleDocHash,
        ],
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('Sale proposal reverted.');
      }
      return hash;
    }

    await new Promise((r) => setTimeout(r, 450));
    const chain = readMockChain();
    const plot = chain.plots[params.plotId];

    if (!plot || !plot.exists) {
      throw new Error('NoPlot');
    }
    if (plot.owner.toLowerCase() !== account.address.toLowerCase()) {
      throw new Error('NotOwner');
    }
    if (plot.frozen) {
      throw new Error('Frozen');
    }

    const currentSale = chain.sales[params.plotId];
    if (currentSale && currentSale.active) {
      throw new Error('SaleActive');
    }
    if (
      !params.buyer ||
      params.buyer.toLowerCase() === ZERO_ADDRESS.toLowerCase() ||
      params.buyer.toLowerCase() === plot.owner.toLowerCase()
    ) {
      throw new Error('BadBuyer');
    }
    if (!params.saleDocHash || params.saleDocHash === ZERO_HASH) {
      throw new Error('NoDocument');
    }

    chain.sales[params.plotId] = {
      buyer: params.buyer,
      price: params.price,
      paid: false,
      active: true,
      documentHash: params.saleDocHash,
    };

    writeMockChain(chain);
    return `0xsale_${Date.now().toString(16)}` as Hash;
  });
}

export async function callPayForPlot(
  buyerPrivateKey: `0x${string}`,
  params: {
    plotId: number;
    price: bigint;
  }
): Promise<Hash> {
  return withTransactionLock(async () => {
    const account = privateKeyToAccount(buyerPrivateKey);
    const client = createWalletClientFromAccount(account);
    const publicClient = getPublicClient();

    if (isRealContractConfigured()) {
      const hash = await client.writeContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'payForPlot',
        args: [BigInt(params.plotId)],
        value: params.price,
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('Escrow payment reverted.');
      }
      return hash;
    }

    await new Promise((r) => setTimeout(r, 450));
    const chain = readMockChain();
    const plot = chain.plots[params.plotId];
    const sale = chain.sales[params.plotId];

    if (!plot || !plot.exists) throw new Error('NoPlot');
    if (plot.frozen) throw new Error('Frozen');
    if (!sale || !sale.active) throw new Error('NoSale');
    if (sale.buyer.toLowerCase() !== account.address.toLowerCase()) throw new Error('NotBuyer');
    if (sale.paid) throw new Error('AlreadyPaid');
    if (params.price !== sale.price) throw new Error('WrongAmount');

    const buyerKey = account.address.toLowerCase();
    const buyerBal = chain.balances[buyerKey] !== undefined ? BigInt(chain.balances[buyerKey]) : 0n;
    if (buyerBal < params.price) {
      throw new Error('insufficient funds');
    }

    chain.balances[buyerKey] = (buyerBal - params.price).toString();
    sale.paid = true;
    writeMockChain(chain);

    return `0xpay_${Date.now().toString(16)}` as Hash;
  });
}

export async function callApproveSale(
  registrarPrivateKey: `0x${string}`,
  plotId: number
): Promise<Hash> {
  return withTransactionLock(async () => {
    const account = privateKeyToAccount(registrarPrivateKey);
    const client = createWalletClientFromAccount(account);
    const publicClient = getPublicClient();

    if (isRealContractConfigured()) {
      const hash = await client.writeContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'approveSale',
        args: [BigInt(plotId)],
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('Sale approval reverted.');
      }
      return hash;
    }

    await new Promise((r) => setTimeout(r, 500));
    const chain = readMockChain();
    const sale = chain.sales[plotId];
    const plot = chain.plots[plotId];

    if (!plot || !plot.exists) throw new Error('NoPlot');
    if (plot.frozen) throw new Error('Frozen');
    if (!sale || !sale.active) throw new Error('NoSale');
    if (!sale.paid) throw new Error('NotReady');

    const deedNo = chain.deedCounter++;
    const prevDeedHash = plot.titleHead;
    const deedHash = computeDeedHash(
      deedNo,
      BigInt(plotId),
      plot.owner,
      sale.buyer,
      sale.price,
      sale.documentHash,
      prevDeedHash
    );
    const txHash = `0xdeed_${Date.now().toString(16)}` as Hash;

    // Disburse escrow funds to seller
    const sellerKey = plot.owner.toLowerCase();
    const sellerBal = chain.balances[sellerKey] !== undefined ? BigInt(chain.balances[sellerKey]) : 0n;
    chain.balances[sellerKey] = (sellerBal + sale.price).toString();

    chain.deeds.push({
      deedNo,
      plotId: BigInt(plotId),
      from: plot.owner,
      to: sale.buyer,
      price: sale.price,
      documentHash: sale.documentHash,
      prevDeedHash,
      deedHash,
      transactionHash: txHash,
      timestamp: Date.now(),
    });

    plot.owner = sale.buyer;
    plot.titleHead = deedHash;
    chain.sales[plotId] = {
      buyer: ZERO_ADDRESS,
      price: 0n,
      paid: false,
      active: false,
      documentHash: ZERO_HASH,
    };

    writeMockChain(chain);
    return txHash;
  });
}

export async function callCancelSale(
  partyPrivateKey: `0x${string}`,
  plotId: number
): Promise<Hash> {
  return withTransactionLock(async () => {
    const account = privateKeyToAccount(partyPrivateKey);
    const client = createWalletClientFromAccount(account);
    const publicClient = getPublicClient();

    if (isRealContractConfigured()) {
      const hash = await client.writeContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'cancelSale',
        args: [BigInt(plotId)],
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('Sale cancellation reverted.');
      }
      return hash;
    }

    await new Promise((r) => setTimeout(r, 450));
    const chain = readMockChain();
    const plot = chain.plots[plotId];
    const sale = chain.sales[plotId];

    if (!plot || !plot.exists) throw new Error('NoPlot');
    if (plot.frozen) throw new Error('Frozen');
    if (!sale || !sale.active) throw new Error('NoSale');

    const caller = account.address.toLowerCase();
    if (caller !== plot.owner.toLowerCase() && caller !== sale.buyer.toLowerCase()) {
      throw new Error('NotParty');
    }

    if (sale.paid && sale.price > 0n) {
      const buyerKey = sale.buyer.toLowerCase();
      const buyerBal = chain.balances[buyerKey] !== undefined ? BigInt(chain.balances[buyerKey]) : 0n;
      chain.balances[buyerKey] = (buyerBal + sale.price).toString();
    }

    chain.sales[plotId] = {
      buyer: ZERO_ADDRESS,
      price: 0n,
      paid: false,
      active: false,
      documentHash: ZERO_HASH,
    };
    writeMockChain(chain);

    return `0xcancel_${Date.now().toString(16)}` as Hash;
  });
}

export async function callRaiseDispute(
  callerPrivateKey: `0x${string}`,
  plotId: number,
  reasonHash: Hash
): Promise<Hash> {
  return withTransactionLock(async () => {
    const account = privateKeyToAccount(callerPrivateKey);
    const client = createWalletClientFromAccount(account);
    const publicClient = getPublicClient();

    if (isRealContractConfigured()) {
      const hash = await client.writeContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'raiseDispute',
        args: [BigInt(plotId), reasonHash],
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('Raise dispute transaction reverted.');
      }
      return hash;
    }

    await new Promise((r) => setTimeout(r, 450));
    const chain = readMockChain();
    const plot = chain.plots[plotId];
    if (!plot || !plot.exists) throw new Error('NoPlot');
    if (plot.frozen) throw new Error('Frozen');

    plot.frozen = true;
    writeMockChain(chain);

    return `0xdisp_${Date.now().toString(16)}` as Hash;
  });
}

export async function callResolveDispute(
  registrarPrivateKey: `0x${string}`,
  plotId: number,
  cancelPendingSale: boolean
): Promise<Hash> {
  return withTransactionLock(async () => {
    const account = privateKeyToAccount(registrarPrivateKey);
    const client = createWalletClientFromAccount(account);
    const publicClient = getPublicClient();

    if (isRealContractConfigured()) {
      const hash = await client.writeContract({
        address: CONTRACT_ADDRESS,
        abi: PLOTPROOF_ABI,
        functionName: 'resolveDispute',
        args: [BigInt(plotId), cancelPendingSale],
      });

      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') {
        throw new Error('Resolve dispute transaction reverted.');
      }
      return hash;
    }

    await new Promise((r) => setTimeout(r, 450));
    const chain = readMockChain();
    const plot = chain.plots[plotId];
    if (!plot || !plot.exists) throw new Error('NoPlot');
    if (!plot.frozen) throw new Error('NotFrozen');

    plot.frozen = false;
    const sale = chain.sales[plotId];
    if (cancelPendingSale && sale && sale.active) {
      if (sale.paid && sale.price > 0n) {
        const buyerKey = sale.buyer.toLowerCase();
        const buyerBal = chain.balances[buyerKey] !== undefined ? BigInt(chain.balances[buyerKey]) : 0n;
        chain.balances[buyerKey] = (buyerBal + sale.price).toString();
      }
      chain.sales[plotId] = {
        buyer: ZERO_ADDRESS,
        price: 0n,
        paid: false,
        active: false,
        documentHash: ZERO_HASH,
      };
    }

    writeMockChain(chain);
    return `0xres_${Date.now().toString(16)}` as Hash;
  });
}
