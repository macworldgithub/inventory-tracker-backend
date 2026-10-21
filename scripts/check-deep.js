

const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');

const dir = path.resolve(__dirname, '../data_csv');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.csv'));

async function analyzeAll() {
  let totalRows = 0;
  let emptyRows = 0;
  const stockMap = new Map();
  const makeDist = {};
  const rooftopDist = {};
  const statusDist = {};
  const categoryDist = {};
  const issues = [];
  const allLocCodes = new Set();
  const allDestLocCodes = new Set();
  const priceZeroRows = [];
  const missingYearRows = [];
  const odometerZeroUsed = [];
  const onOrderStockSuffix = [];

  for (const file of files) {
    const filePath = path.join(dir, file);
    const parts = path.basename(file, '.csv').split('_');
    const branchCode = parts[0];
    const category = parts[parts.length - 1]; // 'New' or 'Used'
    const franchise = parts[parts.length - 2];
    const rooftopRaw = parts.slice(1, -2).join('_');

    let canonicalRooftopId = '';
    let canonicalRooftopName = '';
    let clusterId = '';

    if (branchCode === '01') {
      canonicalRooftopId = 'boorancheltenham';
      canonicalRooftopName = 'Booran Cheltenham';
      clusterId = 'cluster-cheltenham';
    } else if (branchCode === '20') {
      canonicalRooftopId = 'cranbournehyundai';
      canonicalRooftopName = 'Cranbourne Hyundai';
      clusterId = 'cluster-hyundai-south';
    } else if (branchCode === '40') {
      canonicalRooftopId = 'southmoranghyundai';
      canonicalRooftopName = 'South Morang Hyundai';
      clusterId = 'cluster-hyundai-north';
    } else if (branchCode === '90') {
      canonicalRooftopId = 'berwickmg';
      canonicalRooftopName = 'Berwick MG Hyundai';
      clusterId = 'cluster-berwick';
    } else {
      issues.push(`Unknown branchCode ${branchCode} in ${file}`);
    }

    rooftopDist[canonicalRooftopName] = (rooftopDist[canonicalRooftopName] || 0);

    const rows = await new Promise((resolve, reject) => {
      const r = [];
      fs.createReadStream(filePath)
        .pipe(csv())
        .on('data', row => r.push(row))
        .on('end', () => resolve(r))
        .on('error', reject);
    });

    for (const row of rows) {
      totalRows++;
      const stockNo = (row['stock no'] || row['stock#'] || '').trim();
      if (!stockNo) {
        emptyRows++;
        issues.push(`Empty stock in ${file}`);
        continue;
      }

      if (stockNo.endsWith('*O')) {
        onOrderStockSuffix.push({ file, stockNo });
      }

      if (stockMap.has(stockNo)) {
        issues.push(`Duplicate stock ${stockNo} in ${file} (previously in ${stockMap.get(stockNo)})`);
      } else {
        stockMap.set(stockNo, file);
      }

      rooftopDist[canonicalRooftopName]++;
      makeDist[franchise] = (makeDist[franchise] || 0) + 1;
      categoryDist[category] = (categoryDist[category] || 0) + 1;

      const st = (row['status'] || 'IN-STOCK').trim().toUpperCase();
      statusDist[st] = (statusDist[st] || 0) + 1;

      const loc = (row['loc'] || '').trim();
      if (loc) allLocCodes.add(loc);
      const destLoc = (row['dest loc'] || '').trim();
      if (destLoc) allDestLocCodes.add(destLoc);

      const listPrice = parseFloat(row['list price'] || '0');
      if (listPrice === 0) {
        priceZeroRows.push({ stockNo, file, status: st, category });
      }

      const yearRaw = (row['year'] || '').trim();
      if (!yearRaw) {
        missingYearRows.push({ stockNo, file, desc: row['description'] || '' });
      }

      const odo = parseInt(row['odometer'] || '0', 10);
      if (category === 'Used' && odo === 0) {
        odometerZeroUsed.push({ stockNo, file });
      }
    }
  }

  console.log('================ DEEP ANALYSIS RESULT ================');
  console.log(`Total CSV Files: ${files.length}`);
  console.log(`Total Rows Parsed: ${totalRows}`);
  console.log(`Empty/Invalid Rows: ${emptyRows}`);
  console.log(`Unique Stock Numbers: ${stockMap.size}`);
  console.log(`Duplicate Stock Numbers: ${totalRows - stockMap.size}`);
  console.log(`Issues Found: ${issues.length}`);
  if (issues.length > 0) {
    console.log('Sample issues:', issues.slice(0, 10));
  }

  console.log('\n--- Distribution by Canonical Rooftop ---');
  for (const [r, count] of Object.entries(rooftopDist)) {
    console.log(`  ${r.padEnd(25)} : ${count} units`);
  }

  console.log('\n--- Distribution by Category ---');
  for (const [c, count] of Object.entries(categoryDist)) {
    console.log(`  ${c.padEnd(10)} : ${count} units`);
  }

  console.log('\n--- Distribution by Status ---');
  for (const [s, count] of Object.entries(statusDist).sort((a,b) => b[1]-a[1])) {
    console.log(`  ${s.padEnd(15)} : ${count} units`);
  }

  console.log('\n--- Franchises (Makes) ---');
  for (const [m, count] of Object.entries(makeDist).sort((a,b) => b[1]-a[1])) {
    console.log(`  ${m.padEnd(15)} : ${count} units`);
  }

  console.log('\n--- Location Codes Found ---');
  console.log('loc:', Array.from(allLocCodes).sort());
  console.log('dest loc:', Array.from(allDestLocCodes).sort());

  console.log('\n--- Price = 0 Count ---');
  console.log(`Total $0 list price: ${priceZeroRows.length}`);
  const priceZeroByStatus = {};
  priceZeroRows.forEach(p => {
    priceZeroByStatus[p.status] = (priceZeroByStatus[p.status] || 0) + 1;
  });
  console.log('Price $0 breakdown by status:', priceZeroByStatus);

  console.log('\n--- Missing Year Count ---');
  console.log(`Total missing year: ${missingYearRows.length}`);
  console.log('Sample missing year descriptions:');
  missingYearRows.slice(0, 5).forEach(m => console.log(`  [${m.stockNo}] ${m.desc}`));

  console.log('\n--- Used with Odometer = 0 ---');
  console.log(`Total: ${odometerZeroUsed.length}`);

  console.log('\n--- Stock# with *O suffix ---');
  console.log(`Total: ${onOrderStockSuffix.length}`);
  if (onOrderStockSuffix.length > 0) {
    console.log('Sample *O stocks:', onOrderStockSuffix.slice(0, 5));
  }
}

analyzeAll().catch(console.error);
