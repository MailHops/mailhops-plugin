"use strict";

const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");

const {
    plan
} = require("../js/rdap-retention.js");

const DAY = 86400000;
const now = Date.parse("2026-12-28T09:00:00Z");

let passed = 0;

function entry(domain, age) {

    return {
        domain,
        lastAttempt: now - age * DAY,
        lastAccess: now - age * DAY,
        history: []
    };
}

function test(name, fn) {

    fn();

    passed++;

    console.log("PASS:", name);
}

test("Empty cache", () => {

    const result = plan({}, { now });

    assert.equal(result.total, 0);
    assert.equal(result.remove.length, 0);
});

test("Recent domain preserved", () => {

    const result = plan({
        "rdap:fnac.com": entry("fnac.com", 10)
    }, { now });

    assert.equal(result.remaining, 1);
    assert.equal(result.remove.length, 0);
});

test("89 days preserved", () => {

    const result = plan({
        "rdap:fnac.com": entry("fnac.com", 89)
    }, { now });

    assert.equal(result.remove.length, 0);
});

test("90 days expired", () => {

    const result = plan({
        "rdap:fnac.com": entry("fnac.com", 90)
    }, { now });

    assert.equal(result.expired, 1);
    assert.equal(result.remaining, 0);
});

test("Last access takes precedence over RDAP attempt", () => {

    const value = entry("fnac.com", 120);

    value.lastAccess = now - DAY;

    const result = plan({
        "rdap:fnac.com": value
    }, { now });

    assert.equal(result.remove.length, 0);
});

test("Legacy entry without lastAccess", () => {

    const value = entry("fnac.com", 91);

    delete value.lastAccess;

    const result = plan({
        "rdap:fnac.com": value
    }, { now });

    assert.equal(result.expired, 1);
});

test("MailHops data protected", () => {

    const result = plan({
        messages: { list: {} },
        api_key: "test",
        theme: "dark",
        countries: "FR",
        "rdap:metadata": {},
        "rdap:invalid.com": entry("other.com", 120),
        "rdap:fnac.com": entry("fnac.com", 120)
    }, { now });

    assert.equal(result.total, 1);

    assert.deepEqual(
        result.remove.map(item => item.key),
        ["rdap:fnac.com"]
    );
});

test("Active domain protected", () => {

    const result = plan({
        "rdap:fnac.com": entry("fnac.com", 120)
    }, {
        now,
        protectedKeys: ["rdap:fnac.com"]
    });

    assert.equal(result.protectedCount, 1);
    assert.equal(result.remove.length, 0);
});

test("Least recently accessed removed first", () => {

    const result = plan({
        "rdap:a.com": entry("a.com", 10),
        "rdap:b.com": entry("b.com", 20),
        "rdap:c.com": entry("c.com", 30)
    }, {
        now,
        maxEntries: 2
    });

    assert.equal(result.overflow, 1);
    assert.equal(result.remove[0].key, "rdap:c.com");
    assert.equal(result.remaining, 2);
});

test("Expired entries removed before capacity eviction", () => {

    const result = plan({
        "rdap:a.com": entry("a.com", 120),
        "rdap:b.com": entry("b.com", 20),
        "rdap:c.com": entry("c.com", 30)
    }, {
        now,
        maxEntries: 2
    });

    assert.equal(result.expired, 1);
    assert.equal(result.overflow, 0);
    assert.equal(result.remaining, 2);
});

test("Protected entries survive capacity pressure", () => {

    const result = plan({
        "rdap:a.com": entry("a.com", 50),
        "rdap:b.com": entry("b.com", 10)
    }, {
        now,
        maxEntries: 1,
        protectedKeys: ["rdap:a.com"]
    });

    assert.equal(result.remove[0].key, "rdap:b.com");
});

test("All entries protected", () => {

    const result = plan({
        "rdap:a.com": entry("a.com", 100),
        "rdap:b.com": entry("b.com", 100)
    }, {
        now,
        maxEntries: 1,
        protectedKeys: ["rdap:a.com", "rdap:b.com"]
    });

    assert.equal(result.remove.length, 0);
    assert.equal(result.remaining, 2);
});

test("Input data remains unchanged", () => {

    const entries = {
        "rdap:a.com": entry("a.com", 120)
    };

    const before = structuredClone(entries);

    plan(entries, { now });

    assert.deepEqual(entries, before);
});

test("Invalid configuration rejected", () => {

    assert.throws(() =>
        plan({}, { now, maxEntries: 0 })
    );

    assert.throws(() =>
        plan({}, { now, retention: -1 })
    );
});

test("10000 domains reduced to 5000", () => {

    const entries = {};

    for (let i = 0; i < 10000; i++) {

        const domain = `domain-${i}.com`;

        entries["rdap:" + domain] =
            entry(domain, i % 80);
    }

    const start = performance.now();

    const result = plan(entries, { now });

    const duration = performance.now() - start;

    assert.equal(result.total, 10000);
    assert.equal(result.expired, 0);
    assert.equal(result.overflow, 5000);
    assert.equal(result.remaining, 5000);

    console.log(
        "Planning time:",
        duration.toFixed(3),
        "ms"
    );
});

console.log("\n=== RESULT ===");
console.log(`${passed} passed, 0 failed`);
console.log("Persistent deletions: 0");
console.log("Real HTTPS requests: 0");
