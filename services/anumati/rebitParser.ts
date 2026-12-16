import { Asset, AssetSourceType, RebitFIType } from '../../types';
import { defaultGrowthRateForAssetType, mapFITypeToAssetType } from './rebitCatalog';

/**
 * Standard ReBIT Account Aggregator v2.0 FI Data Structures
 * Compatible with Sahamati / Perfios Anumati / Setu AA FI Fetch responses.
 */
export interface RebitEquityHolding {
  isin: string;
  isinDescription?: string;
  issuerName: string;
  symbol?: string;
  units: number;
  lastTradedPrice: number;
  avgTradedPrice?: number;
  dematId?: string;
  brokerName?: string;
  investmentValue?: number;
  currentValue?: number;
}

export interface RebitMFHolding {
  isin?: string;
  amc?: string;
  schemeName: string;
  schemeCode?: number | string;
  folioNo?: string;
  closingUnits: number;
  nav: number;
  costValue?: number;
  currentValue?: number;
  registrar?: string;
}

export interface RebitBondHolding {
  isin: string;
  issuerName: string;
  symbol?: string;
  units: number;
  lastTradedPrice: number;
  avgTradedPrice?: number;
  couponRate?: number;
  maturityDate?: string;
  isSGB?: boolean;
  dematId?: string;
}

export interface RebitAccountPayload {
  fipId: string;
  fipName: string;
  linkRefNumber: string;
  maskedAccNumber: string;
  fiType: RebitFIType;
  brokerOrInstitution?: string;
  Summary?: {
    currentBalance?: number;
    currentValue?: number;
    principalAmount?: number;
    interestRate?: number;
    maturityDate?: string;
    maturityAmount?: number;
    branch?: string;
    ifscCode?: string;
    accountType?: string;
    // NPS / EPF / PPF
    pran?: string;
    tier1Value?: number;
    tier2Value?: number;
    investedValue?: number;
    // Insurance
    policyName?: string;
    policyNumber?: string;
    sumAssured?: number;
    surrenderValue?: number;
    premiumAmount?: number;
    // Demat / MF / Bond Holdings
    Holdings?: {
      Holding?: Array<RebitEquityHolding | RebitMFHolding | RebitBondHolding>;
    };
  };
}

export interface RebitFIBundle {
  consentId: string;
  fetchedAt: number;
  accounts: RebitAccountPayload[];
}

export interface ReconciliationResult {
  mergedAssets: Asset[];
  addedCount: number;
  updatedCount: number;
  unchangedCount: number;
  totalImportedValue: number;
  byCategory: Record<string, { count: number; value: number }>;
}

const normalizeKeyPart = (v?: string): string =>
  (v || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');

/**
 * Converts a standard ReBIT AA v2.0 FI JSON bundle into Wealth Tracker Asset objects
 * with full aggregation metadata (FIP, Broker, ISIN, masked demat/folio, invested value, externalKey).
 */
export function parseRebitFIBundleToAssets(
  bundle: RebitFIBundle,
  source: AssetSourceType = 'ANUMATI_AA'
): Asset[] {
  const results: Asset[] = [];
  const syncedAt = bundle.fetchedAt || Date.now();

  for (const acc of bundle.accounts || []) {
    const fipId = acc.fipId || 'UNKNOWN-FIP';
    const fipName = acc.fipName || fipId;
    const institution = acc.brokerOrInstitution || fipName;
    const summary = acc.Summary || {};

    if (acc.fiType === 'EQUITIES' || acc.fiType === 'ETF') {
      const holdings = (summary.Holdings?.Holding || []) as RebitEquityHolding[];
      for (const h of holdings) {
        const qty = Number(h.units) || 0;
        const ltp = Number(h.lastTradedPrice) || 0;
        const currentVal = h.currentValue != null ? Math.round(Number(h.currentValue)) : Math.round(qty * ltp);
        if (qty <= 0 && currentVal <= 0) continue;

        const avgBuy = h.avgTradedPrice ? Number(h.avgTradedPrice) : undefined;
        const invested = h.investmentValue != null
          ? Math.round(Number(h.investmentValue))
          : avgBuy && qty > 0
            ? Math.round(avgBuy * qty)
            : undefined;
        const broker = h.brokerName || institution;
        const demat = h.dematId || acc.maskedAccNumber;
        const externalKey = `${normalizeKeyPart(fipId)}:${normalizeKeyPart(h.isin || h.symbol || h.issuerName)}:${normalizeKeyPart(demat)}`;

        results.push({
          id: crypto.randomUUID(),
          name: h.symbol ? `${h.issuerName} (${h.symbol})` : h.issuerName,
          value: currentVal,
          type: 'STOCK',
          growthRate: defaultGrowthRateForAssetType('STOCK'),
          valuationMode: 'smart',
          quantity: qty,
          pricePerUnit: ltp,
          notes: `${fipName} • ${broker} • ISIN: ${h.isin || 'N/A'} • Demat: ${demat}`,
          aggregation: {
            source,
            aaProvider: source === 'ANUMATI_AA' ? 'ANUMATI' : undefined,
            fipId,
            fipName,
            brokerName: broker,
            fiType: acc.fiType,
            isin: h.isin,
            symbol: h.symbol,
            folioOrDemat: demat,
            consentId: bundle.consentId,
            investedValue: invested,
            avgBuyPrice: avgBuy,
            lastSyncedAt: syncedAt,
            externalKey,
          },
        });
      }
      continue;
    }

    if (acc.fiType === 'MUTUAL_FUNDS') {
      const holdings = (summary.Holdings?.Holding || []) as RebitMFHolding[];
      for (const h of holdings) {
        const units = Number(h.closingUnits) || 0;
        const nav = Number(h.nav) || 0;
        const currentVal = h.currentValue != null ? Math.round(Number(h.currentValue)) : Math.round(units * nav);
        if (units <= 0 && currentVal <= 0) continue;

        const folio = h.folioNo || acc.maskedAccNumber;
        const schemeCodeNum = h.schemeCode ? Number(h.schemeCode) : undefined;
        const invested = h.costValue != null ? Math.round(Number(h.costValue)) : undefined;
        const externalKey = `${normalizeKeyPart(fipId)}:MF:${normalizeKeyPart(h.isin || String(schemeCodeNum || '') || h.schemeName)}:${normalizeKeyPart(folio)}`;

        results.push({
          id: crypto.randomUUID(),
          name: h.schemeName,
          value: currentVal,
          type: 'MUTUAL_FUND',
          growthRate: defaultGrowthRateForAssetType('MUTUAL_FUND'),
          valuationMode: 'smart',
          schemeCode: Number.isFinite(schemeCodeNum) ? schemeCodeNum : undefined,
          units: parseFloat(units.toFixed(4)),
          navPerUnit: parseFloat(nav.toFixed(4)),
          notes: `${fipName}${h.amc ? ` • ${h.amc}` : ''} • Folio: ${folio}`,
          aggregation: {
            source,
            aaProvider: source === 'ANUMATI_AA' ? 'ANUMATI' : undefined,
            fipId,
            fipName,
            brokerName: h.registrar || institution,
            fiType: 'MUTUAL_FUNDS',
            isin: h.isin,
            folioOrDemat: folio,
            consentId: bundle.consentId,
            investedValue: invested,
            avgBuyPrice: invested && units > 0 ? parseFloat((invested / units).toFixed(2)) : undefined,
            lastSyncedAt: syncedAt,
            externalKey,
          },
        });
      }
      continue;
    }

    if (acc.fiType === 'BONDS' || acc.fiType === 'GOVT_SECURITIES' || acc.fiType === 'SGB') {
      const holdings = (summary.Holdings?.Holding || []) as RebitBondHolding[];
      for (const h of holdings) {
        const units = Number(h.units) || 0;
        const price = Number(h.lastTradedPrice) || 0;
        const currentVal = Math.round(units * price);
        if (currentVal <= 0) continue;

        const isSgb = h.isSGB || acc.fiType === 'SGB' || /sovereign\s*gold|sgb\b/i.test(h.issuerName);
        const assetType = isSgb ? 'GOLD' : mapFITypeToAssetType(acc.fiType, h.issuerName);
        const invested = h.avgTradedPrice && units > 0 ? Math.round(h.avgTradedPrice * units) : undefined;
        const monthlyCoupon = h.couponRate && invested
          ? Math.round(((invested * (h.couponRate / 100)) / 12))
          : h.couponRate
            ? Math.round(((currentVal * (h.couponRate / 100)) / 12))
            : undefined;
        const demat = h.dematId || acc.maskedAccNumber;
        const externalKey = `${normalizeKeyPart(fipId)}:BOND:${normalizeKeyPart(h.isin || h.issuerName)}:${normalizeKeyPart(demat)}`;

        results.push({
          id: crypto.randomUUID(),
          name: h.issuerName,
          value: currentVal,
          type: assetType,
          growthRate: h.couponRate ? h.couponRate / 100 : defaultGrowthRateForAssetType(assetType),
          valuationMode: isSgb ? 'smart' : 'manual',
          quantity: isSgb ? units : undefined,
          pricePerUnit: isSgb ? price : undefined,
          monthlyIncome: monthlyCoupon,
          notes: `${fipName} • ISIN: ${h.isin || 'N/A'}${h.couponRate ? ` • Coupon: ${h.couponRate}%` : ''}${h.maturityDate ? ` • Matures: ${h.maturityDate}` : ''}`,
          aggregation: {
            source,
            aaProvider: source === 'ANUMATI_AA' ? 'ANUMATI' : undefined,
            fipId,
            fipName,
            brokerName: institution,
            fiType: isSgb ? 'SGB' : acc.fiType,
            isin: h.isin,
            symbol: h.symbol,
            folioOrDemat: demat,
            consentId: bundle.consentId,
            investedValue: invested,
            avgBuyPrice: h.avgTradedPrice,
            lastSyncedAt: syncedAt,
            externalKey,
          },
        });
      }
      continue;
    }

    if (acc.fiType === 'DEPOSIT') {
      const bal = Math.round(Number(summary.currentBalance ?? summary.currentValue ?? 0));
      const externalKey = `${normalizeKeyPart(fipId)}:DEP:${normalizeKeyPart(acc.maskedAccNumber)}`;
      results.push({
        id: crypto.randomUUID(),
        name: `${institution} Savings (${acc.maskedAccNumber})`,
        value: bal,
        type: 'SAVINGS_ACCOUNT',
        growthRate: defaultGrowthRateForAssetType('SAVINGS_ACCOUNT'),
        valuationMode: 'manual',
        notes: `${fipName}${summary.branch ? ` • ${summary.branch}` : ''}${summary.ifscCode ? ` • IFSC: ${summary.ifscCode}` : ''}`,
        aggregation: {
          source,
          aaProvider: source === 'ANUMATI_AA' ? 'ANUMATI' : undefined,
          fipId,
          fipName,
          brokerName: institution,
          fiType: 'DEPOSIT',
          folioOrDemat: acc.maskedAccNumber,
          consentId: bundle.consentId,
          lastSyncedAt: syncedAt,
          externalKey,
        },
      });
      continue;
    }

    if (acc.fiType === 'TERM_DEPOSIT' || acc.fiType === 'RECURRING_DEPOSIT') {
      const val = Math.round(Number(summary.currentValue ?? summary.principalAmount ?? 0));
      const rate = summary.interestRate ? Number(summary.interestRate) / 100 : defaultGrowthRateForAssetType('FD');
      const kind = acc.fiType === 'RECURRING_DEPOSIT' ? 'RD' : 'FD';
      const externalKey = `${normalizeKeyPart(fipId)}:${kind}:${normalizeKeyPart(acc.maskedAccNumber)}`;
      results.push({
        id: crypto.randomUUID(),
        name: `${institution} ${kind} (${acc.maskedAccNumber})`,
        value: val,
        type: 'FD',
        growthRate: rate,
        valuationMode: 'manual',
        notes: `${fipName} • Rate: ${(rate * 100).toFixed(2)}%${summary.maturityDate ? ` • Matures: ${summary.maturityDate}` : ''}${summary.maturityAmount ? ` • Maturity: ₹${Math.round(summary.maturityAmount).toLocaleString('en-IN')}` : ''}`,
        aggregation: {
          source,
          aaProvider: source === 'ANUMATI_AA' ? 'ANUMATI' : undefined,
          fipId,
          fipName,
          brokerName: institution,
          fiType: acc.fiType,
          folioOrDemat: acc.maskedAccNumber,
          consentId: bundle.consentId,
          investedValue: summary.principalAmount ? Math.round(Number(summary.principalAmount)) : undefined,
          lastSyncedAt: syncedAt,
          externalKey,
        },
      });
      continue;
    }

    if (acc.fiType === 'NPS' || acc.fiType === 'EPF' || acc.fiType === 'PPF') {
      const val = Math.round(Number(summary.currentValue ?? ((summary.tier1Value || 0) + (summary.tier2Value || 0))));
      const assetType = mapFITypeToAssetType(acc.fiType);
      const idLabel = summary.pran || acc.maskedAccNumber;
      const externalKey = `${normalizeKeyPart(fipId)}:${acc.fiType}:${normalizeKeyPart(idLabel)}`;
      results.push({
        id: crypto.randomUUID(),
        name: acc.fiType === 'NPS'
          ? `NPS Corpus — ${institution} (${idLabel})`
          : `${acc.fiType} Account — ${institution} (${idLabel})`,
        value: val,
        type: assetType,
        growthRate: defaultGrowthRateForAssetType(assetType),
        valuationMode: 'manual',
        notes: acc.fiType === 'NPS'
          ? `${fipName} • PRAN: ${idLabel}${summary.tier1Value ? ` • Tier I: ₹${Math.round(summary.tier1Value).toLocaleString('en-IN')}` : ''}${summary.tier2Value ? ` • Tier II: ₹${Math.round(summary.tier2Value).toLocaleString('en-IN')}` : ''}`
          : `${fipName} • Account: ${idLabel}`,
        aggregation: {
          source,
          aaProvider: source === 'ANUMATI_AA' ? 'ANUMATI' : undefined,
          fipId,
          fipName,
          brokerName: institution,
          fiType: acc.fiType,
          folioOrDemat: idLabel,
          consentId: bundle.consentId,
          investedValue: summary.investedValue ? Math.round(Number(summary.investedValue)) : undefined,
          lastSyncedAt: syncedAt,
          externalKey,
        },
      });
      continue;
    }

    if (acc.fiType === 'INSURANCE_POLICIES') {
      const val = Math.round(Number(summary.surrenderValue ?? summary.currentValue ?? 0));
      const policyNo = summary.policyNumber || acc.maskedAccNumber;
      const externalKey = `${normalizeKeyPart(fipId)}:INS:${normalizeKeyPart(policyNo)}`;
      results.push({
        id: crypto.randomUUID(),
        name: summary.policyName || `${institution} Policy (${policyNo})`,
        value: val,
        type: 'INSURANCE',
        growthRate: defaultGrowthRateForAssetType('INSURANCE'),
        valuationMode: 'manual',
        notes: `${fipName} • Policy: ${policyNo}${summary.sumAssured ? ` • Sum Assured: ₹${Math.round(summary.sumAssured).toLocaleString('en-IN')}` : ''}${summary.premiumAmount ? ` • Annual Premium: ₹${Math.round(summary.premiumAmount).toLocaleString('en-IN')}` : ''}`,
        aggregation: {
          source,
          aaProvider: source === 'ANUMATI_AA' ? 'ANUMATI' : undefined,
          fipId,
          fipName,
          brokerName: institution,
          fiType: 'INSURANCE_POLICIES',
          folioOrDemat: policyNo,
          consentId: bundle.consentId,
          investedValue: summary.investedValue ? Math.round(Number(summary.investedValue)) : undefined,
          lastSyncedAt: syncedAt,
          externalKey,
        },
      });
    }
  }

  return results;
}

/**
 * Idempotently merges newly fetched/imported aggregated assets into the user's unified portfolio.
 * - Matches existing synced assets by `aggregation.externalKey` (or fallback ISIN + broker/folio).
 * - Preserves user customizations (`id`, `growthRate`, `sipAmount`, `sipDay`, `attachments`, `trackingUrl`, `monthlyIncome` if manually set).
 * - Never modifies or deletes manual assets.
 */
export function reconcileAggregatedAssets(
  existingAssets: Asset[],
  incomingAssets: Asset[]
): ReconciliationResult {
  const merged = [...existingAssets];
  let addedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let totalImportedValue = 0;
  const byCategory: Record<string, { count: number; value: number }> = {};

  for (const incoming of incomingAssets) {
    totalImportedValue += incoming.value;
    if (!byCategory[incoming.type]) {
      byCategory[incoming.type] = { count: 0, value: 0 };
    }
    byCategory[incoming.type].count += 1;
    byCategory[incoming.type].value += incoming.value;

    const extKey = incoming.aggregation?.externalKey;
    const matchIndex = merged.findIndex(existing => {
      if (extKey && existing.aggregation?.externalKey === extKey) return true;
      if (
        incoming.aggregation?.isin &&
        existing.aggregation?.isin === incoming.aggregation.isin &&
        existing.type === incoming.type &&
        (existing.aggregation?.folioOrDemat || '') === (incoming.aggregation?.folioOrDemat || '')
      ) {
        return true;
      }
      return false;
    });

    if (matchIndex >= 0) {
      const prev = merged[matchIndex];
      const changed =
        prev.value !== incoming.value ||
        prev.quantity !== incoming.quantity ||
        prev.units !== incoming.units ||
        prev.pricePerUnit !== incoming.pricePerUnit ||
        prev.navPerUnit !== incoming.navPerUnit ||
        prev.aggregation?.investedValue !== incoming.aggregation?.investedValue;

      merged[matchIndex] = {
        ...prev,
        name: incoming.name,
        value: incoming.value,
        quantity: incoming.quantity ?? prev.quantity,
        pricePerUnit: incoming.pricePerUnit ?? prev.pricePerUnit,
        units: incoming.units ?? prev.units,
        navPerUnit: incoming.navPerUnit ?? prev.navPerUnit,
        schemeCode: incoming.schemeCode ?? prev.schemeCode,
        valuationMode: incoming.valuationMode ?? prev.valuationMode,
        monthlyIncome: prev.monthlyIncome ?? incoming.monthlyIncome,
        notes: prev.notes && !prev.notes.includes('•') ? prev.notes : (incoming.notes ?? prev.notes),
        aggregation: {
          ...prev.aggregation,
          ...incoming.aggregation,
          source: incoming.aggregation?.source || prev.aggregation?.source || 'ANUMATI_AA',
        },
      };

      if (changed) updatedCount += 1;
      else unchangedCount += 1;
    } else {
      merged.push(incoming);
      addedCount += 1;
    }
  }

  return {
    mergedAssets: merged,
    addedCount,
    updatedCount,
    unchangedCount,
    totalImportedValue,
    byCategory,
  };
}
