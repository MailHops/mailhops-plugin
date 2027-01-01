"use strict";

const assert = require("node:assert/strict");

const A = require("../js/mail-auth.js");
const R = require("../js/mail-rspamd.js");

const candidate =
    require("../js/mail-auth-trust.js");

const AUTH =
    "mx.example.org; " +
    "spf=pass smtp.mailfrom=example.org; " +
    "dkim=pass header.d=example.org; " +
    "dmarc=pass header.from=example.org";

const RSPAMD =
    "default: False [0.00 / 15.00]; " +
    "R_DKIM_ALLOW(0.00)[example.org:s=mail]";

const authValues = [
    undefined,
    [],
    [AUTH],
    [AUTH, AUTH],
    ["invalid"],
    [AUTH, "invalid"],
    AUTH,
    null,
    ["x".repeat(32769)],
    Array(33).fill(AUTH)
];

const rspamdValues = [
    undefined,
    [],
    [RSPAMD],
    [RSPAMD, RSPAMD],
    ["invalid"],
    [RSPAMD, "invalid"],
    RSPAMD,
    null,
    ["x".repeat(32769)],
    Array(9).fill(RSPAMD)
];

const serverValues = [
    undefined,
    [],
    ["mx"],
    ["MX"],
    ["unknown"],
    ["mx", "mx"],
    "mx",
    null,
    [""]
];

const configurations = [
    undefined,
    null,
    {},
    {
        authservIds: ["mx.example.org"],
        rspamdServers: ["mx"]
    },
    {
        authservIds: ["MX.EXAMPLE.ORG"],
        rspamdServers: ["MX"]
    },
    {
        authservIds: ["unknown"],
        rspamdServers: ["unknown"]
    }
];

assert.deepEqual(
    Object.keys(candidate).sort(),
    [
        "evaluate",
        "inspect",
        "MAX_CONFIG_IDENTIFIERS",
        "MAX_IDENTIFIER_LENGTH"
    ].sort()
);

assert.equal(candidate.evaluateReports, undefined);

const originalAuthInspect = A.inspectHeaders;
const originalRspamdInspect = R.inspectHeaders;

let authCalls = 0;
let rspamdCalls = 0;

A.inspectHeaders = function (...args) {
    authCalls++;
    return originalAuthInspect.apply(this, args);
};

R.inspectHeaders = function (...args) {
    rspamdCalls++;
    return originalRspamdInspect.apply(this, args);
};

let cases = 0;
let comparisons = 0;
let parserChecks = 0;

try {

    for (const auth of authValues) {
        for (const rspamd of rspamdValues) {
            for (const server of serverValues) {
                for (const config of configurations) {

                    const h = {};

                    if (auth !== undefined)
                        h["authentication-results"] = auth;

                    if (rspamd !== undefined)
                        h["x-spamd-result"] = rspamd;

                    if (server !== undefined)
                        h["x-rspamd-server"] = server;

                    const expected =
                        candidate.evaluate(h, config);

                    authCalls = 0;
                    rspamdCalls = 0;

                    const actual =
                        candidate.inspect(h, config);

                    assert.equal(authCalls, 1);
                    assert.equal(rspamdCalls, 1);

                    parserChecks += 2;

                    assert.deepEqual(
                        actual.trust,
                        expected
                    );

                    comparisons++;

                    assert.deepEqual(
                        actual.authenticationReport,
                        originalAuthInspect(h)
                    );

                    assert.deepEqual(
                        actual.rspamdReport,
                        originalRspamdInspect(h)
                    );

                    comparisons += 2;

                    assert.equal(
                        actual.trust
                            .authenticationResults
                            .trusted,
                        false
                    );

                    assert.equal(
                        actual.trust.rspamd.trusted,
                        false
                    );

                    authCalls = 0;
                    rspamdCalls = 0;

                    assert.deepEqual(
                        candidate.evaluate(h, config),
                        expected
                    );

                    comparisons++;

                    assert.equal(authCalls, 1);
                    assert.equal(rspamdCalls, 1);

                    parserChecks += 2;

                    cases++;
                }
            }
        }
    }

} finally {

    A.inspectHeaders = originalAuthInspect;
    R.inspectHeaders = originalRspamdInspect;
}

assert.equal(cases, 5400);
assert.equal(comparisons, 21600);
assert.equal(parserChecks, 21600);

console.log("PASS: public API compatibility");
console.log("PASS: inspect/evaluate consistency");
console.log("PASS: report equivalence");
console.log("PASS: single parsing per source");
console.log("PASS: no trusted provenance");
console.log("PASS: no evaluateReports export");

console.log();
console.log("=== REPORT ISOLATION ===");

const h = {
    "authentication-results": [AUTH],
    "x-spamd-result": [RSPAMD],
    "x-rspamd-server": ["mx"]
};

const config = configurations[3];

const first = candidate.inspect(h, config);

first.authenticationReport.entries.length = 0;
first.rspamdReport.entries.length = 0;

first.trust.authenticationResults.trusted = true;
first.trust.rspamd.trusted = true;

const second = candidate.inspect(h, config);

assert.equal(
    second.authenticationReport.entries.length,
    1
);

assert.equal(
    second.rspamdReport.entries.length,
    1
);

assert.deepEqual(
    second.trust,
    candidate.evaluate(h, config)
);

assert.notEqual(first.trust, second.trust);

console.log("PASS: independent report instances");
console.log("PASS: independent trust instances");

console.log();
console.log("=== API QUALIFICATION SUMMARY ===");
console.log("Input combinations:", cases);
console.log("Consistency and report comparisons:", comparisons);
console.log("Parser call checks:", parserChecks);
console.log("Trusted provenance granted: 0");
console.log("Functional errors: 0");
console.log("PASS: trust inspect qualification");
