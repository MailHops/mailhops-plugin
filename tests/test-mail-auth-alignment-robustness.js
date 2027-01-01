"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const D = require("../js/rdap-domain.js");
const A = require("../js/mail-auth-alignment.js");

const psl = new D.PublicSuffixList(
    fs.readFileSync(
        path.join(
            __dirname,
            "../data/public_suffix_list.dat"
        ),
        "utf8"
    )
);

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function compare(left, right) {
    return A.compare(left, right, psl);
}

const limit = A.MAX_DOMAIN_INPUT_LENGTH;

const padded =
    " ".repeat(limit - "example.org".length) +
    "example.org";

const cases = [

    [
        "exact input limit",
        padded,
        "example.org",
        "exact"
    ],

    [
        "input limit plus one",
        " " + padded,
        "example.org",
        "unknown"
    ],

    [
        "leading carriage return",
        "\rexample.org",
        "example.org",
        "unknown"
    ],

    [
        "trailing line feed",
        "example.org\n",
        "example.org",
        "unknown"
    ],

    [
        "leading tab",
        "\texample.org",
        "example.org",
        "unknown"
    ],

    [
        "trailing DEL",
        "example.org\x7f",
        "example.org",
        "unknown"
    ],

    [
        "embedded control character",
        "exam\x01ple.org",
        "example.org",
        "unknown"
    ],

    [
        "oversized domain",
        "x".repeat(1000000) + ".org",
        "example.org",
        "unknown"
    ],

    [
        "control character in authenticated domain",
        "example.org",
        "example.org\r",
        "unknown"
    ],

    [
        "oversized authenticated domain",
        "example.org",
        "x".repeat(limit + 1),
        "unknown"
    ],

    [
        "PSL wildcard suffix alone",
        "foo.ck",
        "foo.ck",
        "unknown"
    ],

    [
        "PSL wildcard same organization",
        "a.foo.ck",
        "mail.a.foo.ck",
        "organizational"
    ],

    [
        "PSL wildcard different organizations",
        "a.foo.ck",
        "b.foo.ck",
        "mismatch"
    ],

    [
        "PSL exception exact",
        "www.ck",
        "www.ck",
        "exact"
    ],

    [
        "PSL exception organizational",
        "www.ck",
        "mail.www.ck",
        "organizational"
    ],

    [
        "international domain uppercase",
        "BÜCHER.DE",
        "xn--bcher-kva.de",
        "exact"
    ],

    [
        "international subdomain",
        "mail.bücher.de",
        "xn--bcher-kva.de",
        "organizational"
    ],

    [
        "international domain imitation",
        "bücher.de",
        "bucher.de",
        "mismatch"
    ],

    [
        "invalid hexadecimal IP representation",
        "0x7f.0.0.1",
        "0x7f.0.0.1",
        "unknown"
    ],

    [
        "unknown suffix on authenticated side",
        "example.org",
        "example.invalid",
        "unknown"
    ]
];

for (const [
    name,
    left,
    right,
    expected
] of cases) {

    test(name, () => {

        assert.equal(
            compare(left, right).status,
            expected
        );
    });
}

test("oversized input rejected before PSL", () => {

    let calls = 0;

    const instrumented = {
        analyze(value) {
            calls++;
            return psl.analyze(value);
        }
    };

    const result = A.compare(
        "x".repeat(limit + 1),
        null,
        instrumented
    );

    assert.equal(result.status, "unknown");
    assert.equal(calls, 0);
});

test("control character rejected before PSL", () => {

    let calls = 0;

    const instrumented = {
        analyze(value) {
            calls++;
            return psl.analyze(value);
        }
    };

    const result = A.compare(
        "example.org\r",
        null,
        instrumented
    );

    assert.equal(result.status, "unknown");
    assert.equal(calls, 0);
});

test("normalized output fields", () => {

    const result = compare(
        "MAIL.EXAMPLE.ORG.",
        "example.org"
    );

    assert.deepEqual(result, {
        status: "organizational",
        fromDomain: "mail.example.org",
        authenticatedDomain: "example.org",
        fromEffectiveDomain: "example.org",
        authenticatedEffectiveDomain: "example.org",
        privateSuffix: false
    });
});

test("private hosting output fields", () => {

    const result = compare(
        "foo.github.io",
        "bar.github.io"
    );

    assert.equal(result.status, "mismatch");

    assert.equal(
        result.fromEffectiveDomain,
        "foo.github.io"
    );

    assert.equal(
        result.authenticatedEffectiveDomain,
        "bar.github.io"
    );

    assert.equal(result.privateSuffix, true);
});

test("missing PSL result", () => {

    const result = A.compare(
        "example.org",
        "example.org",
        {
            analyze() {
                return null;
            }
        }
    );

    assert.equal(result.status, "unknown");
});

test("incomplete PSL result", () => {

    const result = A.compare(
        "example.org",
        "example.org",
        {
            analyze() {
                return {
                    hostname: "example.org",
                    knownSuffix: true
                };
            }
        }
    );

    assert.equal(result.status, "unknown");
});

test("frozen PSL result remains unchanged", () => {

    const resolution = Object.freeze({
        hostname: "example.org",
        effectiveDomain: "example.org",
        knownSuffix: true,
        privateSuffix: false
    });

    const result = A.compare(
        "example.org",
        "example.org",
        {
            analyze() {
                return resolution;
            }
        }
    );

    assert.equal(result.status, "exact");

    assert.equal(
        resolution.hostname,
        "example.org"
    );
});

let passed = 0;
let failed = 0;

for (const { name, fn } of tests) {

    try {

        fn();
        passed++;

        console.log("PASS:", name);

    } catch (error) {

        failed++;

        console.log(
            "FAIL:",
            name + ":",
            error.message
        );
    }
}

console.log();
console.log(
    `${passed} passed, ${failed} failed`
);

if (failed)
    process.exitCode = 1;
