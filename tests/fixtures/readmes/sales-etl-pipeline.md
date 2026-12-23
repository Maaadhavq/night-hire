# Sales Analytics ETL Pipeline

A batch ETL pipeline that ingests a raw sales feed, cleans it, validates it,
and produces curated analytics tables.

Raw messy CSV → **Extract** → **Transform (clean)** → **Validate** → **Load** → curated outputs + analytics.

---

## Why it's built this way

The I/O is isolated behind adapters. The transform logic doesn't know or care
*where* data comes from or goes to:

| Stage | Interface | Local | Cloud (adapter swap only) |
|-------|-----------|-------|---------------------------|
| Extract | `DataSource` | `LocalCSVSource` | `S3CSVSource` |
| Transform | pure functions | pandas (no I/O) | **unchanged** |
| Load | `DataSink` | `LocalSink` | `S3Sink` (parquet→S3) + `PostgresSink` (→RDS) |

Moving this to an S3 data lake + Postgres warehouse changes only `extract.py`
and `load.py` — `transform.py` and its tests stay put.

The local `data/raw/` → `data/curated/` split is a stand-in for that same
lake → warehouse model: raw immutable landing zone, curated query-ready zone.

---

## Project structure

```
sales-etl-pipeline/
├── run_pipeline.py            # orchestration entrypoint (the whole pipeline at a glance)
├── config.py                 # paths + product/region master tables
├── requirements.txt
├── etl/
│   ├── extract.py            # DataSource adapter (swappable)
│   ├── transform.py          # cleaning + aggregations — pure pandas, no I/O
│   ├── validate.py           # data-quality gate
│   ├── load.py               # DataSink adapter (swappable)
│   └── logging_config.py
├── scripts/
│   └── generate_sample_data.py   # creates the messy raw CSV
├── tests/
│   └── test_transform.py     # 11 pytest cases on the cleaning rules
└── data/
    ├── raw/sales_raw.csv     # landing zone (intentionally dirty)
    └── curated/              # cleaned dataset + analytics tables
```

---

## Setup (Windows / PowerShell)

```powershell
# from the project folder
PS C:\...\sales-etl-pipeline> python -m venv .venv

# Use the venv python directly (avoids the Activate.ps1 execution-policy block)
PS C:\...\sales-etl-pipeline> .venv\Scripts\python.exe -m pip install -r requirements.txt
```

## Run it

```powershell
# 1. (re)generate the messy sample data
PS C:\...\sales-etl-pipeline> .venv\Scripts\python.exe scripts\generate_sample_data.py

# 2. run the pipeline
PS C:\...\sales-etl-pipeline> .venv\Scripts\python.exe run_pipeline.py

# 3. run the tests
PS C:\...\sales-etl-pipeline> .venv\Scripts\python.exe -m pytest -v
```

(macOS/Linux: same commands with `python` and forward slashes.)

---

## What the cleaning handles

The generator injects realistic mess; the transform stage deals with all of it:

- **Mixed date formats** — `2024-03-15`, `15/03/2024`, `15-Mar-2024` → one ISO date
- **Inconsistent regions** — `north`, `NORTH`, `" North "` → `North`; blanks → `Unknown` (not dropped — never lose revenue silently)
- **Messy product names** — casing/whitespace variants matched against a canonical product master (recovers `USB-C Hub`, `27in Monitor`)
- **Currency strings** — `$18,999.00`, `1,499` → numeric
- **Invalid rows** — null/negative/zero quantity or price → dropped and counted
- **Exact duplicates** → dropped and counted

Every drop is recorded in a report and logged, so the run is auditable (~7.5% of rows dropped on the sample feed).

## Outputs (`data/curated/`)

- `sales_clean.csv` / `sales_clean.parquet` — the cleaned transactional dataset (parquet = the columnar format a real lake stores)
- `agg_revenue_by_region.csv`
- `agg_revenue_by_category.csv`
- `agg_monthly_revenue_trend.csv`
- `agg_top_products.csv`

---

## Status

- [x] ETL scripts — `etl/` + `run_pipeline.py`
- [x] Cleaned datasets — `data/curated/`
- [x] Pipeline documentation — this README
- [ ] *(planned)* swap `LocalSink` for `S3Sink` + `PostgresSink`

## Next: cloud wiring

1. Add `S3CSVSource` / `S3Sink` using `boto3` against an S3 bucket (raw/ + curated/ prefixes).
2. Add `PostgresSink` to load the aggregation tables into a Postgres warehouse via SQLAlchemy.
3. Wrap `run_pipeline.py` in a Lambda handler triggered on S3 raw uploads.

Nothing in `transform.py` changes — that's the whole point of the adapter split.
