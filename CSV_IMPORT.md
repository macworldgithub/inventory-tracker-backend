# Inventory CSV sync

The existing `scripts/ingest.ts` entry point now imports all five rooftops from the workspace `csv_data` directory.

## Commands

```sh
cd /Users/mac/Desktop/projects/inventory-tracker/inventory-tracker-backend

# Parse and validate CSVs without connecting to MongoDB
npm run sync-data -- --validate-only

# Preview inserts, updates and transfers without writing
npm run sync-data -- --dry-run

# Apply the sync in one MongoDB transaction
npm run sync-data
```

`npm run sync` and `npm run ingest` are aliases for the same script. Re-running updates matching stock numbers without duplicating vehicles. No recurring job is installed.

The backend `.env` or environment must supply `MONGODB_URI`. MongoDB Atlas or a replica set is required for the transaction. Parsing, validation and preparation run before the transaction; vehicle revisions are checked inside it before any writes. If inventory changes while preparing, the import aborts and can be run again. Recommendation cleanup is grouped to keep the transaction short. The script does not change database indexes.

## Files and rooftop mapping

| CSV filename prefix | Database rooftop ID |
| --- | --- |
| `01_BooranCheltenham_` | `boorancheltenham` |
| `20_CranbourneHyundai_` | `cranbournehyundai` |
| `40_SouthMorangHyundai_` | `southmoranghyundai` |
| `70_SouthMorangKIA_` | `southmorangkia` |
| `90_BerwickMG_Hyundai_` | `berwickmg` |

Filenames end in `_<MAKE>_New.csv` or `_<MAKE>_Used.csv`. All makes in the five rooftops are included. Other filename prefixes are ignored and listed. All five rooftops must contain valid rows before any write. The filename determines ownership; `loc` is a location field and does not determine rooftop ownership.

The summary prints the resolved input directory. Override it with `--dir /absolute/path/to/csvs` or `CSV_IMPORT_DIR`:

```sh
npm run sync-data -- --dir ../csv_data --dry-run
```

The importer never silently falls back to `attachments`. Deployed APIs must have the CSV directory and `csv-import-policy.json` available alongside the backend; configure `CSV_IMPORT_DIR` as needed. The manual feed API uses the same importer and policy.

## Approved duplicate and transfer policy

`csv-import-policy.json` records the user's December 1, 2026 decisions:

- Stock `C358222`: use the Cranbourne Hyundai row instead of the duplicate Berwick row.
- Stock `320482148`: use the South Morang Hyundai row instead of the duplicate Berwick row.
- Transfer exactly the 84 listed stocks from `bydsouthmorang` to the destination rooftop specified for each stock in the policy.

Duplicate stock numbers without an unambiguous policy entry stop the import. External transfers require an exact match of stock number, source rooftop and destination rooftop. Other out-of-scope ownership conflicts stop the import before writing. The policy remains safe to reuse after a transfer: a stock already at its target rooftop is updated in place. No extra duplicate vehicle documents are created.

After reviewing other protected conflicts, they can be skipped explicitly:

```sh
npm run sync-data -- --dry-run --skip-protected-conflicts
npm run sync-data -- --skip-protected-conflicts
```

## Update behavior

- Upserts imported vehicles; existing vehicles absent from the CSVs are retained and counted, not deleted or inferred sold.
- Preserves existing rooftop configuration. Only missing selected rooftop documents are seeded.
- Preserves existing VINs, website prices, photos, listing data, recon/extras and floorplan values. New vehicles use schema defaults for fields absent from the CSVs; prices and photos are not simulated.
- Maps CSV `list price` to the backend's `vehicleCost` field. Total stock cost includes existing recon/extras. Blank prices and ages default to zero and are reported as warnings.
- Handles duplicate `age` headers, on-order stock suffixes, two-digit years, and the known Pentana carriage-return inch-quote defect. Source CSV files are not modified. Missing years use `MYxx` when available, then the import year with a warning.
- Recalculates metrics and refreshes open recommendations for imported stocks. Handled action history is retained. Open recommendations at an approved transfer's former rooftop are refreshed only for that transferred stock.
- Leaves unrelated vehicle and action records unchanged, including the remaining BYD South Morang inventory.
- Appends a feed log with source rows, reconciled rows, duplicate resolutions, transfers and warnings.

The current CSV columns and statuses already fit the vehicle schema and frontend. Existing `PRODUCTION`/`CHANGING` filters remain available, and rooftop selectors load their data dynamically. No additional schema migration or frontend change is required for this sync.

## Checks

```sh
npm run build
npm run test:import
```

Tests cover input-directory resolution, ownership isolation, exact external-transfer approvals, duplicate ownership decisions, malformed CSVs/numbers/statuses, duplicate age headers, missing rooftop files, stale import plans, and grouped action cleanup.

Local pre-import backups and verification reports are saved under the git-ignored `import-backups/` directory when performing the verified database import. The ordinary sync command runs the importer directly; take a backup separately when needed.

## Previous import

On November 25, 2026, the earlier attachment import updated only three rooftops, skipped four protected conflicts, inserted 618 vehicles and updated 1,299 vehicles. The December 1 request explicitly expands the sync to all five rooftops and approves the external BYD transfers listed in the policy.

## Applied sync — December 1, 2026

The existing script processed 124 CSV files with 3,182 source rows and synced 3,180 unique vehicles after applying the two approved duplicate-stock decisions. It inserted 712 vehicles and updated 2,468, including 15 transfers among the five selected rooftops and the 84 approved BYD South Morang transfers. The 1,695 existing vehicles absent from these CSVs were retained.

The pre-import backup is `import-backups/before-2026-12-01T11-17-37-934Z.ejson`. Backend build and all 12 import safety tests pass.

## Verification and background calculations

The December 1 verification checked all 3,180 vehicles' CSV ownership, status, specifications and costs, plus their imported `dateInStock` age anchors. Existing website values and supplied recon/extras values were preserved. Unrelated inventory business fields, handled action statuses and rooftop configuration were also checked.

A separate existing background worker refreshed `engagementSummary`, `holdingCostBreakdown`, displayed age metrics and action timestamps while verification ran. Its older calculation snapshot overwrote some displayed `daysInStock` values after the import committed. Entire-document checksums therefore differ, and displayed age metrics cannot be certified as an exact CSV match while that worker is active. The imported stock-age dates and other CSV fields match the source. Fixing that worker's stale-snapshot writes requires changes to the worker implementation, which is not present in this local backend.

The detailed report is `import-backups/verification-2026-12-01-csv-sync.json`; the captured post-import snapshot is `import-backups/after-2026-12-01T11-30-09-082Z.ejson`.
