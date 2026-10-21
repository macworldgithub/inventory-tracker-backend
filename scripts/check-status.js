require('dotenv').config();
const mongoose = require('mongoose');

async function testStatus() {
  await mongoose.connect(process.env.MONGODB_URI);
  const vehicleCol = mongoose.connection.collection('vehicles');

  const total = await vehicleCol.countDocuments({});
  console.log('Total vehicles in DB:', total);

  const statusBreakdown = await vehicleCol.aggregate([
    { $group: { _id: '$status', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  ]).toArray();
  console.log('Status breakdown in DB:', statusBreakdown);

  const exitedCount = await vehicleCol.countDocuments({ status: { $in: ['SOLD', 'DLR TRADE'] } });
  console.log('Exited (SOLD + DLR TRADE):', exitedCount);

  const activeCount = await vehicleCol.countDocuments({ status: { $nin: ['SOLD', 'DLR TRADE'] } });
  console.log('Active (total - exited):', activeCount);

  process.exit(0);
}

testStatus().catch(err => {
  console.error(err);
  process.exit(1);
});
