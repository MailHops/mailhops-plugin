"use strict";

const assert = require("node:assert/strict");

const I = require("../js/mail-auth-identities.js");

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function auth(method, result, properties = {}) {

    return I.fromAuthenticationResults({
        results: [
            { method, result, properties }
        ]
    });
}

function rspamd(name, args) {

    return I.fromRspamd({
        symbols: [
            {
                name,
                score: 0,
                arguments: args
            }
        ]
    });
}

function spf(value) {

    const observations = auth(
        "spf",
        "pass",
        { "smtp.mailfrom": value }
    );

    assert.equal(observations.length, 1);

    return observations[0];
}

function dkim(value) {

    const observations = rspamd(
        "R_DKIM_REJECT",
        value
    );

    assert.equal(observations.length, 1);

    return observations[0];
}

test("identity length constant", () => {
    assert.equal(I.MAX_IDENTITY_LENGTH, 1024);
});

test("authentication result limit constant", () => {
    assert.equal(I.MAX_AUTH_RESULTS, 2048);
});

test("Rspamd symbol limit constant", () => {
    assert.equal(I.MAX_RSPAMD_SYMBOLS, 512);
});

test("maximum authentication result count", () => {

    const item = {
        method: "spf",
        result: "pass",
        properties: {
            "smtp.mailfrom": "example.org"
        }
    };

    const observations =
        I.fromAuthenticationResults({
            results: Array(2048).fill(item)
        });

    assert.equal(observations.length, 2048);
});

test("excessive authentication result count", () => {

    const item = {
        method: "spf",
        result: "pass",
        properties: {
            "smtp.mailfrom": "example.org"
        }
    };

    assert.deepEqual(
        I.fromAuthenticationResults({
            results: Array(2049).fill(item)
        }),
        []
    );
});

test("maximum Rspamd symbol count", () => {

    const item = {
        name: "R_SPF_ALLOW",
        arguments: ""
    };

    assert.equal(
        I.fromRspamd({
            symbols: Array(512).fill(item)
        }).length,
        512
    );
});

test("excessive Rspamd symbol count", () => {

    const item = {
        name: "R_SPF_ALLOW",
        arguments: ""
    };

    assert.deepEqual(
        I.fromRspamd({
            symbols: Array(513).fill(item)
        }),
        []
    );
});

test("invalid authentication result container", () => {

    for (const value of [
        null,
        {},
        { results: null },
        { results: "spf=pass" },
        { results: {} }
    ]) {

        assert.deepEqual(
            I.fromAuthenticationResults(value),
            []
        );
    }
});

test("invalid Rspamd symbol container", () => {

    for (const value of [
        null,
        {},
        { symbols: null },
        { symbols: "R_SPF_ALLOW" },
        { symbols: {} }
    ]) {

        assert.deepEqual(
            I.fromRspamd(value),
            []
        );
    }
});

test("invalid authentication result entries", () => {

    assert.deepEqual(
        I.fromAuthenticationResults({
            results: [
                null,
                false,
                42,
                "spf",
                {},
                { method: "spf" },
                { method: "spf", result: 42 }
            ]
        }),
        []
    );
});

test("invalid Rspamd symbol entries", () => {

    assert.deepEqual(
        I.fromRspamd({
            symbols: [
                null,
                false,
                42,
                "R_SPF_ALLOW",
                {},
                { name: 42 }
            ]
        }),
        []
    );
});

test("prototype names are not Rspamd symbols", () => {

    for (const name of [
        "__proto__",
        "constructor",
        "toString",
        "hasOwnProperty"
    ]) {

        assert.deepEqual(
            rspamd(name, ""),
            []
        );
    }
});

test("inherited SPF identity ignored", () => {

    const properties = Object.create({
        "smtp.mailfrom": "example.org"
    });

    const item = auth(
        "spf",
        "pass",
        properties
    )[0];

    assert.equal(item.domain, null);
    assert.equal(item.identityType, null);
});

test("oversized SPF identity", () => {

    const value =
        "a".repeat(1025) + "@example.org";

    assert.equal(spf(value).domain, null);
});

test("very large SPF identity", () => {

    const value =
        "a".repeat(1000000) + "@example.org";

    assert.equal(spf(value).domain, null);
});

test("oversized DKIM argument", () => {

    const item = dkim(
        "example.org:s=" + "a".repeat(1025)
    );

    assert.equal(item.domain, null);
    assert.equal(item.selector, null);
});

test("very large DKIM argument", () => {

    const item = dkim(
        "example.org:s=" + "a".repeat(1000000)
    );

    assert.equal(item.domain, null);
    assert.equal(item.selector, null);
});

test("oversized DMARC argument", () => {

    const item = rspamd(
        "DMARC_POLICY_ALLOW",
        "a".repeat(1025) + ".org,none"
    )[0];

    assert.equal(item.domain, null);
    assert.equal(item.policy, null);
});

test("control characters in SPF identity", () => {

    for (const character of [
        "\x00", "\r", "\n", "\t", "\x7f"
    ]) {

        assert.equal(
            spf(
                "user" + character + "@example.org"
            ).domain,
            null
        );
    }
});

test("control characters in DKIM argument", () => {

    for (const character of [
        "\x00", "\r", "\n", "\t", "\x7f"
    ]) {

        const item = dkim(
            "example.org:s=mail" + character
        );

        assert.equal(item.domain, null);
        assert.equal(item.selector, null);
    }
});

test("non-string SPF identities", () => {

    for (const value of [
        null, 42, true, {}, []
    ]) {

        assert.equal(spf(value).domain, null);
    }
});

test("non-string DKIM arguments", () => {

    for (const value of [
        null, 42, true, {}, []
    ]) {

        const item = dkim(value);

        assert.equal(item.domain, null);
        assert.equal(item.selector, null);
    }
});

test("multiple mailbox separators rejected", () => {

    assert.equal(
        spf("user@@example.org").domain,
        null
    );
});

test("empty mailbox local part rejected", () => {

    assert.equal(
        spf("@example.org").domain,
        null
    );
});

test("empty mailbox domain rejected", () => {

    assert.equal(
        spf("user@").domain,
        null
    );
});

test("null reverse path preserved as unknown", () => {

    const item = spf("<>");

    assert.equal(item.domain, null);

    assert.equal(
        item.identityType,
        "smtp.mailfrom"
    );
});

test("valid dot-atom mailbox", () => {

    assert.equal(
        spf("first.last+tag@example.org").domain,
        "example.org"
    );
});

test("leading dot in mailbox rejected", () => {

    assert.equal(
        spf(".user@example.org").domain,
        null
    );
});

test("trailing dot in mailbox rejected", () => {

    assert.equal(
        spf("user.@example.org").domain,
        null
    );
});

test("consecutive mailbox dots rejected", () => {

    assert.equal(
        spf("first..last@example.org").domain,
        null
    );
});

test("unbalanced quoted mailbox rejected", () => {

    assert.equal(
        spf("\"user@example.org").domain,
        null
    );
});

test("ambiguous mailbox punctuation rejected", () => {

    for (const value of [
        "user(comment)@example.org",
        "user,other@example.org",
        "user;other@example.org",
        "user:other@example.org"
    ]) {

        assert.equal(spf(value).domain, null);
    }
});

test("valid maximum DKIM selector label", () => {

    const selector = "a".repeat(63);

    const item = dkim(
        "example.org:s=" + selector
    );

    assert.equal(item.domain, "example.org");
    assert.equal(item.selector, selector);
});

test("excessive DKIM selector label", () => {

    const item = dkim(
        "example.org:s=" + "a".repeat(64)
    );

    assert.equal(item.selector, null);
});

test("malformed DKIM selectors not returned", () => {

    for (const selector of [
        "-mail",
        "mail-",
        "mail..prod",
        ".mail",
        "mail.",
        "user@example.net"
    ]) {

        const item = dkim(
            "example.org:s=" + selector
        );

        assert.equal(item.selector, null);
    }
});

test("multiple DMARC identities rejected", () => {

    const item = rspamd(
        "DMARC_POLICY_ALLOW",
        "example.org,none,example.net,reject"
    )[0];

    assert.equal(item.domain, null);
    assert.equal(item.policy, null);
});

test("unknown DMARC policy rejected", () => {

    const item = rspamd(
        "DMARC_POLICY_ALLOW",
        "example.org,unknown"
    )[0];

    assert.equal(item.domain, null);
    assert.equal(item.policy, null);
});

test("mailbox local part excluded from output", () => {

    const item = spf(
        "private-local-part@example.org"
    );

    assert.equal(item.domain, "example.org");

    assert.equal(
        JSON.stringify(item).includes(
            "private-local-part"
        ),
        false
    );
});

test("raw Rspamd IP excluded from output", () => {

    const item = rspamd(
        "R_SPF_ALLOW",
        "+ip4:192.0.2.10"
    )[0];

    assert.equal(item.domain, null);

    assert.equal(
        JSON.stringify(item).includes(
            "192.0.2.10"
        ),
        false
    );
});

test("frozen authentication input unchanged", () => {

    const properties = Object.freeze({
        "smtp.mailfrom": "user@example.org"
    });

    const item = Object.freeze({
        method: "spf",
        result: "pass",
        properties
    });

    const input = Object.freeze({
        results: Object.freeze([item])
    });

    const before = JSON.stringify(input);

    const output =
        I.fromAuthenticationResults(input);

    assert.equal(
        output[0].domain,
        "example.org"
    );

    assert.equal(
        JSON.stringify(input),
        before
    );
});

test("frozen Rspamd input unchanged", () => {

    const symbol = Object.freeze({
        name: "R_DKIM_REJECT",
        score: 0,
        arguments: "example.org:s=mail"
    });

    const input = Object.freeze({
        symbols: Object.freeze([symbol])
    });

    const before = JSON.stringify(input);

    const output = I.fromRspamd(input);

    assert.equal(
        output[0].domain,
        "example.org"
    );

    assert.equal(
        JSON.stringify(input),
        before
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
console.log(`${passed} passed, ${failed} failed`);

if (failed)
    process.exitCode = 1;
