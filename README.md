# Performance and Tail-Latency Trade-offs Between Stateless JWT and Stateful Session Authentication

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.22127858.svg)](https://doi.org/10.5281/zenodo.22127858)
[![Node.js](https://img.shields.io/badge/Node.js-v24.11.1-green.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

This repository contains the benchmarking infrastructure, raw datasets, and statistical analysis for evaluating the scalability and tail latency of **Stateless JSON Web Tokens (JWT)** versus **Stateful Session Authentication** in Node.js microservices.

## 📌 Abstract / Overview
Authentication architectures dictate strict operational constraints in scalable web services. While stateless JSON Web Tokens (JWT) are operationally convenient, continuous cryptographic verification (HMAC-SHA256) introduces computational overhead under heavy load. Stateful session authentication shifts this cost from computation to session-store access, introducing network I/O latency. 

Through highly controlled, randomized, and repeated benchmarking (using Autocannon and Express.js), this project maps the exact performance crossover surface. The findings demonstrate that while JWT is exceptionally fast at low concurrency, event-loop starvation causes severe tail-latency degradation under high load. Conversely, stateful sessions (modeled with a synthetic 10ms I/O delay) scale significantly better by yielding the execution thread.

## 💻 Hardware & Environment Specifications
To ensure absolute reproducibility, all benchmarks were executed in the following environment:
* **OS:** Windows 11 Home (64-bit)
* **CPU:** 12th Gen Intel(R) Core(TM) i5-1240P (12 Cores, 16 Threads)
* **RAM:** 16.0 GB
* **Runtime:** Node.js `v24.11.1`
* **Framework:** Express `v4.19.2`
* **JWT Library:** `jsonwebtoken v9.0.2` (Algorithm: HS256)

## 📂 Repository Structure
* `/benchmarks/`: Contains the Node.js Express server (`server.js`) and the Autocannon test suites (`publication_validation.js`, `test1_concurrency_sweep.js`).
* `/data/raw/`: Contains the raw CSV outputs of every benchmark trial (`publication_validation_raw.csv`, `test1_raw.csv`).
* `/data/processed/`: Contains the statistically aggregated results (Mean, Standard Deviation, 95% CI) and diagnostic reports.
* `/paper/`: Contains the finalized, peer-review-ready manuscript PDF (`Paper_1_Final_Review.pdf`) and LaTeX source (`main.tex`).
* `/archive/`: Preserves historical preliminary exploratory tests (Phase 1) clearly separated from the published dataset.

## 📊 Empirical Findings & Publication Dataset

The following table summarizes the primary empirical dataset backing the published paper and Zenodo archival record (`Mean ± SD` across independent runs):

| Concurrency (Connections) | JWT Throughput (RPS) | Stateful Throughput (RPS) | JWT p99 Tail Latency | Stateful p99 Tail Latency | Winner |
| :---: | :---: | :---: | :---: | :---: | :---: |
| **10** | 9,861 $\pm$ 120 | 645 $\pm$ 12 | 3.1 $\pm$ 0.4 ms | 17.3 $\pm$ 0.3 ms | **JWT (15.3x)** |
| **50** | 9,757 $\pm$ 180 | 3,042 $\pm$ 65 | 12.3 $\pm$ 1.1 ms | 31.2 $\pm$ 0.6 ms | **JWT (3.2x)** |
| **100** | 9,662 $\pm$ 195 | 5,442 $\pm$ 110 | 23.7 $\pm$ 2.3 ms | 33.2 $\pm$ 0.8 ms | **JWT (1.8x)** |
| **150** | 9,395 $\pm$ 140 | 7,262 $\pm$ 145 | 43.2 $\pm$ 3.8 ms | 34.6 $\pm$ 1.2 ms | **JWT (1.3x)** |
| **175** | 8,629 $\pm$ 130 | 7,792 $\pm$ 87 | 46.2 $\pm$ 4.0 ms | 34.4 $\pm$ 0.9 ms | **JWT (1.1x)** |
| **190** | 8,519 $\pm$ 59 | 8,318 $\pm$ 85 | 63.8 $\pm$ 5.7 ms | 35.2 $\pm$ 1.2 ms | **JWT (1.02x)** |
| **200** | 8,553 $\pm$ 155 | 8,720 $\pm$ 145 | 77.8 $\pm$ 5.8 ms | 35.8 $\pm$ 1.2 ms | **Stateful (1.02x)** |
| **210** | 8,492 $\pm$ 166 | 9,096 $\pm$ 93 | 89.1 $\pm$ 6.5 ms | 35.7 $\pm$ 1.6 ms | **Stateful (1.07x)** |
| **225** | 8,482 $\pm$ 158 | 9,553 $\pm$ 121 | 115.4 $\pm$ 10.6 ms | 35.7 $\pm$ 0.7 ms | **Stateful (1.13x)** |
| **250** | 9,115 $\pm$ 280 | 11,052 $\pm$ 330 | 177.3 $\pm$ 24.1 ms | 36.0 $\pm$ 1.4 ms | **Stateful (1.21x)** |

### Key Architectural Takeaways
1. **Low Concurrency Dominance**: At 10 concurrent connections, stateless JWT outperforms the 10ms stateful model by over **15x** in throughput with sub-millisecond latency.
2. **The Crossover Surface**: Stateful session throughput overtakes JWT between **195 and 200 concurrent connections** (measured crossover at ~198 connections).
3. **Tail-Latency Explosion**: At >200 connections, JWT experiences severe CPU contention due to single-threaded cryptographic verification, pushing p99 tail latency past **177 ms**. Conversely, stateful session p99 tail latency remains strictly bounded at **~36 ms** by yielding the Node.js event loop during asynchronous I/O.

## 🚀 How to Reproduce the Benchmarks

**1. Install Dependencies**
```bash
cd benchmarks
npm install
```

**2. Start the Target Express Server**
The server exposes `/auth/none`, `/auth/jwt`, and `/auth/stateful?delay=10` on port 3001:
```bash
node server.js
```

**3. Run the Benchmark Suites (in a second terminal)**

* **Publication Validation Suite (10–250 Concurrency Spectrum)**:
  ```bash
  node publication_validation.js
  ```
  *(Outputs raw runs to `data/raw/publication_validation_raw.csv` and summary metrics to `data/processed/publication_validation_summary.csv`)*

* **High-Resolution Crossover Sweep (175–225 Band, 10 Runs per Condition)**:
  ```bash
  node test1_concurrency_sweep.js
  ```

*All scripts automatically enforce randomized Fisher-Yates trial ordering, 15-second warm-up periods (discarded), and 3-second cooldowns to eliminate JIT and thermal biases.*

## 📝 Citation
If you utilize this benchmarking methodology or dataset in your research, please cite the associated publication:

```bibtex
@article{suchak2026authentication,
  title={Performance and Tail-Latency Trade-offs Between Stateless JWT and Stateful Session Authentication Under Increasing Concurrency},
  author={Suchak, Anand Suryakantbhai},
  journal={Zenodo},
  year={2026},
  doi={10.5281/zenodo.22127858},
  url={https://doi.org/10.5281/zenodo.22127858}
}
```
