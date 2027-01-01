"use strict";

const assert = require("node:assert/strict");
const safe = require("../js/mailhops-safe-url.js");

let accepted = 0;
let rejected = 0;

function accept(name,input,expected) {
    assert.equal(
        safe.unsubscribe(input),
        expected,
        name
    );

    accepted++;
    console.log("PASS: ACCEPT:",name);
}

function reject(name,input) {
    assert.equal(
        safe.unsubscribe(input),
        null,
        name
    );

    rejected++;
    console.log("PASS: REJECT:",name);
}

console.log("=== LEGITIMATE URLS ===");

accept(
    "HTTPS",
    "https://example.org/unsubscribe",
    "https://example.org/unsubscribe"
);

accept(
    "HTTP",
    "http://example.org/unsubscribe",
    "http://example.org/unsubscribe"
);

accept(
    "Scheme and hostname normalization",
    "HTTPS://EXAMPLE.ORG/unsubscribe",
    "https://example.org/unsubscribe"
);

accept(
    "Encoded space in path",
    "https://example.org/a%20b",
    "https://example.org/a%20b"
);

accept(
    "Encoded UTF-8",
    "https://example.org/caf%C3%A9",
    "https://example.org/caf%C3%A9"
);

accept(
    "HTTPS query parameters",
    "https://example.org/u?id=1&mode=unsubscribe",
    "https://example.org/u?id=1&mode=unsubscribe"
);

accept(
    "Single mailbox",
    "mailto:list@example.org",
    "mailto:list@example.org"
);

accept(
    "Mailbox with plus addressing",
    "mailto:list+unsubscribe@example.org",
    "mailto:list+unsubscribe@example.org"
);

accept(
    "Encoded mail subject",
    "mailto:list@example.org?subject=Please%20unsubscribe",
    "mailto:list@example.org?subject=Please%20unsubscribe"
);

accept(
    "Subject and body",
    "mailto:list@example.org?subject=unsubscribe&body=Please%20remove",
    "mailto:list@example.org?subject=unsubscribe&body=Please%20remove"
);

console.log("=== CONTROL AND DIRECTIONAL CHARACTERS ===");

const base = "https://example.org/";

reject("Raw NUL",base+"\x00");
reject("Raw TAB",base+"\x09");
reject("Raw CR",base+"\x0d");
reject("Raw DEL",base+"\x7f");
reject("Raw C1 control",base+"\u0085");
reject("Raw Arabic letter mark",base+"\u061c");
reject("Raw left-to-right mark",base+"\u200e");
reject("Raw directional override",base+"\u202e");
reject("Raw directional isolate",base+"\u2066");
reject("Encoded directional override",base+"%E2%80%AE");

console.log("=== ENCODING HARDENING ===");

reject("Encoded NUL",base+"%00");
reject("Encoded TAB",base+"%09");
reject("Encoded backslash",base+"%5C");
reject("Double encoded newline",base+"%250A");
reject("Double encoded space",base+"%2520");
reject("Malformed percent escape",base+"%ZZ");

console.log("=== MALFORMED HTTP URLS ===");

reject("Missing authority", "https:///example.org/");
reject("Missing double slash", "https:example.org/");
reject("Embedded username", "https://user@example.org/");
reject("Embedded credentials", "https://user:pass@example.org/");

console.log("=== MAILTO HARDENING ===");

reject(
    "Multiple recipients",
    "mailto:a@example.org,b@example.org"
);

reject(
    "Leading mailbox dot",
    "mailto:.user@example.org"
);

reject(
    "Consecutive mailbox dots",
    "mailto:user..name@example.org"
);

reject(
    "Trailing mailbox dot",
    "mailto:user.@example.org"
);

reject(
    "Forbidden Bcc parameter",
    "mailto:user@example.org?bcc=other@example.org"
);

reject(
    "Forbidden Cc parameter",
    "mailto:user@example.org?cc=other@example.org"
);

reject(
    "Duplicate subject parameter",
    "mailto:user@example.org?subject=a&Subject=b"
);

reject(
    "Encoded mail header injection",
    "mailto:user@example.org?subject=x%0D%0ABcc:y"
);

console.log("=== LENGTH LIMITS ===");

reject(
    "URL exceeds maximum length by one",
    base+"x".repeat(8193-base.length)
);

reject(
    "Mail parameter exceeds maximum length by one",
    "mailto:user@example.org?body="+"x".repeat(1025)
);

console.log("=== SUMMARY ===");

assert.equal(accepted,10);
assert.equal(rejected,30);

console.log("Accepted:",accepted);
console.log("Rejected:",rejected);

console.log(
    "RESULT:",
    accepted+rejected,
    "URL hardening checks passed"
);
