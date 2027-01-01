"use strict";

const assert = require("node:assert/strict");

const {
    request,
    DEFAULT_TIMEOUT_MS
} = require("../js/rdap-client.js");

const {
    Scheduler
} = require("../js/rdap-scheduler.js");

const A = "https://rdap-a.example.com/domain/a.com";
const B = "https://rdap-a.example.com/domain/b.com";
const C = "https://rdap-c.example.com/domain/c.com";

let passed = 0;

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function main() {

    console.log("=== RDAP NETWORK INTEGRATION ===");

    await test("Default timeout is 5 seconds", async () => {
        assert.equal(DEFAULT_TIMEOUT_MS, 5000);
    });

    await test("Shared default scheduler", async () => {

        let calls = 0;

        await assert.rejects(
            request(A, {
                fetchFn: async () => {
                    calls++;
                    return new Response("", {
                        status: 429,
                        headers: {
                            "Retry-After": "120"
                        }
                    });
                }
            }),
            { code: "RATE_LIMIT" }
        );

        await assert.rejects(
            request(B, {
                fetchFn: async () => {
                    calls++;
                    return new Response("{}");
                }
            }),
            { code: "RATE_LIMIT" }
        );

        assert.equal(calls, 1);
    });

    await test("429 blocks host, not other hosts", async () => {

        let now = 1000000;
        let calls = 0;

        const scheduler = new Scheduler({
            clock: () => now
        });

        const options = {
            scheduler,

            fetchFn: async url => {

                calls++;

                if (url === A)
                    return new Response("", {
                        status: 429,
                        headers: {
                            "Retry-After": "120"
                        }
                    });

                return new Response('{"ok":true}');
            }
        };

        await assert.rejects(
            request(A, options),
            { code: "RATE_LIMIT" }
        );

        await assert.rejects(
            request(B, options),
            {
                code: "RATE_LIMIT",
                retryAfterMs: 120000
            }
        );

        assert.equal(calls, 1);

        assert.equal(
            (await request(C, options)).ok,
            true
        );

        assert.equal(calls, 2);

        now += 120000;

        assert.equal(
            (await request(B, options)).ok,
            true
        );

        assert.equal(calls, 3);

        console.log("Actual simulated requests:", calls);
        console.log("Blocked requests sent: 0");
    });

    await test("Timeout releases scheduler slot", async () => {

        const scheduler = new Scheduler();

        await assert.rejects(
            request(A, {

                scheduler,
                timeout: 20,

                fetchFn: async (url, options) =>
                    new Promise((resolve, reject) => {

                        options.signal.addEventListener(
                            "abort",
                            () => reject(
                                new Error("Aborted")
                            ),
                            { once: true }
                        );
                    })
            }),
            { code: "TIMEOUT" }
        );

        assert.equal(
            scheduler.statistics().active, 0
        );

        const result = await request(A, {
            scheduler,
            fetchFn: async () =>
                new Response('{"ok":true}')
        });

        assert.equal(result.ok, true);
    });

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, 0 failed`);
    console.log("Real HTTPS requests: 0");
}

main().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
