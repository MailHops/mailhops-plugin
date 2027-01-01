"use strict";

const fs = require("node:fs");
const assert = require("node:assert/strict");

const { Service } = require("../js/rdap-service.js");

const DAY = 86400000;

let now = Date.parse("2026-12-28T09:00:00Z");
let requests = 0;
let passed = 0;
let gate = null;

const service = new Service({

    pslText: fs.readFileSync(
        "data/public_suffix_list.dat", "utf8"
    ),

    ianaData: JSON.parse(
        fs.readFileSync("data/iana-dns.json", "utf8")
    ),

    clock: () => now,

    lookupFn: async domain => {

        requests++;

        if (gate)
            await gate;

        return {
            domain,
            registryStatus: "ok",
            registrarStatus: "not_required",
            registrarError: null,
            complete: true,

            info: {
                domain,
                created: "2000-01-01T00:00:00Z",
                changed: null,
                transferred: null,
                expires: null,
                registrar: "Test Registrar",
                registrarURL: null,

                owner: {
                    name: "Example Organization",
                    status: "identified",
                    privacyService: null
                },

                country: "FR",
                nameservers: [],
                statuses: []
            }
        };
    }
});

async function test(name, fn) {

    await fn();

    passed++;

    console.log("PASS:", name);
}

async function main() {

    await test("Unknown domain without network", async () => {

        const result = await service.peek("example.com");

        assert.equal(result.status, "pending");
        assert.equal(result.risk.level, "gray");
        assert.equal(requests, 0);
    });

    await test("Initial RDAP lookup", async () => {

        const result = await service.analyze("example.com");

        assert.equal(result.status, "ok");
        assert.equal(result.risk.level, "green");
        assert.equal(result.stale, false);
        assert.equal(requests, 1);
    });

    await test("Immediate cached result", async () => {

        const result = await service.peek("example.com");

        assert.equal(result.status, "ok");
        assert.equal(result.source, "cache");
        assert.equal(result.stale, false);
        assert.equal(requests, 1);
    });

    await test("Subdomain shares cached result", async () => {

        const result = await service.peek(
            "mail.example.com"
        );

        assert.equal(
            result.resolution.rdapDomain,
            "example.com"
        );

        assert.equal(result.status, "ok");
        assert.equal(requests, 1);
    });

    await test("Expired result available without network",
        async () => {

        now += 8 * DAY;

        const result = await service.peek("example.com");

        assert.equal(result.status, "ok");
        assert.equal(result.stale, true);
        assert.equal(requests, 1);
    });

    await test("Cache readable during pending refresh",
        async () => {

        let release;

        gate = new Promise(resolve => {
            release = resolve;
        });

        const refresh = service.analyze("example.com");

        try {

            const result = await service.peek(
                "example.com"
            );

            assert.equal(result.stale, true);
            assert.equal(result.source, "cache");

            assert.equal(
                result.info.owner.name,
                "Example Organization"
            );

        } finally {

            release();
        }

        const updated = await refresh;

        gate = null;

        assert.equal(updated.stale, false);
        assert.equal(requests, 2);
    });

    await test("Refreshed result available immediately",
        async () => {

        const result = await service.peek("example.com");

        assert.equal(result.stale, false);
        assert.equal(result.source, "cache");
        assert.equal(requests, 2);
    });

    await test("Invalid domain without network", async () => {

        const result = await service.peek("localhost");

        assert.equal(result.status, "unresolved");
        assert.equal(requests, 2);
    });

    console.log("\n=== CACHE PERFORMANCE ===");

    const times = [];

    for (let i = 0; i < 1000; i++) {

        const start = performance.now();

        await service.peek("example.com");

        times.push(performance.now() - start);
    }

    times.sort((a, b) => a - b);

    const mean =
        times.reduce((a, b) => a + b, 0) /
        times.length;

    console.log("Mean ms:", mean.toFixed(3));
    console.log("P95 ms :", times[949].toFixed(3));

    assert.equal(requests, 2);

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, 0 failed`);
    console.log("Simulated RDAP requests:", requests);
    console.log("Real HTTPS requests: 0");
}

const watchdog = setTimeout(() => {
    console.error("FAIL: test timeout");
    process.exit(1);
}, 10000);

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(() => {
    clearTimeout(watchdog);
});
