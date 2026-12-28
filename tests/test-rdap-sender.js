"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

let parsed = [];
let calls = 0;
let passed = 0;

const context = vm.createContext({

    console,
    URL,

    browser: {

        messengerUtilities: {

            async parseMailboxString(author) {

                assert.equal(typeof author, "string");

                calls++;

                return parsed;
            }
        }
    }
});

for (const file of [
    "js/rdap.js",
    "js/rdap-thunderbird.js"
]) {

    vm.runInContext(
        fs.readFileSync(file, "utf8"),
        context,
        { filename: file }
    );
}

const senderDomain = vm.runInContext(
    "RDAPThunderbird.senderDomain",
    context
);

async function test(name, author, addresses, expected) {

    parsed = addresses;

    const result = await senderDomain(author);

    assert.equal(result, expected);

    passed++;

    console.log("PASS:", name, "->", result);
}

async function main() {

    await test(
        "Legitimate bank",
        "Credit Mutuel <contact@creditmutuel.fr>",
        [{ email: "contact@creditmutuel.fr" }],
        "creditmutuel.fr"
    );

    await test(
        "Fraudulent bank",
        "CREDIT MUTUEL <relais71@sunandreams.com>",
        [{ email: "relais71@sunandreams.com" }],
        "sunandreams.com"
    );

    await test(
        "Misleading display name",
        '"contact@creditmutuel.fr" <x@example.com>',
        [{
            name: "contact@creditmutuel.fr",
            email: "x@example.com"
        }],
        "example.com"
    );

    await test(
        "Uppercase domain",
        "user@EXAMPLE.COM",
        [{ email: "user@EXAMPLE.COM" }],
        "example.com"
    );

    await test(
        "International domain",
        "user@café.fr",
        [{ email: "user@café.fr" }],
        "xn--caf-dma.fr"
    );

    await test(
        "Subdomain preserved",
        "user@mail.example.com",
        [{ email: "user@mail.example.com" }],
        "mail.example.com"
    );

    await test(
        "Quoted local part containing @",
        '"user@test"@example.com',
        [{ email: '"user@test"@example.com' }],
        "example.com"
    );

    await test(
        "Multiple senders rejected",
        "a@example.com, b@example.net",
        [
            { email: "a@example.com" },
            { email: "b@example.net" }
        ],
        null
    );

    await test(
        "Missing mailbox",
        "Unknown sender",
        [],
        null
    );

    await test(
        "Missing domain",
        "user@",
        [{ email: "user@" }],
        null
    );

    await test(
        "IP address rejected",
        "user@[192.168.1.1]",
        [{ email: "user@[192.168.1.1]" }],
        null
    );

    await test(
        "Local hostname rejected",
        "user@localhost",
        [{ email: "user@localhost" }],
        null
    );

    await test(
        "URL rejected",
        "invalid",
        [{ email: "user@https://example.com" }],
        null
    );

    const before = calls;

    await test(
        "Empty author",
        "",
        [],
        null
    );

    await test(
        "Null author",
        null,
        [],
        null
    );

    assert.equal(calls, before);

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, 0 failed`);
    console.log("Real HTTPS requests: 0");
}

main().catch(error => {

    console.error(error);

    process.exitCode = 1;
});
