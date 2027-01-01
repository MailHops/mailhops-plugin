"use strict";

const assert = require("node:assert/strict");
const MailAuth = require("../js/mail-auth.js");

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function parse(header) {
    return MailAuth.parse(header);
}

const SERVER = "mx.example.net";
const BASIC = SERVER + "; spf=pass";

// Comment handling.

test("escaped closing parenthesis in comment", () => {
    const p = parse(
        BASIC + " (escaped \\) comment)"
    );

    assert.equal(p.results.length, 1);
});

test("escaped opening parenthesis in comment", () => {
    const p = parse(
        BASIC + " (escaped \\( comment)"
    );

    assert.equal(p.results.length, 1);
});

test("maximum comment depth accepted", () => {
    const n = MailAuth.MAX_COMMENT_DEPTH;

    const p = parse(
        BASIC + " " +
        "(".repeat(n) +
        "comment" +
        ")".repeat(n)
    );

    assert.ok(p);
});

test("excessive comment depth rejected", () => {
    const n = MailAuth.MAX_COMMENT_DEPTH + 1;

    assert.equal(
        parse(
            BASIC + " " +
            "(".repeat(n) +
            "comment" +
            ")".repeat(n)
        ),
        null
    );
});

test("unexpected closing parenthesis rejected", () => {
    assert.equal(parse(BASIC + ")"), null);
});

// Quoted strings.

test("escaped quote in reason", () => {
    const p = parse(
        SERVER +
        '; dkim=fail reason="a \\"quoted\\" value"'
    );

    assert.equal(
        p.results[0].reason,
        'a "quoted" value'
    );
});

test("quoted fake result remains a reason", () => {
    const p = parse(
        SERVER +
        '; dkim=fail reason="; dmarc=pass"'
    );

    assert.equal(p.results.length, 1);
    assert.equal(p.results[0].result, "fail");
});

test("quoted authserv identifier", () => {
    const p = parse(
        '"MX.EXAMPLE.NET"; spf=pass'
    );

    assert.equal(p.authservId, SERVER);
});

test("quoted method rejected", () => {
    assert.equal(
        parse(SERVER + '; "spf"=pass'),
        null
    );
});

// Protocol versions.

test("explicit method version", () => {
    const p = parse(
        SERVER + "; dkim/1=pass"
    );

    assert.equal(p.results[0].method, "dkim");
    assert.equal(p.results[0].methodVersion, "1");
});

test("unknown header version preserved", () => {
    const p = parse(
        SERVER + " 99; spf=pass"
    );

    assert.equal(p.version, 99);
});

test("invalid header version rejected", () => {
    assert.equal(
        parse(SERVER + " abc; spf=pass"),
        null
    );
});

test("invalid method version rejected", () => {
    assert.equal(
        parse(SERVER + "; dkim/abc=pass"),
        null
    );
});

// Property handling.

test("identical duplicate property accepted", () => {
    const p = parse(
        SERVER +
        "; dkim=pass header.d=example.org" +
        " header.d=example.org"
    );

    assert.equal(
        p.results[0].properties["header.d"],
        "example.org"
    );
});

test("case insensitive property name", () => {
    const p = parse(
        SERVER +
        "; dkim=pass HEADER.D=example.org"
    );

    assert.equal(
        p.results[0].properties["header.d"],
        "example.org"
    );
});

test("case insensitive conflicting property rejected", () => {
    assert.equal(
        parse(
            SERVER +
            "; dkim=pass header.d=example.org" +
            " HEADER.D=forged.example.net"
        ),
        null
    );
});

test("conflicting duplicate reason rejected", () => {
    assert.equal(
        parse(
            SERVER +
            '; dkim=fail reason="first"' +
            ' reason="second"'
        ),
        null
    );
});

test("missing property value rejected", () => {
    assert.equal(
        parse(
            SERVER + "; dkim=pass header.d="
        ),
        null
    );
});

test("unqualified property rejected", () => {
    assert.equal(
        parse(
            SERVER + "; dkim=pass domain=example.org"
        ),
        null
    );
});

test("property object has no prototype", () => {
    const p = parse(
        SERVER + "; dkim=pass header.d=example.org"
    );

    assert.equal(
        Object.getPrototypeOf(
            p.results[0].properties
        ),
        null
    );
});

// Structural validation.

test("optional trailing semicolon", () => {
    const p = parse(BASIC + ";");

    assert.equal(p.results.length, 1);
});

test("empty intermediate section rejected", () => {
    assert.equal(
        parse(BASIC + ";; dkim=pass"),
        null
    );
});

test("none mixed with results rejected", () => {
    assert.equal(
        parse(SERVER + "; none; spf=pass"),
        null
    );
});

test("embedded NUL rejected", () => {
    assert.equal(
        parse(BASIC + "\x00"),
        null
    );
});

test("bare carriage return rejected", () => {
    assert.equal(
        parse(BASIC + "\r"),
        null
    );
});

test("bare line feed rejected", () => {
    assert.equal(
        parse(BASIC + "\n"),
        null
    );
});

test("DEL character rejected", () => {
    assert.equal(
        parse(BASIC + "\x7f"),
        null
    );
});

// Resource limits.

test("exact maximum header length accepted", () => {
    const prefix = BASIC + " (";

    const padding =
        MailAuth.MAX_HEADER_LENGTH -
        prefix.length - 1;

    const header =
        prefix + "x".repeat(padding) + ")";

    assert.equal(
        header.length,
        MailAuth.MAX_HEADER_LENGTH
    );

    assert.ok(parse(header));
});

test("maximum header length plus one rejected", () => {
    const header =
        BASIC + " (" +
        "x".repeat(MailAuth.MAX_HEADER_LENGTH) +
        ")";

    assert.equal(parse(header), null);
});

test("excessive token count rejected", () => {
    const header =
        SERVER +
        "; spf=pass".repeat(
            MailAuth.MAX_TOKENS
        );

    assert.ok(
        header.length <
        MailAuth.MAX_HEADER_LENGTH
    );

    assert.equal(parse(header), null);
});

test("maximum header multiplicity accepted", () => {
    const p = MailAuth.parseHeaders({
        "authentication-results":
            Array(MailAuth.MAX_HEADERS)
                .fill(BASIC)
    });

    assert.equal(
        p.length,
        MailAuth.MAX_HEADERS
    );
});

test("excessive header multiplicity rejected", () => {
    const p = MailAuth.parseHeaders({
        "authentication-results":
            Array(MailAuth.MAX_HEADERS + 1)
                .fill(BASIC)
    });

    assert.deepEqual(p, []);
});

// Preserve contradictory evidence.

test("contradictory results preserved", () => {
    const p = parse(
        SERVER +
        "; dmarc=fail header.from=example.org" +
        "; dmarc=pass header.from=example.org"
    );

    assert.deepEqual(
        p.results.map(r => r.result),
        ["fail", "pass"]
    );
});

test("unknown result preserved for policy layer", () => {
    const p = parse(
        SERVER + "; spf=unknown-result"
    );

    assert.equal(
        p.results[0].result,
        "unknown-result"
    );
});

test("input headers not modified", () => {
    const headers = {
        "authentication-results": [
            BASIC,
            SERVER + "; dkim=fail"
        ]
    };

    const original = structuredClone(headers);

    Object.freeze(
        headers["authentication-results"]
    );

    Object.freeze(headers);

    MailAuth.parseHeaders(headers);

    assert.deepEqual(headers, original);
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
