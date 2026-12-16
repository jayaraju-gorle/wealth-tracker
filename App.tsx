import React, { useState, useMemo } from 'react';
import { HashRouter } from 'react-router-dom';
import { LayoutDashboard, Wallet, History, Menu, X, Activity, TrendingUp, TrendingDown, ArrowUpRight, ArrowDownRight, Calendar, Globe, ShieldCheck, Link2, ArrowRight } from 'lucide-react';
import { useStore } from './services/store';
import { AssetsLiabilities } from './components/AssetsLiabilities';
import { HistoryMachine } from './components/HistoryMachine';
import { Projections } from './components/Projections';
import { Milestones } from './components/Milestones';
import { SyncManager } from './components/SyncManager';
import { AnumatiHub } from './components/AnumatiHub';
import { ChatBot } from './components/ChatBot';
import { Toast } from './components/ui/Toast';
import { formatCurrency, formatCompact } from './utils';
import { LanguageProvider, useLanguage, LANGUAGE_OPTIONS } from './i18n/LanguageContext';
import { Runway } from './components/Runway';

const App: React.FC = () => {
  const { state, updateState, isSynced, syncStatus, forcePull, autoSnapshotTaken } = useStore();
  const { t, language, setLanguage } = useLanguage();
  const [showToast, setShowToast] = useState(false);

  // Show toast when auto-snapshot fires
  React.useEffect(() => {
    if (autoSnapshotTaken) setShowToast(true);
  }, [autoSnapshotTaken]);
  const [activeView, setActiveView] = useState<'dashboard' | 'assets' | 'connections' | 'history'>('dashboard');
  const [portfolioTab, setPortfolioTab] = useState<'assets' | 'liabilities'>('assets');
  const [highlightLiquid, setHighlightLiquid] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const openPortfolio = (tab: 'assets' | 'liabilities', liquid = false) => {
    setPortfolioTab(tab);
    setHighlightLiquid(liquid);
    setActiveView('assets');
    setMobileMenuOpen(false);
  };

  const openAnumatiHub = () => {
    setHighlightLiquid(false);
    setActiveView('connections');
    setMobileMenuOpen(false);
  };

  const totalAssets = useMemo(() => state.assets.reduce((a, b) => a + b.value, 0), [state.assets]);
  const totalLiabilities = useMemo(() => state.liabilities.reduce((a, b) => a + b.value, 0), [state.liabilities]);
  const netWorth = totalAssets - totalLiabilities;

  const activeConsentCount = useMemo(
    () => (state.aaConsents || []).filter(c => c.status === 'ACTIVE').length,
    [state.aaConsents]
  );

  const aggregatedAssetsSummary = useMemo(() => {
    const synced = state.assets.filter(a => a.aggregation && a.aggregation.source !== 'MANUAL');
    const total = synced.reduce((s, a) => s + a.value, 0);
    const brokers = Array.from(
      new Set(
        synced
          .map(a => a.aggregation?.brokerName || a.aggregation?.fipName)
          .filter(Boolean)
      )
    ) as string[];
    return { count: synced.length, total, brokers };
  }, [state.assets]);

  // Calculate month-over-month change from snapshots
  const monthChange = useMemo(() => {
    if (state.snapshots.length < 2) return null;
    const sorted = [...state.snapshots].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    const latest = sorted[0].netWorth;
    const previous = sorted[1].netWorth;
    const change = latest - previous;
    const percent = previous !== 0 ? ((change / Math.abs(previous)) * 100) : 0;
    return { change, percent };
  }, [state.snapshots]);

  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });

  const NavItem = ({ view, label, icon: Icon, badge }: any) => (
    <button
      onClick={() => {
        if (view === 'assets') {
          openPortfolio('assets');
        } else {
          setHighlightLiquid(false);
          setActiveView(view);
          setMobileMenuOpen(false);
        }
      }}
      className={`flex items-center justify-between gap-3 w-full px-4 py-3 rounded-xl transition-all ${activeView === view
        ? 'bg-white/10 text-white shadow-lg border border-white/5'
        : 'text-slate-400 hover:bg-white/5 hover:text-white'
        }`}
    >
      <div className="flex items-center gap-3">
        <Icon className="w-5 h-5" />
        <span className="font-medium">{label}</span>
      </div>
      {badge > 0 && (
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-400/30">
          {badge}
        </span>
      )}
    </button>
  );

  return (
    <HashRouter>
      <div className="min-h-screen pb-24 md:pb-0 flex flex-col md:flex-row max-w-7xl mx-auto md:p-8">

        {/* Mobile Header */}
        <div className="md:hidden flex justify-between items-center p-4 bg-slate-900/50 backdrop-blur-md sticky top-0 z-50 border-b border-white/10">
          <div className="flex items-center gap-2">
            <div className="bg-indigo-500 p-2 rounded-lg">
              <Activity className="w-5 h-5 text-white" />
            </div>
            <h1 className="text-lg font-bold text-white">WealthTracker</h1>
          </div>
          <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} className="p-2 text-white">
            {mobileMenuOpen ? <X /> : <Menu />}
          </button>
        </div>

        {/* Sidebar / Navigation */}
        <nav className={`
          fixed md:static inset-0 z-40 bg-slate-900/95 md:bg-transparent backdrop-blur-xl md:backdrop-blur-none
          transition-transform duration-300 ease-in-out md:translate-x-0 md:w-64 flex-shrink-0
          ${mobileMenuOpen ? 'translate-x-0 pt-20 px-4' : '-translate-x-full md:pt-0 md:px-0'}
        `}>
          <div className="hidden md:flex items-center gap-3 mb-10 px-4">
            <div className="bg-indigo-600 p-2.5 rounded-xl shadow-lg shadow-indigo-600/30">
              <Activity className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">WealthTracker</h1>
              <p className="text-xs text-slate-400">{t('app_tagline')}</p>
            </div>
          </div>

          <div className="space-y-2">
            <NavItem view="dashboard" label={t('nav_dashboard')} icon={LayoutDashboard} />
            <NavItem view="assets" label={t('nav_assets')} icon={Wallet} />
            <NavItem view="connections" label={t('nav_connections')} icon={Link2} badge={activeConsentCount} />
            <NavItem view="history" label={t('nav_history')} icon={History} />
          </div>

          {/* Language Selector */}
          <div className="mt-6 px-4">
            <div className="flex items-center gap-2 bg-white/5 rounded-xl px-3 py-2 border border-white/5">
              <Globe className="w-4 h-4 text-slate-400 shrink-0" />
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as any)}
                className="bg-transparent text-sm text-white outline-none cursor-pointer flex-1 appearance-none"
              >
                {LANGUAGE_OPTIONS.map(opt => (
                  <option key={opt.code} value={opt.code} style={{ backgroundColor: '#1e293b', color: '#e2e8f0' }}>
                    {opt.native}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-6 px-4 hidden md:block">
            <div className="p-4 rounded-xl bg-gradient-to-br from-indigo-500/20 to-purple-500/20 border border-indigo-500/30">
              <p className="text-xs text-indigo-200 mb-1 font-semibold uppercase tracking-wider">{t('net_worth')}</p>
              <p className="text-2xl font-bold text-white">
                {formatCurrency(netWorth)}
              </p>
              {monthChange && (
                <div className={`flex items-center gap-1 mt-2 text-xs ${monthChange.change >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {monthChange.change >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                  <span>{monthChange.percent >= 0 ? '+' : ''}{monthChange.percent.toFixed(1)}% {t('from_last_entry')}</span>
                </div>
              )}
            </div>
          </div>
        </nav>

        {/* Main Content Area */}
        <main className="flex-1 p-4 md:p-0 md:ml-8 overflow-y-auto">
          <div className="space-y-6">

            {/* Compact Sync Manager */}
            <SyncManager
              data={state}
              onUpdate={updateState}
              isSynced={isSynced}
              syncStatus={syncStatus}
              onForcePull={forcePull}
            />

            {/* Privacy Assurance Banner */}
            <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-emerald-900/20 border border-emerald-500/10 text-emerald-200/80">
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
              <p className="text-[11px] leading-relaxed">
                <span className="font-semibold text-emerald-300">{t('privacy_title')}:</span>{' '}
                {t('privacy_message')}
              </p>
            </div>

            {activeView === 'dashboard' && (
              <div className="space-y-6 animate-fade-in">
                {/* Welcome & Date */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                  <div>
                    <h2 className="text-2xl md:text-3xl font-bold text-white">{t('welcome')}</h2>
                    <div className="flex items-center gap-2 mt-1 text-slate-400 text-sm">
                      <Calendar className="w-4 h-4" />
                      <span>{today}</span>
                    </div>
                  </div>
                </div>

                {/* Hero Summary Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {/* Total Assets */}
                  <button
                    type="button"
                    onClick={() => openPortfolio('assets')}
                    className="group bg-gradient-to-br from-emerald-500/15 to-emerald-600/5 backdrop-blur-md border border-emerald-500/20 rounded-2xl p-5 text-left transition-all duration-300 hover:border-emerald-500/40 hover:shadow-lg hover:shadow-emerald-500/10 cursor-pointer"
                    aria-label={`${t('total_assets')} — ${t('open_portfolio')}`}
                  >
                    <div className="flex items-center gap-3 mb-3">
                      <div className="p-2.5 bg-emerald-500/20 rounded-xl">
                        <TrendingUp className="w-5 h-5 text-emerald-400" />
                      </div>
                      <span className="text-emerald-200 text-sm font-medium">{t('total_assets')}</span>
                    </div>
                    <div className="text-2xl font-bold text-white">{formatCurrency(totalAssets)}</div>
                    <div className="text-xs text-emerald-300/60 mt-1">{state.assets.length} items tracked</div>
                    <div className="text-[11px] text-emerald-300/80 mt-2 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">{t('open_portfolio')}</div>
                  </button>

                  {/* Total Liabilities */}
                  <button
                    type="button"
                    onClick={() => openPortfolio('liabilities')}
                    className="group bg-gradient-to-br from-rose-500/15 to-rose-600/5 backdrop-blur-md border border-rose-500/20 rounded-2xl p-5 text-left transition-all duration-300 hover:border-rose-500/40 hover:shadow-lg hover:shadow-rose-500/10 cursor-pointer"
                    aria-label={`${t('total_liabilities')} — ${t('open_portfolio')}`}
                  >
                    <div className="flex items-center gap-3 mb-3">
                      <div className="p-2.5 bg-rose-500/20 rounded-xl">
                        <TrendingDown className="w-5 h-5 text-rose-400" />
                      </div>
                      <span className="text-rose-200 text-sm font-medium">{t('total_liabilities')}</span>
                    </div>
                    <div className="text-2xl font-bold text-white">{formatCurrency(totalLiabilities)}</div>
                    <div className="text-xs text-rose-300/60 mt-1">{state.liabilities.length} items tracked</div>
                    <div className="text-[11px] text-rose-300/80 mt-2 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">{t('open_portfolio')}</div>
                  </button>

                  {/* Net Worth */}
                  <div className="group bg-gradient-to-br from-indigo-500/15 to-purple-600/10 backdrop-blur-md border border-indigo-500/20 rounded-2xl p-5 transition-all duration-300 hover:border-indigo-500/40 hover:shadow-lg hover:shadow-indigo-500/10">
                    <div className="flex items-center gap-3 mb-3">
                      <div className="p-2.5 bg-indigo-500/20 rounded-xl">
                        <span className="text-indigo-400 font-bold text-lg">₹</span>
                      </div>
                      <span className="text-indigo-200 text-sm font-medium">{t('net_worth')}</span>
                    </div>
                    <div className="text-2xl font-bold text-white">{formatCurrency(netWorth)}</div>
                    {monthChange && (
                      <div className={`flex items-center gap-1 mt-1 text-xs ${monthChange.change >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {monthChange.change >= 0 ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                        <span>{monthChange.change >= 0 ? '+' : ''}{formatCompact(Math.abs(monthChange.change))} ({monthChange.percent.toFixed(1)}%)</span>
                      </div>
                    )}
                    {!monthChange && <div className="text-xs text-indigo-300/60 mt-1">Add snapshots to track changes</div>}
                  </div>
                </div>

                {/* Anumati Multi-Asset Aggregation Strip */}
                <button
                  type="button"
                  onClick={openAnumatiHub}
                  className="w-full text-left flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 rounded-2xl bg-gradient-to-r from-teal-950/60 via-indigo-950/50 to-slate-900/70 border border-teal-500/25 hover:border-teal-400/45 transition-all group"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="p-2.5 rounded-xl bg-teal-500/20 text-teal-300 shrink-0">
                      <Link2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      {aggregatedAssetsSummary.count > 0 ? (
                        <>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-white">
                              Anumati Auto-Aggregation Active
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-400/30 font-semibold">
                              {aggregatedAssetsSummary.count} holdings · {formatCompact(aggregatedAssetsSummary.total)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 mt-0.5 truncate">
                            Aggregated across {aggregatedAssetsSummary.brokers.slice(0, 4).join(', ')}
                            {aggregatedAssetsSummary.brokers.length > 4 ? ` +${aggregatedAssetsSummary.brokers.length - 4} more` : ''}
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="text-sm font-bold text-white">{t('anumati_banner_title')}</div>
                          <p className="text-xs text-slate-400 mt-0.5">{t('anumati_banner_desc')}</p>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-500/20 group-hover:bg-teal-500/30 text-teal-200 text-xs font-semibold shrink-0 transition-colors">
                    {aggregatedAssetsSummary.count > 0 ? 'Manage & Sync' : t('anumati_banner_cta')}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </div>
                </button>

                {/* Runway & monthly expenses */}
                <Runway data={state} onUpdate={updateState} onOpenLiquidAssets={() => openPortfolio('assets', true)} />

                {/* Projections Chart */}
                <Projections data={state} />

                {/* Milestones & Quick Assets */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <Milestones data={state} onUpdate={updateState} />

                  {/* Quick View of Assets */}
                  <div className="bg-white/10 backdrop-blur-md border border-white/10 rounded-2xl overflow-hidden transition-all duration-300 hover:shadow-xl hover:border-white/15 animate-slide-up">
                    <div className="px-6 py-4 border-b border-white/10 flex justify-between items-center bg-white/5">
                      <h3 className="text-lg font-semibold text-white">{t('top_assets')}</h3>
                      <button onClick={() => openPortfolio('assets')} className="text-sm text-indigo-400 hover:text-white transition-colors">
                        Manage →
                      </button>
                    </div>
                    <div className="p-6">
                      <div className="space-y-3">
                        {state.assets
                          .slice()
                          .sort((a, b) => b.value - a.value)
                          .slice(0, 5)
                          .map(asset => (
                            <div key={asset.id} className="flex justify-between items-center text-sm p-3 rounded-xl bg-white/5 hover:bg-white/10 transition-colors">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"></div>
                                <span className="text-slate-300 truncate">{asset.name}</span>
                              </div>
                              <span className="font-mono text-white font-medium shrink-0 ml-2">{formatCurrency(asset.value)}</span>
                            </div>
                          ))}
                        {state.assets.length === 0 && (
                          <div className="text-center py-8">
                            <Wallet className="w-10 h-10 text-slate-600 mx-auto mb-3" />
                            <p className="text-slate-500 text-sm">{t('no_assets_yet')}</p>
                            <button onClick={() => openPortfolio('assets')} className="mt-3 text-sm text-indigo-400 hover:text-white transition-colors">
                              {t('add_first_asset')}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeView === 'assets' && (
              <div className="animate-fade-in">
                <AssetsLiabilities
                  data={state}
                  onUpdate={updateState}
                  initialTab={portfolioTab}
                  highlightLiquid={highlightLiquid}
                  onOpenAnumatiHub={openAnumatiHub}
                />
              </div>
            )}

            {activeView === 'connections' && (
              <div className="animate-fade-in">
                <AnumatiHub
                  data={state}
                  onUpdate={updateState}
                  onOpenPortfolio={() => openPortfolio('assets')}
                />
              </div>
            )}

            {activeView === 'history' && (
              <div className="animate-fade-in">
                <HistoryMachine data={state} onUpdate={updateState} />
              </div>
            )}

          </div>
        </main>

        {/* Mobile Bottom Tab Bar */}
        <div className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-slate-900/90 backdrop-blur-xl border-t border-white/10 px-2 py-1 safe-area-pb">
          <div className="flex justify-around items-center max-w-md mx-auto">
            {[
              { view: 'dashboard' as const, label: t('nav_dashboard'), icon: LayoutDashboard },
              { view: 'assets' as const, label: t('nav_assets'), icon: Wallet },
              { view: 'connections' as const, label: t('nav_connections'), icon: Link2 },
              { view: 'history' as const, label: t('nav_history'), icon: History },
            ].map(({ view, label, icon: Icon }) => (
              <button
                key={view}
                onClick={() => {
                  if (view === 'assets') openPortfolio('assets');
                  else setActiveView(view);
                }}
                className={`flex flex-col items-center gap-1 px-3 py-2 rounded-xl transition-all ${activeView === view
                  ? 'text-indigo-400'
                  : 'text-slate-500 hover:text-slate-300'
                  }`}
              >
                <div className={`p-1.5 rounded-lg transition-all ${activeView === view ? 'bg-indigo-500/20' : ''}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <span className="text-[10px] font-medium">{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Chat Assistant */}
      <ChatBot data={state} onUpdate={updateState} />

      {/* Auto-Snapshot Toast */}
      {showToast && (
        <Toast
          message={t('snapshot_toast')}
          icon="snapshot"
          duration={5000}
          onClose={() => setShowToast(false)}
        />
      )}
    </HashRouter>
  );
};

export default function AppWrapper() {
  return (
    <LanguageProvider>
      <App />
    </LanguageProvider>
  );
}