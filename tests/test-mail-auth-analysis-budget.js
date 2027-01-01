"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

const A = require("../js/mail-auth.js");
const R = require("../js/mail-rspamd.js");
const T = require("../js/mail-auth-trust.js");
const Analysis = require("../js/mail-auth-analysis.js");

const I = require(
    path.join(root, "js/mail-auth-identities.js")
);

const L = require(
    path.join(root, "js/mail-auth-alignment.js")
);

const D = require(
    path.join(root, "js/rdap-domain.js")
);

const psl = new D.PublicSuffixList(
    fs.readFileSync(
        path.join(root, "data/public_suffix_list.dat"),
        "utf8"
    )
);

const FROM = "example.org";

const CONFIG = Object.freeze({
    authservIds: Object.freeze(["mx.example.org"]),
    rspamdServers: Object.freeze(["mx"])
});

assert.equal(
    L.compare(FROM, FROM, psl).status,
    "exact"
);

const AUTH =
    "mx.example.org; " +
    "spf=pass smtp.mailfrom=example.org; " +
    "dkim=pass header.d=example.org; " +
    "dmarc=pass header.from=example.org";

const RSPAMD =
    "default: False [0.00 / 15.00]; " +
    "R_SPF_ALLOW(0.00)[+ip4:192.0.2.1]; " +
    "R_DKIM_ALLOW(0.00)[example.org:s=mail]; " +
    "DMARC_POLICY_ALLOW(0.00)[example.org,none]";

function headers(auth, rspamd) {

    const h = {};

    if (auth !== null)
        h["authentication-results"] = auth;

    if (rspamd !== null) {

        h["x-spamd-result"] = rspamd;
        h["x-rspamd-server"] = ["mx"];
    }

    return h;
}

function denseAuth(count, distinct, offset = 0) {

    const value = "mx.example.org; " +
        Array.from({length: count}, (_, i) => {

            const domain = distinct
                ? `d${offset + i}.example.org`
                : FROM;

            return "dkim=pass header.d=" +
                domain + " header.s=mail";

        }).join("; ");

    const parsed = A.parse(value);

    assert.notEqual(parsed, null);
    assert.equal(parsed.results.length, count);

    return value;
}

function denseRspamd(count, distinct, offset = 0) {

    const value =
        "default: False [0.00 / 15.00]; " +
        Array.from({length: count}, (_, i) => {

            const domain = distinct
                ? `r${offset + i}.example.org`
                : FROM;

            return "R_DKIM_ALLOW(0.00)[" +
                domain + ":s=mail]";

        }).join("; ");

    const parsed = R.parse(value);

    assert.notEqual(parsed, null);
    assert.equal(parsed.symbols.length, count);

    return value;
}

const authDense = denseAuth(204, false);
const rspamdDense = denseRspamd(512, false);

const authDistinct = denseAuth(204, true);
const rspamdDistinct = denseRspamd(512, true);

const maxDistinctAuth = Array.from(
    {length: 32},
    (_, i) => denseAuth(204, true, i * 204)
);

const maxDistinctRspamd = Array.from(
    {length: 8},
    (_, i) => denseRspamd(512, true, i * 512)
);

const authPadded = AUTH + " (" +
    "x".repeat(32768 - AUTH.length - 3) + ")";

const rspamdPrefix =
    "default: False [0.00 / 15.00]; TEST(0.00)[";

const rspamdPadded = rspamdPrefix +
    "x".repeat(32768 - rspamdPrefix.length - 1) +
    "]";

assert.notEqual(A.parse(authPadded), null);
assert.notEqual(R.parse(rspamdPadded), null);

/*
 * Independent, unbounded reference.
 *
 * No observation budget.
 * No comparison cache.
 * No PSL resolution cache.
 *
 * Used only for synthetic regression fixtures.
 */

function referencePipeline(h) {

    const ar = A.inspectHeaders(h);
    const rr = R.inspectHeaders(h);

    const observations = [];

    function append(report, extractor) {

        for (const entry of report.entries) {

            if (!entry.parsed)
                continue;

            for (const item of extractor(entry.parsed)) {

                if (item.source === "rspamd" &&
                    item.method === "dmarc") {

                    item.policyRelation = L.comparePolicy(
                        FROM,
                        item.policyDomain,
                        psl
                    );
                }

                observations.push({
                    ...item,
                    headerIndex: entry.index,
                    alignment: L.compare(
                        FROM,
                        item.domain,
                        psl
                    )
                });
            }
        }
    }

    append(ar, I.fromAuthenticationResults);
    append(rr, I.fromRspamd);

    return {
        observations,
        trust: T.evaluate(h, CONFIG)
    };
}


function qualify(value, reference, budget) {

    assert.deepEqual(
        value.trust,
        reference.trust
    );

    assert.equal(
        value.trust.authenticationResults.trusted,
        false
    );

    assert.equal(
        value.trust.rspamd.trusted,
        false
    );

    assert.ok(
        value.potential >=
        reference.observations.length
    );

    assert.ok(
        value.cacheEntries <= budget + 1
    );

    if (value.potential > budget) {

        assert.equal(value.status, "limit");
        assert.equal(value.complete, false);

        assert.equal(
            value.reason,
            "OBSERVATION_BUDGET_EXCEEDED"
        );

        assert.equal(value.observations.length, 0);
        assert.equal(value.pslCalls, 0);
        assert.equal(value.resolutionHits, 0);
        assert.equal(value.cacheEntries, 0);

    } else {

        assert.deepEqual(
            value.observations,
            reference.observations
        );

        assert.ok(
            value.observations.length <= budget
        );

        assert.ok(
            value.pslCalls <= budget + 1
        );
    }

    if (
        value.parserStatus.authenticationResults
            === "limit" ||
        value.parserStatus.rspamd === "limit"
    ) {
        assert.equal(value.complete, false);
    }
}

console.log();

const BUDGET = 256;

assert.equal(Analysis.MAX_OBSERVATIONS, BUDGET);
assert.equal(Analysis.MAX_CACHE_ENTRIES, 257);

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

function checked(h, expectedStatus, potential) {

    const reference = referencePipeline(h);

    const actual = Analysis.analyze(
        h, FROM, CONFIG, psl
    );

    qualify(actual, reference, BUDGET);

    if (expectedStatus !== undefined)
        assert.equal(
            actual.status, expectedStatus
        );

    if (potential !== undefined)
        assert.equal(
            actual.potential, potential
        );

    assert.ok(actual.cacheEntries <= 257);

    return actual;
}

function limited(h, potential) {

    const value = checked(
        h, "limit", potential
    );

    assert.equal(value.complete, false);
    assert.equal(value.pslCalls, 0);
    assert.equal(value.resolutionHits, 0);
    assert.equal(value.cacheEntries, 0);
    assert.deepEqual(value.observations, []);

    assert.equal(
        value.reason,
        "OBSERVATION_BUDGET_EXCEEDED"
    );

    return value;
}

console.log("=== MIXED SOURCE BOUNDARIES ===");

for (const n of [255, 256, 257]) {

    test("mixed A-R/Rspamd potential " + n, () => {

        const h = headers(
            [denseAuth(128, true)],
            [denseRspamd(n - 128, true)]
        );

        if (n <= BUDGET) {

            const value = checked(
                h, "complete", n
            );

            assert.equal(
                value.observations.length, n
            );

            assert.equal(
                value.pslCalls, n + 1
            );

        } else {

            limited(h, n);
        }
    });
}

console.log();
console.log("=== SPF CONSERVATIVE ACCOUNTING ===");

const dualSPF =
    "mx.example.org; " +
    "spf=pass smtp.mailfrom=example.org " +
    "smtp.helo=mail.example.org";

for (const n of [253, 254, 255]) {

    test("dual SPF plus " + n + " symbols", () => {

        const h = headers(
            [dualSPF],
            [denseRspamd(n, true)]
        );

        if (n + 2 <= BUDGET) {

            const value = checked(
                h, "complete", n + 2
            );

            assert.equal(
                value.observations.length,
                n + 2
            );

        } else {

            limited(h, n + 2);
        }
    });
}

test("single SPF identity reserves two units", () => {

    const h = headers(
        ["mx.example.org; spf=pass " +
         "smtp.mailfrom=example.org"],
        [denseRspamd(255, true)]
    );

    limited(h, 257);
});

console.log();
console.log("=== ADVERSE RESULTS AT BOUNDARY ===");

function adverseRspamd(n) {

    return denseRspamd(n, false) +
        "; R_DKIM_REJECT(1.00)" +
        "[example.org:s=mail]";
}

test("adverse result at position 256 retained", () => {

    const h = headers(
        null, [adverseRspamd(255)]
    );

    const value = checked(
        h, "complete", 256
    );

    assert.equal(
        value.observations.length, 256
    );

    assert.equal(
        value.observations.at(-1).result,
        "fail"
    );
});

test("adverse result at position 257 limits all", () => {

    const h = headers(
        null, [adverseRspamd(256)]
    );

    limited(h, 257);
});

test("adverse result in final A-R header", () => {

    const adverse =
        "mx.example.org; dkim=fail " +
        "header.d=example.org header.s=mail";

    const h = headers(
        [
            denseAuth(128, false),
            denseAuth(128, false),
            adverse
        ],
        null
    );

    const value = limited(h, 257);

    assert.equal(
        value.trust.authenticationResults.status,
        "conflict"
    );
});

console.log();
console.log("=== UNSUPPORTED AND AUXILIARY RESULTS ===");

test("unsupported A-R method consumes budget", () => {

    const h = headers(
        ["mx.example.org; x-custom=pass"],
        [denseRspamd(256, false)]
    );

    const report = A.inspectHeaders(h);

    assert.equal(report.status, "ok");

    limited(h, 257);
});


test("invalid auxiliary symbol without brackets", () => {

    const value =
        "default: False [0.00 / 15.00]; " +
        Array(257)
            .fill("TEST(0.00)")
            .join("; ");

    const h = headers(null, [value]);

    assert.equal(R.parse(value), null);

    const actual = checked(h, "incomplete", 0);

    assert.equal(actual.complete, false);
    assert.equal(actual.pslCalls, 0);
    assert.equal(actual.observations.length, 0);

    assert.equal(
        actual.parserStatus.rspamd,
        "invalid"
    );

    assert.equal(
        actual.reason,
        "PARSER_INCOMPLETE"
    );
});

const auxiliaryVariants = [
    "TEST(0.00)[]",
    "TEST(0.00)[auxiliary]",
    "DKIM_TRACE(0.00)[example.org:+]",
    "DMARC_POLICY_ALLOW_WITH_FAILURES(0.00)[]"
];

for (const symbol of auxiliaryVariants) {

    for (const n of [255, 256, 257]) {

        test(
            "auxiliary " + symbol +
            " count=" + n,
            () => {

                const value =
                    "default: False [0.00 / 15.00]; " +
                    Array(n)
                        .fill(symbol)
                        .join("; ");

                const h = headers(null, [value]);

                const parsed = R.parse(value);

                assert.notEqual(parsed, null);
                assert.equal(parsed.symbols.length, n);

                const report = R.inspectHeaders(h);

                assert.equal(report.status, "ok");

                const reference = referencePipeline(h);

                assert.equal(
                    reference.observations.length,
                    0
                );

                if (n > BUDGET) {

                    limited(h, n);

                } else {

                    const actual = checked(
                        h, "complete", n
                    );

                    assert.equal(actual.complete, true);
                    assert.equal(actual.pslCalls, 0);
                    assert.equal(actual.cacheEntries, 0);

                    assert.equal(
                        actual.observations.length,
                        0
                    );
                }
            }
        );
    }
}

console.log();
console.log("=== INVALID AND PARTIAL REPORTS ===");

const malformedCases = [
    {
        name: "invalid A-R",
        h: headers([""], null)
    },
    {
        name: "invalid Rspamd",
        h: headers(null, [""])
    },
    {
        name: "partial A-R",
        h: headers([AUTH, ""], null)
    },
    {
        name: "partial Rspamd",
        h: headers(null, [RSPAMD, ""])
    },
    {
        name: "invalid A-R container",
        h: {
            "authentication-results": AUTH
        }
    },
    {
        name: "invalid Rspamd container",
        h: {
            "x-spamd-result": RSPAMD
        }
    },
    {
        name: "oversized A-R",
        h: headers(
            ["x".repeat(32769)],
            [RSPAMD]
        )
    },
    {
        name: "oversized Rspamd",
        h: headers(
            [AUTH],
            ["x".repeat(32769)]
        )
    },
    {
        name: "excessive A-R multiplicity",
        h: headers(
            Array(33).fill(AUTH),
            [RSPAMD]
        )
    },
    {
        name: "excessive Rspamd multiplicity",
        h: headers(
            [AUTH],
            Array(9).fill(RSPAMD)
        )
    }
];

for (const c of malformedCases) {

    test(c.name, () => {

        const value = checked(
            c.h, "incomplete"
        );

        assert.equal(value.complete, false);

        assert.equal(
            value.reason,
            "PARSER_INCOMPLETE"
        );
    });
}

test("partial report also exceeds budget", () => {

    const h = headers(
        [AUTH, ""],
        [denseRspamd(256, true)]
    );

    const value = limited(h, 260);

    assert.equal(
        value.parserStatus.authenticationResults,
        "partial"
    );

    assert.equal(
        value.trust.authenticationResults.status,
        "conflict"
    );
});

console.log();
console.log("=== MAXIMUM VOLUME AND CONFLICTS ===");

test("maximum dense repeated", () => {

    const h = headers(
        Array(32).fill(authDense),
        Array(8).fill(rspamdDense)
    );

    const value = limited(h, 10624);

    assert.equal(
        value.trust.authenticationResults.status,
        "conflict"
    );

    assert.equal(
        value.trust.rspamd.status,
        "conflict"
    );
});

test("maximum dense distinct", () => {

    const h = headers(
        maxDistinctAuth,
        maxDistinctRspamd
    );

    limited(h, 10624);
});

test("maximum padded volume remains complete", () => {

    const h = headers(
        Array(32).fill(authPadded),
        Array(8).fill(rspamdPadded)
    );

    const value = checked(
        h, "complete", 136
    );

    assert.equal(
        value.observations.length, 96
    );

    assert.equal(
        value.trust.authenticationResults.status,
        "conflict"
    );

    assert.equal(
        value.trust.rspamd.status,
        "conflict"
    );
});

console.log();
console.log("=== MESSAGE ISOLATION ===");

test("ordinary message after limited message", () => {

    const ordinary = headers(
        [AUTH], [RSPAMD]
    );

    const before = checked(
        ordinary, "complete", 7
    );

    limited(
        headers(
            maxDistinctAuth,
            maxDistinctRspamd
        ),
        10624
    );

    const after = checked(
        ordinary, "complete", 7
    );

    assert.deepEqual(after, before);
    assert.equal(after.pslCalls, 1);
});

test("no shared mutable alignment objects", () => {

    const h = headers([AUTH], [RSPAMD]);

    const first = checked(
        h, "complete", 7
    );

    const second = checked(
        h, "complete", 7
    );

    first.observations[0].alignment.status =
        "modified";

    assert.notEqual(
        second.observations[0].alignment.status,
        "modified"
    );

    assert.notEqual(
        first.observations[1].alignment.status,
        "modified"
    );

    assert.deepEqual(
        checked(h, "complete", 7),
        second
    );
});

test("absent headers after dense message", () => {

    limited(
        headers([authDense], [rspamdDense]),
        716
    );

    const value = checked(
        {}, "complete", 0
    );

    assert.equal(value.pslCalls, 0);
    assert.equal(value.cacheEntries, 0);
    assert.equal(value.observations.length, 0);

    assert.equal(
        value.trust.authenticationResults.status,
        "absent"
    );

    assert.equal(
        value.trust.rspamd.status,
        "absent"
    );
});

console.log();
console.log("=== BUDGET ROBUSTNESS SUMMARY ===");
console.log("Budget:", BUDGET);
console.log("Maximum cache entries:", BUDGET + 1);
console.log("Passed:", passed);
console.log("Failed:", failed);

assert.equal(passed + failed, 41);

if (failed !== 0)
    process.exitCode = 1;
