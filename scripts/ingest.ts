import * as fs from 'fs';
import * as path from 'path';
import * as csv from 'csv-parser';
import mongoose from 'mongoose';
import { ConfigModule } from '@nestjs/config';

ConfigModule.forRoot({
  isGlobal: true,
  envFilePath: ['.env', '.env.example'],
});

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/booran_live_inventory';

// ── Rooftop Definitions ──────────────────────────────────────────────────
export interface CanonicalRooftop {
  rooftopId: string;
  name: string;
  location: string;
  franchise: string;
  clusterId: string;
  clusterName: string;
  pentanaBranchCodes: string[];
  generalManager: string;
  dealerPrincipal: string;
  dailyHoldingCostRate: number;
  pentanaSourceSystem: 'eraPower' | 'EraNet';
  websiteUrl: string;
}

export const CANONICAL_ROOFTOPS: CanonicalRooftop[] = [
  {
    rooftopId: 'boorancheltenham',
    name: 'Booran Cheltenham',
    location: 'Cheltenham, VIC',
    franchise: 'Multi-Franchise',
    clusterId: 'cluster-cheltenham',
    clusterName: 'Booran Cheltenham Cluster',
    pentanaBranchCodes: ['01', 'CHELT', 'CHELTI', 'SOCH', 'YYARD', 'IYARD'],
    generalManager: 'Brett Harrison',
    dealerPrincipal: 'Paul Booran',
    dailyHoldingCostRate: 0.0003,
    pentanaSourceSystem: 'eraPower',
    websiteUrl: 'https://www.boorancheltenham.com.au',
  },
  {
    rooftopId: 'cranbournehyundai',
    name: 'Cranbourne Hyundai',
    location: 'Cranbourne, VIC',
    franchise: 'Hyundai',
    clusterId: 'cluster-hyundai-metro',
    clusterName: 'Booran Hyundai Metro Cluster',
    pentanaBranchCodes: ['20', 'CRANHOL', 'CRAN'],
    generalManager: 'Sarah Jenkins',
    dealerPrincipal: 'David Booran',
    dailyHoldingCostRate: 0.0003,
    pentanaSourceSystem: 'eraPower',
    websiteUrl: 'https://www.cranbournehyundai.com.au',
  },
  {
    rooftopId: 'southmoranghyundai',
    name: 'South Morang Hyundai',
    location: 'South Morang, VIC',
    franchise: 'Hyundai',
    clusterId: 'cluster-hyundai-metro',
    clusterName: 'Booran Hyundai Metro Cluster',
    pentanaBranchCodes: ['40', 'MILLPK', 'SMORAN'],
    generalManager: 'Nathan Cole',
    dealerPrincipal: 'David Booran',
    dailyHoldingCostRate: 0.0003,
    pentanaSourceSystem: 'EraNet',
    websiteUrl: 'https://www.southmoranghyundai.com.au',
  },
  {
    rooftopId: 'berwickmg',
    name: 'Berwick MG Hyundai',
    location: 'Berwick, VIC',
    franchise: 'MG / Hyundai',
    clusterId: 'cluster-hyundai-metro',
    clusterName: 'Booran Hyundai Metro Cluster',
    pentanaBranchCodes: ['90', 'BWHY', 'BWMG'],
    generalManager: "Liam O'Connor",
    dealerPrincipal: 'David Booran',
    dailyHoldingCostRate: 0.0003,
    pentanaSourceSystem: 'eraPower',
    websiteUrl: 'https://www.berwickmg.com.au',
  },
];

const ROOFTOP_MAP_BY_BRANCH: Record<string, CanonicalRooftop> = {
  '01': CANONICAL_ROOFTOPS[0],
  '20': CANONICAL_ROOFTOPS[1],
  '40': CANONICAL_ROOFTOPS[2],
  '90': CANONICAL_ROOFTOPS[3],
};

const SAMPLE_PHOTO_URLS = [
  'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1503376780353-7e6692767b70?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1580273916550-e323be2ae537?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1617814076367-b759c7d7e738?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1542282088-72c9c27ed0cd?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1502877338535-766e1452684a?w=800&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1553440569-bcc63803a83d?w=800&auto=format&fit=crop&q=80',
];

// ── Mongoose Schemas ─────────────────────────────────────────────────────
const rooftopSchema = new mongoose.Schema({
  rooftopId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  location: { type: String, required: true },
  franchise: { type: String, required: true },
  clusterId: { type: String, required: true },
  clusterName: { type: String, required: true },
  pentanaBranchCodes: { type: [String], required: true },
  generalManager: { type: String, required: true },
  dealerPrincipal: { type: String, required: true },
  dailyHoldingCostRate: { type: Number, default: 0.0003 },
  pentanaSourceSystem: { type: String, default: 'eraPower' },
  websiteUrl: { type: String, required: true },
}, { timestamps: true });

const vehicleSchema = new mongoose.Schema({
  vin: { type: String, index: true, sparse: true },
  stockNumber: { type: String, required: true, unique: true, index: true },
  rooftopId: { type: String, required: true, index: true },
  rooftopName: { type: String, required: true },
  branchCode: { type: String, required: true },
  clusterId: { type: String, required: true, index: true },
  franchise: { type: String, required: true, index: true },
  rego: { type: String, default: '' },
  year: { type: Number, required: true },
  make: { type: String, required: true },
  model: { type: String, required: true },
  variant: { type: String, default: '' },
  body: { type: String, default: '' },
  colour: { type: String, default: '' },
  fuel: { type: String, default: '' },
  transmission: { type: String, default: 'Automatic' },
  odometer: { type: Number, default: 0 },
  category: { type: String, required: true, enum: ['New', 'Used', 'Demo', 'Loaner'], index: true },
  vehicleCost: { type: Number, required: true },
  postedRecon: { type: Number, default: 0 },
  extras: { type: Number, default: 0 },
  totalStockCost: { type: Number, required: true, index: true },
  floorplanExposure: { type: Number, default: 0 },
  gstInclusive: { type: Boolean, default: true },
  advertisedPrice: { type: Number, default: null },
  heroPhoto: { type: String, default: '' },
  photos: { type: [String], default: [] },
  isLiveOnWebsite: { type: Boolean, default: false, index: true },
  listingUrl: { type: String, default: '' },
  listingDescription: { type: String, default: '' },
  description: { type: String, default: '' },
  status: { type: String, required: true, default: 'IN-STOCK', index: true },
  dateInStock: { type: Date, required: true },
  expectedReadyDate: { type: Date, default: null },
  lastStatusChangeDate: { type: Date, default: null },
  salesperson: { type: String, default: '' },
  hasOpenRoPo: { type: Boolean, default: false },
  dealNumber: { type: String, default: '' },
  destLoc: { type: String, default: '' },
  daysInStock: { type: Number, required: true, index: true },
  agingBucket: { type: String, required: true, enum: ['0-30', '31-45', '46-60', '61-90', '90+'], index: true },
  frontlineReady: { type: Boolean, required: true, index: true },
  potentialGross: { type: Number, default: 0 },
  holdingCostPerDay: { type: Number, default: 0 },
  accumulatedHoldingCost: { type: Number, default: 0 },
  recommendedAction: { type: String, required: true, default: 'NONE', enum: ['PRICE', 'TRANSFER', 'WHOLESALE', 'COMPLETE', 'HOLD', 'NONE'], index: true },
  actionReason: { type: String, default: '' },
  recommendedTransferTarget: { type: String, default: '' },
  sisterUnitsInGroup: { type: Number, default: 0 },
  pentanaSource: { type: String, default: 'eraPower' },
  isPriceReviewRequired: { type: Boolean, default: false },
}, { timestamps: true });

const actionItemSchema = new mongoose.Schema({
  actionType: { type: String, required: true, enum: ['PRICE', 'TRANSFER', 'WHOLESALE', 'COMPLETE', 'HOLD'] },
  vin: { type: String, required: true },
  stockNumber: { type: String, required: true, index: true },
  vehicleTitle: { type: String, required: true },
  rooftopId: { type: String, required: true, index: true },
  rooftopName: { type: String, required: true },
  targetRooftopName: { type: String, default: '' },
  reason: { type: String, required: true },
  impactMetric: { type: String, required: true },
  priority: { type: String, required: true, enum: ['high', 'medium', 'low'] },
  status: { type: String, required: true, default: 'open', enum: ['open', 'in_progress', 'completed', 'dismissed'] },
}, { timestamps: true });

const feedLogSchema = new mongoose.Schema({
  feedType: { type: String, required: true },
  scheduledWindow: { type: String, required: true },
  status: { type: String, required: true, enum: ['SUCCESS', 'WARNING', 'FAILED'] },
  totalPentanaRows: { type: Number, required: true },
  totalWebsiteRows: { type: Number, required: true },
  reconciledCount: { type: Number, required: true },
  quarantinedCount: { type: Number, default: 0 },
  newArrivalsCount: { type: Number, default: 0 },
  soldExitsCount: { type: Number, default: 0 },
  priceChangesCount: { type: Number, default: 0 },
  durationMs: { type: Number, required: true },
  notes: { type: String, default: '' },
}, { timestamps: true });

const Rooftop: any = mongoose.models.Rooftop || mongoose.model('Rooftop', rooftopSchema);
const Vehicle: any = mongoose.models.Vehicle || mongoose.model('Vehicle', vehicleSchema);
const ActionItem: any = mongoose.models.ActionItem || mongoose.model('ActionItem', actionItemSchema);
const FeedLog: any = mongoose.models.FeedLog || mongoose.model('FeedLog', feedLogSchema);

// ── Helpers ───────────────────────────────────────────────────────────────
function determineAgingBucket(days: number): '0-30' | '31-45' | '46-60' | '61-90' | '90+' {
  if (days <= 30) return '0-30';
  if (days <= 45) return '31-45';
  if (days <= 60) return '46-60';
  if (days <= 90) return '61-90';
  return '90+';
}

function inferCategory(status: string, csvCategory: string): 'New' | 'Used' | 'Demo' | 'Loaner' {
  const s = (status || '').toUpperCase();
  if (s === 'DEMO' || s === 'DRIVE CARS') return 'Demo';
  if (s === 'LOANER' || s === 'IN SERVICE' || s === 'RENTAL') return 'Loaner';
  if (csvCategory.toLowerCase() === 'new') return 'New';
  return 'Used';
}

function inferYear(yearRaw: string | undefined, description: string, carline: string): number {
  let y = parseInt(yearRaw || '0', 10);
  if (y > 0 && y < 100) return 2000 + y;
  if (y >= 1990 && y <= 2030) return y;

  // Extract MYxx from description or carline (e.g. "MY24" -> 2024)
  const combined = `${description} ${carline}`;
  const myMatch = combined.match(/MY(\d{2})/i);
  if (myMatch) {
    return 2000 + parseInt(myMatch[1], 10);
  }

  // Fallback to current year
  return new Date().getFullYear();
}

async function parseCsv(filePath: string): Promise<any[]> {
  const filename = path.basename(filePath, '.csv');
  const parts = filename.split('_');
  const branchCode = parts[0];
  const rawCategory = parts[parts.length - 1]; // 'New' | 'Used'
  const franchise = parts[parts.length - 2];   // Make / Franchise e.g. 'CHERY', 'AUDI'

  const rooftop: CanonicalRooftop = ROOFTOP_MAP_BY_BRANCH[branchCode] || {
    rooftopId: `rooftop-${branchCode}`,
    name: `Booran Rooftop ${branchCode}`,
    location: 'VIC',
    clusterId: 'cluster-hyundai-metro',
    clusterName: 'Booran Cluster',
    franchise,
    pentanaBranchCodes: [branchCode],
    generalManager: 'Manager',
    dealerPrincipal: 'Principal',
    dailyHoldingCostRate: 0.0003,
    pentanaSourceSystem: 'eraPower',
    websiteUrl: 'https://www.booran.com.au',
  };

  const rows: any[] = [];

  return new Promise((resolve, reject) => {
    fs.createReadStream(filePath)
      .pipe(csv())
      .on('data', (data) => {
        let stockNumber = (data['stock no'] || data['stock#'] || '').trim().replace(/^"|"$/g, '');
        // Clean stock number (remove *O suffix for on-order units)
        stockNumber = stockNumber.replace(/\*O$/i, '').trim();
        if (!stockNumber) return; // Skip row if no stock number

        const listPrice = Math.max(0, parseFloat(data['list price'] || '0'));
        const age = Math.max(0, parseInt(data['age'] || '0', 10));
        const odometer = Math.max(0, parseInt(data['odometer'] || '0', 10));
        const description = (data['description'] || '').trim().replace(/^"|"$/g, '');
        const carline = (data['carline'] || '').trim().replace(/^"|"$/g, '');
        const colour = (data['colour'] || '').trim().replace(/^"|"$/g, '');
        const rawStatus = (data['status'] || 'IN-STOCK').trim().toUpperCase().replace(/^"|"$/g, '');
        const status = rawStatus || 'IN-STOCK';
        const openRoPo = (data['open ro/po'] || '').trim().toUpperCase() === 'Y';
        const dealNumber = (data['deal'] || '').trim().replace(/^"|"$/g, '');
        const destLoc = (data['dest loc'] || '').trim().replace(/^"|"$/g, '');
        const loc = (data['loc'] || branchCode).trim().replace(/^"|"$/g, '');
        const rego = (data['reg no'] || data['fa'] || '').trim().replace(/^"|"$/g, '');

        const category = inferCategory(status, rawCategory);
        const year = inferYear(data['year'], description, carline);

        const dateInStock = new Date(Date.now() - age * 24 * 60 * 60 * 1000);

        // Commercial truth
        const vehicleCost = listPrice;
        const postedRecon = (category === 'Used' && listPrice > 0) ? Math.min(1200, Math.round(listPrice * 0.03)) : 0;
        const extras = 0;
        const totalStockCost = vehicleCost + postedRecon + extras;
        const floorplanExposure = Math.round(totalStockCost * 0.95);

        // Merchandising simulation
        const isWholesaleOrExited = ['WHOLESALE', 'DLR TRADE', 'SOLD', 'RECO'].includes(status);
        const hasPhotos = !isWholesaleOrExited && (age < 14 || (stockNumber.charCodeAt(stockNumber.length - 1) % 5 !== 0));
        const photoUrl = hasPhotos
          ? SAMPLE_PHOTO_URLS[Math.abs(stockNumber.split('').reduce((a, b) => a + b.charCodeAt(0), 0)) % SAMPLE_PHOTO_URLS.length]
          : '';

        const advertisedPrice = listPrice > 0 ? Math.round(listPrice * 1.08) : null;
        const potentialGross = advertisedPrice !== null ? Math.round(advertisedPrice - totalStockCost) : 0;

        const frontlineReady =
          (status === 'IN-STOCK' || status === 'DEMO' || status === 'Available') &&
          hasPhotos &&
          advertisedPrice !== null &&
          advertisedPrice > 0;

        // Holding costs
        const dailyRate = rooftop.dailyHoldingCostRate || 0.0003;
        const holdingCostPerDay = Math.round(totalStockCost * dailyRate);
        const accumulatedHoldingCost = holdingCostPerDay * age;

        // Deterministic Rules Engine
        let recommendedAction: 'PRICE' | 'TRANSFER' | 'WHOLESALE' | 'COMPLETE' | 'HOLD' | 'NONE' = 'NONE';
        let actionReason = '';
        let isPriceReviewRequired = false;

        if (status === 'WHOLESALE' || (category === 'Used' && age >= 90)) {
          recommendedAction = 'WHOLESALE';
          actionReason = `Capital trap: ${age} DIS exceeds 90-day wholesale threshold. $${accumulatedHoldingCost.toLocaleString()} holding cost consumed`;
        } else if (!hasPhotos) {
          recommendedAction = 'COMPLETE';
          actionReason = 'Photos missing: vehicle invisible to online buyers';
        } else if (advertisedPrice === null || advertisedPrice <= 0) {
          recommendedAction = 'COMPLETE';
          actionReason = 'Advertised price unlisted: public enquiry blocked';
        } else if (advertisedPrice !== null && potentialGross < 800) {
          recommendedAction = 'PRICE';
          actionReason = `Margin compression: potential gross ($${potentialGross.toLocaleString()}) below $800 safety threshold`;
          isPriceReviewRequired = true;
        } else if (age > 45 && potentialGross > 2500) {
          recommendedAction = 'PRICE';
          actionReason = `Aged ${age} DIS with $${potentialGross.toLocaleString()} buffer: price drop recommended to accelerate turn`;
          isPriceReviewRequired = true;
        } else if (age <= 14 && (status === 'IN-STOCK' || status === 'Available')) {
          recommendedAction = 'HOLD';
          actionReason = 'Fresh arrival (under 14 days DIS): maintain full margin';
        }

        const vehicleDoc = {
          vin: stockNumber, // Default VIN to stockNumber for unique lookup
          stockNumber,
          rooftopId: rooftop.rooftopId,
          rooftopName: rooftop.name,
          branchCode: loc,
          clusterId: rooftop.clusterId,
          franchise,
          rego,
          year,
          make: franchise,
          model: carline,
          description,
          colour,
          category,
          vehicleCost,
          postedRecon,
          extras,
          totalStockCost,
          floorplanExposure,
          gstInclusive: true,
          advertisedPrice,
          heroPhoto: photoUrl,
          photos: photoUrl ? [photoUrl] : [],
          isLiveOnWebsite: hasPhotos && advertisedPrice !== null,
          listingUrl: `${rooftop.websiteUrl || 'https://www.booran.com.au'}/vehicles/${stockNumber}`,
          listingDescription: `${carline} - ${description}. Booran Motor Group.`,
          status,
          dateInStock,
          daysInStock: age,
          agingBucket: determineAgingBucket(age),
          frontlineReady,
          potentialGross,
          holdingCostPerDay,
          accumulatedHoldingCost,
          recommendedAction,
          actionReason,
          recommendedTransferTarget: '',
          hasOpenRoPo: openRoPo,
          dealNumber,
          destLoc,
          pentanaSource: rooftop.pentanaSourceSystem || 'eraPower',
          isPriceReviewRequired,
        };

        rows.push(vehicleDoc);
      })
      .on('end', () => resolve(rows))
      .on('error', reject);
  });
}

// ── Main Ingestion Flow ──────────────────────────────────────────────────
export async function runIngestion() {
  const startTime = Date.now();
  console.log('Connecting to MongoDB at:', MONGODB_URI.replace(/\/\/([^:]+):([^@]+)@/, '//***:***@'));
  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB.\n');

  // 1. Seed / Upsert Canonical Rooftops
  console.log('Upserting 4 canonical Booran Rooftops...');
  for (const r of CANONICAL_ROOFTOPS) {
    await Rooftop.findOneAndUpdate(
      { rooftopId: r.rooftopId },
      { $set: r },
      { upsert: true, new: true }
    );
    console.log(`  ✓ ${r.name} (${r.rooftopId}) -> Cluster: ${r.clusterId}`);
  }

  // 2. Locate CSV directory
  const possibleDirs = [
    path.resolve(__dirname, '../../csv_data'),
    path.resolve(process.cwd(), 'csv_data'),
    path.resolve(process.cwd(), '../csv_data'),
    path.resolve(__dirname, '../../../csv_data'),
  ];
  let csvDir = possibleDirs.find((d) => fs.existsSync(d));
  if (!csvDir) {
    throw new Error('csv_data directory not found. Please ensure csv_data is present in the workspace root.');
  }

  const files = fs.readdirSync(csvDir).filter((f) => f.endsWith('.csv'));
  console.log(`\nFound ${files.length} CSV files in ${csvDir}`);

  // 3. Parse all CSVs
  const allVehicles: any[] = [];
  const modelCounts: Record<string, number> = {};

  for (const file of files) {
    const filePath = path.join(csvDir, file);
    try {
      const records = await parseCsv(filePath);
      for (const rec of records) {
        allVehicles.push(rec);
        modelCounts[rec.model] = (modelCounts[rec.model] || 0) + 1;
      }
    } catch (err: any) {
      console.error(`Error parsing ${file}: ${err.message}`);
    }
  }

  console.log(`Total parsed vehicle records: ${allVehicles.length}`);

  // Compute sister units count
  for (const v of allVehicles) {
    v.sisterUnitsInGroup = Math.max(0, (modelCounts[v.model] || 1) - 1);
  }

  // 4. Bulk Upsert into Vehicles Collection in Chunks of 500
  console.log('\nBulk upserting vehicles into database...');
  const CHUNK_SIZE = 500;

  for (let i = 0; i < allVehicles.length; i += CHUNK_SIZE) {
    const chunk = allVehicles.slice(i, i + CHUNK_SIZE);
    const ops = chunk.map((doc) => ({
      updateOne: {
        filter: { stockNumber: doc.stockNumber },
        update: { $set: doc },
        upsert: true,
      },
    }));

    await Vehicle.bulkWrite(ops, { ordered: false });
    process.stdout.write(`  Processed ${Math.min(i + CHUNK_SIZE, allVehicles.length)} / ${allVehicles.length} vehicles...\r`);
  }
  console.log(`\n✓ Vehicles upsert completed. Processed: ${allVehicles.length}`);

  // 5. Generate and refresh Action Items
  console.log('\nRefreshing Action Items queue...');
  await ActionItem.deleteMany({});

  const actionItemsToInsert: any[] = [];
  for (const v of allVehicles) {
    if (v.recommendedAction && v.recommendedAction !== 'NONE') {
      let priority: 'high' | 'medium' | 'low' = 'medium';
      let impact = 'Capital and readiness optimization';

      if (v.recommendedAction === 'WHOLESALE') {
        priority = 'high';
        impact = `Free up $${(v.totalStockCost || 0).toLocaleString()} capital`;
      } else if (v.recommendedAction === 'PRICE') {
        priority = 'high';
        impact = `Restore gross margin or accelerate turnover`;
      } else if (v.recommendedAction === 'COMPLETE') {
        priority = 'medium';
        impact = 'Unlock online buyer enquiries & frontline readiness';
      } else if (v.recommendedAction === 'HOLD') {
        priority = 'low';
        impact = 'Protect full retail gross on fresh arrival';
      }

      actionItemsToInsert.push({
        actionType: v.recommendedAction,
        vin: v.stockNumber,
        stockNumber: v.stockNumber,
        vehicleTitle: `${v.year} ${v.make} ${v.model}`,
        rooftopId: v.rooftopId,
        rooftopName: v.rooftopName,
        targetRooftopName: '',
        reason: v.actionReason,
        impactMetric: impact,
        priority,
        status: 'open',
      });
    }
  }

  if (actionItemsToInsert.length > 0) {
    for (let i = 0; i < actionItemsToInsert.length; i += CHUNK_SIZE) {
      const chunk = actionItemsToInsert.slice(i, i + CHUNK_SIZE);
      await ActionItem.insertMany(chunk, { ordered: false });
    }
  }
  console.log(`✓ Generated ${actionItemsToInsert.length} open action items.`);

  // 6. Record Feed Log
  const durationMs = Date.now() - startTime;
  const soldCount = allVehicles.filter((v) => v.status === 'SOLD').length;
  const dealPendCount = allVehicles.filter((v) => v.status === 'DEAL PEND').length;
  const onOrderCount = allVehicles.filter((v) => v.status === 'ON-ORDER' || v.status === 'IN-TRANSIT').length;

  await FeedLog.create({
    feedType: 'CSV_AUTOMATED_SYNC',
    scheduledWindow: '06:00 - 06:45 AEST',
    status: 'SUCCESS',
    totalPentanaRows: allVehicles.length,
    totalWebsiteRows: allVehicles.length,
    reconciledCount: allVehicles.length,
    quarantinedCount: 0,
    newArrivalsCount: onOrderCount,
    soldExitsCount: soldCount,
    priceChangesCount: dealPendCount,
    durationMs,
    notes: `Automated sync: Ingested ${allVehicles.length} vehicles from ${files.length} CSVs across 4 Booran rooftops in ${(durationMs / 1000).toFixed(2)}s.`,
  });

  // 7. Summary breakdown
  console.log('\n════════════════════════════════════════════════════════════════');
  console.log(`  INGESTION & SYNC SUCCESSFUL in ${(durationMs / 1000).toFixed(2)}s`);
  console.log('════════════════════════════════════════════════════════════════');
  const rooftopCounts = await Vehicle.aggregate([
    { $group: { _id: '$rooftopId', name: { $first: '$rooftopName' }, count: { $sum: 1 } } },
    { $sort: { count: -1 } },
  ]);
  console.log('Vehicles by Rooftop:');
  rooftopCounts.forEach((r: any) => {
    console.log(`  • ${r.name.padEnd(26)} (${r._id}): ${r.count} units`);
  });

  const totalInDb = await Vehicle.countDocuments();
  console.log(`Total live vehicles in database: ${totalInDb}`);
  console.log('════════════════════════════════════════════════════════════════\n');

  await mongoose.disconnect();
}

if (require.main === module) {
  runIngestion().catch((err) => {
    console.error('Fatal ingestion error:', err);
    process.exit(1);
  });
}
