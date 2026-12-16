import {
  AABackendConfig,
  AAConsentRecord,
  AALinkedAccount,
  RebitFIType,
} from '../../types';
import { RebitAccountPayload, RebitFIBundle } from './rebitParser';

const LOCAL_TOKEN_KEY = 'wt_aa_backend_token';

/** Stored strictly in device localStorage — never synced to Firebase. */
export const getLocalAABackendToken = (): string => {
  try {
    return localStorage.getItem(LOCAL_TOKEN_KEY) || '';
  } catch {
    return '';
  }
};

export const setLocalAABackendToken = (token: string): void => {
  try {
    if (!token.trim()) localStorage.removeItem(LOCAL_TOKEN_KEY);
    else localStorage.setItem(LOCAL_TOKEN_KEY, token.trim());
  } catch {
    // ignore storage errors
  }
};

export interface ConsentCreationResult {
  consentId: string;
  consentHandle: string;
  redirectUrl?: string;
  mode: 'SANDBOX' | 'LIVE_BACKEND';
}

export interface LiveBackendHealth {
  ok: boolean;
  message: string;
  fiuName?: string;
  aaVersion?: string;
}

const buildHeaders = (): Record<string, string> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getLocalAABackendToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
};

const normalizeBaseUrl = (url?: string): string => (url || '').trim().replace(/\/+$/, '');

// ═══════════════════════════════════════════════════════════════════════════
// LIVE FIU / SETU AA / PERFIOS ANUMATI BACKEND ADAPTER
// ═══════════════════════════════════════════════════════════════════════════

export async function testLiveBackendHealth(config: AABackendConfig): Promise<LiveBackendHealth> {
  const baseUrl = normalizeBaseUrl(config.backendBaseUrl);
  if (!baseUrl) {
    return { ok: false, message: 'Enter your FIU / Setu AA backend URL first.' };
  }
  try {
    const res = await fetch(`${baseUrl}/health`, { headers: buildHeaders() });
    if (!res.ok) {
      return { ok: false, message: `Backend returned HTTP ${res.status}` };
    }
    const json = await res.json().catch(() => ({}));
    return {
      ok: true,
      message: json.message || 'Connected to FIU AA Backend',
      fiuName: json.fiuName || config.fiuId || 'Custom FIU',
      aaVersion: json.aaVersion || 'ReBIT 2.0',
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'Could not reach backend (check URL & CORS headers).',
    };
  }
}

export async function createLiveAnumatiConsent(
  config: AABackendConfig,
  params: {
    aaHandle: string;
    fiTypes: RebitFIType[];
    fetchFrequency: AAConsentRecord['fetchFrequency'];
    validityDays: number;
  }
): Promise<ConsentCreationResult> {
  const baseUrl = normalizeBaseUrl(config.backendBaseUrl);
  if (!baseUrl) throw new Error('FIU Backend URL is not configured.');

  const now = new Date();
  const expires = new Date(now.getTime() + params.validityDays * 24 * 60 * 60 * 1000);
  const payload = {
    vua: params.aaHandle,
    aaProvider: 'ANUMATI',
    fiuId: config.fiuId || 'wealth-tracker-fiu',
    fiTypes: params.fiTypes,
    consentMode: params.fetchFrequency === 'ONE_TIME' ? 'VIEW' : 'STORE',
    fetchType: params.fetchFrequency === 'ONE_TIME' ? 'ONETIME' : 'PERIODIC',
    frequency: params.fetchFrequency,
    dataRange: {
      from: new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString(),
      to: now.toISOString(),
    },
    consentExpiry: expires.toISOString(),
    purpose: {
      code: '101',
      text: 'Wealth Management & Multi-Asset Portfolio Aggregation',
    },
    redirectUrl: config.redirectUrl || window.location.href,
  };

  const res = await fetch(`${baseUrl}/consents`, {
    method: 'POST',
    headers: buildHeaders(),
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`FIU consent creation failed (${res.status}): ${errText || res.statusText}`);
  }

  const json = await res.json();
  return {
    consentId: json.consentId || json.id || crypto.randomUUID(),
    consentHandle: json.consentHandle || json.handle || `anumati-${Date.now()}`,
    redirectUrl: json.redirectUrl || json.url,
    mode: 'LIVE_BACKEND',
  };
}

export async function fetchLiveConsentAndFI(
  config: AABackendConfig,
  consentId: string
): Promise<{
  status: AAConsentRecord['status'];
  linkedAccounts: AALinkedAccount[];
  fiBundle: RebitFIBundle;
}> {
  const baseUrl = normalizeBaseUrl(config.backendBaseUrl);
  if (!baseUrl) throw new Error('FIU Backend URL is not configured.');

  const statusRes = await fetch(`${baseUrl}/consents/${encodeURIComponent(consentId)}`, {
    headers: buildHeaders(),
  });
  if (!statusRes.ok) {
    throw new Error(`Failed to fetch consent status (${statusRes.status})`);
  }
  const statusJson = await statusRes.json();
  const status: AAConsentRecord['status'] = statusJson.status || 'ACTIVE';
  if (status !== 'ACTIVE') {
    return {
      status,
      linkedAccounts: Array.isArray(statusJson.linkedAccounts) ? statusJson.linkedAccounts : [],
      fiBundle: { consentId, fetchedAt: Date.now(), accounts: [] },
    };
  }

  const fiRes = await fetch(`${baseUrl}/consents/${encodeURIComponent(consentId)}/fetch`, {
    method: 'POST',
    headers: buildHeaders(),
  });
  if (!fiRes.ok) {
    throw new Error(`FI Data fetch failed (${fiRes.status})`);
  }
  const fiJson = await fiRes.json();
  const accounts: RebitAccountPayload[] = Array.isArray(fiJson.accounts) ? fiJson.accounts : [];
  const linkedAccounts: AALinkedAccount[] = Array.isArray(statusJson.linkedAccounts)
    ? statusJson.linkedAccounts
    : accounts.map(acc => ({
        linkRefNumber: acc.linkRefNumber,
        fipId: acc.fipId,
        fipName: acc.fipName,
        fipCategory: inferFIPCategory(acc.fiType),
        brokerOrInstitution: acc.brokerOrInstitution || acc.fipName,
        maskedAccNumber: acc.maskedAccNumber,
        fiType: acc.fiType,
        holdingsCount: acc.Summary?.Holdings?.Holding?.length || 1,
        lastSyncedAt: Date.now(),
      }));

  return {
    status: 'ACTIVE',
    linkedAccounts,
    fiBundle: {
      consentId,
      fetchedAt: fiJson.fetchedAt || Date.now(),
      accounts,
    },
  };
}

export async function revokeLiveAnumatiConsent(
  config: AABackendConfig,
  consentId: string
): Promise<void> {
  const baseUrl = normalizeBaseUrl(config.backendBaseUrl);
  if (!baseUrl) return;
  await fetch(`${baseUrl}/consents/${encodeURIComponent(consentId)}/revoke`, {
    method: 'POST',
    headers: buildHeaders(),
  }).catch(() => undefined);
}

function inferFIPCategory(fiType: RebitFIType): AALinkedAccount['fipCategory'] {
  if (fiType === 'EQUITIES' || fiType === 'ETF') return 'DEPOSITORY';
  if (fiType === 'MUTUAL_FUNDS') return 'RTA_MF';
  if (fiType === 'DEPOSIT' || fiType === 'TERM_DEPOSIT' || fiType === 'RECURRING_DEPOSIT') return 'BANK';
  if (fiType === 'NPS' || fiType === 'EPF' || fiType === 'PPF') return 'PENSION';
  if (fiType === 'BONDS' || fiType === 'GOVT_SECURITIES' || fiType === 'SGB') return 'BONDS_GOVT';
  return 'INSURANCE';
}

// ═══════════════════════════════════════════════════════════════════════════
// INTERACTIVE ANUMATI SANDBOX SIMULATOR (ReBIT AA v2.0 COMPLIANT PAYLOADS)
// ═══════════════════════════════════════════════════════════════════════════

interface SandboxAccountSpec {
  account: AALinkedAccount;
  buildPayload: (jitterSeed: number) => RebitAccountPayload;
}

const applyMarketJitter = (price: number, seed: number, index: number, enableJitter: boolean): number => {
  if (!enableJitter) return price;
  // Deterministic subtle market tick (-0.8% to +1.1%) on re-sync
  const wave = Math.sin(seed * 0.0001 + index * 1.7) * 0.0095 + 0.0015;
  return parseFloat((price * (1 + wave)).toFixed(2));
};

const SANDBOX_DISCOVERY_CATALOG: SandboxAccountSpec[] = [
  // 1. CDSL Demat — Zerodha Broking (Indian Equities + ETF)
  {
    account: {
      linkRefNumber: 'CDSL-LNK-816004821',
      fipId: 'CDSL',
      fipName: 'CDSL Depository',
      fipCategory: 'DEPOSITORY',
      brokerOrInstitution: 'Zerodha Broking',
      maskedAccNumber: '12081600••••4821',
      fiType: 'EQUITIES',
      accType: 'DEMAT',
      holdingsCount: 5,
      totalValue: 1126450,
    },
    buildPayload: (seed) => {
      const jitter = seed > 0;
      return {
        fipId: 'CDSL',
        fipName: 'CDSL Depository',
        linkRefNumber: 'CDSL-LNK-816004821',
        maskedAccNumber: '12081600••••4821',
        fiType: 'EQUITIES',
        brokerOrInstitution: 'Zerodha',
        Summary: {
          Holdings: {
            Holding: [
              {
                isin: 'INE002A01018',
                issuerName: 'Reliance Industries Ltd',
                symbol: 'RELIANCE',
                units: 120,
                avgTradedPrice: 2410,
                lastTradedPrice: applyMarketJitter(2985, seed, 1, jitter),
                dematId: '12081600••••4821',
                brokerName: 'Zerodha',
              },
              {
                isin: 'INE467B01029',
                issuerName: 'Tata Consultancy Services',
                symbol: 'TCS',
                units: 65,
                avgTradedPrice: 3520,
                lastTradedPrice: applyMarketJitter(4180, seed, 2, jitter),
                dematId: '12081600••••4821',
                brokerName: 'Zerodha',
              },
              {
                isin: 'INE040A01034',
                issuerName: 'HDFC Bank Ltd',
                symbol: 'HDFCBANK',
                units: 140,
                avgTradedPrice: 1510,
                lastTradedPrice: applyMarketJitter(1745, seed, 3, jitter),
                dematId: '12081600••••4821',
                brokerName: 'Zerodha',
              },
              {
                isin: 'INE009A01021',
                issuerName: 'Infosys Ltd',
                symbol: 'INFY',
                units: 90,
                avgTradedPrice: 1465,
                lastTradedPrice: applyMarketJitter(1820, seed, 4, jitter),
                dematId: '12081600••••4821',
                brokerName: 'Zerodha',
              },
              {
                isin: 'INF204KB14I2',
                issuerName: 'Nippon India ETF Nifty BeES',
                symbol: 'NIFTYBEES',
                units: 320,
                avgTradedPrice: 228,
                lastTradedPrice: applyMarketJitter(276.5, seed, 5, jitter),
                dematId: '12081600••••4821',
                brokerName: 'Zerodha',
              },
            ],
          },
        },
      };
    },
  },
  // 2. CDSL Demat — Groww (Second broker aggregated alongside Zerodha!)
  {
    account: {
      linkRefNumber: 'CDSL-LNK-887009134',
      fipId: 'CDSL',
      fipName: 'CDSL Depository',
      fipCategory: 'DEPOSITORY',
      brokerOrInstitution: 'Groww Invest Tech',
      maskedAccNumber: '12088700••••9134',
      fiType: 'EQUITIES',
      accType: 'DEMAT',
      holdingsCount: 3,
      totalValue: 461700,
    },
    buildPayload: (seed) => {
      const jitter = seed > 0;
      return {
        fipId: 'CDSL',
        fipName: 'CDSL Depository',
        linkRefNumber: 'CDSL-LNK-887009134',
        maskedAccNumber: '12088700••••9134',
        fiType: 'EQUITIES',
        brokerOrInstitution: 'Groww',
        Summary: {
          Holdings: {
            Holding: [
              {
                isin: 'INE154A01025',
                issuerName: 'ITC Ltd',
                symbol: 'ITC',
                units: 350,
                avgTradedPrice: 385,
                lastTradedPrice: applyMarketJitter(492, seed, 6, jitter),
                dematId: '12088700••••9134',
                brokerName: 'Groww',
              },
              {
                isin: 'INE296A01024',
                issuerName: 'Bajaj Finance Ltd',
                symbol: 'BAJFINANCE',
                units: 25,
                avgTradedPrice: 6780,
                lastTradedPrice: applyMarketJitter(7460, seed, 7, jitter),
                dematId: '12088700••••9134',
                brokerName: 'Groww',
              },
              {
                isin: 'INE044A01036',
                issuerName: 'Sun Pharmaceutical Ind.',
                symbol: 'SUNPHARMA',
                units: 55,
                avgTradedPrice: 1340,
                lastTradedPrice: applyMarketJitter(1872.7, seed, 8, jitter),
                dematId: '12088700••••9134',
                brokerName: 'Groww',
              },
            ],
          },
        },
      };
    },
  },
  // 3. NSDL Demat — ICICI Direct (Third broker, different depository!)
  {
    account: {
      linkRefNumber: 'NSDL-LNK-302902774',
      fipId: 'NSDL',
      fipName: 'NSDL Depository',
      fipCategory: 'DEPOSITORY',
      brokerOrInstitution: 'ICICI Direct',
      maskedAccNumber: 'IN302902••••7742',
      fiType: 'EQUITIES',
      accType: 'DEMAT',
      holdingsCount: 2,
      totalValue: 332800,
    },
    buildPayload: (seed) => {
      const jitter = seed > 0;
      return {
        fipId: 'NSDL',
        fipName: 'NSDL Depository',
        linkRefNumber: 'NSDL-LNK-302902774',
        maskedAccNumber: 'IN302902••••7742',
        fiType: 'EQUITIES',
        brokerOrInstitution: 'ICICI Direct',
        Summary: {
          Holdings: {
            Holding: [
              {
                isin: 'INE090A01021',
                issuerName: 'ICICI Bank Ltd',
                symbol: 'ICICIBANK',
                units: 160,
                avgTradedPrice: 980,
                lastTradedPrice: applyMarketJitter(1315, seed, 9, jitter),
                dematId: 'IN302902••••7742',
                brokerName: 'ICICI Direct',
              },
              {
                isin: 'INE018A01030',
                issuerName: 'Larsen & Toubro Ltd',
                symbol: 'LT',
                units: 32,
                avgTradedPrice: 3120,
                lastTradedPrice: applyMarketJitter(3825, seed, 10, jitter),
                dematId: 'IN302902••••7742',
                brokerName: 'ICICI Direct',
              },
            ],
          },
        },
      };
    },
  },
  // 4. CAMS RTA Mutual Funds
  {
    account: {
      linkRefNumber: 'CAMS-LNK-10982231',
      fipId: 'CAMS-RTA',
      fipName: 'CAMS Mutual Funds',
      fipCategory: 'RTA_MF',
      brokerOrInstitution: 'CAMS RTA',
      maskedAccNumber: 'FOLIO••••2231',
      fiType: 'MUTUAL_FUNDS',
      accType: 'MF_FOLIO',
      holdingsCount: 2,
      totalValue: 882400,
    },
    buildPayload: (seed) => {
      const jitter = seed > 0;
      return {
        fipId: 'CAMS-RTA',
        fipName: 'CAMS Mutual Funds',
        linkRefNumber: 'CAMS-LNK-10982231',
        maskedAccNumber: 'FOLIO••••2231',
        fiType: 'MUTUAL_FUNDS',
        brokerOrInstitution: 'CAMS',
        Summary: {
          Holdings: {
            Holding: [
              {
                isin: 'INF879O01027',
                amc: 'PPFAS Mutual Fund',
                schemeName: 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth',
                schemeCode: 122639,
                folioNo: '1098••••2231',
                closingUnits: 6420.5,
                nav: applyMarketJitter(84.8, seed, 11, jitter),
                costValue: 410000,
                registrar: 'CAMS',
              },
              {
                isin: 'INF179K01XQ0',
                amc: 'HDFC Mutual Fund',
                schemeName: 'HDFC Mid-Cap Opportunities Fund - Direct Plan - Growth',
                schemeCode: 118989,
                folioNo: '1842••••6609',
                closingUnits: 1740.25,
                nav: applyMarketJitter(194.2, seed, 12, jitter),
                costValue: 255000,
                registrar: 'CAMS',
              },
            ],
          },
        },
      };
    },
  },
  // 5. KFintech RTA Mutual Funds
  {
    account: {
      linkRefNumber: 'KFIN-LNK-55409112',
      fipId: 'KFINTECH-RTA',
      fipName: 'KFintech Mutual Funds',
      fipCategory: 'RTA_MF',
      brokerOrInstitution: 'KFintech RTA',
      maskedAccNumber: 'FOLIO••••9112',
      fiType: 'MUTUAL_FUNDS',
      accType: 'MF_FOLIO',
      holdingsCount: 2,
      totalValue: 518600,
    },
    buildPayload: (seed) => {
      const jitter = seed > 0;
      return {
        fipId: 'KFINTECH-RTA',
        fipName: 'KFintech Mutual Funds',
        linkRefNumber: 'KFIN-LNK-55409112',
        maskedAccNumber: 'FOLIO••••9112',
        fiType: 'MUTUAL_FUNDS',
        brokerOrInstitution: 'KFintech',
        Summary: {
          Holdings: {
            Holding: [
              {
                isin: 'INF966L01689',
                amc: 'Quant Mutual Fund',
                schemeName: 'Quant Small Cap Fund - Direct Plan - Growth',
                schemeCode: 120828,
                folioNo: '5102••••9112',
                closingUnits: 1185.4,
                nav: applyMarketJitter(268.5, seed, 13, jitter),
                costValue: 225000,
                registrar: 'KFintech',
              },
              {
                isin: 'INF769K01AX2',
                amc: 'Mirae Asset Mutual Fund',
                schemeName: 'Mirae Asset Large Cap Fund - Direct Plan - Growth',
                schemeCode: 118825,
                folioNo: '7991••••4028',
                closingUnits: 1712.8,
                nav: applyMarketJitter(117.0, seed, 14, jitter),
                costValue: 162000,
                registrar: 'KFintech',
              },
            ],
          },
        },
      };
    },
  },
  // 6. HDFC Bank Savings Account
  {
    account: {
      linkRefNumber: 'HDFC-SAV-4490',
      fipId: 'HDFC-FIP',
      fipName: 'HDFC Bank',
      fipCategory: 'BANK',
      brokerOrInstitution: 'HDFC Bank',
      maskedAccNumber: 'XXXX4490',
      fiType: 'DEPOSIT',
      accType: 'SAVINGS',
      holdingsCount: 1,
      totalValue: 285400,
    },
    buildPayload: () => ({
      fipId: 'HDFC-FIP',
      fipName: 'HDFC Bank',
      linkRefNumber: 'HDFC-SAV-4490',
      maskedAccNumber: 'XXXX4490',
      fiType: 'DEPOSIT',
      brokerOrInstitution: 'HDFC Bank',
      Summary: {
        currentBalance: 285400,
        branch: 'Koramangala Bengaluru',
        ifscCode: 'HDFC0000053',
        accountType: 'SAVINGS',
      },
    }),
  },
  // 7. HDFC Bank Fixed Deposit
  {
    account: {
      linkRefNumber: 'HDFC-FD-8821',
      fipId: 'HDFC-FIP',
      fipName: 'HDFC Bank',
      fipCategory: 'BANK',
      brokerOrInstitution: 'HDFC Bank',
      maskedAccNumber: 'FD••••8821',
      fiType: 'TERM_DEPOSIT',
      accType: 'FD',
      holdingsCount: 1,
      totalValue: 538500,
    },
    buildPayload: () => ({
      fipId: 'HDFC-FIP',
      fipName: 'HDFC Bank',
      linkRefNumber: 'HDFC-FD-8821',
      maskedAccNumber: 'FD••••8821',
      fiType: 'TERM_DEPOSIT',
      brokerOrInstitution: 'HDFC Bank',
      Summary: {
        currentValue: 538500,
        principalAmount: 500000,
        interestRate: 7.4,
        maturityDate: '2027-08-15',
        maturityAmount: 576800,
      },
    }),
  },
  // 8. SBI Savings Account
  {
    account: {
      linkRefNumber: 'SBI-SAV-9012',
      fipId: 'SBI-FIP',
      fipName: 'State Bank of India',
      fipCategory: 'BANK',
      brokerOrInstitution: 'SBI',
      maskedAccNumber: 'XXXX9012',
      fiType: 'DEPOSIT',
      accType: 'SAVINGS',
      holdingsCount: 1,
      totalValue: 142800,
    },
    buildPayload: () => ({
      fipId: 'SBI-FIP',
      fipName: 'State Bank of India',
      linkRefNumber: 'SBI-SAV-9012',
      maskedAccNumber: 'XXXX9012',
      fiType: 'DEPOSIT',
      brokerOrInstitution: 'SBI',
      Summary: {
        currentBalance: 142800,
        branch: 'Jubilee Hills Hyderabad',
        ifscCode: 'SBIN0011663',
        accountType: 'SAVINGS',
      },
    }),
  },
  // 9. Protean NPS CRA
  {
    account: {
      linkRefNumber: 'PROTEAN-NPS-110092',
      fipId: 'PROTEAN-NPS',
      fipName: 'Protean eGov NPS CRA',
      fipCategory: 'PENSION',
      brokerOrInstitution: 'Protean CRA',
      maskedAccNumber: 'PRAN••••4819',
      fiType: 'NPS',
      accType: 'NPS_TIER_1_2',
      holdingsCount: 1,
      totalValue: 645000,
    },
    buildPayload: () => ({
      fipId: 'PROTEAN-NPS',
      fipName: 'Protean eGov NPS CRA',
      linkRefNumber: 'PROTEAN-NPS-110092',
      maskedAccNumber: 'PRAN••••4819',
      fiType: 'NPS',
      brokerOrInstitution: 'Protean CRA',
      Summary: {
        pran: '1100••••4819',
        currentValue: 645000,
        tier1Value: 560000,
        tier2Value: 85000,
        investedValue: 480000,
      },
    }),
  },
  // 10. SBI PPF Account
  {
    account: {
      linkRefNumber: 'SBI-PPF-3309',
      fipId: 'SBI-FIP',
      fipName: 'State Bank of India',
      fipCategory: 'PENSION',
      brokerOrInstitution: 'SBI PPF',
      maskedAccNumber: 'PPF••••3309',
      fiType: 'PPF',
      accType: 'PPF',
      holdingsCount: 1,
      totalValue: 492000,
    },
    buildPayload: () => ({
      fipId: 'SBI-FIP',
      fipName: 'State Bank of India',
      linkRefNumber: 'SBI-PPF-3309',
      maskedAccNumber: 'PPF••••3309',
      fiType: 'PPF',
      brokerOrInstitution: 'SBI',
      Summary: {
        currentValue: 492000,
        investedValue: 390000,
      },
    }),
  },
  // 11. RBI Retail Direct (SGB + G-Sec)
  {
    account: {
      linkRefNumber: 'RBI-RD-77201',
      fipId: 'RBI-RETAIL-DIRECT',
      fipName: 'RBI Retail Direct',
      fipCategory: 'BONDS_GOVT',
      brokerOrInstitution: 'RBI Retail Direct',
      maskedAccNumber: 'RDG••••77201',
      fiType: 'GOVT_SECURITIES',
      accType: 'GILT',
      holdingsCount: 2,
      totalValue: 416000,
    },
    buildPayload: (seed) => {
      const jitter = seed > 0;
      return {
        fipId: 'RBI-RETAIL-DIRECT',
        fipName: 'RBI Retail Direct',
        linkRefNumber: 'RBI-RD-77201',
        maskedAccNumber: 'RDG••••77201',
        fiType: 'GOVT_SECURITIES',
        brokerOrInstitution: 'RBI Retail Direct',
        Summary: {
          Holdings: {
            Holding: [
              {
                isin: 'IN0020230150',
                issuerName: 'Sovereign Gold Bond 2023-24 Series III',
                symbol: 'SGBDEC31III',
                units: 24,
                avgTradedPrice: 6149,
                lastTradedPrice: applyMarketJitter(8920, seed, 15, jitter),
                couponRate: 2.5,
                maturityDate: '2031-12-28',
                isSGB: true,
                dematId: 'RDG••••77201',
              },
              {
                isin: 'IN0020230085',
                issuerName: '7.18% GOI Government Security 2033',
                symbol: '718GS2033',
                units: 2000,
                avgTradedPrice: 100.1,
                lastTradedPrice: 101.2,
                couponRate: 7.18,
                maturityDate: '2033-08-14',
                isSGB: false,
                dematId: 'RDG••••77201',
              },
            ],
          },
        },
      };
    },
  },
  // 12. HDFC Life Insurance
  {
    account: {
      linkRefNumber: 'HDFCLIFE-POL-6182',
      fipId: 'HDFCLIFE-FIP',
      fipName: 'HDFC Life Insurance',
      fipCategory: 'INSURANCE',
      brokerOrInstitution: 'HDFC Life',
      maskedAccNumber: 'POL••••6182',
      fiType: 'INSURANCE_POLICIES',
      accType: 'ULIP',
      holdingsCount: 1,
      totalValue: 265000,
    },
    buildPayload: () => ({
      fipId: 'HDFCLIFE-FIP',
      fipName: 'HDFC Life Insurance',
      linkRefNumber: 'HDFCLIFE-POL-6182',
      maskedAccNumber: 'POL••••6182',
      fiType: 'INSURANCE_POLICIES',
      brokerOrInstitution: 'HDFC Life',
      Summary: {
        policyName: 'HDFC Life Click 2 Wealth ULIP',
        policyNumber: 'POL••••6182',
        sumAssured: 2500000,
        surrenderValue: 265000,
        premiumAmount: 60000,
        investedValue: 240000,
      },
    }),
  },
];

/**
 * Simulates Anumati FIP account discovery for the selected FI types.
 */
export async function discoverSandboxAccounts(fiTypes: RebitFIType[]): Promise<AALinkedAccount[]> {
  await new Promise(r => setTimeout(r, 650));
  const wanted = new Set(fiTypes);
  // Treat ETF as covered by EQUITIES demat discovery, and SGB/BONDS by GOVT_SECURITIES
  if (wanted.has('ETF')) wanted.add('EQUITIES');
  if (wanted.has('SGB') || wanted.has('BONDS')) wanted.add('GOVT_SECURITIES');
  if (wanted.has('EPF')) wanted.add('PPF');

  return SANDBOX_DISCOVERY_CATALOG
    .filter(spec => wanted.has(spec.account.fiType))
    .map(spec => ({ ...spec.account }));
}

/**
 * Fetches ReBIT AA v2.0 FI payloads for the chosen linked accounts in Sandbox mode.
 */
export async function fetchSandboxFIBundle(
  consentId: string,
  linkedAccounts: AALinkedAccount[],
  isRefresh = false
): Promise<RebitFIBundle> {
  await new Promise(r => setTimeout(r, isRefresh ? 700 : 950));
  const wantedRefs = new Set(linkedAccounts.map(a => a.linkRefNumber));
  const seed = isRefresh ? Date.now() : 0;

  const accounts: RebitAccountPayload[] = SANDBOX_DISCOVERY_CATALOG
    .filter(spec => wantedRefs.has(spec.account.linkRefNumber))
    .map(spec => spec.buildPayload(seed));

  return {
    consentId,
    fetchedAt: Date.now(),
    accounts,
  };
}
