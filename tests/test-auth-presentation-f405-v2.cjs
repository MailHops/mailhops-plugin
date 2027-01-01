"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const P = require(
    "../js/mail-auth-presentation.js"
);

let passed = 0;

function test(name, fn) {

    fn();
    passed++;

    console.log("PASS:",name);
}

function observation(overrides = {}) {

    return {
        method:"dkim",
        source:"authentication-results",
        result:"pass",
        domain:"example.org",
        selector:"mail",
        headerIndex:0,
        resultIndex:0,
        alignment:{
            status:"exact"
        },
        ...overrides
    };
}

function analysis(overrides = {}) {

    return {
        status:"complete",
        complete:true,
        reason:null,
        observations:[observation()],
        trust:{
            authenticationResults:{
                status:"unverified",
                trusted:false,
                reasons:["PROVENANCE_NOT_QUALIFIED"]
            },
            rspamd:{
                status:"absent",
                trusted:false,
                reasons:["HEADER_ABSENT"]
            }
        },
        ...overrides
    };
}

function checkInvariant(model) {

    assert.equal(
        model.status === "complete",
        model.complete
    );

    assert.equal(
        model.provenance,
        "unverified"
    );

    assert.equal(
        model.sources.authenticationResults.trusted,
        false
    );

    assert.equal(
        model.sources.rspamd.trusted,
        false
    );

    for (const row of model.rows) {

        assert.equal(row.trusted,false);
        assert.equal(row.declared,true);
        assert.notEqual(row.color,"green");
    }
}

console.log("\n=== COMPLETENESS MATRIX ===");

const statuses = [
    "complete",
    "incomplete",
    "limit",
    "error",
    "pending",
    "unknown",
    null,
    undefined
];

const flags = [
    true,
    false,
    undefined,
    null,
    0,
    1,
    "true",
    "false",
    [],
    {}
];

for (const status of statuses) {

    for (const flag of flags) {

        test(
            "status=" + String(status) +
            " complete=" + JSON.stringify(flag),

            () => {

                const input = analysis({
                    status,
                    complete:flag
                });

                const model = P.build(input);

                checkInvariant(model);

                if (status === "complete") {

                    if (flag === true) {

                        assert.equal(
                            model.status,
                            "complete"
                        );

                        assert.equal(
                            model.complete,
                            true
                        );

                        assert.equal(
                            model.reason,
                            null
                        );

                    } else {

                        assert.equal(
                            model.status,
                            "incomplete"
                        );

                        assert.equal(
                            model.complete,
                            false
                        );

                        assert.equal(
                            model.reason,
                            "INCONSISTENT_COMPLETENESS"
                        );
                    }

                    assert.equal(
                        model.rows.length,
                        1
                    );

                } else if (status === "incomplete") {

                    assert.equal(
                        model.status,
                        "incomplete"
                    );

                    assert.equal(
                        model.rows.length,
                        1
                    );

                } else {

                    assert.equal(
                        model.rows.length,
                        0
                    );

                    assert.equal(
                        model.status,
                        status === "limit"
                            ? "limit"
                            : "error"
                    );
                }
            }
        );
    }
}

console.log("\n=== ADDITIONAL INVARIANTS ===");

test("Missing completeness property", () => {

    const input = analysis();

    delete input.complete;

    const model = P.build(input);

    checkInvariant(model);

    assert.equal(model.status,"incomplete");

    assert.equal(
        model.reason,
        "INCONSISTENT_COMPLETENESS"
    );
});

test("Missing status property", () => {

    const input = analysis();

    delete input.status;

    const model = P.build(input);

    checkInvariant(model);

    assert.equal(model.status,"error");
    assert.equal(model.rows.length,0);
});

test("Original diagnostic preserved", () => {

    const model = P.build(
        analysis({
            status:"incomplete",
            complete:false,
            reason:"ORIGINAL_DIAGNOSTIC"
        })
    );

    checkInvariant(model);

    assert.equal(
        model.reason,
        "ORIGINAL_DIAGNOSTIC"
    );
});

test("Invalid observation downgrades status", () => {

    const model = P.build(
        analysis({
            observations:[
                observation(),
                null
            ]
        })
    );

    checkInvariant(model);

    assert.equal(model.status,"incomplete");
    assert.equal(model.rows.length,1);

    assert.equal(
        model.reason,
        "INVALID_OBSERVATION"
    );
});

test("Budget limit overrides completeness", () => {

    const model = P.build(
        analysis({
            observations:Array.from(
                {length:257},
                () => observation()
            )
        })
    );

    checkInvariant(model);

    assert.equal(model.status,"limit");
    assert.equal(model.rows.length,0);
});

test("Provenance reasons are bounded", () => {

    const input = analysis();

    input.trust.authenticationResults.reasons =
        Array.from(
            {length:1000},
            (_,i) => "REASON_" + i
        );

    const model = P.build(input);

    checkInvariant(model);

    assert.equal(
        model.sources.authenticationResults
            .reasons.length,
        32
    );

    assert.equal(
        input.trust.authenticationResults
            .reasons.length,
        1000
    );
});

test("Invalid provenance reasons rejected", () => {

    const input = analysis();

    input.trust.authenticationResults.reasons = [
        null,
        false,
        42,
        {},
        [],
        "",
        "\x00",
        "x".repeat(1025),
        "VALID_REASON"
    ];

    const model = P.build(input);

    checkInvariant(model);

    assert.deepEqual(
        model.sources.authenticationResults.reasons,
        ["VALID_REASON"]
    );
});

test("Provenance objects remain independent", () => {

    const input = analysis();
    const before = JSON.stringify(input);

    const a = P.build(input);
    const b = P.build(input);

    assert.notStrictEqual(a.sources,b.sources);

    assert.notStrictEqual(
        a.sources.authenticationResults,
        b.sources.authenticationResults
    );

    assert.notStrictEqual(
        a.sources.authenticationResults.reasons,
        b.sources.authenticationResults.reasons
    );

    a.sources.authenticationResults.reasons.push(
        "MODIFIED"
    );

    assert.equal(JSON.stringify(input),before);

    assert.deepEqual(P.build(input),b);
});

test("Missing provenance remains untrusted", () => {

    const input = analysis();

    delete input.trust;

    const model = P.build(input);

    checkInvariant(model);

    assert.equal(
        model.sources.authenticationResults.status,
        "unknown"
    );

    assert.equal(
        model.sources.rspamd.status,
        "unknown"
    );
});

test("Sparse observation array", () => {

    const rows = new Array(3);

    rows[0] = observation();
    rows[2] = observation({result:"fail"});

    const model = P.build(
        analysis({observations:rows})
    );

    checkInvariant(model);

    assert.equal(model.status,"incomplete");
    assert.equal(model.rows.length,2);
});

console.log("\n=== BROWSER COMPATIBILITY ===");

const source = fs.readFileSync(
    "js/mail-auth-presentation.js",
    "utf8"
);

const context = vm.createContext({});

test("Loads without CommonJS or browser APIs", () => {

    vm.runInContext(source,context);

    assert.equal(
        vm.runInContext(
            "typeof MailAuthPresentation.build",
            context
        ),
        "function"
    );

    assert.equal(
        vm.runInContext("typeof module",context),
        "undefined"
    );

    assert.equal(
        vm.runInContext("typeof browser",context),
        "undefined"
    );

    assert.equal(
        vm.runInContext("typeof document",context),
        "undefined"
    );
});

test("Browser and CommonJS results are identical", () => {

    const fixtures = JSON.parse(
        fs.readFileSync(
            "fixtures-f405-j.json",
            "utf8"
        )
    );

    assert.equal(fixtures.length,30);

    for (const fixture of fixtures) {

        context.input = JSON.stringify(
            fixture.analysis
        );

        const browserResult = vm.runInContext(
            `JSON.stringify(
                MailAuthPresentation.build(
                    JSON.parse(input)
                )
            )`,
            context
        );

        assert.equal(
            browserResult,
            JSON.stringify(
                P.build(fixture.analysis)
            )
        );
    }

    console.log(
        "PASS: All 30 browser-mode fixtures identical"
    );
});

assert.equal(passed,92);

console.log("\n=== SUMMARY ===");

console.log(
    "RESULT:",
    passed,
    "invariant checks passed"
);
