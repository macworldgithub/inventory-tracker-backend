const mongoose = require('mongoose');
require('dotenv').config();

async function checkPrices() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  const samples = await db.collection('vehicles').find({ vehicleCost: { $gt: 0 } }).limit(5).toArray();
  for (const s of samples) {
    console.log(`Stock: ${s.stockNumber} | vehicleCost: ${s.vehicleCost} | totalStockCost: ${s.totalStockCost} | advertisedPrice: ${s.advertisedPrice} | potentialGross: ${s.potentialGross}`);
  }

  await mongoose.disconnect();
}

checkPrices().catch(console.error);
