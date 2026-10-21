const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');
const mongoose = require('mongoose');
require('dotenv').config();

const dir = path.resolve(__dirname, '../data_csv');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.csv'));

async function checkOrphans() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  const csvStockSet = new Set();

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
      if (stockNo) csvStockSet.add(stockNo);
    }
  }

  const dbVehicles = await db.collection('vehicles').find({}).toArray();
  const notInCsv = dbVehicles.filter(v => !csvStockSet.has(v.stockNumber));

  console.log(`Vehicles in DB: ${dbVehicles.length}`);
  console.log(`Vehicles in CSV: ${csvStockSet.size}`);
  console.log(`Vehicles in DB but NOT in CSV: ${notInCsv.length}`);
  console.log('Sample vehicles in DB not in CSV:');
  notInCsv.slice(0, 10).forEach(v => {
    console.log(`  Stock: ${v.stockNumber} | Rooftop: ${v.rooftopId} | Franchise: ${v.franchise} | Make: ${v.make} | Model: ${v.model} | Created: ${v.createdAt}`);
  });

  await mongoose.disconnect();
}

checkOrphans().catch(console.error);
