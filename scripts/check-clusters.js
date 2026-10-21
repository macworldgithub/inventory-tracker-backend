const mongoose = require('mongoose');
require('dotenv').config();

async function checkCluster() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  const metro = await db.collection('rooftops').find({ clusterId: 'cluster-hyundai-metro' }).toArray();
  console.log('Rooftops with cluster-hyundai-metro:', metro.length);

  const allRooftops = await db.collection('rooftops').find({}).toArray();
  console.log('All rooftops clusters:');
  allRooftops.forEach(r => console.log(`  ${r.name}: rooftopId=${r.rooftopId}, clusterId=${r.clusterId}, clusterName=${r.clusterName}`));

  const vehiclesPerCluster = await db.collection('vehicles').aggregate([
    { $group: { _id: '$clusterId', count: { $sum: 1 } } }
  ]).toArray();
  console.log('\nVehicles per clusterId in DB:');
  vehiclesPerCluster.forEach(c => console.log(`  ${c._id}: ${c.count} vehicles`));

  await mongoose.disconnect();
}

checkCluster().catch(console.error);
