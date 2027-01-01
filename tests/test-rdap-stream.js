"use strict";

const assert = require("node:assert/strict");

const {
    request,
    MAX_RESPONSE_BYTES: LIMIT
} = require("../js/rdap-client.js");

const URL =
    "https://rdap.example.com/domain/example.com";

let passed = 0;

async function test(name, fn) {
    await fn();
    passed++;
    console.log("PASS:", name);
}

function jsonOfSize(size) {
    return '{"x":"' + "a".repeat(size - 8) + '"}';
}

async function main() {

    console.log("=== RDAP STREAM TESTS ===");
    console.log("Maximum bytes:", LIMIT);

    assert.equal(LIMIT, 131072);

    await test("Normal JSON", async () => {

        const data = await request(URL, {
            fetchFn: async () =>
                new Response('{"domain":"example.com"}')
        });

        assert.equal(data.domain, "example.com");
    });

    await test("UTF-8 across chunk boundaries", async () => {

        const bytes = new TextEncoder().encode(
            '{"owner":"Société Générale"}'
        );

        const stream = new ReadableStream({
            start(controller) {
                for (const byte of bytes)
                    controller.enqueue(
                        Uint8Array.of(byte)
                    );
                controller.close();
            }
        });

        const data = await request(URL, {
            fetchFn: async () => new Response(stream)
        });

        assert.equal(data.owner, "Société Générale");
    });

    for (const size of [LIMIT - 1, LIMIT]) {

        await test(`Accept ${size} bytes`, async () => {

            const body = jsonOfSize(size);

            assert.equal(
                Buffer.byteLength(body), size
            );

            const data = await request(URL, {
                fetchFn: async () => new Response(body)
            });

            assert.equal(data.x.length, size - 8);
        });
    }

    await test("Reject limit + 1 byte", async () => {

        await assert.rejects(
            request(URL, {
                fetchFn: async () =>
                    new Response(jsonOfSize(LIMIT + 1))
            }),
            { code: "RESPONSE_TOO_LARGE" }
        );
    });

    await test("Reject oversized Content-Length", async () => {

        await assert.rejects(
            request(URL, {
                fetchFn: async () => new Response(
                    "{}",
                    {
                        headers: {
                            "Content-Length":
                                String(LIMIT + 1)
                        }
                    }
                )
            }),
            { code: "RESPONSE_TOO_LARGE" }
        );
    });

    await test("Abort excessive streaming", async () => {

        let chunks = 0;
        let aborted = false;

        await assert.rejects(
            request(URL, {
                fetchFn: async (url, options) => {

                    options.signal.addEventListener(
                        "abort",
                        () => { aborted = true; }
                    );

                    return new Response(
                        new ReadableStream({
                            pull(controller) {

                                chunks++;

                                controller.enqueue(
                                    new Uint8Array(32768)
                                );

                                if (chunks === 100)
                                    controller.close();
                            }
                        })
                    );
                }
            }),
            { code: "RESPONSE_TOO_LARGE" }
        );

        console.log("Chunks produced:", chunks);
        console.log("Abort triggered:", aborted);

        assert.equal(aborted, true);
        assert.ok(chunks < 100);
    });

    await test("Invalid JSON", async () => {

        await assert.rejects(
            request(URL, {
                fetchFn: async () =>
                    new Response("invalid JSON")
            }),
            { code: "INVALID_JSON" }
        );
    });

    await test("UTF-8 byte limit, not character limit", async () => {

        const body =
            '{"x":"' + "é".repeat(LIMIT / 2) + '"}';

        assert.ok(body.length < LIMIT);
        assert.ok(Buffer.byteLength(body) > LIMIT);

        await assert.rejects(
            request(URL, {
                fetchFn: async () => new Response(body)
            }),
            { code: "RESPONSE_TOO_LARGE" }
        );
    });

    console.log("\n=== RESULT ===");
    console.log(`${passed} passed, 0 failed`);
    console.log("Real HTTPS requests: 0");
}

main().catch(e => {
    console.error(e);
    process.exitCode = 1;
});
