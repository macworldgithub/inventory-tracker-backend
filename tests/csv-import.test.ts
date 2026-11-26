import { test } from 'node:test';
import assert = require('node:assert/strict');
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { assertOwnership, buildVehicle, loadCsvInventory, selectImportRecords } from '../src/modules/ingest/csv-import';
import { SEED_ROOFTOPS } from '../src/data/seed-data';

const header = 'stock#,carline,description,fa,colour,loc,dest loc,list price,age,age,deal,status,open ro/po';
async function fixture(run: (directory: string) => Promise<void>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'inventory-csv-test-'));
  try {
    for (const [prefix, stock] of [['01_BooranCheltenham', 'A'], ['20_CranbourneHyundai', 'B'], ['40_SouthMorangHyundai', 'C']]) {
      await fs.writeFile(path.join(directory, `${prefix}_HYUNDAI_New.csv`), `${header}\n${stock}*O,TUCSON,"MY24, Elite",,WHITE,HYDB,,20000,,123,,PRODUCTION,N\n`);
    }
    await run(directory);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('ownership guard rejects protected rooftops and permits transfers within scope', () => {
  const records = [{ stockNumber: 'A', rooftopId: 'boorancheltenham' }];
  for (const rooftopId of ['berwickmg', 'southmorangkia', 'unknown-rooftop']) {
    assert.throws(() => assertOwnership(records, [{ stockNumber: 'A', rooftopId }]), /belong to/);
  }
  assert.throws(() => assertOwnership([{ stockNumber: 'X', rooftopId: 'southmorangkia' }], []), /outside import scope/);
  assert.doesNotThrow(() => assertOwnership(records, [{ stockNumber: 'A', rooftopId: 'boorancheltenham' }]));
  assert.doesNotThrow(() => assertOwnership(records, [{ stockNumber: 'A', rooftopId: 'cranbournehyundai' }]));
});

test('CSV handles duplicate age headers, quoted commas, order suffix and filename ownership', async () => {
  await fixture(async directory => {
    await fs.writeFile(path.join(directory, '90_BerwickMG_HYUNDAI_New.csv'), 'invalid protected file');
    const input = await loadCsvInventory(directory);
    assert.equal(input.records.length, 3);
    assert.equal(input.records[0].stockNumber, 'A');
    assert.equal(input.records[0].daysInStock, 123);
    assert.equal(input.records[0].description, 'MY24, Elite');
    assert.equal(input.records[0].rooftopId, 'boorancheltenham');
    assert.equal(input.records[0].branchCode, 'HYDB');
    assert.equal(input.records[0].year, 2024);
    assert.deepEqual(input.summary.ignoredFiles, ['90_BerwickMG_HYUNDAI_New.csv']);
    const doc = buildVehicle(input.records[0], SEED_ROOFTOPS[0], { postedRecon: 100, extras: 200, advertisedPrice: 25000, photos: ['existing.jpg'] });
    assert.equal(doc.totalStockCost, 20300);
    assert.equal(doc.frontlineReady, false);
    assert.equal(doc.recommendedAction, 'NONE');
    assert.equal(Object.prototype.hasOwnProperty.call(doc, 'photos'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(doc, 'advertisedPrice'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(doc, 'vin'), false);
    const inService = buildVehicle({ ...input.records[0], status: 'IN SERVICE', category: 'Loaner' }, SEED_ROOFTOPS[0], { advertisedPrice: 25000, photos: ['existing.jpg'] });
    assert.equal(inService.frontlineReady, false);
  });
});

test('CSV fails closed on duplicate stock numbers', async () => {
  await fixture(async directory => {
    const file = path.join(directory, '20_CranbourneHyundai_HYUNDAI_New.csv');
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('B*O', 'A*O'));
    await assert.rejects(loadCsvInventory(directory), /Duplicate stock A/);
  });
});

test('CSV fails closed on invalid numeric data, status and truncated rows', async () => {
  for (const [from, to, error] of [['20000', 'abc', /Invalid list price/], ['PRODUCTION', 'INVALID', /Unsupported status/], [',PRODUCTION,N', ',PRODUCTION', /Row length/]] as const) {
    await fixture(async directory => {
      const file = path.join(directory, '01_BooranCheltenham_HYUNDAI_New.csv');
      await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace(from, to));
      await assert.rejects(loadCsvInventory(directory), error);
    });
  }
});

test('CSV requires all three rooftops before any database work', async () => {
  await fixture(async directory => {
    await fs.unlink(path.join(directory, '40_SouthMorangHyundai_HYUNDAI_New.csv'));
    await assert.rejects(loadCsvInventory(directory), /No vehicle rows for southmoranghyundai/);
  });
});

test('Pentana carriage-return inch quote is repaired without losing later rows', async () => {
  await fixture(async directory => {
    const file = path.join(directory, '01_BooranCheltenham_HYUNDAI_New.csv');
    await fs.writeFile(file, (await fs.readFile(file, 'utf8')).replace('"MY24, Elite"', '"MY24 BLACK 20\r" PACK AUTO UTE"'));
    const input = await loadCsvInventory(directory);
    assert.equal(input.records.length, 3);
    assert.equal(input.records[0].description, 'MY24 BLACK 20" PACK AUTO UTE');
    assert.equal(input.summary.warnings.repairedCarriageReturnInchQuote, 1);
  });
});

test('explicit conflict skip excludes protected stocks without dropping internal transfers', async () => {
  await fixture(async directory => {
    const input = await loadCsvInventory(directory);
    const existing = [{stockNumber:'A',rooftopId:'southmorangkia'}, {stockNumber:'B',rooftopId:'southmoranghyundai'}];
    assert.throws(() => selectImportRecords(input.records,existing), /No data written/);
    const selected = selectImportRecords(input.records,existing,true);
    assert.deepEqual(selected.records.map(record => record.stockNumber),['B','C']);
    assert.deepEqual(selected.conflicts,[{stockNumber:'A',existingRooftopId:'southmorangkia',csvRooftopId:'boorancheltenham'}]);
  });
});
