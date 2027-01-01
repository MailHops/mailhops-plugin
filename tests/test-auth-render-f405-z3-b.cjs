"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const {
    createHarness
} = require("./safe-dom-harness.cjs");

const presentation = require(
    "../js/mail-auth-presentation.js"
);

const context = vm.createContext({});

for (const file of [
    "js/mailhops-safe-dom.js",
    "js/mail-auth-render.js"
]) {

    vm.runInContext(
        fs.readFileSync(file,"utf8"),
        context,
        {filename:file}
    );
}

const renderer = vm.runInContext(
    "MailAuthRender",context
);

const safe = vm.runInContext(
    "MailHopsSafeDOM",context
);

let passed = 0;

function test(name,fn) {

    fn();

    passed++;

    console.log("PASS:",name);
}

function setup() {

    const h = createHarness();

    const container = safe.element(
        h.document,"div"
    );

    return {h,container};
}

function render(state,snapshot) {

    return renderer.render(
        state.h.document,
        state.container,
        snapshot
    );
}

function descendants(node) {

    return [
        node,
        ...node.children.flatMap(descendants)
    ];
}

function rows(node) {

    return descendants(node).filter(
        item => item.classList.contains(
            "mh-auth-row"
        )
    );
}

function snapshot(model) {

    return {
        status:"complete",
        model,
        error:null
    };
}

function observation(overrides={}) {

    return {

        method:"dkim",
        result:"pass",
        source:"authentication-results",
        domain:"example.org",

        alignment:{
            status:"exact"
        },

        ...overrides
    };
}

function model(observations) {

    return {

        status:"complete",
        complete:true,
        rows:observations
    };
}

test("Pending authentication",() => {

    const s = setup();

    render(s,{status:"pending"});

    assert.match(
        s.container.textContent,
        /Analysis pending/
    );

    assert.equal(rows(s.container).length,0);
});

test("Authentication unavailable",() => {

    const s = setup();

    for (const value of [
        "error","legacy","unknown"
    ]) {

        render(s,{status:value});

        assert.match(
            s.container.textContent,
            /unavailable/
        );

        assert.equal(
            rows(s.container).length,0
        );
    }
});

test("Empty authentication model",() => {

    const s = setup();

    render(s,snapshot(model([])));

    assert.match(
        s.container.textContent,
        /No authentication results found/
    );
});

test("Positive results never appear green",() => {

    const s = setup();

    render(s,snapshot(model([
        observation({
            color:"green",
            icon:"/images/auth/pass.png"
        })
    ])));

    const row = rows(s.container)[0];

    assert.ok(
        row.classList.contains("mh-auth-grey")
    );

    assert.equal(
        row.children[0].getAttribute("src"),
        "/images/auth/neutral.png"
    );

    assert.match(
        row.textContent,
        /Provenance unverified/
    );
});

test("Negative authentication results",() => {

    const s = setup();

    render(s,snapshot(model([
        observation({result:"fail"}),
        observation({result:"reject"}),
        observation({result:"permerror"})
    ])));

    assert.equal(rows(s.container).length,3);

    for (const row of rows(s.container)) {

        assert.ok(
            row.classList.contains("mh-auth-red")
        );
    }
});

test("Temporary errors and unknown results",() => {

    const s = setup();

    render(s,snapshot(model([
        observation({result:"temperror"}),
        observation({result:"softfail"}),
        observation({result:"unknown"})
    ])));

    for (const row of rows(s.container)) {

        assert.ok(
            row.classList.contains(
                "mh-auth-yellow"
            )
        );
    }
});

test("Hostile domain remains literal",() => {

    const s = setup();

    const payload =
        '<img src=x onerror="alert(1)">';

    render(s,snapshot(model([
        observation({domain:payload})
    ])));

    assert.ok(
        s.container.textContent.includes(payload)
    );

    const images = descendants(
        s.container
    ).filter(node => node.localName==="img");

    assert.equal(images.length,1);

    assert.equal(
        images[0].getAttribute("src"),
        "/images/auth/neutral.png"
    );
});

test("Remote supplied icon ignored",() => {

    const s = setup();

    render(s,snapshot(model([
        observation({
            icon:"https://example.invalid/tracker"
        })
    ])));

    assert.equal(
        rows(s.container)[0]
            .children[0].getAttribute("src"),
        "/images/auth/neutral.png"
    );
});

test("Incomplete model is explicitly identified",() => {

    const s = setup();

    render(s,snapshot({
        status:"incomplete",
        complete:false,
        rows:[observation()]
    }));

    assert.match(
        s.container.textContent,
        /analysis incomplete/
    );

    assert.equal(rows(s.container).length,1);
});

test("Invalid observation cannot imply completeness",() => {

    const s = setup();

    render(s,snapshot(model([
        null,
        observation({method:"script"}),
        observation()
    ])));

    assert.match(
        s.container.textContent,
        /analysis incomplete/
    );

    assert.equal(rows(s.container).length,1);
});

test("Observation budget enforced",() => {

    const s = setup();

    render(s,snapshot(model(
        Array.from(
            {length:257},
            () => observation()
        )
    )));

    assert.match(
        s.container.textContent,
        /limit exceeded/
    );

    assert.equal(rows(s.container).length,0);
});

test("Maximum supported observation count",() => {

    const s = setup();

    render(s,snapshot(model(
        Array.from(
            {length:256},
            () => observation()
        )
    )));

    assert.equal(rows(s.container).length,256);
});

test("Repeated rendering replaces previous content",() => {

    const s = setup();

    render(s,snapshot(model([
        observation({
            domain:"old.example"
        })
    ])));

    render(s,snapshot(model([
        observation({
            domain:"new.example"
        })
    ])));

    assert.equal(
        s.container.children.length,1
    );

    assert.doesNotMatch(
        s.container.textContent,
        /old\.example/
    );

    assert.match(
        s.container.textContent,
        /new\.example/
    );
});

test("Pending state removes previous results",() => {

    const s = setup();

    render(s,snapshot(model([
        observation()
    ])));

    render(s,{status:"pending"});

    assert.equal(rows(s.container).length,0);

    assert.doesNotMatch(
        s.container.textContent,
        /example\.org/
    );
});

test("All 30 qualified AUTH fixtures",() => {

    const fixtures = JSON.parse(
        fs.readFileSync(
            "fixtures-f405-j.json","utf8"
        )
    );

    assert.equal(fixtures.length,30);

    let totalRows = 0;

    for (const fixture of fixtures) {

        const s = setup();

        const result = presentation.build(
            fixture.analysis
        );

        render(s,snapshot(result));

        const rendered = rows(s.container);

        assert.equal(
            rendered.length,
            result.rows.length,
            fixture.name
        );

        totalRows += rendered.length;

        for (const row of rendered) {

            assert.equal(
                row.classList.contains(
                    "mh-auth-green"
                ),
                false
            );

            assert.match(
                row.textContent,
                /Provenance unverified/
            );
        }

        console.log(
            "FIXTURE:",
            fixture.name,
            "rows="+rendered.length
        );
    }

    assert.equal(totalRows,68);

    console.log(
        "RESULT: 30 fixtures, 68 observations rendered"
    );
});


test("Hostile alignment object is not coerced",() => {

    const s = setup();

    let coercions = 0;

    const hostile = {

        [Symbol.toPrimitive]() {

            coercions++;

            throw new Error("Unexpected coercion");
        }
    };

    render(s,snapshot(model([
        observation({
            alignment:{
                status:hostile
            }
        })
    ])));

    assert.equal(coercions,0);

    assert.match(
        s.container.textContent,
        /Domain alignment unknown/
    );
});

test("Invalid alignment values remain unknown",() => {

    const s = setup();

    for (const value of [
        null,undefined,123,true,{},
        [],Symbol("test"),
        "__proto__","constructor"
    ]) {

        render(s,snapshot(model([
            observation({
                alignment:{
                    status:value
                }
            })
        ])));

        assert.match(
            s.container.textContent,
            /Domain alignment unknown/
        );
    }
});

assert.equal(passed,17);


console.log(
    "RESULT:",
    passed,
    "AUTH rendering checks passed"
);
