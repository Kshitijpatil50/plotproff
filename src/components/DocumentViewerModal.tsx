import React, { useEffect, useState } from 'react';
import { X, CheckCircle, AlertTriangle, FileText, Download, Copy, Check } from 'lucide-react';
import type { DocumentDoc } from '../types';
import { computeDocumentHash, shortAddress, shortHash } from '../utils/crypto';

interface DocumentViewerModalProps {
  document: DocumentDoc | null;
  onClose: () => void;
}

export const DocumentViewerModal: React.FC<DocumentViewerModalProps> = ({ document, onClose }) => {
  const [copied, setCopied] = useState(false);
  const [verifyState, setVerifyState] = useState<'idle' | 'matched' | 'mismatch'>('idle');

  useEffect(() => {
    setVerifyState('idle');
    setCopied(false);
  }, [document?.hash]);

  useEffect(() => {
    if (!document) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [document, onClose]);

  const decodedText = React.useMemo(() => {
    if (!document) return '';
    if (document.text) return document.text;
    if (document.dataBase64 && (document.mime?.startsWith('text/') || document.name.toLowerCase().endsWith('.txt'))) {
      try {
        const bin = atob(document.dataBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder().decode(bytes);
      } catch {
        return '';
      }
    }
    return '';
  }, [document]);

  if (!document) return null;

  const isImage = Boolean(document.dataBase64 && document.mime?.startsWith('image/'));

  const handleCopyText = () => {
    if (decodedText && navigator.clipboard) {
      navigator.clipboard.writeText(decodedText).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }).catch(() => {});
    }
  };

  const handleVerify = () => {
    if (document.dataBase64) {
      try {
        const bin = atob(document.dataBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const computed = computeDocumentHash(bytes);
        setVerifyState(computed.toLowerCase() === document.hash.toLowerCase() ? 'matched' : 'mismatch');
      } catch {
        setVerifyState('mismatch');
      }
    } else if (document.text) {
      const computed = computeDocumentHash(document.text);
      setVerifyState(computed.toLowerCase() === document.hash.toLowerCase() ? 'matched' : 'mismatch');
    }
  };

  const handleDownload = () => {
    const a = window.document.createElement('a');
    if (document.text) {
      const blob = new Blob([document.text], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      a.href = url;
      a.download = document.name;
      window.document.body.appendChild(a);
      a.click();
      window.document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else if (document.dataBase64) {
      a.href = `data:${document.mime || 'application/octet-stream'};base64,${document.dataBase64}`;
      a.download = document.name;
      window.document.body.appendChild(a);
      a.click();
      window.document.body.removeChild(a);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-[#0d1322]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display font-bold text-slate-900 dark:text-white text-sm truncate">
                {document.name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 tabular-nums truncate">
                {document.kind.toUpperCase()} · Plot #{document.plotId} · {shortHash(document.hash)}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800 transition shrink-0"
            aria-label="Close Document Modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Document Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {decodedText ? (
            <div className="bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg p-4 font-mono text-xs text-slate-800 dark:text-slate-300 whitespace-pre-wrap leading-relaxed select-text">
              {decodedText}
            </div>
          ) : isImage ? (
            <div className="bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg p-3 flex justify-center">
              <img
                src={`data:${document.mime};base64,${document.dataBase64}`}
                alt={document.name}
                className="max-h-80 rounded object-contain"
              />
            </div>
          ) : (
            <div className="p-8 text-center bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg">
              <FileText className="w-10 h-10 text-slate-400 dark:text-slate-500 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Binary Record ({document.mime || 'application/octet-stream'})
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                Size: {(document.size / 1024).toFixed(1)} KB
              </p>
            </div>
          )}

          {/* Verification Bar */}
          <div className="bg-slate-50 dark:bg-[#090d16] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5 min-w-0">
              <span className="text-slate-500 dark:text-slate-400 block font-medium">
                On-Chain Document Digest (Keccak-256)
              </span>
              <span className="font-mono text-emerald-700 dark:text-emerald-400 break-all select-all">
                {document.hash}
              </span>
            </div>
            <button
              onClick={handleVerify}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg transition inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <CheckCircle className="w-3.5 h-3.5" />
              <span>Verify Hash</span>
            </button>
          </div>

          {verifyState === 'matched' && (
            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 rounded-lg flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300">
              <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Cryptographic match: stored document bytes equal the anchored on-chain digest.</span>
            </div>
          )}

          {verifyState === 'mismatch' && (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/80 rounded-lg flex items-center gap-2 text-xs text-red-800 dark:text-red-300">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              <span>Digest mismatch: this payload does not match the anchored on-chain document hash.</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0d1322] flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            Recorded {new Date(document.createdAt).toLocaleDateString()} · By {shortAddress(document.createdBy)}
          </div>
          <div className="flex items-center gap-2">
            {decodedText && (
              <button
                onClick={handleCopyText}
                className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-medium rounded-lg transition inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Text'}</span>
              </button>
            )}
            <button
              onClick={handleDownload}
              className="px-3 py-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 text-xs font-medium rounded-lg transition inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
