"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function event() {

    const listeners = [];

    return {

        listeners,

        addListener(fn) {

            listeners.push(fn);
        },

        emit(...args) {

            return Promise.all(
                listeners.map(fn => fn(...args))
            );
        }
    };
}

function deferred() {

    let resolve;
    let reject;

    const promise = new Promise((a,b) => {

        resolve = a;
        reject = b;
    });

    return {promise,resolve,reject};
}

class Element {

    constructor(tag="div") {

        this.localName = tag;
        this.children = [];
        this.attributes = new Map();
        this.classes = new Set();
        this.dataset = {};
        this.style = {};
        this.events = new Map();
        this.disabled = false;
        this._text = "";

        this.classList = {

            add:cls => this.classes.add(cls),

            remove:cls => this.classes.delete(cls),

            contains:cls => this.classes.has(cls),

            toggle:(cls,force) => {

                const enabled =
                    force === undefined
                        ? !this.classes.has(cls)
                        : !!force;

                if (enabled)
                    this.classes.add(cls);
                else
                    this.classes.delete(cls);

                return enabled;
            }
        };
    }

    set textContent(value) {

        assert.equal(typeof value,"string");

        this._text = value;
        this.children.length = 0;
    }

    get textContent() {

        return this._text +
            this.children.map(
                child => child.textContent
            ).join("");
    }

    set innerHTML(value) {

        throw new Error("Forbidden innerHTML");
    }

    set outerHTML(value) {

        throw new Error("Forbidden outerHTML");
    }

    insertAdjacentHTML() {

        throw new Error("Forbidden HTML insertion");
    }

    appendChild(child) {

        assert.ok(child instanceof Element);

        this.children.push(child);

        return child;
    }

    setAttribute(name,value) {

        assert.equal(typeof value,"string");

        assert.ok([

            "src","alt","title",
            "href","target","rel"

        ].includes(name),name);

        if (name === "src") {

            assert.match(
                value,
                /^\/images\/(?:local\.png|flags\/[a-z]+\.png|auth\/[a-z]+\.png)$/
            );
        }

        if (name === "href") {

            assert.ok([

                "http:",
                "https:",
                "mailto:"

            ].includes(new URL(value).protocol));
        }

        this.attributes.set(name,value);
    }

    getAttribute(name) {

        return this.attributes.get(name) ?? null;
    }

    addEventListener(name,fn) {

        if (!this.events.has(name))
            this.events.set(name,[]);

        this.events.get(name).push(fn);
    }

    async click() {

        if (this.disabled)
            return;

        for (const fn of
            this.events.get("click") || []) {

            await fn();
        }
    }
}

function harness(configuration={}) {

    const xhtml = fs.readFileSync(
        "content/mailhops_details.xhtml",
        "utf8"
    );

    const nodes = new Map();

    for (const match of
        xhtml.matchAll(/\bid="([^"]+)"/g)) {

        assert.ok(!nodes.has(match[1]));

        nodes.set(match[1],new Element());
    }

    const get = id => {

        assert.ok(nodes.has(id),"Unknown ID: "+id);

        return nodes.get(id);
    };

    const calls = {

        requests:[],
        tabs:[],
        reads:[],
        writes:[],
        reloads:0
    };

    let storageHook = async () => ({

        messages:{

            list:{
                hash100:{route:[]},
                hash200:{route:[]}
            }
        }
    });

    let writeHook = async () => {};

    const document = {

        getElementById:get,

        createElementNS(namespace,tag) {

            assert.equal(
                namespace,
                "http://www.w3.org/1999/xhtml"
            );

            assert.ok([

                "div","span","a","img","br",
                "strong","small","p","ul","li"

            ].includes(tag),tag);

            return new Element(tag);
        },

        location:{

            reload() {

                calls.reloads++;
            }
        }
    };

    const port = {

        onMessage:event(),

        onDisconnect:event(),

        postMessage(message) {

            assert.equal(
                this.onMessage.listeners.length,1
            );

            assert.equal(
                this.onDisconnect.listeners.length,1
            );

            calls.requests.push(message);

            if (configuration.postFailure)
                throw new Error("Disconnected");
        }
    };

    const browser = {

        runtime:{

            connect(options) {

                assert.equal(
                    options.name,"MailHops"
                );

                return port;
            },

            getURL(path) {

                return "moz-extension://test/"+path;
            }
        },

        tabs:{

            async create(options) {

                calls.tabs.push(options);
            }
        },

        storage:{

            local:{

                async get(key) {

                    calls.reads.push(key);

                    return storageHook(key);
                },

                async set(value) {

                    calls.writes.push(value);

                    return writeHook(value);
                }
            }
        }
    };

    // Deterministic clock: no real waiting.
    const timers = new Map();

    let timerId = 0;
    let now = 0;

    function setTimeout(fn,delay) {

        const id = ++timerId;

        timers.set(id,{

            fn,
            deadline:now+delay
        });

        return id;
    }

    function clearTimeout(id) {

        timers.delete(id);
    }

    function advance(ms) {

        const target = now+ms;

        while (true) {

            const next = [...timers.entries()]
                .filter(
                    ([id,timer]) =>
                        timer.deadline <= target
                )
                .sort(
                    (a,b) =>
                        a[1].deadline-b[1].deadline
                )[0];

            if (!next)
                break;

            const [id,timer] = next;

            timers.delete(id);

            now = timer.deadline;

            timer.fn();
        }

        now = target;
    }

    const context = vm.createContext({

        setTimeout,
        clearTimeout,

        URL,
        URLSearchParams,
        document,
        browser,

        window:{

            location:{

                search:configuration.search ??
                    "?tabId=1"
            }
        }
    });

    for (const file of [

        "js/utils.js",
        "js/mailhops-safe-dom.js",
        "js/mail-auth-render.js",
        "js/mailhops-safe-url.js",
        "js/mailhops-route-render.js",
        "js/mailhops_details.js"

    ]) {

        vm.runInContext(
            fs.readFileSync(file,"utf8"),
            context,
            {filename:file}
        );
    }

    return {

        get,
        port,
        calls,
        advance,
        timerCount:() => timers.size,

        receive:msg =>
            port.onMessage.emit(msg),

        disconnect:() =>
            port.onDisconnect.emit(),

        evaluate:source =>
            vm.runInContext(source,context),

        setStorage:fn => {

            storageHook = fn;
        },

        setWrite:fn => {

            writeHook = fn;
        }
    };
}

function auth(domain,status="complete") {

    return {

        status,

        model:{

            status,
            complete:status === "complete",

            rows:status === "limit"
                ? []
                : [{

                    method:"dkim",
                    result:"pass",
                    source:"authentication-results",
                    domain,

                    alignment:{
                        status:"exact"
                    }
                }]
        },

        error:null
    };
}

function rdap(domain,level="green") {

    return {

        status:"ok",
        stale:false,
        hostname:domain,

        resolution:{
            rdapDomain:domain
        },

        risk:{
            level,
            reasons:[]
        }
    };
}

function details(id=100,generation=1) {

    const domain = "message"+id+".example";

    return {

        cmd:"details",
        messageId:id,
        generation,

        message:{

            id,
            hash:"hash"+id,
            secure:[],

            auth:[{

                type:"Unsubscribe",

                link:
                    "https://"+domain+"/unsubscribe"
            }]
        },

        options:{
            theme:"light",
            unit:"km",
            lang:"fr"
        },

        response:{

            route:[{

                ip:"8.8.8.8",
                host:domain,
                countryCode:"FR"
            }]
        },

        rdap:rdap(domain),
        auth:auth(domain)
    };
}

function cleared(h) {

    assert.equal(
        h.evaluate("selected"),null
    );

    assert.equal(
        h.get("hop-list").textContent,""
    );

    assert.equal(
        h.get("mh-auth").textContent,""
    );

    assert.equal(
        h.get("rdap-domain").textContent,""
    );

    assert.equal(
        h.get("mh-map-button").disabled,true
    );

    assert.equal(
        h.get("mh-reload-button").disabled,true
    );
}

function displayed(h,id,generation) {

    assert.equal(

        h.evaluate("selected.messageId"),id
    );

    assert.equal(

        h.evaluate("selected.generation"),
        generation
    );

    const domain = "message"+id+".example";

    for (const element of [

        "rdap-domain",
        "mh-auth-structured",
        "hop-list"

    ]) {

        assert.ok(

            h.get(element)
                .textContent.includes(domain),

            element
        );
    }
}

let passed = 0;

async function test(name,fn) {

    await fn();

    passed++;

    console.log("PASS:",name);
}

async function main() {

    await test("Initial pending state",async () => {

        const h = harness();

        cleared(h);

        assert.equal(h.calls.requests.length,1);

        assert.equal(
            h.calls.requests[0].command,"details"
        );

        assert.equal(
            h.calls.requests[0].tabId,1
        );

        assert.match(
            h.get("mh-auth-structured").textContent,
            /pending/
        );
    });

    await test("Complete integrated rendering",async () => {

        const h = harness();

        await h.receive(details());

        displayed(h,100,1);

        assert.equal(
            h.get("mh-map-button").disabled,false
        );

        assert.equal(
            h.get("mh-reload-button").disabled,false
        );
    });

    await test("Independent AUTH completion",async () => {

        const h = harness();
        const msg = details();

        msg.auth = {status:"pending"};

        await h.receive(msg);

        await h.receive({

            cmd:"auth",
            messageId:100,
            generation:1,
            auth:auth("completed.example")
        });

        assert.match(

            h.get("mh-auth-structured").textContent,

            /completed\.example/
        );

        assert.match(

            h.get("rdap-domain").textContent,

            /message100\.example/
        );
    });

    await test("Independent RDAP completion",async () => {

        const h = harness();

        await h.receive(details());

        await h.receive({

            cmd:"rdap",
            messageId:100,
            generation:1,

            rdap:rdap("updated.example","red")
        });

        assert.equal(

            h.get("rdap-domain").textContent,

            "Domain: updated.example"
        );

        assert.equal(

            h.get("mh-rdap").dataset.level,

            "red"
        );

        assert.match(

            h.get("mh-auth-structured").textContent,

            /message100\.example/
        );
    });

    await test("Incomplete AUTH model",async () => {

        const h = harness();
        const msg = details();

        msg.auth = auth(
            "partial.example","incomplete"
        );

        await h.receive(msg);

        assert.match(

            h.get("mh-auth-structured").textContent,

            /analysis incomplete/
        );

        assert.match(

            h.get("mh-auth-structured").textContent,

            /partial\.example/
        );
    });

    await test("AUTH budget limit",async () => {

        const h = harness();
        const msg = details();

        msg.auth = auth(
            "limited.example","limit"
        );

        await h.receive(msg);

        assert.match(

            h.get("mh-auth-structured").textContent,

            /limit exceeded/
        );
    });

    await test("AUTH failure remains visible",async () => {

        const h = harness();
        const msg = details();

        msg.auth = {
            status:"error",
            model:null
        };

        await h.receive(msg);

        assert.match(

            h.get("mh-auth-structured").textContent,

            /unavailable/
        );

        assert.match(

            h.get("hop-list").textContent,

            /message100\.example/
        );
    });

    await test("First invalidation clears all data",async () => {

        const h = harness();

        await h.receive(details());

        await h.receive({

            cmd:"rdap",
            messageId:100,
            generation:1,
            invalidated:true
        });

        cleared(h);

        assert.doesNotMatch(

            h.get("mh-auth-structured").textContent,

            /message100\.example/
        );
    });

    await test("Late AUTH cannot restore old data",async () => {

        const h = harness();

        await h.receive(details());

        await h.receive({

            cmd:"rdap",
            messageId:100,
            generation:1,
            invalidated:true
        });

        await h.receive({

            cmd:"auth",
            messageId:100,
            generation:1,
            auth:auth("obsolete.example")
        });

        cleared(h);

        assert.doesNotMatch(

            h.get("mh-auth-structured").textContent,

            /obsolete\.example/
        );
    });

    await test("Late RDAP cannot restore old data",async () => {

        const h = harness();

        await h.receive(details());

        await h.receive({

            cmd:"auth",
            messageId:100,
            generation:1,
            invalidated:true
        });

        await h.receive({

            cmd:"rdap",
            messageId:100,
            generation:1,
            rdap:rdap("obsolete.example")
        });

        cleared(h);
    });

    await test("Rapid selection of another message",async () => {

        const h = harness();

        await h.receive(details(100,1));
        await h.receive(details(200,2));

        await h.receive({

            cmd:"auth",
            messageId:100,
            generation:1,
            auth:auth("obsolete.example")
        });

        displayed(h,200,2);
    });

    await test("Same message selected again",async () => {

        const h = harness();

        await h.receive(details(100,1));
        await h.receive(details(100,2));

        await h.receive({

            cmd:"rdap",
            messageId:100,
            generation:1,
            rdap:rdap("obsolete.example")
        });

        displayed(h,100,2);
    });

    await test("Old details cannot replace new details",async () => {

        const h = harness();

        await h.receive(details(200,2));
        await h.receive(details(100,1));

        displayed(h,200,2);
    });

    await test("Invalidation prevents duplicate details",async () => {

        const h = harness();

        await h.receive(details());

        await h.receive({

            cmd:"auth",
            messageId:100,
            generation:1,
            invalidated:true
        });

        await h.receive(details());

        cleared(h);
    });

    await test("Malformed identities ignored",async () => {

        const h = harness();

        await h.receive(details());

        for (const generation of [

            null,undefined,"2",NaN,
            Infinity,-1,0,1.5

        ]) {

            await h.receive(
                details(200,generation)
            );
        }

        const mismatch = details(200,2);

        mismatch.message.id = 300;

        await h.receive(mismatch);

        displayed(h,100,1);
    });

    await test("Unavailable message clears panel",async () => {

        const h = harness();

        await h.receive(details());

        await h.receive({
            cmd:"unavailable"
        });

        cleared(h);
    });

    await test("Disconnect clears panel permanently",async () => {

        const h = harness();

        await h.receive(details());
        await h.disconnect();

        await h.receive(details(200,2));

        cleared(h);
    });

    await test("Connection failure handled",async () => {

        const h = harness({
            postFailure:true
        });

        cleared(h);
    });

    await test("Invalid tab does not request details",async () => {

        for (const search of [

            "",
            "?tabId=0",
            "?tabId=-1",
            "?tabId=abc",
            "?tabId=1.5"

        ]) {

            const h = harness({search});

            assert.equal(
                h.calls.requests.length,0
            );

            cleared(h);
        }
    });

    await test("Theme switching is reversible",async () => {

        const h = harness();
        const msg = details();

        msg.options.theme = "dark";

        await h.receive(msg);

        assert.ok(

            h.get("mh-body")
                .classList.contains("inverted")
        );

        await h.receive(details(200,2));

        assert.equal(

            h.get("mh-body")
                .classList.contains("inverted"),

            false
        );
    });

    await test("Map button uses validated URL",async () => {

        const h = harness();
        const msg = details();

        msg.message.map_url =
            "https://evil.invalid/";

        await h.receive(msg);

        await h.get("mh-map-button").click();

        assert.equal(h.calls.tabs.length,1);

        const url = new URL(
            h.calls.tabs[0].url
        );

        assert.equal(

            url.origin,

            "https://api.mailhops.com"
        );

        assert.equal(

            url.searchParams.get("r"),

            "8.8.8.8"
        );
    });

    await test("Map disabled after invalidation",async () => {

        const h = harness();

        await h.receive(details());

        await h.receive({

            cmd:"auth",
            messageId:100,
            generation:1,
            invalidated:true
        });

        await h.get("mh-map-button").click();

        assert.equal(h.calls.tabs.length,0);
    });

    await test("Options opens local preferences",async () => {

        const h = harness();

        await h.get("mh-options-button").click();

        assert.equal(h.calls.tabs.length,1);

        assert.equal(

            h.calls.tabs[0].url,

            "moz-extension://test/content/preferences.html"
        );
    });


    function acknowledgement(
        id=100,generation=1,success=true
    ) {

        return {

            cmd:"cache-removed",
            messageId:id,
            generation,
            success
        };
    }

    function noDirectStorage(h) {

        assert.equal(h.calls.reads.length,0);
        assert.equal(h.calls.writes.length,0);
        assert.equal(h.calls.reloads,0);
    }

    async function requestReload(h) {

        await h.receive(details());

        await h.get("mh-reload-button").click();

        assert.equal(
            h.evaluate("reloading"),true
        );

        assert.equal(h.timerCount(),1);
    }

    await test("Reload sends only selection identity",async () => {

        const h = harness();

        await requestReload(h);

        const request = h.calls.requests.at(-1);

        assert.equal(request.command,"remove-cache");
        assert.equal(request.messageId,100);
        assert.equal(request.generation,1);

        assert.deepEqual(

            Object.keys(request).sort(),

            ["command","generation","messageId"]
        );

        noDirectStorage(h);

        await h.disconnect();
    });

    await test("Successful reload clears old panel",async () => {

        const h = harness();

        await requestReload(h);

        await h.receive(acknowledgement());

        cleared(h);

        assert.equal(h.timerCount(),0);

        assert.match(

            h.get("hop-message-header").textContent,

            /Refreshing route/
        );

        noDirectStorage(h);
    });

    await test("Failed reload permits retry",async () => {

        const h = harness();

        await requestReload(h);

        await h.receive(
            acknowledgement(100,1,false)
        );

        displayed(h,100,1);

        assert.equal(h.timerCount(),0);

        assert.equal(

            h.get("mh-reload-button").disabled,

            false
        );

        assert.equal(

            h.get("mh-reload-button").textContent,

            "Reload failed"
        );

        await h.get("mh-reload-button").click();

        assert.equal(h.timerCount(),1);

        assert.equal(

            h.calls.requests.filter(
                m => m.command === "remove-cache"
            ).length,

            2
        );

        noDirectStorage(h);

        await h.disconnect();
    });

    await test("Double click sends one request",async () => {

        const h = harness();

        await requestReload(h);

        await h.get("mh-reload-button").click();

        assert.equal(

            h.calls.requests.filter(
                m => m.command === "remove-cache"
            ).length,

            1
        );

        assert.equal(h.timerCount(),1);

        await h.disconnect();
    });

    await test("Wrong message acknowledgement ignored",async () => {

        const h = harness();

        await requestReload(h);

        await h.receive(
            acknowledgement(200,1)
        );

        displayed(h,100,1);

        assert.equal(
            h.evaluate("reloading"),true
        );

        assert.equal(h.timerCount(),1);

        await h.disconnect();
    });

    await test("Wrong generation acknowledgement ignored",async () => {

        const h = harness();

        await requestReload(h);

        await h.receive(
            acknowledgement(100,2)
        );

        displayed(h,100,1);

        assert.equal(
            h.evaluate("reloading"),true
        );

        assert.equal(h.timerCount(),1);

        await h.disconnect();
    });

    await test("Unsolicited acknowledgement ignored",async () => {

        const h = harness();

        await h.receive(details());

        await h.receive(acknowledgement());

        displayed(h,100,1);

        assert.equal(h.timerCount(),0);

        noDirectStorage(h);
    });

    await test("New selection cancels old reload timer",async () => {

        const h = harness();

        await requestReload(h);

        await h.receive(details(200,2));

        assert.equal(h.timerCount(),0);

        h.advance(30000);

        await h.receive(acknowledgement());

        displayed(h,200,2);

        assert.equal(

            h.get("mh-reload-button").disabled,

            false
        );

        noDirectStorage(h);
    });

    await test("Same message new generation rejects old acknowledgement",async () => {

        const h = harness();

        await requestReload(h);

        await h.receive(details(100,2));

        await h.receive(acknowledgement());

        displayed(h,100,2);

        assert.equal(h.timerCount(),0);

        noDirectStorage(h);
    });

    await test("Invalidation cancels pending reload",async () => {

        const h = harness();

        await requestReload(h);

        await h.receive({

            cmd:"rdap",
            messageId:100,
            generation:1,
            invalidated:true,
            rdap:null
        });

        cleared(h);

        assert.equal(h.timerCount(),0);

        await h.receive(acknowledgement());

        cleared(h);

        noDirectStorage(h);
    });

    await test("Reload timeout boundary is exactly 15000 ms",async () => {

        const h = harness();

        await requestReload(h);

        h.advance(14999);

        assert.equal(
            h.evaluate("reloading"),true
        );

        assert.equal(h.timerCount(),1);

        h.advance(1);

        assert.equal(
            h.evaluate("reloading"),false
        );

        assert.equal(
            h.evaluate("reloadExpired"),true
        );

        assert.equal(h.timerCount(),0);

        assert.equal(

            h.get("mh-reload-button").disabled,

            true
        );

        assert.match(

            h.get("mh-reload-button").textContent,

            /Timeout/
        );

        await h.get("mh-reload-button").click();

        assert.equal(

            h.calls.requests.filter(
                m => m.command === "remove-cache"
            ).length,

            1
        );

        noDirectStorage(h);
    });

    await test("Late acknowledgement after timeout ignored",async () => {

        const h = harness();

        await requestReload(h);

        h.advance(15000);

        await h.receive(acknowledgement());

        displayed(h,100,1);

        assert.equal(
            h.evaluate("reloadExpired"),true
        );

        assert.equal(h.timerCount(),0);

        noDirectStorage(h);
    });

    await test("Disconnect cancels pending reload",async () => {

        const h = harness();

        await requestReload(h);

        await h.disconnect();

        cleared(h);

        assert.equal(h.timerCount(),0);

        h.advance(30000);

        await h.receive(acknowledgement());

        cleared(h);

        noDirectStorage(h);
    });

    await test("Reload post failure cancels timer",async () => {

        const configuration = {};

        const h = harness(configuration);

        await h.receive(details());

        configuration.postFailure = true;

        await h.get("mh-reload-button").click();

        assert.equal(h.timerCount(),0);

        assert.equal(
            h.evaluate("reloading"),false
        );

        assert.equal(

            h.get("mh-reload-button").textContent,

            "Reload failed"
        );

        displayed(h,100,1);

        noDirectStorage(h);
    });

    await test("Real Base64 hashes enable reload",async () => {

        const h = harness();

        const hashes = [

            "YWJjZA==",
            "YWJjZGU=",
            "a+b/cA==",
            "a-b_cA"
        ];

        for (let i=0;i<hashes.length;i++) {

            const msg = details(100,i+1);

            msg.message.hash = hashes[i];

            await h.receive(msg);

            assert.equal(

                h.get("mh-reload-button").disabled,

                false
            );

            assert.equal(

                h.evaluate("selected.hash"),

                hashes[i]
            );
        }

        noDirectStorage(h);
    });

    await test("Malformed Base64 hashes disable reload",async () => {

        const h = harness();

        const hashes = [

            "",
            "__proto__",
            "constructor",
            "prototype",
            "abc===",
            "abc=def",
            "abc def",
            "abc\n",
            "abc<script>",
            "a".repeat(65537)
        ];

        for (let i=0;i<hashes.length;i++) {

            const msg = details(100,i+1);

            msg.message.hash = hashes[i];

            await h.receive(msg);

            assert.equal(

                h.get("mh-reload-button").disabled,

                true,

                "Invalid hash index "+i
            );
        }

        noDirectStorage(h);
    });

    await test("Invalid cache hash disables reload",async () => {

        const h = harness();
        const msg = details();

        msg.message.hash = "__proto__";

        await h.receive(msg);

        assert.equal(

            h.get("mh-reload-button").disabled,

            true
        );
    });

    await test("Button handlers installed only once",async () => {

        const h = harness();

        for (let i=1;i<=100;i++) {

            await h.receive(
                details(100,i)
            );
        }

        for (const id of [

            "mh-map-button",
            "mh-reload-button",
            "mh-options-button"

        ]) {

            assert.equal(

                h.get(id).events.get("click").length,

                1
            );
        }

        await h.get("mh-map-button").click();

        assert.equal(h.calls.tabs.length,1);
    });

    assert.equal(passed,41);

    console.log(

        "RESULT:",passed,

        "Integrated panel checks passed"
    );
}

main().catch(error => {

    console.error(error);

    process.exitCode = 1;
});
