# Archive: Preliminary Exploratory Study (Phase 1)

This directory preserves the historical preliminary benchmarks (Phase 1, August 2026) conducted during initial architectural exploration.

### ⚠️ Methodological Context
* **Early Protocol**: These initial runs utilized short 5-second sampling windows and early exploratory load generators (`run_grid_benchmark.js`).
* **Superseded**: These preliminary numbers are superseded by the rigorous, randomized, 110-run publication benchmark backing the published paper and Zenodo record.

---

### 📑 Official Publication Datasets
For the peer-reviewed, reproducible dataset (utilizing 15-second warm-up, 30-second measurement, and 3-second cooldown), refer directly to the primary directories:

* **Raw Runs (110 iterations)**: [`/data/raw/publication_validation_raw.csv`](../../data/raw/publication_validation_raw.csv)
* **Statistical Summary ($\text{Mean} \pm \text{SD}$)**: [`/data/processed/publication_validation_summary.csv`](../../data/processed/publication_validation_summary.csv)
* **Diagnostic Report**: [`/data/processed/publication_validation_report.txt`](../../data/processed/publication_validation_report.txt)
* **High-Resolution Crossover (175–225 Sweep)**: [`/data/processed/test1_summary.csv`](../../data/processed/test1_summary.csv)
