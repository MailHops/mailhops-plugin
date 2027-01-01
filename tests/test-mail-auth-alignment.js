"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const D = require("../js/rdap-domain.js");

const psl = new D.PublicSuffixList(
    fs.readFileSync(
        path.join(
            __dirname,
            "../data/public_suffix_list.dat"
        ),
        "utf8"
    )
);

let Alignment = null;
let loadError = null;

try {
    Alignment = require(
        "../js/mail-auth-alignment.js"
    );
} catch (error) {
    loadError = error;
}

const tests = [];

function test(name, fn) {
    tests.push({ name, fn });
}

function compare(from, authenticated) {

    if (loadError)
        throw loadError;

    return Alignment.compare(
        from,
        authenticated,
        psl
    );
}

const cases = [

    // Exact correspondence.

    [
        "identical domains",
        "example.org",
        "example.org",
        "exact"
    ],
    [
        "case normalization",
        "EXAMPLE.ORG",
        "example.org",
        "exact"
    ],
    [
        "trailing dot normalization",
        "example.org.",
        "example.org",
        "exact"
    ],
    [
        "surrounding whitespace normalization",
        " example.org ",
        "example.org",
        "exact"
    ],
    [
        "identical subdomains",
        "mail.example.org",
        "mail.example.org",
        "exact"
    ],
    [
        "international domain normalization",
        "bücher.de",
        "xn--bcher-kva.de",
        "exact"
    ],

    // Organizational correspondence.

    [
        "authenticated subdomain",
        "example.org",
        "mail.example.org",
        "organizational"
    ],
    [
        "From subdomain",
        "mail.example.org",
        "example.org",
        "organizational"
    ],
    [
        "sibling subdomains",
        "mail.example.org",
        "smtp.example.org",
        "organizational"
    ],
    [
        "multi-level public suffix",
        "example.co.uk",
        "mail.example.co.uk",
        "organizational"
    ],
    [
        "deep subdomains",
        "a.b.example.org",
        "c.d.example.org",
        "organizational"
    ],
    [
        "same private hosting tenant",
        "foo.github.io",
        "mail.foo.github.io",
        "organizational"
    ],
    [
        "identical private hosting tenant",
        "foo.github.io",
        "foo.github.io",
        "exact"
    ],

    // Different organizations.

    [
        "different domains",
        "example.org",
        "example.net",
        "mismatch"
    ],
    [
        "misleading domain prefix",
        "example.org",
        "example.org.fraud.net",
        "mismatch"
    ],
    [
        "misleading domain suffix",
        "example.org",
        "notexample.org",
        "mismatch"
    ],
    [
        "hyphenated imitation",
        "example.org",
        "secure-example.org",
        "mismatch"
    ],
    [
        "different co.uk organizations",
        "example.co.uk",
        "other.co.uk",
        "mismatch"
    ],
    [
        "different private hosting tenants",
        "foo.github.io",
        "bar.github.io",
        "mismatch"
    ],
    [
        "different private hosting subdomains",
        "mail.foo.github.io",
        "mail.bar.github.io",
        "mismatch"
    ],
    [
        "different international domains",
        "bücher.de",
        "bucher.de",
        "mismatch"
    ],
    [
        "different registrable domains",
        "example.fr",
        "example.com",
        "mismatch"
    ],

    // Unknown or invalid identities.

    [
        "missing From domain",
        null,
        "example.org",
        "unknown"
    ],
    [
        "missing authenticated domain",
        "example.org",
        null,
        "unknown"
    ],
    [
        "both domains missing",
        null,
        null,
        "unknown"
    ],
    [
        "empty domain",
        "",
        "example.org",
        "unknown"
    ],
    [
        "non-string domain",
        123,
        "example.org",
        "unknown"
    ],
    [
        "unknown suffix",
        "example.invalid",
        "mail.example.invalid",
        "unknown"
    ],
    [
        "identical unknown suffix",
        "example.invalid",
        "example.invalid",
        "unknown"
    ],
    [
        "public suffix alone",
        "co.uk",
        "example.co.uk",
        "unknown"
    ],
    [
        "identical public suffixes",
        "co.uk",
        "co.uk",
        "unknown"
    ],
    [
        "private suffix alone",
        "github.io",
        "foo.github.io",
        "unknown"
    ],
    [
        "identical private suffixes",
        "github.io",
        "github.io",
        "unknown"
    ],
    [
        "localhost",
        "localhost",
        "localhost",
        "unknown"
    ],
    [
        "IPv4 address",
        "192.0.2.10",
        "192.0.2.10",
        "unknown"
    ],
    [
        "IPv6 address",
        "[2001:db8::1]",
        "[2001:db8::1]",
        "unknown"
    ],
    [
        "mailbox instead of domain",
        "sender@example.org",
        "example.org",
        "unknown"
    ],
    [
        "URL instead of domain",
        "https://example.org",
        "example.org",
        "unknown"
    ],
    [
        "invalid DNS label",
        "-example.org",
        "example.org",
        "unknown"
    ],
    [
        "empty DNS label",
        "mail..example.org",
        "example.org",
        "unknown"
    ],
    [
        "embedded newline",
        "example.org\nother.org",
        "example.org",
        "unknown"
    ],
    [
        "embedded NUL",
        "example.org\0",
        "example.org",
        "unknown"
    ],
    [
        "oversized DNS label",
        "x".repeat(64) + ".org",
        "example.org",
        "unknown"
    ]
];

for (const [
    name,
    from,
    authenticated,
    expected
] of cases) {

    test(name, () => {

        const result = compare(
            from,
            authenticated
        );

        assert.equal(
            result.status,
            expected
        );
    });
}

test("missing PSL fails closed", () => {

    if (loadError)
        throw loadError;

    assert.equal(
        Alignment.compare(
            "example.org",
            "example.org",
            null
        ).status,
        "unknown"
    );
});

test("PSL failure fails closed", () => {

    if (loadError)
        throw loadError;

    const broken = {
        analyze() {
            throw new Error(
                "Synthetic PSL failure"
            );
        }
    };

    assert.equal(
        Alignment.compare(
            "example.org",
            "example.org",
            broken
        ).status,
        "unknown"
    );
});

test("no authentication verdict produced", () => {

    const result = compare(
        "example.org",
        "example.org"
    );

    assert.equal(result.status, "exact");

    for (const key of [
        "trusted",
        "authenticated",
        "dmarcPass",
        "risk",
        "level"
    ]) {
        assert.equal(
            Object.hasOwn(result, key),
            false
        );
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
