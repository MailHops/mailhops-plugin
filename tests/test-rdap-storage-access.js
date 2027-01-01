"use strict";

const assert = require("node:assert/strict");

const {
    PersistentStorage,
    DEFAULT_ACCESS_INTERVAL,
    DEFAULT_RETENTION,
    DEFAULT_MAX_PERSISTENT
} = require("../js/rdap-storage.js");

const DAY = 86400000;
const initial = Date.parse("2026-12-28T09:00:00Z");

let now = initial;
let writes = 0;
let reads = 0;
let passed = 0;

const disk = new Map();

const area = {

    async get(key) {

        reads++;

        return disk.has(key)
            ? { [key]: structuredClone(disk.get(key)) }
            : {};
    },

    async set(values) {

        writes++;

        for (const [key, value] of Object.entries(values))
            disk.set(key, structuredClone(value));
    },

    async remove(key) {
        disk.delete(key);
    }
};

const storage = new PersistentStorage(area, {
    clock: () => now
});

const key = "rdap:example.com";

async function test(name, fn) {

    await fn();

    passed++;

    console.log("PASS:", name);
}

async function flush(instance = storage) {

    while (instance.mutations.size)
        await Promise.all([...instance.mutations.values()]);
}

async function main() {

    await test("Default retention parameters", async () => {

        assert.equal(DEFAULT_ACCESS_INTERVAL, DAY);
        assert.equal(DEFAULT_RETENTION, 90 * DAY);
        assert.equal(DEFAULT_MAX_PERSISTENT, 5000);
    });

    await test("Initial access timestamp", async () => {

        await storage.set(key, {
            domain: "example.com",
            lastAttempt: now,
            lastChecked: now,
            history: []
        });

        assert.equal(disk.get(key).lastAccess, now);
        assert.equal(writes, 1);
    });

    await test("1000 reads without persistent writes", async () => {

        const before = writes;
        const beforeReads = reads;

        for (let i = 0; i < 1000; i++)
            await storage.get(key);

        await flush();

        assert.equal(writes, before);
        assert.equal(reads, beforeReads);
    });

    await test("No write before 24 hours", async () => {

        now += DAY - 1;

        await storage.get(key);
        await flush();

        assert.equal(writes, 1);
    });

    await test("Access timestamp updated after 24 hours",
        async () => {

        now++;

        await storage.get(key);
        await flush();

        assert.equal(writes, 2);
        assert.equal(disk.get(key).lastAccess, now);
    });

    await test("RDAP verification timestamp unchanged",
        async () => {

        const value = await storage.get(key);

        assert.equal(value.lastChecked, initial);
        assert.equal(value.lastAttempt, initial);
        assert.equal(value.lastAccess, now);
    });

    await test("100 concurrent reads cause one access update",
        async () => {

        now += DAY;

        const before = writes;

        await Promise.all(
            Array.from({ length: 100 }, () =>
                storage.get(key)
            )
        );

        await flush();

        assert.equal(writes, before + 1);
        assert.equal(disk.get(key).lastAccess, now);
    });

    await test("Access timestamp survives restart",
        async () => {

        const restarted = new PersistentStorage(area, {
            clock: () => now
        });

        const before = writes;

        const value = await restarted.get(key);

        await flush(restarted);

        assert.equal(value.lastAccess, now);
        assert.equal(writes, before);
    });

    await test("Legacy entry without lastAccess",
        async () => {

        const legacyKey = "rdap:legacy.com";

        disk.set(legacyKey, {
            domain: "legacy.com",
            lastAttempt: now - 2 * DAY,
            lastChecked: now - 2 * DAY
        });

        const before = writes;

        await storage.get(legacyKey);
        await flush();

        assert.equal(writes, before + 1);
        assert.equal(disk.get(legacyKey).lastAccess, now);
    });

    await test("Access update cannot overwrite RDAP refresh",
        async () => {

        now += DAY;

        const reading = storage.get(key);

        const writing = storage.set(key, {
            domain: "example.com",
            lastAttempt: now,
            lastChecked: now,
            result: {
                info: {
                    owner: "New owner"
                }
            },
            history: [
                { field: "owner", observedAt: now }
            ]
        });

        await Promise.all([reading, writing]);
        await flush();

        const result = await storage.get(key);

        assert.equal(result.lastChecked, now);
        assert.equal(result.result.info.owner, "New owner");
        assert.equal(result.history.length, 1);

        assert.deepEqual(result, disk.get(key));
    });

    await test("Access update cannot resurrect deleted entry",
        async () => {

        now += DAY;

        await Promise.all([
            storage.get(key),
            storage.remove(key)
        ]);

        await flush();

        assert.equal(disk.has(key), false);
        assert.equal(await storage.get(key), null);
    });

    console.log("\n=== STATISTICS ===");
    console.log(storage.statistics());

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, 0 failed`);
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
