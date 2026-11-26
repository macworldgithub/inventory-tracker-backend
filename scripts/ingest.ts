import * as path from 'path';
import { ConfigModule } from '@nestjs/config';
import mongoose from 'mongoose';
import { importCsvInventory, loadCsvInventory, createImportModels } from '../src/modules/ingest/csv-import';

ConfigModule.forRoot({ envFilePath: path.resolve(__dirname, '../.env') });

export async function runIngestion(args = process.argv.slice(2)) {
  let directory: string;
  let dryRun = false;
  let validateOnly = false;
  let skipProtectedConflicts = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') dryRun = true;
    else if (args[i] === '--validate-only') validateOnly = true;
    else if (args[i] === '--skip-protected-conflicts') skipProtectedConflicts = true;
    else if (args[i] === '--dir' && args[i + 1] && !args[i + 1].startsWith('--')) directory = path.resolve(args[++i]);
    else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
  }
  const input = await loadCsvInventory(directory);
  console.log(JSON.stringify(input.summary, null, 2));
  if (validateOnly) return input.summary;
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required in the backend .env or environment.');
  const connection = mongoose.createConnection(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    const result = await importCsvInventory(createImportModels(connection), input, { dryRun, skipProtectedConflicts });
    console.log(JSON.stringify(result, null, 2));
    return result;
  } finally {
    await connection.close();
  }
}

if (require.main === module) {
  runIngestion().catch(error => {
    // Avoid exposing connection strings or credentials in CLI errors.
    console.error(`Import failed: ${error.message.replace(/mongodb(?:\+srv)?:\/\/[^\s]+/g, '[MongoDB connection]')}`);
    process.exitCode = 1;
  });
}
