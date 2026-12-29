# Performance and Tail-Latency Trade-offs Between Stateless JWT and Stateful Session Authentication

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.22726488.svg)](https://doi.org/10.5281/zenodo.22726488)
[![Node.js](https://img.shields.io/badge/Node.js-v24.11.1-green.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

> **Canonical Preprint (v2, 12 September 2026):** [`10.5281/zenodo.22726488`](https://doi.org/10.5281/zenodo.22726488) (Concept DOI: [`10.5281/zenodo.22127857`](https://doi.org/10.5281/zenodo.22127857); supersedes earlier 28 August 2026 v1 [`10.5281/zenodo.22127858`](https://doi.org/10.5281/zenodo.22127858))  
> **Manuscript PDF:** [`paper/auth.pdf`](paper/auth.pdf) / [`paper/Paper.pdf`](paper/Paper.pdf) (3-Page IEEE Format, SHA-256 `ed2b5d006922aa24...`)

This repository contains the benchmarking infrastructure, canonical 200-trial raw dataset, diagnostic logs, LaTeX source, and canonical Zenodo preprint evaluating the throughput scalability and `p99` tail-latency trade-offs of **Stateless JSON Web Tokens (JWT)** versus **Stateful Session Authentication** in Node.js HTTP/1.1 services.

## Overview

Authentication at the gateway of upstream services introduces competing bottlenecks:
1. **Stateless JWT (`jsonwebtoken` v9.0.2, HS256):** Avoids shared store roundtrips, but performs continuous synchronous cryptographic verification on the Node.js application CPU.
2. **Stateful Sessions (modeled `10 ms` async lookup):** Incurs simulated network/store wait time, while yielding the single-threaded Node.js event loop via asynchronous I/O.

Across **200 randomized 30-second trials** (10 independent trials across each of 10 concurrency tiers from `10` to `250` connections, with `15s` warm-up discarding and automated OS TCP socket draining), neither architecture is universally superior: JWT dominates at low concurrency (`15.36×` throughput at `10` connections), whereas stateful sessions overtake JWT between **`175` and `190` concurrent connections** and sustain higher throughput and bounded `p99` latency through `250` connections.

## Hardware & Runtime Specifications

- **OS:** Windows 11 (`x64`)
- **CPU:** 12th Gen Intel(R) Core(TM) i5-1240P
- **RAM:** 16.0 GB
- **Runtime:** Node.js `v24.11.1`, Express `v4.19.2`, `jsonwebtoken v9.0.2` (HS256)
- **Load Generator:** Autocannon (`HTTP/1.1`, Fisher-Yates randomized trial order, Bessel's correction `n - 1`)

## Empirical Findings — Canonical v2 Dataset (`10.5281/zenodo.22726488`)

Values report **Mean ± Sample SD** across 10 independent 30-second trials per concurrency tier (`200` trials total):

| Concurrency (Conns) | JWT Throughput (RPS) | Stateful Throughput (RPS) | JWT `p99` (ms) | Stateful `p99` (ms) | Regime |
| :---: | :---: | :---: | :---: | :---: | :--- |
| **10** | **9,911 ± 381** | 645 ± 1 | **3.0 ± 0.2** | 17.3 ± 0.2 | JWT (`15.36×` throughput, `0.31 ms` mean vs. `15.11 ms`) |
| **50** | **9,696 ± 305** | 3,117 ± 20 | **9.2 ± 0.7** | 29.4 ± 0.6 | JWT |
| **100** | **9,595 ± 361** | 5,808 ± 162 | **16.8 ± 1.9** | 31.9 ± 0.6 | JWT |
| **150** | **9,480 ± 306** | 8,136 ± 343 | **25.1 ± 2.6** | 33.1 ± 0.7 | JWT |
| **175** | **9,429 ± 350** | 9,249 ± 494 | **29.8 ± 4.5** | 33.3 ± 0.8 | Near parity |
| **190** | 9,553 ± 221 | **9,969 ± 577** | 31.8 ± 2.0 | **33.5 ± 0.8** | **Crossover** (Stateful overtakes) |
| **200** | 9,379 ± 254 | **10,310 ± 648** | 33.4 ± 2.6 | **33.6 ± 0.6** | Stateful |
| **210** | 9,428 ± 244 | **10,866 ± 476** | 34.2 ± 3.9 | **33.5 ± 0.6** | Stateful |
| **225** | 9,383 ± 349 | **11,010 ± 780** | 37.9 ± 3.0 | **34.2 ± 0.7** | Stateful |
| **250** | 9,414 ± 305 | **11,912 ± 922** | 55.6 ± 21.9 | **34.3 ± 0.8** | Stateful (`0` errors vs. `108` JWT client errors) |

### Diagnostic Transparency (`JWT@250`)

- At `250` connections, JWT recorded **`108` client-side errors** across `2,824,300` evaluated requests (`0.0038%`), concentrated in `4/10` trials (Run 2: `17`, Run 3: `34`, Run 4: `18`, Run 9: `39`), while stateful sessions recorded `0` errors across all `100` stateful trials.
- A dedicated **10-trial diagnostic replication** (`1,945,578` requests at `6,480 ± 340` RPS with `perf_hooks.monitorEventLoopDelay`) produced zero errors under `88.1–91.7%` CPU load, recording event-loop delays averaging `29.2–32.5 ms` (`p99` `43.1–65.4 ms`, max single-tick `134.6 ms`) alongside `500` stable `ESTABLISHED` TCP sockets.

## Repository Structure & Data Provenance

- `/benchmarks/`: Node.js Express server (`server.js`), definitive 200-trial publication runner (`run_publication_benchmark.js`), statistical post-processor (`process_publication.js`), deep `JWT@250` diagnostic suite (`diagnose_jwt_250.js`), and earlier August v1 runners (`publication_validation.js`, `test1_concurrency_sweep.js`, `final_validation.js`, `reproducibility_validation.js`, `run_comprehensive_benchmark.js`).
- `/data/raw/publication_benchmark_raw.csv`: Canonical September 12, 2026 raw CSV dataset (`200` randomized 30s trials backing Table I and Section III of the v2 paper). Also retains earlier August 2026 Phase 1 raw datasets (`publication_validation_raw.csv`, `test1_raw.csv`, `raw-final-validation.csv`, `reproducibility_raw.csv`, `comprehensive_benchmark_results.csv`).
- `/data/processed/`: Mechanically computed publication summary (`publication_benchmark_summary.csv`), text report (`publication_benchmark_report.txt`), diagnostic completion metadata (`diagnostics/jwt_250_diagnostic_2026-09-12T12-35-29-760Z.json`), and historical August 2026 summaries.
- `/data/logs/`: Archived September 12, 2026 verbatim console transcripts (`task-844_primary_200_run.txt` for all 200 primary trials + `netstat` TCP drain telemetry; `task-1464_jwt250_diagnostic.txt` for all 10 `JWT@250` diagnostic runs).
- `/paper/`: Canonical 3-page IEEEtran LaTeX source (`main.tex`) and compiled PDF (`auth.pdf`, `Paper.pdf`, `Paper_1_Final_Review.pdf`) matching Zenodo v2 ([`10.5281/zenodo.22726488`](https://doi.org/10.5281/zenodo.22726488), 12 September 2026).
- `/archive/`: Preserves Phase 1 exploratory scripts and outputs.

## Reproducing the Benchmarks

1. Install dependencies:

```bash
cd benchmarks
npm install
```

2. Start the target Express server (`http://127.0.0.1:3001`):

```bash
node server.js
```

3. Run the September 12 publication benchmark, summary processor, or diagnostic suite in a second terminal:

```bash
cd benchmarks
node run_publication_benchmark.js
node process_publication.js
node diagnose_jwt_250.js
```

## Citation

```bibtex
@article{suchak2026authentication,
  title={Performance and Tail-Latency Trade-offs Between Stateless JWT and Stateful Session Authentication Under Increasing Concurrency},
  author={Suchak, Anand Suryakantbhai},
  journal={Zenodo},
  year={2026},
  doi={10.5281/zenodo.22726488},
  url={https://doi.org/10.5281/zenodo.22726488}
}
```
