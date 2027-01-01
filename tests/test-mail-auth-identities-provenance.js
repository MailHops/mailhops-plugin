"use strict";

const assert = require("node:assert/strict");

const A = require("../js/mail-auth.js");
const R = require("../js/mail-rspamd.js");
const I = require("../js/mail-auth-identities.js");

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function auth(text) {

    const parsed = A.parse(
        "mx.example.org; " + text
    );

    assert.ok(parsed);

    return I.fromAuthenticationResults(parsed);
}

function rspamd(text) {

    const parsed = R.parse(
        "default: False [0.00 / 15.00]; " +
        text
    );

    assert.ok(parsed);

    return I.fromRspamd(parsed);
}

test("single SPF result index", () => {

    const o = auth(
        "spf=pass smtp.mailfrom=user@example.org"
    );

    assert.equal(o[0].resultIndex, 0);
});

test("SPF MAIL FROM and HELO share result index", () => {

    const o = auth(
        "spf=pass smtp.mailfrom=user@example.org " +
        "smtp.helo=relay.example.net"
    );

    assert.equal(o.length, 2);

    assert.deepEqual(
        o.map(x => x.resultIndex),
        [0, 0]
    );
});

test("independent SPF results have distinct indices", () => {

    const o = auth(
        "spf=pass smtp.mailfrom=example.org; " +
        "spf=fail smtp.helo=example.net"
    );

    assert.deepEqual(
        o.map(x => x.resultIndex),
        [0, 1]
    );
});

test("SPF index preserves ignored methods", () => {

    const o = auth(
        "arc=pass; " +
        "spf=pass smtp.mailfrom=example.org; " +
        "iprev=pass; " +
        "spf=fail smtp.helo=example.net"
    );

    assert.deepEqual(
        o.map(x => x.resultIndex),
        [1, 3]
    );
});

test("DKIM signatures have distinct indices", () => {

    const o = auth(
        "dkim=fail header.d=example.org; " +
        "dkim=pass header.d=example.net"
    );

    assert.deepEqual(
        o.map(x => x.resultIndex),
        [0, 1]
    );
});

test("DMARC results preserve original indices", () => {

    const o = auth(
        "spf=pass smtp.mailfrom=example.org; " +
        "dmarc=pass header.from=example.org; " +
        "dmarc=fail header.from=example.org"
    );

    assert.deepEqual(
        o.map(x => x.resultIndex),
        [0, 1, 2]
    );
});

test("SPF without identity retains result index", () => {

    const o = auth("spf=none");

    assert.equal(o[0].resultIndex, 0);
});

test("invalid result entries do not renumber indices", () => {

    const o = I.fromAuthenticationResults({
        results: [
            null,
            {},
            {
                method: "spf",
                result: "pass",
                properties: {
                    "smtp.mailfrom": "example.org"
                }
            }
        ]
    });

    assert.equal(o.length, 1);
    assert.equal(o[0].resultIndex, 2);
});

test("valid MAIL FROM is not null reverse path", () => {

    const o = auth(
        "spf=pass smtp.mailfrom=user@example.org"
    );

    assert.equal(o[0].nullReversePath, false);
});

test("domain MAIL FROM is not null reverse path", () => {

    const o = auth(
        "spf=pass smtp.mailfrom=example.org"
    );

    assert.equal(o[0].nullReversePath, false);
});

test("explicit null reverse path shared with HELO", () => {

    const o = auth(
        'spf=pass smtp.mailfrom="<>" ' +
        "smtp.helo=relay.example.org"
    );

    assert.equal(o.length, 2);

    assert.deepEqual(
        o.map(x => x.nullReversePath),
        [true, true]
    );
});

test("nonempty reverse path shared with HELO", () => {

    const o = auth(
        "spf=pass smtp.mailfrom=example.org " +
        "smtp.helo=relay.example.net"
    );

    assert.deepEqual(
        o.map(x => x.nullReversePath),
        [false, false]
    );
});

test("HELO alone does not establish null reverse path", () => {

    const o = auth(
        "spf=pass smtp.helo=relay.example.org"
    );

    assert.equal(o[0].nullReversePath, null);
});

test("invalid MAIL FROM does not establish null reverse path", () => {

    const o = auth(
        "spf=pass smtp.mailfrom=.user@example.org " +
        "smtp.helo=relay.example.net"
    );

    assert.deepEqual(
        o.map(x => x.nullReversePath),
        [null, null]
    );
});

test("Rspamd symbols preserve original indices", () => {

    const o = rspamd(
        "BAYES_SPAM(1)[]; " +
        "R_SPF_ALLOW(0)[]; " +
        "DKIM_TRACE(0)[example.org:-]; " +
        "R_DKIM_REJECT(0)[example.org:s=mail]; " +
        "DMARC_POLICY_ALLOW(0)[example.org,none]"
    );

    assert.deepEqual(
        o.map(x => x.symbolIndex),
        [1, 3, 4]
    );
});

test("invalid Rspamd entries do not renumber indices", () => {

    const o = I.fromRspamd({
        symbols: [
            null,
            {},
            {
                name: "R_SPF_ALLOW",
                arguments: ""
            }
        ]
    });

    assert.equal(o.length, 1);
    assert.equal(o[0].symbolIndex, 2);
});

test("Authentication-Results does not invent symbol index", () => {

    const o = auth(
        "dkim=pass header.d=example.org"
    );

    assert.equal(
        Object.hasOwn(o[0], "symbolIndex"),
        false
    );
});

test("Rspamd does not invent result index", () => {

    const o = rspamd(
        "R_SPF_ALLOW(0)[]"
    );

    assert.equal(
        Object.hasOwn(o[0], "resultIndex"),
        false
    );
});

test("DKIM and DMARC do not invent reverse path", () => {

    const o = auth(
        "dkim=pass header.d=example.org; " +
        "dmarc=pass header.from=example.org"
    );

    for (const item of o) {

        assert.equal(
            Object.hasOwn(item, "nullReversePath"),
            false
        );
    }
});

test("extraction does not invent header index or trust", () => {

    const observations = [
        ...auth(
            "spf=pass smtp.mailfrom=example.org"
        ),
        ...rspamd(
            "R_SPF_ALLOW(0)[]"
        )
    ];

    for (const item of observations) {

        for (const key of [
            "headerIndex",
            "trusted",
            "authenticated",
            "risk",
            "level"
        ]) {

            assert.equal(
                Object.hasOwn(item, key),
                false
            );
        }
    }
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
        console.error(
            "FAIL:", name + ":",
            error.message
        );
    }
}

console.log(
    `\n${passed} passed, ${failed} failed`
);

if (failed)
    process.exitCode = 1;
