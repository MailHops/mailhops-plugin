"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const Analysis = require("../js/mail-auth-analysis.js");
const Trust = require("../js/mail-auth-trust.js");
const Alignment = require("../js/mail-auth-alignment.js");
const Domain = require("../js/rdap-domain.js");

const pslText = fs.readFileSync(
    path.join(
        __dirname,
        "../data/public_suffix_list.dat"
    ),
    "utf8"
);

const psl = new Domain.PublicSuffixList(pslText);

const CONFIG = Object.freeze({
    authservIds: Object.freeze(["mx.example.org"]),
    rspamdServers: Object.freeze(["mx"])
});

const AUTH =
    "mx.example.org; " +
    "dkim=pass header.d=example.org header.s=mail";

const HEADERS = Object.freeze({
    "authentication-results": Object.freeze([AUTH])
});

let passed = 0;
let failed = 0;

function test(name, fn) {

    try {

        fn();
        passed++;

        console.log("PASS:", name);

    } catch (error) {

        failed++;

        console.log("FAIL:", name);
        console.log(error.stack);
    }
}

function analyze(
    fromDomain,
    resolver = psl,
    headers = HEADERS,
    configuration = CONFIG
) {

    const result = Analysis.analyze(
        headers,
        fromDomain,
        configuration,
        resolver
    );

    assert.equal(
        result.trust.authenticationResults.trusted,
        false
    );

    assert.equal(
        result.trust.rspamd.trusted,
        false
    );

    assert.ok(result.cacheEntries <= 257);

    return result;
}

console.log("=== VARIABLE FROM DOMAINS ===");

const fromCases = [
    ["example.org", "exact"],
    ["EXAMPLE.ORG", "exact"],
    ["mail.example.org", "organizational"],
    ["other.example.org", "organizational"],
    ["example.net", "mismatch"],
    ["example.org.evil.net", "mismatch"],
    ["evil-example.org", "mismatch"],
    [null, "unknown"],
    [undefined, "unknown"],
    ["", "unknown"],
    [" ", "unknown"],
    ["example.org\n", "unknown"],
    ["x".repeat(1025), "unknown"],
    [123, "unknown"],
    [{}, "unknown"]
];

for (const [from, expected] of fromCases) {

    test(
        "From " + JSON.stringify(from) +
        " => " + expected,
        () => {

            const result = analyze(from);

            assert.equal(result.status, "complete");
            assert.equal(result.observations.length, 1);

            const actual =
                result.observations[0].alignment;

            assert.equal(actual.status, expected);

            assert.deepEqual(
                actual,
                Alignment.compare(
                    from,
                    "example.org",
                    psl
                )
            );
        }
    );
}

console.log();
console.log("=== PRIVATE SUFFIX ISOLATION ===");

test("different private suffix tenants", () => {

    const h = {
        "authentication-results": [
            "mx.example.org; " +
            "dkim=pass header.d=alice.github.io"
        ]
    };

    const result = analyze(
        "bob.github.io", psl, h
    );

    assert.equal(
        result.observations[0].alignment.status,
        "mismatch"
    );
});

test("same private suffix tenant", () => {

    const h = {
        "authentication-results": [
            "mx.example.org; " +
            "dkim=pass header.d=alice.github.io"
        ]
    };

    const result = analyze(
        "mail.alice.github.io", psl, h
    );

    assert.equal(
        result.observations[0].alignment.status,
        "organizational"
    );
});

console.log();
console.log("=== INVALID OR FAILING RESOLVERS ===");

const invalidResolvers = [
    ["undefined", undefined],
    ["null", null],
    ["empty object", {}],
    ["non-function analyze", { analyze: 123 }],
    ["null response", {
        analyze() { return null; }
    }],
    ["undefined response", {
        analyze() { return undefined; }
    }],
    ["empty response", {
        analyze() { return {}; }
    }],
    ["unknown suffix", {
        analyze() {
            return {
                knownSuffix: false,
                hostname: "example.org",
                effectiveDomain: "example.org"
            };
        }
    }],
    ["throwing resolver", {
        analyze() {
            throw new Error("Synthetic PSL failure");
        }
    }]
];

for (const [name, resolver] of invalidResolvers) {

    test(name, () => {

        const result = Analysis.analyze(
            HEADERS,
            "example.org",
            CONFIG,
            resolver
        );

        assert.equal(result.status, "complete");
        assert.equal(result.observations.length, 1);

        assert.equal(
            result.observations[0].alignment.status,
            "unknown"
        );

        assert.equal(
            result.trust.authenticationResults.trusted,
            false
        );

        assert.equal(
            result.trust.rspamd.trusted,
            false
        );

        assert.ok(result.cacheEntries <= 257);
    });
}

console.log();
console.log("=== CACHE AND MESSAGE ISOLATION ===");

test("From changes between messages", () => {

    const first = analyze("example.org");
    const second = analyze("example.net");
    const third = analyze("example.org");

    assert.equal(
        first.observations[0].alignment.status,
        "exact"
    );

    assert.equal(
        second.observations[0].alignment.status,
        "mismatch"
    );

    assert.deepEqual(first, third);
});

test("cache recreated on every invocation", () => {

    let calls = 0;

    const resolver = {
        analyze(value) {
            calls++;
            return psl.analyze(value);
        }
    };

    for (let i = 1; i <= 10; i++) {

        const result = analyze(
            "example.org", resolver
        );

        assert.equal(result.pslCalls, 1);
        assert.equal(result.cacheEntries, 1);
        assert.equal(result.resolutionHits, 1);

        assert.equal(calls, i);
    }
});

test("resolver change is not hidden by cache", () => {

    const first = analyze("example.org");

    const second = analyze(
        "example.org",
        { analyze() { return null; } }
    );

    assert.equal(
        first.observations[0].alignment.status,
        "exact"
    );

    assert.equal(
        second.observations[0].alignment.status,
        "unknown"
    );
});

test("returned observations are independent", () => {

    const first = analyze("example.org");

    first.observations[0].alignment.status =
        "modified";

    const second = analyze("example.org");

    assert.equal(
        second.observations[0].alignment.status,
        "exact"
    );
});

test("budget limit prevents resolver calls", () => {

    let calls = 0;

    const h = {
        "x-spamd-result": [
            "default: False [0.00 / 15.00]; " +
            Array(257)
                .fill(
                    "R_DKIM_ALLOW(0.00)" +
                    "[example.org:s=mail]"
                )
                .join("; ")
        ]
    };

    const resolver = {
        analyze(value) {
            calls++;
            return psl.analyze(value);
        }
    };

    const result = analyze(
        "example.org", resolver, h
    );

    assert.equal(result.status, "limit");
    assert.equal(result.complete, false);
    assert.equal(result.potential, 257);
    assert.equal(result.observations.length, 0);
    assert.equal(result.cacheEntries, 0);
    assert.equal(result.pslCalls, 0);
    assert.equal(calls, 0);
});

test("frozen inputs remain unchanged", () => {

    const before = JSON.stringify({
        HEADERS, CONFIG
    });

    analyze("example.org");

    assert.equal(
        JSON.stringify({ HEADERS, CONFIG }),
        before
    );
});

console.log();
console.log("=== CONFIGURATION ISOLATION ===");

for (const configuration of [
    undefined,
    null,
    {},
    CONFIG,
    {
        authservIds: ["unknown"],
        rspamdServers: ["unknown"]
    }
]) {

    test(
        "configuration " +
        JSON.stringify(configuration),
        () => {

            const result = Analysis.analyze(
                HEADERS,
                "example.org",
                configuration,
                psl
            );

            assert.deepEqual(
                result.trust,
                Trust.evaluate(
                    HEADERS,
                    configuration
                )
            );

            assert.equal(
                result.observations.length,
                1
            );
        }
    );
}

console.log();
console.log("=== BROWSER-LIKE MODULE LOADING ===");

test("classic scripts without CommonJS", () => {

    const context = vm.createContext({
        console,
        URL,
        URLSearchParams,
        TextEncoder,
        TextDecoder,
        pslText
    });

    assert.equal(
        vm.runInContext(
            "typeof require", context
        ),
        "undefined"
    );

    assert.equal(
        vm.runInContext(
            "typeof module", context
        ),
        "undefined"
    );

    const modules = [
        "rdap.js",
        "rdap-domain.js",
        "mail-auth.js",
        "mail-rspamd.js",
        "mail-auth-identities.js",
        "mail-auth-alignment.js",
        "mail-auth-trust.js",
        "mail-auth-analysis.js"
    ];

    for (const name of modules) {

        const filename = path.join(
            __dirname, "../js", name
        );

        vm.runInContext(
            fs.readFileSync(filename, "utf8"),
            context,
            { filename, timeout: 5000 }
        );

        console.log("  Loaded:", name);
    }

    context.inputHeaders = HEADERS;
    context.inputConfiguration = CONFIG;

    const browserResult = vm.runInContext(
        `
        MailAuthAnalysis.analyze(
            inputHeaders,
            "example.org",
            inputConfiguration,
            new RDAPDomain.PublicSuffixList(pslText)
        )
        `,
        context,
        { timeout: 5000 }
    );

    const expected = analyze("example.org");

    assert.deepEqual(
        JSON.parse(JSON.stringify(browserResult)),
        JSON.parse(JSON.stringify(expected))
    );
});

console.log();
console.log("=== API QUALIFICATION SUMMARY ===");

console.log("Passed:", passed);
console.log("Failed:", failed);

assert.equal(passed + failed, 38);

if (failed !== 0)
    process.exitCode = 1;
else
    console.log("PASS: analysis API qualification");
