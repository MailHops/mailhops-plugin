"use strict";

const assert = require("node:assert/strict");

const T = require("../js/mail-auth-trust.js");

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

const AUTH =
    "mx.example.org; " +
    "spf=pass smtp.mailfrom=example.org; " +
    "dkim=pass header.d=example.org; " +
    "dmarc=pass header.from=example.org";

const RSPAMD =
    "default: False [0.00 / 15.00]; " +
    "R_SPF_ALLOW(0.00)[+ip4:192.0.2.1]; " +
    "DMARC_POLICY_ALLOW(0.00)[example.org,none]";

const CONFIG = Object.freeze({
    authservIds: Object.freeze([
        "mx.example.org"
    ]),
    rspamdServers: Object.freeze([
        "mx"
    ])
});

function auth(values) {
    return {
        "authentication-results": values
    };
}

function rspamd(values, servers = ["mx"]) {
    return {
        "x-spamd-result": values,
        "x-rspamd-server": servers
    };
}

function evaluate(headers, config) {

    const result = T.evaluate(headers, config);

    assert.ok(result);
    assert.ok(result.authenticationResults);
    assert.ok(result.rspamd);

    for (const source of [
        result.authenticationResults,
        result.rspamd
    ]) {
        assert.ok([
            "absent",
            "unconfigured",
            "unverified",
            "conflict"
        ].includes(source.status));

        assert.equal(source.trusted, false);

        assert.ok(Array.isArray(source.reasons));
    }

    return result;
}

function authStatus(headers, config) {
    return evaluate(
        headers, config
    ).authenticationResults.status;
}

function rspamdStatus(headers, config) {
    return evaluate(
        headers, config
    ).rspamd.status;
}

// --------------------------------------------------
// Missing headers and default configuration
// --------------------------------------------------

test("empty headers", () => {
    const r = evaluate({});

    assert.equal(
        r.authenticationResults.status, "absent"
    );

    assert.equal(
        r.rspamd.status, "absent"
    );
});

test("null headers", () => {
    const r = evaluate(null, CONFIG);

    assert.equal(
        r.authenticationResults.status, "absent"
    );

    assert.equal(
        r.rspamd.status, "absent"
    );
});

test("empty authentication header array", () => {
    assert.equal(
        authStatus(auth([]), CONFIG),
        "absent"
    );
});

test("empty Rspamd header array", () => {
    assert.equal(
        rspamdStatus(rspamd([]), CONFIG),
        "absent"
    );
});

test("authentication without configuration", () => {
    assert.equal(
        authStatus(auth([AUTH])),
        "unconfigured"
    );
});

test("Rspamd without configuration", () => {
    assert.equal(
        rspamdStatus(rspamd([RSPAMD])),
        "unconfigured"
    );
});

test("empty configuration", () => {
    assert.equal(
        authStatus(auth([AUTH]), {}),
        "unconfigured"
    );
});

test("null configuration", () => {
    assert.equal(
        authStatus(auth([AUTH]), null),
        "unconfigured"
    );
});

// --------------------------------------------------
// Authentication-Results
// --------------------------------------------------

test("recognized authserv is not trusted", () => {
    assert.equal(
        authStatus(auth([AUTH]), CONFIG),
        "unverified"
    );
});

test("unknown authserv is not trusted", () => {
    const text = AUTH.replace(
        "mx.example.org",
        "foreign.example.net"
    );

    assert.equal(
        authStatus(auth([text]), CONFIG),
        "unverified"
    );
});

test("authserv suffix impersonation", () => {
    const text = AUTH.replace(
        "mx.example.org",
        "mx.example.org.example.net"
    );

    assert.equal(
        authStatus(auth([text]), CONFIG),
        "unverified"
    );
});

test("authserv prefix impersonation", () => {
    const text = AUTH.replace(
        "mx.example.org",
        "fake-mx.example.org"
    );

    assert.equal(
        authStatus(auth([text]), CONFIG),
        "unverified"
    );
});

test("uppercase authserv remains unverified", () => {
    const text = AUTH.replace(
        "mx.example.org",
        "MX.EXAMPLE.ORG"
    );

    assert.equal(
        authStatus(auth([text]), CONFIG),
        "unverified"
    );
});

test("duplicate identical authentication headers", () => {
    assert.equal(
        authStatus(auth([AUTH, AUTH]), CONFIG),
        "conflict"
    );
});

test("contradictory authentication headers", () => {
    const second = AUTH.replace(
        "dmarc=pass",
        "dmarc=fail"
    );

    assert.equal(
        authStatus(auth([AUTH, second]), CONFIG),
        "conflict"
    );
});

test("multiple different authserv identifiers", () => {
    const second = AUTH.replace(
        "mx.example.org",
        "relay.example.net"
    );

    assert.equal(
        authStatus(auth([AUTH, second]), CONFIG),
        "conflict"
    );
});

test("malformed authentication header", () => {
    assert.equal(
        authStatus(auth(["invalid; ="]), CONFIG),
        "unverified"
    );
});

test("valid and malformed authentication headers", () => {
    assert.equal(
        authStatus(
            auth([AUTH, "invalid; ="]),
            CONFIG
        ),
        "conflict"
    );
});

test("authentication multiplicity limit", () => {
    assert.equal(
        authStatus(
            auth(Array(33).fill(AUTH)),
            CONFIG
        ),
        "unverified"
    );
});

test("authentication size limit", () => {
    assert.equal(
        authStatus(
            auth(["x".repeat(32769)]),
            CONFIG
        ),
        "unverified"
    );
});

test("authentication wrong header type", () => {
    assert.equal(
        authStatus(auth(AUTH), CONFIG),
        "unverified"
    );
});

// --------------------------------------------------
// Rspamd
// --------------------------------------------------

test("recognized Rspamd server is not trusted", () => {
    assert.equal(
        rspamdStatus(rspamd([RSPAMD]), CONFIG),
        "unverified"
    );
});

test("unknown Rspamd server", () => {
    assert.equal(
        rspamdStatus(
            rspamd([RSPAMD], ["foreign"]),
            CONFIG
        ),
        "unverified"
    );
});

test("Rspamd server missing", () => {
    assert.equal(
        rspamdStatus({
            "x-spamd-result": [RSPAMD]
        }, CONFIG),
        "unverified"
    );
});

test("Rspamd duplicate result headers", () => {
    assert.equal(
        rspamdStatus(
            rspamd([RSPAMD, RSPAMD]),
            CONFIG
        ),
        "conflict"
    );
});

test("Rspamd duplicate server headers", () => {
    assert.equal(
        rspamdStatus(
            rspamd([RSPAMD], ["mx", "mx"]),
            CONFIG
        ),
        "conflict"
    );
});

test("Rspamd contradictory server headers", () => {
    assert.equal(
        rspamdStatus(
            rspamd([RSPAMD], ["mx", "foreign"]),
            CONFIG
        ),
        "conflict"
    );
});

test("Rspamd malformed result", () => {
    assert.equal(
        rspamdStatus(
            rspamd(["invalid"]),
            CONFIG
        ),
        "unverified"
    );
});

test("Rspamd valid and malformed results", () => {
    assert.equal(
        rspamdStatus(
            rspamd([RSPAMD, "invalid"]),
            CONFIG
        ),
        "conflict"
    );
});

test("Rspamd multiplicity limit", () => {
    assert.equal(
        rspamdStatus(
            rspamd(Array(9).fill(RSPAMD)),
            CONFIG
        ),
        "unverified"
    );
});

test("Rspamd size limit", () => {
    assert.equal(
        rspamdStatus(
            rspamd(["x".repeat(32769)]),
            CONFIG
        ),
        "unverified"
    );
});

test("Rspamd wrong header type", () => {
    assert.equal(
        rspamdStatus(rspamd(RSPAMD), CONFIG),
        "unverified"
    );
});

test("Rspamd server without result", () => {
    assert.equal(
        rspamdStatus({
            "x-rspamd-server": ["mx"]
        }, CONFIG),
        "absent"
    );
});

// --------------------------------------------------
// Source independence
// --------------------------------------------------

test("authentication configuration is independent", () => {
    const r = evaluate({
        ...auth([AUTH]),
        ...rspamd([RSPAMD])
    }, {
        authservIds: ["mx.example.org"]
    });

    assert.equal(
        r.authenticationResults.status,
        "unverified"
    );

    assert.equal(
        r.rspamd.status,
        "unconfigured"
    );
});

test("Rspamd configuration is independent", () => {
    const r = evaluate({
        ...auth([AUTH]),
        ...rspamd([RSPAMD])
    }, {
        rspamdServers: ["mx"]
    });

    assert.equal(
        r.authenticationResults.status,
        "unconfigured"
    );

    assert.equal(
        r.rspamd.status,
        "unverified"
    );
});

test("authentication conflict does not propagate", () => {
    const r = evaluate({
        ...auth([AUTH, AUTH]),
        ...rspamd([RSPAMD])
    }, CONFIG);

    assert.equal(
        r.authenticationResults.status,
        "conflict"
    );

    assert.equal(
        r.rspamd.status,
        "unverified"
    );
});

test("Rspamd conflict does not propagate", () => {
    const r = evaluate({
        ...auth([AUTH]),
        ...rspamd([RSPAMD, RSPAMD])
    }, CONFIG);

    assert.equal(
        r.authenticationResults.status,
        "unverified"
    );

    assert.equal(
        r.rspamd.status,
        "conflict"
    );
});

// --------------------------------------------------
// Trust must never be inferred from message content
// --------------------------------------------------

test("all authentication methods pass", () => {
    const r = evaluate(
        auth([AUTH]), CONFIG
    );

    assert.equal(
        r.authenticationResults.trusted,
        false
    );
});

test("matching queue identifiers are insufficient", () => {
    const r = evaluate({
        ...auth([AUTH]),
        ...rspamd([RSPAMD]),
        "received": [
            "from relay.example.net " +
            "by mx.example.org with ESMTP " +
            "id ABC123456; " +
            "Mon, 28 Dec 2026 12:00:00 +0000"
        ],
        "x-rspamd-queue-id": [
            "ABC123456"
        ]
    }, CONFIG);

    assert.equal(
        r.authenticationResults.trusted,
        false
    );

    assert.equal(
        r.rspamd.trusted,
        false
    );
});

test("message cannot declare itself trusted", () => {
    const r = evaluate({
        ...auth([AUTH]),
        ...rspamd([RSPAMD]),
        trusted: true,
        "x-trusted": ["true"]
    }, CONFIG);

    assert.equal(
        r.authenticationResults.trusted,
        false
    );

    assert.equal(
        r.rspamd.trusted,
        false
    );
});

test("unqualified configuration cannot grant trust", () => {
    const r = evaluate({
        ...auth([AUTH]),
        ...rspamd([RSPAMD])
    }, {
        ...CONFIG,
        trusted: true,
        verified: true,
        qualified: true
    });

    assert.equal(
        r.authenticationResults.trusted,
        false
    );

    assert.equal(
        r.rspamd.trusted,
        false
    );
});

// --------------------------------------------------
// Configuration robustness
// --------------------------------------------------

test("invalid configuration array type", () => {
    assert.equal(
        authStatus(auth([AUTH]), {
            authservIds: "mx.example.org"
        }),
        "unconfigured"
    );
});

test("empty configured identifiers", () => {
    assert.equal(
        authStatus(auth([AUTH]), {
            authservIds: []
        }),
        "unconfigured"
    );
});

test("invalid configured identifiers", () => {
    assert.equal(
        authStatus(auth([AUTH]), {
            authservIds: [null, 123, ""]
        }),
        "unconfigured"
    );
});

test("inherited configuration is ignored", () => {
    const config = Object.create(CONFIG);

    assert.equal(
        authStatus(auth([AUTH]), config),
        "unconfigured"
    );
});

test("inherited message headers are ignored", () => {
    const headers = Object.create(
        auth([AUTH])
    );

    assert.equal(
        authStatus(headers, CONFIG),
        "absent"
    );
});

// --------------------------------------------------
// No mutation and no risk decision
// --------------------------------------------------

test("frozen inputs are supported", () => {
    const headers = Object.freeze({
        "authentication-results":
            Object.freeze([AUTH]),
        "x-spamd-result":
            Object.freeze([RSPAMD]),
        "x-rspamd-server":
            Object.freeze(["mx"])
    });

    evaluate(headers, CONFIG);
});

test("input remains unchanged", () => {
    const headers = {
        ...auth([AUTH]),
        ...rspamd([RSPAMD])
    };

    const before = structuredClone(headers);

    evaluate(headers, CONFIG);

    assert.deepEqual(headers, before);
});

test("configuration remains unchanged", () => {
    const config = structuredClone(CONFIG);
    const before = structuredClone(config);

    evaluate(auth([AUTH]), config);

    assert.deepEqual(config, before);
});

test("evaluation contains no risk decision", () => {
    const r = evaluate({
        ...auth([AUTH]),
        ...rspamd([RSPAMD])
    }, CONFIG);

    for (const object of [
        r,
        r.authenticationResults,
        r.rspamd
    ]) {
        for (const key of [
            "risk",
            "level",
            "authenticated",
            "spam",
            "score"
        ]) {
            assert.equal(
                Object.hasOwn(object, key),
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
        console.error("FAIL:", name);
        console.error(error);
    }
}

console.log();
console.log(
    `${passed} passed, ${failed} failed`
);

if (failed)
    process.exitCode = 1;
