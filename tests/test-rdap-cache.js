"use strict";

const assert = require("node:assert/strict");

const {
    TTL,
    Cache,
    MemoryStorage,
    detectChanges
} = require("../js/rdap-cache.js");

const DAY = 86400000;

const START = Date.parse("2026-12-28T09:00:00Z");

let passed = 0;
let failed = 0;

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

function environment() {

    let now = START;

    const storage = new MemoryStorage();

    const cache = new Cache(storage, {
        clock: () => now
    });

    return {
        cache,
        storage,
        advance: ms => { now += ms; }
    };
}

function result(overrides = {}) {

    return {
        domain: "example.com",
        complete: true,
        registrarStatus: "ok",
        registrarError: null,

        info: {
            domain: "example.com",
            owner: {
                name: "Example Company",
                status: "identified",
                privacyService: null
            },
            created: "1998-01-01T00:00:00Z",
            changed: "2020-01-01T00:00:00Z",
            transferred: null,
            registrar: "Registrar A",
            nameservers: [
                "ns1.example.com",
                "ns2.example.com"
            ],
            statuses: [],
            ...overrides
        }
    };
}

async function main() {

    console.log("=== RDAP CACHE TESTS ===");

    await test("Empty cache", async () => {
        const { cache } = environment();

        assert.equal(
            await cache.get("example.com"), null
        );
    });

    await test("First lookup uses network", async () => {
        const { cache } = environment();

        const r = await cache.lookup(
            "example.com", async () => result()
        );

        assert.equal(r.source, "network");
        assert.equal(r.firstSeen, START);
        assert.equal(r.lastChecked, START);
    });

    await test("Second lookup uses cache", async () => {
        const { cache } = environment();

        let calls = 0;

        const lookup = async () => {
            calls++;
            return result();
        };

        await cache.lookup("example.com", lookup);

        const r = await cache.lookup(
            "example.com", lookup
        );

        assert.equal(r.source, "cache");
        assert.equal(calls, 1);
    });

    await test("Normal TTL is seven days", async () => {
        const { cache } = environment();

        const r = await cache.save(
            "example.com", result()
        );

        assert.equal(r.expiresAt, START + 7 * DAY);
    });

    await test("Expired entry is refreshed", async () => {
        const { cache, advance } = environment();

        await cache.save("example.com", result());

        advance(8 * DAY);

        const r = await cache.lookup(
            "example.com", async () => result()
        );

        assert.equal(r.source, "network");
        assert.equal(r.firstSeen, START);
        assert.equal(r.lastChecked, START + 8 * DAY);
    });

    await test("Recent domain TTL is one day", async () => {
        const { cache } = environment();

        const r = await cache.save(
            "example.com",
            result({
                created: "2026-12-25T00:00:00Z"
            })
        );

        assert.equal(r.expiresAt, START + DAY);
    });

    await test("Hidden owner TTL is one day", async () => {
        const { cache } = environment();

        const r = await cache.save(
            "example.com",
            result({
                owner: { name: null, status: "hidden" }
            })
        );

        assert.equal(r.expiresAt, START + DAY);
    });

    await test("Owner change is recorded", async () => {
        const { cache, advance } = environment();

        await cache.save("example.com", result());

        advance(8 * DAY);

        const r = await cache.save(
            "example.com",
            result({
                owner: {
                    name: "New Company",
                    status: "identified"
                }
            })
        );

        assert.equal(r.history.length, 1);
        assert.equal(r.history[0].field, "owner");
        assert.equal(r.history[0].level, "red");
    });

    await test("Registrar change is orange", async () => {
        const changes = detectChanges(
            result().info,
            result({ registrar: "Registrar B" }).info
        );

        assert.equal(changes.length, 1);
        assert.equal(changes[0].level, "orange");
    });

    await test("DNS change is yellow", async () => {
        const changes = detectChanges(
            result().info,
            result({
                nameservers: ["ns1.other.com"]
            }).info
        );

        assert.equal(changes.length, 1);
        assert.equal(changes[0].level, "yellow");
    });

    await test("DNS ordering is ignored", async () => {
        const changes = detectChanges(
            result().info,
            result({
                nameservers: [
                    "ns2.example.com",
                    "ns1.example.com"
                ]
            }).info
        );

        assert.equal(changes.length, 0);
    });

    await test("Owner capitalization is ignored", async () => {
        const changes = detectChanges(
            result().info,
            result({
                owner: {
                    name: "EXAMPLE COMPANY",
                    status: "identified"
                }
            }).info
        );

        assert.equal(changes.length, 0);
    });

    await test("Creation date change is red", async () => {
        const changes = detectChanges(
            result().info,
            result({
                created: "2026-12-25T00:00:00Z"
            }).info
        );

        assert.equal(changes[0].level, "red");
        assert.equal(changes[0].field, "created");
    });

    await test("Network error TTL", async () => {
        const { cache } = environment();

        const r = await cache.saveError(
            "example.com",
            { code: "TIMEOUT", message: "Timeout" }
        );

        assert.equal(r.expiresAt, START + TTL.error);
    });

    await test("HTTP 429 TTL", async () => {
        const { cache } = environment();

        const r = await cache.saveError(
            "example.com",
            { code: "RATE_LIMIT", message: "HTTP 429" }
        );

        assert.equal(r.expiresAt, START + TTL.rateLimit);
    });

    await test("HTTP 404 TTL", async () => {
        const { cache } = environment();

        const r = await cache.saveError(
            "example.com",
            { code: "NOT_FOUND", message: "HTTP 404" }
        );

        assert.equal(r.expiresAt, START + TTL.notFound);
    });

    await test("Incomplete result preserves baseline", async () => {
        const { cache } = environment();

        await cache.save("example.com", result());

        const r = await cache.save("example.com", {
            ...result({
                owner: { name: null, status: "unknown" }
            }),
            complete: false
        });

        assert.equal(r.history.length, 0);

        assert.equal(
            r.lastComplete.info.owner.name,
            "Example Company"
        );
    });

    await test("Error preserves last complete result", async () => {
        const { cache } = environment();

        await cache.save("example.com", result());

        const r = await cache.saveError(
            "example.com",
            { code: "TIMEOUT", message: "Timeout" }
        );

        assert.equal(r.result, null);
        assert.equal(r.lastComplete.info.owner.name,
                     "Example Company");
        assert.equal(r.lastChecked, START);
    });

    await test("Concurrent requests are deduplicated", async () => {
        const { cache } = environment();

        let calls = 0;

        const lookup = async () => {
            calls++;
            await new Promise(r => setTimeout(r, 20));
            return result();
        };

        await Promise.all([
            cache.lookup("example.com", lookup),
            cache.lookup("EXAMPLE.COM", lookup),
            cache.lookup("example.com", lookup)
        ]);

        assert.equal(calls, 1);
    });

    await test("Cache removal", async () => {
        const { cache } = environment();

        await cache.save("example.com", result());
        await cache.remove("example.com");

        assert.equal(await cache.get("example.com"), null);
    });

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, ${failed} failed`);

    process.exitCode = failed ? 1 : 0;
}

main().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
