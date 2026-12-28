"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { PublicSuffixList } =
    require("../js/rdap-domain.js");

const psl = new PublicSuffixList(
    fs.readFileSync(
        path.join(
            __dirname,
            "fixtures/rdap/public_suffix_list.dat"
        ),
        "utf8"
    )
);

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

console.log("=== PSL STATISTICS ===");

console.log(JSON.stringify(
    psl.statistics(), null, 2
));

console.log("\n=== REGISTERED DOMAIN TESTS ===");

const cases = [
    ["fnac.com", "fnac.com"],
    ["www.fnac.com", "fnac.com"],
    ["mail.creditmutuel.fr", "creditmutuel.fr"],
    ["www.namivu.app", "namivu.app"],
    ["smtp.orange.fr", "orange.fr"],
    ["login.example.co.uk", "example.co.uk"],
    ["www.example.com.au", "example.com.au"],
    ["creditmutuel.fr.example.com", "example.com"],
    ["a.b.c.example.com", "example.com"],
    ["WWW.FNAC.COM", "fnac.com"],
    ["www.fnac.com.", "fnac.com"],
    ["www.café.fr", "xn--caf-dma.fr"],
    ["www.example.co.jp", "example.co.jp"],
    ["www.example.org", "example.org"],
    ["www.example.net", "example.net"]
];

for (const [host, expected] of cases) {

    test(host + " -> " + expected, () => {

        const result = psl.analyze(host);

        assert.equal(result.rdapDomain, expected);
    });
}

console.log("\n=== PRIVATE SUFFIX TESTS ===");

test("GitHub Pages", () => {

    const r = psl.analyze("phishing.github.io");

    assert.equal(r.rdapDomain, "github.io");
    assert.equal(r.effectiveDomain, "phishing.github.io");
    assert.equal(r.privateSuffix, true);
});

test("Blogspot", () => {

    const r = psl.analyze("phishing.blogspot.com");

    assert.equal(r.rdapDomain, "blogspot.com");
    assert.equal(r.effectiveDomain, "phishing.blogspot.com");
    assert.equal(r.privateSuffix, true);
});

test("Normal domain is not private", () => {

    const r = psl.analyze("www.fnac.com");

    assert.equal(r.privateSuffix, false);
    assert.equal(r.effectiveDomain, "fnac.com");
});

console.log("\n=== WILDCARD AND EXCEPTION TESTS ===");

test("Wildcard CK", () => {

    const r = psl.analyze("a.b.ck");

    assert.equal(r.publicSuffix, "b.ck");
    assert.equal(r.rdapDomain, "a.b.ck");
});

test("Exception WWW.CK", () => {

    const r = psl.analyze("a.www.ck");

    assert.equal(r.publicSuffix, "ck");
    assert.equal(r.rdapDomain, "www.ck");
});

test("Japanese exception", () => {

    const r = psl.analyze("www.city.kawasaki.jp");

    assert.equal(r.publicSuffix, "kawasaki.jp");
    assert.equal(r.rdapDomain, "city.kawasaki.jp");
});

console.log("\n=== INVALID INPUT TESTS ===");

for (const host of [
    "",
    "localhost",
    "192.168.1.1",
    "https://fnac.com",
    "user@fnac.com",
    "example..com"
]) {
    test("Reject: " + JSON.stringify(host), () => {

        assert.equal(psl.analyze(host), null);
    });
}

test("Public suffix alone", () => {

    const r = psl.analyze("co.uk");

    assert.equal(r.rdapDomain, null);
});

test("Unknown suffix is flagged", () => {

    const r = psl.analyze("example.invalid");

    assert.equal(r.knownSuffix, false);
});

test("Invalid PSL is rejected", () => {

    assert.throws(() => new PublicSuffixList(""));
});

console.log("\n=== RESULT ===");

console.log(`${passed} passed, ${failed} failed`);

process.exitCode = failed ? 1 : 0;
