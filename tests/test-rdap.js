"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RDAP = require("../js/rdap.js");

const FIXTURES = path.join(__dirname, "fixtures", "rdap");

const NOW = Date.parse("2026-12-28T08:45:00Z");

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log("PASS:", name);
        passed++;
    } catch (e) {
        console.error("FAIL:", name);
        console.error(e.message);
        failed++;
    }
}

function load(domain, registrar = false) {
    const prefix = registrar
        ? "rdap-registrar-" : "rdap-";

    const file = path.join(
        FIXTURES, prefix + domain + ".json"
    );

    return RDAP.parse(
        JSON.parse(fs.readFileSync(file, "utf8"))
    );
}

function lookup(domain) {
    const registry = load(domain);

    const file = path.join(
        FIXTURES,
        "rdap-registrar-" + domain + ".json"
    );

    return RDAP.merge(
        registry,
        fs.existsSync(file) ? load(domain, true) : null
    );
}

console.log("=== DOMAIN NORMALIZATION ===");

test("Uppercase domain", () => {
    assert.equal(
        RDAP.normalizeDomain("FNAC.COM"),
        "fnac.com"
    );
});

test("Trailing dot", () => {
    assert.equal(
        RDAP.normalizeDomain("free.fr."),
        "free.fr"
    );
});

test("Subdomain preserved", () => {
    assert.equal(
        RDAP.normalizeDomain("www.namivu.app"),
        "www.namivu.app"
    );
});

test("UK domain preserved", () => {
    assert.equal(
        RDAP.normalizeDomain("example.co.uk"),
        "example.co.uk"
    );
});

test("International domain", () => {
    assert.equal(
        RDAP.normalizeDomain("café.fr"),
        "xn--caf-dma.fr"
    );
});

test("Reject URL", () => {
    assert.equal(
        RDAP.normalizeDomain("https://example.com"),
        null
    );
});

test("Reject IP address", () => {
    assert.equal(
        RDAP.normalizeDomain("192.168.1.1"),
        null
    );
});

console.log("\n=== REAL RDAP FIXTURES ===");

test("FNAC owner from registrar", () => {
    const d = lookup("fnac.com");

    assert.equal(d.owner.status, "identified");
    assert.equal(
        d.owner.name,
        "FNAC DARTY Participations et Services"
    );
    assert.equal(d.created.slice(0, 10), "1997-10-29");
});

test("Microsoft owner identified", () => {
    const d = lookup("microsoft.com");

    assert.equal(d.owner.name, "Microsoft Corporation");
    assert.equal(d.owner.status, "identified");
});

test("Google owner hidden", () => {
    const d = lookup("google.com");

    assert.equal(d.owner.status, "hidden");
    assert.equal(RDAP.assess(d, NOW).level, "red");
});

test("Apple owner hidden", () => {
    const d = lookup("apple.com");

    assert.equal(d.owner.status, "hidden");
    assert.equal(RDAP.assess(d, NOW).level, "red");
});

test("Credit Mutuel owner identified", () => {
    const d = lookup("creditmutuel.fr");

    assert.equal(
        d.owner.name,
        "Caisse Fédérale de Crédit Mutuel"
    );

    assert.equal(d.owner.status, "identified");
    assert.equal(RDAP.assess(d, NOW).level, "green");
});

test("Spam sender privacy service", () => {
    const d = lookup("sunandreams.com");

    assert.equal(d.owner.status, "privacy");
    assert.equal(d.owner.name, null);
    assert.equal(RDAP.assess(d, NOW).ageDays, 22);
    assert.equal(RDAP.assess(d, NOW).level, "red");
});

test("Phishing link owner hidden", () => {
    const d = lookup("namivu.app");

    assert.equal(d.owner.status, "hidden");
    assert.equal(d.country, "KN");
    assert.equal(RDAP.assess(d, NOW).ageDays, 4);
    assert.equal(RDAP.assess(d, NOW).level, "red");
});

test("Phishing link grace period", () => {
    const d = lookup("namivu.app");

    assert.ok(
        RDAP.assess(d, NOW).reasons.includes(
            "REGISTRATION_GRACE_PERIOD"
        )
    );
});

test("Registrar URL discovered", () => {
    const d = load("namivu.app");

    assert.equal(
        d.registrarURL,
        "https://opensrs.rdap.tucows.com/domain/namivu.app"
    );
});

console.log("\n=== SYNTHETIC TESTS ===");

const oldDomain = {
    created: "1998-06-12T00:00:00Z",
    changed: "2020-01-01T00:00:00Z",
    transferred: null,
    owner: {
        status: "identified",
        name: "Example Company"
    },
    statuses: []
};

test("Old domain recently modified", () => {
    const d = {
        ...oldDomain,
        changed: "2026-12-26T00:00:00Z"
    };

    assert.equal(RDAP.assess(d, NOW).level, "yellow");
});

test("Old domain recently transferred", () => {
    const d = {
        ...oldDomain,
        transferred: "2026-12-26T00:00:00Z"
    };

    assert.equal(RDAP.assess(d, NOW).level, "orange");
});

test("Old domain with hidden owner", () => {
    const d = {
        ...oldDomain,
        owner: { status: "hidden", name: null }
    };

    assert.equal(RDAP.assess(d, NOW).level, "red");
});

test("Unknown registration date", () => {
    const d = { ...oldDomain, created: null };

    assert.equal(RDAP.assess(d, NOW).level, "red");
});

test("Reject mismatched RDAP responses", () => {
    assert.throws(() =>
        RDAP.merge(
            load("fnac.com"),
            load("google.com", true)
        )
    );
});

test("Reject invalid RDAP response", () => {
    assert.throws(() => RDAP.parse({ errorCode: 404 }));
});

console.log("\n=== DOMAIN SUMMARY ===");

for (const domain of [
    "fnac.com",
    "google.com",
    "microsoft.com",
    "apple.com",
    "creditmutuel.fr",
    "creditmutuel.com",
    "sunandreams.com",
    "namivu.app"
]) {
    const d = lookup(domain);
    const risk = RDAP.assess(d, NOW);

    console.log(JSON.stringify({
        domain: d.domain,
        owner: d.owner.name,
        ownerStatus: d.owner.status,
        privacyService: d.owner.privacyService,
        created: d.created,
        changed: d.changed,
        transferred: d.transferred,
        ageDays: risk.ageDays,
        country: d.country,
        level: risk.level,
        reasons: risk.reasons
    }, null, 2));
}

console.log("\n=== RESULT ===");
console.log(`${passed} passed, ${failed} failed`);

process.exitCode = failed ? 1 : 0;
