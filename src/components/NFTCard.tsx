import React from 'react';
import { ExternalLink, ShieldCheck, MapPin } from 'lucide-react';
import { CONTRACT_ADDRESS, MONAD_TESTNET } from '../config';
import type { NFTMetadata } from '../types';
import { shortAddress, shortHash } from '../utils/crypto';

interface NFTCardProps {
  plotId: number;
  surveyNo: string;
  village: string;
  areaSqm: number;
  owner: string;
  tokenURI?: string;
  boundaryHash?: string;
  compact?: boolean;
}

export const NFTCard: React.FC<NFTCardProps> = ({
  plotId,
  surveyNo,
  village,
  areaSqm,
  owner,
  tokenURI,
  boundaryHash,
  compact = false,
}) => {
  let metadata: NFTMetadata | null = null;
  if (tokenURI) {
    try {
      if (tokenURI.startsWith('data:application/json')) {
        const jsonStr = decodeURIComponent(tokenURI.split(',')[1]);
        metadata = JSON.parse(jsonStr);
      }
    } catch {
      // ignore malformed URI
    }
  }

  const explorerUrl = `${MONAD_TESTNET.blockExplorers.default.url}/token/${CONTRACT_ADDRESS}?a=${plotId}`;

  if (compact) {
    return (
      <div className="bg-[#faf6f0] dark:bg-[#15110d] border border-[#d6c2ab] dark:border-[#4a3728] rounded-xl p-3 flex items-center gap-3 hover:border-[#b08d6a] dark:hover:border-[#6e5038] transition">
        <div className="w-11 h-11 rounded-lg bg-[#5c3a21]/10 dark:bg-[#5c3a21]/40 border border-yellow-500/40 shrink-0 flex items-center justify-center overflow-hidden">
          {metadata?.image ? (
            <img src={metadata.image} alt={`Plot #${plotId}`} className="w-full h-full object-cover" />
          ) : (
            <span className="font-mono text-xs font-bold tabular-nums text-[#6b4226] dark:text-yellow-400">
              #{plotId}
            </span>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-900 dark:text-white text-sm truncate">
              Survey {surveyNo}
            </span>
            <span className="text-[11px] font-mono font-semibold tabular-nums text-blue-700 dark:text-sky-400 shrink-0">
              Plot #{plotId}
            </span>
          </div>
          <p className="text-xs text-[#6b4226] dark:text-[#d9b38c] truncate mt-0.5 tabular-nums">
            {village} · {areaSqm} m²
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#111827] border border-[#d6c2ab] dark:border-[#4a3728] rounded-xl overflow-hidden text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Blueprint Artwork Canvas */}
      <div className="relative aspect-square w-full bg-[#faf6f0] dark:bg-[#14100c] flex items-center justify-center border-b border-[#d6c2ab] dark:border-[#4a3728] p-3">
        {metadata?.image ? (
          <img
            src={metadata.image}
            alt={metadata.name || `Cadastre NFT #${plotId}`}
            className="w-full h-full object-contain rounded-lg"
          />
        ) : (
          <div className="w-full h-full bg-slate-100/70 dark:bg-[#0d1322] rounded-lg flex flex-col items-center justify-center p-6 text-center border border-slate-200 dark:border-slate-800">
            <ShieldCheck className="w-10 h-10 text-blue-600 dark:text-sky-400 mb-2" />
            <span className="text-sm font-semibold text-slate-900 dark:text-white">Monad Cadastre Token</span>
            <span className="text-xs text-yellow-700 dark:text-yellow-400 font-mono tabular-nums mt-1">
              Plot ID #{plotId}
            </span>
          </div>
        )}
      </div>

      {/* Token Identity & Chain Details */}
      <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h4 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                Survey {surveyNo}
              </h4>
              <span className="font-mono text-xs font-semibold text-yellow-700 dark:text-yellow-400 tabular-nums shrink-0">
                #{plotId}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[#6b4226] dark:text-[#d9b38c] mt-1 tabular-nums">
              <MapPin className="w-3.5 h-3.5 text-[#8c5832] dark:text-[#d9a97c] shrink-0" />
              <span className="truncate">
                {village} · {areaSqm} m² ({Math.round(areaSqm * 10.7639)} sq ft)
              </span>
            </div>
          </div>

          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 transition shrink-0"
            title="View Token on MonadVision"
            aria-label="View Token on MonadVision"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-200 dark:border-slate-800 text-xs">
          <div className="py-2 flex justify-between items-center">
            <span className="text-slate-500 dark:text-slate-400">Standard</span>
            <span className="font-mono text-slate-800 dark:text-slate-200">ERC-721 Land Title</span>
          </div>
          <div className="py-2 flex justify-between items-center">
            <span className="text-slate-500 dark:text-slate-400">Titleholder</span>
            <span className="font-mono text-slate-800 dark:text-slate-200">{shortAddress(owner)}</span>
          </div>
          {boundaryHash && (
            <div className="py-2 flex justify-between items-center">
              <span className="text-slate-500 dark:text-slate-400">Boundary Hash</span>
              <span className="font-mono text-[#7c4a26] dark:text-[#e6b88a]">{shortHash(boundaryHash)}</span>
            </div>
          )}
          <div className="pt-2 flex justify-between items-center">
            <span className="text-slate-500 dark:text-slate-400">Contract</span>
            <a
              href={`${MONAD_TESTNET.blockExplorers.default.url}/address/${CONTRACT_ADDRESS}`}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
            >
              <span>{shortAddress(CONTRACT_ADDRESS)}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
