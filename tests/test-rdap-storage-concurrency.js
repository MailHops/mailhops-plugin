"use strict";

const assert = require("node:assert/strict");

const {
    PersistentStorage
} = require("../js/rdap-storage.js");

const sleep = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

const key = "rdap:example.com";

let passed = 0;

function createStorage() {

    const disk = new Map();

    const area = {

        async get(key) {

            const value = disk.has(key)
                ? structuredClone(disk.get(key))
                : null;

            await sleep(20);

            return value === null
                ? {} : { [key]: value };
        },

        async set(values) {

            for (const [key, value] of Object.entries(values)) {

                await sleep(value.delay ?? 0);

                disk.set(key, structuredClone(value));
            }
        },

        async remove(key) {

            await sleep(10);

            disk.delete(key);
        }
    };

    return {
        disk,
        area,
        storage: new PersistentStorage(area)
    };
}

async function test(name, fn) {

    await fn();

    passed++;

    console.log("PASS:", name);
}

async function main() {

    await test("Concurrent writes preserve invocation order",
        async () => {

        const { storage, disk, area } = createStorage();

        await Promise.all([
            storage.set(key, { version: 1, delay: 50 }),
            storage.set(key, { version: 2, delay: 0 })
        ]);

        assert.equal(disk.get(key).version, 2);

        assert.equal(
            (await storage.get(key)).version, 2
        );

        const restarted = new PersistentStorage(area);

        assert.equal(
            (await restarted.get(key)).version, 2
        );
    });

    await test("Read waits for pending write", async () => {

        const { storage } = createStorage();

        const writing = storage.set(
            key, { version: 2, delay: 30 }
        );

        const reading = storage.get(key);

        const result = await reading;

        await writing;

        assert.equal(result.version, 2);
    });

    await test("Remove after pending write", async () => {

        const { storage, disk } = createStorage();

        await Promise.all([
            storage.set(key, { version: 1, delay: 40 }),
            storage.remove(key)
        ]);

        assert.equal(disk.has(key), false);
        assert.equal(await storage.get(key), null);
    });

    await test("Write after pending removal", async () => {

        const { storage, disk } = createStorage();

        await storage.set(key, { version: 1 });

        await Promise.all([
            storage.remove(key),
            storage.set(key, { version: 2 })
        ]);

        assert.equal(disk.get(key).version, 2);
        assert.equal((await storage.get(key)).version, 2);
    });

    await test("Pending disk read cannot restore old value",
        async () => {

        const { storage, disk } = createStorage();

        disk.set(key, { version: 1 });

        await Promise.all([
            storage.get(key),
            storage.set(key, { version: 2 })
        ]);

        assert.equal(disk.get(key).version, 2);
        assert.equal((await storage.get(key)).version, 2);
    });

    await test("Pending disk read cannot resurrect removed entry",
        async () => {

        const { storage, disk } = createStorage();

        disk.set(key, { version: 1 });

        await Promise.all([
            storage.get(key),
            storage.remove(key)
        ]);

        assert.equal(disk.has(key), false);
        assert.equal(await storage.get(key), null);
    });

    await test("Independent domains remain concurrent",
        async () => {

        let release;
        let started;

        const gate = new Promise(resolve => {
            release = resolve;
        });

        const entered = new Promise(resolve => {
            started = resolve;
        });

        const { area } = createStorage();

        const storage = new PersistentStorage({

            ...area,

            async set(values) {

                if ("rdap:a.com" in values) {
                    started();
                    await gate;
                }

                await area.set(values);
            }
        });

        const first = storage.set(
            "rdap:a.com", { version: 1 }
        );

        await entered;

        try {

            await storage.set(
                "rdap:b.com", { version: 2 }
            );

            assert.equal(
                (await storage.get("rdap:b.com")).version,
                2
            );

            assert.equal(
                storage.statistics().pendingMutations, 1
            );

        } finally {

            release();

            await first;
        }
    });

    await test("Mutation queue released after removal failure",
        async () => {

        const { area } = createStorage();

        const storage = new PersistentStorage({

            ...area,

            async remove() {
                throw new Error("Simulated failure");
            }
        });

        await storage.set(key, { version: 1 });

        await assert.rejects(storage.remove(key));

        await storage.set(key, { version: 2 });

        assert.equal((await storage.get(key)).version, 2);

        assert.equal(
            storage.statistics().pendingMutations, 0
        );
    });

    await test("100 concurrent writes to the same domain",
        async () => {

        const { storage, disk } = createStorage();

        await Promise.all(
            Array.from({ length: 100 }, (_, i) =>
                storage.set(key, {
                    version: i,
                    delay: i % 3
                })
            )
        );

        assert.equal(disk.get(key).version, 99);
        assert.equal((await storage.get(key)).version, 99);

        assert.equal(
            storage.statistics().pendingMutations, 0
        );
    });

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
