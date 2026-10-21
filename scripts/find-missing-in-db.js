const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const mongoose = require('mongoose');
require('dotenv').config();

const dir = path.resolve(__dirname, '../data_csv');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.csv'));

async function checkMissing() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  const dbVehicles = await db.collection('vehicles').find({}, { projection: { stockNumber: 1 } }).toArray();
  const dbStockSet = new Set(dbVehicles.map(v => v.stockNumber));

  console.log(`Database has ${dbStockSet.size} vehicles.`);

  const missing = [];
  const inDb = [];

  for (const file of files) {
    const filePath = path.join(dir, file);
    const rows = await new Promise((resolve, reject) => {
      const r = [];
      fs.createReadStream(filePath)
        .pipe(csv())
        .on('data', row => r.push(row))
        .on('end', () => resolve(r))
        .on('error', reject);
    });

    for (const row of rows) {
      const stockNo = (row['stock no'] || row['stock#'] || '').trim();
      if (!stockNo) continue;
      if (!dbStockSet.has(stockNo)) {
        missing.push({ file, stockNo, row });
      } else {
        inDb.push({ file, stockNo });
      }
    }
  }

  console.log(`CSV total valid rows: ${missing.length + inDb.length}`);
  console.log(`Missing in DB: ${missing.length}`);
  console.log('Sample missing:');
  missing.slice(0, 15).forEach(m => console.log(`  File: ${m.file} | Stock: ${m.stockNo}`));

  // Check if missing are grouped by specific files
  const missingByFile = {};
  missing.forEach(m => {
    missingByFile[m.file] = (missingByFile[m.file] || 0) + 1;
  });
  console.log('\nMissing by file:', missingByFile);

  await mongoose.disconnect();
}

checkMissing().catch(console.error);
