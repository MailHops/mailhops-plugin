"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const {
    PersistentStorage
} = require("../js/rdap-storage.js");

const {
    Service
} = require("../js/rdap-service.js");

const RDAP = require("../js/rdap.js");

const root = path.join(__dirname, "fixtures", "rdap");

const disk = new Map();

let reads = 0;
let writes = 0;
let requests = 0;
let passed = 0;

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

async function test(name, fn) {

    await fn();

    passed++;

    console.log("PASS:", name);
}

async function main() {

    const storage = new PersistentStorage(area, {
        maxMemory: 3
    });

    const key = "rdap:fnac.com";

    const value = {
        domain: "fnac.com",
        owner: "FNAC DARTY",
        created: "1997-10-29"
    };

    await test("Missing domain", async () => {
        assert.equal(await storage.get(key), null);
    });

    await test("Persistent write", async () => {
        await storage.set(key, value);
        assert.deepEqual(disk.get(key), value);
    });

    await test("Memory hit without disk access", async () => {

        const before = reads;

        assert.deepEqual(await storage.get(key), value);
        assert.equal(reads, before);
    });

    await test("Simulated restart", async () => {

        const restarted = new PersistentStorage(area);

        assert.equal(
            restarted.statistics().memoryEntries, 0
        );

        assert.deepEqual(await restarted.get(key), value);

        assert.equal(
            restarted.statistics().diskHits, 1
        );
    });

    await test("Object isolation", async () => {

        const result = await storage.get(key);

        result.owner = "MODIFIED";

        assert.deepEqual(await storage.get(key), value);
    });

    await test("LRU memory limit", async () => {

        await storage.set("rdap:a.com", { id: 1 });
        await storage.set("rdap:b.com", { id: 2 });
        await storage.get(key);
        await storage.set("rdap:c.com", { id: 3 });

        assert.equal(storage.memory.size, 3);
        assert.equal(storage.memory.has("rdap:a.com"), false);
        assert.equal(storage.memory.has(key), true);
        assert.equal(disk.has("rdap:a.com"), true);
    });

    await test("Reload evicted domain", async () => {

        const before = reads;

        assert.deepEqual(
            await storage.get("rdap:a.com"), { id: 1 }
        );

        assert.equal(reads, before + 1);
    });

    await test("Concurrent disk reads deduplicated", async () => {

        const restarted = new PersistentStorage(area);
        const before = reads;

        const results = await Promise.all(
            Array.from(
                { length: 100 },
                () => restarted.get(key)
            )
        );

        assert.equal(reads, before + 1);

        for (const result of results)
            assert.deepEqual(result, value);
    });

    await test("Persistent removal", async () => {

        await storage.remove(key);

        assert.equal(disk.has(key), false);
        assert.equal(await storage.get(key), null);
    });

    await test("Protect MailHops storage keys", async () => {

        await assert.rejects(storage.remove("messages"));
        await assert.rejects(storage.set("messages", {}));
    });

    await test("Disk write failure keeps memory cache", async () => {

        const degraded = new PersistentStorage({
            ...area,
            async set() {
                throw new Error("Disk unavailable");
            }
        });

        await degraded.set(key, value);

        assert.deepEqual(await degraded.get(key), value);
        assert.equal(degraded.statistics().errors, 1);
    });

    await test("Disk read failure", async () => {

        const degraded = new PersistentStorage({
            ...area,
            async get() {
                throw new Error("Disk unavailable");
            }
        });

        assert.equal(await degraded.get(key), null);
        assert.equal(degraded.statistics().errors, 1);
    });

    // Integrated service tests.

    const now = Date.parse("2026-12-28T09:00:00Z");

    const options = {

        clock: () => now,

        pslText: fs.readFileSync(
            path.join(__dirname, "../data/public_suffix_list.dat"),
            "utf8"
        ),

        ianaData: JSON.parse(
            fs.readFileSync(
                path.join(__dirname, "../data/iana-dns.json"),
                "utf8"
            )
        ),

        lookupFn: async domain => {

            requests++;

            assert.equal(domain, "creditmutuel.fr");

            const info = RDAP.parse(
                JSON.parse(
                    fs.readFileSync(
                        path.join(
                            root,
                            "rdap-creditmutuel.fr.json"
                        ),
                        "utf8"
                    )
                )
            );

            return {
                domain,
                registryStatus: "ok",
                registrarStatus: "not_required",
                registrarError: null,
                complete: true,
                info
            };
        }
    };

    const service = new Service({
        ...options,
        storage: new PersistentStorage(area)
    });

    let original;

    await test("Service persistent write", async () => {

        original = await service.analyze(
            "mail.creditmutuel.fr"
        );

        assert.equal(original.status, "ok");
        assert.equal(original.source, "network");
        assert.equal(original.risk.level, "green");

        assert.equal(requests, 1);
        assert.equal(disk.has("rdap:creditmutuel.fr"), true);
    });

    const restartedStorage = new PersistentStorage(area);

    const restarted = new Service({

        ...options,

        storage: restartedStorage,

        lookupFn: async () => {
            requests++;
            throw new Error("Unexpected network lookup");
        }
    });

    await test("Service restart without network", async () => {

        const result = await restarted.analyze(
            "www.creditmutuel.fr"
        );

        assert.equal(result.source, "cache");
        assert.equal(result.status, "ok");
        assert.equal(result.risk.level, "green");

        assert.deepEqual(result.info, original.info);
        assert.equal(result.lastChecked, original.lastChecked);
        assert.equal(requests, 1);

        assert.equal(
            restartedStorage.statistics().diskHits, 1
        );
    });

    await test("1000 service memory lookups", async () => {

        const before = reads;
        const durations = [];

        for (let i = 0; i < 1000; i++) {

            const start = performance.now();

            const result = await restarted.analyze(
                "mail.creditmutuel.fr"
            );

            durations.push(performance.now() - start);

            assert.equal(result.source, "cache");
            assert.equal(result.risk.level, "green");
        }

        assert.equal(reads, before);
        assert.equal(requests, 1);

        durations.sort((a, b) => a - b);

        const total = durations.reduce((a, b) => a + b, 0);

        console.log("Mean ms   :", (total / 1000).toFixed(3));
        console.log("Median ms :", durations[500].toFixed(3));
        console.log("P95 ms    :", durations[949].toFixed(3));
        console.log("Max ms    :", durations[999].toFixed(3));
        console.log("Disk reads: 0");
    });

    console.log("\n=== STORAGE STATISTICS ===");
    console.log(restartedStorage.statistics());

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, 0 failed`);
    console.log("Simulated RDAP lookups:", requests);
    console.log("Real HTTPS requests: 0");
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
