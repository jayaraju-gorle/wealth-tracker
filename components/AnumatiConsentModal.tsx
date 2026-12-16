import React, { useState, useMemo } from 'react';
import {
  X,
  ShieldCheck,
  Smartphone,
  CheckCircle2,
  Loader2,
  ArrowRight,
  ArrowLeft,
  Lock,
  Building2,
  Sparkles,
  ExternalLink,
  AlertCircle,
  Check,
  RefreshCw,
} from 'lucide-react';
import {
  AABackendConfig,
  AAConsentRecord,
  AALinkedAccount,
  AppState,
  RebitFIType,
} from '../types';
import { ANUMATI_ASSET_PILLARS, formatFITypeLabel } from '../services/anumati/rebitCatalog';
import {
  createLiveAnumatiConsent,
  discoverSandboxAccounts,
  fetchLiveConsentAndFI,
  fetchSandboxFIBundle,
} from '../services/anumati/anumatiService';
import {
  parseRebitFIBundleToAssets,
  reconcileAggregatedAssets,
  ReconciliationResult,
} from '../services/anumati/rebitParser';
import { formatCurrency } from '../utils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  data: AppState;
  onUpdate: (updates: Partial<AppState>) => void;
  initialPillarIds?: string[];
  onViewPortfolio?: () => void;
}

type WizardStep = 'SELECT' | 'OTP' | 'DISCOVER' | 'CONSENT' | 'LIVE_REDIRECT' | 'FETCHING' | 'DONE';

export const AnumatiConsentModal: React.FC<Props> = ({
  isOpen,
  onClose,
  data,
  onUpdate,
  initialPillarIds,
  onViewPortfolio,
}) => {
  const aaConfig: AABackendConfig = data.aaConfig || { mode: 'SANDBOX' };
  const isLive = aaConfig.mode === 'LIVE_BACKEND' && Boolean(aaConfig.backendBaseUrl?.trim());

  const [step, setStep] = useState<WizardStep>('SELECT');
  const [selectedPillars, setSelectedPillars] = useState<string[]>(
    initialPillarIds && initialPillarIds.length > 0
      ? initialPillarIds
      : ANUMATI_ASSET_PILLARS.map(p => p.id)
  );
  const [mobileOrHandle, setMobileOrHandle] = useState('9876543210');
  const [otp, setOtp] = useState('');
  const [fetchFrequency, setFetchFrequency] = useState<AAConsentRecord['fetchFrequency']>('DAILY');
  const [validityDays, setValidityDays] = useState<number>(365);

  const [discoveredAccounts, setDiscoveredAccounts] = useState<AALinkedAccount[]>([]);
  const [selectedLinkRefs, setSelectedLinkRefs] = useState<Set<string>>(new Set());
  const [liveConsentId, setLiveConsentId] = useState<string>('');
  const [liveConsentHandle, setLiveConsentHandle] = useState<string>('');
  const [liveRedirectUrl, setLiveRedirectUrl] = useState<string>('');

  const [busy, setBusy] = useState(false);
  const [fetchStageText, setFetchStageText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [syncResult, setSyncResult] = useState<ReconciliationResult | null>(null);

  const selectedFITypes = useMemo<RebitFIType[]>(() => {
    const set = new Set<RebitFIType>();
    ANUMATI_ASSET_PILLARS.filter(p => selectedPillars.includes(p.id)).forEach(p =>
      p.fiTypes.forEach(t => set.add(t))
    );
    return Array.from(set);
  }, [selectedPillars]);

  const normalizedAAHandle = useMemo(() => {
    const clean = mobileOrHandle.trim();
    if (!clean) return '';
    return clean.includes('@') ? clean.toLowerCase() : `${clean.replace(/\D/g, '')}@anumati`;
  }, [mobileOrHandle]);

  if (!isOpen) return null;

  const togglePillar = (id: string) => {
    setSelectedPillars(prev =>
      prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]
    );
  };

  const toggleAccountRef = (ref: string) => {
    setSelectedLinkRefs(prev => {
      const next = new Set(prev);
      if (next.has(ref)) next.delete(ref);
      else next.add(ref);
      return next;
    });
  };

  const handleContinueFromSelect = async () => {
    setError(null);
    if (selectedPillars.length === 0) {
      setError('Select at least one asset category to aggregate.');
      return;
    }
    const cleanHandle = normalizedAAHandle;
    if (!cleanHandle || cleanHandle.split('@')[0].length < 6) {
      setError('Enter a valid 10-digit mobile number or Anumati AA handle (e.g. 9876543210@anumati).');
      return;
    }

    if (isLive) {
      setBusy(true);
      try {
        const created = await createLiveAnumatiConsent(aaConfig, {
          aaHandle: cleanHandle,
          fiTypes: selectedFITypes,
          fetchFrequency,
          validityDays,
        });
        setLiveConsentId(created.consentId);
        setLiveConsentHandle(created.consentHandle);
        setLiveRedirectUrl(created.redirectUrl || '');
        setStep('LIVE_REDIRECT');
      } catch (e: any) {
        setError(e?.message || 'Failed to initiate Anumati consent with FIU backend.');
      } finally {
        setBusy(false);
      }
      return;
    }

    // Sandbox interactive Anumati OTP flow
    setOtp('123456');
    setStep('OTP');
  };

  const handleVerifyOtpAndDiscover = async () => {
    setError(null);
    if (otp.trim().length < 4) {
      setError('Enter the 6-digit Anumati verification OTP (Sandbox test OTP: 123456).');
      return;
    }
    setBusy(true);
    try {
      const accounts = await discoverSandboxAccounts(selectedFITypes);
      setDiscoveredAccounts(accounts);
      setSelectedLinkRefs(new Set(accounts.map(a => a.linkRefNumber)));
      setStep('DISCOVER');
    } catch (e: any) {
      setError(e?.message || 'Account discovery failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveSandboxConsent = async () => {
    setError(null);
    const chosenAccounts = discoveredAccounts.filter(a => selectedLinkRefs.has(a.linkRefNumber));
    if (chosenAccounts.length === 0) {
      setError('Select at least one discovered account to link.');
      return;
    }

    setStep('FETCHING');
    setBusy(true);

    try {
      const consentId = `anumati-c-${crypto.randomUUID().slice(0, 8)}`;
      const consentHandle = `ch-${crypto.randomUUID().slice(0, 12)}`;

      const uniqueFips = Array.from(new Set(chosenAccounts.map(a => a.fipName)));
      setFetchStageText(`Signing ReBIT AA v2.0 consent & querying ${uniqueFips.slice(0, 3).join(', ')}${uniqueFips.length > 3 ? ` +${uniqueFips.length - 3} more` : ''}...`);

      const bundle = await fetchSandboxFIBundle(consentId, chosenAccounts, false);
      setFetchStageText('Decrypting FIP holdings & reconciling with your portfolio...');
      await new Promise(r => setTimeout(r, 350));

      const incomingAssets = parseRebitFIBundleToAssets(bundle, 'ANUMATI_AA');
      const reconciled = reconcileAggregatedAssets(data.assets, incomingAssets);

      const now = Date.now();
      const newConsent: AAConsentRecord = {
        id: consentId,
        consentHandle,
        aaHandle: normalizedAAHandle,
        aaProvider: 'ANUMATI',
        mode: 'SANDBOX',
        status: 'ACTIVE',
        fiTypes: selectedFITypes,
        linkedAccounts: chosenAccounts.map(a => ({ ...a, lastSyncedAt: now })),
        createdAt: now,
        expiresAt: now + validityDays * 24 * 60 * 60 * 1000,
        lastFetchedAt: now,
        fetchFrequency,
        purposeText: 'Wealth Management & Multi-Asset Portfolio Aggregation',
        syncedAssetCount: incomingAssets.length,
      };

      onUpdate({
        assets: reconciled.mergedAssets,
        aaConsents: [newConsent, ...(data.aaConsents || [])],
      });

      setSyncResult(reconciled);
      setStep('DONE');
    } catch (e: any) {
      setError(e?.message || 'Failed to fetch FI data.');
      setStep('CONSENT');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteLiveConsentFetch = async () => {
    setError(null);
    setBusy(true);
    setStep('FETCHING');
    setFetchStageText('Checking Anumati consent approval & fetching encrypted FI payloads...');
    try {
      const res = await fetchLiveConsentAndFI(aaConfig, liveConsentId);
      if (res.status !== 'ACTIVE') {
        setError(`Consent status is still ${res.status}. Complete approval on Anumati first, then retry.`);
        setStep('LIVE_REDIRECT');
        return;
      }

      const incomingAssets = parseRebitFIBundleToAssets(res.fiBundle, 'ANUMATI_AA');
      const reconciled = reconcileAggregatedAssets(data.assets, incomingAssets);
      const now = Date.now();

      const newConsent: AAConsentRecord = {
        id: liveConsentId,
        consentHandle: liveConsentHandle,
        aaHandle: normalizedAAHandle,
        aaProvider: 'ANUMATI',
        mode: 'LIVE_BACKEND',
        status: 'ACTIVE',
        fiTypes: selectedFITypes,
        linkedAccounts: res.linkedAccounts,
        createdAt: now,
        expiresAt: now + validityDays * 24 * 60 * 60 * 1000,
        lastFetchedAt: now,
        fetchFrequency,
        purposeText: 'Wealth Management & Multi-Asset Portfolio Aggregation',
        syncedAssetCount: incomingAssets.length,
      };

      onUpdate({
        assets: reconciled.mergedAssets,
        aaConsents: [newConsent, ...(data.aaConsents || [])],
      });

      setSyncResult(reconciled);
      setStep('DONE');
    } catch (e: any) {
      setError(e?.message || 'Could not fetch FI data from backend.');
      setStep('LIVE_REDIRECT');
    } finally {
      setBusy(false);
    }
  };

  const chosenAccountsList = discoveredAccounts.filter(a => selectedLinkRefs.has(a.linkRefNumber));
  const chosenTotalEstimate = chosenAccountsList.reduce((s, a) => s + (a.totalValue || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fade-in">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-slate-900 border border-indigo-500/30 rounded-2xl shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-indigo-950/80 via-slate-900 to-teal-950/60 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-400 to-indigo-500 flex items-center justify-center shadow-lg shadow-teal-500/20">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">Anumati Account Aggregator</h3>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border ${
                    isLive
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {isLive ? 'Live FIU Backend' : 'Sandbox Simulator'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                RBI-regulated ReBIT AA v2.0 consent flow · Perfios Anumati
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper Bar */}
        {step !== 'DONE' && step !== 'FETCHING' && (
          <div className="px-6 py-2.5 bg-white/[0.02] border-b border-white/5 flex items-center justify-between text-[11px]">
            {[
              { id: 'SELECT', label: '1. Assets & Handle' },
              { id: 'OTP', label: isLive ? '2. Anumati Auth' : '2. OTP Verify' },
              { id: 'DISCOVER', label: '3. Discover FIPs' },
              { id: 'CONSENT', label: '4. Approve Consent' },
            ].map((s, idx) => {
              const order = ['SELECT', 'OTP', 'DISCOVER', 'CONSENT'];
              const currentIdx = step === 'LIVE_REDIRECT' ? 1 : order.indexOf(step);
              const isDone = idx < currentIdx;
              const isCurrent = idx === currentIdx;
              return (
                <div
                  key={s.id}
                  className={`flex items-center gap-1.5 ${
                    isCurrent
                      ? 'text-teal-300 font-semibold'
                      : isDone
                        ? 'text-emerald-400'
                        : 'text-slate-500'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] border ${
                      isCurrent
                        ? 'border-teal-400 bg-teal-400/20'
                        : isDone
                          ? 'border-emerald-400 bg-emerald-400/20'
                          : 'border-slate-700'
                    }`}
                  >
                    {isDone ? <Check className="w-2.5 h-2.5" /> : idx + 1}
                  </span>
                  <span className="hidden sm:inline">{s.label.slice(3)}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {error && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* STEP 1: SELECT ASSETS & AA HANDLE */}
          {step === 'SELECT' && (
            <>
              <div>
                <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block mb-2">
                  Your Anumati AA Handle or Mobile Number
                </label>
                <div className="flex items-center gap-2 bg-white/[0.04] border border-white/10 focus-within:border-teal-400/50 rounded-xl px-3.5 py-2.5">
                  <Smartphone className="w-4 h-4 text-teal-400 shrink-0" />
                  <input
                    type="text"
                    value={mobileOrHandle}
                    onChange={e => setMobileOrHandle(e.target.value)}
                    placeholder="9876543210 or name@anumati"
                    className="bg-transparent text-white text-sm flex-1 outline-none placeholder:text-slate-500"
                  />
                  {normalizedAAHandle && (
                    <span className="text-[11px] font-mono text-teal-300 bg-teal-500/10 border border-teal-500/20 px-2 py-0.5 rounded-md">
                      {normalizedAAHandle}
                    </span>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                    Select Asset Classes to Aggregate
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedPillars(
                        selectedPillars.length === ANUMATI_ASSET_PILLARS.length
                          ? []
                          : ANUMATI_ASSET_PILLARS.map(p => p.id)
                      )
                    }
                    className="text-xs text-teal-400 hover:text-teal-300"
                  >
                    {selectedPillars.length === ANUMATI_ASSET_PILLARS.length ? 'Clear all' : 'Select all'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {ANUMATI_ASSET_PILLARS.map(pillar => {
                    const active = selectedPillars.includes(pillar.id);
                    return (
                      <button
                        key={pillar.id}
                        type="button"
                        onClick={() => togglePillar(pillar.id)}
                        className={`p-3.5 rounded-xl border text-left transition-all ${
                          active
                            ? 'bg-teal-500/10 border-teal-400/40 shadow-sm shadow-teal-500/10'
                            : 'bg-white/[0.02] border-white/[0.08] hover:border-white/20 opacity-75'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-2">
                            <span className="text-lg">{pillar.icon}</span>
                            <span className="text-sm font-semibold text-white">{pillar.shortLabel}</span>
                          </div>
                          <div
                            className={`w-4 h-4 rounded flex items-center justify-center border ${
                              active
                                ? 'bg-teal-500 border-teal-400 text-slate-950'
                                : 'border-slate-600'
                            }`}
                          >
                            {active && <Check className="w-3 h-3 stroke-[3]" />}
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-400 leading-snug mb-1.5">
                          {pillar.fipExamples.join(' · ')}
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {pillar.fiTypes.map(ft => (
                            <span
                              key={ft}
                              className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-slate-400"
                            >
                              {ft}
                            </span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Refresh Frequency</label>
                  <select
                    value={fetchFrequency}
                    onChange={e => setFetchFrequency(e.target.value as any)}
                    className="w-full bg-slate-800/80 text-white text-xs rounded-lg px-3 py-2 border border-white/10 outline-none"
                  >
                    <option value="DAILY">Daily auto-refresh</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="MONTHLY">Monthly</option>
                    <option value="ONE_TIME">One-time fetch</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Consent Validity</label>
                  <select
                    value={validityDays}
                    onChange={e => setValidityDays(Number(e.target.value))}
                    className="w-full bg-slate-800/80 text-white text-xs rounded-lg px-3 py-2 border border-white/10 outline-none"
                  >
                    <option value={90}>3 Months</option>
                    <option value={180}>6 Months</option>
                    <option value={365}>1 Year (Recommended)</option>
                  </select>
                </div>
              </div>
            </>
          )}

          {/* STEP 2: OTP VERIFICATION (SANDBOX) */}
          {step === 'OTP' && (
            <div className="max-w-md mx-auto py-4 text-center space-y-5">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-teal-500/15 border border-teal-400/30 flex items-center justify-center">
                <Lock className="w-7 h-7 text-teal-400" />
              </div>
              <div>
                <h4 className="text-lg font-bold text-white">Verify Anumati AA Handle</h4>
                <p className="text-xs text-slate-400 mt-1">
                  Enter the 6-digit OTP sent to <span className="text-teal-300 font-mono">{normalizedAAHandle}</span>
                </p>
              </div>

              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={e => setOtp(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="w-56 mx-auto block text-center text-2xl font-mono tracking-[0.4em] bg-black/40 border border-teal-500/30 focus:border-teal-400 rounded-xl py-3 text-white outline-none"
              />

              <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 text-[11px] text-amber-200/90 text-left">
                <span className="font-semibold">Sandbox Mode:</span> OTP <code className="font-mono bg-black/30 px-1.5 py-0.5 rounded">123456</code> is pre-filled. Next, Anumati will discover sample accounts across CDSL (Zerodha &amp; Groww), NSDL (ICICI Direct), CAMS, KFintech, HDFC, SBI, Protean NPS, RBI Direct &amp; HDFC Life using standard ReBIT AA v2.0 payloads.
              </div>
            </div>
          )}

          {/* STEP 2 (LIVE BACKEND): REDIRECT TO ANUMATI WEBVIEW */}
          {step === 'LIVE_REDIRECT' && (
            <div className="max-w-lg mx-auto py-4 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center">
                <ExternalLink className="w-7 h-7 text-emerald-400" />
              </div>
              <div>
                <h4 className="text-lg font-bold text-white">Complete Approval on Anumati</h4>
                <p className="text-xs text-slate-400 mt-1">
                  Consent Handle: <code className="text-emerald-300 font-mono">{liveConsentHandle}</code>
                </p>
              </div>
              {liveRedirectUrl && (
                <a
                  href={liveRedirectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold transition-colors"
                >
                  Open Anumati Consent Screen <ExternalLink className="w-4 h-4" />
                </a>
              )}
              <p className="text-xs text-slate-400">
                Once you approve the consent on Anumati, click below to fetch &amp; aggregate your encrypted FIP holdings into Wealth Tracker.
              </p>
              <button
                type="button"
                onClick={handleCompleteLiveConsentFetch}
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                I&apos;ve Approved — Fetch Holdings Now
              </button>
            </div>
          )}

          {/* STEP 3: DISCOVERED ACCOUNTS */}
          {step === 'DISCOVER' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-white">
                    Discovered {discoveredAccounts.length} Financial Accounts
                  </h4>
                  <p className="text-xs text-slate-400">
                    Choose which CDSL/NSDL demats, MF folios, bank &amp; retirement accounts to link.
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-400 uppercase">Selected Est.</div>
                  <div className="text-sm font-bold font-mono text-emerald-400">
                    {formatCurrency(chosenTotalEstimate)}
                  </div>
                </div>
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {discoveredAccounts.map(acc => {
                  const checked = selectedLinkRefs.has(acc.linkRefNumber);
                  return (
                    <button
                      key={acc.linkRefNumber}
                      type="button"
                      onClick={() => toggleAccountRef(acc.linkRefNumber)}
                      className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all ${
                        checked
                          ? 'bg-indigo-500/10 border-indigo-400/35'
                          : 'bg-white/[0.02] border-white/[0.06] opacity-60 hover:opacity-90'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                            checked
                              ? 'bg-teal-500 border-teal-400 text-slate-950'
                              : 'border-slate-600'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-white truncate">
                              {acc.brokerOrInstitution}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300 font-medium">
                              {acc.fipId}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300">
                              {formatFITypeLabel(acc.fiType)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                            {acc.maskedAccNumber} · {acc.holdingsCount || 1} holding{(acc.holdingsCount || 1) > 1 ? 's' : ''}
                          </div>
                        </div>
                      </div>
                      {acc.totalValue != null && (
                        <div className="text-sm font-mono font-semibold text-white shrink-0 ml-3">
                          {formatCurrency(acc.totalValue)}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 4: CONSENT REVIEW & APPROVAL */}
          {step === 'CONSENT' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-gradient-to-br from-teal-950/50 to-indigo-950/50 border border-teal-500/25 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-teal-300 uppercase tracking-wider">
                    Anumati Consent Summary
                  </span>
                  <span className="text-[11px] font-mono text-slate-300">{normalizedAAHandle}</span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="bg-black/25 rounded-lg p-2.5">
                    <div className="text-slate-400 text-[10px]">Purpose</div>
                    <div className="text-white font-medium mt-0.5">Wealth Management</div>
                  </div>
                  <div className="bg-black/25 rounded-lg p-2.5">
                    <div className="text-slate-400 text-[10px]">Accounts Linked</div>
                    <div className="text-white font-medium mt-0.5">
                      {chosenAccountsList.length} FIP accounts
                    </div>
                  </div>
                  <div className="bg-black/25 rounded-lg p-2.5">
                    <div className="text-slate-400 text-[10px]">Fetch Frequency</div>
                    <div className="text-white font-medium mt-0.5">{fetchFrequency}</div>
                  </div>
                  <div className="bg-black/25 rounded-lg p-2.5">
                    <div className="text-slate-400 text-[10px]">Valid Until</div>
                    <div className="text-white font-medium mt-0.5">
                      {new Date(Date.now() + validityDays * 86400000).toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {Array.from(new Set(chosenAccountsList.map(a => `${a.fipId} · ${a.brokerOrInstitution}`))).map(
                    chip => (
                      <span
                        key={chip}
                        className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-slate-200"
                      >
                        <Building2 className="w-2.5 h-2.5 text-teal-400" />
                        {chip}
                      </span>
                    )
                  )}
                </div>
              </div>

              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-200/90">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Read-only access. Your existing manual assets are never modified or overwritten, and you can pause or revoke this Anumati consent anytime.
                </span>
              </div>
            </div>
          )}

          {/* STEP 5: FETCHING PROGRESS */}
          {step === 'FETCHING' && (
            <div className="py-12 text-center space-y-4">
              <div className="w-16 h-16 mx-auto rounded-2xl bg-teal-500/15 border border-teal-400/30 flex items-center justify-center">
                <Loader2 className="w-8 h-8 text-teal-400 animate-spin" />
              </div>
              <div>
                <h4 className="text-lg font-bold text-white">Aggregating Your Holdings...</h4>
                <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                  {fetchStageText || 'Connecting to FIPs via Anumati Account Aggregator...'}
                </p>
              </div>
            </div>
          )}

          {/* STEP 6: DONE SUMMARY */}
          {step === 'DONE' && syncResult && (
            <div className="space-y-5 py-2">
              <div className="text-center space-y-2">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400" />
                </div>
                <h4 className="text-xl font-bold text-white">Assets Aggregated Successfully!</h4>
                <p className="text-xs text-slate-400">
                  {syncResult.addedCount} new holding{syncResult.addedCount !== 1 ? 's' : ''} added ·{' '}
                  {syncResult.updatedCount} updated · Total synced value{' '}
                  <span className="text-emerald-400 font-mono font-semibold">
                    {formatCurrency(syncResult.totalImportedValue)}
                  </span>
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {Object.entries(syncResult.byCategory).map(([cat, stats]) => (
                  <div
                    key={cat}
                    className="p-3 rounded-xl bg-white/[0.04] border border-white/10"
                  >
                    <div className="text-[10px] text-slate-400 uppercase">{cat.replace(/_/g, ' ')}</div>
                    <div className="text-sm font-bold font-mono text-white mt-0.5">
                      {formatCurrency(stats.value)}
                    </div>
                    <div className="text-[10px] text-teal-300 mt-0.5">
                      {stats.count} item{stats.count !== 1 ? 's' : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-white/[0.03] border-t border-white/10 flex items-center justify-between gap-3">
          {step === 'SELECT' && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs text-slate-400 hover:text-white transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleContinueFromSelect}
                disabled={busy || selectedPillars.length === 0}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-teal-500 to-indigo-600 hover:from-teal-400 hover:to-indigo-500 disabled:opacity-50 text-white text-sm font-semibold shadow-lg shadow-indigo-500/20 transition-all"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                {isLive ? 'Initiate Live Anumati Consent' : 'Continue to Anumati OTP'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {step === 'OTP' && (
            <>
              <button
                type="button"
                onClick={() => setStep('SELECT')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
              <button
                type="button"
                onClick={handleVerifyOtpAndDiscover}
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                Verify &amp; Discover Accounts <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {step === 'DISCOVER' && (
            <>
              <button
                type="button"
                onClick={() => setStep('OTP')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
              <button
                type="button"
                onClick={() => setStep('CONSENT')}
                disabled={selectedLinkRefs.size === 0}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                Review Consent ({selectedLinkRefs.size}) <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {step === 'CONSENT' && (
            <>
              <button
                type="button"
                onClick={() => setStep('DISCOVER')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
              <button
                type="button"
                onClick={handleApproveSandboxConsent}
                disabled={busy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-sm font-semibold shadow-lg shadow-emerald-500/20 transition-all"
              >
                <ShieldCheck className="w-4 h-4" />
                Approve Anumati Consent &amp; Sync
              </button>
            </>
          )}

          {step === 'LIVE_REDIRECT' && (
            <button
              type="button"
              onClick={() => setStep('SELECT')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-slate-400 hover:text-white"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          )}

          {step === 'DONE' && (
            <div className="flex items-center justify-end gap-3 w-full">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs text-slate-300 hover:text-white rounded-lg hover:bg-white/5"
              >
                Stay in Anumati Hub
              </button>
              {onViewPortfolio && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onViewPortfolio();
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors"
                >
                  View Aggregated Portfolio <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
