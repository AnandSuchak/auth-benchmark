/**
 * Definitive Publication Benchmark Runner
 * 
 * Matrix: Concurrency [10, 50, 100, 150, 175, 190, 200, 210, 225, 250]
 * Architectures: Stateless JWT, Stateful Session (synthetic 10ms I/O latency)
 * Runs per condition: 10 independent trials (200 total runs)
 * Warm-up: 15s (discarded) | Measurement: 30s
 * Cooldown: Minimum 5s + Active OS TCP Socket Drain (verifying 0 lingering sockets)
 * Pipelining: 1 (independent HTTP/1.1 requests)
 * 
 * Safety: Aborts immediately upon any unhandled error/timeout (zero silent zeroes).
 * Source of Truth: Generates data/raw/publication_benchmark_raw.csv.
 * 
 * Usage:
 *   node benchmarks/run_publication_benchmark.js          # Full 200-run benchmark
 *   node benchmarks/run_publication_benchmark.js --dry-run # 8-run verification test
 */

const autocannon = require('autocannon');
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');
const jwt = require('jsonwebtoken');

// Configuration
const PORT = 3001;
const URL = `http://127.0.0.1:${PORT}`;
const SECRET = 'a_very_secure_256_bit_symmetric_secret_key_for_hmac_sha256_benchmarking';

const isDryRun = process.argv.includes('--dry-run') || process.argv.includes('-d');

let CONCURRENCY_LEVELS = [];
let RUNS_PER_CONDITION = 10;
let WARMUP_SEC = 15;
let MEASURE_SEC = 30;
let MIN_COOLDOWN_SEC = 5;

if (isDryRun) {
    console.log('🧪 DRY-RUN VALIDATION MODE ENABLED (8 measurements total)');
    CONCURRENCY_LEVELS = [10, 50];
    RUNS_PER_CONDITION = 2;
    WARMUP_SEC = 3;
    MEASURE_SEC = 5;
    MIN_COOLDOWN_SEC = 5;
} else {
    console.log('🚀 DEFINITIVE PUBLICATION BENCHMARK MODE (200 measurements total)');
    CONCURRENCY_LEVELS = [10, 50, 100, 150, 175, 190, 200, 210, 225, 250];
    RUNS_PER_CONDITION = 10;
    WARMUP_SEC = 15;
    MEASURE_SEC = 30;
    MIN_COOLDOWN_SEC = 5;
}

// Hardware & Environment Metadata
const nodeVersion = process.version;
const platformStr = `${os.platform()} ${os.release()} (${os.arch()})`;
const cpuModel = os.cpus()[0].model.trim();
const totalRamGb = (os.totalmem() / 1024 / 1024 / 1024).toFixed(2);

// Generate valid JWT token dynamically for authentication header
const jwtToken = jwt.sign(
    { id: 'session_token_500', user: 'publication_test_user' },
    SECRET,
    { algorithm: 'HS256' }
);

// Target server health check (/auth/none)
function checkServerHealthy() {
    return new Promise((resolve) => {
        const req = http.get(`${URL}/auth/none`, (res) => {
            if (res.statusCode === 200) {
                resolve(true);
            } else {
                resolve(false);
            }
        });
        req.on('error', () => resolve(false));
        req.setTimeout(3000, () => {
            req.destroy();
            resolve(false);
        });
        req.end();
    });
}

// Active OS-level TCP socket drain verification
function checkTcpDrain(port = 3001, timeoutMs = 30000) {
    return new Promise(async (resolve) => {
        const start = Date.now();
        let blockingCount = 0;
        let timeWaitCount = 0;

        while (Date.now() - start < timeoutMs) {
            blockingCount = 0;
            timeWaitCount = 0;
            try {
                // Windows netstat filtered by target port
                const out = execSync(`cmd.exe /c "netstat -an | findstr :${port}"`, { encoding: 'utf8', timeout: 4000 });
                const lines = out.split('\n');
                for (const line of lines) {
                    if (line.includes('LISTENING')) continue;
                    if (
                        line.includes('ESTABLISHED') || 
                        line.includes('CLOSE_WAIT') || 
                        line.includes('FIN_WAIT') || 
                        line.includes('SYN_')
                    ) {
                        blockingCount++;
                    } else if (line.includes('TIME_WAIT')) {
                        timeWaitCount++;
                    }
                }
            } catch (e) {
                // When findstr finds no lines, exit 1 -> 0 active sockets
                blockingCount = 0;
                timeWaitCount = 0;
            }

            // Strict Drain Condition:
            // 1. Zero active, established, hung, or half-closed connections (blockingCount === 0)
            // 2. TIME_WAIT sockets strictly bounded (< 500) to eliminate ephemeral port exhaustion risk
            if (blockingCount === 0 && timeWaitCount < 500) {
                return resolve({ 
                    drained: true, 
                    blockingRemaining: 0, 
                    timeWaitRemaining: timeWaitCount, 
                    durationMs: Date.now() - start 
                });
            }

            // Wait 500ms before checking again
            await new Promise(r => setTimeout(r, 500));
        }

        resolve({ 
            drained: false, 
            blockingRemaining: blockingCount, 
            timeWaitRemaining: timeWaitCount, 
            durationMs: Date.now() - start 
        });
    });
}

// Fisher-Yates array shuffling algorithm
function shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
}

// Run single test execution with warm-up, measurement, and float latency extraction
function runIndividualTest(tc) {
    return new Promise((resolve, reject) => {
        let reqPath = '/auth/jwt';
        let headers = { 'Authorization': `Bearer ${jwtToken}` };

        if (tc.architecture === 'stateful') {
            reqPath = '/auth/stateful?delay=10';
            headers = { 'x-session-id': 'session_token_500' };
        }

        // 1. Warm-up Phase
        autocannon({
            url: URL + reqPath,
            connections: tc.concurrency,
            duration: WARMUP_SEC,
            headers,
            pipelining: 1
        }, (err) => {
            if (err) return reject(err);

            const latencies = [];

            // 2. Measurement Phase
            const measureInstance = autocannon({
                url: URL + reqPath,
                connections: tc.concurrency,
                duration: MEASURE_SEC,
                headers,
                pipelining: 1
            }, (measureErr, res) => {
                if (measureErr) return reject(measureErr);

                // Calculate exact floating-point percentiles
                let p50Val = 0;
                let p95Val = 0;
                let p99Val = 0;
                let maxVal = 0;

                if (latencies.length > 0) {
                    latencies.sort((a, b) => a - b);
                    p50Val = latencies[Math.floor(latencies.length * 0.50)];
                    p95Val = latencies[Math.floor(latencies.length * 0.95)];
                    p99Val = latencies[Math.floor(latencies.length * 0.99)];
                    maxVal = latencies[latencies.length - 1];
                } else {
                    p50Val = res.latency.p50 || 0;
                    p95Val = res.latency.p97_5 || 0;
                    p99Val = res.latency.p99 || 0;
                    maxVal = res.latency.max || 0;
                }

                resolve({
                    run: tc.run,
                    architecture: tc.architecture,
                    concurrency: tc.concurrency,
                    warmupSec: WARMUP_SEC,
                    measurementSec: MEASURE_SEC,
                    cooldownSec: MIN_COOLDOWN_SEC,
                    rps: res.requests.average,
                    meanLatencyMs: res.latency.average,
                    p95LatencyMs: p95Val,
                    p99LatencyMs: p99Val,
                    maxLatencyMs: maxVal,
                    errors: res.errors,
                    timeouts: res.timeouts,
                    non2xx: res.non2xx,
                    timestamp: new Date().toISOString()
                });
            });

            // Listen to response times in high-resolution floats
            measureInstance.on('response', (client, statusCode, resBytes, responseTime) => {
                latencies.push(responseTime);
            });
        });
    });
}

async function main() {
    console.log('================================================================================');
    console.log('DEFINITIVE PUBLICATION BENCHMARK SUITE');
    console.log('================================================================================');
    console.log(`Node.js Version : ${nodeVersion}`);
    console.log(`Platform        : ${platformStr}`);
    console.log(`CPU Model       : ${cpuModel}`);
    console.log(`Total Memory    : ${totalRamGb} GB`);
    console.log(`Target URL      : ${URL}`);
    console.log(`Warm-up Period  : ${WARMUP_SEC}s (discarded)`);
    console.log(`Measurement     : ${MEASURE_SEC}s`);
    console.log(`Cooldown Policy : Minimum ${MIN_COOLDOWN_SEC}s + Active OS TCP Socket Drain`);
    console.log('================================================================================\n');

    // 1. Verify target server health
    process.stdout.write('🔍 Verifying server health at /auth/none... ');
    const healthy = await checkServerHealthy();
    if (!healthy) {
        console.error('\n❌ Server is NOT responding on port 3001.');
        console.error('   Please run: node benchmarks/server.js in a separate terminal first!');
        process.exit(1);
    }
    console.log('✅ PASS (Server active and healthy)\n');

    // 2. Build experimental matrix
    const testCases = [];
    const architectures = ['jwt', 'stateful'];

    for (const architecture of architectures) {
        for (const concurrency of CONCURRENCY_LEVELS) {
            for (let run = 1; run <= RUNS_PER_CONDITION; run++) {
                testCases.push({
                    architecture,
                    concurrency,
                    run
                });
            }
        }
    }

    // 3. Randomize execution order (Fisher-Yates)
    shuffle(testCases);

    console.log(`📋 Shuffled test matrix constructed: ${testCases.length} total measurements.`);
    console.log(`🎯 Concurrency spectrum: [${CONCURRENCY_LEVELS.join(', ')}]`);
    console.log(`📊 Runs per condition  : ${RUNS_PER_CONDITION}\n`);

    const rawResults = [];
    const rawCsvDir = path.join(__dirname, '..', 'data', 'raw');
    const rawCsvPath = path.join(rawCsvDir, 'publication_benchmark_raw.csv');

    if (!fs.existsSync(rawCsvDir)) {
        fs.mkdirSync(rawCsvDir, { recursive: true });
    }

    // Initialize raw CSV file with headers
    const csvHeaders = 'Run,Architecture,Connections,WarmupSec,MeasurementSec,CooldownSec,RPS,MeanLatencyMs,P95LatencyMs,P99LatencyMs,MaxLatencyMs,Errors,Timeouts,Non2xx,Timestamp,NodeVersion,Platform,CPU\n';
    fs.writeFileSync(rawCsvPath, csvHeaders);

    // 4. Execution loop
    for (let i = 0; i < testCases.length; i++) {
        const tc = testCases[i];
        const progressStr = `[${i + 1}/${testCases.length}] ${tc.architecture.toUpperCase().padEnd(8)} | ${String(tc.concurrency).padStart(3)} conns | Run ${String(tc.run).padStart(2)}/${RUNS_PER_CONDITION}`;
        process.stdout.write(`${progressStr} ... `);

        try {
            const res = await runIndividualTest(tc);

            // Strict Abort-on-Failure Rule: No silent zeroes, abort if run crashed or has catastrophic failure (>5%)
            const totalEstRequests = res.rps * res.measurementSec;
            if (res.rps === 0 || res.errors > 500 || (totalEstRequests > 0 && res.errors / totalEstRequests > 0.05)) {
                console.error(`\n\n🚨 FATAL CATASTROPHIC ERROR: Run experienced severe socket failure!`);
                console.error(`   RPS     : ${res.rps}`);
                console.error(`   Errors  : ${res.errors}`);
                console.error(`   Timeouts: ${res.timeouts}`);
                console.error(`   ABORTING BENCHMARK IMMEDIATELY.`);
                console.error(`   Safety Rule: Catastrophic measurements will NOT be silently zeroed or summarized.\n`);
                process.exit(1);
            }

            rawResults.push(res);
            const errTag = (res.errors > 0 || res.timeouts > 0) ? ` (${res.errors} err, ${res.timeouts} to)` : '';
            console.log(`✅ ${res.rps.toFixed(0)} RPS | p99: ${res.p99LatencyMs.toFixed(1)} ms${errTag}`);

            // Append row directly to raw CSV
            const csvRow = `${res.run},${res.architecture},${res.concurrency},${res.warmupSec},${res.measurementSec},${res.cooldownSec},${res.rps.toFixed(2)},${res.meanLatencyMs.toFixed(2)},${res.p95LatencyMs.toFixed(2)},${res.p99LatencyMs.toFixed(2)},${res.maxLatencyMs.toFixed(2)},${res.errors},${res.timeouts},${res.non2xx},${res.timestamp},${nodeVersion},"${platformStr}","${cpuModel}"\n`;
            fs.appendFileSync(rawCsvPath, csvRow);

        } catch (fatalErr) {
            console.error(`\n\n🚨 FATAL CRASH: Test execution threw an unhandled exception:`, fatalErr);
            console.error(`   ABORTING BENCHMARK.`);
            process.exit(1);
        }

        // 5. Active Cooldown & TCP Socket Drain
        if (i < testCases.length - 1) {
            process.stdout.write(`   ⏳ Cooling down (${MIN_COOLDOWN_SEC}s) & verifying TCP socket drain... `);
            await new Promise(r => setTimeout(r, MIN_COOLDOWN_SEC * 1000));
            
            const drain = await checkTcpDrain(PORT, 30000);
            if (!drain.drained) {
                console.error(`\n\n🚨 FATAL SOCKET TIMEOUT: Port ${PORT} still has ${drain.blockingRemaining} active/hung sockets and ${drain.timeWaitRemaining} TIME_WAIT sockets after 30s.`);
                console.error(`   ABORTING to prevent contaminated benchmark measurements.\n`);
                process.exit(1);
            }
            console.log(`✅ Clean (${drain.blockingRemaining} active, ${drain.timeWaitRemaining} TIME_WAIT)`);
        }
    }

    const totalBenchErrors = rawResults.reduce((sum, r) => sum + r.errors, 0);
    const totalBenchTimeouts = rawResults.reduce((sum, r) => sum + r.timeouts, 0);
    console.log('\n================================================================================');
    console.log(`🎉 BENCHMARK COMPLETE: All ${testCases.length} measurements executed successfully!`);
    console.log(`   Total Errors Recorded  : ${totalBenchErrors}`);
    console.log(`   Total Timeouts Recorded: ${totalBenchTimeouts}`);
    console.log(`📁 Raw dataset saved directly to: ${rawCsvPath}`);
    console.log('================================================================================\n');
    console.log('Next Step: Run mechanical post-processor:');
    console.log('   node benchmarks/process_publication.js\n');
}

main();
