"use strict";

const assert = require("node:assert/strict");

const {
    Scheduler
} = require("../js/rdap-scheduler.js");

const {
    RDAPError
} = require("../js/rdap-client.js");

const A = "https://rdap-a.example.com/domain/a.com";
const B = "https://rdap-b.example.com/domain/b.com";
const C = "https://rdap-c.example.com/domain/c.com";
const D = "https://rdap-d.example.com/domain/d.com";

const HOUR = 3600000;

let passed = 0;

function deferred() {

    let resolve;
    let reject;

    const promise = new Promise((a, b) => {
        resolve = a;
        reject = b;
    });

    return { promise, resolve, reject };
}

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function main() {

    console.log("=== RDAP SCHEDULER TESTS ===");

    await test("Normal request", async () => {

        const s = new Scheduler();

        assert.equal(
            await s.run(A, async () => 42),
            42
        );

        assert.equal(s.statistics().active, 0);
    });

    await test("Maximum three concurrent requests", async () => {

        const s = new Scheduler();
        const gate = deferred();

        let started = 0;

        const jobs = [A, B, C, D].map(url =>
            s.run(url, async () => {
                started++;
                await gate.promise;
            })
        );

        assert.equal(started, 3);
        assert.equal(s.statistics().active, 3);
        assert.equal(s.statistics().queued, 1);

        gate.resolve();

        await Promise.all(jobs);

        assert.equal(started, 4);
        assert.equal(s.statistics().active, 0);
    });

    await test("One concurrent request per host", async () => {

        const s = new Scheduler();
        const gate = deferred();

        let started = 0;

        const jobs = [A, A, A].map(url =>
            s.run(url, async () => {
                started++;
                await gate.promise;
            })
        );

        assert.equal(started, 1);
        assert.equal(s.statistics().queued, 2);

        gate.resolve();

        await Promise.all(jobs);

        assert.equal(started, 3);
    });

    await test("Other hosts bypass busy host", async () => {

        const s = new Scheduler();
        const gate = deferred();

        const first = s.run(A, () => gate.promise);

        const second = s.run(A, async () => 2);

        assert.equal(
            await s.run(B, async () => 3),
            3
        );

        gate.resolve(1);

        assert.equal(await first, 1);
        assert.equal(await second, 2);
    });

    await test("429 suspends entire host", async () => {

        let now = 1000000;

        const s = new Scheduler({
            clock: () => now
        });

        await assert.rejects(
            s.run(A, async () => {
                throw new RDAPError(
                    "RATE_LIMIT", "HTTP 429",
                    429, 120000
                );
            }),
            { code: "RATE_LIMIT" }
        );

        let calls = 0;

        await assert.rejects(
            s.run(A.replace("a.com", "other.com"),
                async () => { calls++; }),
            {
                code: "RATE_LIMIT",
                retryAfterMs: 120000
            }
        );

        assert.equal(calls, 0);

        now += 119999;

        await assert.rejects(
            s.run(A, async () => { calls++; }),
            { retryAfterMs: 1 }
        );

        now++;

        await s.run(A, async () => { calls++; });

        assert.equal(calls, 1);
    });

    await test("429 without header blocks one hour", async () => {

        const s = new Scheduler({
            clock: () => 1000000
        });

        await assert.rejects(
            s.run(A, async () => {
                throw new RDAPError(
                    "RATE_LIMIT", "HTTP 429", 429
                );
            })
        );

        assert.equal(
            s.statistics().blockedHosts[0].remainingMs,
            HOUR
        );
    });

    await test("503 respects Retry-After", async () => {

        const s = new Scheduler({
            clock: () => 1000000
        });

        await assert.rejects(
            s.run(A, async () => {
                throw new RDAPError(
                    "SERVER_ERROR", "HTTP 503",
                    503, 300000
                );
            })
        );

        assert.equal(
            s.statistics().blockedHosts[0].remainingMs,
            300000
        );
    });

    await test("Blocked host does not block others", async () => {

        const s = new Scheduler();

        await assert.rejects(
            s.run(A, async () => {
                throw new RDAPError(
                    "RATE_LIMIT", "HTTP 429", 429
                );
            })
        );

        assert.equal(
            await s.run(B, async () => "OK"),
            "OK"
        );
    });

    await test("Queued requests rejected after 429", async () => {

        const s = new Scheduler();
        const gate = deferred();

        let calls = 0;

        const first = s.run(A, () => gate.promise);

        const second = s.run(A, async () => {
            calls++;
        });

        const checks = [
            assert.rejects(first, {
                code: "RATE_LIMIT"
            }),
            assert.rejects(second, {
                code: "RATE_LIMIT"
            })
        ];

        gate.reject(new RDAPError(
            "RATE_LIMIT", "HTTP 429", 429
        ));

        await Promise.all(checks);

        assert.equal(calls, 0);
        assert.equal(s.statistics().queued, 0);
        assert.equal(s.statistics().active, 0);
    });

    await test("Queue size bounded", async () => {

        const s = new Scheduler({
            maxConcurrent: 1,
            maxQueue: 2
        });

        const gate = deferred();

        const jobs = [A, B, C].map(url =>
            s.run(url, () => gate.promise)
        );

        await assert.rejects(
            s.run(D, async () => 1),
            { code: "QUEUE_FULL" }
        );

        gate.resolve();

        await Promise.all(jobs);
    });

    await test("Network failure releases slot", async () => {

        const s = new Scheduler();

        await assert.rejects(
            s.run(A, async () => {
                throw new Error("Network failure");
            })
        );

        assert.equal(s.statistics().active, 0);

        assert.equal(
            await s.run(A, async () => 42),
            42
        );
    });

    await test("Reject HTTP URL", async () => {

        const s = new Scheduler();

        await assert.rejects(
            s.run("http://example.com", async () => 1),
            { code: "INVALID_URL" }
        );
    });

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, 0 failed`);
    console.log("Real HTTPS requests: 0");
}

main().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
