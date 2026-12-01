import * as fs from 'fs';
import * as path from 'path';
import { pipeline } from 'stream/promises';
import { Readable, Writable } from 'stream';
import csv = require('csv-parser');
import { Connection, Model } from 'mongoose';
import { Vehicle, VehicleSchema } from '../../database/schemas/vehicle.schema';
import { Rooftop, RooftopSchema } from '../../database/schemas/rooftop.schema';
import { ActionItem, ActionItemSchema } from '../../database/schemas/action.schema';
import { FeedLog, FeedLogSchema } from '../../database/schemas/feed-log.schema';
import { SEED_ROOFTOPS } from '../../data/seed-data';
import { RulesService } from '../rules/rules.service';

// Ownership comes only from this filename allowlist, never from loc/franchise.
const SOURCES = [
  { prefix: '01_BooranCheltenham_', rooftopId: 'boorancheltenham' },
  { prefix: '20_CranbourneHyundai_', rooftopId: 'cranbournehyundai' },
  { prefix: '40_SouthMorangHyundai_', rooftopId: 'southmoranghyundai' },
  { prefix: '70_SouthMorangKIA_', rooftopId: 'southmorangkia' },
  { prefix: '90_BerwickMG_Hyundai_', rooftopId: 'berwickmg' },
] as const;
export const IMPORT_ROOFTOP_IDS: string[] = SOURCES.map(source => source.rooftopId);
const DAY_MS = 86400000;

export type CsvVehicle = Pick<Vehicle,
  'stockNumber' | 'rooftopId' | 'make' | 'franchise' | 'model' | 'description' |
  'colour' | 'rego' | 'odometer' | 'year' | 'status' | 'branchCode' | 'destLoc' |
  'dealNumber' | 'hasOpenRoPo' | 'category' | 'vehicleCost' | 'daysInStock'>;

export function resolveCsvDirectory(
  cwd = process.cwd(),
  configuredDirectory = process.env.CSV_IMPORT_DIR,
  moduleDirectory = __dirname,
) {
  if (configuredDirectory) return path.resolve(cwd, configuredDirectory);
  const candidates = [
    path.resolve(cwd, 'csv_data'),
    path.resolve(cwd, '../csv_data'),
    path.resolve(moduleDirectory, '../../../../csv_data'),
    path.resolve(moduleDirectory, '../../../../../csv_data'),
  ];
  return candidates.find(directory => fs.existsSync(directory)) || candidates[0];
}

export interface ApprovedTransfer {
  fromRooftopId: string;
  toRooftopId: string;
}
export interface ImportPolicy {
  stockOwners: Record<string, string>;
  allowedTransfers: Record<string, ApprovedTransfer>;
}
export function loadImportPolicy(): ImportPolicy {
  const candidates = [
    path.resolve(__dirname, '../../../csv-import-policy.json'),
    path.resolve(__dirname, '../../../../csv-import-policy.json'),
  ];
  const filename = candidates.find(candidate => fs.existsSync(candidate));
  if (!filename) return { stockOwners: {}, allowedTransfers: {} };
  const policy = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const owners = policy?.stockOwners;
  const transfers = policy?.allowedTransfers;
  if (!owners || Array.isArray(owners) || typeof owners !== 'object' ||
      Object.values(owners).some(id => typeof id !== 'string' || !IMPORT_ROOFTOP_IDS.includes(id)) ||
      !transfers || Array.isArray(transfers) || typeof transfers !== 'object' ||
      Object.values(transfers).some((transfer: any) => !transfer || typeof transfer.fromRooftopId !== 'string' || !transfer.fromRooftopId || !IMPORT_ROOFTOP_IDS.includes(transfer.toRooftopId))) {
    throw new Error(`Invalid import policy in ${filename}`);
  }
  return policy;
}

export interface CsvInventory {
  directory: string;
  records: CsvVehicle[];
  summary: {
    directory: string;
    files: number;
    rows: number;
    inputRows: number;
    duplicateResolutions: { stockNumber: string; keptRooftopId: string; discardedRooftopIds: string[] }[];
    byRooftop: Record<string, number>;
    ignoredFiles: string[];
    warnings: Record<string, number>;
  };
}
export interface ImportModels {
  vehicle: Model<any>;
  rooftop: Model<any>;
  action: Model<any>;
  feedLog: Model<any>;
}
export function createImportModels(connection: Connection): ImportModels {
  return {
    vehicle: connection.model(Vehicle.name, VehicleSchema),
    rooftop: connection.model(Rooftop.name, RooftopSchema),
    action: connection.model(ActionItem.name, ActionItemSchema),
    feedLog: connection.model(FeedLog.name, FeedLogSchema),
  };
}

function numberValue(raw: string, label: string, integer = false): number {
  if (!raw) return 0;
  const value = Number(raw.replace(/,/g, ''));
  if (!Number.isFinite(value) || (integer && !Number.isInteger(value))) {
    throw new Error(`Invalid ${label}: ${JSON.stringify(raw)}`);
  }
  return value;
}

export async function loadCsvInventory(directory = resolveCsvDirectory(), stockOwners = loadImportPolicy().stockOwners): Promise<CsvInventory> {
  directory = path.resolve(directory);
  const files = (await fs.promises.readdir(directory)).filter(file => /\.csv$/i.test(file)).sort();
  const records: CsvVehicle[] = [];

  const summary: CsvInventory['summary'] = {
    directory, files: 0, rows: 0, inputRows: 0, duplicateResolutions: [], byRooftop: Object.fromEntries(IMPORT_ROOFTOP_IDS.map(id => [id, 0])),
    ignoredFiles: [], warnings: {},
  };
  const warn = (key: string) => summary.warnings[key] = (summary.warnings[key] || 0) + 1;
  for (const filename of files) {
    const source = SOURCES.find(entry => filename.startsWith(entry.prefix));
    if (!source) { summary.ignoredFiles.push(filename); continue; }
    const match = filename.slice(source.prefix.length).match(/^(.+)_(New|Used)\.csv$/i);
    if (!match) throw new Error(`Unrecognized CSV filename for a selected rooftop: ${filename}`);
    const make = match[1];
    const isNew = match[2].toLowerCase() === 'new';
    let rowNumber = 1;
    let ageColumns = 0;
    let headerError: Error;
    const parser = csv({
      strict: true,
      mapHeaders: ({ header }) => {
        const normalized = header.replace(/^\uFEFF/, '').trim().toLowerCase();
        return normalized === 'age' ? `age_${++ageColumns}` : normalized;
      },
      mapValues: ({ value }) => value.trim(),
    });
    parser.on('headers', headers => {
      const required = [isNew ? 'stock#' : 'stock no', 'carline', 'description', 'colour', 'loc', 'dest loc', 'list price', 'age_1', 'status', 'open ro/po', ...(isNew ? ['fa', 'deal'] : ['year', 'reg no', 'odometer'])];
      const missing = required.filter(header => !headers.includes(header));
      if (missing.length) headerError = new Error(`${filename}: Missing columns: ${missing.join(', ')}`);
    });
    // Pentana's Holden export contains 20<CR>" PACK inside a quoted description.
    // Normalize only this recognizable inch-quote defect; keep other malformed CSV fatal.
    const content = (await fs.promises.readFile(path.join(directory, filename), 'utf8'))
      .replace(/(\d)\r"(?= [^"\r\n]*",)/g, (_match, digit) => {
        warn('repairedCarriageReturnInchQuote');
        return `${digit}""`;
      });
    await pipeline(Readable.from([content]), parser, new Writable({
      objectMode: true,
      write(row, _encoding, callback) {
        rowNumber++;
        try {
          if (headerError) throw headerError;
          const stockNumber = row[isNew ? 'stock#' : 'stock no'].replace(/\*O$/i, '').trim();
          if (!stockNumber) throw new Error('Missing stock number');
          const ageRaw = row.age_2 || row.age_1 || '';
          if (!ageRaw) warn('missingAgeDefaultedToZero');
          const age = Math.max(0, numberValue(ageRaw, 'age', true));
          if (!row['list price']) warn('missingListPriceDefaultedToZero');
          const vehicleCost = Math.max(0, numberValue(row['list price'], 'list price'));
          const status = row.status.toUpperCase() || 'IN-STOCK';
          const validStatuses = VehicleSchema.path('status').options.enum as string[];
          if (!validStatuses.includes(status)) throw new Error(`Unsupported status: ${status}`);
          if (row['open ro/po'] && !['Y', 'N'].includes(row['open ro/po'].toUpperCase())) throw new Error('open ro/po must be Y or N');
          let year: number;
          if (!isNew && row.year) {
            year = numberValue(row.year, 'year', true);
            if (year < 100) year += year >= 70 ? 1900 : 2000;
          } else {
            const yearMatch = `${row.description} ${row.carline}`.match(/\bMY\s?(\d{2})\b/i);
            year = yearMatch ? 2000 + Number(yearMatch[1]) : new Date().getFullYear();
            if (!yearMatch) warn('yearInferredFromImportYear');
          }
          if (year < 1900 || year > new Date().getFullYear() + 2) throw new Error(`Invalid year: ${year}`);
          if (!row.carline) warn('missingModelUsingDescriptionOrMake');
          records.push({
            stockNumber, rooftopId: source.rooftopId, make, franchise: make,
            model: row.carline || row.description || make, description: row.description,
            colour: row.colour, rego: isNew ? '' : row['reg no'],
            odometer: isNew ? 0 : Math.max(0, numberValue(row.odometer, 'odometer', true)),
            year, status, branchCode: row.loc || source.prefix.slice(0, 2),
            destLoc: row['dest loc'], dealNumber: row.deal || '', hasOpenRoPo: row['open ro/po'].toUpperCase() === 'Y',
            category: ['DEMO', 'DRIVE CARS'].includes(status) ? 'Demo' : ['LOANER', 'IN SERVICE', 'RENTAL'].includes(status) ? 'Loaner' : isNew ? 'New' : 'Used',
            vehicleCost, daysInStock: age,
          });
          summary.byRooftop[source.rooftopId]++;
          callback();
        } catch (error) { callback(new Error(`${filename}:${rowNumber}: ${error.message}`)); }
      },
    })).catch(error => { throw new Error(`${filename}: ${error.message}`); });
    if (headerError) throw headerError;
    if (!ageColumns) throw new Error(`${filename}: Missing CSV headers`);
    summary.files++;
  }
  summary.inputRows = records.length;
  const groups = new Map<string, CsvVehicle[]>();
  for (const record of records) groups.set(record.stockNumber, [...(groups.get(record.stockNumber) || []), record]);
  const selected: CsvVehicle[] = [];
  for (const [stockNumber, group] of groups) {
    if (group.length === 1) { selected.push(group[0]); continue; }
    const preferredOwner = stockOwners[stockNumber];
    const matches = group.filter(record => record.rooftopId === preferredOwner);
    if (!preferredOwner || matches.length !== 1) {
      throw new Error(`Duplicate stock ${stockNumber} in rooftops ${group.map(record => record.rooftopId).join(', ')}. Resolve its owner in csv-import-policy.json before importing. No data written.`);
    }
    selected.push(matches[0]);
    summary.duplicateResolutions.push({ stockNumber, keptRooftopId: preferredOwner, discardedRooftopIds: group.filter(record => record !== matches[0]).map(record => record.rooftopId) });
  }
  summary.byRooftop = Object.fromEntries(IMPORT_ROOFTOP_IDS.map(id => [id, selected.filter(record => record.rooftopId === id).length]));
  for (const id of IMPORT_ROOFTOP_IDS) {
    if (!summary.byRooftop[id]) throw new Error(`No vehicle rows for ${id}; all five rooftops must be present. No data written.`);
  }
  summary.rows = selected.length;
  return { directory, records: selected, summary };
}

export function assertOwnership(records: Record<string, any>[], existing: Record<string, any>[]) {
  selectImportRecords(records as CsvVehicle[], existing);
}

export function selectImportRecords(records: CsvVehicle[], existing: Record<string, any>[], skipProtectedConflicts = false, allowedTransfers = loadImportPolicy().allowedTransfers) {
  for (const record of records) {
    if (!IMPORT_ROOFTOP_IDS.includes(record.rooftopId)) throw new Error(`Rooftop outside import scope: ${record.rooftopId}`);
  }
  const incoming = new Map(records.map(record => [record.stockNumber, record]));
  const conflicts = existing.filter(vehicle => {
    const target = incoming.get(vehicle.stockNumber);
    if (!target || IMPORT_ROOFTOP_IDS.includes(vehicle.rooftopId)) return false;
    const approval = allowedTransfers[vehicle.stockNumber];
    return !approval || approval.fromRooftopId !== vehicle.rooftopId || approval.toRooftopId !== target.rooftopId;
  })
    .map(vehicle => ({ stockNumber: vehicle.stockNumber, existingRooftopId: vehicle.rooftopId, csvRooftopId: incoming.get(vehicle.stockNumber).rooftopId }));
  if (conflicts.length && !skipProtectedConflicts) {
    throw new Error(`Stocks belong to protected rooftops: ${JSON.stringify(conflicts)}. No data written. Review before using --skip-protected-conflicts.`);
  }
  const skipped = new Set(conflicts.map(conflict => conflict.stockNumber));
  return { records: records.filter(record => !skipped.has(record.stockNumber)), conflicts };
}

export function buildVehicle(record: CsvVehicle, rooftop: any, existing: any = {}, now = new Date()): CsvVehicle & Record<string, any> {
  const dateInStock = new Date(now.getTime() - record.daysInStock * DAY_MS);
  const postedRecon = existing.postedRecon || 0;
  const extras = existing.extras || 0;
  const totalStockCost = record.vehicleCost + postedRecon + extras;
  const rulesStatus = ['IN SERVICE', 'RECO'].includes(record.status) ? 'In Recon'
    : record.status === 'IN-STOCK' ? 'Available'
    : record.category === 'Demo' || record.category === 'Loaner' ? 'Demo' : record.status;
  const metrics = new RulesService().calculateMetrics(dateInStock, rulesStatus, totalStockCost,
    existing.advertisedPrice ?? null, !!existing.photos?.length, rooftop.dailyHoldingCostRate, existing.expectedReadyDate,
    record.category === 'Loaner' ? 'Used' : record.category);
  // Don't generate merchandising tasks for vehicles that have exited or are not available yet.
  if (['SOLD', 'DLR TRADE', 'ON-ORDER', 'IN-TRANSIT', 'PRODUCTION'].includes(record.status)) {
    metrics.recommendedAction = 'NONE'; metrics.actionReason = ''; metrics.isPriceReviewRequired = false; metrics.frontlineReady = false;
  }
  return {
    ...record, rooftopName: rooftop.name, clusterId: rooftop.clusterId, pentanaSource: rooftop.pentanaSourceSystem,
    postedRecon, extras, totalStockCost, dateInStock, ...metrics,
    daysInStock: record.daysInStock,
    ...(existing.status && existing.status !== record.status ? { lastStatusChangeDate: now } : {}),
  };
}

export function buildActionDeletes(docs: Record<string, any>[], existingByStock: Map<string, any>) {
  const groups = new Map<string, { rooftopId: string; action: string; source: string; stocks: string[] }>();
  for (const doc of docs) {
    const previous = existingByStock.get(doc.stockNumber)?.rooftopId;
    const source = previous && !IMPORT_ROOFTOP_IDS.includes(previous) ? previous : '';
    const key = JSON.stringify([doc.rooftopId, doc.recommendedAction, source]);
    if (!groups.has(key)) groups.set(key, { rooftopId: doc.rooftopId, action: doc.recommendedAction, source, stocks: [] });
    groups.get(key).stocks.push(doc.stockNumber);
  }
  return [...groups.values()].map(group => ({ deleteMany: { filter: {
    rooftopId: { $in: group.source ? [...IMPORT_ROOFTOP_IDS, group.source] : IMPORT_ROOFTOP_IDS },
    stockNumber: { $in: group.stocks }, status: 'open',
    ...(group.action !== 'NONE' ? { $or: [{ rooftopId: { $ne: group.rooftopId } }, { actionType: { $ne: group.action } }] } : {}),
  } } }));
}

export function assertInventoryUnchanged(expected: Record<string, any>[], current: Record<string, any>[]) {
  const byStock = new Map(expected.map(vehicle => [vehicle.stockNumber, vehicle]));
  const revision = (vehicle: any) => JSON.stringify([String(vehicle._id), vehicle.rooftopId, vehicle.updatedAt ? new Date(vehicle.updatedAt).getTime() : null]);
  if (current.length !== expected.length || current.some(vehicle => !byStock.has(vehicle.stockNumber) || revision(vehicle) !== revision(byStock.get(vehicle.stockNumber)))) {
    throw new Error('Inventory changed while preparing the import; run sync again. No data written.');
  }
}

export async function importCsvInventory(models: ImportModels, input: CsvInventory, options: { dryRun?: boolean; skipProtectedConflicts?: boolean } = {}) {
  const started = Date.now();
  const { vehicle, rooftop, action, feedLog } = models;
  const inputStocks = input.records.map(record => record.stockNumber);
  const policy = loadImportPolicy();
  const matched = await vehicle.find({ stockNumber: { $in: inputStocks } }).select({
    stockNumber: 1, rooftopId: 1, updatedAt: 1, status: 1, postedRecon: 1, extras: 1,
    advertisedPrice: 1, photos: { $slice: 1 }, expectedReadyDate: 1, vin: 1, vehicleCost: 1,
  }).lean();
  const selection = selectImportRecords(input.records, matched, options.skipProtectedConflicts, policy.allowedTransfers);
  const records = selection.records;
  const stocks = records.map(record => record.stockNumber);
  const importStocks = new Set(stocks);
  const existing = matched.filter((v: any) => importStocks.has(v.stockNumber));
  const existingByStock = new Map(existing.map((v: any) => [v.stockNumber, v]));
  const rooftops = await rooftop.find({ rooftopId: { $in: IMPORT_ROOFTOP_IDS } }).lean();
  const rooftopById = new Map(rooftops.map((r: any) => [r.rooftopId, r]));
  const absentFromCsv = await vehicle.countDocuments({ rooftopId: { $in: IMPORT_ROOFTOP_IDS }, stockNumber: { $nin: stocks } });
  const docs = records.map(record => buildVehicle(record, rooftopById.get(record.rooftopId) || SEED_ROOFTOPS.find(r => r.rooftopId === record.rooftopId), existingByStock.get(record.stockNumber)));
  // Validate every document before the first write; bulk update validators aren't sufficient.
  for (const doc of docs) {
    const complete = new vehicle({ ...existingByStock.get(doc.stockNumber), ...doc });
    const error = complete.validateSync();
    if (error) throw error;
  }
  const incomingByStock = new Map(records.map(record => [record.stockNumber, record]));
  const result = {
    dryRun: !!options.dryRun, ...input.summary, inputRows: input.summary.inputRows, rows: docs.length,
    skippedProtectedStocks: selection.conflicts,
    importedByRooftop: Object.fromEntries(IMPORT_ROOFTOP_IDS.map(id => [id, docs.filter(doc => doc.rooftopId === id).length])),
    inserted: stocks.length - existing.length, updated: existing.length,
    transferredWithinScope: existing.filter((v: any) => IMPORT_ROOFTOP_IDS.includes(v.rooftopId) && incomingByStock.get(v.stockNumber)?.rooftopId !== v.rooftopId).length,
    transferredFromOtherRooftops: existing.filter((v: any) => !IMPORT_ROOFTOP_IDS.includes(v.rooftopId)).length,
    absentFromCsvRetained: absentFromCsv,
  };
  if (options.dryRun) return result;

  const now = new Date();
  const modelCounts = await vehicle.aggregate([
    { $match: { stockNumber: { $nin: stocks } } },
    { $group: { _id: { make: '$make', model: '$model' }, count: { $sum: 1 } } },
  ]);
  const counts = new Map(modelCounts.map(group => [JSON.stringify([group._id.make, group._id.model]), group.count]));
  for (const doc of docs) {
    const key = JSON.stringify([doc.make, doc.model]); counts.set(key, (counts.get(key) || 0) + 1);
  }
  // Only refresh imported stocks' open recommendations; retain handled action history.
  const deleteActionOps = buildActionDeletes(docs, existingByStock);
  const upsertActionOps: any[] = [];
  for (const doc of docs) {
    if (doc.recommendedAction === 'NONE') continue;
    upsertActionOps.push({ updateOne: { filter: { rooftopId: doc.rooftopId, stockNumber: doc.stockNumber, actionType: doc.recommendedAction }, update: {
      $set: {
        vin: existingByStock.get(doc.stockNumber)?.vin || doc.stockNumber, vehicleTitle: `${doc.year} ${doc.make} ${doc.model}`,
        rooftopName: doc.rooftopName, reason: doc.actionReason, targetRooftopName: doc.recommendedTransferTarget,
        priority: ['PRICE', 'WHOLESALE'].includes(doc.recommendedAction) ? 'high' : doc.recommendedAction === 'HOLD' ? 'low' : 'medium',
        impactMetric: doc.recommendedAction === 'WHOLESALE' ? `Free up $${doc.totalStockCost.toLocaleString()} capital` : 'Capital and readiness optimization',
      }, $setOnInsert: { status: 'open' },
    }, upsert: true } });
  }
  // Ordered MongoDB bulks start a new wire batch whenever operation type changes.
  // Group deletes and upserts to avoid thousands of round trips inside the transaction.
  const actionOps = [...deleteActionOps, ...upsertActionOps];
  // Prepare the large import outside the transaction; verify revisions before writes.
  // Any concurrent change after this check is also protected by MongoDB write conflicts.
  const execute = async (session: any) => {
    const current = await vehicle.find({ stockNumber: { $in: stocks } })
      .select('stockNumber rooftopId updatedAt').session(session).lean();
    assertInventoryUnchanged(existing, current);
    for (const id of IMPORT_ROOFTOP_IDS) {
      const definition = SEED_ROOFTOPS.find(r => r.rooftopId === id);
      await rooftop.updateOne({ rooftopId: id }, { $setOnInsert: definition }, { upsert: true, session });
    }
    await vehicle.bulkWrite(docs.map(doc => ({ updateOne: {
      filter: { stockNumber: doc.stockNumber, rooftopId: existingByStock.get(doc.stockNumber)?.rooftopId || doc.rooftopId },
      update: { $set: { ...doc, sisterUnitsInGroup: counts.get(JSON.stringify([doc.make, doc.model])) - 1 }, $setOnInsert: { createdAt: now } },
      upsert: true,
    } })), { session, ordered: true });
    if (actionOps.length) await action.bulkWrite(actionOps, { session, ordered: true });
    await feedLog.create([{
      feedType: 'CSV_AUTOMATED_SYNC', scheduledWindow: 'On-demand CSV import', status: selection.conflicts.length ? 'WARNING' : 'SUCCESS',
      totalPentanaRows: input.summary.inputRows, totalWebsiteRows: 0, reconciledCount: docs.length, quarantinedCount: selection.conflicts.length,
      newArrivalsCount: result.inserted, soldExitsCount: docs.filter(doc => doc.status === 'SOLD').length,
      priceChangesCount: docs.filter(doc => existingByStock.has(doc.stockNumber) && existingByStock.get(doc.stockNumber).vehicleCost !== doc.vehicleCost).length,
      durationMs: Date.now() - started,
      notes: `Scoped CSV upsert for ${IMPORT_ROOFTOP_IDS.join(', ')}; ${input.summary.files} files; ${input.summary.duplicateResolutions.length} duplicate stock ownerships resolved; ${result.transferredFromOtherRooftops} approved external rooftop transfers; ${result.absentFromCsvRetained} absent records retained; ${selection.conflicts.length} protected stock conflicts skipped. Warnings: ${JSON.stringify(input.summary.warnings)}`,
    }], { session });
    return result;
  };
  // A replica set/Atlas transaction prevents a partial import and stock ownership races.
  return vehicle.db.transaction(session => execute(session));
}
