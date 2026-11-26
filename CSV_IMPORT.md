# Scoped attachment CSV import

Run from `inventory-tracker-backend`:

```sh
npm run ingest -- --validate-only  # Parse and validate CSVs without connecting to MongoDB
npm run ingest -- --dry-run        # Preview inserts/updates against MongoDB, no writes
npm run ingest                    # Apply all changes in one MongoDB transaction
# After reviewing protected stock conflicts, explicitly skip them:
npm run ingest -- --dry-run --skip-protected-conflicts
npm run ingest -- --skip-protected-conflicts
```

`npm run sync` and `npm run sync-data` use the same importer. Re-running updates matching stock numbers rather than creating duplicate vehicles. The existing manual feed API also uses this importer. This provides an unattended CLI; no recurring job is installed.

## Inputs and scope

The default input is the workspace `attachments` directory (also supports a backend-local `attachments` directory). Override with `--dir /absolute/path/to/csvs` or `CSV_IMPORT_DIR`. For deployed APIs, make those files available on the server and configure `CSV_IMPORT_DIR`; missing files fail without writes. The old `csv_data` directory is never used by this importer.

Only these exact filename prefixes are accepted:

| Prefix | Database rooftop ID |
| --- | --- |
| `01_BooranCheltenham_` | `boorancheltenham` |
| `20_CranbourneHyundai_` | `cranbournehyundai` |
| `40_SouthMorangHyundai_` | `southmoranghyundai` |

All makes in each selected rooftop's files are imported. Filenames end in `_<MAKE>_New.csv` or `_<MAKE>_Used.csv`. Other rooftop files are ignored and listed. Each selected rooftop must have at least one valid row. Locations such as `HYDB` describe a vehicle's location; they never change its rooftop ownership.

The backend `.env` or environment must supply `MONGODB_URI`. MongoDB Atlas or a replica set is required for atomic transactions. The script does not create or replace database indexes. Existing unique stock-number indexes remain in effect. Any parsing, validation, ownership or transaction error exits nonzero. A stock number already owned by a rooftop outside the three selected rooftops aborts the entire import. Transfers between the three selected rooftops follow the CSV filenames and are reported in the summary. `--skip-protected-conflicts` explicitly excludes protected stocks and reports each one; the default is to abort.

## Update behavior

- Upserts vehicle data for the three selected rooftops only. Vehicles absent from these CSVs are retained and counted in the summary; omission does not imply a sale or deletion.
- Leaves Berwick MG Hyundai, South Morang Kia and any other rooftop's vehicles, actions and rooftop documents unchanged. Group dashboard totals naturally reflect imported data.
- Preserves existing rooftop configuration; seeds a selected rooftop from the backend's definitions only when missing.
- Preserves VINs, website prices, photos, listing data, recon/extras and floorplan values. New vehicles use schema defaults for fields not in the CSVs; website prices/photos are not fabricated.
- Follows the backend's existing mapping of CSV `list price` to `vehicleCost`; total stock cost includes existing recon/extras. Blank prices default to zero and are counted as warnings.
- Uses the second `age` column when populated, otherwise the first. Blank ages default to zero with a warning. Stock `*O` suffixes are removed. Blank locations use the filename branch code.
- Converts two-digit used vehicle years, including `00` to 2000. Missing new vehicle years use `MYxx` from the description/carline, then the import year with a warning. Blank models fall back to description/make with a warning.
- Repairs the recognizable Pentana `20<CR>" PACK` inch-quote export defect in memory and reports it. The source CSVs are not edited. Other structural CSV errors abort.
- Recalculates metrics and refreshes recommendations only for imported stock. Existing action workflow status is retained; stale open recommendations are removed for imported stocks only. Exited/on-order/in-transit/production vehicles receive no retail merchandising task.
- Appends a feed log with counts and warnings; this is an import audit record, not a change to another rooftop.

Schema additions: `PRODUCTION` vehicle status and `CSV_AUTOMATED_SYNC` feed type. The frontend status dropdown includes `PRODUCTION`/`CHANGING` and no longer displays stale hardcoded counts.

## Checks

```sh
npm run build
npm run test:import
```

The import tests cover ownership isolation, duplicate stocks, duplicate age columns, quoted descriptions, the Pentana quote defect, unsupported statuses, malformed numbers/rows, and missing rooftop files. Build the frontend separately with `npm run build` from `inventory_tracker_frontend`.

## Current attachment conflicts

The current 67 attachment CSVs contain 1,921 vehicle rows: 1,142 Booran Cheltenham, 499 Cranbourne Hyundai and 280 South Morang Hyundai. Database inspection found these four conflicts with protected rooftops:

| Stock | Existing protected rooftop | CSV rooftop |
| --- | --- | --- |
| `372291` | South Morang Kia | Booran Cheltenham |
| `C264962` | South Morang Kia | Booran Cheltenham |
| `CM21491` | South Morang Kia | Cranbourne Hyundai |
| `C245177` | Berwick MG Hyundai | Cranbourne Hyundai |

The default import stops with no writes. After deciding to exclude these conflicts, use `--skip-protected-conflicts` to import the other 1,917 rows while preserving the existing protected records. No conflicting vehicle is reassigned or duplicated.

## Applied import — November 25, 2026

The approved import skipped the four protected stock conflicts and committed 1,917 rows:

| Rooftop | Imported rows |
| --- | ---: |
| Booran Cheltenham | 1,140 |
| Cranbourne Hyundai | 497 |
| South Morang Hyundai | 280 |

The run inserted 618 vehicles and updated 1,299 existing vehicles, including five transfers within the three selected rooftops. The 958 existing vehicles absent from the attachment CSVs were retained. The pre-import backup and local verification output are stored under the git-ignored `import-backups/` directory.
