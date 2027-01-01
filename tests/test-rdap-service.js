"use strict";

const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

const { Service } = require("../js/rdap-service.js");

const DIR = path.join(__dirname, "fixtures/rdap");

const NOW = Date.parse("2026-12-28T09:00:00Z");

let requests = 0;
let passed = 0;
let failed = 0;

const service = new Service({

    pslText: fs.readFileSync(
        path.join(__dirname, "../data/public_suffix_list.dat"),
        "utf8"
    ),

    ianaData: JSON.parse(fs.readFileSync(
        path.join(__dirname, "../data/iana-dns.json"),
        "utf8"
    )),

    clock: () => NOW,

    networkOptions: {

        fetchFn: async url => {

            requests++;

            console.log("SIMULATED HTTPS:", url);

            const u = new URL(url);

            const domain = decodeURIComponent(
                u.pathname.split("/").pop()
            ).toLowerCase();

            const registry = [
                "rdap.verisign.com",
                "rdap.nic.fr",
                "pubapi.registry.google"
            ].includes(u.hostname);

            const file = path.join(
                DIR,
                (registry
                    ? "rdap-"
                    : "rdap-registrar-") +
                domain + ".json"
            );

            if (!fs.existsSync(file))
                return {
                    status: 404,
                    text: async () => ""
                };

            return {
                status: 200,
                text: async () =>
                    fs.readFileSync(file, "utf8")
            };
        }
    }
});

async function test(name, fn) {

    try {
        await fn();
        console.log("PASS:", name);
        passed++;
    } catch (e) {
        console.error("FAIL:", name);
        console.error(e);
        failed++;
    }
}

async function main() {

    console.log("=== RDAP SERVICE TESTS ===");

    const cases = [
        ["www.fnac.com", "fnac.com", "green"],
        ["mail.creditmutuel.fr", "creditmutuel.fr", "green"],
        ["www.creditmutuel.com", "creditmutuel.com", "green"],
        ["sunandreams.com", "sunandreams.com", "red"],
        ["www.namivu.app", "namivu.app", "red"]
    ];

    for (const [host, domain, level] of cases) {

        await test(host, async () => {

            const r = await service.analyze(host);

            assert.equal(r.resolution.rdapDomain, domain);
            assert.equal(r.risk.level, level);
            assert.equal(r.status, "ok");

            console.log(JSON.stringify({
                hostname: r.hostname,
                rdapDomain: r.resolution.rdapDomain,
                owner: r.info.owner,
                ageDays: r.risk.ageDays,
                level: r.risk.level,
                reasons: r.risk.reasons,
                source: r.source
            }, null, 2));
        });
    }

    await test("Expected HTTPS request count", async () => {
        assert.equal(requests, 9);
    });

    await test("Subdomains share cache", async () => {

        const r = await service.analyze("namivu.app");

        assert.equal(r.source, "cache");
        assert.equal(requests, 9);
    });

    await test("Unknown suffix", async () => {

        const r = await service.analyze("example.invalid");

        assert.equal(r.status, "unresolved");
        assert.equal(r.risk.level, "gray");
        assert.equal(requests, 9);
    });

    await test("Invalid hostname", async () => {

        const r = await service.analyze(
            "https://www.fnac.com"
        );

        assert.equal(r.status, "unresolved");
        assert.equal(requests, 9);
    });

    await test("Public suffix alone", async () => {

        const r = await service.analyze("co.uk");

        assert.equal(r.status, "unresolved");
        assert.equal(requests, 9);
    });

    console.log("\n=== CACHE PERFORMANCE ===");

    await test("1000 cached lookups without network", async () => {

        const before = requests;

        const durations = [];

        for (let i = 0; i < 1000; i++) {

            const start = performance.now();

            const r = await service.analyze("www.fnac.com");

            durations.push(performance.now() - start);

            assert.equal(r.source, "cache");
            assert.equal(r.risk.level, "green");
        }

        durations.sort((a, b) => a - b);

        const total = durations.reduce(
            (sum, n) => sum + n, 0
        );

        console.log("Lookups       : 1000");
        console.log("Total ms      :", total.toFixed(3));
        console.log("Mean ms       :", (total / 1000).toFixed(3));
        console.log("Median ms     :", durations[500].toFixed(3));
        console.log("P95 ms        :", durations[950].toFixed(3));
        console.log("Maximum ms    :", durations[999].toFixed(3));
        console.log("Extra requests:", requests - before);

        assert.equal(requests, before);
    });

    console.log("\n=== NETWORK SUMMARY ===");
    console.log("Simulated HTTPS requests:", requests);
    console.log("Real HTTPS requests: 0");

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, ${failed} failed`);

    process.exitCode = failed ? 1 : 0;
}

main().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
