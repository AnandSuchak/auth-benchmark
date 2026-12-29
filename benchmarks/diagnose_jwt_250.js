/**
 * Targeted Diagnostic Runner: JWT @ 250 Concurrency
 * 
 * Objective:
 *   Investigate the exact root cause of socket dropouts (err.code, err.message)
 *   and correlate them with real-time OS TCP socket states and server event-loop delay.
 * 
 * Configuration: Identical to publication benchmark
 *   - Target: http://127.0.0.1:3001/auth/jwt
 *   - Concurrency: 250 connections
 *   - Warmup: 15s (discarded)
 *   - Measurement: 30s
 *   - Cooldown: Min 5s + Active OS TCP socket drain
 * 
 * Telemetry:
 *   1. Intercepts Autocannon 'reqError' events (code, message, name, timestamp).
 *   2. Samples OS TCP socket states every 3s during active 30s measurement:
 *      (ESTABLISHED, TIME_WAIT, CLOSE_WAIT, SYN_SENT, SYN_RECEIVED).
 *   3. Collects server-side /metrics (CPU, RSS, Heap, and eventLoopDelayMs).
 *   4. Runs until errors are observed (completing the full 30s run for full metrics) or up to max 10 runs.
 *   5. Saves machine-readable report to data/processed/diagnostics/jwt_250_diagnostic_<timestamp>.json.
 */

const autocannon = require('autocannon');
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');
const jwt = require('jsonwebtoken');

const PORT = 3001;
const URL = `http://127.0.0.1:${PORT}`;
const SECRET = 'a_very_secure_256_bit_symmetric_secret_key_for_hmac_sha256_benchmarking';
const CONCURRENCY = 250;
const WARMUP_SEC = 15;
const MEASURE_SEC = 30;
const MIN_COOLDOWN_SEC = 5;
const MAX_DIAGNOSTIC_RUNS = 10;

const jwtToken = jwt.sign(
    { id: 'session_token_500', user: 'publication_test_user' },
    SECRET,
    { algorithm: 'HS256' }
);

function fetchJson(url) {
    return new Promise((resolve) => {
        http.get(url, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve({ statusCode: res.statusCode, body: JSON.parse(data) });
                } catch (e) {
                    resolve({ statusCode: res.statusCode, body: null });
                }
            });
        }).on('error', () => resolve({ statusCode: 0, body: null }));
    });
}

function sampleSocketStates(port = 3001) {
    const counts = {
        ESTABLISHED: 0,
        TIME_WAIT: 0,
        CLOSE_WAIT: 0,
        FIN_WAIT: 0,
        SYN_SENT: 0,
        SYN_RECEIVED: 0,
        OTHER: 0
    };
    try {
        const out = execSync(`cmd.exe /c "netstat -an | findstr :${port}"`, { encoding: 'utf8', timeout: 3000 });
        const lines = out.split('\n');
        for (const line of lines) {
            if (line.includes('LISTENING')) continue;
            if (line.includes('ESTABLISHED')) counts.ESTABLISHED++;
            else if (line.includes('TIME_WAIT')) counts.TIME_WAIT++;
            else if (line.includes('CLOSE_WAIT')) counts.CLOSE_WAIT++;
            else if (line.includes('FIN_WAIT')) counts.FIN_WAIT++;
            else if (line.includes('SYN_SENT')) counts.SYN_SENT++;
            else if (line.includes('SYN_RECEIVED') || line.includes('SYN_RCVD')) counts.SYN_RECEIVED++;
            else if (line.trim().length > 0) counts.OTHER++;
        }
    } catch (e) {
        // findstr exits 1 if no matching lines
    }
    return counts;
}

function checkTcpDrain(port = 3001, timeoutMs = 30000) {
    return new Promise(async (resolve) => {
        const start = Date.now();
        let blockingCount = 0;
        let timeWaitCount = 0;

        while (Date.now() - start < timeoutMs) {
            const counts = sampleSocketStates(port);
            blockingCount = counts.ESTABLISHED + counts.CLOSE_WAIT + counts.FIN_WAIT + counts.SYN_SENT + counts.SYN_RECEIVED;
            timeWaitCount = counts.TIME_WAIT;

            if (blockingCount === 0 && timeWaitCount < 500) {
                return resolve({ drained: true, blockingRemaining: 0, timeWaitRemaining: timeWaitCount, durationMs: Date.now() - start });
            }
            await new Promise(r => setTimeout(r, 500));
        }

        resolve({ drained: false, blockingRemaining: blockingCount, timeWaitRemaining: timeWaitCount, durationMs: Date.now() - start });
    });
}

function runDiagnosticIteration(runIndex) {
    return new Promise(async (resolve, reject) => {
        console.log(`\n================================================================================`);
        console.log(`🔍 DIAGNOSTIC RUN ${runIndex}/${MAX_DIAGNOSTIC_RUNS}: JWT @ ${CONCURRENCY} Connections`);
        console.log(`================================================================================`);

        const headers = { 'Authorization': `Bearer ${jwtToken}` };

        // 1. Warm-up Phase
        process.stdout.write(`⏳ Warm-up (${WARMUP_SEC}s, discarded)... `);
        autocannon({
            url: `${URL}/auth/jwt`,
            connections: CONCURRENCY,
            duration: WARMUP_SEC,
            headers,
            pipelining: 1
        }, async (warmupErr) => {
            if (warmupErr) return reject(warmupErr);
            console.log('✅ Done.');

            // Reset and sample server metrics before measurement starts
            const preMetrics = await fetchJson(`${URL}/metrics`);

            const latencies = [];
            const reqErrors = [];
            const socketTelemetry = [];
            let measurementActive = true;
            const measurementStart = Date.now();

            // Background telemetry sampler during measurement (every 3 seconds)
            const telemetryTimer = setInterval(() => {
                if (!measurementActive) return;
                const elapsedSec = ((Date.now() - measurementStart) / 1000).toFixed(1);
                const sockets = sampleSocketStates(PORT);
                socketTelemetry.push({
                    elapsedSec: parseFloat(elapsedSec),
                    ...sockets
                });
            }, 3000);

            process.stdout.write(`📊 Active Measurement (${MEASURE_SEC}s with real-time error & socket tracking)... `);

            // 2. Active Measurement Phase
            const measureInstance = autocannon({
                url: `${URL}/auth/jwt`,
                connections: CONCURRENCY,
                duration: MEASURE_SEC,
                headers,
                pipelining: 1
            }, async (measureErr, res) => {
                measurementActive = false;
                clearInterval(telemetryTimer);

                if (measureErr) return reject(measureErr);

                // Sample server metrics immediately following measurement
                const postMetrics = await fetchJson(`${URL}/metrics`);

                console.log('✅ Completed.');

                // Calculate exact latency percentiles
                let p50Val = 0, p95Val = 0, p99Val = 0, maxVal = 0;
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

                // Error Code Summary
                const errorCodeTally = {};
                for (const err of reqErrors) {
                    errorCodeTally[err.code] = (errorCodeTally[err.code] || 0) + 1;
                }

                resolve({
                    runIndex,
                    rps: res.requests.average,
                    totalRequests: res.requests.total,
                    meanLatencyMs: res.latency.average,
                    p50LatencyMs: p50Val,
                    p95LatencyMs: p95Val,
                    p99LatencyMs: p99Val,
                    maxLatencyMs: maxVal,
                    autocannonErrorCount: res.errors,
                    autocannonTimeoutCount: res.timeouts,
                    capturedReqErrorsCount: reqErrors.length,
                    errorCodeTally,
                    reqErrorsSample: reqErrors.slice(0, 50), // First 50 error details
                    socketTelemetry,
                    serverMetrics: postMetrics.body,
                    timestamp: new Date().toISOString()
                });
            });

            // Capture raw high-resolution latency
            measureInstance.on('response', (client, statusCode, resBytes, responseTime) => {
                latencies.push(responseTime);
            });

            // Capture low-level request errors
            measureInstance.on('reqError', (err) => {
                const elapsedMs = Date.now() - measurementStart;
                reqErrors.push({
                    elapsedMs,
                    code: err.code || 'NO_CODE',
                    name: err.name,
                    message: err.message
                });
            });
        });
    });
}

async function main() {
    console.log('================================================================================');
    console.log('TARGETED DIAGNOSTIC: ROOT-CAUSE INVESTIGATION FOR JWT @ 250 CONCURRENCY');
    console.log('================================================================================');
    console.log(`Target URL         : ${URL}/auth/jwt`);
    console.log(`Concurrency        : ${CONCURRENCY}`);
    console.log(`Warm-up Period     : ${WARMUP_SEC}s (discarded)`);
    console.log(`Measurement Period : ${MEASURE_SEC}s`);
    console.log(`Cooldown Policy    : Min ${MIN_COOLDOWN_SEC}s + Active OS Socket Drain`);
    console.log('================================================================================\n');

    // Health check
    process.stdout.write('🔍 Verifying server health and /metrics instrumentation... ');
    const health = await fetchJson(`${URL}/metrics`);
    if (health.statusCode !== 200 || !health.body || !health.body.eventLoopDelayMs) {
        console.error('\n❌ Server is NOT responding properly with event-loop instrumentation on port 3001.');
        console.error('   Please run: node benchmarks/server.js in a separate terminal first!');
        process.exit(1);
    }
    console.log('✅ PASS (Server active and eventLoopDelayMs instrumented)\n');

    const diagDir = path.join(__dirname, '..', 'data', 'processed', 'diagnostics');
    if (!fs.existsSync(diagDir)) {
        fs.mkdirSync(diagDir, { recursive: true });
    }

    let reproduced = false;
    let reproducedData = null;

    for (let run = 1; run <= MAX_DIAGNOSTIC_RUNS; run++) {
        const result = await runDiagnosticIteration(run);

        console.log(`\n📋 Run ${run} Summary:`);
        console.log(`   RPS             : ${result.rps.toFixed(0)}`);
        console.log(`   Total Requests  : ${result.totalRequests}`);
        console.log(`   Mean Latency    : ${result.meanLatencyMs.toFixed(2)} ms`);
        console.log(`   p95 Latency     : ${result.p95LatencyMs.toFixed(2)} ms`);
        console.log(`   p99 Latency     : ${result.p99LatencyMs.toFixed(2)} ms`);
        console.log(`   Max Latency     : ${result.maxLatencyMs.toFixed(2)} ms`);
        console.log(`   Errors (Autocannon) : ${result.autocannonErrorCount}`);
        console.log(`   Errors (reqError)   : ${result.capturedReqErrorsCount}`);
        console.log(`   Error Breakdown :`, result.errorCodeTally);

        if (result.serverMetrics) {
            console.log(`   Server CPU      : ${result.serverMetrics.cpu}%`);
            console.log(`   Server RSS      : ${result.serverMetrics.rss} MB`);
            console.log(`   Event Loop Lag  : Mean=${result.serverMetrics.eventLoopDelayMs.mean}ms, p99=${result.serverMetrics.eventLoopDelayMs.p99}ms, Max=${result.serverMetrics.eventLoopDelayMs.max}ms`);
        }

        if (result.socketTelemetry && result.socketTelemetry.length > 0) {
            console.log(`   Socket Telemetry Samples (during test):`);
            result.socketTelemetry.forEach(s => {
                console.log(`     [+${s.elapsedSec}s] ESTABLISHED: ${s.ESTABLISHED} | TIME_WAIT: ${s.TIME_WAIT} | CLOSE_WAIT: ${s.CLOSE_WAIT} | SYN_SENT: ${s.SYN_SENT} | SYN_RCVD: ${s.SYN_RECEIVED}`);
            });
        }

        // Check if error was reproduced
        if (result.autocannonErrorCount > 0 || result.capturedReqErrorsCount > 0) {
            console.log(`\n🎯 PHENOMENON REPRODUCED ON RUN ${run}!`);
            console.log(`   Stopping further runs to preserve complete state for forensic analysis.`);
            reproduced = true;
            reproducedData = result;
            break;
        } else {
            console.log(`   ✅ Run ${run} was completely clean (0 errors).`);
        }

        // Cooldown between runs
        if (run < MAX_DIAGNOSTIC_RUNS) {
            process.stdout.write(`\n⏳ Cooling down (${MIN_COOLDOWN_SEC}s) & verifying TCP socket drain... `);
            await new Promise(r => setTimeout(r, MIN_COOLDOWN_SEC * 1000));
            const drain = await checkTcpDrain(PORT, 30000);
            if (!drain.drained) {
                console.error(`\n🚨 Warning: Socket drain timeout after run ${run}.`);
            } else {
                console.log(`✅ Clean (${drain.blockingRemaining} active, ${drain.timeWaitRemaining} TIME_WAIT)`);
            }
        }
    }

    const timestampStr = new Date().toISOString().replace(/[:.]/g, '-');
    const outJsonPath = path.join(diagDir, `jwt_250_diagnostic_${timestampStr}.json`);
    const finalReport = {
        reproduced,
        runsConducted: reproducedData ? reproducedData.runIndex : MAX_DIAGNOSTIC_RUNS,
        diagnosticResult: reproducedData,
        environment: {
            nodeVersion: process.version,
            platform: `${os.platform()} ${os.release()} (${os.arch()})`,
            cpu: os.cpus()[0].model.trim()
        }
    };

    fs.writeFileSync(outJsonPath, JSON.stringify(finalReport, null, 2));
    console.log(`\n================================================================================`);
    console.log(`📁 Machine-readable diagnostic report saved to:`);
    console.log(`   ${outJsonPath}`);
    console.log(`================================================================================\n`);
}

main();
