"use strict";

const assert = require("node:assert/strict");

const safe = require(
    "../js/mailhops-safe-url.js"
);

let passed = 0;

function test(name,fn) {

    fn();

    passed++;

    console.log("PASS:",name);
}

test("Public interface frozen",() => {

    assert.ok(Object.isFrozen(safe));
});

test("Legitimate unsubscribe URLs",() => {

    for (const url of [

        "https://example.org/unsubscribe",
        "http://example.org/unsubscribe",
        "https://example.org/u?id=123&token=abc",
        "mailto:unsubscribe@example.org",
        "mailto:user@example.org?subject=unsubscribe"

    ]) {

        assert.ok(safe.unsubscribe(url),url);
    }
});

test("Dangerous URL protocols rejected",() => {

    for (const url of [

        "javascript:alert(1)",
        "JaVaScRiPt:alert(1)",
        "data:text/html,test",
        "file:///etc/passwd",
        "ftp://example.org/",
        "blob:https://example.org/test",
        "chrome://settings/",
        "resource://test/",
        "moz-extension://test/",
        "//example.org/test",
        "/relative/path"

    ]) {

        assert.equal(
            safe.unsubscribe(url),null,url
        );
    }
});

test("Malformed and deceptive URLs rejected",() => {

    for (const url of [

        " https://example.org/",
        "https://example.org/\n",
        "https://user@example.org/",
        "https://user:password@example.org/",
        "https://example.org\\@evil.invalid/",
        "https:/// ",
        "https://",
        "mailto:",
        "mailto://example.org/",
        "mailto:user@example.org#fragment",
        "https://example.org/\u202e",
        "https://example.org/%0a",
        "mailto:user@example.org?subject=x%0d%0aBcc:y"

    ]) {

        assert.equal(
            safe.unsubscribe(url),null,url
        );
    }
});

test("Oversized URL rejected",() => {

    assert.equal(
        safe.unsubscribe(
            "https://example.org/" +
            "x".repeat(1000000)
        ),
        null
    );
});

test("Strict IPv4 addresses",() => {

    for (const value of [

        "0.0.0.0",
        "127.0.0.1",
        "192.168.1.254",
        "255.255.255.255",
        "8.8.8.8"

    ]) {

        assert.equal(safe.ip(value),value);
    }
});

test("Invalid IPv4 addresses",() => {

    for (const value of [

        "256.1.1.1",
        "1.2.3",
        "127.1",
        "2130706433",
        "0x7f000001",
        "0177.0.0.1",
        "1.2.3.004",
        "1.2.3.4/24",
        "1.2.3.4:80",
        "1.2.3.4/../../test",
        "1.2.3.4?query=x"

    ]) {

        assert.equal(safe.ip(value),null,value);
    }
});

test("Valid IPv6 addresses",() => {

    for (const value of [

        "::",
        "::1",
        "2001:db8::1",
        "2001:0db8:0:0:0:0:0:1",
        "::ffff:192.0.2.1",
        "fe80::1234"

    ]) {

        assert.ok(safe.ip(value),value);
    }
});

test("Invalid IPv6 addresses",() => {

    for (const value of [

        "2001:::1",
        "2001:db8::1::2",
        "[::1]",
        "fe80::1%eth0",
        "::1/64",
        "::ffff:999.0.0.1",
        "::1]/@evil.invalid",
        "gggg::1"

    ]) {

        assert.equal(safe.ip(value),null,value);
    }
});

test("WHOIS destination fixed",() => {

    for (const address of [

        "8.8.8.8",
        "2001:db8::1"

    ]) {

        const url = new URL(
            safe.whois(address)
        );

        assert.equal(
            url.origin,
            "https://www.mailhops.com"
        );

        assert.equal(
            decodeURIComponent(url.pathname),
            "/whois/"+address
        );
    }

    assert.equal(
        safe.whois("../evil"),null
    );
});

test("ASN range and destination",() => {

    for (const value of [

        1,15169,"AS15169",
        "as15169",4294967295

    ]) {

        const url = new URL(
            safe.asn(value)
        );

        assert.equal(
            url.origin,
            "https://dnschecker.org"
        );

        assert.equal(
            url.pathname,
            "/asn-whois-lookup.php"
        );
    }

    for (const value of [

        0,-1,1.5,NaN,Infinity,
        4294967296,"AS-1",
        "15169&other=1",
        "AS15169<script>"

    ]) {

        assert.equal(safe.asn(value),null);
    }
});

test("Local flags preserved",() => {

    for (const code of [

        "FR","US","GB","JP","DE",
        "europeanunion","scotland"

    ]) {

        assert.equal(

            safe.flag(code),

            "/images/flags/" +
            code.toLowerCase()+".png"
        );
    }
});

test("Unauthorized flag paths rejected",() => {

    for (const code of [

        "../auth/pass",
        "../../evil",
        "fr.png",
        "fr?test",
        "fr#test",
        "https://example.org/fr",
        "zz",
        "__proto__",
        "constructor"

    ]) {

        assert.equal(
            safe.flag(code),
            "/images/local.png"
        );
    }
});

test("Map destination and route",() => {

    const url = new URL(safe.map(

        [
            {ip:"8.8.8.8"},
            {ip:"2001:db8::1"}
        ],

        {
            version:"1.0",
            lang:"fr",
            unit:"km"
        },

        {
            time:123,
            date:"2027-01-01T10:00:00Z"
        }
    ));

    assert.equal(
        url.origin,
        "https://api.mailhops.com"
    );

    assert.equal(
        url.pathname,"/v2/map/"
    );

    assert.equal(
        url.searchParams.get("r"),
        "8.8.8.8,2001:db8::1"
    );

    assert.equal(
        url.searchParams.get("l"),"fr"
    );

    assert.equal(
        url.searchParams.get("u"),"km"
    );

    assert.equal(
        url.searchParams.get("t"),"123"
    );
});

test("Map parameter injection prevented",() => {

    const payload = "abc&r=evil&u=bad#fragment";

    const url = new URL(safe.map(

        [{ip:"8.8.8.8"}],

        {
            api_key:payload,
            owm_key:payload,
            lang:"fr&evil=1",
            unit:"km&evil=1"
        },

        {
            map_url:"https://evil.invalid/",
            date:payload
        }
    ));

    assert.equal(
        url.origin,
        "https://api.mailhops.com"
    );

    assert.equal(
        url.searchParams.get("api_key"),
        payload
    );

    assert.equal(
        url.searchParams.get("owm_key"),
        payload
    );

    assert.equal(
        url.searchParams.get("d"),
        payload
    );

    assert.deepEqual(
        url.searchParams.getAll("r"),
        ["8.8.8.8"]
    );

    assert.equal(
        url.searchParams.get("l"),"en"
    );

    assert.equal(
        url.searchParams.get("u"),"mi"
    );

    assert.equal(url.hash,"");

    assert.equal(
        url.searchParams.has("evil"),false
    );
});

test("Malformed routes rejected",() => {

    for (const route of [

        null,
        {},
        [],
        [null],
        [{ip:"javascript:alert(1)"}],
        [{ip:"1.2.3.4&evil=1"}],
        [{ip:"https://evil.invalid"}],

        Array.from(
            {length:257},
            () => ({ip:"8.8.8.8"})
        )

    ]) {

        assert.equal(
            safe.map(route,{},{}),null
        );
    }
});

test("Maximum route length",() => {

    const route = Array.from(
        {length:256},
        () => ({ip:"8.8.8.8"})
    );

    const url = new URL(
        safe.map(route,{},{})
    );

    assert.equal(
        url.searchParams.get("r")
            .split(",").length,
        256
    );
});

test("No coercion of hostile objects",() => {

    let coercions = 0;

    const hostile = {

        [Symbol.toPrimitive]() {

            coercions++;

            throw new Error(
                "Unexpected coercion"
            );
        }
    };

    for (const fn of [

        safe.unsubscribe,
        safe.ip,
        safe.whois,
        safe.asn

    ]) {

        assert.equal(fn(hostile),null);
    }

    assert.equal(
        safe.flag(hostile),
        "/images/local.png"
    );

    assert.equal(

        safe.map(
            [{ip:hostile}],{},{}
        ),

        null
    );

    assert.equal(coercions,0);
});

assert.equal(passed,18);

console.log(
    "RESULT:",
    passed,
    "Safe URL checks passed"
);
