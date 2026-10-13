import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Rooftop, RooftopDocument } from '../../database/schemas/rooftop.schema';
import { Vehicle, VehicleDocument } from '../../database/schemas/vehicle.schema';
import { ActionItem, ActionItemDocument } from '../../database/schemas/action.schema';
import { FeedLog, FeedLogDocument } from '../../database/schemas/feed-log.schema';
import { RulesService } from '../rules/rules.service';
import * as fs from 'fs';
import * as path from 'path';
import * as csvParser from 'csv-parser';
import {
  SEED_ROOFTOPS,
  NormalizedPentanaRecord,
  RawWebsiteRecord,
  IN_TRANSIT_LOC_CODES,
} from '../../data/seed-data';

@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    @InjectModel(Rooftop.name) private rooftopModel: Model<RooftopDocument>,
    @InjectModel(Vehicle.name) private vehicleModel: Model<VehicleDocument>,
    @InjectModel(ActionItem.name) private actionItemModel: Model<ActionItemDocument>,
    @InjectModel(FeedLog.name) private feedLogModel: Model<FeedLogDocument>,
    private rulesService: RulesService,
  ) { }

  async onModuleInit() {
    // Seed initial rooftops if database is empty
    const rooftopCount = await this.rooftopModel.countDocuments();
    if (rooftopCount === 0) {
      this.logger.log('Database empty. Seeding Booran Motor Group rooftops...');
      await this.seedRooftops();
    } else {
      // Always upsert rooftops to keep them in sync
      await this.seedRooftops();
    }

    // Always run CSV ingestion on startup to ensure DB is in sync with data_csv
    const vehicleCount = await this.vehicleModel.countDocuments();
    if (vehicleCount === 0) {
      this.logger.log('No vehicles found. Running initial CSV ingestion...');
      await this.runCsvIngestion('CSV_INITIAL_LOAD', 'Initial CSV Import');
    }
  }

  private async seedRooftops() {
    for (const r of SEED_ROOFTOPS) {
      await this.rooftopModel.findOneAndUpdate(
        { rooftopId: r.rooftopId },
        { $set: r },
        { upsert: true, new: true }
      );
    }
    this.logger.log(`Seeded ${SEED_ROOFTOPS.length} Booran rooftops`);
  }

  // ============ CSV DISCOVERY ============

  /**
   * Locate the data_csv directory relative to the running process.
   */
  private findCsvDir(): string {
    const possibleDirs = [
      path.resolve(process.cwd(), 'data_csv'),
      path.resolve(__dirname, '..', '..', '..', 'data_csv'),
      path.resolve(__dirname, '..', '..', '..', '..', 'data_csv'),
    ];
    for (const d of possibleDirs) {
      if (fs.existsSync(d)) return d;
    }
    throw new Error(`data_csv directory not found. Searched: ${possibleDirs.join(', ')}`);
  }

  /**
   * Determine rooftopId from CSV filename branchCode prefix.
   */
  private resolveRooftopFromFilename(filename: string): { rooftopId: string; branchCode: string; franchise: string; category: 'New' | 'Used' } | null {
    const parts = path.basename(filename, '.csv').split('_');
    if (parts.length < 3) return null;
    const branchCode = parts[0];
    const category = (parts[parts.length - 1] === 'New' ? 'New' : 'Used') as 'New' | 'Used';
    const franchise = parts[parts.length - 2];

    let rooftopId = '';
    switch (branchCode) {
      case '01': rooftopId = 'boorancheltenham'; break;
      case '20': rooftopId = 'cranbournehyundai'; break;
      case '40': rooftopId = 'southmoranghyundai'; break;
      case '90': rooftopId = 'berwickmg'; break;
      default: return null;
    }

    return { rooftopId, branchCode, franchise, category };
  }

  // ============ CSV PARSING ============

  private parseCsvLine(line: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  }

  private inferCategory(status: string, csvCategory: 'New' | 'Used'): 'New' | 'Used' | 'Demo' | 'Loaner' {
    const upper = (status || '').toUpperCase();
    if (upper === 'DEMO') return 'Demo';
    if (upper === 'LOANER' || upper === 'IN SERVICE' || upper === 'DRIVE CARS') return 'Loaner';
    if (csvCategory === 'New') return 'New';
    return 'Used';
  }

  private extractYear(carline: string, description: string): number {
    const text = `${carline} ${description}`;
    const myMatch = text.match(/\bMY(\d{2})\b/i);
    if (myMatch) return 2000 + parseInt(myMatch[1], 10);
    const fourDigitMatch = text.match(/\b(202[0-9])\b/);
    if (fourDigitMatch) return parseInt(fourDigitMatch[1], 10);
    return 2026;
  }

  /**
   * Asynchronously parse a single CSV file into NormalizedPentanaRecord[].
   */
  private async parseSingleCsvFile(
    filePath: string,
    franchise: string,
    csvCategory: 'New' | 'Used',
  ): Promise<NormalizedPentanaRecord[]> {
    return new Promise((resolve, reject) => {
      const records: NormalizedPentanaRecord[] = [];
      fs.createReadStream(filePath)
        .pipe(csvParser())
        .on('data', (row: any) => {
          try {
            const stockNumber = (row['stock no'] || row['stock#'] || '').trim();
            if (!stockNumber) return;

            const status = (row['status'] || 'IN-STOCK').trim().toUpperCase();
            const loc = (row['loc'] || '').trim();
            const destLoc = (row['dest loc'] || '').trim();
            const colour = (row['colour'] || '').trim();
            const carline = (row['carline'] || '').trim();
            const description = (row['description'] || '').trim();
            const listPrice = parseFloat(row['list price'] || '0') || 0;
            const openRoPo = (row['open ro/po'] || row['open ro'] || '').trim().toUpperCase() === 'Y';
            const deal = (row['deal'] || row['deal number'] || '').trim();

            let daysInStock = 0;
            let year: number | undefined;
            let rego: string | undefined;
            let odometer: number | undefined;

            if (csvCategory === 'Used') {
              daysInStock = parseInt(row['age'] || '0', 10) || 0;
              let rawYear = parseInt(row['year'] || '0', 10);
              if (rawYear > 0 && rawYear < 100) rawYear += 2000;
              year = rawYear > 0 ? rawYear : this.extractYear(carline, description);
              rego = (row['reg no'] || row['fa'] || '').trim();
              odometer = parseInt(row['odometer'] || '0', 10) || 0;
            } else {
              // New CSV: age column may be first (empty) or second (the real one)
              daysInStock = parseInt(row['age'] || '0', 10) || 0;
              year = this.extractYear(carline, description);
            }

            records.push({
              stockNumber,
              carline,
              description,
              colour,
              loc: loc || '',
              destLoc,
              listPrice,
              daysInStock: Math.max(0, daysInStock),
              deal,
              status,
              openRoPo,
              year,
              rego,
              odometer,
              category: this.inferCategory(status, csvCategory),
              make: franchise,
            });
          } catch (err) {
            this.logger.warn(`Error parsing row in ${path.basename(filePath)}: ${err}`);
          }
        })
        .on('end', () => resolve(records))
        .on('error', reject);
    });
  }

  /**
   * Parse all CSV files in data_csv directory.
   * Returns normalized Pentana records and synthetic website records.
   */
  async parseAllCsvFiles(): Promise<{ pentanaRecords: NormalizedPentanaRecord[]; websiteRecords: RawWebsiteRecord[] }> {
    const csvDir = this.findCsvDir();
    const files = fs.readdirSync(csvDir).filter(f => f.endsWith('.csv')).sort();

    const pentanaRecords: NormalizedPentanaRecord[] = [];
    const websiteRecords: RawWebsiteRecord[] = [];

    for (const file of files) {
      const mapping = this.resolveRooftopFromFilename(file);
      if (!mapping) {
        this.logger.warn(`Could not resolve rooftop for CSV: ${file} — skipping`);
        continue;
      }

      const filePath = path.join(csvDir, file);
      const records = await this.parseSingleCsvFile(filePath, mapping.franchise, mapping.category);

      for (const r of records) {
        pentanaRecords.push(r);

        const shouldBeOnline = !['ON-ORDER', 'IN-TRANSIT', 'SOLD', 'DLR TRADE', 'WHOLESALE', 'RECO', 'CHANGING'].includes(r.status);
        websiteRecords.push({
          stockNumber: r.stockNumber,
          advertisedPrice: r.listPrice > 0 ? Math.round(r.listPrice * 1.08) : null,
          heroPhoto: shouldBeOnline && r.listPrice > 0 ? 'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?w=800&auto=format&fit=crop&q=80' : '',
          photos: shouldBeOnline && r.listPrice > 0 ? ['https://images.unsplash.com/photo-1552519507-da3b142c6e3d?w=800&auto=format&fit=crop&q=80'] : [],
          isLiveOnWebsite: shouldBeOnline && r.listPrice > 0,
          listingUrl: `https://www.booran.com.au/vehicles/${r.stockNumber}`,
          listingDescription: `${r.carline} - ${r.description}. Booran Motor Group.`,
        });
      }

      this.logger.log(`Parsed ${file}: ${records.length} records (${mapping.category}, ${mapping.franchise})`);
    }

    return { pentanaRecords, websiteRecords };
  }

  // ============ FEED RECONCILIATION ============

  async runCsvIngestion(feedType: string = 'MANUAL_TRIGGER', scheduledWindow: string = 'Immediate Ingest'): Promise<FeedLog> {
    const { pentanaRecords, websiteRecords } = await this.parseAllCsvFiles();
    this.logger.log(`Parsed ${pentanaRecords.length} records from data_csv`);
    return this.processFeeds(pentanaRecords, websiteRecords, feedType, scheduledWindow);
  }

  async processFeeds(
    pentanaRecords: NormalizedPentanaRecord[],
    websiteRecords: RawWebsiteRecord[],
    feedType: string = 'MANUAL_TRIGGER',
    scheduledWindow: string = 'Immediate Ingest'
  ): Promise<FeedLog> {
    const startTime = Date.now();
    this.logger.log(`Starting feed reconciliation: ${pentanaRecords.length} DMS records, ${websiteRecords.length} Website records`);

    const rooftops = await this.rooftopModel.find().lean();
    const rooftopMap = new Map<string, Rooftop>();
    const branchMap = new Map<string, Rooftop>();

    for (const r of rooftops) {
      rooftopMap.set(r.rooftopId, r);
      for (const branch of r.pentanaBranchCodes) {
        branchMap.set(branch, r);
      }
    }

    // Filename-based rooftop fallback: use branchCode prefix from ingest
    const branchCodeToRooftopId: Record<string, string> = {
      '01': 'boorancheltenham',
      '20': 'cranbournehyundai',
      '40': 'southmoranghyundai',
      '90': 'berwickmg',
    };

    // Website data joined on stockNumber
    const websiteMap = new Map<string, RawWebsiteRecord>();
    for (const w of websiteRecords) {
      websiteMap.set(w.stockNumber, w);
    }

    let reconciledCount = 0;
    let quarantinedCount = 0;
    const actionsToCreate: any[] = [];
    const vehiclesToUpsert: any[] = [];

    // Clear old action items for fresh calculation
    await this.actionItemModel.deleteMany({});

    // Count model occurrences for sister-unit calculation
    const modelCounts = new Map<string, number>();
    for (const p of pentanaRecords) {
      modelCounts.set(p.carline, (modelCounts.get(p.carline) || 0) + 1);
    }

    // Build set of CSV stock numbers (for orphan cleanup)
    const csvStockSet = new Set(pentanaRecords.map(p => p.stockNumber));

    // Remove vehicles no longer in any CSV
    const orphanResult = await this.vehicleModel.deleteMany({
      stockNumber: { $nin: Array.from(csvStockSet) },
    });
    if (orphanResult.deletedCount > 0) {
      this.logger.log(`Removed ${orphanResult.deletedCount} orphaned vehicles from previous feeds`);
    }

    for (const pentana of pentanaRecords) {
      // Resolve rooftop from loc code first, then IN_TRANSIT codes, then franchise match
      let rooftop = branchMap.get(pentana.loc);

      if (!rooftop && IN_TRANSIT_LOC_CODES.includes(pentana.loc)) {
        // In-transit: try franchise match among rooftops
        rooftop = rooftops.find(r => r.franchise.toUpperCase().includes(pentana.make.toUpperCase()) || r.franchise === 'MG / Hyundai') as any;
      }

      if (!rooftop) {
        // Last resort: franchise match
        rooftop = rooftops.find(r => r.franchise.toUpperCase().includes(pentana.make.toUpperCase())) as any;
      }

      if (!rooftop) {
        quarantinedCount++;
        this.logger.debug(`Quarantined: ${pentana.stockNumber} - unknown loc '${pentana.loc}', make='${pentana.make}'`);
        continue;
      }

      const web = websiteMap.get(pentana.stockNumber);
      const vehicleCost = pentana.listPrice;
      const totalStockCost = vehicleCost;
      const advertisedPrice = web?.advertisedPrice ?? null;
      const hasPhotos = web ? (web.photos && web.photos.length > 0) : false;

      // Year resolution
      let year = pentana.year || 2026;
      if (!pentana.year && pentana.description) {
        const myMatch = pentana.description.match(/MY(\d{2})/i);
        if (myMatch) year = 2000 + parseInt(myMatch[1]);
        else {
          const y4 = pentana.description.match(/\b(202[0-9])\b/);
          if (y4) year = parseInt(y4[1]);
        }
      }

      const now = new Date();
      const dateInStock = new Date(now.getTime() - pentana.daysInStock * 24 * 60 * 60 * 1000);

      // Transfer opportunity within same cluster
      let transferCandidate = '';
      if (pentana.category === 'Used' || pentana.category === 'Loaner') {
        const otherRooftopInCluster = rooftops.find(
          r => r.clusterId === (rooftop as any).clusterId && r.rooftopId !== (rooftop as any).rooftopId
        );
        if (otherRooftopInCluster) {
          transferCandidate = otherRooftopInCluster.name;
        }
      }

      const rulesStatus = this.mapStatusForRules(pentana.status);

      const metrics = this.rulesService.calculateMetrics(
        dateInStock,
        rulesStatus,
        totalStockCost,
        advertisedPrice,
        hasPhotos,
        (rooftop as any).dailyHoldingCostRate,
        null,
        pentana.category === 'Loaner' ? 'Used' : pentana.category,
        transferCandidate
      );

      const vehicleDoc = {
        vin: pentana.stockNumber,
        stockNumber: pentana.stockNumber,
        rooftopId: (rooftop as any).rooftopId,
        rooftopName: (rooftop as any).name,
        branchCode: pentana.loc || (rooftop as any).rooftopId,
        clusterId: (rooftop as any).clusterId,
        franchise: (rooftop as any).franchise,
        rego: pentana.rego || '',
        year,
        make: pentana.make,
        model: pentana.carline,
        variant: '',
        description: pentana.description,
        body: '',
        colour: pentana.colour,
        fuel: '',
        transmission: 'Automatic',
        odometer: pentana.odometer || 0,
        category: pentana.category,
        vehicleCost,
        postedRecon: 0,
        extras: 0,
        totalStockCost,
        floorplanExposure: Math.round(vehicleCost * 0.95),
        gstInclusive: true,
        advertisedPrice,
        heroPhoto: web?.heroPhoto || '',
        photos: web?.photos || [],
        isLiveOnWebsite: web?.isLiveOnWebsite || false,
        listingUrl: web?.listingUrl || '',
        listingDescription: web?.listingDescription || '',
        status: pentana.status,
        dateInStock,
        expectedReadyDate: null,
        lastStatusChangeDate: null,
        salesperson: '',
        hasOpenRoPo: pentana.openRoPo,
        dealNumber: pentana.deal || '',
        destLoc: pentana.destLoc || '',
        daysInStock: metrics.daysInStock,
        agingBucket: metrics.agingBucket,
        frontlineReady: metrics.frontlineReady,
        potentialGross: metrics.potentialGross,
        holdingCostPerDay: metrics.holdingCostPerDay,
        accumulatedHoldingCost: metrics.accumulatedHoldingCost,
        recommendedAction: metrics.recommendedAction,
        actionReason: metrics.actionReason,
        recommendedTransferTarget: metrics.recommendedTransferTarget,
        sisterUnitsInGroup: Math.max(0, (modelCounts.get(pentana.carline) || 1) - 1),
        pentanaSource: (rooftop as any).pentanaSourceSystem || 'eraPower',
        isPriceReviewRequired: metrics.isPriceReviewRequired,
      };

      vehiclesToUpsert.push(vehicleDoc);
      reconciledCount++;

      if (metrics.recommendedAction !== 'NONE') {
        let priority: 'high' | 'medium' | 'low' = 'medium';
        let impact = 'Capital and readiness optimization';

        if (metrics.recommendedAction === 'WHOLESALE') {
          priority = 'high';
          impact = `Free up $${totalStockCost.toLocaleString()} capital`;
        } else if (metrics.recommendedAction === 'PRICE') {
          priority = 'high';
          impact = `Restore $${Math.abs(metrics.potentialGross).toLocaleString()} gross or trigger turn`;
        } else if (metrics.recommendedAction === 'COMPLETE') {
          priority = 'medium';
          impact = 'Unlock online enquiries & frontline readiness';
        } else if (metrics.recommendedAction === 'TRANSFER') {
          priority = 'low';
          impact = `Rebalance to ${metrics.recommendedTransferTarget || 'sister rooftop'}`;
        } else if (metrics.recommendedAction === 'HOLD') {
          priority = 'low';
          impact = 'Protect full retail gross on fresh inventory';
        }

        actionsToCreate.push({
          actionType: metrics.recommendedAction,
          vin: pentana.stockNumber,
          stockNumber: pentana.stockNumber,
          vehicleTitle: `${year} ${pentana.make} ${pentana.carline}`,
          rooftopId: (rooftop as any).rooftopId,
          rooftopName: (rooftop as any).name,
          targetRooftopName: metrics.recommendedTransferTarget,
          reason: metrics.actionReason,
          impactMetric: impact,
          priority,
          status: 'open',
        });
      }
    }

    // Bulk upsert vehicles
    if (vehiclesToUpsert.length > 0) {
      const bulkOps = vehiclesToUpsert.map(v => ({
        updateOne: {
          filter: { stockNumber: v.stockNumber },
          update: { $set: v },
          upsert: true,
        },
      }));
      await this.vehicleModel.collection.bulkWrite(bulkOps, { ordered: false });
    }

    if (actionsToCreate.length > 0) {
      await this.actionItemModel.insertMany(actionsToCreate);
    }

    const durationMs = Date.now() - startTime;

    const soldCount = pentanaRecords.filter(r => r.status === 'SOLD').length;
    const dealPendCount = pentanaRecords.filter(r => r.status === 'DEAL PEND').length;
    const onOrderCount = pentanaRecords.filter(r => r.status === 'ON-ORDER').length;

    const feedLog = await this.feedLogModel.create({
      feedType,
      scheduledWindow,
      status: quarantinedCount === 0 ? 'SUCCESS' : 'WARNING',
      totalPentanaRows: pentanaRecords.length,
      totalWebsiteRows: websiteRecords.length,
      reconciledCount,
      quarantinedCount,
      newArrivalsCount: onOrderCount,
      soldExitsCount: soldCount,
      priceChangesCount: dealPendCount,
      durationMs,
      notes: `Reconciled ${reconciledCount} units across ${SEED_ROOFTOPS.length} Booran rooftops from data_csv. Generated ${actionsToCreate.length} deterministic action items. Quarantined: ${quarantinedCount}.`
    });

    this.logger.log(`Feed reconciliation completed in ${durationMs}ms: ${reconciledCount} active units, ${actionsToCreate.length} actions, ${quarantinedCount} quarantined.`);
    return feedLog;
  }

  /**
   * Map real Pentana DMS statuses to rules-engine compatible statuses.
   */
  private mapStatusForRules(status: string): string {
    switch (status) {
      case 'IN-STOCK': return 'Available';
      case 'DEAL PEND': return 'Reserved';
      case 'IN SERVICE':
      case 'RECO': return 'In Recon';
      case 'WHOLESALE': return 'Wholesale';
      case 'SOLD': return 'Sold';
      case 'DEMO':
      case 'LOANER':
      case 'DRIVE CARS': return 'Demo';
      case 'DLR TRADE': return 'Wholesale';
      case 'IN-TRANSIT':
      case 'ON-ORDER': return 'Available';
      case 'CHANGING':
      case 'RENTAL': return 'Demo';
      default: return 'Available';
    }
  }
}
