"use strict";

const assert = require("node:assert/strict");
const MailAuth = require("../js/mail-auth.js");

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

const SERVER = "mx.example.net";
const BASIC = SERVER + "; spf=pass";

function inspect(values) {

    assert.equal(
        typeof MailAuth.inspectHeaders,
        "function",
        "inspectHeaders not implemented"
    );

    return MailAuth.inspectHeaders(
        values === undefined
            ? {}
            : { "authentication-results": values }
    );
}

// Strict SPF syntax validation.

test("bare SPF mailbox rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER +
            "; spf=pass sender@example.org"
        ),
        null
    );
});

test("bare SPF mailbox after comment rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER +
            "; spf=pass (permitted sender) " +
            "sender@example.org"
        ),
        null
    );
});

test("complete standard Postfix style header", () => {
    const p = MailAuth.parse(
        SERVER +
        '; dkim=fail ("headers rsa verify failed")' +
        " header.d=example.org header.s=test;" +
        " spf=pass (permitted sender)" +
        " smtp.mailfrom=sender@example.org;" +
        " dmarc=pass (policy=quarantine)" +
        " header.from=example.org"
    );

    assert.ok(p);
    assert.equal(p.results.length, 3);

    assert.deepEqual(
        p.results.map(r => r.result),
        ["fail", "pass", "pass"]
    );

    assert.equal(
        p.results[1].properties["smtp.mailfrom"],
        "sender@example.org"
    );

    assert.equal(
        p.results[1].compatibility,
        undefined
    );
});

test("bare DKIM mailbox rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER +
            "; dkim=pass sender@example.org"
        ),
        null
    );
});

test("bare DMARC mailbox rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER +
            "; dmarc=pass sender@example.org"
        ),
        null
    );
});

test("bare SPF domain rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER + "; spf=pass example.org"
        ),
        null
    );
});

test("multiple bare SPF mailboxes rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER +
            "; spf=pass sender@example.org" +
            " other@example.net"
        ),
        null
    );
});

test("conflicting SPF mailbox rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER +
            "; spf=pass sender@example.org" +
            " smtp.mailfrom=other@example.net"
        ),
        null
    );
});

test("malformed bare SPF mailbox rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER + "; spf=pass a@@example.org"
        ),
        null
    );
});

test("quoted bare SPF mailbox rejected", () => {
    assert.equal(
        MailAuth.parse(
            SERVER +
            '; spf=pass "sender@example.org"'
        ),
        null
    );
});

test("standard SPF syntax remains unchanged", () => {
    const p = MailAuth.parse(
        SERVER +
        "; spf=pass smtp.mailfrom=sender@example.org"
    );

    assert.ok(p);

    assert.equal(
        p.results[0].compatibility,
        undefined
    );
});

// Detailed header inspection.

test("inspection absent", () => {
    const p = inspect();

    assert.equal(p.status, "absent");
    assert.equal(p.total, 0);
    assert.equal(p.invalid, 0);
    assert.deepEqual(p.entries, []);
});

test("inspection empty array", () => {
    const p = inspect([]);

    assert.equal(p.status, "absent");
    assert.equal(p.total, 0);
});

test("inspection valid header", () => {
    const p = inspect([BASIC]);

    assert.equal(p.status, "ok");
    assert.equal(p.total, 1);
    assert.equal(p.invalid, 0);
    assert.equal(p.entries.length, 1);
    assert.equal(p.entries[0].index, 0);

    assert.equal(
        p.entries[0].parsed.authservId,
        SERVER
    );
});

test("inspection malformed header", () => {
    const p = inspect(["invalid"]);

    assert.equal(p.status, "invalid");
    assert.equal(p.total, 1);
    assert.equal(p.invalid, 1);
    assert.equal(p.entries[0].parsed, null);
});

test("inspection partial parsing", () => {
    const p = inspect(["invalid", BASIC]);

    assert.equal(p.status, "partial");
    assert.equal(p.total, 2);
    assert.equal(p.invalid, 1);
    assert.equal(p.entries.length, 2);
    assert.equal(p.entries[0].index, 0);
    assert.equal(p.entries[0].parsed, null);
    assert.equal(p.entries[1].index, 1);
    assert.ok(p.entries[1].parsed);
});

test("inspection preserves duplicate servers", () => {
    const p = inspect([
        SERVER + "; dmarc=fail",
        SERVER + "; dmarc=pass"
    ]);

    assert.equal(p.status, "ok");
    assert.equal(p.entries.length, 2);

    assert.deepEqual(
        p.entries.map(
            e => e.parsed.results[0].result
        ),
        ["fail", "pass"]
    );
});

test("inspection excessive multiplicity", () => {
    const p = inspect(
        Array(MailAuth.MAX_HEADERS + 1)
            .fill(BASIC)
    );

    assert.equal(p.status, "limit");

    assert.equal(
        p.total,
        MailAuth.MAX_HEADERS + 1
    );

    assert.deepEqual(p.entries, []);
});

test("inspection invalid container", () => {
    const p = inspect(BASIC);

    assert.equal(p.status, "invalid");
});

test("inspection non-string entry", () => {
    const p = inspect([null, BASIC]);

    assert.equal(p.status, "partial");
    assert.equal(p.invalid, 1);
    assert.equal(p.entries[0].parsed, null);
});

test("inspection oversized header", () => {
    const p = inspect([
        BASIC + " (" +
        "x".repeat(MailAuth.MAX_HEADER_LENGTH) +
        ")"
    ]);

    assert.equal(p.status, "limit");
});

test("inspection preserves unknown version", () => {
    const p = inspect([
        SERVER + " 99; spf=pass"
    ]);

    assert.equal(p.status, "ok");

    assert.equal(
        p.entries[0].parsed.version,
        99
    );
});

test("inspection excludes raw header text", () => {
    const secret = "PRIVATE-COMMENT-CONTENT";

    const p = inspect([
        BASIC + " (" + secret + ")"
    ]);

    assert.equal(p.status, "ok");

    assert.ok(
        !JSON.stringify(p).includes(secret)
    );
});

test("legacy parseHeaders remains compatible", () => {
    const p = MailAuth.parseHeaders({
        "authentication-results": [
            "invalid",
            BASIC
        ]
    });

    assert.equal(p.length, 1);
    assert.equal(p[0].authservId, SERVER);
});

// Test runner.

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
