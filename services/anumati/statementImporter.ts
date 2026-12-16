import { Asset, AssetSourceType, AssetType } from '../../types';
import { defaultGrowthRateForAssetType } from './rebitCatalog';
import { parseRebitFIBundleToAssets, RebitFIBundle } from './rebitParser';

export type DetectedImportFormat =
  | 'ZERODHA_CSV'
  | 'GROWW_CSV'
  | 'GENERIC_CSV'
  | 'CAS_JSON'
  | 'REBIT_AA_JSON'
  | 'UNKNOWN';

export interface StatementImportPreview {
  format: DetectedImportFormat;
  formatLabel: string;
  assets: Asset[];
  warnings: string[];
  totalValue: number;
}

/** Parses RFC-4180 style CSV handling quoted commas and BOM. */
function parseCSVRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some(c => c.length > 0)) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some(c => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some(c => c.length > 0)) rows.push(row);
  return rows;
}

const toNumber = (val?: string | number | null): number => {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const cleaned = String(val).replace(/[₹$,%\s]/g, '').replace(/,/g, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
};

const normHeader = (h: string): string => h.toLowerCase().replace(/[^a-z0-9]/g, '');

const findCol = (headers: string[], candidates: string[]): number => {
  for (const cand of candidates) {
    const idx = headers.findIndex(h => h === cand || h.includes(cand));
    if (idx >= 0) return idx;
  }
  return -1;
};

const inferAssetTypeFromRow = (rawType: string, name: string, isMF: boolean): AssetType => {
  const t = `${rawType} ${name}`.toLowerCase();
  if (/sovereign\s*gold|\bsgb(?:\b|[a-z]{3}\d{2}|\d{2})/i.test(t)) return 'GOLD';
  if (/digital\s*gold/.test(t)) return 'DIGITAL_GOLD';
  if (/\bnps\b/.test(t)) return 'NPS';
  if (/\bepf\b|\bppf\b/.test(t)) return 'EPF_PPF';
  if (/\bbond\b|\bncd\b|\bg-?sec\b|\bt-?bill\b/.test(t)) return 'BONDS';
  if (/\bfd\b|fixed\s*deposit|term\s*deposit/.test(t)) return 'FD';
  if (/savings/.test(t)) return 'SAVINGS_ACCOUNT';
  if (isMF || /mutual\s*fund|\bfund\b|\bdirect\b|\bregular\b|\bgrowth\b|\bidcw\b/.test(t)) return 'MUTUAL_FUND';
  return 'STOCK';
};

/**
 * Auto-detects and parses:
 * - ReBIT AA v2.0 FI JSON
 * - CDSL / NSDL / MFCentral CAS JSON (including `casparser` output)
 * - Zerodha Kite Holdings CSV
 * - Groww Stocks / Mutual Funds CSV
 * - Upstox / Angel One / Kuvera / Generic Indian Portfolio CSV
 */
export function parseStatementImport(
  rawContent: string,
  fileName = ''
): StatementImportPreview {
  const trimmed = rawContent.trim();
  const warnings: string[] = [];

  if (!trimmed) {
    return {
      format: 'UNKNOWN',
      formatLabel: 'Empty Input',
      assets: [],
      warnings: ['Please upload or paste a CSV or JSON file.'],
      totalValue: 0,
    };
  }

  // 1. JSON formats (ReBIT AA v2.0 or CDSL/NSDL/CAMS CAS JSON)
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      // ReBIT AA v2.0 bundle
      if (parsed && Array.isArray(parsed.accounts) && parsed.accounts.some((a: any) => a.fiType)) {
        const bundle: RebitFIBundle = {
          consentId: parsed.consentId || `rebit-import-${Date.now()}`,
          fetchedAt: parsed.fetchedAt || Date.now(),
          accounts: parsed.accounts,
        };
        const assets = parseRebitFIBundleToAssets(bundle, 'CAS_IMPORT');
        return {
          format: 'REBIT_AA_JSON',
          formatLabel: 'ReBIT Account Aggregator v2.0 JSON',
          assets,
          warnings,
          totalValue: assets.reduce((s, a) => s + a.value, 0),
        };
      }

      // CAS JSON (casparser / MFCentral / CDSL / NSDL CAS JSON)
      const casAssets = parseCASJson(parsed, warnings);
      if (casAssets.length > 0) {
        return {
          format: 'CAS_JSON',
          formatLabel: 'CDSL / NSDL / CAMS CAS JSON',
          assets: casAssets,
          warnings,
          totalValue: casAssets.reduce((s, a) => s + a.value, 0),
        };
      }

      return {
        format: 'UNKNOWN',
        formatLabel: 'Unrecognized JSON',
        assets: [],
        warnings: ['JSON parsed successfully, but no ReBIT AA accounts or CAS folios/demat holdings were found.'],
        totalValue: 0,
      };
    } catch (e: any) {
      return {
        format: 'UNKNOWN',
        formatLabel: 'Invalid JSON',
        assets: [],
        warnings: [`JSON parse error: ${e?.message || 'Malformed JSON'}`],
        totalValue: 0,
      };
    }
  }

  // 2. CSV formats (Zerodha / Groww / Upstox / Kuvera / Generic)
  const rows = parseCSVRows(trimmed);
  if (rows.length < 2) {
    return {
      format: 'UNKNOWN',
      formatLabel: 'Invalid CSV',
      assets: [],
      warnings: ['CSV must include a header row and at least one holding row.'],
      totalValue: 0,
    };
  }

  // Locate header row (some broker CSVs have 1-3 title rows above the real headers)
  let headerIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 8); i++) {
    const joined = rows[i].map(normHeader).join('|');
    if (/(instrument|symbol|stockname|schemename|fundname|isin|name)/.test(joined) && /(qty|quantity|units|ltp|nav|curval|currentvalue|value)/.test(joined)) {
      headerIdx = i;
      break;
    }
  }

  const rawHeaders = rows[headerIdx];
  const headers = rawHeaders.map(normHeader);
  const dataRows = rows.slice(headerIdx + 1);

  const isZerodha =
    headers.includes('instrument') &&
    (headers.includes('avgcost') || headers.includes('curval') || headers.includes('ltp'));
  const isGroww =
    /groww/i.test(fileName) ||
    headers.some(h => h.includes('stockname') || h.includes('schemename') || h.includes('closingprice'));

  const detectedFormat: DetectedImportFormat = isZerodha
    ? 'ZERODHA_CSV'
    : isGroww
      ? 'GROWW_CSV'
      : 'GENERIC_CSV';

  const defaultBroker = isZerodha
    ? 'Zerodha'
    : isGroww
      ? 'Groww'
      : /upstox/i.test(fileName)
        ? 'Upstox'
        : /angel/i.test(fileName)
          ? 'Angel One'
          : /kuvera/i.test(fileName)
            ? 'Kuvera'
            : /coin/i.test(fileName)
              ? 'Zerodha Coin'
              : 'Broker CSV';

  const colName = findCol(headers, ['schemename', 'fundname', 'stockname', 'companyname', 'instrument', 'symbol', 'securityname', 'name']);
  const colSymbol = findCol(headers, ['symbol', 'tradingsymbol', 'ticker', 'instrument']);
  const colIsin = findCol(headers, ['isin']);
  const colQty = findCol(headers, ['qty', 'quantity', 'units', 'closingunits', 'netqty', 'shares']);
  const colAvg = findCol(headers, ['avgcost', 'averagebuyprice', 'avgprice', 'buyavg', 'avgnav', 'costperunit']);
  const colLtp = findCol(headers, ['ltp', 'closingprice', 'currentprice', 'lastprice', 'nav', 'currentnav', 'marketprice']);
  const colCurVal = findCol(headers, ['curval', 'currentvalue', 'marketvalue', 'presentvalue', 'value', 'valuation']);
  const colInvested = findCol(headers, ['invested', 'investedvalue', 'costvalue', 'buyvalue', 'totalcost']);
  const colBroker = findCol(headers, ['broker', 'platform', 'depository', 'fip', 'source']);
  const colFolio = findCol(headers, ['folio', 'foliono', 'demat', 'dematid', 'account']);
  const colType = findCol(headers, ['assettype', 'type', 'category', 'segment']);
  const colSchemeCode = findCol(headers, ['schemecode', 'amficode']);

  if (colName < 0) {
    return {
      format: 'UNKNOWN',
      formatLabel: 'Unrecognized CSV Columns',
      assets: [],
      warnings: ['Could not find an Instrument / Stock Name / Scheme Name column in the CSV header.'],
      totalValue: 0,
    };
  }

  const assets: Asset[] = [];
  const syncedAt = Date.now();
  const isMFHeader = headers.some(h => h.includes('scheme') || h.includes('nav') || h.includes('folio'));

  for (const r of dataRows) {
    const rawName = (r[colName] || '').trim();
    if (!rawName || /^total$/i.test(rawName)) continue;

    const symbol = colSymbol >= 0 ? (r[colSymbol] || '').trim() : undefined;
    const isin = colIsin >= 0 ? (r[colIsin] || '').trim() : undefined;
    const qty = colQty >= 0 ? toNumber(r[colQty]) : 0;
    const avg = colAvg >= 0 ? toNumber(r[colAvg]) : 0;
    const ltp = colLtp >= 0 ? toNumber(r[colLtp]) : 0;
    const rawCurVal = colCurVal >= 0 ? toNumber(r[colCurVal]) : 0;
    const rawInvested = colInvested >= 0 ? toNumber(r[colInvested]) : 0;
    const broker = (colBroker >= 0 && r[colBroker]?.trim()) ? r[colBroker].trim() : defaultBroker;
    const folio = colFolio >= 0 ? (r[colFolio] || '').trim() : undefined;
    const rawType = colType >= 0 ? (r[colType] || '').trim() : '';
    const schemeCode = colSchemeCode >= 0 ? Math.round(toNumber(r[colSchemeCode])) || undefined : undefined;

    const computedValue = rawCurVal > 0 ? Math.round(rawCurVal) : Math.round(qty * ltp);
    if (computedValue <= 0 && qty <= 0) continue;

    const investedValue = rawInvested > 0
      ? Math.round(rawInvested)
      : avg > 0 && qty > 0
        ? Math.round(avg * qty)
        : undefined;

    const effectivePrice = ltp > 0 ? ltp : (qty > 0 ? parseFloat((computedValue / qty).toFixed(2)) : 0);
    const assetType = inferAssetTypeFromRow(rawType, rawName, isMFHeader);
    const keyBase = (isin || symbol || rawName).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const brokerKey = broker.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const externalKey = `CSV:${brokerKey}:${assetType}:${keyBase}${folio ? `:${folio.replace(/[^A-Z0-9]/gi, '')}` : ''}`;

    const source: AssetSourceType = 'BROKER_CSV';
    const isMutualFund = assetType === 'MUTUAL_FUND';
    const isSmartStockOrGold = assetType === 'STOCK' || assetType === 'GOLD' || assetType === 'DIGITAL_GOLD';

    assets.push({
      id: crypto.randomUUID(),
      name: rawName,
      value: computedValue,
      type: assetType,
      growthRate: defaultGrowthRateForAssetType(assetType),
      valuationMode: (isMutualFund && qty > 0 && effectivePrice > 0) || (isSmartStockOrGold && qty > 0 && effectivePrice > 0)
        ? 'smart'
        : 'manual',
      schemeCode: isMutualFund ? schemeCode : undefined,
      units: isMutualFund && qty > 0 ? parseFloat(qty.toFixed(4)) : undefined,
      navPerUnit: isMutualFund && effectivePrice > 0 ? parseFloat(effectivePrice.toFixed(4)) : undefined,
      quantity: isSmartStockOrGold && qty > 0 ? qty : undefined,
      pricePerUnit: isSmartStockOrGold && effectivePrice > 0 ? effectivePrice : undefined,
      notes: `${broker} CSV Import${isin ? ` • ISIN: ${isin}` : ''}${folio ? ` • Ref: ${folio}` : ''}`,
      aggregation: {
        source,
        fipId: brokerKey,
        fipName: broker,
        brokerName: broker,
        fiType: isMutualFund ? 'MUTUAL_FUNDS' : assetType === 'GOLD' ? 'SGB' : assetType === 'BONDS' ? 'BONDS' : 'EQUITIES',
        isin: isin || undefined,
        symbol: symbol || undefined,
        folioOrDemat: folio || undefined,
        investedValue,
        avgBuyPrice: avg > 0 ? avg : undefined,
        lastSyncedAt: syncedAt,
        externalKey,
      },
    });
  }

  if (assets.length === 0) {
    warnings.push('No valid holdings with positive quantity or value were found in the CSV.');
  }

  return {
    format: detectedFormat,
    formatLabel:
      detectedFormat === 'ZERODHA_CSV'
        ? 'Zerodha Kite Holdings CSV'
        : detectedFormat === 'GROWW_CSV'
          ? 'Groww Holdings CSV'
          : 'Indian Broker / Portfolio CSV',
    assets,
    warnings,
    totalValue: assets.reduce((s, a) => s + a.value, 0),
  };
}

/**
 * Parses CDSL / NSDL / MFCentral CAS JSON (including `casparser` JSON output).
 */
function parseCASJson(parsed: any, warnings: string[]): Asset[] {
  const assets: Asset[] = [];
  const syncedAt = Date.now();

  // 1. Mutual Fund Folios (casparser / MFCentral schema)
  const folios = Array.isArray(parsed.folios) ? parsed.folios : [];
  for (const folioObj of folios) {
    const folioNo = String(folioObj.folio || folioObj.folio_no || 'CAS-FOLIO');
    const amc = String(folioObj.amc || 'Mutual Fund AMC');
    const schemes = Array.isArray(folioObj.schemes) ? folioObj.schemes : [];
    for (const s of schemes) {
      const units = toNumber(s.close ?? s.units ?? s.closing_units);
      const valObj = s.valuation || {};
      const nav = toNumber(valObj.nav ?? s.nav);
      const value = Math.round(toNumber(valObj.value ?? s.value ?? units * nav));
      if (value <= 0 && units <= 0) continue;

      const cost = toNumber(valObj.cost ?? s.cost_value);
      const isin = s.isin ? String(s.isin) : undefined;
      const schemeName = String(s.scheme || s.scheme_name || 'Mutual Fund Scheme');
      const rta = String(s.rta || 'CAMS/KFintech');
      const schemeCode = s.amfi ? Math.round(toNumber(s.amfi)) || undefined : undefined;
      const extKey = `CAS:MF:${(isin || schemeName).toUpperCase().replace(/[^A-Z0-9]/g, '')}:${folioNo.replace(/[^A-Z0-9]/gi, '')}`;

      assets.push({
        id: crypto.randomUUID(),
        name: schemeName,
        value,
        type: 'MUTUAL_FUND',
        growthRate: defaultGrowthRateForAssetType('MUTUAL_FUND'),
        valuationMode: units > 0 && nav > 0 ? 'smart' : 'manual',
        schemeCode,
        units: units > 0 ? parseFloat(units.toFixed(4)) : undefined,
        navPerUnit: nav > 0 ? parseFloat(nav.toFixed(4)) : undefined,
        notes: `CAS (${rta}) • ${amc} • Folio: ${folioNo}`,
        aggregation: {
          source: 'CAS_IMPORT',
          fipId: rta.toUpperCase(),
          fipName: `CAS (${rta})`,
          brokerName: rta,
          fiType: 'MUTUAL_FUNDS',
          isin,
          folioOrDemat: folioNo,
          investedValue: cost > 0 ? Math.round(cost) : undefined,
          avgBuyPrice: cost > 0 && units > 0 ? parseFloat((cost / units).toFixed(2)) : undefined,
          lastSyncedAt: syncedAt,
          externalKey: extKey,
        },
      });
    }
  }

  // 2. Demat Accounts (CDSL / NSDL CAS JSON)
  const demats = Array.isArray(parsed.demat_accounts) ? parsed.demat_accounts : [];
  for (const dm of demats) {
    const dpName = String(dm.dp_name || dm.broker || dm.depository || 'CDSL/NSDL Demat');
    const depository = String(dm.depository || (/^IN/i.test(String(dm.bo_id || dm.client_id || '')) ? 'NSDL' : 'CDSL'));
    const dematId = String(dm.bo_id || dm.client_id || dm.demat_id || 'DEMAT');
    const holdings = Array.isArray(dm.equities)
      ? dm.equities
      : Array.isArray(dm.holdings)
        ? dm.holdings
        : [];

    for (const eq of holdings) {
      const qty = toNumber(eq.units ?? eq.quantity ?? eq.qty);
      const price = toNumber(eq.ltp ?? eq.price ?? eq.nav);
      const val = Math.round(toNumber(eq.value ?? eq.valuation ?? qty * price));
      if (val <= 0 && qty <= 0) continue;

      const name = String(eq.name || eq.issuer_name || eq.symbol || 'Equity Holding');
      const isin = eq.isin ? String(eq.isin) : undefined;
      const symbol = eq.symbol ? String(eq.symbol) : undefined;
      const invested = toNumber(eq.cost ?? eq.invested_value);
      const assetType = inferAssetTypeFromRow(String(eq.type || ''), name, false);
      const extKey = `CAS:${depository}:${(isin || symbol || name).toUpperCase().replace(/[^A-Z0-9]/g, '')}:${dematId.replace(/[^A-Z0-9]/gi, '')}`;

      assets.push({
        id: crypto.randomUUID(),
        name: symbol && !name.includes(symbol) ? `${name} (${symbol})` : name,
        value: val,
        type: assetType,
        growthRate: defaultGrowthRateForAssetType(assetType),
        valuationMode: qty > 0 && price > 0 ? 'smart' : 'manual',
        quantity: qty > 0 ? qty : undefined,
        pricePerUnit: price > 0 ? price : undefined,
        notes: `${depository} CAS • ${dpName} • Demat: ${dematId}${isin ? ` • ISIN: ${isin}` : ''}`,
        aggregation: {
          source: 'CAS_IMPORT',
          fipId: depository,
          fipName: `${depository} Depository`,
          brokerName: dpName,
          fiType: assetType === 'GOLD' ? 'SGB' : assetType === 'BONDS' ? 'BONDS' : 'EQUITIES',
          isin,
          symbol,
          folioOrDemat: dematId,
          investedValue: invested > 0 ? Math.round(invested) : undefined,
          avgBuyPrice: invested > 0 && qty > 0 ? parseFloat((invested / qty).toFixed(2)) : undefined,
          lastSyncedAt: syncedAt,
          externalKey: extKey,
        },
      });
    }
  }

  if (assets.length === 0 && (folios.length > 0 || demats.length > 0)) {
    warnings.push('CAS structure detected, but no holdings had a positive balance.');
  }

  return assets;
}

export const SAMPLE_ZERODHA_CSV = `Instrument,Qty.,Avg. cost,LTP,Cur. val,P&L,ISIN
RELIANCE,50,2450.00,2985.00,149250.00,26750.00,INE002A01018
TCS,30,3600.00,4180.00,125400.00,17400.00,INE467B01029
HDFCBANK,80,1520.00,1745.00,139600.00,18000.00,INE040A01034
SGBDEC31III,10,6149.00,8920.00,89200.00,27710.00,IN0020230150`;

export const SAMPLE_CAS_JSON = JSON.stringify(
  {
    demat_accounts: [
      {
        depository: 'CDSL',
        dp_name: 'Zerodha Broking',
        bo_id: '12081600••••4821',
        equities: [
          { name: 'Infosys Ltd', symbol: 'INFY', isin: 'INE009A01021', units: 45, ltp: 1820, cost: 65925 },
          { name: 'ITC Ltd', symbol: 'ITC', isin: 'INE154A01025', units: 200, ltp: 492, cost: 77000 },
        ],
      },
    ],
    folios: [
      {
        folio: '1098••••2231',
        amc: 'PPFAS Mutual Fund',
        schemes: [
          {
            scheme: 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth',
            isin: 'INF879O01027',
            amfi: '122639',
            rta: 'CAMS',
            close: 2500.5,
            valuation: { nav: 84.8, value: 212042, cost: 160000 },
          },
        ],
      },
    ],
  },
  null,
  2
);
