const mongoose = require('mongoose');
require('dotenv').config();

async function checkStock() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const withSuffix = await db.collection('vehicles').countDocuments({ stockNumber: { $regex: /\*O$/ } });
  const sampleWith = await db.collection('vehicles').findOne({ stockNumber: { $regex: /\*O$/ } });
  const sampleWithout = await db.collection('vehicles').findOne({ stockNumber: '6A5UAA' });
  console.log('Stock numbers in DB ending with *O:', withSuffix);
  console.log('Sample with *O in DB:', sampleWith?.stockNumber);
  console.log('Sample without *O in DB:', sampleWithout?.stockNumber);
  await mongoose.disconnect();
}
checkStock().catch(console.error);
