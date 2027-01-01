"use strict";

const assert = require("node:assert/strict");

const R = require("../js/mail-rspamd.js");
const I = require("../js/mail-auth-identities.js");

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function extract(args, symbol = "R_DKIM_REJECT") {

    const parsed = R.parse(
        "default: False [0.00 / 15.00]; " +
        symbol + "(0)[" + args + "]"
    );

    assert.ok(parsed);

    const observations = I.fromRspamd(parsed);

    assert.equal(observations.length, 1);

    return observations[0];
}

const cases = [

    [
        "real Rspamd equals separator",
        "example.org:s=pp1",
        "example.org",
        "pp1"
    ],

    [
        "real Rspamd mail selector",
        "example.net:s=mail",
        "example.net",
        "mail"
    ],

    [
        "equals separator uppercase domain",
        "EXAMPLE.ORG:s=mail",
        "example.org",
        "mail"
    ],

    [
        "equals separator subdomain",
        "smtp.example.org:s=mail",
        "smtp.example.org",
        "mail"
    ],

    [
        "equals separator dotted selector",
        "example.org:s=mail.prod",
        "example.org",
        "mail.prod"
    ],

    [
        "equals separator international domain",
        "xn--bcher-kva.de:s=mail",
        "xn--bcher-kva.de",
        "mail"
    ],

    [
        "colon separator compatibility",
        "example.org:s:mail",
        "example.org",
        "mail"
    ],

    [
        "colon separator dotted selector",
        "example.org:s:mail.prod",
        "example.org",
        "mail.prod"
    ],

    [
        "missing selector",
        "example.org:s=",
        null,
        null
    ],

    [
        "missing domain",
        ":s=mail",
        null,
        null
    ],

    [
        "unknown identity marker",
        "example.org:x=mail",
        null,
        null
    ],

    [
        "double equals separator",
        "example.org:s==mail",
        null,
        null
    ],

    [
        "mixed separator",
        "example.org:s:=mail",
        null,
        null
    ],

    [
        "multiple DKIM identities",
        "example.org:s=mail,example.net:s=test",
        null,
        null
    ],

    [
        "additional field",
        "example.org:s=mail:x=test",
        null,
        null
    ],

    [
        "leading whitespace",
        " example.org:s=mail",
        null,
        null
    ],

    [
        "trailing whitespace",
        "example.org:s=mail ",
        null,
        null
    ],

    [
        "embedded whitespace",
        "example.org:s=ma il",
        null,
        null
    ],

    [
        "mailbox instead of domain",
        "user@example.org:s=mail",
        null,
        null
    ],

    [
        "IPv4 instead of domain",
        "192.0.2.10:s=mail",
        null,
        null
    ],

    [
        "IPv6 instead of domain",
        "2001:db8::1:s=mail",
        null,
        null
    ],

    [
        "invalid DNS label",
        "-example.org:s=mail",
        null,
        null
    ],

    [
        "empty arguments",
        "",
        null,
        null
    ]
];

for (const [
    name,
    args,
    domain,
    selector
] of cases) {

    test(name, () => {

        const item = extract(args);

        assert.equal(item.source, "rspamd");
        assert.equal(item.method, "dkim");
        assert.equal(item.result, "fail");
        assert.equal(item.symbol, "R_DKIM_REJECT");

        assert.equal(item.domain, domain);
        assert.equal(item.selector, selector);

        assert.equal(
            item.identityType,
            domain ? "header.d" : null
        );
    });
}

test("equals separator with DKIM allow", () => {

    const item = extract(
        "example.org:s=mail",
        "R_DKIM_ALLOW"
    );

    assert.equal(item.result, "pass");
    assert.equal(item.domain, "example.org");
    assert.equal(item.selector, "mail");
});

test("DKIM failure retained for unknown format", () => {

    const item = extract("unrecognized-format");

    assert.equal(item.result, "fail");
    assert.equal(item.domain, null);
    assert.equal(item.selector, null);
});

test("DKIM trace remains auxiliary", () => {

    const parsed = R.parse(
        "default: False [0.00 / 15.00]; " +
        "DKIM_TRACE(0)[example.org:-]"
    );

    assert.ok(parsed);

    assert.deepEqual(
        I.fromRspamd(parsed),
        []
    );
});

test("multiple separate DKIM symbols preserved", () => {

    const parsed = R.parse(
        "default: False [0.00 / 15.00]; " +
        "R_DKIM_ALLOW(0)[example.org:s=first]; " +
        "R_DKIM_REJECT(0)[example.net:s=second]"
    );

    assert.ok(parsed);

    const observations = I.fromRspamd(parsed);

    assert.deepEqual(
        observations.map(item => [
            item.result,
            item.domain,
            item.selector
        ]),
        [
            ["pass", "example.org", "first"],
            ["fail", "example.net", "second"]
        ]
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
