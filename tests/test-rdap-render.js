"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const elements = new Map();

let passed = 0;

const document = {

    getElementById(id) {

        if (!elements.has(id)) {

            elements.set(id, {

                textContent: "",
                dataset: {},

                set innerHTML(value) {

                    throw new Error(
                        "Unsafe HTML rendering: " + id
                    );
                }
            });
        }

        return elements.get(id);
    }
};

const context = vm.createContext({ document });

vm.runInContext(
    fs.readFileSync(
        "js/mailhops-safe-dom.js", "utf8"
    ),
    context,
    { filename: "js/mailhops-safe-dom.js" }
);

assert.equal(
    vm.runInContext(
        "typeof MailHopsSafeDOM.safeText",
        context
    ),
    "function"
);


const source = fs.readFileSync(
    "js/mailhops_details.js", "utf8"
);

const start = source.indexOf(
    "function renderRDAP("
);

assert.ok(start >= 0);

vm.runInContext(
    source.slice(start),
    context
);

const render = vm.runInContext(
    "renderRDAP", context
);

const text = id =>
    document.getElementById(id).textContent;

const level = () =>
    document.getElementById("mh-rdap")
        .dataset.level;

function test(name, fn) {

    fn();

    passed++;

    console.log("PASS:", name);
}

function result() {

    return {

        status: "ok",
        stale: false,

        resolution: {
            rdapDomain: "example.com"
        },

        info: {
            owner: {
                name: "Example Organization",
                status: "identified"
            },
            created: "2000-01-01T00:00:00Z",
            registrar: "Example Registrar"
        },

        risk: {
            level: "green",
            ageDays: 9858,
            reasons: []
        }
    };
}

test("Pending analysis", () => {

    render(null);

    assert.equal(level(), "gray");
    assert.match(text("rdap-status"), /pending/);
});

test("Identified owner", () => {

    render(result());

    assert.equal(level(), "green");

    assert.equal(
        text("rdap-owner"),
        "Owner: Example Organization"
    );
});

test("Creation date and age", () => {

    render(result());

    assert.match(text("rdap-created"), /2000/);
    assert.match(text("rdap-created"), /9858 days/);
});

test("Registrar", () => {

    render(result());

    assert.equal(
        text("rdap-registrar"),
        "Registrar: Example Registrar"
    );
});

test("Hidden owner", () => {

    const r = result();

    r.info.owner = {
        name: null,
        status: "hidden"
    };

    r.risk.level = "red";
    r.risk.reasons = ["OWNER_NOT_IDENTIFIED"];

    render(r);

    assert.equal(level(), "red");

    assert.equal(
        text("rdap-owner"),
        "Owner: Redacted"
    );
});

test("Privacy service", () => {

    const r = result();

    r.info.owner = {
        name: null,
        status: "privacy"
    };

    r.risk.level = "red";

    render(r);

    assert.match(
        text("rdap-owner"),
        /privacy service/
    );
});

test("Stale green becomes yellow", () => {

    const r = result();

    r.stale = true;

    render(r);

    assert.equal(level(), "yellow");
});

test("Stale red remains red", () => {

    const r = result();

    r.stale = true;
    r.risk.level = "red";

    render(r);

    assert.equal(level(), "red");
});

test("Network failure is not green", () => {

    render({
        status: "error",
        risk: {
            level: "gray",
            reasons: ["TIMEOUT"]
        }
    });

    assert.equal(level(), "gray");

    assert.match(
        text("rdap-status"),
        /failed/
    );
});

test("Previous owner identified as last known", () => {

    render({

        status: "error",

        lastKnown: result().info,

        risk: {
            level: "gray",
            reasons: ["TIMEOUT"]
        }
    });

    assert.match(
        text("rdap-status"),
        /last known/
    );

    assert.match(
        text("rdap-owner"),
        /Example Organization/
    );
});

test("Untrusted HTML displayed as plain text", () => {

    const r = result();

    const malicious =
        '<img src=x onerror="alert(1)">';

    r.info.owner.name = malicious;

    render(r);

    assert.equal(
        text("rdap-owner"),
        "Owner: " + malicious
    );
});

test("Message change removes previous information", () => {

    render(result());

    render(null, true);

    assert.equal(level(), "gray");
    assert.equal(text("rdap-owner"), "");
    assert.equal(text("rdap-domain"), "");
    assert.equal(text("rdap-created"), "");
    assert.equal(text("rdap-registrar"), "");

    assert.match(
        text("rdap-status"),
        /Message changed/
    );
});

test("Pending message clears previous owner", () => {

    render(result());

    render(null);

    assert.equal(text("rdap-owner"), "");
    assert.equal(text("rdap-created"), "");
});


test("Control and bidi characters neutralized", () => {

    const r = result();

    r.info.owner.name =
        "Example\u0000\u202e\u001bOrganization";

    render(r);

    assert.equal(
        text("rdap-owner"),
        "Owner: Example\ufffd\ufffd\ufffdOrganization"
    );
});

test("Displayed owner length bounded", () => {

    const r = result();

    r.info.owner.name = "X".repeat(10000);

    render(r);

    const displayed = text("rdap-owner");

    assert.equal(displayed.length, 1024);

    assert.equal(
        displayed,
        "Owner: " + "X".repeat(1017)
    );
});

console.log("\n=== RESULT ===");
console.log(`${passed} passed, 0 failed`);
console.log("Real HTTPS requests: 0");
