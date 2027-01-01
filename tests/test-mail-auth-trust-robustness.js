"use strict";

const assert = require("node:assert/strict");

const T = require("../js/mail-auth-trust.js");
const R = require("../js/mail-rspamd.js");

const CONFIG = Object.freeze({
    authservIds: Object.freeze(["MX.EXAMPLE.ORG"]),
    rspamdServers: Object.freeze(["MX"])
});

const RSPAMD =
    "default: False [0.00 / 15.00];";

const AUTH =
    "mx.example.org; " +
    "spf=pass smtp.mailfrom=example.org; " +
    "dkim=pass header.d=example.org; " +
    "dmarc=pass header.from=example.org";

assert.notEqual(R.parse(RSPAMD), null);

let passed = 0;
let failed = 0;

function test(name, fn) {

    try {
        fn();
        passed++;
        console.log("PASS:", name);
    } catch (error) {
        failed++;
        console.error("FAIL:", name);
        console.error(error.stack);
    }
}

function evaluate(headers, config = CONFIG) {

    const value = T.evaluate(headers, config);

    for (const source of [
        value.authenticationResults,
        value.rspamd
    ]) {
        assert.equal(source.trusted, false);

        assert.ok([
            "absent",
            "unconfigured",
            "unverified",
            "conflict"
        ].includes(source.status));

        assert.ok(Array.isArray(source.reasons));

        assert.ok(source.reasons.length > 0);

        for (const reason of source.reasons)
            assert.equal(typeof reason, "string");
    }

    return value;
}

function auth(id, config = CONFIG) {

    return evaluate({
        "authentication-results": [
            id + "; dmarc=pass header.from=example.org"
        ]
    }, config).authenticationResults;
}

function rspamd(server, config = CONFIG) {

    return evaluate({
        "x-spamd-result": [RSPAMD],
        "x-rspamd-server": [server]
    }, config).rspamd;
}

function expect(value, status, reason) {

    assert.equal(value.status, status);
    assert.equal(value.trusted, false);

    assert.ok(
        value.reasons.includes(reason),
        JSON.stringify(value)
    );
}

/*
 * Previously qualified additional reason checks.
 */

test("exact authserv match", () => {
    expect(auth("mx.example.org"),
        "unverified", "AUTHSERV_RECOGNIZED");
});

test("case-insensitive authserv match", () => {
    expect(auth("MX.EXAMPLE.ORG"),
        "unverified", "AUTHSERV_RECOGNIZED");
});

test("unknown authserv", () => {
    expect(auth("foreign.example.net"),
        "unverified", "AUTHSERV_UNKNOWN");
});

test("authserv suffix impersonation", () => {
    expect(auth("mx.example.org.example.net"),
        "unverified", "AUTHSERV_UNKNOWN");
});

test("authserv prefix impersonation", () => {
    expect(auth("fake-mx.example.org"),
        "unverified", "AUTHSERV_UNKNOWN");
});

test("unsupported authentication version", () => {
    expect(auth("mx.example.org 2"),
        "unverified", "AUTH_VERSION_UNSUPPORTED");
});

test("recognized Rspamd server", () => {
    expect(rspamd("mx"),
        "unverified", "RSPAMD_SERVER_RECOGNIZED");
});

test("unknown Rspamd server", () => {
    expect(rspamd("foreign"),
        "unverified", "RSPAMD_SERVER_UNKNOWN");
});

test("Rspamd prefix impersonation", () => {
    expect(rspamd("fake-mx"),
        "unverified", "RSPAMD_SERVER_UNKNOWN");
});

test("Rspamd suffix impersonation", () => {
    expect(rspamd("mx.example.net"),
        "unverified", "RSPAMD_SERVER_UNKNOWN");
});

test("invalid Rspamd identifier", () => {
    expect(rspamd("mx\nforeign"),
        "unverified", "RSPAMD_SERVER_INVALID");
});

test("oversized Rspamd identifier", () => {
    expect(rspamd("x".repeat(254)),
        "unverified", "RSPAMD_SERVER_INVALID");
});

test("excessive configuration", () => {
    expect(auth("mx.example.org", {
        authservIds:
            Array(65).fill("mx.example.org")
    }), "unconfigured", "AUTHSERV_NOT_CONFIGURED");
});

test("wildcard configuration rejected", () => {
    expect(auth("mx.example.org", {
        authservIds: ["*.example.org"]
    }), "unconfigured", "AUTHSERV_NOT_CONFIGURED");
});

test("recognized authserv remains unqualified", () => {
    expect(auth("mx.example.org"),
        "unverified", "PROVENANCE_NOT_QUALIFIED");
});

test("recognized Rspamd remains unqualified", () => {
    expect(rspamd("mx"),
        "unverified", "PROVENANCE_NOT_QUALIFIED");
});

/*
 * Identifier robustness.
 */

const invalidServers = [
    ["empty", ""],
    ["space prefix", " mx"],
    ["space suffix", "mx "],
    ["tab prefix", "\tmx"],
    ["tab suffix", "mx\t"],
    ["newline suffix", "mx\n"],
    ["CR suffix", "mx\r"],
    ["CRLF suffix", "mx\r\n"],
    ["NUL", "mx\0"],
    ["DEL", "mx\x7f"],
    ["unicode lookalike", "m\u0445"],
    ["wildcard", "*"],
    ["URL", "https://mx"],
    ["mailbox", "user@mx"],
    ["slash", "mx/"],
    ["null", null],
    ["number", 123],
    ["object", {}],
    ["array", ["mx"]]
];

for (const [name, value] of invalidServers) {

    test("invalid server: " + name, () => {
        expect(rspamd(value),
            "unverified", "RSPAMD_SERVER_INVALID");
    });
}

test("maximum length identifier accepted", () => {

    const id = "x".repeat(253);

    expect(rspamd(id, {
        rspamdServers: [id]
    }), "unverified", "RSPAMD_SERVER_RECOGNIZED");
});

test("maximum configuration size accepted", () => {

    const ids = Array.from(
        {length: 63},
        (_, i) => "server-" + i
    );

    ids.push("mx");

    expect(rspamd("mx", {
        rspamdServers: ids
    }), "unverified", "RSPAMD_SERVER_RECOGNIZED");
});

test("oversized Rspamd configuration rejected", () => {

    expect(rspamd("mx", {
        rspamdServers: Array(65).fill("mx")
    }), "unconfigured", "RSPAMD_NOT_CONFIGURED");
});

test("duplicate configured identifiers", () => {

    expect(rspamd("mx", {
        rspamdServers: ["mx", "MX", "mx"]
    }), "unverified", "RSPAMD_SERVER_RECOGNIZED");
});

test("mixed valid and invalid configuration", () => {

    expect(rspamd("mx", {
        rspamdServers: [null, 123, "*", "mx"]
    }), "unverified", "RSPAMD_SERVER_RECOGNIZED");
});

test("sparse configuration", () => {

    const ids = Array(4);
    ids[3] = "mx";

    expect(rspamd("mx", {
        rspamdServers: ids
    }), "unverified", "RSPAMD_SERVER_RECOGNIZED");
});

test("empty sparse configuration", () => {

    expect(rspamd("mx", {
        rspamdServers: Array(4)
    }), "unconfigured", "RSPAMD_NOT_CONFIGURED");
});

test("inherited Rspamd configuration ignored", () => {

    expect(rspamd("mx", Object.create({
        rspamdServers: ["mx"]
    })), "unconfigured", "RSPAMD_NOT_CONFIGURED");
});

/*
 * Parser limits and conflicting headers.
 */

test("metric without semicolon is invalid", () => {

    const value = evaluate({
        "x-spamd-result": [
            "default: False [0.00 / 15.00]"
        ],
        "x-rspamd-server": ["mx"]
    }).rspamd;

    expect(value, "unverified", "INVALID_RESULT_HEADER");
});

test("valid empty metric remains unqualified", () => {

    expect(rspamd("mx"),
        "unverified", "PROVENANCE_NOT_QUALIFIED");
});

test("authentication header limit", () => {

    const value = evaluate({
        "authentication-results":
            Array(33).fill(AUTH)
    }).authenticationResults;

    expect(value, "unverified", "HEADER_LIMIT");
});

test("Rspamd header limit", () => {

    const value = evaluate({
        "x-spamd-result": Array(9).fill(RSPAMD),
        "x-rspamd-server": ["mx"]
    }).rspamd;

    expect(value, "unverified", "HEADER_LIMIT");
});

test("oversized authentication header", () => {

    const value = evaluate({
        "authentication-results": [
            "x".repeat(32769)
        ]
    }).authenticationResults;

    expect(value, "unverified", "HEADER_LIMIT");
});

test("oversized Rspamd header", () => {

    const value = evaluate({
        "x-spamd-result": [
            "x".repeat(32769)
        ],
        "x-rspamd-server": ["mx"]
    }).rspamd;

    expect(value, "unverified", "HEADER_LIMIT");
});

test("duplicate authentication result headers", () => {

    const value = evaluate({
        "authentication-results": [AUTH, AUTH]
    }).authenticationResults;

    expect(value, "conflict", "MULTIPLE_RESULT_HEADERS");
});

test("duplicate Rspamd result headers", () => {

    const value = evaluate({
        "x-spamd-result": [RSPAMD, RSPAMD],
        "x-rspamd-server": ["mx"]
    }).rspamd;

    expect(value, "conflict", "MULTIPLE_RESULT_HEADERS");
});

test("duplicate Rspamd server headers", () => {

    const value = evaluate({
        "x-spamd-result": [RSPAMD],
        "x-rspamd-server": ["mx", "mx"]
    }).rspamd;

    expect(value, "conflict", "MULTIPLE_RSPAMD_SERVERS");
});

test("both recognized sources remain unqualified", () => {

    const value = evaluate({
        "authentication-results": [AUTH],
        "x-spamd-result": [RSPAMD],
        "x-rspamd-server": ["mx"]
    });

    expect(value.authenticationResults,
        "unverified", "PROVENANCE_NOT_QUALIFIED");

    expect(value.rspamd,
        "unverified", "PROVENANCE_NOT_QUALIFIED");
});

test("independent result objects", () => {

    const value = evaluate({});

    assert.notEqual(
        value.authenticationResults,
        value.rspamd
    );

    assert.notEqual(
        value.authenticationResults.reasons,
        value.rspamd.reasons
    );
});

test("independent evaluations", () => {

    const a = evaluate({});
    const b = evaluate({});

    assert.notEqual(a, b);

    assert.notEqual(
        a.authenticationResults,
        b.authenticationResults
    );

    assert.notEqual(
        a.authenticationResults.reasons,
        b.authenticationResults.reasons
    );
});

test("deterministic evaluation", () => {

    const headers = {
        "authentication-results": [AUTH],
        "x-spamd-result": [RSPAMD],
        "x-rspamd-server": ["mx"]
    };

    const reference = evaluate(headers);

    for (let i = 0; i < 100; i++)
        assert.deepEqual(evaluate(headers), reference);
});

test("frozen headers and configuration", () => {

    const headers = Object.freeze({
        "authentication-results": Object.freeze([AUTH]),
        "x-spamd-result": Object.freeze([RSPAMD]),
        "x-rspamd-server": Object.freeze(["mx"])
    });

    const before = JSON.stringify(headers);

    evaluate(headers, CONFIG);

    assert.equal(JSON.stringify(headers), before);
});

console.log();
console.log(`${passed} passed, ${failed} failed`);

if (failed !== 0)
    process.exitCode = 1;
