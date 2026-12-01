import { test } from 'node:test';
import assert = require('node:assert/strict');
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { assertOwnership, buildVehicle, loadCsvInventory, selectImportRecords, resolveCsvDirectory, assertInventoryUnchanged, buildActionDeletes } from '../src/modules/ingest/csv-import';
import { SEED_ROOFTOPS } from '../src/data/seed-data';

const header = 'stock#,carline,description,fa,colour,loc,dest loc,list price,age,age,deal,status,open ro/po';
async function fixture(run: (directory: string) => Promise<void>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'inventory-csv-test-'));
  try {
    for (const [prefix, stock] of [['01_BooranCheltenham', 'A'], ['20_CranbourneHyundai', 'B'], ['40_SouthMorangHyundai', 'C'], ['70_SouthMorangKIA', 'D'], ['90_BerwickMG_Hyundai', 'E']]) {
      await fs.writeFile(path.join(directory, `${prefix}_HYUNDAI_New.csv`), `${header}\n${stock}*O,TUCSON,"MY24, Elite",,WHITE,HYDB,,20000,,123,,PRODUCTION,N\n`);
    }
    await run(directory);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
}

test('ownership guard rejects protected rooftops and permits transfers within scope', () => {
  const records = [{ stockNumber: 'A', rooftopId: 'boorancheltenham' }];
  for (const rooftopId of ['bydsouthmorang', 'unknown-rooftop']) {
    assert.throws(() => assertOwnership(records, [{ stockNumber: 'A', rooftopId }]), /belong to/);
  }
  assert.throws(() => assertOwnership([{ stockNumber: 'X', rooftopId: 'bydsouthmorang' }], []), /outside import scope/);
  assert.doesNotThrow(() => assertOwnership(records, [{ stockNumber: 'A', rooftopId: 'boorancheltenham' }]));
  assert.doesNotThrow(() => assertOwnership(records, [{ stockNumber: 'A', rooftopId: 'cranbournehyundai' }]));
});

test('CSV handles duplicate age headers, quoted commas, order suffix and filename ownership', async () => {
  await fixture(async directory => {
    await fs.writeFile(path.join(directory, '99_Unrelated_HYUNDAI_New.csv'), 'invalid protected file');
    const input = await loadCsvInventory(directory);
    assert.equal(input.records.length, 5);
    assert.equal(input.records[0].stockNumber, 'A');
    assert.equal(input.records[0].daysInStock, 123);
    assert.equal(input.records[0].description, 'MY24, Elite');
    assert.equal(input.records[0].rooftopId, 'boorancheltenham');
    assert.equal(input.records[0].branchCode, 'HYDB');
    assert.equal(input.records[0].year, 2024);
    assert.deepEqual(input.summary.ignoredFiles, ['99_Unrelated_HYUNDAI_New.csv']);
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

test('CSV requires all five rooftops before any database work', async () => {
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
    assert.equal(input.records.length, 5);
    assert.equal(input.records[0].description, 'MY24 BLACK 20" PACK AUTO UTE');
    assert.equal(input.summary.warnings.repairedCarriageReturnInchQuote, 1);
  });
});

test('explicit conflict skip excludes protected stocks without dropping internal transfers', async () => {
  await fixture(async directory => {
    const input = await loadCsvInventory(directory);
    const existing = [{stockNumber:'A',rooftopId:'bydsouthmorang'}, {stockNumber:'B',rooftopId:'southmoranghyundai'}];
    assert.throws(() => selectImportRecords(input.records,existing), /No data written/);
    const selected = selectImportRecords(input.records,existing,true);
    assert.deepEqual(selected.records.map(record => record.stockNumber),['B','C','D','E']);
    assert.deepEqual(selected.conflicts,[{stockNumber:'A',existingRooftopId:'bydsouthmorang',csvRooftopId:'boorancheltenham'}]);
  });
});

test('default input resolves csv_data from the workspace, backend and compiled backend', async () => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'inventory-input-directory-'));
  try {
    const csvDirectory = path.join(workspace, 'csv_data');
    const backend = path.join(workspace, 'inventory-tracker-backend');
    await fs.mkdir(csvDirectory);
    await fs.mkdir(path.join(workspace, 'attachments'));
    await fs.mkdir(backend);
    assert.equal(resolveCsvDirectory(workspace, ''), csvDirectory);
    assert.equal(resolveCsvDirectory(backend, ''), csvDirectory);
    assert.equal(resolveCsvDirectory('/private/tmp/unrelated-cwd', '', path.join(backend, 'src/modules/ingest')), csvDirectory);
    assert.equal(resolveCsvDirectory('/private/tmp/unrelated-cwd', '', path.join(backend, 'dist/src/modules/ingest')), csvDirectory);
    assert.equal(resolveCsvDirectory(backend, '../attachments'), path.join(workspace, 'attachments'));
    await fs.rm(csvDirectory, { recursive: true });
    assert.notEqual(resolveCsvDirectory(workspace, ''), path.join(workspace, 'attachments'));
  } finally { await fs.rm(workspace, { recursive: true, force: true }); }
});

test('duplicate stock owner overrides resolve cross-rooftop rows explicitly', async () => {
  await fixture(async directory => {
    const file = path.join(directory, '90_BerwickMG_Hyundai_HYUNDAI_New.csv');
    await fs.appendFile(file, 'B*O,TUCSON,MY24 HOLDING,,WHITE,CRANHOL,,21000,,456,,IN-STOCK,N\n');
    await assert.rejects(loadCsvInventory(directory, {}), /Duplicate stock B/);
    const input = await loadCsvInventory(directory, { B: 'cranbournehyundai' });
    assert.equal(input.summary.inputRows, 6);
    assert.equal(input.records.length, 5);
    assert.equal(input.records.find(record => record.stockNumber === 'B').vehicleCost, 20000);
    assert.deepEqual(input.summary.duplicateResolutions, [{stockNumber:'B',keptRooftopId:'cranbournehyundai',discardedRooftopIds:['berwickmg']}]);
    await assert.rejects(loadCsvInventory(directory, { B: 'southmorangkia' }), /Duplicate stock B/);
  });
});

test('external rooftop transfers require approval for the exact stock, source and destination', async () => {
  await fixture(async directory => {
    const input = await loadCsvInventory(directory, {});
    const existing = [{stockNumber:'A',rooftopId:'bydsouthmorang'}];
    const approvals = { A: {fromRooftopId:'bydsouthmorang',toRooftopId:'boorancheltenham'} };
    assert.equal(selectImportRecords(input.records, existing, false, approvals).records.length, 5);
    assert.throws(() => selectImportRecords(input.records, [{stockNumber:'B',rooftopId:'bydsouthmorang'}], false, approvals), /protected rooftops/);
    assert.throws(() => selectImportRecords(input.records, [{stockNumber:'A',rooftopId:'another-rooftop'}], false, approvals), /protected rooftops/);
    assert.throws(() => selectImportRecords(input.records, existing, false, {A:{fromRooftopId:'bydsouthmorang',toRooftopId:'cranbournehyundai'}}), /protected rooftops/);
  });
});

test('write guard rejects a stale import plan, changed ownership and newly inserted stock', () => {
  const expected = [{_id:'original',stockNumber:'A',rooftopId:'boorancheltenham',updatedAt:new Date('2026-12-01T00:00:00Z')}];
  assert.doesNotThrow(() => assertInventoryUnchanged(expected,expected.map(record=>({...record}))));
  assert.throws(() => assertInventoryUnchanged(expected,[{...expected[0],updatedAt:new Date('2026-12-01T00:01:00Z')}]), /Inventory changed/);
  assert.throws(() => assertInventoryUnchanged(expected,[{...expected[0],rooftopId:'bydsouthmorang'}]), /Inventory changed/);
  assert.throws(() => assertInventoryUnchanged(expected,[]), /Inventory changed/);
  assert.throws(() => assertInventoryUnchanged(expected,[...expected,{_id:'new',stockNumber:'B',rooftopId:'southmorangkia'}]), /Inventory changed/);
});

test('grouped recommendation refresh keeps source-rooftop access limited to approved transfer stocks', () => {
  const docs = [
    {stockNumber:'A',rooftopId:'boorancheltenham',recommendedAction:'COMPLETE'},
    {stockNumber:'B',rooftopId:'boorancheltenham',recommendedAction:'COMPLETE'},
    {stockNumber:'C',rooftopId:'southmorangkia',recommendedAction:'COMPLETE'},
  ];
  const ops = buildActionDeletes(docs,new Map([['C',{rooftopId:'bydsouthmorang'}]]));
  assert.equal(ops.length,2);
  const normal = ops.find(op=>op.deleteMany.filter.stockNumber.$in.includes('A')).deleteMany.filter;
  assert.deepEqual(normal.stockNumber.$in,['A','B']);
  assert.equal(normal.rooftopId.$in.includes('bydsouthmorang'),false);
  const external = ops.find(op=>op.deleteMany.filter.stockNumber.$in.includes('C')).deleteMany.filter;
  assert.deepEqual(external.stockNumber.$in,['C']);
  assert.equal(external.rooftopId.$in.includes('bydsouthmorang'),true);
  assert.equal(external.status,'open');
  assert.deepEqual(external.$or,[{rooftopId:{$ne:'southmorangkia'}},{actionType:{$ne:'COMPLETE'}}]);
});
