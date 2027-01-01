"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RDAP = require("../js/rdap.js");
const RDAPCache = require("../js/rdap-cache.js");
const { Service } = require("../js/rdap-service.js");

const NOW = Date.parse("2026-12-28T12:00:00Z");
const DAY = 86400000;
const DOMAIN = "example.com";

const DATA = path.join(__dirname, "../data");

const pslText = fs.readFileSync(
    path.join(DATA, "public_suffix_list.dat"),
    "utf8"
);

const ianaData = JSON.parse(fs.readFileSync(
    path.join(DATA, "iana-dns.json"),
    "utf8"
));

let passed = 0;
let failed = 0;
let requests = 0;

async function test(name, fn) {
    try {
        await fn();
        passed++;
        console.log("PASS:", name);
    } catch (error) {
        failed++;
        console.error("FAIL:", name);
        console.error(error.message);
    }
}

function rawOwner(name, org = null) {
    const fields = [];

    if (name !== null)
        fields.push(["fn", {}, "text", name]);

    if (org !== null)
        fields.push(["org", {}, "text", org]);

    return {
        objectClassName: "domain",
        ldhName: DOMAIN,
        events: [{
            eventAction: "registration",
            eventDate: "2000-01-01T00:00:00Z"
        }],
        entities: [{
            roles: ["registrant"],
            vcardArray: ["vcard", fields]
        }]
    };
}

function owner(name, status = "identified") {
    return {
        name,
        status,
        privacyService: null
    };
}

function info(value) {
    return {
        domain: DOMAIN,
        created: "2000-01-01T00:00:00Z",
        changed: null,
        transferred: null,
        expires: null,
        registrar: "Test Registrar",
        registrarURL: null,
        owner: value,
        country: null,
        nameservers: [],
        statuses: []
    };
}

function result(value, complete = true) {
    return {
        domain: DOMAIN,
        registryStatus: "ok",
        registrarStatus: complete
            ? "not_required" : "blocked",
        registrarError: null,
        complete,
        info: info(value)
    };
}

function makeService(storage) {
    return new Service({
        pslText,
        ianaData,
        storage,
        clock: () => NOW,
        lookupFn: async () => {
            requests++;
            throw new Error("Unexpected network lookup");
        }
    });
}

async function cachedService(value, complete = true) {
    const storage = new RDAPCache.MemoryStorage();

    const r = result(value, complete);

    await storage.set("rdap:" + DOMAIN, {
        domain: DOMAIN,
        firstSeen: NOW - DAY,
        lastChecked: NOW - DAY,
        lastAttempt: NOW - DAY,
        expiresAt: NOW + DAY,
        result: r,
        error: null,
        lastComplete: complete ? r : null,
        history: []
    });

    return {
        storage,
        service: makeService(storage)
    };
}

function assertRed(risk) {
    assert.equal(risk.level, "red");
    assert.ok(
        risk.reasons.includes("OWNER_NOT_IDENTIFIED")
    );
}

async function main() {

    console.log("=== OWNER PLACEHOLDERS ===");

    for (const name of [
        "Ano Nymous",
        "Anonymous",
        "ANONYMOUS",
        "anonymous",
        "  Ano   Nymous  ",
        "Ano\u00a0Nymous"
    ]) {
        await test("Hidden owner: " + JSON.stringify(name), () => {
            const d = RDAP.parse(rawOwner(name));

            assert.equal(d.owner.status, "hidden");
            assert.equal(d.owner.name, null);
            assertRed(RDAP.assess(d, NOW));
        });
    }

    await test("Empty owner remains hidden", () => {
        const d = RDAP.parse(rawOwner(""));

        assert.equal(d.owner.status, "hidden");
        assertRed(RDAP.assess(d, NOW));
    });

    await test("Explicitly redacted owner", () => {
        const d = RDAP.parse(
            rawOwner("REDACTED FOR PRIVACY")
        );

        assert.equal(d.owner.status, "hidden");
        assertRed(RDAP.assess(d, NOW));
    });

    console.log("\n=== LEGITIMATE OWNERS ===");

    for (const name of [
        "Example Organization",
        "Société Générale",
        "Microsoft Corporation",
        "Anonymous Technologies Ltd"
    ]) {
        await test("Identified owner: " + name, () => {
            const d = RDAP.parse(rawOwner(name));

            assert.equal(d.owner.status, "identified");
            assert.equal(d.owner.name, name);
            assert.equal(RDAP.assess(d, NOW).level, "green");
        });
    }

    await test("Valid organization with anonymous contact", () => {
        const d = RDAP.parse(rawOwner(
            "Ano Nymous", "Example Organization"
        ));

        assert.equal(d.owner.status, "identified");
        assert.equal(d.owner.name, "Example Organization");
    });

    await test("Anonymous organization with valid contact", () => {
        const d = RDAP.parse(rawOwner(
            "Example Person", "Anonymous"
        ));

        assert.equal(d.owner.status, "identified");
        assert.equal(d.owner.name, "Example Person");
    });

    console.log("\n=== LEGACY CACHE CLASSIFICATION ===");

    await test("Legacy anonymous owner assessed as red", () => {
        assertRed(RDAP.assess(
            info(owner("Ano Nymous")), NOW
        ));
    });

    await test("Legacy empty identified owner assessed as red", () => {
        assertRed(RDAP.assess(
            info(owner("")), NOW
        ));
    });

    await test("Legacy anonymous cache: red and hidden", async () => {
        const { service, storage } =
            await cachedService(owner("Ano Nymous"));

        const before = await storage.get("rdap:" + DOMAIN);

        const r = await service.peek(DOMAIN);

        assert.equal(r.source, "cache");
        assert.equal(r.stale, false);
        assertRed(r.risk);
        assert.equal(r.info.owner.status, "hidden");
        assert.equal(r.info.owner.name, null);

        assert.deepEqual(
            await storage.get("rdap:" + DOMAIN),
            before
        );
    });

    await test("Legacy anonymous cache: analyze without network",
        async () => {
            const { service } =
                await cachedService(owner("Ano Nymous"));

            const r = await service.analyze(DOMAIN);

            assert.equal(r.source, "cache");
            assertRed(r.risk);
            assert.equal(r.info.owner.status, "hidden");
        }
    );

    await test("Incomplete unknown owner must be red", async () => {
        const { service } = await cachedService(
            owner(null, "unknown"), false
        );

        const r = await service.peek(DOMAIN);

        assert.equal(r.status, "incomplete");
        assertRed(r.risk);
        assert.ok(
            r.risk.reasons.includes("LOOKUP_INCOMPLETE")
        );
    });

    await test("Complete unknown owner remains red", async () => {
        const { service } = await cachedService(
            owner(null, "unknown")
        );

        assertRed((await service.peek(DOMAIN)).risk);
    });

    await test("Hidden incomplete owner remains red", async () => {
        const { service } = await cachedService(
            owner(null, "hidden"), false
        );

        assertRed((await service.peek(DOMAIN)).risk);
    });

    await test("Identified incomplete owner remains orange",
        async () => {
            const { service } = await cachedService(
                owner("Example Organization"), false
            );

            const r = await service.peek(DOMAIN);

            assert.equal(r.status, "incomplete");
            assert.equal(r.risk.level, "orange");
        }
    );

    await test("Identified complete owner remains green",
        async () => {
            const { service } = await cachedService(
                owner("Example Organization")
            );

            assert.equal(
                (await service.peek(DOMAIN)).risk.level,
                "green"
            );
        }
    );

    console.log("\n=== ERROR POLICY ===");

    for (const [code, level] of [
        ["RATE_LIMIT", "gray"],
        ["UNSUPPORTED_TLD", "gray"],
        ["TIMEOUT", "gray"],
        ["NOT_FOUND", "red"]
    ]) {
        await test("Error policy: " + code, async () => {
            const storage = new RDAPCache.MemoryStorage();

            await storage.set("rdap:" + DOMAIN, {
                domain: DOMAIN,
                firstSeen: NOW,
                lastChecked: null,
                lastAttempt: NOW,
                expiresAt: NOW + DAY,
                result: null,
                error: { code, message: code },
                lastComplete: null,
                history: []
            });

            const r = await makeService(storage).peek(DOMAIN);

            assert.equal(r.status, "error");
            assert.equal(r.risk.level, level);
        });
    }

    console.log("\n=== OWNER CHANGE DETECTION ===");

    await test("Parser correction is not an ownership change", () => {
        const changes = RDAPCache.detectChanges(
            info(owner("Ano Nymous")),
            info(owner(null, "hidden"))
        );

        assert.equal(changes.length, 0);
    });

    await test("Real owner change remains detectable", () => {
        const changes = RDAPCache.detectChanges(
            info(owner("Example Organization A")),
            info(owner("Example Organization B"))
        );

        assert.equal(changes.length, 1);
        assert.equal(changes[0].field, "owner");
        assert.equal(changes[0].level, "red");
    });

    await test("Identified owner becoming hidden is detected", () => {
        const changes = RDAPCache.detectChanges(
            info(owner("Example Organization")),
            info(owner(null, "hidden"))
        );

        assert.equal(changes.length, 1);
        assert.equal(changes[0].field, "owner");
    });

    await test("No network requests", () => {
        assert.equal(requests, 0);
    });

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, ${failed} failed`);
    console.log("Unexpected network lookups:", requests);

    process.exitCode = failed ? 1 : 0;
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
