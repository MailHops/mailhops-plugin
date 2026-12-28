"use strict";

const assert = require("node:assert/strict");

const {
    PersistentStorage
} = require("../js/rdap-storage.js");

const {
    plan
} = require("../js/rdap-retention.js");

const DAY = 86400000;
const now = Date.parse("2026-12-28T09:00:00Z");
const key = "rdap:example.com";

let passed = 0;

function setup() {

    const old = {
        domain: "example.com",
        lastAttempt: now - 100 * DAY,
        lastAccess: now - 100 * DAY,
        history: []
    };

    const disk = new Map([
        [key, structuredClone(old)],
        ["theme", "dark"],
        ["messages", { original: true }]
    ]);

    const area = {

        async get(key) {

            return disk.has(key)
                ? { [key]: structuredClone(disk.get(key)) }
                : {};
        },

        async set(values) {

            for (const [key, value] of Object.entries(values))
                disk.set(key, structuredClone(value));
        },

        async remove(key) {

            disk.delete(key);
        }
    };

    return {
        old,
        disk,
        area,
        storage: new PersistentStorage(area, {
            clock: () => now
        })
    };
}

async function test(name, fn) {

    await fn();

    passed++;

    console.log("PASS:", name);
}

async function main() {

    await test("Unchanged entry removed", async () => {

        const { storage, disk, old } = setup();

        assert.equal(
            await storage.removeIfUnchanged(key, old),
            true
        );

        assert.equal(disk.has(key), false);
    });

    await test("Missing entry ignored", async () => {

        const { storage, disk, old } = setup();

        disk.delete(key);

        assert.equal(
            await storage.removeIfUnchanged(key, old),
            false
        );
    });

    await test("Recently accessed entry preserved",
        async () => {

        const { storage, disk, old } = setup();

        await storage.get(key);

        await Promise.all([
            ...storage.mutations.values()
        ]);

        assert.equal(
            await storage.removeIfUnchanged(key, old),
            false
        );

        assert.equal(disk.get(key).lastAccess, now);
    });

    await test("Refreshed RDAP entry preserved", async () => {

        const { storage, disk, old } = setup();

        await storage.set(key, {
            ...old,
            lastAttempt: now,
            history: [{ field: "owner" }]
        });

        assert.equal(
            await storage.removeIfUnchanged(key, old),
            false
        );

        assert.equal(disk.get(key).history.length, 1);
    });

    await test("Protected domain preserved", async () => {

        const { storage, disk, old } = setup();

        assert.equal(
            await storage.removeIfUnchanged(
                key, old, () => true
            ),
            false
        );

        assert.equal(disk.has(key), true);
    });

    await test("Pending mutation prevents removal",
        async () => {

        const { storage, disk, old } = setup();

        const writing = storage.set(key, {
            ...old,
            lastAttempt: now
        });

        assert.equal(
            await storage.removeIfUnchanged(key, old),
            false
        );

        await writing;

        assert.equal(disk.has(key), true);
    });

    await test("Protection rechecked before deletion",
        async () => {

        const { area, disk, old } = setup();

        let active = false;

        const storage = new PersistentStorage({

            ...area,

            async get(key) {

                active = true;

                return area.get(key);
            }
        });

        assert.equal(
            await storage.removeIfUnchanged(
                key, old, () => active
            ),
            false
        );

        assert.equal(disk.has(key), true);
    });

    await test("Original MailHops data protected",
        async () => {

        const { storage, disk, old } = setup();

        await assert.rejects(
            storage.removeIfUnchanged("messages", old)
        );

        await assert.rejects(
            storage.removeIfUnchanged("theme", old)
        );

        assert.deepEqual(
            disk.get("messages"),
            { original: true }
        );

        assert.equal(disk.get("theme"), "dark");
    });

    await test("Removal failure releases mutation queue",
        async () => {

        const { area, old } = setup();

        const storage = new PersistentStorage({

            ...area,

            async remove() {

                throw new Error("Simulated failure");
            }
        });

        await assert.rejects(
            storage.removeIfUnchanged(key, old)
        );

        assert.equal(
            storage.statistics().pendingMutations, 0
        );

        await storage.set(key, {
            ...old,
            lastAttempt: now
        });

        assert.equal(
            (await storage.get(key)).lastAttempt,
            now
        );
    });

    await test("Retention planner and storage integration",
        async () => {

        const { storage, disk } = setup();

        const result = plan(
            Object.fromEntries(disk),
            { now }
        );

        assert.equal(result.remove.length, 1);

        const candidate = result.remove[0];

        assert.equal(candidate.key, key);
        assert.equal(candidate.reason, "expired");

        assert.equal(
            await storage.removeIfUnchanged(
                candidate.key,
                candidate
            ),
            true
        );

        assert.equal(disk.has(key), false);
        assert.equal(disk.get("theme"), "dark");

        assert.deepEqual(
            disk.get("messages"),
            { original: true }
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
