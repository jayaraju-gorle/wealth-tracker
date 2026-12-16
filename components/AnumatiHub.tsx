import React, { useState, useMemo } from 'react';
import {
  ShieldCheck,
  RefreshCw,
  Plus,
  Upload,
  Settings,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  XCircle,
  Building2,
  FileSpreadsheet,
  Server,
  Loader2,
  AlertCircle,
  Sparkles,
  ArrowRight,
  Clock,
  KeyRound,
  Code2,
} from 'lucide-react';
import { AABackendConfig, AAConsentRecord, AppState } from '../types';
import { GlassCard } from './ui/GlassCard';
import { formatCurrency } from '../utils';
import { ANUMATI_ASSET_PILLARS, formatFITypeLabel } from '../services/anumati/rebitCatalog';
import {
  fetchLiveConsentAndFI,
  fetchSandboxFIBundle,
  getLocalAABackendToken,
  revokeLiveAnumatiConsent,
  setLocalAABackendToken,
  testLiveBackendHealth,
} from '../services/anumati/anumatiService';
import {
  parseRebitFIBundleToAssets,
  reconcileAggregatedAssets,
} from '../services/anumati/rebitParser';
import {
  parseStatementImport,
  SAMPLE_CAS_JSON,
  SAMPLE_ZERODHA_CSV,
  StatementImportPreview,
} from '../services/anumati/statementImporter';
import { AnumatiConsentModal } from './AnumatiConsentModal';

interface Props {
  data: AppState;
  onUpdate: (updates: Partial<AppState>) => void;
  onOpenPortfolio: () => void;
}

const formatRelativeTime = (ts?: number): string => {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

export const AnumatiHub: React.FC<Props> = ({ data, onUpdate, onOpenPortfolio }) => {
  const [subTab, setSubTab] = useState<'overview' | 'import' | 'backend'>('overview');
  const [modalOpen, setModalOpen] = useState(false);
  const [modalPillarIds, setModalPillarIds] = useState<string[] | undefined>(undefined);
  const [syncingConsentId, setSyncingConsentId] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Real Statement Import state
  const [rawImportText, setRawImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importPreview, setImportPreview] = useState<StatementImportPreview | null>(null);

  // Backend Settings state
  const currentConfig: AABackendConfig = data.aaConfig || { mode: 'SANDBOX' };
  const [backendMode, setBackendMode] = useState<'SANDBOX' | 'LIVE_BACKEND'>(currentConfig.mode);
  const [backendUrl, setBackendUrl] = useState(currentConfig.backendBaseUrl || '');
  const [fiuId, setFiuId] = useState(currentConfig.fiuId || 'wealth-tracker-fiu');
  const [localToken, setLocalToken] = useState(() => getLocalAABackendToken());
  const [healthStatus, setHealthStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingHealth, setTestingHealth] = useState(false);

  const consents = data.aaConsents || [];
  const activeConsents = consents.filter(c => c.status === 'ACTIVE');

  const aggregatedAssets = useMemo(
    () => data.assets.filter(a => a.aggregation && a.aggregation.source !== 'MANUAL'),
    [data.assets]
  );

  const totalAssets = useMemo(() => data.assets.reduce((s, a) => s + a.value, 0), [data.assets]);
  const totalAggregated = useMemo(() => aggregatedAssets.reduce((s, a) => s + a.value, 0), [aggregatedAssets]);
  const aggregatedPct = totalAssets > 0 ? Math.round((totalAggregated / totalAssets) * 100) : 0;

  const latestSyncedAt = useMemo(() => {
    const times = [
      ...consents.map(c => c.lastFetchedAt || 0),
      ...aggregatedAssets.map(a => a.aggregation?.lastSyncedAt || 0),
    ];
    const max = Math.max(0, ...times);
    return max > 0 ? max : undefined;
  }, [consents, aggregatedAssets]);

  const connectedBrokers = useMemo(() => {
    const set = new Set<string>();
    aggregatedAssets.forEach(a => {
      if (a.aggregation?.brokerName) set.add(a.aggregation.brokerName);
      else if (a.aggregation?.fipName) set.add(a.aggregation.fipName);
    });
    return Array.from(set);
  }, [aggregatedAssets]);

  const openConnectModal = (pillarIds?: string[]) => {
    setModalPillarIds(pillarIds);
    setModalOpen(true);
  };

  const syncSingleConsent = async (consent: AAConsentRecord) => {
    if (consent.status !== 'ACTIVE') return;
    setSyncingConsentId(consent.id);
    setBannerMsg(null);
    try {
      const bundle =
        consent.mode === 'LIVE_BACKEND'
          ? (await fetchLiveConsentAndFI(currentConfig, consent.id)).fiBundle
          : await fetchSandboxFIBundle(consent.id, consent.linkedAccounts, true);

      const incoming = parseRebitFIBundleToAssets(bundle, 'ANUMATI_AA');
      const reconciled = reconcileAggregatedAssets(data.assets, incoming);
      const now = Date.now();

      onUpdate({
        assets: reconciled.mergedAssets,
        aaConsents: consents.map(c =>
          c.id === consent.id
            ? {
                ...c,
                lastFetchedAt: now,
                syncedAssetCount: incoming.length,
                linkedAccounts: c.linkedAccounts.map(la => ({ ...la, lastSyncedAt: now })),
              }
            : c
        ),
      });

      setBannerMsg({
        type: 'success',
        text: `Synced ${consent.aaHandle}: ${reconciled.addedCount} added, ${reconciled.updatedCount} updated (${formatCurrency(reconciled.totalImportedValue)}).`,
      });
    } catch (e: any) {
      setBannerMsg({ type: 'error', text: e?.message || 'Sync failed for consent.' });
    } finally {
      setSyncingConsentId(null);
    }
  };

  const syncAllActiveConsents = async () => {
    if (activeConsents.length === 0) return;
    setSyncingAll(true);
    setBannerMsg(null);
    try {
      let rollingAssets = [...data.assets];
      const now = Date.now();
      let totalAdded = 0;
      let totalUpdated = 0;
      const updatedConsents = [...consents];

      for (const consent of activeConsents) {
        const bundle =
          consent.mode === 'LIVE_BACKEND'
            ? (await fetchLiveConsentAndFI(currentConfig, consent.id)).fiBundle
            : await fetchSandboxFIBundle(consent.id, consent.linkedAccounts, true);

        const incoming = parseRebitFIBundleToAssets(bundle, 'ANUMATI_AA');
        const res = reconcileAggregatedAssets(rollingAssets, incoming);
        rollingAssets = res.mergedAssets;
        totalAdded += res.addedCount;
        totalUpdated += res.updatedCount;

        const idx = updatedConsents.findIndex(c => c.id === consent.id);
        if (idx >= 0) {
          updatedConsents[idx] = {
            ...updatedConsents[idx],
            lastFetchedAt: now,
            syncedAssetCount: incoming.length,
          };
        }
      }

      onUpdate({ assets: rollingAssets, aaConsents: updatedConsents });
      setBannerMsg({
        type: 'success',
        text: `Refreshed ${activeConsents.length} active Anumati consent${activeConsents.length > 1 ? 's' : ''}: ${totalAdded} added, ${totalUpdated} updated.`,
      });
    } catch (e: any) {
      setBannerMsg({ type: 'error', text: e?.message || 'Sync all failed.' });
    } finally {
      setSyncingAll(false);
    }
  };

  const togglePauseConsent = (consent: AAConsentRecord) => {
    const nextStatus = consent.status === 'PAUSED' ? 'ACTIVE' : 'PAUSED';
    onUpdate({
      aaConsents: consents.map(c => (c.id === consent.id ? { ...c, status: nextStatus } : c)),
    });
  };

  const revokeConsent = async (consent: AAConsentRecord, removeSyncedAssets: boolean) => {
    if (consent.mode === 'LIVE_BACKEND') {
      await revokeLiveAnumatiConsent(currentConfig, consent.id);
    }
    const nextConsents = consents.map(c =>
      c.id === consent.id ? { ...c, status: 'REVOKED' as const } : c
    );
    const nextAssets = removeSyncedAssets
      ? data.assets.filter(a => a.aggregation?.consentId !== consent.id)
      : data.assets;

    onUpdate({ aaConsents: nextConsents, assets: nextAssets });
    setBannerMsg({
      type: 'success',
      text: removeSyncedAssets
        ? `Revoked consent ${consent.consentHandle} and removed its synced holdings.`
        : `Revoked consent ${consent.consentHandle}. Previously synced holdings were kept in your portfolio.`,
    });
  };

  // Real CAS / CSV Import Handlers
  const handleFileUpload = (file: File) => {
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      setRawImportText(text);
      setImportPreview(parseStatementImport(text, file.name));
    };
    reader.readAsText(file);
  };

  const handleAnalyzePasted = (text: string, fname = importFileName) => {
    setRawImportText(text);
    setImportFileName(fname);
    if (!text.trim()) {
      setImportPreview(null);
      return;
    }
    setImportPreview(parseStatementImport(text, fname));
  };

  const handleCommitImport = () => {
    if (!importPreview || importPreview.assets.length === 0) return;
    const reconciled = reconcileAggregatedAssets(data.assets, importPreview.assets);
    onUpdate({ assets: reconciled.mergedAssets });
    setBannerMsg({
      type: 'success',
      text: `Imported ${importPreview.formatLabel}: ${reconciled.addedCount} added, ${reconciled.updatedCount} updated (${formatCurrency(reconciled.totalImportedValue)}).`,
    });
    setRawImportText('');
    setImportFileName('');
    setImportPreview(null);
    setSubTab('overview');
  };

  // Backend config save & test
  const handleSaveBackendConfig = () => {
    setLocalAABackendToken(localToken);
    onUpdate({
      aaConfig: {
        mode: backendMode,
        backendBaseUrl: backendUrl.trim(),
        fiuId: fiuId.trim() || 'wealth-tracker-fiu',
        redirectUrl: window.location.href,
      },
    });
    setBannerMsg({
      type: 'success',
      text: `Saved Anumati AA configuration (${backendMode === 'LIVE_BACKEND' ? 'Live FIU Backend' : 'Sandbox Simulator'}).`,
    });
  };

  const handleTestBackend = async () => {
    setTestingHealth(true);
    setHealthStatus(null);
    setLocalAABackendToken(localToken);
    const res = await testLiveBackendHealth({
      mode: 'LIVE_BACKEND',
      backendBaseUrl: backendUrl.trim(),
      fiuId: fiuId.trim(),
    });
    setHealthStatus({ ok: res.ok, message: res.message });
    setTestingHealth(false);
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-teal-950/70 via-indigo-950/60 to-slate-900/90 border border-teal-500/25 p-6 shadow-xl">
        <div className="absolute -top-16 -right-16 w-56 h-56 rounded-full bg-teal-500/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-teal-500/20 text-teal-300 border border-teal-400/30">
                <ShieldCheck className="w-3.5 h-3.5" /> Anumati Account Aggregator (ReBIT 2.0)
              </span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-medium border ${
                  currentConfig.mode === 'LIVE_BACKEND' && currentConfig.backendBaseUrl
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                }`}
              >
                {currentConfig.mode === 'LIVE_BACKEND' && currentConfig.backendBaseUrl
                  ? 'Live FIU Backend'
                  : 'Sandbox + Real CAS/CSV Import'}
              </span>
            </div>
            <h2 className="text-2xl font-bold text-white tracking-tight">
              Aggregate All Your Indian Assets in One Place
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Connect your CDSL &amp; NSDL demats, CAMS/KFintech mutual funds, bank accounts, FDs, NPS, SGBs &amp; insurance via Anumati consent flows — or import real Zerodha/Groww/CAS statements directly.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => openConnectModal()}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-teal-500 to-indigo-600 hover:from-teal-400 hover:to-indigo-500 text-white text-sm font-semibold shadow-lg shadow-teal-500/20 transition-all active:scale-[0.98]"
            >
              <Plus className="w-4 h-4" /> Connect via Anumati
            </button>
            {activeConsents.length > 0 && (
              <button
                type="button"
                onClick={syncAllActiveConsents}
                disabled={syncingAll}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-medium transition-all"
              >
                <RefreshCw className={`w-4 h-4 ${syncingAll ? 'animate-spin' : ''}`} />
                Sync All
              </button>
            )}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="relative grid grid-cols-2 md:grid-cols-4 gap-3 mt-6 pt-5 border-t border-white/10">
          <div className="bg-black/25 rounded-xl p-3 border border-white/5">
            <div className="text-[11px] text-slate-400">Auto-Aggregated Wealth</div>
            <div className="text-lg font-bold font-mono text-emerald-400 mt-0.5">
              {formatCurrency(totalAggregated)}
            </div>
            <div className="text-[10px] text-slate-500">{aggregatedPct}% of total assets</div>
          </div>
          <div className="bg-black/25 rounded-xl p-3 border border-white/5">
            <div className="text-[11px] text-slate-400">Synced Holdings</div>
            <div className="text-lg font-bold text-white mt-0.5">{aggregatedAssets.length}</div>
            <div className="text-[10px] text-slate-500">
              {connectedBrokers.length > 0 ? connectedBrokers.slice(0, 3).join(', ') : 'None linked yet'}
            </div>
          </div>
          <div className="bg-black/25 rounded-xl p-3 border border-white/5">
            <div className="text-[11px] text-slate-400">Active Consents</div>
            <div className="text-lg font-bold text-teal-300 mt-0.5">{activeConsents.length}</div>
            <div className="text-[10px] text-slate-500">{consents.length} total consent{consents.length !== 1 ? 's' : ''}</div>
          </div>
          <div className="bg-black/25 rounded-xl p-3 border border-white/5">
            <div className="text-[11px] text-slate-400">Last Synced</div>
            <div className="text-lg font-bold text-white mt-0.5 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-indigo-400" />
              {formatRelativeTime(latestSyncedAt)}
            </div>
            <button
              type="button"
              onClick={onOpenPortfolio}
              className="text-[10px] text-indigo-300 hover:text-white inline-flex items-center gap-0.5 mt-0.5"
            >
              View in Portfolio <ArrowRight className="w-2.5 h-2.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {bannerMsg && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs ${
            bannerMsg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {bannerMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span>{bannerMsg.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-slate-400 hover:text-white text-[11px]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-2 bg-white/[0.04] p-1.5 rounded-xl border border-white/10 w-fit flex-wrap">
        {[
          { id: 'overview' as const, label: 'Connected Assets & Consents', icon: ShieldCheck },
          { id: 'import' as const, label: 'Real CAS / Broker CSV Import', icon: Upload },
          { id: 'backend' as const, label: 'FIU / Setu Backend Settings', icon: Settings },
        ].map(tab => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all ${
                active
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: ASSET PILLARS + ACTIVE CONSENTS */}
      {subTab === 'overview' && (
        <div className="space-y-6">
          {/* 6-Pillar INDmoney-style Asset Coverage Grid */}
          <GlassCard
            title="Asset Coverage via Anumati"
            action={
              <span className="text-xs text-slate-400">6 ReBIT AA v2.0 asset pillars</span>
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {ANUMATI_ASSET_PILLARS.map(pillar => {
                const matchingAssets = aggregatedAssets.filter(a =>
                  pillar.assetTypes.includes(a.type)
                );
                const pillarTotal = matchingAssets.reduce((s, a) => s + a.value, 0);
                const brokers = Array.from(
                  new Set(
                    matchingAssets
                      .map(a => a.aggregation?.brokerName || a.aggregation?.fipId)
                      .filter(Boolean)
                  )
                );
                const isConnected = matchingAssets.length > 0;

                return (
                  <div
                    key={pillar.id}
                    className={`p-4 rounded-xl border transition-all flex flex-col justify-between gap-3 ${
                      isConnected
                        ? 'bg-white/[0.05] border-teal-500/30'
                        : 'bg-white/[0.02] border-white/[0.07] hover:border-white/15'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2.5">
                          <span className="text-2xl">{pillar.icon}</span>
                          <div>
                            <h4 className="text-sm font-bold text-white">{pillar.label}</h4>
                            <p className="text-[10px] text-slate-400">{pillar.fipExamples.join(' · ')}</p>
                          </div>
                        </div>
                        {isConnected ? (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-medium shrink-0">
                            Synced
                          </span>
                        ) : (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 text-slate-400 border border-white/10 shrink-0">
                            Not linked
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-slate-400 leading-relaxed mb-3">
                        {pillar.description}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-white/5 flex items-center justify-between gap-2">
                      {isConnected ? (
                        <div>
                          <div className="text-base font-bold font-mono text-white">
                            {formatCurrency(pillarTotal)}
                          </div>
                          <div className="text-[10px] text-teal-300/90">
                            {matchingAssets.length} holding{matchingAssets.length !== 1 ? 's' : ''}
                            {brokers.length > 0 ? ` · ${brokers.slice(0, 2).join(', ')}${brokers.length > 2 ? ` +${brokers.length - 2}` : ''}` : ''}
                          </div>
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-500">0 linked accounts</div>
                      )}

                      <button
                        type="button"
                        onClick={() => openConnectModal([pillar.id])}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors shrink-0 ${
                          isConnected
                            ? 'bg-white/10 hover:bg-white/15 text-slate-200'
                            : 'bg-teal-500/20 hover:bg-teal-500/30 text-teal-300 border border-teal-500/30'
                        }`}
                      >
                        {isConnected ? '+ Add More' : 'Connect'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </GlassCard>

          {/* Consents Ledger */}
          <GlassCard
            title="Anumati Consents & Linked FIPs"
            action={
              <button
                type="button"
                onClick={() => openConnectModal()}
                className="text-xs text-teal-400 hover:text-teal-300 font-medium"
              >
                + New Consent
              </button>
            }
          >
            {consents.length === 0 ? (
              <div className="text-center py-8 space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-teal-500/10 border border-teal-500/20 flex items-center justify-center mx-auto">
                  <ShieldCheck className="w-7 h-7 text-teal-400/70" />
                </div>
                <div>
                  <p className="text-sm text-slate-300 font-medium">No Anumati consents created yet</p>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    Start an Anumati flow to aggregate Indian shares (CDSL/NSDL), mutual funds (CAMS/KFintech), banks, FDs, NPS &amp; bonds automatically.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openConnectModal()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Start Anumati Flow
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('import')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-medium"
                  >
                    <Upload className="w-3.5 h-3.5" /> Import Real CSV/CAS
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {consents.map(consent => {
                  const isSyncing = syncingConsentId === consent.id;
                  const statusColor =
                    consent.status === 'ACTIVE'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : consent.status === 'PAUSED'
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                        : 'bg-rose-500/20 text-rose-300 border-rose-500/30';

                  return (
                    <div
                      key={consent.id}
                      className="p-4 rounded-xl bg-white/[0.03] border border-white/10 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-white font-mono">
                              {consent.aaHandle}
                            </span>
                            <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${statusColor}`}>
                              {consent.status}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded bg-white/5 text-slate-400">
                              {consent.mode === 'LIVE_BACKEND' ? 'Live FIU' : 'Sandbox'}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">
                              {consent.consentHandle}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1">
                            {consent.syncedAssetCount} synced holdings · {consent.fetchFrequency} ·
                            Last synced {formatRelativeTime(consent.lastFetchedAt)} · Expires{' '}
                            {new Date(consent.expiresAt).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </div>
                        </div>

                        {consent.status !== 'REVOKED' && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => syncSingleConsent(consent)}
                              disabled={isSyncing || consent.status !== 'ACTIVE'}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-500/20 hover:bg-teal-500/30 disabled:opacity-40 text-teal-300 text-xs font-medium transition-colors"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                              Sync Now
                            </button>
                            <button
                              type="button"
                              onClick={() => togglePauseConsent(consent)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-xs transition-colors"
                              title={consent.status === 'PAUSED' ? 'Resume consent' : 'Pause consent'}
                            >
                              {consent.status === 'PAUSED' ? (
                                <><PlayCircle className="w-3.5 h-3.5 text-emerald-400" /> Resume</>
                              ) : (
                                <><PauseCircle className="w-3.5 h-3.5 text-amber-400" /> Pause</>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => revokeConsent(consent, false)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs transition-colors"
                              title="Revoke consent (keeps existing holdings in portfolio)"
                            >
                              <XCircle className="w-3.5 h-3.5" /> Revoke
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Linked FIP Account Chips */}
                      {consent.linkedAccounts.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-white/5">
                          {consent.linkedAccounts.map(la => (
                            <span
                              key={la.linkRefNumber}
                              className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-black/25 border border-white/5 text-slate-300"
                            >
                              <Building2 className="w-3 h-3 text-teal-400" />
                              <span className="font-medium text-white">{la.brokerOrInstitution}</span>
                              <span className="text-slate-500">·</span>
                              <span className="text-slate-400">{formatFITypeLabel(la.fiType)}</span>
                              <span className="text-[10px] font-mono text-slate-500">{la.maskedAccNumber}</span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* TAB 2: REAL CAS / BROKER CSV / REBIT JSON IMPORT */}
      {subTab === 'import' && (
        <GlassCard
          title="Import Real Holdings (CAS JSON · Broker CSV · ReBIT AA JSON)"
          action={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleAnalyzePasted(SAMPLE_ZERODHA_CSV, 'zerodha-holdings.csv')}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 transition-colors"
              >
                Try Zerodha CSV Sample
              </button>
              <button
                type="button"
                onClick={() => handleAnalyzePasted(SAMPLE_CAS_JSON, 'cdsl-cams-cas.json')}
                className="text-[11px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 transition-colors"
              >
                Try CAS JSON Sample
              </button>
            </div>
          }
        >
          <div className="space-y-5">
            <p className="text-xs text-slate-300 leading-relaxed">
              Want to aggregate your <span className="text-white font-semibold">real Indian portfolio right now</span> without needing an RBI/SEBI FIU license? Upload your holdings export from <span className="text-teal-300">Zerodha Kite</span>, <span className="text-teal-300">Groww</span>, <span className="text-teal-300">Upstox / Angel One / Kuvera</span> (CSV), a <span className="text-teal-300">CDSL / NSDL / MFCentral CAS JSON</span>, or a raw <span className="text-teal-300">ReBIT AA v2.0 FI JSON</span>. Everything is parsed 100% locally in your browser and deduplicated by ISIN &amp; broker.
            </p>

            {/* Upload Dropzone */}
            <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-xl border-2 border-dashed border-white/15 hover:border-teal-400/40 bg-white/[0.02] hover:bg-teal-500/[0.04] cursor-pointer transition-all">
              <FileSpreadsheet className="w-8 h-8 text-teal-400" />
              <span className="text-sm font-semibold text-white">
                {importFileName ? `Loaded: ${importFileName}` : 'Click to upload CSV or JSON statement'}
              </span>
              <span className="text-xs text-slate-400">
                Supports .csv (Zerodha, Groww, Upstox, Generic) and .json (CAS / ReBIT AA v2.0)
              </span>
              <input
                type="file"
                accept=".csv,.json,.txt"
                className="hidden"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) handleFileUpload(file);
                }}
              />
            </label>

            {/* Or Paste Raw CSV/JSON */}
            <div>
              <label className="text-[11px] text-slate-400 font-medium block mb-1.5">
                Or paste CSV / CAS JSON / ReBIT AA JSON directly
              </label>
              <textarea
                rows={5}
                value={rawImportText}
                onChange={e => handleAnalyzePasted(e.target.value)}
                placeholder="Paste Zerodha holdings CSV, Groww CSV, or CDSL/CAMS CAS JSON here..."
                className="w-full bg-black/30 text-slate-200 font-mono text-xs rounded-xl p-3 border border-white/10 focus:border-teal-400/50 outline-none resize-y"
              />
            </div>

            {/* Live Import Preview */}
            {importPreview && (
              <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-white">{importPreview.formatLabel}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300">
                        {importPreview.assets.length} holding{importPreview.assets.length !== 1 ? 's' : ''} detected
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Total detected valuation:{' '}
                      <span className="font-mono text-emerald-400 font-semibold">
                        {formatCurrency(importPreview.totalValue)}
                      </span>
                    </p>
                  </div>
                  {importPreview.assets.length > 0 && (
                    <button
                      type="button"
                      onClick={handleCommitImport}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Merge {importPreview.assets.length} Holdings into Portfolio
                    </button>
                  )}
                </div>

                {importPreview.warnings.length > 0 && (
                  <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
                    {importPreview.warnings.join(' ')}
                  </div>
                )}

                {importPreview.assets.length > 0 && (
                  <div className="overflow-x-auto max-h-64 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[10px] uppercase text-slate-400 border-b border-white/10">
                        <tr>
                          <th className="py-2 pr-3">Holding</th>
                          <th className="py-2 pr-3">Type</th>
                          <th className="py-2 pr-3">Source / Broker</th>
                          <th className="py-2 pr-3 text-right">Qty / Units</th>
                          <th className="py-2 text-right">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {importPreview.assets.map(a => (
                          <tr key={a.id}>
                            <td className="py-2 pr-3 text-white font-medium">{a.name}</td>
                            <td className="py-2 pr-3 text-slate-400">{a.type}</td>
                            <td className="py-2 pr-3 text-teal-300">
                              {a.aggregation?.brokerName || a.aggregation?.fipName || 'Import'}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono text-slate-300">
                              {a.quantity ?? a.units ?? '—'}
                            </td>
                            <td className="py-2 text-right font-mono text-emerald-400 font-semibold">
                              {formatCurrency(a.value)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </GlassCard>
      )}

      {/* TAB 3: FIU / SETU AA BACKEND CONNECTOR SETTINGS */}
      {subTab === 'backend' && (
        <GlassCard
          title="Anumati / ReBIT AA Backend Connector"
          action={
            <span className="text-xs text-slate-400">Pluggable Setu AA / Perfios FIU proxy</span>
          }
        >
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setBackendMode('SANDBOX')}
                className={`p-4 rounded-xl border text-left transition-all ${
                  backendMode === 'SANDBOX'
                    ? 'bg-amber-500/10 border-amber-400/40'
                    : 'bg-white/[0.02] border-white/10 opacity-75 hover:opacity-100'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-bold text-white">Anumati Sandbox Simulator</span>
                  {backendMode === 'SANDBOX' && <CheckCircle2 className="w-4 h-4 text-amber-400" />}
                </div>
                <p className="text-xs text-slate-400">
                  Built-in interactive Anumati OTP, FIP discovery &amp; ReBIT AA v2.0 simulation. Works immediately on GitHub Pages.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setBackendMode('LIVE_BACKEND')}
                className={`p-4 rounded-xl border text-left transition-all ${
                  backendMode === 'LIVE_BACKEND'
                    ? 'bg-emerald-500/10 border-emerald-400/40'
                    : 'bg-white/[0.02] border-white/10 opacity-75 hover:opacity-100'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-bold text-white">Live FIU / Setu AA Backend</span>
                  {backendMode === 'LIVE_BACKEND' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                </div>
                <p className="text-xs text-slate-400">
                  Connect your own Node.js / Cloud Run FIU backend wired to Perfios Anumati or Setu AA v2 APIs.
                </p>
              </button>
            </div>

            {backendMode === 'LIVE_BACKEND' && (
              <div className="space-y-4 p-4 rounded-xl bg-black/25 border border-white/10">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[11px] text-slate-400 font-medium block mb-1.5">
                      FIU Backend Base URL
                    </label>
                    <div className="flex items-center gap-2 bg-white/[0.04] rounded-lg px-3 py-2 border border-white/10">
                      <Server className="w-4 h-4 text-slate-400 shrink-0" />
                      <input
                        type="url"
                        value={backendUrl}
                        onChange={e => setBackendUrl(e.target.value)}
                        placeholder="https://your-fiu-proxy.example.com/api/aa"
                        className="bg-transparent text-white text-xs flex-1 outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] text-slate-400 font-medium block mb-1.5">
                      FIU ID / Setu Product Instance ID
                    </label>
                    <input
                      type="text"
                      value={fiuId}
                      onChange={e => setFiuId(e.target.value)}
                      placeholder="wealth-tracker-fiu"
                      className="w-full bg-white/[0.04] text-white text-xs rounded-lg px-3 py-2 border border-white/10 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] text-slate-400 font-medium block mb-1.5">
                    Backend Bearer Token / API Key (stored locally on this device only)
                  </label>
                  <div className="flex items-center gap-2 bg-white/[0.04] rounded-lg px-3 py-2 border border-white/10">
                    <KeyRound className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="password"
                      value={localToken}
                      onChange={e => setLocalToken(e.target.value)}
                      placeholder="Optional bearer token (never synced to Firebase)"
                      className="bg-transparent text-white text-xs flex-1 outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={handleTestBackend}
                    disabled={testingHealth}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white font-medium"
                  >
                    {testingHealth ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Server className="w-3.5 h-3.5" />}
                    Test Backend Connection
                  </button>
                  {healthStatus && (
                    <span className={`text-xs ${healthStatus.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {healthStatus.ok ? '✓' : '✕'} {healthStatus.message}
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-slate-400">
                API tokens stay exclusively in your browser&apos;s localStorage.
              </span>
              <button
                type="button"
                onClick={handleSaveBackendConfig}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
              >
                Save Connector Settings
              </button>
            </div>

            {/* Backend Proxy REST Spec Reference */}
            <div className="p-4 rounded-xl bg-slate-950/70 border border-white/10 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-teal-300">
                <Code2 className="w-4 h-4" />
                Expected FIU Backend Proxy Contract (ReBIT AA v2.0 / Setu AA)
              </div>
              <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto leading-relaxed">
{`GET  /health                     -> { ok: true, fiuName, aaVersion: "ReBIT 2.0" }
POST /consents                   -> { consentId, consentHandle, redirectUrl }
GET  /consents/:consentId        -> { status: "ACTIVE"|"PENDING", linkedAccounts: [...] }
POST /consents/:consentId/fetch  -> { consentId, fetchedAt, accounts: [RebitAccountPayload] }
POST /consents/:consentId/revoke -> { status: "REVOKED" }`}
              </pre>
            </div>
          </div>
        </GlassCard>
      )}

      {/* Consent Flow Modal */}
      {modalOpen && (
        <AnumatiConsentModal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          data={data}
          onUpdate={onUpdate}
          initialPillarIds={modalPillarIds}
          onViewPortfolio={onOpenPortfolio}
        />
      )}
    </div>
  );
};
