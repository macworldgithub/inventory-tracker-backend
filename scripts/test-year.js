const fs = require('fs');
const path = require('path');
const csv = require('csv-parser');

const dir = path.resolve(__dirname, '../data_csv');
const newFiles = fs.readdirSync(dir).filter(f => f.endsWith('_New.csv'));

async function testYearExtraction() {
  let totalNew = 0;
  let myMatchCount = 0;
  let yearMatchCount = 0;
  let fallbackCount = 0;
  const sampleFallbacks = [];

  for (const file of newFiles) {
    const rows = await new Promise(res => {
      const r = [];
      fs.createReadStream(path.join(dir, file)).pipe(csv()).on('data', d => r.push(d)).on('end', () => res(r));
    });

    for (const row of rows) {
      totalNew++;
      const desc = row['description'] || '';
      const carline = row['carline'] || '';
      const text = `${carline} ${desc}`;

      const myMatch = text.match(/\bMY(\d{2})\b/i);
      const fourDigitMatch = text.match(/\b(202[0-9])\b/);

      let extractedYear = null;
      if (myMatch) {
        extractedYear = 2000 + parseInt(myMatch[1], 10);
        myMatchCount++;
      } else if (fourDigitMatch) {
        extractedYear = parseInt(fourDigitMatch[1], 10);
        yearMatchCount++;
      } else {
        extractedYear = 2026;
        fallbackCount++;
        if (sampleFallbacks.length < 5) sampleFallbacks.push({ file, text });
      }
    }
  }

  console.log(`Total New rows: ${totalNew}`);
  console.log(`Matched MYxx: ${myMatchCount}`);
  console.log(`Matched 202x: ${yearMatchCount}`);
  console.log(`Fallback to 2026: ${fallbackCount}`);
  console.log('Sample fallbacks:', sampleFallbacks);
}

testYearExtraction().catch(console.error);
