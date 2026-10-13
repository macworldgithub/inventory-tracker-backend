const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');

const dir = path.resolve(__dirname, '../data_csv');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.csv'));

const headersMap = new Map();
const statuses = new Set();
const rooftops = new Set();
const franchises = new Set();
const categories = new Set();
const stockNumbers = new Map(); // sn -> [file]
let totalRows = 0;
let emptyFiles = [];

async function parseFile(file) {
  return new Promise((resolve, reject) => {
    const filePath = path.join(dir, file);
    const content = fs.readFileSync(filePath, 'utf-8');
    const firstLine = content.split(/\r?\n/)[0].trim();
    headersMap.set(firstLine, (headersMap.get(firstLine) || 0) + 1);

    const parts = path.basename(file, '.csv').split('_');
    const branchCode = parts[0];
    const category = parts[parts.length - 1];
    const franchise = parts[parts.length - 2];
    const rooftop = parts.slice(1, -2).join('_');

    rooftops.add(`${branchCode} -> ${rooftop}`);
    franchises.add(franchise);
    categories.add(category);

    const rows = [];
    fs.createReadStream(filePath)
      .pipe(csv())
      .on('data', (row) => {
        rows.push(row);
      })
      .on('end', () => {
        resolve({ file, branchCode, rooftop, franchise, category, rows });
      })
      .on('error', reject);
  });
}

async function run() {
  console.log(`Analyzing ${files.length} CSV files in ${dir}...`);
  const allResults = [];
  for (const file of files) {
    const res = await parseFile(file);
    allResults.push(res);
  }

  const statusCount = {};
  const yearStats = { missing: 0, twoDigit: 0, fourDigit: 0, zero: 0, extractedFromDesc: 0 };
  const priceStats = { zero: 0, negative: 0, positive: 0 };
  const duplicateStocks = new Map();

  for (const fileRes of allResults) {
    if (fileRes.rows.length === 0) {
      emptyFiles.push(fileRes.file);
    }
    for (const row of fileRes.rows) {
      totalRows++;
      const stockNo = (row['stock no'] || row['stock#'] || '').trim();
      if (!stockNo) {
        console.log(`Missing stock# in file ${fileRes.file}`, row);
        continue;
      }
      if (stockNumbers.has(stockNo)) {
        if (!duplicateStocks.has(stockNo)) {
          duplicateStocks.set(stockNo, [stockNumbers.get(stockNo)]);
        }
        duplicateStocks.get(stockNo).push(fileRes.file);
      } else {
        stockNumbers.set(stockNo, fileRes.file);
      }

      const st = (row['status'] || '').trim().toUpperCase();
      statusCount[st] = (statusCount[st] || 0) + 1;

      const p = parseFloat(row['list price'] || '0');
      if (p === 0) priceStats.zero++;
      else if (p < 0) priceStats.negative++;
      else priceStats.positive++;

      const yRaw = (row['year'] || '').trim();
      if (!yRaw) {
        yearStats.missing++;
      } else {
        const yNum = parseInt(yRaw, 10);
        if (yNum === 0) yearStats.zero++;
        else if (yNum < 100) yearStats.twoDigit++;
        else yearStats.fourDigit++;
      }
    }
  }

  console.log('\n--- Summary ---');
  console.log(`Total files: ${files.length}`);
  console.log(`Empty files (${emptyFiles.length}):`, emptyFiles);
  console.log(`Total rows parsed: ${totalRows}`);
  console.log(`Unique stock numbers: ${stockNumbers.size}`);
  console.log(`Duplicate stock numbers across files: ${duplicateStocks.size}`);
  if (duplicateStocks.size > 0) {
    console.log('Sample duplicates:', Array.from(duplicateStocks.entries()).slice(0, 5));
  }

  console.log('\n--- Unique Headers ---');
  for (const [h, count] of headersMap.entries()) {
    console.log(`[${count} files]: ${h}`);
  }

  console.log('\n--- Rooftops ---');
  console.log(Array.from(rooftops));

  console.log('\n--- Franchises ---');
  console.log(Array.from(franchises).sort());

  console.log('\n--- Categories ---');
  console.log(Array.from(categories));

  console.log('\n--- Status Counts ---');
  console.log(statusCount);

  console.log('\n--- Year Stats ---');
  console.log(yearStats);

  console.log('\n--- Price Stats ---');
  console.log(priceStats);
}

run().catch(console.error);
