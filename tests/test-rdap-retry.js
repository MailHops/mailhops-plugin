"use strict";

const assert = require("node:assert/strict");

const {
    parseRetryAfter,
    request: realRequest
} = require("../js/rdap-client.js");

const {
    Scheduler
} = require("../js/rdap-scheduler.js");

function request(url, options = {}) {
    return realRequest(url, {
        ...options,
        scheduler: new Scheduler()
    });
}

const NOW = Date.parse("2026-12-28T10:00:00Z");

const URL =
    "https://rdap.example.com/domain/example.com";

let passed = 0;

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

async function main() {

    console.log("=== RDAP RETRY-AFTER TESTS ===");

    const cases = [
        ["60 seconds", "60", 60000],
        ["1 hour", "3600", 3600000],
        ["Zero seconds", "0", 0],
        ["Whitespace", " 120 ", 120000],
        ["Future HTTP date",
            "Mon, 28 Dec 2026 10:05:00 GMT", 300000],
        ["Past HTTP date",
            "Mon, 28 Dec 2026 09:00:00 GMT", 0],
        ["Missing header", null, null],
        ["Empty header", "", null],
        ["Invalid text", "invalid", null],
        ["Negative seconds", "-60", null],
        ["Fractional seconds", "1.5", null],
        ["Excessive integer",
            "999999999999999999999", null]
    ];

    for (const [name, value, expected] of cases) {

        await test(name, async () => {
            assert.equal(
                parseRetryAfter(value, NOW),
                expected
            );
        });
    }

    await test("HTTP 429 with Retry-After", async () => {

        await assert.rejects(
            request(URL, {
                fetchFn: async () => new Response(
                    "",
                    {
                        status: 429,
                        headers: {
                            "Retry-After": "120"
                        }
                    }
                )
            }),
            {
                code: "RATE_LIMIT",
                status: 429,
                retryAfterMs: 120000
            }
        );
    });

    await test("HTTP 429 without Retry-After", async () => {

        await assert.rejects(
            request(URL, {
                fetchFn: async () => new Response(
                    "", { status: 429 }
                )
            }),
            {
                code: "RATE_LIMIT",
                retryAfterMs: null
            }
        );
    });

    await test("HTTP 503 with Retry-After", async () => {

        await assert.rejects(
            request(URL, {
                fetchFn: async () => new Response(
                    "",
                    {
                        status: 503,
                        headers: {
                            "Retry-After": "300"
                        }
                    }
                )
            }),
            {
                code: "SERVER_ERROR",
                status: 503,
                retryAfterMs: 300000
            }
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
