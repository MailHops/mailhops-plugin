"use strict";

const assert = require("node:assert/strict");

const A = require("../js/mail-auth.js");
const R = require("../js/mail-rspamd.js");

let I = null;
let loadError = null;

try {
    I = require("../js/mail-auth-identities.js");
} catch (error) {
    loadError = error;
}

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function auth(body) {

    if (loadError)
        throw loadError;

    const parsed = A.parse(
        "mx.example.net; " + body
    );

    assert.ok(parsed);

    const result =
        I.fromAuthenticationResults(parsed);

    assert.ok(Array.isArray(result));

    return result;
}

function rspamd(body) {

    if (loadError)
        throw loadError;

    const parsed = R.parse(
        "default: False [0.00 / 15.00]; " +
        body
    );

    assert.ok(parsed);

    const result = I.fromRspamd(parsed);

    assert.ok(Array.isArray(result));

    return result;
}

function check(
    observation,
    source,
    method,
    result,
    domain
) {

    assert.ok(observation);

    assert.equal(observation.source, source);
    assert.equal(observation.method, method);
    assert.equal(observation.result, result);
    assert.equal(observation.domain, domain);
}

const authCases = [

    [
        "SPF mailbox domain",
        "spf=pass smtp.mailfrom=user@example.org",
        "spf", "pass", "example.org",
        "smtp.mailfrom"
    ],

    [
        "SPF domain only",
        "spf=pass smtp.mailfrom=example.org",
        "spf", "pass", "example.org",
        "smtp.mailfrom"
    ],

    [
        "SPF uppercase domain",
        "spf=pass smtp.mailfrom=user@EXAMPLE.ORG",
        "spf", "pass", "example.org",
        "smtp.mailfrom"
    ],

    [
        "SPF HELO only",
        "spf=pass smtp.helo=mail.example.org",
        "spf", "pass", "mail.example.org",
        "smtp.helo"
    ],

    [
        "SPF missing identity",
        "spf=pass",
        "spf", "pass", null,
        null
    ],

    [
        "SPF null reverse path",
        'spf=pass smtp.mailfrom="<>"',
        "spf", "pass", null,
        "smtp.mailfrom"
    ],

    [
        "SPF fail",
        "spf=fail smtp.mailfrom=user@example.org",
        "spf", "fail", "example.org",
        "smtp.mailfrom"
    ],

    [
        "SPF softfail",
        "spf=softfail smtp.mailfrom=example.org",
        "spf", "softfail", "example.org",
        "smtp.mailfrom"
    ],

    [
        "SPF temporary error",
        "spf=temperror smtp.mailfrom=example.org",
        "spf", "temperror", "example.org",
        "smtp.mailfrom"
    ],

    [
        "SPF permanent error",
        "spf=permerror smtp.mailfrom=example.org",
        "spf", "permerror", "example.org",
        "smtp.mailfrom"
    ],

    [
        "SPF IPv4 rejected as domain",
        "spf=pass smtp.mailfrom=192.0.2.10",
        "spf", "pass", null,
        "smtp.mailfrom"
    ],

    [
        "SPF malformed mailbox",
        "spf=pass smtp.mailfrom=user@@example.org",
        "spf", "pass", null,
        "smtp.mailfrom"
    ],

    [
        "DKIM signing domain",
        "dkim=pass header.d=example.org",
        "dkim", "pass", "example.org",
        "header.d"
    ],

    [
        "DKIM failed signature",
        "dkim=fail header.d=example.org",
        "dkim", "fail", "example.org",
        "header.d"
    ],

    [
        "DKIM missing signing domain",
        "dkim=pass",
        "dkim", "pass", null,
        null
    ],

    [
        "DKIM header.i is not signing domain",
        "dkim=pass header.i=user@example.org",
        "dkim", "pass", null,
        null
    ],

    [
        "DKIM international domain",
        "dkim=pass header.d=xn--bcher-kva.de",
        "dkim", "pass", "xn--bcher-kva.de",
        "header.d"
    ],

    [
        "DKIM invalid signing domain",
        "dkim=pass header.d=-example.org",
        "dkim", "pass", null,
        "header.d"
    ],

    [
        "DKIM mailbox is not signing domain",
        "dkim=pass header.d=user@example.org",
        "dkim", "pass", null,
        "header.d"
    ],

    [
        "DMARC pass",
        "dmarc=pass header.from=example.org",
        "dmarc", "pass", "example.org",
        "header.from"
    ],

    [
        "DMARC fail",
        "dmarc=fail header.from=example.org",
        "dmarc", "fail", "example.org",
        "header.from"
    ],

    [
        "DMARC missing identity",
        "dmarc=pass",
        "dmarc", "pass", null,
        null
    ],

    [
        "DMARC mailbox rejected",
        "dmarc=pass header.from=user@example.org",
        "dmarc", "pass", null,
        "header.from"
    ],

    [
        "DMARC policy comment not interpreted",
        "dmarc=pass (policy=quarantine) " +
        "header.from=example.org",
        "dmarc", "pass", "example.org",
        "header.from"
    ]
];

for (const [
    name, body, method, result,
    domain, identityType
] of authCases) {

    test(name, () => {

        const observations = auth(body);

        assert.equal(observations.length, 1);

        const observation = observations[0];

        check(
            observation,
            "authentication-results",
            method,
            result,
            domain
        );

        assert.equal(
            observation.identityType,
            identityType
        );
    });
}

test("SPF MAIL FROM and HELO remain separate", () => {

    const observations = auth(
        "spf=pass smtp.mailfrom=user@example.org " +
        "smtp.helo=relay.example.net"
    );

    assert.equal(observations.length, 2);

    assert.deepEqual(
        observations.map(o => [
            o.identityType,
            o.domain
        ]),
        [
            ["smtp.mailfrom", "example.org"],
            ["smtp.helo", "relay.example.net"]
        ]
    );
});

test("SPF null reverse path preserves HELO", () => {

    const observations = auth(
        'spf=pass smtp.mailfrom="<>" ' +
        "smtp.helo=mail.example.org"
    );

    assert.equal(observations.length, 2);

    assert.deepEqual(
        observations.map(o => [
            o.identityType,
            o.domain
        ]),
        [
            ["smtp.mailfrom", null],
            ["smtp.helo", "mail.example.org"]
        ]
    );
});

test("multiple DKIM signatures preserved", () => {

    const observations = auth(
        "dkim=fail header.d=example.org " +
        "header.s=first; " +
        "dkim=pass header.d=example.net " +
        "header.s=second; " +
        "dkim=pass header.d=mail.example.org " +
        "header.s=third"
    );

    assert.equal(observations.length, 3);

    assert.deepEqual(
        observations.map(o => [
            o.result,
            o.domain,
            o.selector
        ]),
        [
            ["fail", "example.org", "first"],
            ["pass", "example.net", "second"],
            ["pass", "mail.example.org", "third"]
        ]
    );
});

test("DKIM header.d takes precedence over header.i", () => {

    const observations = auth(
        "dkim=pass header.d=example.org " +
        "header.i=user@mail.example.org"
    );

    assert.equal(observations.length, 1);

    assert.equal(
        observations[0].domain,
        "example.org"
    );
});

test("contradictory DMARC results preserved", () => {

    const observations = auth(
        "dmarc=pass header.from=example.org; " +
        "dmarc=fail header.from=example.org"
    );

    assert.deepEqual(
        observations.map(o => o.result),
        ["pass", "fail"]
    );
});

test("unrelated authentication methods ignored", () => {

    assert.deepEqual(
        auth("arc=pass; iprev=pass"),
        []
    );
});

test("Authentication-Results none", () => {

    assert.deepEqual(auth("none"), []);
});

test("DMARC policy not invented from comment", () => {

    const observation = auth(
        "dmarc=pass (policy=reject) " +
        "header.from=example.org"
    )[0];

    assert.equal(observation.result, "pass");

    assert.equal(
        observation.policy ?? null,
        null
    );
});

const rspamdCases = [

    [
        "Rspamd SPF allow IPv4",
        "R_SPF_ALLOW(0)[+ip4:192.0.2.10]",
        "R_SPF_ALLOW",
        "spf", "pass", null
    ],

    [
        "Rspamd SPF allow IPv6",
        "R_SPF_ALLOW(0)[+ip6:2001:db8::1]",
        "R_SPF_ALLOW",
        "spf", "pass", null
    ],

    [
        "Rspamd SPF fail",
        "R_SPF_FAIL(0)[]",
        "R_SPF_FAIL",
        "spf", "fail", null
    ],

    [
        "Rspamd SPF softfail",
        "R_SPF_SOFTFAIL(0)[]",
        "R_SPF_SOFTFAIL",
        "spf", "softfail", null
    ],

    [
        "Rspamd SPF neutral",
        "R_SPF_NEUTRAL(0)[]",
        "R_SPF_NEUTRAL",
        "spf", "neutral", null
    ],

    [
        "Rspamd SPF DNS failure",
        "R_SPF_DNSFAIL(0)[]",
        "R_SPF_DNSFAIL",
        "spf", "temperror", null
    ],

    [
        "Rspamd SPF permanent failure",
        "R_SPF_PERMFAIL(0)[]",
        "R_SPF_PERMFAIL",
        "spf", "permerror", null
    ],

    [
        "Rspamd SPF not available",
        "R_SPF_NA(0)[]",
        "R_SPF_NA",
        "spf", "none", null
    ],

    [
        "Rspamd SPF plusall",
        "R_SPF_PLUSALL(4)[]",
        "R_SPF_PLUSALL",
        "spf", "plusall", null
    ],

    [
        "Rspamd DKIM allow",
        "R_DKIM_ALLOW(0)[example.org:s:mail]",
        "R_DKIM_ALLOW",
        "dkim", "pass", "example.org"
    ],

    [
        "Rspamd DKIM reject",
        "R_DKIM_REJECT(0)[example.org:s:mail]",
        "R_DKIM_REJECT",
        "dkim", "fail", "example.org"
    ],

    [
        "Rspamd DKIM temporary failure",
        "R_DKIM_TEMPFAIL(0)[]",
        "R_DKIM_TEMPFAIL",
        "dkim", "temperror", null
    ],

    [
        "Rspamd DKIM permanent failure",
        "R_DKIM_PERMFAIL(0)[]",
        "R_DKIM_PERMFAIL",
        "dkim", "permerror", null
    ],

    [
        "Rspamd DKIM not available",
        "R_DKIM_NA(0)[]",
        "R_DKIM_NA",
        "dkim", "none", null
    ],

    [
        "Rspamd DKIM missing arguments",
        "R_DKIM_ALLOW(0)[]",
        "R_DKIM_ALLOW",
        "dkim", "pass", null
    ],

    [
        "Rspamd DMARC allow",
        "DMARC_POLICY_ALLOW(0)[example.org,none]",
        "DMARC_POLICY_ALLOW",
        "dmarc", "pass", null
    ],

    [
        "Rspamd DMARC quarantine",
        "DMARC_POLICY_QUARANTINE(0)" +
        "[example.org,quarantine]",
        "DMARC_POLICY_QUARANTINE",
        "dmarc", "quarantine", null
    ],

    [
        "Rspamd DMARC reject",
        "DMARC_POLICY_REJECT(0)[example.org,reject]",
        "DMARC_POLICY_REJECT",
        "dmarc", "reject", null
    ],

    [
        "Rspamd DMARC softfail",
        "DMARC_POLICY_SOFTFAIL(0)[example.org,none]",
        "DMARC_POLICY_SOFTFAIL",
        "dmarc", "softfail", null
    ],

    [
        "Rspamd DMARC missing arguments",
        "DMARC_POLICY_ALLOW(0)[]",
        "DMARC_POLICY_ALLOW",
        "dmarc", "pass", null
    ]
];

// Rspamd DMARC policy metadata is not an authenticated
// header.from identity.
for (const [symbol, result, policy] of [
    ["DMARC_POLICY_ALLOW", "pass", "none"],
    ["DMARC_POLICY_QUARANTINE", "quarantine", "quarantine"],
    ["DMARC_POLICY_REJECT", "reject", "reject"],
    ["DMARC_POLICY_SOFTFAIL", "softfail", "none"]
]) {
    test("Rspamd DMARC policy metadata: " + result, () => {
        const observations = rspamd(
            symbol + "(0)[example.org," + policy + "]"
        );

        assert.equal(observations.length, 1);

        const o = observations[0];

        assert.equal(o.source, "rspamd");
        assert.equal(o.method, "dmarc");
        assert.equal(o.result, result);
        assert.equal(o.domain, null);
        assert.equal(o.identityType, null);
        assert.equal(o.policyDomain, "example.org");
        assert.equal(o.policy, policy);
        assert.equal(o.metadataStatus, "valid");
    });
}

test("Rspamd DMARC missing policy metadata", () => {
    const observations = rspamd("DMARC_POLICY_ALLOW(0)[]");

    assert.equal(observations.length, 1);

    const o = observations[0];

    assert.equal(o.result, "pass");
    assert.equal(o.domain, null);
    assert.equal(o.identityType, null);
    assert.equal(o.policyDomain, null);
    assert.equal(o.policy, null);
    assert.equal(o.metadataStatus, "invalid");
});

for (const [
    name, body, symbol,
    method, result, domain
] of rspamdCases) {

    test(name, () => {

        const observations = rspamd(body);

        assert.equal(observations.length, 1);

        const observation = observations[0];

        check(
            observation,
            "rspamd",
            method,
            result,
            domain
        );

        assert.equal(
            observation.symbol,
            symbol
        );
    });
}

test("Rspamd DKIM selector preserved", () => {

    const observation = rspamd(
        "R_DKIM_ALLOW(0)[example.org:s:mail]"
    )[0];

    assert.equal(
        observation.selector,
        "mail"
    );
});

test("Rspamd DMARC policy separate from result", () => {

    const observation = rspamd(
        "DMARC_POLICY_ALLOW(0)" +
        "[example.org,quarantine]"
    )[0];

    assert.equal(observation.result, "pass");
    assert.equal(observation.policy, "quarantine");
});

test("Rspamd auxiliary symbols not independent verdicts", () => {

    const observations = rspamd(
        "DMARC_POLICY_ALLOW_WITH_FAILURES(0)[]; " +
        "DKIM_TRACE(0)[example.org:-]"
    );

    assert.deepEqual(observations, []);
});

test("Rspamd auxiliary symbols do not duplicate results", () => {

    const observations = rspamd(
        "DMARC_POLICY_ALLOW_WITH_FAILURES(0)[]; " +
        "DMARC_POLICY_ALLOW(0)[example.org,none]; " +
        "R_DKIM_REJECT(0)[example.org:s:mail]; " +
        "DKIM_TRACE(0)[example.org:-]"
    );

    assert.equal(observations.length, 2);

    assert.deepEqual(
        observations.map(o => o.result),
        ["pass", "fail"]
    );
});

test("Rspamd unrelated symbols ignored", () => {

    assert.deepEqual(
        rspamd(
            "BAYES_SPAM(4)[99.00%]; " +
            "MIME_HTML_ONLY(0.2)[]"
        ),
        []
    );
});

test("Rspamd fake symbol inside arguments ignored", () => {

    assert.deepEqual(
        rspamd(
            "CUSTOM(0)[R_SPF_ALLOW(0)[]]"
        ),
        []
    );
});

test("Rspamd contradictory DMARC results preserved", () => {

    const observations = rspamd(
        "DMARC_POLICY_ALLOW(0)[example.org,none]; " +
        "DMARC_POLICY_REJECT(2)[example.org,reject]"
    );

    assert.deepEqual(
        observations.map(o => o.result),
        ["pass", "reject"]
    );
});

test("Rspamd score does not determine result", () => {

    const observations = rspamd(
        "R_SPF_ALLOW(5)[]; R_SPF_FAIL(0)[]"
    );

    assert.deepEqual(
        observations.map(o => o.result),
        ["pass", "fail"]
    );
});

test("no mailbox local part in extracted observations", () => {

    const observations = auth(
        "spf=pass " +
        "smtp.mailfrom=private-local-part@example.org; " +
        "dkim=pass header.d=example.org " +
        "header.i=private-local-part@example.org"
    );

    assert.equal(
        JSON.stringify(observations)
            .includes("private-local-part"),
        false
    );
});

test("no raw Rspamd IP address in observations", () => {

    const observations = rspamd(
        "R_SPF_ALLOW(0)[+ip4:192.0.2.10]"
    );

    assert.equal(
        JSON.stringify(observations)
            .includes("192.0.2.10"),
        false
    );
});

test("no trust or risk decision produced", () => {

    const observations = [
        ...auth(
            "spf=pass smtp.mailfrom=example.org"
        ),
        ...rspamd(
            "R_DKIM_REJECT(0)[example.org:s:mail]"
        )
    ];

    for (const observation of observations) {

        for (const key of [
            "trusted",
            "risk",
            "level",
            "authenticated",
            "aligned"
        ]) {

            assert.equal(
                Object.hasOwn(observation, key),
                false
            );
        }
    }
});

test("null input fails closed", () => {

    if (loadError)
        throw loadError;

    assert.deepEqual(
        I.fromAuthenticationResults(null),
        []
    );

    assert.deepEqual(
        I.fromRspamd(null),
        []
    );
});

test("empty input fails closed", () => {

    if (loadError)
        throw loadError;

    assert.deepEqual(
        I.fromAuthenticationResults({}),
        []
    );

    assert.deepEqual(
        I.fromRspamd({}),
        []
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
