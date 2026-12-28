"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RDAP = require("../js/rdap.js");
const RealClient = require("../js/rdap-client.js");

const {
    Scheduler
} = require("../js/rdap-scheduler.js");

const Client = {
    ...RealClient,

    lookup(domain, options = {}) {
        return RealClient.lookup(domain, {
            ...options,
            scheduler: new Scheduler()
        });
    }
};

const FIXTURES = path.join(
    __dirname, "fixtures", "rdap"
);

let passed = 0;
let failed = 0;

async function test(name, fn) {
    try {
        await fn();
        console.log("PASS:", name);
        passed++;
    } catch (e) {
        console.error("FAIL:", name);
        console.error(e);
        failed++;
    }
}

function fixture(domain, registrar = false) {
    const prefix = registrar
        ? "rdap-registrar-" : "rdap-";

    return fs.readFileSync(
        path.join(FIXTURES, prefix + domain + ".json"),
        "utf8"
    );
}

function response(body, status = 200) {
    return {
        status,
        text: async () => body
    };
}

function mock(domain) {
    const calls = [];

    const fetchFn = async (url, options) => {
        calls.push(url);

        assert.equal(options.credentials, "omit");
        assert.equal(options.redirect, "error");

        if (calls.length > 2)
            throw new Error("Too many requests");

        return response(
            fixture(domain, calls.length === 2)
        );
    };

    return { calls, fetchFn };
}

async function main() {

    console.log("=== RDAP CLIENT TESTS ===");

    await test("FNAC: registry + registrar", async () => {
        const m = mock("fnac.com");

        const r = await Client.lookup(
            "FNAC.COM", m
        );

        assert.equal(m.calls.length, 2);
        assert.equal(r.complete, true);
        assert.equal(r.registrarStatus, "ok");

        assert.equal(
            r.info.owner.name,
            "FNAC DARTY Participations et Services"
        );
    });

    await test("Credit Mutuel FR: registry only", async () => {
        const m = mock("creditmutuel.fr");

        const r = await Client.lookup(
            "creditmutuel.fr", m
        );

        assert.equal(m.calls.length, 1);
        assert.equal(r.complete, true);
        assert.equal(r.info.owner.status, "identified");
    });

    await test("Credit Mutuel COM: Gandi", async () => {
        const m = mock("creditmutuel.com");

        const r = await Client.lookup(
            "creditmutuel.com", m
        );

        assert.equal(m.calls.length, 2);

        assert.equal(
            r.info.owner.name,
            "Confédération Nationale du Crédit Mutuel"
        );
    });

    await test("Spam sender: privacy service", async () => {
        const r = await Client.lookup(
            "sunandreams.com",
            mock("sunandreams.com")
        );

        assert.equal(r.complete, true);
        assert.equal(r.info.owner.status, "privacy");
    });

    await test("Phishing link: hidden owner", async () => {
        const r = await Client.lookup(
            "namivu.app", mock("namivu.app")
        );

        assert.equal(r.complete, true);
        assert.equal(r.info.owner.status, "hidden");
    });

    for (const [status, code] of [
        [404, "NOT_FOUND"],
        [429, "RATE_LIMIT"],
        [403, "FORBIDDEN"],
        [503, "SERVER_ERROR"]
    ]) {
        await test("HTTP " + status, async () => {
            await assert.rejects(
                Client.lookup("example.com", {
                    fetchFn: async () =>
                        response("", status)
                }),
                { code }
            );
        });
    }

    await test("Invalid JSON", async () => {
        await assert.rejects(
            Client.lookup("example.com", {
                fetchFn: async () =>
                    response("<html>Error</html>")
            }),
            { code: "INVALID_JSON" }
        );
    });

    await test("Invalid RDAP object", async () => {
        await assert.rejects(
            Client.lookup("example.com", {
                fetchFn: async () => response("{}")
            }),
            { code: "INVALID_RDAP" }
        );
    });

    await test("Timeout", async () => {
        await assert.rejects(
            Client.lookup("example.com", {
                timeout: 20,
                fetchFn: async (url, options) =>
                    new Promise((resolve, reject) => {
                        options.signal.addEventListener(
                            "abort",
                            () => reject(new Error("Aborted")),
                            { once: true }
                        );
                    })
            }),
            { code: "TIMEOUT" }
        );
    });

    await test("Network failure", async () => {
        await assert.rejects(
            Client.lookup("example.com", {
                fetchFn: async () => {
                    throw new Error("Network down");
                }
            }),
            { code: "NETWORK_ERROR" }
        );
    });

    await test("Registrar unavailable", async () => {
        let calls = 0;

        const r = await Client.lookup("fnac.com", {
            fetchFn: async () => {
                calls++;

                return calls === 1
                    ? response(fixture("fnac.com"))
                    : response("", 503);
            }
        });

        assert.equal(r.complete, false);
        assert.equal(r.registrarStatus, "error");
        assert.equal(r.registrarError, "SERVER_ERROR");
        assert.ok(r.info.created);
    });

    await test("Reject mismatched domain", async () => {
        await assert.rejects(
            Client.lookup("example.com", {
                fetchFn: async () =>
                    response(fixture("fnac.com"))
            }),
            { code: "DOMAIN_MISMATCH" }
        );
    });

    await test("Reject local registrar URL", async () => {
        assert.equal(
            Client.allowedRegistrarURL(
                "https://192.168.1.1/domain/example.com",
                "example.com"
            ),
            false
        );
    });

    await test("Reject HTTP registrar URL", async () => {
        assert.equal(
            Client.allowedRegistrarURL(
                "http://rdap.gandi.net/domain/example.com",
                "example.com"
            ),
            false
        );
    });

    await test("Reject unrelated Gandi service", async () => {
        assert.equal(
            Client.allowedRegistrarURL(
                "https://partners.gandi.net/nameservers/v1",
                "example.com"
            ),
            false
        );
    });

    await test("Reject different referral domain", async () => {
        assert.equal(
            Client.allowedRegistrarURL(
                "https://rdap.gandi.net/domain/other.com",
                "example.com"
            ),
            false
        );
    });

    await test("Block untrusted referral", async () => {
        const data = JSON.parse(fixture("fnac.com"));

        data.links = [{
            rel: "related",
            type: "application/rdap+json",
            href: "https://192.168.1.1/domain/fnac.com"
        }];

        let calls = 0;

        const r = await Client.lookup("fnac.com", {
            fetchFn: async () => {
                calls++;
                return response(JSON.stringify(data));
            }
        });

        assert.equal(calls, 1);
        assert.equal(r.complete, false);
        assert.equal(r.registrarStatus, "blocked");
    });

    await test("Unsupported TLD", async () => {
        await assert.rejects(
            Client.lookup("example.net"),
            { code: "UNSUPPORTED_TLD" }
        );
    });

    await test("Subdomain requires resolution", async () => {
        await assert.rejects(
            Client.lookup("www.namivu.app"),
            { code: "DOMAIN_RESOLUTION_REQUIRED" }
        );
    });

    await test("Invalid domain", async () => {
        await assert.rejects(
            Client.lookup("https://example.com"),
            { code: "INVALID_DOMAIN" }
        );
    });

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, ${failed} failed`);

    process.exitCode = failed ? 1 : 0;
}

main().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
