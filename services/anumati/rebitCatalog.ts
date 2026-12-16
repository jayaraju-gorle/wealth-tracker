import { AssetType, FIPCategory, RebitFIType } from '../../types';

export interface AggregationPillar {
  id: string;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
  fiTypes: RebitFIType[];
  assetTypes: AssetType[];
  fipExamples: string[];
  accentColor: string;
}

/**
 * Six major Indian wealth aggregation pillars supported via Anumati (Perfios AA)
 * under the RBI / Sahamati ReBIT Account Aggregator v2.0 specification.
 */
export const ANUMATI_ASSET_PILLARS: AggregationPillar[] = [
  {
    id: 'indian_stocks',
    label: 'Indian Stocks & ETFs',
    shortLabel: 'Stocks & ETFs',
    icon: '📈',
    description: 'Aggregate all demat shares across Zerodha, Groww, Upstox, ICICI Direct & more in one shot via CDSL & NSDL.',
    fiTypes: ['EQUITIES', 'ETF'],
    assetTypes: ['STOCK'],
    fipExamples: ['CDSL', 'NSDL'],
    accentColor: '#f59e0b',
  },
  {
    id: 'mutual_funds',
    label: 'Mutual Funds',
    shortLabel: 'Mutual Funds',
    icon: '📊',
    description: 'Direct & regular MF folios across all AMCs aggregated from CAMS & KFintech RTAs.',
    fiTypes: ['MUTUAL_FUNDS'],
    assetTypes: ['MUTUAL_FUND'],
    fipExamples: ['CAMS RTA', 'KFintech RTA'],
    accentColor: '#6366f1',
  },
  {
    id: 'banking_fds',
    label: 'Bank Accounts & FDs',
    shortLabel: 'Bank & FDs',
    icon: '🏦',
    description: 'Live savings balances, term deposits & recurring deposits across major Indian banks.',
    fiTypes: ['DEPOSIT', 'TERM_DEPOSIT', 'RECURRING_DEPOSIT'],
    assetTypes: ['SAVINGS_ACCOUNT', 'FD'],
    fipExamples: ['HDFC Bank', 'ICICI Bank', 'SBI', 'Axis', 'Kotak'],
    accentColor: '#10b981',
  },
  {
    id: 'retirement',
    label: 'NPS & Retirement',
    shortLabel: 'NPS / EPF',
    icon: '🎯',
    description: 'NPS Tier I & Tier II corpus via Protean / KFintech CRA plus PPF/EPF passbook balances.',
    fiTypes: ['NPS', 'PPF', 'EPF'],
    assetTypes: ['NPS', 'EPF_PPF'],
    fipExamples: ['Protean CRA', 'KFintech CRA', 'EPFO'],
    accentColor: '#8b5cf6',
  },
  {
    id: 'bonds_sgb',
    label: 'Bonds, G-Secs & SGBs',
    shortLabel: 'Bonds & SGBs',
    icon: '📜',
    description: 'Sovereign Gold Bonds, corporate NCDs, RBI Floating Rate Bonds & Treasury Bills.',
    fiTypes: ['BONDS', 'GOVT_SECURITIES', 'SGB'],
    assetTypes: ['BONDS', 'GOLD'],
    fipExamples: ['RBI Retail Direct', 'CDSL/NSDL Bonds'],
    accentColor: '#2dd4bf',
  },
  {
    id: 'insurance',
    label: 'Insurance & ULIPs',
    shortLabel: 'Insurance',
    icon: '🛡️',
    description: 'Endowment, money-back & ULIP surrender/fund values from IRDAI-regulated insurers.',
    fiTypes: ['INSURANCE_POLICIES'],
    assetTypes: ['INSURANCE'],
    fipExamples: ['LIC', 'HDFC Life', 'ICICI Pru Life'],
    accentColor: '#f472b6',
  },
];

export interface FIPDefinition {
  fipId: string;
  fipName: string;
  category: FIPCategory;
  fiTypes: RebitFIType[];
  badge: string;
}

export const INDIAN_FIP_CATALOG: FIPDefinition[] = [
  { fipId: 'CDSL', fipName: 'CDSL Depository', category: 'DEPOSITORY', fiTypes: ['EQUITIES', 'ETF', 'SGB', 'BONDS'], badge: 'CDSL' },
  { fipId: 'NSDL', fipName: 'NSDL Depository', category: 'DEPOSITORY', fiTypes: ['EQUITIES', 'ETF', 'SGB', 'BONDS'], badge: 'NSDL' },
  { fipId: 'CAMS-RTA', fipName: 'CAMS Mutual Funds', category: 'RTA_MF', fiTypes: ['MUTUAL_FUNDS'], badge: 'CAMS' },
  { fipId: 'KFINTECH-RTA', fipName: 'KFintech Mutual Funds', category: 'RTA_MF', fiTypes: ['MUTUAL_FUNDS'], badge: 'KFintech' },
  { fipId: 'HDFC-FIP', fipName: 'HDFC Bank', category: 'BANK', fiTypes: ['DEPOSIT', 'TERM_DEPOSIT', 'RECURRING_DEPOSIT'], badge: 'HDFC' },
  { fipId: 'ICICI-FIP', fipName: 'ICICI Bank', category: 'BANK', fiTypes: ['DEPOSIT', 'TERM_DEPOSIT', 'RECURRING_DEPOSIT'], badge: 'ICICI' },
  { fipId: 'SBI-FIP', fipName: 'State Bank of India', category: 'BANK', fiTypes: ['DEPOSIT', 'TERM_DEPOSIT', 'PPF'], badge: 'SBI' },
  { fipId: 'AXIS-FIP', fipName: 'Axis Bank', category: 'BANK', fiTypes: ['DEPOSIT', 'TERM_DEPOSIT'], badge: 'Axis' },
  { fipId: 'KOTAK-FIP', fipName: 'Kotak Mahindra Bank', category: 'BANK', fiTypes: ['DEPOSIT', 'TERM_DEPOSIT'], badge: 'Kotak' },
  { fipId: 'PROTEAN-NPS', fipName: 'Protean eGov NPS CRA', category: 'PENSION', fiTypes: ['NPS'], badge: 'Protean NPS' },
  { fipId: 'RBI-RETAIL-DIRECT', fipName: 'RBI Retail Direct', category: 'BONDS_GOVT', fiTypes: ['GOVT_SECURITIES', 'SGB', 'BONDS'], badge: 'RBI Direct' },
  { fipId: 'HDFCLIFE-FIP', fipName: 'HDFC Life Insurance', category: 'INSURANCE', fiTypes: ['INSURANCE_POLICIES'], badge: 'HDFC Life' },
  { fipId: 'LIC-FIP', fipName: 'LIC of India', category: 'INSURANCE', fiTypes: ['INSURANCE_POLICIES'], badge: 'LIC' },
];

export const mapFITypeToAssetType = (fiType: RebitFIType, issuerOrName?: string): AssetType => {
  const lower = (issuerOrName || '').toLowerCase();
  if (fiType === 'SGB' || /sovereign\s*gold|\bsgb(?:\b|[a-z]{3}\d{2}|\d{2})/i.test(lower)) return 'GOLD';
  switch (fiType) {
    case 'EQUITIES':
    case 'ETF':
      return 'STOCK';
    case 'MUTUAL_FUNDS':
      return 'MUTUAL_FUND';
    case 'DEPOSIT':
      return 'SAVINGS_ACCOUNT';
    case 'TERM_DEPOSIT':
    case 'RECURRING_DEPOSIT':
      return 'FD';
    case 'NPS':
      return 'NPS';
    case 'EPF':
    case 'PPF':
      return 'EPF_PPF';
    case 'BONDS':
    case 'GOVT_SECURITIES':
      return 'BONDS';
    case 'INSURANCE_POLICIES':
      return 'INSURANCE';
    default:
      return 'OTHER';
  }
};

export const defaultGrowthRateForAssetType = (type: AssetType): number => {
  switch (type) {
    case 'STOCK':
      return 0.13;
    case 'MUTUAL_FUND':
      return 0.12;
    case 'NPS':
      return 0.10;
    case 'EPF_PPF':
      return 0.0825;
    case 'GOLD':
    case 'DIGITAL_GOLD':
      return 0.10;
    case 'BONDS':
      return 0.075;
    case 'FD':
      return 0.07;
    case 'INSURANCE':
      return 0.06;
    case 'SAVINGS_ACCOUNT':
      return 0.035;
    default:
      return 0.06;
  }
};

export const formatFITypeLabel = (fiType: RebitFIType): string => {
  const map: Record<RebitFIType, string> = {
    EQUITIES: 'Equities',
    MUTUAL_FUNDS: 'Mutual Funds',
    ETF: 'ETFs',
    DEPOSIT: 'Savings A/C',
    TERM_DEPOSIT: 'Fixed Deposits',
    RECURRING_DEPOSIT: 'Recurring Deposits',
    NPS: 'NPS',
    EPF: 'EPF',
    PPF: 'PPF',
    BONDS: 'Bonds',
    GOVT_SECURITIES: 'Govt Securities',
    SGB: 'Sovereign Gold Bonds',
    INSURANCE_POLICIES: 'Insurance',
  };
  return map[fiType] || fiType;
};
