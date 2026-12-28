"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    Bootstrap,
    normalizeBase
} = require("../js/rdap-bootstrap.js");

const bootstrap = new Bootstrap(
    JSON.parse(
        fs.readFileSync(
            path.join(
                __dirname,
                "fixtures/rdap/iana-dns.json"
            ),
            "utf8"
        )
    )
);

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log("PASS:", name);
        passed++;
    } catch (e) {
        console.error("FAIL:", name);
        console.error(e.message);
        failed++;
    }
}

console.log("=== IANA STATISTICS ===");

console.log(JSON.stringify(
    bootstrap.statistics(), null, 2
));

console.log("\n=== REAL IANA DATA ===");

const cases = [
    [
        "fnac.com",
        "https://rdap.verisign.com/com/v1/domain/fnac.com"
    ],
    [
        "example.net",
        "https://rdap.verisign.com/net/v1/domain/example.net"
    ],
    [
        "example.org",
        "https://rdap.publicinterestregistry.org/rdap/domain/example.org"
    ],
    [
        "creditmutuel.fr",
        "https://rdap.nic.fr/domain/creditmutuel.fr"
    ],
    [
        "namivu.app",
        "https://pubapi.registry.google/rdap/domain/namivu.app"
    ],
    [
        "example.co.uk",
        "https://rdap.nominet.uk/uk/domain/example.co.uk"
    ],
    [
        "example.xyz",
        "https://rdap.centralnic.com/xyz/domain/example.xyz"
    ],
    [
        "example.info",
        "https://rdap.identitydigital.services/rdap/domain/example.info"
    ]
];

for (const [domain, expected] of cases) {

    test(domain, () => {

        const result = bootstrap.resolve(domain);

        assert.ok(result);
        assert.ok(result.urls.includes(expected));
    });
}

test("Uppercase domain", () => {

    assert.equal(
        bootstrap.resolve("FNAC.COM").domain,
        "fnac.com"
    );
});

test("International domain", () => {

    assert.equal(
        bootstrap.resolve("café.fr").domain,
        "xn--caf-dma.fr"
    );
});

test("Unsupported TLD", () => {

    assert.equal(
        bootstrap.resolve("example.invalid"), null
    );
});

test("Invalid domain", () => {

    assert.equal(
        bootstrap.resolve("https://fnac.com"), null
    );
});

test("Reject IP address", () => {

    assert.equal(
        bootstrap.resolve("192.168.1.1"), null
    );
});

console.log("\n=== SYNTHETIC TESTS ===");

const synthetic = new Bootstrap({
    version: "1.0",
    services: [
        [
            ["example"],
            [
                "https://rdap.example.com/",
                "https://backup.example.com/rdap/",
                "http://insecure.example.com/"
            ]
        ],
        [
            ["co.example"],
            ["https://specific.example.com/"]
        ]
    ]
});

test("Multiple HTTPS endpoints", () => {

    const r = synthetic.resolve("test.example");

    assert.equal(r.urls.length, 2);
});

test("Longest suffix match", () => {

    const r = synthetic.resolve("test.co.example");

    assert.equal(r.suffix, "co.example");

    assert.equal(
        r.urls[0],
        "https://specific.example.com/domain/test.co.example"
    );
});

test("Reject HTTP endpoint", () => {

    assert.equal(
        normalizeBase("http://rdap.example.com/"),
        null
    );
});

test("Reject embedded credentials", () => {

    assert.equal(
        normalizeBase("https://user:pass@rdap.example.com/"),
        null
    );
});

test("Reject local IP endpoint", () => {

    assert.equal(
        normalizeBase("https://192.168.1.1/"),
        null
    );
});

test("Reject custom port", () => {

    assert.equal(
        normalizeBase("https://rdap.example.com:8443/"),
        null
    );
});

test("Reject URL query", () => {

    assert.equal(
        normalizeBase("https://rdap.example.com/?x=1"),
        null
    );
});

test("Normalize missing trailing slash", () => {

    assert.equal(
        normalizeBase("https://rdap.example.com/rdap"),
        "https://rdap.example.com/rdap/"
    );
});

test("Reject invalid bootstrap", () => {

    assert.throws(() => new Bootstrap({}));
});

test("Reject empty bootstrap", () => {

    assert.throws(() => new Bootstrap({
        version: "1.0",
        services: []
    }));
});

console.log("\n=== RESULT ===");

console.log(`${passed} passed, ${failed} failed`);

process.exitCode = failed ? 1 : 0;
