"use strict";

const assert = require("node:assert/strict");

const cache = require(
    "../js/mailhops-legacy-cache.js"
);

function deferred() {

    let resolve;
    let reject;

    const promise = new Promise((a,b) => {

        resolve = a;
        reject = b;
    });

    return {promise,resolve,reject};
}

function clone(value) {

    return JSON.parse(JSON.stringify(value));
}

function response(id) {

    return {

        route:[{id}]
    };
}

function harness(initial={}) {

    let data = clone(initial);

    let date = new Date(
        "2027-01-01T10:00:00Z"
    );

    let readHook = async () => {};
    let writeHook = async () => {};

    const calls = {

        reads:0,
        writes:0,
        active:0,
        maximum:0
    };

    const storage = {

        async get(key) {

            assert.equal(key,"messages");

            calls.reads++;

            await readHook();

            return clone(data);
        },

        async set(value) {

            calls.writes++;
            calls.active++;

            calls.maximum = Math.max(
                calls.maximum,
                calls.active
            );

            try {

                await writeHook(value);

                // Simulate persistence through
                // JSON serialization.

                data = clone(value);

            } finally {

                calls.active--;
            }
        }
    };

    const instance = cache.create(
        storage,
        () => date
    );

    return {

        instance,
        calls,

        state:() => clone(data),

        setDate:value => {

            date = new Date(value);
        },

        setRead:fn => {

            readHook = fn;
        },

        setWrite:fn => {

            writeHook = fn;
        }
    };
}

let passed = 0;

async function test(name,fn) {

    await fn();

    passed++;

    console.log("PASS:",name);
}

async function main() {

    await test("Historical UTC date format",async () => {

        assert.equal(

            cache.dateKey(
                new Date("2027-01-01T10:00:00Z")
            ),

            "2027-0-1"
        );
    });

    await test("Real Base64 hashes accepted",async () => {

        const hash = Buffer.from(
            "2027-01-01T10:00:00.000Z8.8.8.8"
        ).toString("base64");

        assert.ok(cache.validHash(hash));

        assert.ok(cache.validHash("ab+/cd=="));

        const h = harness();

        await h.instance.put(hash,response(1));

        assert.deepEqual(

            await h.instance.get(hash),

            response(1)
        );
    });

    await test("Unsafe hashes rejected",async () => {

        const h = harness();

        for (const hash of [

            null,undefined,123,{},
            "",
            "__proto__",
            "constructor",
            "prototype",
            "abc\n",
            "abc<script>",
            "abc=def",
            "x".repeat(65537)

        ]) {

            assert.equal(cache.validHash(hash),false);

            assert.equal(

                await h.instance.put(
                    hash,response(1)
                ),

                false
            );
        }

        assert.equal(h.calls.reads,0);
        assert.equal(h.calls.writes,0);
    });

    await test("Cache miss",async () => {

        const h = harness();

        assert.equal(

            await h.instance.get("hash100"),

            null
        );
    });

    await test("Persistent dictionary",async () => {

        const h = harness();

        await h.instance.put(
            "hash100",response(100)
        );

        const state = h.state();

        assert.equal(

            Array.isArray(state.messages.list),

            false
        );

        assert.deepEqual(

            state.messages.list.hash100,

            response(100)
        );

        assert.deepEqual(

            await h.instance.get("hash100"),

            response(100)
        );
    });

    await test("Concurrent writes preserve every entry",async () => {

        const h = harness();

        const results = await Promise.all(

            Array.from(

                {length:100},

                (_,i) => h.instance.put(
                    "hash"+i,response(i)
                )
            )
        );

        assert.ok(results.every(Boolean));

        const list = h.state().messages.list;

        assert.equal(Object.keys(list).length,100);

        for (let i=0;i<100;i++) {

            assert.deepEqual(

                list["hash"+i],

                response(i)
            );
        }

        assert.equal(h.calls.maximum,1);
    });

    await test("Concurrent write and remove",async () => {

        const h = harness();

        await h.instance.put(
            "hash100",response(100)
        );

        await Promise.all([

            h.instance.put(
                "hash200",response(200)
            ),

            h.instance.remove("hash100"),

            h.instance.put(
                "hash300",response(300)
            )
        ]);

        assert.deepEqual(

            Object.keys(
                h.state().messages.list
            ).sort(),

            ["hash200","hash300"]
        );
    });

    await test("Same key follows queue order",async () => {

        const h = harness();

        await Promise.all([

            h.instance.put(
                "hash100",response(1)
            ),

            h.instance.remove("hash100"),

            h.instance.put(
                "hash100",response(2)
            )
        ]);

        assert.deepEqual(

            await h.instance.get("hash100"),

            response(2)
        );
    });

    await test("Reads wait for preceding writes",async () => {

        const h = harness();

        const gate = deferred();
        const started = deferred();

        h.setWrite(async () => {

            started.resolve();

            await gate.promise;
        });

        const writing = h.instance.put(
            "hash100",response(100)
        );

        await started.promise;

        const reading = h.instance.get(
            "hash100"
        );

        assert.equal(h.calls.reads,1);

        gate.resolve();

        await writing;

        assert.deepEqual(

            await reading,

            response(100)
        );
    });

    await test("Expired cache not returned",async () => {

        const h = harness({

            messages:{

                cached:"2026-11-31",

                list:{

                    hash100:response(100)
                }
            }
        });

        assert.equal(

            await h.instance.get("hash100"),

            null
        );
    });

    await test("Daily rollover resets old entries",async () => {

        const h = harness();

        await h.instance.put(
            "hash100",response(100)
        );

        h.setDate("2027-01-02T00:00:01Z");

        await h.instance.put(
            "hash200",response(200)
        );

        assert.equal(

            h.state().messages.cached,

            "2027-0-2"
        );

        assert.deepEqual(

            Object.keys(h.state().messages.list),

            ["hash200"]
        );
    });

    await test("Malformed cached responses ignored",async () => {

        const h = harness({

            messages:{

                cached:"2027-0-1",

                list:{

                    hash100:null,
                    hash200:{route:"invalid"},
                    hash300:response(300)
                }
            }
        });

        assert.equal(

            await h.instance.get("hash100"),

            null
        );

        assert.equal(

            await h.instance.get("hash200"),

            null
        );

        assert.deepEqual(

            await h.instance.get("hash300"),

            response(300)
        );
    });

    await test("Malformed response cannot be stored",async () => {

        const h = harness();

        for (const value of [

            null,undefined,123,{},
            {route:null},
            {route:"invalid"}

        ]) {

            assert.equal(

                await h.instance.put(
                    "hash100",value
                ),

                false
            );
        }

        assert.equal(h.calls.writes,0);
    });

    await test("Failed write does not poison queue",async () => {

        const h = harness();

        h.setWrite(async () => {

            throw new Error("Storage failure");
        });

        await assert.rejects(

            h.instance.put(
                "hash100",response(100)
            ),

            /Storage failure/
        );

        h.setWrite(async () => {});

        assert.equal(

            await h.instance.put(
                "hash200",response(200)
            ),

            true
        );
    });

    await test("Failed read does not poison queue",async () => {

        const h = harness();

        h.setRead(async () => {

            throw new Error("Read failure");
        });

        await assert.rejects(

            h.instance.get("hash100"),

            /Read failure/
        );

        h.setRead(async () => {});

        assert.equal(

            await h.instance.put(
                "hash100",response(100)
            ),

            true
        );
    });

    await test("Obsolete queued operation skipped",async () => {

        const h = harness();

        let current = true;

        const gate = deferred();
        const started = deferred();

        h.setWrite(async () => {

            started.resolve();

            await gate.promise;
        });

        const first = h.instance.put(
            "hash100",response(100)
        );

        await started.promise;

        const second = h.instance.put(

            "hash200",

            response(200),

            () => current
        );

        current = false;

        gate.resolve();

        await first;

        assert.equal(await second,false);

        assert.equal(h.calls.writes,1);

        assert.equal(

            await h.instance.get("hash200"),

            null
        );
    });

    await test("Obsolete remove skipped after read",async () => {

        const h = harness();

        await h.instance.put(
            "hash100",response(100)
        );

        let current = true;

        const gate = deferred();
        const started = deferred();

        h.setRead(async () => {

            started.resolve();

            await gate.promise;
        });

        const removing = h.instance.remove(

            "hash100",

            () => current
        );

        await started.promise;

        current = false;

        gate.resolve();

        assert.equal(await removing,false);

        assert.equal(h.calls.writes,1);

        assert.ok(

            Object.hasOwn(
                h.state().messages.list,
                "hash100"
            )
        );
    });

    await test("Remove missing entry is harmless",async () => {

        const h = harness();

        assert.equal(

            await h.instance.remove("hash100"),

            true
        );

        assert.equal(h.calls.writes,0);
    });

    await test("Already obsolete read skipped",async () => {

        const h = harness();

        assert.equal(

            await h.instance.get(
                "hash100",()=>false
            ),

            null
        );

        assert.equal(h.calls.reads,0);
    });

    await test("Prototype keys excluded during migration",async () => {

        const h = harness({

            messages:{

                cached:"2027-0-1",

                list:JSON.parse(
                    '{"__proto__":{"route":[]},' +
                    '"constructor":{"route":[]},' +
                    '"hash100":{"route":[]}}'
                )
            }
        });

        await h.instance.put(
            "hash200",response(200)
        );

        assert.deepEqual(

            Object.keys(
                h.state().messages.list
            ).sort(),

            ["hash100","hash200"]
        );
    });

    assert.equal(passed,20);

    console.log(

        "RESULT:",passed,

        "Legacy cache checks passed"
    );
}

main().catch(error => {

    console.error(error);

    process.exitCode = 1;
});
