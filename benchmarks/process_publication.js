/**
 * Mechanical Post-Processor for Publication Benchmark
 * 
 * Ingests:  data/raw/publication_benchmark_raw.csv
 * Produces: data/processed/publication_benchmark_summary.csv
 *           LaTeX Table I (for paper/main.tex)
 *           Markdown Table (for README.md)
 *           data/processed/publication_benchmark_report.txt
 * 
 * Usage: node benchmarks/process_publication.js
 */

const fs = require('fs');
const path = require('path');

const rawCsvPath = path.join(__dirname, '..', 'data', 'raw', 'publication_benchmark_raw.csv');
const processedDir = path.join(__dirname, '..', 'data', 'processed');
const summaryCsvPath = path.join(processedDir, 'publication_benchmark_summary.csv');
const reportTxtPath = path.join(processedDir, 'publication_benchmark_report.txt');

if (!fs.existsSync(rawCsvPath)) {
    console.error(`❌ Error: Raw CSV not found at ${rawCsvPath}`);
    console.error(`   Please run: node benchmarks/run_publication_benchmark.js first!`);
    process.exit(1);
}

if (!fs.existsSync(processedDir)) {
    fs.mkdirSync(processedDir, { recursive: true });
}

// Sample Standard Deviation calculation (n - 1 denominator)
function calcSampleSD(arr, mean) {
    if (arr.length <= 1) return 0;
    const sumSq = arr.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0);
    return Math.sqrt(sumSq / (arr.length - 1));
}

// Parse CSV lines
const rawContent = fs.readFileSync(rawCsvPath, 'utf8').trim();
const lines = rawContent.split('\n').map(l => l.trim()).filter(l => l.length > 0);
const headers = lines[0].split(',').map(h => h.trim().toLowerCase());

const rows = [];
for (let i = 1; i < lines.length; i++) {
    const vals = lines[i].split(',');
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
        obj[headers[j]] = vals[j];
    }
    rows.push({
        run: parseInt(obj.run),
        architecture: obj.architecture.trim().toLowerCase(),
        connections: parseInt(obj.connections),
        rps: parseFloat(obj.rps),
        meanLatencyMs: parseFloat(obj.meanlatencyms),
        p95LatencyMs: parseFloat(obj.p95latencyms),
        p99LatencyMs: parseFloat(obj.p99latencyms),
        maxLatencyMs: parseFloat(obj.maxlatencyms),
        errors: parseInt(obj.errors),
        timeouts: parseInt(obj.timeouts),
        timestamp: obj.timestamp,
        nodeVersion: obj.nodeversion,
        cpu: obj.cpu
    });
}

console.log(`\n📂 Ingested ${rows.length} raw benchmark runs from publication_benchmark_raw.csv`);

// Group by [connections, architecture]
const grouped = {};
for (const r of rows) {
    const key = `${r.connections}_${r.architecture}`;
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(r);
}

const uniqueConns = [...new Set(rows.map(r => r.connections))].sort((a, b) => a - b);
const architectures = ['jwt', 'stateful'];

const summaryRows = [];
const summaryMap = {};

for (const conn of uniqueConns) {
    for (const arch of architectures) {
        const key = `${conn}_${arch}`;
        const items = grouped[key] || [];

        if (items.length === 0) continue;

        const n = items.length;
        const rpsList = items.map(x => x.rps);
        const latList = items.map(x => x.meanLatencyMs);
        const p95List = items.map(x => x.p95LatencyMs);
        const p99List = items.map(x => x.p99LatencyMs);

        const meanRps = rpsList.reduce((a, b) => a + b, 0) / n;
        const sdRps = calcSampleSD(rpsList, meanRps);

        const meanLat = latList.reduce((a, b) => a + b, 0) / n;
        const sdLat = calcSampleSD(latList, meanLat);

        const meanP95 = p95List.reduce((a, b) => a + b, 0) / n;
        const sdP95 = calcSampleSD(p95List, meanP95);

        const meanP99 = p99List.reduce((a, b) => a + b, 0) / n;
        const sdP99 = calcSampleSD(p99List, meanP99);

        const totalErrors = items.reduce((acc, x) => acc + x.errors, 0);
        const totalTimeouts = items.reduce((acc, x) => acc + x.timeouts, 0);

        const summaryObj = {
            connections: conn,
            architecture: arch,
            runs: n,
            meanRps,
            sdRps,
            meanLat,
            sdLat,
            meanP95,
            sdP95,
            meanP99,
            sdP99,
            totalErrors,
            totalTimeouts
        };

        summaryRows.push(summaryObj);
        summaryMap[key] = summaryObj;
    }
}

// 1. Write Processed Summary CSV
const summaryHeaderLine = 'Connections,Architecture,Runs,MeanRPS,SDRPS,MeanLatencyMs,SDLatencyMs,MeanP95Ms,SDP95Ms,MeanP99Ms,SDP99Ms,TotalErrors,TotalTimeouts\n';
const summaryLines = summaryRows.map(s =>
    `${s.connections},${s.architecture},${s.runs},${s.meanRps.toFixed(2)},${s.sdRps.toFixed(2)},${s.meanLat.toFixed(2)},${s.sdLat.toFixed(2)},${s.meanP95.toFixed(2)},${s.sdP95.toFixed(2)},${s.meanP99.toFixed(2)},${s.sdP99.toFixed(2)},${s.totalErrors},${s.totalTimeouts}`
).join('\n');
fs.writeFileSync(summaryCsvPath, summaryHeaderLine + summaryLines);
console.log(`✅ Saved processed summary to: ${summaryCsvPath}\n`);

// 2. Format LaTeX Table I
let latexTable = `\\begin{table}[htbp]
\\caption{Concurrency Spectrum Scalability ($\\text{Mean} \\pm \\text{SD}$)}
\\begin{center}
\\begin{tabular}{ccccc}
\\toprule
\\textbf{Conns} & \\textbf{JWT RPS} & \\textbf{Stateful RPS} & \\textbf{JWT p99 (ms)} & \\textbf{Stateful p99 (ms)} \\\\
\\midrule
`;

for (const c of uniqueConns) {
    const jwt = summaryMap[`${c}_jwt`];
    const stateful = summaryMap[`${c}_stateful`];

    if (jwt && stateful) {
        const jwtRpsStr = `${Math.round(jwt.meanRps).toLocaleString()} $\\pm$ ${Math.round(jwt.sdRps)}`;
        const statefulRpsStr = `${Math.round(stateful.meanRps).toLocaleString()} $\\pm$ ${Math.round(stateful.sdRps)}`;
        const jwtP99Str = `${jwt.meanP99.toFixed(1)} $\\pm$ ${jwt.sdP99.toFixed(1)}`;
        const statefulP99Str = `${stateful.meanP99.toFixed(1)} $\\pm$ ${stateful.sdP99.toFixed(1)}`;

        latexTable += `${c} & ${jwtRpsStr} & ${statefulRpsStr} & ${jwtP99Str} & ${statefulP99Str} \\\\\n`;
    }
}

latexTable += `\\bottomrule
\\end{tabular}
\\end{center}
\\end{table}`;

// 3. Format Markdown Table
let mdTable = `| Concurrency (Connections) | JWT Throughput (RPS) | Stateful Throughput (RPS) | JWT p99 Tail Latency | Stateful p99 Tail Latency | Winner |
| :---: | :---: | :---: | :---: | :---: | :---: |\n`;

let crossoverFound = false;
let lastJwtWin = null;
let firstStatefulWin = null;

for (const c of uniqueConns) {
    const jwt = summaryMap[`${c}_jwt`];
    const stateful = summaryMap[`${c}_stateful`];

    if (jwt && stateful) {
        const winner = stateful.meanRps > jwt.meanRps ? 'Stateful' : 'JWT';
        const ratio = stateful.meanRps > jwt.meanRps 
            ? (stateful.meanRps / jwt.meanRps).toFixed(2) + 'x'
            : (jwt.meanRps / stateful.meanRps).toFixed(2) + 'x';

        if (winner === 'JWT') {
            lastJwtWin = c;
        } else if (winner === 'Stateful' && firstStatefulWin === null) {
            firstStatefulWin = c;
            crossoverFound = true;
        }

        const jwtRpsFmt = `${Math.round(jwt.meanRps).toLocaleString()} $\\pm$ ${Math.round(jwt.sdRps)}`;
        const statefulRpsFmt = `${Math.round(stateful.meanRps).toLocaleString()} $\\pm$ ${Math.round(stateful.sdRps)}`;
        const jwtP99Fmt = `${jwt.meanP99.toFixed(1)} $\\pm$ ${jwt.sdP99.toFixed(1)} ms`;
        const statefulP99Fmt = `${stateful.meanP99.toFixed(1)} $\\pm$ ${stateful.sdP99.toFixed(1)} ms`;

        mdTable += `| **${c}** | ${jwtRpsFmt} | ${statefulRpsFmt} | ${jwtP99Fmt} | ${statefulP99Fmt} | **${winner} (${ratio})** |\n`;
    }
}

// 4. Print results to console
console.log('================================================================================');
console.log('MECHANICALLY GENERATED LATEX TABLE I (for paper/main.tex):');
console.log('================================================================================');
console.log(latexTable);

console.log('\n================================================================================');
console.log('MECHANICALLY GENERATED MARKDOWN TABLE (for README.md):');
console.log('================================================================================');
console.log(mdTable);

console.log('================================================================================');
console.log('CROSSOVER ANALYSIS:');
console.log(`Last Concurrency with JWT Advantage      : ${lastJwtWin !== null ? lastJwtWin + ' connections' : 'None'}`);
console.log(`First Concurrency with Stateful Advantage : ${firstStatefulWin !== null ? firstStatefulWin + ' connections' : 'None'}`);
if (lastJwtWin !== null && firstStatefulWin !== null) {
    console.log(`Observed Crossover Band                   : ${lastJwtWin}–${firstStatefulWin} connections`);
}
console.log('================================================================================\n');

// 5. Write Report
const reportText = `================================================================================
PUBLICATION BENCHMARK DIAGNOSTIC REPORT
================================================================================
Generated: ${new Date().toISOString()}
Raw Dataset: ${rawCsvPath}
Total Processed Runs: ${rows.length}

Observed Crossover: ${lastJwtWin}–${firstStatefulWin} connections

Total Errors Across All Runs: ${rows.reduce((acc, x) => acc + x.errors, 0)}
Total Timeouts Across All Runs: ${rows.reduce((acc, x) => acc + x.timeouts, 0)}

${latexTable}
`;

fs.writeFileSync(reportTxtPath, reportText);
console.log(`📄 Saved diagnostic report to: ${reportTxtPath}\n`);
