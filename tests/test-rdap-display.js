"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const badges = new Map();

let requests = 0;
let passed = 0;

const cache = new Map();
const delayed = new Map();

function result(level, extra = {}) {

    return {
        status: "ok",
        stale: false,
        risk: {
            level,
            reasons: []
        },
        ...extra
    };
}

const service = {

    async peek(hostname) {

        return cache.get(hostname) ||
            result("gray", { status: "pending" });
    },

    async analyze(hostname) {

        requests++;

        if (delayed.has(hostname))
            return delayed.get(hostname);

        return result("red");
    }
};

const context = vm.createContext({

    console,

    browser: {

        messageDisplayAction: {

            async setBadgeText({ tabId, text }) {

                const badge = badges.get(tabId) || {};

                badges.set(tabId, {
                    ...badge, text
                });
            },

            async setBadgeBackgroundColor({
                tabId, color
            }) {

                const badge = badges.get(tabId) || {};

                badges.set(tabId, {
                    ...badge, color
                });
            }
        }
    },

    RDAPThunderbird: {

        async senderDomain(author) {
            return author || null;
        },

        async getService() {
            return service;
        }
    }
});

vm.runInContext(
    fs.readFileSync("js/rdap-display.js", "utf8"),
    context
);

const display = vm.runInContext(
    "RDAPDisplay", context
);

function message(id, author) {

    return { id, author };
}

async function test(name, fn) {

    await fn();

    passed++;

    console.log("PASS:", name);
}

async function main() {

    await test("Badge colors", async () => {

        const expected = {
            green: "OK",
            yellow: "!",
            orange: "!!",
            red: "!!!",
            gray: "?"
        };

        for (const [level, text]
            of Object.entries(expected)) {

            assert.equal(
                display.badgeFor(result(level)).text,
                text
            );
        }
    });

    await test("Pending badge", async () => {

        assert.equal(
            display.badgeFor(null).text,
            "..."
        );
    });

    await test("Stale green is not displayed as OK",
        async () => {

        assert.equal(
            display.badgeFor(
                result("green", { stale: true })
            ).text,
            "~"
        );
    });

    await test("Stale red preserves warning",
        async () => {

        assert.equal(
            display.badgeFor(
                result("red", { stale: true })
            ).text,
            "!~"
        );
    });

    await test("Fresh cache without network",
        async () => {

        cache.set("bank.fr", result("green"));

        const before = requests;

        await display.analyze(
            1, message(100, "bank.fr")
        );

        assert.equal(badges.get(1).text, "OK");
        assert.equal(requests, before);
    });

    await test("Unknown domain triggers analysis",
        async () => {

        const before = requests;

        await display.analyze(
            1, message(101, "spam.com")
        );

        assert.equal(badges.get(1).text, "!!!");
        assert.equal(requests, before + 1);
    });

    await test("Missing sender", async () => {

        const before = requests;

        await display.analyze(
            1, message(102, null)
        );

        assert.equal(badges.get(1).text, "?");
        assert.equal(requests, before);
    });

    await test("Late result cannot overwrite next message",
        async () => {

        let release;

        delayed.set(
            "slow.com",
            new Promise(resolve => {
                release = resolve;
            })
        );

        const before = requests;

        const slow = display.analyze(
            1, message(103, "slow.com")
        );

        await new Promise(resolve =>
            setImmediate(resolve)
        );

        assert.equal(requests, before + 1);
        assert.equal(badges.get(1).text, "...");

        await display.analyze(
            1, message(104, "bank.fr")
        );

        assert.equal(badges.get(1).text, "OK");

        release(result("red"));

        await slow;

        assert.equal(badges.get(1).text, "OK");

        assert.equal(
            display.getResult(1, 103),
            null
        );

        assert.equal(
            display.getResult(1, 104).risk.level,
            "green"
        );

        delayed.delete("slow.com");
    });

    await test("Independent tabs", async () => {

        await Promise.all([

            display.analyze(
                1, message(105, "bank.fr")
            ),

            display.analyze(
                2, message(106, "spam.com")
            )
        ]);

        assert.equal(badges.get(1).text, "OK");
        assert.equal(badges.get(2).text, "!!!");
    });

    await test("Expired cache refreshed",
        async () => {

        cache.set(
            "expired.com",
            result("green", { stale: true })
        );

        const before = requests;

        await display.analyze(
            3, message(107, "expired.com")
        );

        assert.equal(requests, before + 1);
        assert.equal(badges.get(3).text, "!!!");
    });

    await test("Clearing selection", async () => {

        await display.clear(1);

        assert.equal(badges.get(1).text, "");
        assert.equal(display.getResult(1, 105), null);

        assert.equal(badges.get(2).text, "!!!");
    });

    await test("Closed tab ignores late response",
        async () => {

        let release;

        delayed.set(
            "closed.com",
            new Promise(resolve => {
                release = resolve;
            })
        );

        const before = requests;

        const pending = display.analyze(
            4, message(108, "closed.com")
        );

        await new Promise(resolve =>
            setImmediate(resolve)
        );

        assert.equal(requests, before + 1);

        display.forget(4);

        badges.delete(4);

        release(result("red"));

        await pending;

        assert.equal(badges.has(4), false);
        assert.equal(display.getResult(4, 108), null);
    });

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, 0 failed`);
    console.log("Simulated RDAP requests:", requests);
    console.log("Real HTTPS requests: 0");
}

const watchdog = setTimeout(() => {
    console.error("FAIL: test timeout");
    process.exit(1);
}, 10000);

main().catch(error => {

    console.error(error);
    process.exitCode = 1;

}).finally(() => {

    clearTimeout(watchdog);
});
