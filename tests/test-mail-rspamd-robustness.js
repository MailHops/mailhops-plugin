"use strict";

const assert = require("node:assert/strict");
const R = require("../js/mail-rspamd.js");

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

const PREFIX = "default: False [0.89 / 15.00];";

const SAMPLE = PREFIX +
    " R_SPF_ALLOW(0.00)[];" +
    " R_DKIM_REJECT(0.00)[example.org:s=mail];" +
    " DMARC_POLICY_ALLOW(0.00)[example.org,none]";

function inspect(...values) {
    return R.inspectHeaders({
        "x-spamd-result": values
    });
}

// Exact resource boundaries.

test("exact maximum header length accepted", () => {
    const prefix = PREFIX + " CUSTOM(0)[";

    const value = prefix +
        "x".repeat(
            R.MAX_HEADER_LENGTH -
            prefix.length - 1
        ) +
        "]";

    assert.equal(
        value.length,
        R.MAX_HEADER_LENGTH
    );

    assert.ok(R.parse(value));
});

test("maximum header length plus one rejected", () => {
    const prefix = PREFIX + " CUSTOM(0)[";

    const value = prefix +
        "x".repeat(
            R.MAX_HEADER_LENGTH -
            prefix.length
        ) +
        "]";

    assert.equal(
        value.length,
        R.MAX_HEADER_LENGTH + 1
    );

    assert.equal(R.parse(value), null);
});

test("exact maximum symbol count accepted", () => {
    const value = PREFIX +
        " R_SPF_ALLOW(0)[];".repeat(
            R.MAX_SYMBOLS
        );

    assert.equal(
        R.parse(value).symbols.length,
        R.MAX_SYMBOLS
    );
});

test("maximum symbol count plus one rejected", () => {
    const value = PREFIX +
        " R_SPF_ALLOW(0)[];".repeat(
            R.MAX_SYMBOLS + 1
        );

    assert.equal(R.parse(value), null);
});

test("exact maximum bracket depth accepted", () => {
    const n = R.MAX_BRACKET_DEPTH;

    const value = PREFIX +
        " CUSTOM(0)" +
        "[".repeat(n) +
        "test" +
        "]".repeat(n);

    assert.ok(R.parse(value));
});

test("maximum bracket depth plus one rejected", () => {
    const n = R.MAX_BRACKET_DEPTH + 1;

    const value = PREFIX +
        " CUSTOM(0)" +
        "[".repeat(n) +
        "test" +
        "]".repeat(n);

    assert.equal(R.parse(value), null);
});

test("exact maximum header count accepted", () => {
    const r = inspect(
        ...Array(R.MAX_HEADERS).fill(SAMPLE)
    );

    assert.equal(r.status, "ok");
    assert.equal(r.total, R.MAX_HEADERS);
    assert.equal(r.entries.length, R.MAX_HEADERS);
});

test("maximum header count plus one rejected", () => {
    const r = inspect(
        ...Array(R.MAX_HEADERS + 1).fill(SAMPLE)
    );

    assert.equal(r.status, "limit");
    assert.deepEqual(r.entries, []);
});

// Numeric boundaries.

test("metric score overflow rejected", () => {
    const value =
        "default: False [" +
        "9".repeat(400) +
        " / 15];";

    assert.equal(R.parse(value), null);
});

test("threshold overflow rejected", () => {
    const value =
        "default: False [0 / " +
        "9".repeat(400) +
        "];";

    assert.equal(R.parse(value), null);
});

test("symbol score overflow rejected", () => {
    const value = PREFIX +
        " CUSTOM(" +
        "9".repeat(400) +
        ")[]";

    assert.equal(R.parse(value), null);
});

test("negative numeric overflow rejected", () => {
    const value = PREFIX +
        " CUSTOM(-" +
        "9".repeat(400) +
        ")[]";

    assert.equal(R.parse(value), null);
});

test("scientific notation rejected", () => {
    assert.equal(
        R.parse(PREFIX + " CUSTOM(1e10)[]"),
        null
    );
});

test("hexadecimal notation rejected", () => {
    assert.equal(
        R.parse(PREFIX + " CUSTOM(0xff)[]"),
        null
    );
});

test("signed decimal values preserved", () => {
    const p = R.parse(
        PREFIX +
        " CUSTOM(+1.25)[];" +
        " OTHER(-2.50)[]"
    );

    assert.deepEqual(
        p.symbols.map(s => s.score),
        [1.25, -2.5]
    );
});

test("spam flag not inferred from score", () => {
    const p = R.parse(
        "default: False [100 / 15];"
    );

    assert.equal(p.spam, false);
    assert.equal(p.score, 100);
});

// Symbol isolation.

test("fake DMARC result inside arguments", () => {
    const p = R.parse(
        PREFIX +
        " CUSTOM(0)" +
        "[text; DMARC_POLICY_ALLOW(0)[]]"
    );

    assert.equal(p.symbols.length, 1);
    assert.equal(p.symbols[0].name, "CUSTOM");
});

test("fake DKIM result inside arguments", () => {
    const p = R.parse(
        PREFIX +
        " CUSTOM(0)" +
        "[text; R_DKIM_ALLOW(0)[]]"
    );

    assert.equal(p.symbols.length, 1);
});

test("real symbol after nested arguments", () => {
    const p = R.parse(
        PREFIX +
        " CUSTOM(0)[a[b;c]d];" +
        " R_SPF_FAIL(0)[]"
    );

    assert.deepEqual(
        p.symbols.map(s => s.name),
        ["CUSTOM", "R_SPF_FAIL"]
    );
});

test("multiple nested fake symbols isolated", () => {
    const p = R.parse(
        PREFIX +
        " CUSTOM(0)" +
        "[a; R_SPF_ALLOW(0)[];" +
        " DMARC_POLICY_ALLOW(0)[]]"
    );

    assert.equal(p.symbols.length, 1);
});

test("all eighteen authentication symbols preserved", () => {
    const names = [
        "R_SPF_ALLOW",
        "R_SPF_FAIL",
        "R_SPF_SOFTFAIL",
        "R_SPF_PERMFAIL",
        "R_SPF_DNSFAIL",
        "R_SPF_NEUTRAL",
        "R_SPF_PLUSALL",
        "R_SPF_NA",
        "R_DKIM_ALLOW",
        "R_DKIM_REJECT",
        "R_DKIM_TEMPFAIL",
        "R_DKIM_PERMFAIL",
        "R_DKIM_NA",
        "DMARC_POLICY_ALLOW",
        "DMARC_POLICY_REJECT",
        "DMARC_POLICY_QUARANTINE",
        "DMARC_POLICY_SOFTFAIL",
        "DMARC_POLICY_ALLOW_WITH_FAILURES"
    ];

    const value = PREFIX +
        names.map(
            name => " " + name + "(0)[]"
        ).join(";");

    const p = R.parse(value);

    assert.deepEqual(
        p.symbols.map(s => s.name),
        names
    );
});

test("zero score failure symbol preserved", () => {
    const p = R.parse(
        PREFIX + " R_DKIM_REJECT(0)[]"
    );

    assert.equal(
        p.symbols[0].name,
        "R_DKIM_REJECT"
    );

    assert.equal(p.symbols[0].score, 0);
});

test("positive score allow symbol preserved", () => {
    const p = R.parse(
        PREFIX + " R_SPF_ALLOW(2)[]"
    );

    assert.equal(
        p.symbols[0].name,
        "R_SPF_ALLOW"
    );

    assert.equal(p.symbols[0].score, 2);
});

test("DMARC contradictions preserved", () => {
    const p = R.parse(
        PREFIX +
        " DMARC_POLICY_ALLOW(0)[];" +
        " DMARC_POLICY_REJECT(0)[]"
    );

    assert.deepEqual(
        p.symbols.map(s => s.name),
        [
            "DMARC_POLICY_ALLOW",
            "DMARC_POLICY_REJECT"
        ]
    );
});

// Malformed structures.

test("missing separator rejected", () => {
    assert.equal(
        R.parse(
            PREFIX +
            " R_SPF_ALLOW(0)[]" +
            " R_DKIM_ALLOW(0)[]"
        ),
        null
    );
});

test("double trailing separator rejected", () => {
    assert.equal(R.parse(SAMPLE + ";;"), null);
});

test("unbalanced nested brackets rejected", () => {
    assert.equal(
        R.parse(PREFIX + " CUSTOM(0)[a[b]"),
        null
    );
});

test("extra closing bracket rejected", () => {
    assert.equal(
        R.parse(PREFIX + " CUSTOM(0)[a]]"),
        null
    );
});

test("lowercase symbol rejected", () => {
    assert.equal(
        R.parse(PREFIX + " r_spf_allow(0)[]"),
        null
    );
});

test("bare CRLF header injection rejected", () => {
    assert.equal(
        R.parse(
            SAMPLE +
            "\r\nX-Spamd-Result: " +
            SAMPLE
        ),
        null
    );
});

test("folded arguments unfolded", () => {
    const p = R.parse(
        PREFIX + " CUSTOM(0)[a\r\n b]"
    );

    assert.equal(
        p.symbols[0].arguments,
        "a b"
    );
});

test("tab whitespace accepted", () => {
    const p = R.parse(
        PREFIX + "\tR_SPF_ALLOW(0)\t[]"
    );

    assert.equal(p.symbols.length, 1);
});

// Header inspection.

test("empty array remains absent", () => {
    const r = inspect();

    assert.equal(r.status, "absent");
    assert.equal(r.total, 0);
    assert.equal(r.invalid, 0);
});

test("non-string entry reported invalid", () => {
    const r = inspect(SAMPLE, 123);

    assert.equal(r.status, "partial");
    assert.equal(r.total, 2);
    assert.equal(r.invalid, 1);
    assert.equal(r.entries[1].parsed, null);
});

test("all malformed entries reported invalid", () => {
    const r = inspect("invalid", null);

    assert.equal(r.status, "invalid");
    assert.equal(r.invalid, 2);
});

test("oversized entry blocks partial acceptance", () => {
    const r = inspect(
        SAMPLE,
        "x".repeat(R.MAX_HEADER_LENGTH + 1)
    );

    assert.equal(r.status, "limit");
    assert.deepEqual(r.entries, []);
});

test("inherited header ignored", () => {
    const input = Object.create({
        "x-spamd-result": [SAMPLE]
    });

    assert.equal(
        R.inspectHeaders(input).status,
        "absent"
    );
});

test("server identity alone is not a result", () => {
    const r = R.inspectHeaders({
        "x-rspamd-server": ["mx.example.net"],
        "x-rspamd-queue-id": ["ABC123"]
    });

    assert.equal(r.status, "absent");
});

test("no trust decision produced", () => {
    const p = R.parse(SAMPLE);

    assert.deepEqual(
        Object.keys(p).sort(),
        [
            "metric",
            "score",
            "spam",
            "symbols",
            "threshold"
        ]
    );
});

test("frozen input accepted without mutation", () => {
    const values = Object.freeze([SAMPLE]);

    const input = Object.freeze({
        "x-spamd-result": values
    });

    const r = R.inspectHeaders(input);

    assert.equal(r.status, "ok");
    assert.equal(values[0], SAMPLE);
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
            "FAIL:", name + ":", error.message
        );
    }
}

console.log();
console.log(`${passed} passed, ${failed} failed`);

if (failed)
    process.exitCode = 1;
