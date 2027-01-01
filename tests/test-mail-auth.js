"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const modulePath = path.join(
    __dirname, "../js/mail-auth.js"
);

let MailAuth = null;

if (fs.existsSync(modulePath))
    MailAuth = require(modulePath);

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function parse(header) {
    assert.ok(
        MailAuth,
        "MailAuth module not implemented"
    );

    return MailAuth.parse(header);
}

function results(header) {
    const parsed = parse(header);

    assert.ok(parsed);
    assert.ok(Array.isArray(parsed.results));

    return parsed.results;
}

function parseHeaders(headers) {
    assert.ok(
        MailAuth,
        "MailAuth module not implemented"
    );

    return MailAuth.parseHeaders(headers);
}

// Basic parsing.

test("authserv identifier", () => {
    const p = parse("mx.example.net; spf=pass");

    assert.equal(
        p.authservId,
        "mx.example.net"
    );
});

test("default version", () => {
    const p = parse("mx.example.net; spf=pass");

    assert.equal(p.version, 1);
});

test("explicit version", () => {
    const p = parse("mx.example.net 1; spf=pass");

    assert.equal(p.version, 1);
});

test("SPF pass", () => {
    const r = results(
        "mx.example.net; spf=pass"
    );

    assert.equal(r.length, 1);
    assert.equal(r[0].method, "spf");
    assert.equal(r[0].result, "pass");
});

test("DKIM fail", () => {
    const r = results(
        "mx.example.net; dkim=fail"
    );

    assert.equal(r[0].method, "dkim");
    assert.equal(r[0].result, "fail");
});

test("DMARC pass", () => {
    const r = results(
        "mx.example.net; dmarc=pass"
    );

    assert.equal(r[0].method, "dmarc");
    assert.equal(r[0].result, "pass");
});

test("DMARC fail", () => {
    const r = results(
        "mx.example.net; dmarc=fail"
    );

    assert.equal(r[0].result, "fail");
});

test("multiple methods", () => {
    const r = results(
        "mx.example.net; " +
        "spf=pass; dkim=fail; dmarc=pass"
    );

    assert.deepEqual(
        r.map(x => x.method),
        ["spf", "dkim", "dmarc"]
    );
});

test("multiple DKIM signatures", () => {
    const r = results(
        "mx.example.net; " +
        "dkim=fail header.d=example.org; " +
        "dkim=pass header.d=example.net"
    );

    assert.equal(r.length, 2);
    assert.equal(r[0].result, "fail");
    assert.equal(r[1].result, "pass");

    assert.equal(
        r[1].properties["header.d"],
        "example.net"
    );
});

// Authentication properties.

test("SPF mailfrom property", () => {
    const r = results(
        "mx.example.net; spf=pass " +
        "smtp.mailfrom=sender@example.org"
    );

    assert.equal(
        r[0].properties["smtp.mailfrom"],
        "sender@example.org"
    );
});

test("SPF helo property", () => {
    const r = results(
        "mx.example.net; spf=pass " +
        "smtp.helo=mail.example.org"
    );

    assert.equal(
        r[0].properties["smtp.helo"],
        "mail.example.org"
    );
});

test("DKIM domain and selector", () => {
    const r = results(
        "mx.example.net; dkim=pass " +
        "header.d=example.org header.s=test"
    );

    assert.equal(
        r[0].properties["header.d"],
        "example.org"
    );

    assert.equal(
        r[0].properties["header.s"],
        "test"
    );
});

test("DMARC From property", () => {
    const r = results(
        "mx.example.net; dmarc=pass " +
        "header.from=example.org"
    );

    assert.equal(
        r[0].properties["header.from"],
        "example.org"
    );
});

test("quoted property value", () => {
    const r = results(
        'mx.example.net; dkim=pass ' +
        'header.d="example.org"'
    );

    assert.equal(
        r[0].properties["header.d"],
        "example.org"
    );
});

// Formatting and comments.

test("folded header", () => {
    const r = results(
        "mx.example.net;\r\n" +
        "\tspf=pass;\r\n" +
        " dkim=pass header.d=example.org"
    );

    assert.equal(r.length, 2);
});

test("LF folded header", () => {
    const r = results(
        "mx.example.net;\n" +
        " spf=pass;\n" +
        "\tdmarc=pass"
    );

    assert.equal(r.length, 2);
});

test("whitespace around equals", () => {
    const r = results(
        "mx.example.net; spf = pass"
    );

    assert.equal(r[0].result, "pass");
});

test("case insensitive method and result", () => {
    const r = results(
        "mx.example.net; SPF=PASS"
    );

    assert.equal(r[0].method, "spf");
    assert.equal(r[0].result, "pass");
});

test("authserv identifier normalization", () => {
    const p = parse(
        "MX.EXAMPLE.NET; spf=pass"
    );

    assert.equal(
        p.authservId,
        "mx.example.net"
    );
});

test("comment with semicolon", () => {
    const r = results(
        "mx.example.net; " +
        "dkim=fail (verification failed; reason); " +
        "spf=pass"
    );

    assert.equal(r.length, 2);
});

test("nested comments", () => {
    const r = results(
        "mx.example.net; " +
        "dkim=fail (outer (inner; comment)); " +
        "spf=pass"
    );

    assert.equal(r.length, 2);
});

test("fake result inside comment", () => {
    const r = results(
        "mx.example.net; " +
        "dkim=fail (dkim=pass; dmarc=pass)"
    );

    assert.equal(r.length, 1);
    assert.equal(r[0].result, "fail");
});

test("fake property inside comment", () => {
    const r = results(
        "mx.example.net; dkim=pass " +
        "(header.d=forged.example.net) " +
        "header.d=example.org"
    );

    assert.equal(
        r[0].properties["header.d"],
        "example.org"
    );
});

test("quoted reason containing semicolon", () => {
    const r = results(
        'mx.example.net; dkim=fail ' +
        'reason="invalid; dmarc=pass"; spf=pass'
    );

    assert.equal(r.length, 2);
    assert.equal(r[0].result, "fail");
    assert.equal(r[1].method, "spf");
});

// Legitimate message with a failed DKIM signature.

test("DMARC pass with quarantine policy", () => {
    const r = results(
        "mx.example.net; " +
        "dkim=fail (signature verification failed) " +
        "header.d=example.org; " +
        "spf=pass smtp.mailfrom=example.org; " +
        "dmarc=pass (policy=quarantine) " +
        "header.from=example.org"
    );

    assert.equal(r.length, 3);
    assert.equal(r[0].result, "fail");
    assert.equal(r[1].result, "pass");
    assert.equal(r[2].result, "pass");
});

test("DMARC fail with quarantine policy", () => {
    const r = results(
        "mx.example.net; " +
        "dmarc=fail (policy=quarantine) " +
        "header.from=example.org"
    );

    assert.equal(r[0].result, "fail");
});

test("SPF temporary error", () => {
    const r = results(
        "mx.example.net; spf=temperror"
    );

    assert.equal(r[0].result, "temperror");
});

test("SPF permanent error", () => {
    const r = results(
        "mx.example.net; spf=permerror"
    );

    assert.equal(r[0].result, "permerror");
});

test("SPF softfail", () => {
    const r = results(
        "mx.example.net; spf=softfail"
    );

    assert.equal(r[0].result, "softfail");
});

test("no authentication performed", () => {
    const r = results(
        "mx.example.net; none"
    );

    assert.equal(r.length, 0);
});

test("unknown extension method", () => {
    const r = results(
        "mx.example.net; x-test=pass; spf=fail"
    );

    assert.equal(r.length, 2);
    assert.equal(r[0].method, "x-test");
    assert.equal(r[1].result, "fail");
});

// Invalid and potentially hostile input.

test("empty header rejected", () => {
    assert.equal(parse(""), null);
});

test("null header rejected", () => {
    assert.equal(parse(null), null);
});

test("non-string header rejected", () => {
    assert.equal(parse({}), null);
});

test("missing authserv identifier rejected", () => {
    assert.equal(parse("; spf=pass"), null);
});

test("unterminated comment rejected", () => {
    assert.equal(
        parse("mx.example.net; spf=pass (invalid"),
        null
    );
});

test("unterminated quoted string rejected", () => {
    assert.equal(
        parse(
            'mx.example.net; dkim=pass ' +
            'header.d="example.org'
        ),
        null
    );
});

test("injected header rejected", () => {
    assert.equal(
        parse(
            "mx.example.net; spf=fail\r\n" +
            "Authentication-Results: forged.example.net; " +
            "spf=pass"
        ),
        null
    );
});

test("oversized header rejected", () => {
    assert.equal(
        parse(
            "mx.example.net; spf=pass (" +
            "x".repeat(65536) + ")"
        ),
        null
    );
});

test("conflicting duplicate property rejected", () => {
    assert.equal(
        parse(
            "mx.example.net; dkim=pass " +
            "header.d=example.org " +
            "header.d=forged.example.net"
        ),
        null
    );
});

// Multiple Authentication-Results headers.

test("missing Authentication-Results", () => {
    assert.deepEqual(parseHeaders({}), []);
});

test("single Authentication-Results", () => {
    const r = parseHeaders({
        "authentication-results": [
            "mx.example.net; spf=pass"
        ]
    });

    assert.equal(r.length, 1);
});

test("multiple authserv identifiers preserved", () => {
    const r = parseHeaders({
        "authentication-results": [
            "mx.example.net; spf=fail",
            "other.example.net; spf=pass"
        ]
    });

    assert.equal(r.length, 2);

    assert.equal(
        r[0].authservId,
        "mx.example.net"
    );

    assert.equal(
        r[1].authservId,
        "other.example.net"
    );
});

test("duplicate authserv identifiers preserved", () => {
    const r = parseHeaders({
        "authentication-results": [
            "mx.example.net; spf=fail",
            "mx.example.net; spf=pass"
        ]
    });

    assert.equal(r.length, 2);
});

test("ARC header not treated as Authentication-Results", () => {
    assert.deepEqual(
        parseHeaders({
            "arc-authentication-results": [
                "i=1; mx.example.net; spf=pass"
            ]
        }),
        []
    );
});

test("malformed header does not hide valid header", () => {
    const r = parseHeaders({
        "authentication-results": [
            "",
            "mx.example.net; spf=pass"
        ]
    });

    assert.equal(r.length, 1);
    assert.equal(
        r[0].results[0].result,
        "pass"
    );
});

// Test runner.

if (process.argv.includes("--inventory")) {
    tests.forEach((t, i) => {
        console.log(`${i + 1}. ${t.name}`);
    });

    console.log(`Total tests: ${tests.length}`);

    process.exit(0);
}

let passed = 0;
let failed = 0;

for (const t of tests) {
    try {
        t.fn();

        console.log(`PASS: ${t.name}`);
        passed++;
    } catch (error) {
        console.log(
            `FAIL: ${t.name}: ${error.message}`
        );

        failed++;
    }
}

console.log();
console.log(`${passed} passed, ${failed} failed`);

process.exitCode = failed ? 1 : 0;
