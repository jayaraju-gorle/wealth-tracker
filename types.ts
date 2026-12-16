export type AssetType = 'CASH' | 'SAVINGS_ACCOUNT' | 'MUTUAL_FUND' | 'STOCK' | 'REAL_ESTATE' | 'GOLD' | 'DIGITAL_GOLD' | 'SILVER' | 'FD' | 'EPF_PPF' | 'NPS' | 'INSURANCE' | 'BONDS' | 'CRYPTO' | 'VEHICLE' | 'ESOPS' | 'LENDING' | 'OTHER';
export type LiabilityType = 'HOME_LOAN' | 'MORTGAGE' | 'CAR_LOAN' | 'VEHICLE_LOAN' | 'EDUCATION_LOAN' | 'PERSONAL_LOAN' | 'BUSINESS_LOAN' | 'GOLD_LOAN' | 'CREDIT_CARD' | 'OTHER';
export type MilestoneTrackingMode = 'net_worth' | 'liquid_assets' | 'total_assets';

// Asset types considered liquid (easily accessible for emergencies)
export const LIQUID_ASSET_TYPES: AssetType[] = ['CASH', 'SAVINGS_ACCOUNT', 'MUTUAL_FUND', 'STOCK', 'FD', 'BONDS', 'CRYPTO', 'DIGITAL_GOLD'];

export const isGramPricedAssetType = (type: AssetType) =>
  type === 'GOLD' || type === 'DIGITAL_GOLD' || type === 'SILVER';

/** Paytm/Groww digital gold is liquid; SGB and jewellery stay GOLD. */
export const reclassifyAssetType = (type: string, name?: string): AssetType => {
  if (type === 'GOLD' && /digital\s*gold/i.test(name || '')) return 'DIGITAL_GOLD';
  return type as AssetType;
};

export type AssetSourceType = 'MANUAL' | 'ANUMATI_AA' | 'CAS_IMPORT' | 'BROKER_CSV';

/** Standard ReBIT / Sahamati Account Aggregator v2.0 Financial Information Types */
export type RebitFIType =
  | 'EQUITIES'
  | 'MUTUAL_FUNDS'
  | 'ETF'
  | 'DEPOSIT'
  | 'TERM_DEPOSIT'
  | 'RECURRING_DEPOSIT'
  | 'NPS'
  | 'EPF'
  | 'PPF'
  | 'BONDS'
  | 'GOVT_SECURITIES'
  | 'SGB'
  | 'INSURANCE_POLICIES';

export type FIPCategory =
  | 'DEPOSITORY'
  | 'RTA_MF'
  | 'BANK'
  | 'PENSION'
  | 'BONDS_GOVT'
  | 'INSURANCE';

export interface AssetAggregationMeta {
  source: AssetSourceType;
  aaProvider?: 'ANUMATI' | 'CUSTOM_AA';
  fipId?: string;             // e.g. 'CDSL', 'NSDL', 'CAMS-RTA', 'HDFC-FIP'
  fipName?: string;           // e.g. 'CDSL Demat', 'HDFC Bank'
  brokerName?: string;        // e.g. 'Zerodha', 'Groww', 'ICICI Direct'
  fiType?: RebitFIType;
  isin?: string;              // e.g. 'INE002A01018'
  symbol?: string;            // e.g. 'RELIANCE'
  folioOrDemat?: string;      // Masked demat/folio/account number
  consentId?: string;         // Linked Anumati consent ID
  investedValue?: number;     // Cost basis for unrealized P&L
  avgBuyPrice?: number;       // Average buy price per share/unit
  lastSyncedAt?: number;      // Epoch ms
  externalKey?: string;       // Deterministic key for idempotent re-sync upsert
}

export type AAConsentStatus = 'PENDING' | 'ACTIVE' | 'PAUSED' | 'REVOKED' | 'EXPIRED';

export interface AALinkedAccount {
  linkRefNumber: string;
  fipId: string;
  fipName: string;
  fipCategory: FIPCategory;
  brokerOrInstitution: string;
  maskedAccNumber: string;
  fiType: RebitFIType;
  accType?: string;
  holdingsCount?: number;
  totalValue?: number;
  lastSyncedAt?: number;
}

export interface AAConsentRecord {
  id: string;
  consentHandle: string;
  aaHandle: string;           // e.g. '9876543210@anumati'
  aaProvider: 'ANUMATI';
  mode: 'SANDBOX' | 'LIVE_BACKEND';
  status: AAConsentStatus;
  fiTypes: RebitFIType[];
  linkedAccounts: AALinkedAccount[];
  createdAt: number;
  expiresAt: number;
  lastFetchedAt?: number;
  fetchFrequency: 'ONE_TIME' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
  purposeText: string;
  syncedAssetCount: number;
}

export interface AABackendConfig {
  mode: 'SANDBOX' | 'LIVE_BACKEND';
  backendBaseUrl?: string;    // Pluggable FIU / Setu AA / Perfios Anumati proxy URL
  fiuId?: string;             // FIU entity ID or Setu product instance ID
  redirectUrl?: string;       // Return URL after Anumati webview approval
}

export interface Attachment {
  id: string;
  name: string;
  url: string;
  type: 'document' | 'image' | 'link';
}

export interface Asset {
  id: string;
  name: string;
  value: number;
  type: AssetType;
  growthRate: number; // Annual percentage expected
  // Smart pricing (optional)
  schemeCode?: number;        // MF: AMFI scheme code
  units?: number;             // MF: units held
  navPerUnit?: number;        // MF: last fetched NAV
  quantity?: number;          // Stock / Gold / Silver: quantity or grams
  pricePerUnit?: number;      // Stock / Gold / Silver: price per share/gram
  valuationMode?: 'manual' | 'smart';
  // SIP tracking (optional, MF only)
  sipAmount?: number;         // Monthly SIP amount in ₹
  sipDay?: number;            // Day of month (1-28, default 5)
  lastSipLogDate?: string;    // ISO date of last logged SIP
  // Coupon / rent / interest received each month (does not compound in projections)
  monthlyIncome?: number;
  // Tracking metadata (optional)
  trackingUrl?: string;       // Portal URL (e.g., https://kuvera.in)
  trackingUsername?: string;  // Login username/email
  trackingPassword?: string;  // Login password
  notes?: string;             // Free-form notes
  location?: string;           // Real estate: address or Google Maps link
  attachments?: Attachment[];   // Documents, images, links
  // Account Aggregator (Anumati) / CAS / Broker aggregation metadata
  aggregation?: AssetAggregationMeta;
}

export interface Liability {
  id: string;
  name: string;
  value: number;
  type: LiabilityType;
  interestRate: number; // Annual percentage
  // Tracking metadata (optional)
  trackingUrl?: string;
  trackingUsername?: string;
  trackingPassword?: string;
  notes?: string;
  attachments?: Attachment[];   // Documents, images, links
}

export interface Snapshot {
  id: string;
  date: string; // ISO Date YYYY-MM-DD
  netWorth: number;
  note?: string;
  isManual?: boolean;
}

export interface Milestone {
  id: string;
  name: string;
  targetAmount: number;
  color: string;
  trackingMode: MilestoneTrackingMode;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  amount: number; // monthly ₹
}

export interface AppState {
  familyId: string | null;
  assets: Asset[];
  liabilities: Liability[];
  monthlyContribution: number;
  snapshots: Snapshot[];
  milestones: Milestone[];
  expenses: ExpenseCategory[];
  lastUpdated: number;
  themeColor: string;
  sharedGeminiKey?: string;
  // Account Aggregator (Anumati) consents & backend config
  aaConsents?: AAConsentRecord[];
  aaConfig?: AABackendConfig;
}

export const INITIAL_STATE: AppState = {
  familyId: null,
  assets: [],
  liabilities: [],
  monthlyContribution: 25000, // Reasonable SIP amount
  snapshots: [],
  expenses: [],
  milestones: [
    { id: '1', name: 'Emergency Fund', targetAmount: 500000, color: '#10b981', trackingMode: 'liquid_assets' },
    { id: '2', name: 'Home Down Payment', targetAmount: 5000000, color: '#3b82f6', trackingMode: 'net_worth' }
  ],
  lastUpdated: 0, // Set to 0 so cloud data (always > 0) will override initial empty state
  themeColor: 'blue',
  aaConsents: [],
  aaConfig: { mode: 'SANDBOX' },
};