const mongoose = require('mongoose');
require('dotenv').config();

async function checkDb() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  const sample = await db.collection('vehicles').findOne({});
  console.log('Sample vehicle in DB:');
  console.log(JSON.stringify(sample, null, 2));

  const count = await db.collection('vehicles').countDocuments();
  console.log('\nTotal vehicles:', count);

  const rooftopsInDb = await db.collection('vehicles').aggregate([
    { $group: { _id: { rooftopId: '$rooftopId', rooftopName: '$rooftopName', branchCode: '$branchCode' }, count: { $sum: 1 } } }
  ]).toArray();
  console.log('\nRooftops in DB vehicles:', rooftopsInDb);

  const yearsInDb = await db.collection('vehicles').aggregate([
    { $group: { _id: '$year', count: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray();
  console.log('\nYears in DB:', yearsInDb);

  const statusInDb = await db.collection('vehicles').aggregate([
    { $group: { _id: '$status', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  ]).toArray();
  console.log('\nStatuses in DB:', statusInDb);

  const categoriesInDb = await db.collection('vehicles').aggregate([
    { $group: { _id: '$category', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  ]).toArray();
  console.log('\nCategories in DB:', categoriesInDb);

  const actionsInDb = await db.collection('vehicles').aggregate([
    { $group: { _id: '$recommendedAction', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  ]).toArray();
  console.log('\nActions in DB:', actionsInDb);

  await mongoose.disconnect();
}

checkDb().catch(console.error);
