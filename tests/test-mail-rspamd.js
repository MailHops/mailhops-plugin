"use strict";

const assert = require("node:assert/strict");

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

let MailRspamd = null;
let loadError = null;

try {
    MailRspamd = require("../js/mail-rspamd.js");
} catch (error) {
    loadError = error;
}

const PREFIX = "default: False [0.89 / 15.00];";

const SAMPLE = PREFIX +
    " R_SPF_ALLOW(0.00)[+ip4:192.0.2.10];" +
    " R_DKIM_REJECT(0.00)[example.org:s=mail];" +
    " DMARC_POLICY_ALLOW(0.00)[example.org,none];" +
    " DMARC_POLICY_ALLOW_WITH_FAILURES(0.00)[];" +
    " DKIM_TRACE(0.00)[example.org:-]";

function parse(value) {
    if (loadError)
        throw loadError;

    return MailRspamd.parse(value);
}

function inspect(values) {
    if (loadError)
        throw loadError;

    return MailRspamd.inspectHeaders(values);
}

test("metric name", () => {
    assert.equal(parse(SAMPLE).metric, "default");
});

test("spam flag false", () => {
    assert.equal(parse(SAMPLE).spam, false);
});

test("spam flag true", () => {
    const p = parse(
        "default: True [20.00 / 15.00];" +
        " R_SPF_FAIL(1.00)[]"
    );

    assert.equal(p.spam, true);
});

test("total score", () => {
    assert.equal(parse(SAMPLE).score, 0.89);
});

test("threshold", () => {
    assert.equal(parse(SAMPLE).threshold, 15);
});

test("negative total score", () => {
    const p = parse(
        "default: False [-0.07 / 15.00];" +
        " R_SPF_ALLOW(-0.20)[]"
    );

    assert.equal(p.score, -0.07);
});

test("positive explicit score", () => {
    const p = parse(
        "default: False [+1.50 / 15.00];" +
        " R_SPF_FAIL(+1.00)[]"
    );

    assert.equal(p.score, 1.5);
    assert.equal(p.symbols[0].score, 1);
});

test("symbol count", () => {
    assert.equal(parse(SAMPLE).symbols.length, 5);
});

test("SPF symbol name", () => {
    assert.equal(
        parse(SAMPLE).symbols[0].name,
        "R_SPF_ALLOW"
    );
});

test("zero score symbol retained", () => {
    assert.equal(
        parse(SAMPLE).symbols[1].score,
        0
    );
});

test("negative symbol score", () => {
    const p = parse(
        PREFIX + " R_SPF_ALLOW(-0.20)[]"
    );

    assert.equal(p.symbols[0].score, -0.2);
});

test("SPF arguments preserved", () => {
    assert.equal(
        parse(SAMPLE).symbols[0].arguments,
        "+ip4:192.0.2.10"
    );
});

test("DKIM arguments preserved", () => {
    assert.equal(
        parse(SAMPLE).symbols[1].arguments,
        "example.org:s=mail"
    );
});

test("DMARC arguments preserved", () => {
    assert.equal(
        parse(SAMPLE).symbols[2].arguments,
        "example.org,none"
    );
});

test("empty arguments preserved", () => {
    assert.equal(
        parse(SAMPLE).symbols[3].arguments,
        ""
    );
});

test("DKIM trace preserved", () => {
    assert.equal(
        parse(SAMPLE).symbols[4].arguments,
        "example.org:-"
    );
});

test("unknown symbol preserved", () => {
    const p = parse(
        PREFIX + " CUSTOM_SYMBOL(1.00)[test]"
    );

    assert.equal(
        p.symbols[0].name,
        "CUSTOM_SYMBOL"
    );
});

test("duplicate symbols preserved", () => {
    const p = parse(
        PREFIX +
        " R_DKIM_ALLOW(-0.20)[example.org];" +
        " R_DKIM_ALLOW(-0.20)[example.net]"
    );

    assert.equal(p.symbols.length, 2);

    assert.equal(
        p.symbols[1].arguments,
        "example.net"
    );
});

test("contradictory symbols preserved", () => {
    const p = parse(
        PREFIX +
        " R_SPF_ALLOW(0.00)[];" +
        " R_SPF_FAIL(0.00)[]"
    );

    assert.deepEqual(
        p.symbols.map(s => s.name),
        ["R_SPF_ALLOW", "R_SPF_FAIL"]
    );
});

test("CRLF folded header", () => {
    const p = parse(
        PREFIX +
        "\r\n R_SPF_ALLOW(0.00)[];" +
        "\r\n\tR_DKIM_REJECT(0.00)[]"
    );

    assert.equal(p.symbols.length, 2);
});

test("LF folded header", () => {
    const p = parse(
        PREFIX +
        "\n R_SPF_ALLOW(0.00)[]"
    );

    assert.equal(p.symbols.length, 1);
});

test("optional trailing semicolon", () => {
    assert.equal(
        parse(SAMPLE + ";").symbols.length,
        5
    );
});

test("empty symbol list", () => {
    const p = parse(PREFIX);

    assert.ok(p);
    assert.deepEqual(p.symbols, []);
});

test("semicolon inside arguments", () => {
    const p = parse(
        PREFIX + " CUSTOM_SYMBOL(0.00)[a;b]"
    );

    assert.equal(p.symbols.length, 1);
    assert.equal(p.symbols[0].arguments, "a;b");
});

test("fake SPF symbol inside arguments", () => {
    const p = parse(
        PREFIX +
        " CUSTOM_SYMBOL(0.00)" +
        "[text; R_SPF_ALLOW(0.00)[]]"
    );

    assert.equal(p.symbols.length, 1);

    assert.equal(
        p.symbols[0].name,
        "CUSTOM_SYMBOL"
    );
});

test("nested brackets preserved", () => {
    const p = parse(
        PREFIX +
        " CUSTOM_SYMBOL(0.00)[a[b]c]"
    );

    assert.equal(
        p.symbols[0].arguments,
        "a[b]c"
    );
});

test("empty header rejected", () => {
    assert.equal(parse(""), null);
});

test("null header rejected", () => {
    assert.equal(parse(null), null);
});

test("non-string header rejected", () => {
    assert.equal(parse(123), null);
});

test("missing metric rejected", () => {
    assert.equal(
        parse("False [0.00 / 15.00];"),
        null
    );
});

test("invalid spam flag rejected", () => {
    assert.equal(
        parse("default: Maybe [0 / 15];"),
        null
    );
});

test("invalid total score rejected", () => {
    assert.equal(
        parse("default: False [NaN / 15];"),
        null
    );
});

test("invalid threshold rejected", () => {
    assert.equal(
        parse("default: False [0 / Infinity];"),
        null
    );
});

test("invalid symbol score rejected", () => {
    assert.equal(
        parse(PREFIX + " R_SPF_ALLOW(NaN)[]"),
        null
    );
});

test("missing symbol score rejected", () => {
    assert.equal(
        parse(PREFIX + " R_SPF_ALLOW[]"),
        null
    );
});

test("missing argument brackets rejected", () => {
    assert.equal(
        parse(PREFIX + " R_SPF_ALLOW(0.00)"),
        null
    );
});

test("unterminated arguments rejected", () => {
    assert.equal(
        parse(PREFIX + " R_SPF_ALLOW(0.00)[test"),
        null
    );
});

test("unexpected closing bracket rejected", () => {
    assert.equal(parse(SAMPLE + "]"), null);
});

test("trailing garbage rejected", () => {
    assert.equal(
        parse(SAMPLE + " unexpected"),
        null
    );
});

test("empty intermediate symbol rejected", () => {
    assert.equal(
        parse(
            PREFIX +
            " R_SPF_ALLOW(0.00)[];;" +
            " R_DKIM_REJECT(0.00)[]"
        ),
        null
    );
});

test("embedded NUL rejected", () => {
    assert.equal(
        parse(SAMPLE + "\x00"),
        null
    );
});

test("bare newline rejected", () => {
    assert.equal(
        parse(SAMPLE + "\nX-Fake: test"),
        null
    );
});

test("bare carriage return rejected", () => {
    assert.equal(
        parse(SAMPLE + "\rX-Fake: test"),
        null
    );
});

test("DEL character rejected", () => {
    assert.equal(
        parse(SAMPLE + "\x7f"),
        null
    );
});

test("oversized header rejected", () => {
    if (loadError)
        throw loadError;

    assert.equal(
        parse("x".repeat(
            MailRspamd.MAX_HEADER_LENGTH + 1
        )),
        null
    );
});

test("excessive symbol count rejected", () => {
    if (loadError)
        throw loadError;

    const value = PREFIX +
        " R_SPF_ALLOW(0)[];".repeat(
            MailRspamd.MAX_SYMBOLS + 1
        );

    assert.equal(parse(value), null);
});

test("excessive bracket depth rejected", () => {
    if (loadError)
        throw loadError;

    const n = MailRspamd.MAX_BRACKET_DEPTH + 1;

    const value = PREFIX +
        " CUSTOM_SYMBOL(0)" +
        "[".repeat(n) +
        "test" +
        "]".repeat(n);

    assert.equal(parse(value), null);
});

test("inspection absent", () => {
    const r = inspect({});

    assert.equal(r.status, "absent");
    assert.equal(r.total, 0);
    assert.deepEqual(r.entries, []);
});

test("inspection valid", () => {
    const r = inspect({
        "x-spamd-result": [SAMPLE]
    });

    assert.equal(r.status, "ok");
    assert.equal(r.total, 1);
    assert.equal(r.invalid, 0);
    assert.equal(r.entries[0].index, 0);
    assert.ok(r.entries[0].parsed);
});

test("inspection invalid", () => {
    const r = inspect({
        "x-spamd-result": ["invalid"]
    });

    assert.equal(r.status, "invalid");
    assert.equal(r.invalid, 1);
    assert.equal(r.entries[0].parsed, null);
});

test("inspection partial", () => {
    const r = inspect({
        "x-spamd-result": [
            "invalid",
            SAMPLE
        ]
    });

    assert.equal(r.status, "partial");
    assert.equal(r.total, 2);
    assert.equal(r.invalid, 1);
    assert.equal(r.entries[1].index, 1);
});

test("inspection duplicate headers preserved", () => {
    const r = inspect({
        "x-spamd-result": [SAMPLE, SAMPLE]
    });

    assert.equal(r.status, "ok");
    assert.equal(r.total, 2);
    assert.equal(r.entries.length, 2);
});

test("inspection invalid container", () => {
    const r = inspect({
        "x-spamd-result": SAMPLE
    });

    assert.equal(r.status, "invalid");
});

test("inspection excessive multiplicity", () => {
    if (loadError)
        throw loadError;

    const r = inspect({
        "x-spamd-result":
            Array(MailRspamd.MAX_HEADERS + 1)
                .fill(SAMPLE)
    });

    assert.equal(r.status, "limit");
    assert.deepEqual(r.entries, []);
});

test("inspection oversized header", () => {
    if (loadError)
        throw loadError;

    const r = inspect({
        "x-spamd-result": [
            "x".repeat(
                MailRspamd.MAX_HEADER_LENGTH + 1
            )
        ]
    });

    assert.equal(r.status, "limit");
    assert.deepEqual(r.entries, []);
});

test("unrelated spam header ignored", () => {
    const r = inspect({
        "x-spam-status": [SAMPLE]
    });

    assert.equal(r.status, "absent");
});

test("unqualified alternative header ignored", () => {
    const r = inspect({
        "x-rspamd-result": [SAMPLE]
    });

    assert.equal(r.status, "absent");
});

test("input headers not modified", () => {
    const input = {
        "x-spamd-result": [SAMPLE]
    };

    const before = JSON.stringify(input);

    inspect(input);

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
        console.log("FAIL:", name + ":", error.message);
    }
}

console.log();
console.log(`${passed} passed, ${failed} failed`);

if (failed)
    process.exitCode = 1;
