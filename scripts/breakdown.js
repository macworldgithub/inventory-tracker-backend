require('dotenv').config();
const mongoose = require('mongoose');

async function breakdown() {
  await mongoose.connect(process.env.MONGODB_URI);
  const vehicleCol = mongoose.connection.collection('vehicles');
  const rooftopCol = mongoose.connection.collection('rooftops');

  const rooftops = await rooftopCol.find({}).toArray();
  console.log('=== ROOFTOP BREAKDOWN ===');
  let grandTotal = 0;
  let grandActive = 0;
  let grandSold = 0;
  let grandDlrTrade = 0;

  for (const r of rooftops) {
    const total = await vehicleCol.countDocuments({ rooftopId: r.rooftopId });
    const sold = await vehicleCol.countDocuments({ rooftopId: r.rooftopId, status: 'SOLD' });
    const dlrTrade = await vehicleCol.countDocuments({ rooftopId: r.rooftopId, status: 'DLR TRADE' });
    const active = await vehicleCol.countDocuments({ rooftopId: r.rooftopId, status: { $nin: ['SOLD', 'DLR TRADE'] } });

    grandTotal += total;
    grandActive += active;
    grandSold += sold;
    grandDlrTrade += dlrTrade;

    console.log(`${r.name} (${r.rooftopId}):`);
    console.log(`   Total: ${total} | Active: ${active} | Sold: ${sold} | Dealer Trade: ${dlrTrade}`);
  }

  console.log('\n=== GRAND TOTALS ===');
  console.log('Total in DB: ' + grandTotal);
  console.log('Active (Lot Stock): ' + grandActive);
  console.log('Sold: ' + grandSold);
  console.log('Dealer Trade: ' + grandDlrTrade);
  console.log('Exited (Sold + Dlr Trade): ' + (grandSold + grandDlrTrade));
  console.log(`Formula: ${grandTotal} - ${grandSold + grandDlrTrade} = ${grandTotal - grandSold - grandDlrTrade}`);

  console.log('\n=== CATEGORY BREAKDOWN (ACTIVE ONLY) ===');
  const catActive = await vehicleCol.aggregate([
    { $match: { status: { $nin: ['SOLD', 'DLR TRADE'] } } },
    { $group: { _id: '$category', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  ]).toArray();
  console.log(catActive);

  console.log('\n=== CATEGORY BREAKDOWN (ALL DB) ===');
  const catAll = await vehicleCol.aggregate([
    { $group: { _id: '$category', count: { $sum: 1 } } },
    { $sort: { count: -1 } }
  ]).toArray();
  console.log(catAll);

  process.exit(0);
}

breakdown().catch(e => { console.error(e); process.exit(1); });
