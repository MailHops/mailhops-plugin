"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const RealAnalysis =
    require("../js/mail-auth-analysis.js");

const RealRisk =
    require("../js/mail-risk.js");

const { PublicSuffixList } =
    require("../js/rdap-domain.js");

const psl = new PublicSuffixList(
    fs.readFileSync(
        path.resolve("data/public_suffix_list.dat"),
        "utf8"
    )
);

const source = fs.readFileSync("js/bootstrap.js","utf8");

function deferred() {
    let resolve, reject;
    const promise = new Promise((a,b) => {
        resolve = a;
        reject = b;
    });
    return {promise,resolve,reject};
}

function event() {
    return {
        listener: null,
        addListener(fn) {
            this.listener = fn;
        }
    };
}

function tick() {
    return new Promise(resolve => setImmediate(resolve));
}

function harness() {
    const authCalls = [];
    const presentationCalls = [];
    const historicalCalls = [];
    const parserCalls = [];

    let presentationHook = null;
    const sharedPromises = [];
    const engineCalls = [];
    const riskCalls = [];
    const badges = new Map();

    const rdapCalls = {
        sender:0,
        service:0,
        peek:0,
        network:0
    };

    let authHook = null;

    let domainHook = async author => {
        if (typeof author !== "string")
            return null;

        const at = author.lastIndexOf("@");

        return at > 0
            ? author.slice(at + 1)
            : null;
    };

    let peekHook = async () => ({
        status:"ok",
        stale:false,
        risk:{level:"green",reasons:[]}
    });

    let refreshHook = async () => ({
        status:"ok",
        stale:false,
        risk:{level:"red",reasons:[]}
    });

    const service = {
        psl,

        async peek(hostname) {
            rdapCalls.peek++;
            return peekHook(hostname);
        },

        async analyze(hostname) {
            rdapCalls.network++;
            return refreshHook(hostname);
        }
    };

    const RDAPThunderbird = {
        async senderDomain(author) {
            rdapCalls.sender++;
            return domainHook(author);
        },

        async getService() {
            rdapCalls.service++;
            return service;
        }
    };
    let fullHook = null;
    const reads = [];
    const analyses = [];
    const events = [];
    const requests = [];
    const updates = [];

    let uiHook = async () => {};
    let storageHook = async () => ({});

    let persisted = {};

    let cacheReadHook = async () => {};
    let cacheWriteHook = async () => {};

    const cacheCalls = {

        reads:0,
        writes:0,
        active:0,
        maximum:0
    };

    function clone(value) {

        return JSON.parse(JSON.stringify(value));
    }
    let headersHook = () => ({});
    let senderHook = () => null;

    async function write(method,details) {
        const entry = {method,...details};
        events.push(entry);
        await uiHook(entry);
    }

    const browser = {
        tabs: {
            query: async () => [],
            onRemoved: event()
        },
        messageDisplay: {
            onMessageDisplayed: event(),
            onMessagesDisplayed: event(),
            getDisplayedMessage: async () => null
        },
        messages: {
            async getFull(id) {
                reads.push(id);
                if (fullHook) return fullHook(id);
                return {headers:headersHook(id)};
            },
            async update(id,details) {
                updates.push({id,details});
            }
        },
        storage: {
            local: {
                async get(key) {

                    if (key !== "messages")
                        return storageHook(key);

                    cacheCalls.reads++;

                    await cacheReadHook();

                    return clone(persisted);
                },

                async set(value) {

                    if (!Object.hasOwn(value,"messages"))
                        return;

                    cacheCalls.writes++;
                    cacheCalls.active++;

                    cacheCalls.maximum = Math.max(
                        cacheCalls.maximum,
                        cacheCalls.active
                    );

                    try {

                        await cacheWriteHook(value);

                        persisted = clone(value);

                    } finally {

                        cacheCalls.active--;
                    }
                }
            }
        },
        messageDisplayAction: {
            onClicked: event(),
            setPopup: d => write("setPopup",d),
            setIcon: d => write("setIcon",d),
            setTitle: d => write("setTitle",d),
            openPopup: () => write("openPopup",{}),

            setBadgeBackgroundColor: d =>
                write("setBadgeBackgroundColor",d),

            async setBadgeText(d) {
                await write("setBadgeText",d);
                badges.set(d.tabId,d.text);
            }
        },
        runtime: {onConnect:event()}
    };

    const MailHopsUtils = {
        getSender: route => senderHook(route),
        getAPIUrlParams: () => "",
        getAPIUrl: () => "https://example.invalid",
        dkim: () => "",
        spf: () => ""
    };

    class XMLHttpRequest {
        open(method,url,async) {
            this.method = method;
            this.url = url;
            this.readyState = 1;
        }
        send() {
            requests.push(this);
        }
        respond(status,data) {
            this.status = status;
            this.responseText = JSON.stringify(data);
            this.readyState = 4;
            this.onreadystatechange();
        }
    }

    const context = vm.createContext({
        RDAPThunderbird,

        MailAuthAnalysis: {
            analyze(headers,domain,configuration,pslObject) {
                const result = RealAnalysis.analyze(
                    headers,domain,configuration,pslObject
                );

                engineCalls.push({
                    headers,
                    domain,
                    configuration,
                    psl:pslObject,
                    result
                });

                return result;
            }
        },

        MailRisk: {
            evaluate(rdap,analysis) {
                const result = RealRisk.evaluate(
                    rdap,analysis
                );

                riskCalls.push({
                    rdap,analysis,result
                });

                return result;
            }
        },
        browser,
        messenger:browser,
        MailHopsUtils,
        XMLHttpRequest,
        btoa,
        console
    });

    return {
        reads,analyses,events,requests,updates,browser,
        authCalls,
        presentationCalls,
        historicalCalls,
        parserCalls,

        setPresentation(fn) {
            presentationHook = fn;
        },
        sharedPromises,
        engineCalls,
        riskCalls,
        rdapCalls,
        badges,

        setDomain(fn) {domainHook=fn;},
        setPeek(fn) {peekHook=fn;},
        setRefresh(fn) {refreshHook=fn;},

        setAuth(fn) {
            authHook = fn;
        },

        setFull(fn) {
            fullHook = fn;
        },

        setUI(fn) {uiHook=fn;},
        setStorage(fn) {storageHook=fn;},
        setHeaders(fn) {headersHook=fn;},
        setSender(fn) {senderHook=fn;},
        cacheCalls,

        cacheState:() => clone(persisted),

        setCacheRead(fn) {

            cacheReadHook = fn;
        },

        setCacheWrite(fn) {

            cacheWriteHook = fn;
        },

        start() {

            vm.runInContext(
                fs.readFileSync(
                    "js/mailhops-legacy-cache.js",
                    "utf8"
                ),
                context
            );

            vm.runInContext(
                fs.readFileSync(
                    "js/mail-auth-presentation.js",
                    "utf8"
                ),
                context
            );

            const realPresentation = vm.runInContext(
                "MailAuthPresentation",context
            );

            context.instrumentedPresentation = {
                build(analysis) {

                    const entry = {
                        analysis,
                        model:null
                    };

                    presentationCalls.push(entry);

                    if (presentationHook)
                        presentationHook(analysis);

                    entry.model =
                        realPresentation.build(analysis);

                    return entry.model;
                }
            };
            vm.runInContext(
                fs.readFileSync(
                    "js/mail-auth-thunderbird.js","utf8"
                ),
                context
            );

            const realAdapter = vm.runInContext(
                "MailAuthThunderbird",context
            );

            // Test-only wrapper: the real adapter remains
            // responsible for the authentication analysis.
            context.instrumentedAuth = {
                async analyze(message,headers) {
                    authCalls.push({message,headers});

                    if (authHook)
                        await authHook(message,headers);

                    return realAdapter.analyze(
                        message,headers
                    );
                }
            };

            vm.runInContext(
                fs.readFileSync(
                    "js/rdap-display.js","utf8"
                ).replace(
                    "MailAuthThunderbird.analyze(",
                    "instrumentedAuth.analyze("
                ).replace(
                    "        subscribe,",
                    "        listenerCount: () => listeners.size,\n        subscribe,"
                ),
                context
            );

            const display = vm.runInContext(
                "RDAPDisplay",context
            );

            const originalAnalyze = display.analyze;

            display.analyze = function(
                tabId,message,headersPromise,authPromise
            ) {
                analyses.push({tabId,message});

                sharedPromises.push({
                    tabId,message,
                    headersPromise,authPromise
                });

                return originalAnalyze(
                    tabId,message,
                    headersPromise,authPromise
                );
            };

            vm.runInContext(
                fs.readFileSync(
                    "js/mailhops.js","utf8"
                ).replace(
                    "MailAuthPresentation.build(analysis)",
                    "instrumentedPresentation.build(analysis)"
                ),
                context
            );
            context.historicalCalls = historicalCalls;
            context.parserCalls = parserCalls;

            vm.runInContext(`
                {
                    const originalAuth =
                        MailHops.prototype.auth;

                    MailHops.prototype.auth =
                        function(...args) {

                            historicalCalls.push(args);

                            return originalAuth.apply(
                                this,args
                            );
                        };

                    const originalExtract =
                        MailHops.prototype.extractAuthState;

                    MailHops.prototype.extractAuthState =
                        function(...args) {

                            parserCalls.push(args);

                            return originalExtract.apply(
                                this,args
                            );
                        };
                }
            `,context);

            vm.runInContext(
                source.replace(
                    "MailAuthThunderbird.analyze(",
                    "instrumentedAuth.analyze("
                ),
                context
            );
        },
        evaluate(code) {
            return vm.runInContext(code,context);
        }
    };
}

function select(h,tabId,id) {
    return h.browser.messageDisplay
        .onMessageDisplayed.listener(
            {id:tabId},
            {id,author:"user@example.org"}
        );
}

function current(h,tabId) {
    return h.evaluate(`tabHops.get(${tabId})`);
}

let passed = 0;

async function test(name,fn) {
    await fn();
    passed++;
    console.log("PASS:",name);
}

const loadingEvents = [
    {method:"setPopup",popup:"",tabId:1},
    {method:"setIcon",path:"/images/refresh.png",tabId:1},
    {method:"setTitle",title:"Loading...",tabId:1}
];

const finalEvents = [
    {method:"setIcon",path:"/images/local.png",tabId:1},
    {method:"setTitle",title:"Local",tabId:1}
];

async function ready() {
    const h = harness();

    h.start();
    await tick();

    assert.equal(h.events.length,0);

    return h;
}

function checkLoaded(h,instance) {
    assert.equal(instance.isLoaded,true);
    assert.equal(instance.loading,false);
    assert.equal(h.requests.length,0);
    assert.equal(h.evaluate("legacyWrites.size"),0);
}

function lastTitle(h) {
    return h.events
        .filter(e => e.method === "setTitle")
        .at(-1)?.title;
}

function reportState(h) {
    const instance = current(h,1);

    console.log(JSON.stringify({
        title:lastTitle(h),
        instancePresent:instance !== undefined,
        isLoaded:instance?.isLoaded,
        loading:instance?.loading,
        reads:h.reads.length,
        rdapAnalyses:h.analyses.length,
        pendingUI:h.evaluate("legacyWrites.size")
    },null,2));
}

async function verifyRecovery(h) {
    h.events.length = 0;

    await select(h,1,101);
    await tick();

    const instance = current(h,1);

    checkLoaded(h,instance);

    assert.equal(instance.message.id,101);
    assert.equal(lastTitle(h),"Local");
    assert.equal(h.events.length,5);

    console.log("  Recovery successful");
}

const unavailableEvents = [
    {method:"setPopup",popup:"",tabId:1},
    {
        method:"setIcon",
        path:"/images/mailhops16.png",
        tabId:1
    },
    {
        method:"setTitle",
        title:"MailHops unavailable",
        tabId:1
    }
];

function failGetFull(h) {
    h.setHeaders(() => {
        throw new Error("Simulated getFull failure");
    });
}

function failPreferences(h) {
    h.setStorage(async () => {
        throw new Error("Simulated preferences failure");
    });
}

function checkUnavailable(h) {
    assert.equal(current(h,1),undefined);
    assert.equal(lastTitle(h),"MailHops unavailable");

    assert.deepEqual(h.events,[
        ...loadingEvents,
        ...unavailableEvents
    ]);

    assert.equal(h.evaluate("legacyWrites.size"),0);
    assert.equal(h.requests.length,0);
}


const positiveHeaders = {
    "authentication-results": [
        "mx.example.org; " +
        "dkim=pass header.d=example.org; " +
        "spf=pass smtp.mailfrom=user@example.org; " +
        "dmarc=pass header.from=example.org"
    ]
};

const negativeHeaders = {
    "authentication-results": [
        "mx.example.org; " +
        "dkim=fail header.d=example.org; " +
        "spf=fail smtp.mailfrom=user@example.org; " +
        "dmarc=fail header.from=example.org"
    ]
};

function rdapResult(level) {
    return {
        status:"ok",
        stale:false,
        risk:{level,reasons:[]}
    };
}

async function waitFor(condition) {
    for (let i=0; i<1000; i++) {
        if (condition()) return;
        await tick();
    }

    throw new Error("Condition not reached");
}

async function waitBadge(h,tabId,text) {
    await waitFor(() => h.badges.get(tabId) === text);
    await tick();
}

function checkLegacy(h,id=100,tabId=1) {
    const instance = current(h,tabId);

    assert.ok(instance);
    assert.equal(instance.message.id,id);
    assert.equal(instance.isLoaded,true);
    assert.equal(instance.loading,false);
    assert.equal(h.requests.length,0);
}

function checkSingleAnalysis(h,headers) {
    assert.equal(h.reads.length,1);
    assert.equal(h.analyses.length,1);
    assert.equal(h.authCalls.length,1);
    assert.equal(h.engineCalls.length,1);
    assert.equal(h.sharedPromises.length,1);

    const engine = h.engineCalls[0];

    assert.equal(engine.headers,headers);
    assert.equal(engine.domain,"example.org");
    assert.equal(engine.psl,psl);

    assert.equal(
        engine.result.trust.authenticationResults.trusted,
        false
    );

    assert.equal(h.rdapCalls.sender,2);
    assert.equal(h.rdapCalls.service,2);
    assert.equal(h.rdapCalls.peek,1);

    assert.ok(h.riskCalls.length >= 1);

    for (const call of h.riskCalls) {
        assert.equal(call.analysis,engine.result);
    }
}

function reportIntegration(h,name) {
    console.log(JSON.stringify({
        scenario:name,
        reads:h.reads.length,
        authCalls:h.authCalls.length,
        engineCalls:h.engineCalls.length,
        riskCalls:h.riskCalls.length,
        rdapAnalyses:h.analyses.length,
        senderCalls:h.rdapCalls.sender,
        serviceCalls:h.rdapCalls.service,
        cacheReads:h.rdapCalls.peek,
        rdapNetworkCalls:h.rdapCalls.network,
        legacyNetworkCalls:h.requests.length,
        badge:h.badges.get(1),
        legacyTitle:lastTitle(h)
    }));
}


function checkSharedPromise(h,tabId=1,index=0) {
    const instance = current(h,tabId);

    assert.ok(instance);
    assert.ok(instance.authPromise);

    assert.equal(
        instance.authPromise,
        h.sharedPromises[index].authPromise
    );

    return instance;
}


const x3Headers = {
    "authentication-results":[
        "mx.example.org; " +
        "dkim=pass header.d=example.org; " +
        "spf=pass smtp.mailfrom=user@example.org; " +
        "dmarc=pass header.from=example.org"
    ],

    "received-spf":[
        "pass"
    ],

    "list-unsubscribe":[
        "<https://example.org/unsubscribe>, " +
        "<mailto:unsubscribe@example.org>"
    ]
};

async function x3Wait(predicate) {

    for (let i = 0; i < 1000; i++) {

        if (predicate()) return;

        await tick();
    }

    assert.fail("Condition not reached");
}

async function x3Ready() {

    const h = await ready();

    h.setHeaders(() => x3Headers);

    return h;
}

async function x3Complete(h,tabId = 1) {

    await x3Wait(() =>
        current(h,tabId)?.authStatus === "complete"
    );

    await tick();

    return current(h,tabId);
}

function x3CheckUnsubscribe(instance) {

    const auth = instance.message.auth;

    assert.equal(auth.length,2);

    assert.equal(auth[0].type,"Unsubscribe");
    assert.equal(auth[1].type,"Unsubscribe");

    assert.equal(
        auth[0].link,
        "https://example.org/unsubscribe"
    );

    assert.equal(
        auth[1].link,
        "mailto:unsubscribe@example.org"
    );
}

function x3CheckComplete(h,instance) {

    assert.equal(instance.authStatus,"complete");
    assert.equal(instance.authError,null);

    const model = instance.authPresentationModel;

    assert.ok(model);
    assert.equal(model.complete,true);
    assert.equal(model.rows.length,3);
    assert.equal(model.provenance,"unverified");

    for (const row of model.rows) {

        assert.equal(row.result,"pass");
        assert.equal(row.trusted,false);
        assert.equal(row.color,"grey");
    }

    assert.equal(h.reads.length,1);
    assert.equal(h.authCalls.length,1);
    assert.equal(h.engineCalls.length,1);
    assert.equal(h.presentationCalls.length,1);

    assert.equal(
        h.presentationCalls[0].analysis,
        h.engineCalls[0].result
    );

    assert.equal(
        h.presentationCalls[0].model,
        model
    );

    assert.equal(
        instance.authPromise,
        h.sharedPromises[0].authPromise
    );

    assert.equal(h.historicalCalls.length,1);
    assert.equal(h.historicalCalls[0][3],"");
    assert.equal(h.historicalCalls[0][4],"");

    assert.equal(h.parserCalls.length,0);

    x3CheckUnsubscribe(instance);
}


const x4Fixtures = JSON.parse(
    fs.readFileSync(
        "fixtures-f405-j.json","utf8"
    )
);

assert.equal(x4Fixtures.length,30);

function x4Fixture(name) {

    const matches = x4Fixtures.filter(
        entry => entry.name === name
    );

    assert.equal(matches.length,1);

    return matches[0].analysis;
}

function x4CheckCollisions(instance) {

    const ownNames =
        Object.getOwnPropertyNames(instance);

    const collisions = [];

    let proto = Object.getPrototypeOf(instance);

    while (proto && proto !== Object.prototype) {

        for (const name of ownNames) {

            const descriptor =
                Object.getOwnPropertyDescriptor(
                    proto,name
                );

            if (
                descriptor &&
                typeof descriptor.value === "function"
            ) {
                collisions.push(name);
            }
        }

        proto = Object.getPrototypeOf(proto);
    }

    assert.deepEqual(collisions,[]);

    assert.equal(
        typeof instance.authPresentation,
        "function"
    );
}

async function x4Direct(analysis) {

    const h = await x3Ready();

    const instance = h.evaluate(
        "new MailHops()"
    );

    await instance.init(
        1,100,x3Headers,
        () => true,
        undefined,
        false,
        Promise.resolve(analysis)
    );

    await x3Wait(() =>
        instance.authStatus !== "pending" &&
        instance.isLoaded &&
        !instance.loading
    );

    await tick();

    assert.equal(h.presentationCalls.length,1);
    assert.equal(h.parserCalls.length,0);

    assert.equal(
        h.presentationCalls[0].analysis,
        analysis
    );

    assert.equal(
        instance.authPresentationModel,
        h.presentationCalls[0].model
    );

    assert.equal(h.requests.length,0);
    assert.equal(lastTitle(h),"Local");

    x3CheckUnsubscribe(instance);
    x4CheckCollisions(instance);

    return {h,instance};
}


function y3CheckSnapshot(
    instance,
    status,
    model,
    error
) {
    const snapshot = instance.getAuthSnapshot();

    assert.equal(snapshot.status,status);
    assert.equal(snapshot.model,model);
    assert.equal(snapshot.error,error);

    return snapshot;
}

async function y3Pending() {

    const h = await x3Ready();
    const gate = deferred();

    h.setAuth(() => gate.promise);

    await select(h,1,100);
    await tick();

    const instance = current(h,1);

    assert.ok(instance);

    y3CheckSnapshot(
        instance,"pending",null,null
    );

    assert.equal(instance.authListeners.size,0);

    return {h,gate,instance};
}

async function y3Finish(state) {

    state.gate.resolve();

    await x3Wait(() =>
        state.instance.authStatus === "complete"
    );

    await tick();

    assert.equal(state.h.authCalls.length,1);
    assert.equal(state.h.engineCalls.length,1);
    assert.equal(state.h.presentationCalls.length,1);

    return state.instance.getAuthSnapshot();
}

async function y3DirectFixture(name) {

    const h = await x3Ready();
    const gate = deferred();

    const instance = h.evaluate(
        "new MailHops()"
    );

    await instance.init(
        1,100,x3Headers,
        () => true,
        undefined,
        false,
        gate.promise
    );

    const notifications = [];

    const unsubscribe = instance.subscribeAuth(
        snapshot => notifications.push(snapshot)
    );

    gate.resolve(x4Fixture(name));

    await x3Wait(() =>
        instance.authStatus !== "pending"
    );

    await tick();

    assert.equal(notifications.length,1);
    assert.equal(h.presentationCalls.length,1);
    assert.equal(h.parserCalls.length,0);

    const snapshot = notifications[0];

    assert.equal(
        snapshot.model,
        instance.authPresentationModel
    );

    unsubscribe();

    assert.equal(instance.authListeners.size,0);

    return snapshot;
}


function y4API(h) {

    return h.evaluate(`({
        begin: beginGeneration,
        invalidate: invalidateGeneration,
        subscribe: subscribeGeneration,
        current: isCurrentGeneration,
        generation: tabId => tabGenerations.get(tabId),
        instance: tabId => tabHops.get(tabId),
        size: () => generationListeners.size,
        count: tabId =>
            generationListeners.get(tabId)?.size || 0
    })`);
}


function y6Port(h,name = "MailHops") {

    const messages = [];

    let messageListener = null;
    let disconnectListener = null;
    let closed = false;
    let postHook = null;

    const port = {

        name,

        onMessage: {

            addListener(listener) {

                assert.equal(messageListener,null);

                messageListener = listener;
            }
        },

        onDisconnect: {

            addListener(listener) {

                assert.equal(disconnectListener,null);

                disconnectListener = listener;
            }
        },

        postMessage(data) {

            if (closed) {

                throw new Error("Port closed");
            }

            if (postHook)
                postHook(data);

            messages.push(structuredClone(data));
        }
    };

    h.browser.runtime.onConnect.listener(port);

    return {

        port,
        messages,

        connected() {

            return typeof messageListener === "function";
        },

        setPostHook(hook) {

            postHook = hook;
        },

        async request(tabId = 1) {

            assert.ok(messageListener);

            await messageListener({
                command:"details",
                tabId
            });
        },

        async raw(data) {

            assert.ok(messageListener);

            await messageListener(data);
        },

        close() {

            closed = true;

            if (disconnectListener)
                disconnectListener();
        }
    };
}

function y6Displayed(h,id = 100) {

    h.browser.messageDisplay.getDisplayedMessage =
        async () => ({id});
}

function y6Messages(port,command) {

    return port.messages.filter(
        message => message.cmd === command
    );
}

function y6Details(port) {

    const details = y6Messages(port,"details");

    assert.equal(details.length,1);

    return details[0];
}

function y6CheckIdentity(message,id,generation) {

    assert.equal(message.messageId,id);
    assert.equal(message.generation,generation);

    assert.ok(
        Number.isSafeInteger(message.generation)
    );

    assert.ok(message.generation > 0);
}

function y6CheckCounts(h,expected = 1) {

    assert.equal(h.reads.length,expected);
    assert.equal(h.authCalls.length,expected);
    assert.equal(h.engineCalls.length,expected);
    assert.equal(h.presentationCalls.length,expected);
}

async function y6Completed() {

    const h = await x3Ready();

    await select(h,1,100);

    const instance = await x3Complete(h);

    y6Displayed(h);

    const api = y4API(h);
    const generation = api.generation(1);

    return {h,instance,api,generation};
}


function y6bDeferred() {

    let resolve;
    let reject;

    const promise = new Promise((a,b) => {

        resolve = a;
        reject = b;
    });

    return {promise,resolve,reject};
}

function y6bInvalidated(port,id,generation) {

    const messages = port.messages.filter(
        message => message.invalidated === true
    );

    assert.equal(messages.length,2);

    assert.deepEqual(
        messages.map(message => message.cmd),
        ["rdap","auth"]
    );

    for (const message of messages) {

        y6CheckIdentity(
            message,id,generation
        );

        assert.equal(
            message[message.cmd],null
        );
    }
}

function y6bNoListeners(state) {

    assert.equal(
        state.instance.authListeners.size,0
    );

    assert.equal(
        y4API(state.h).size(),0
    );
}


function y6cRDAPCount(h) {

    return h.evaluate(
        "RDAPDisplay.listenerCount()"
    );
}

function y6cCheckListeners(state,expected) {

    assert.equal(
        state.instance.authListeners.size,
        expected,
        "AUTH listener count"
    );

    assert.equal(
        y4API(state.h).count(1),
        expected,
        "Generation listener count"
    );

    assert.equal(
        y6cRDAPCount(state.h),
        expected,
        "RDAP listener count"
    );
}

function y6cCheckEmpty(state) {

    y6cCheckListeners(state,0);

    assert.equal(
        y4API(state.h).size(),0
    );
}

function y6cFailPost(port,predicate) {

    const attempts = [];

    port.setPostHook(message => {

        attempts.push(
            structuredClone(message)
        );

        if (predicate(message)) {

            throw new Error(
                "Simulated postMessage failure"
            );
        }
    });

    return attempts;
}

async function y6cPendingRDAP() {

    const h = await x3Ready();

    const gate = y6bDeferred();

    h.setPeek(async () => ({
        status:"pending",
        stale:false,
        risk:{
            level:"gray",
            reasons:[]
        }
    }));

    h.setRefresh(() => gate.promise);

    await select(h,1,100);

    const instance = await x3Complete(h);

    await x3Wait(() =>
        h.rdapCalls.network === 1
    );

    await tick();

    y6Displayed(h);

    assert.equal(
        h.evaluate(
            "RDAPDisplay.getResult(1,100).status"
        ),
        "pending"
    );

    return {
        h,
        gate,
        instance,
        api:y4API(h)
    };
}

async function y6cFinishRDAP(state) {

    state.gate.resolve(rdapResult("red"));

    await x3Wait(() =>
        state.h.evaluate(
            "RDAPDisplay.getResult(1,100)?.risk?.level"
        ) === "red"
    );

    await tick();
}


function geoResponse(marker) {

    return {

        response: {

            route:[{

                ip:"8.8.8.8",
                host:marker,
                countryCode:"US"
            }]
        }
    };
}

async function flushCache(h) {

    // Queue a read after all preceding transactions.

    await h.evaluate(
        'MailHopsLegacyCache.shared().get("barrier")'
    );
}

async function readyGeo() {

    const h = await x3Ready();

    h.setHeaders(() => ({

        from:["user@example.org"],

        date:[
            "Fri, 01 Jan 2027 10:00:00 +0000"
        ],

        received:[

            "from mail.example.org (mail.example.org [8.8.8.8]) " +
            "by mx.example.net with ESMTP; " +
            "Fri, 01 Jan 2027 10:00:00 +0000"
        ],

        "x-originating-ip":["[8.8.8.8]"]
    }));

    h.browser.messageDisplay.getDisplayedMessage =
        async () => ({

            id:100,
            author:"user@example.org"
        });

    await select(h,1,100);

    await waitFor(
        () => h.requests.length === 1
    );

    h.requests[0].respond(
        200,geoResponse("initial.example")
    );

    await waitFor(() =>

        current(h,1)?.isLoaded === true
    );

    await flushCache(h);

    const instance = current(h,1);

    assert.ok(instance.message.hash);

    const hash = instance.message.hash;

    assert.ok(

        Object.hasOwn(
            h.cacheState().messages.list,
            hash
        )
    );

    const port = y6Port(h);

    await port.request(1);

    const details = y6Details(port);

    return {

        h,
        instance,
        hash,
        port,
        details,

        generation:
            y4API(h).generation(1)
    };
}

function reloadRequest(state,extra={}) {

    return {

        command:"remove-cache",

        messageId:state.details.messageId,

        generation:state.details.generation,

        ...extra
    };
}

function acknowledgements(port) {

    return y6Messages(port,"cache-removed");
}

async function waitNewRequest(state) {

    await waitFor(
        () => state.h.requests.length === 2
    );

    await waitFor(
        () => !!current(state.h,1)
    );

    assert.notEqual(

        y4API(state.h).generation(1),

        state.generation
    );
}

async function main() {

    await test("Initial XHR populates persistent cache",async () => {

        const s = await readyGeo();

        assert.equal(s.h.requests.length,1);

        assert.equal(s.h.cacheCalls.writes,1);

        assert.equal(

            s.h.cacheState()
                .messages.list[s.hash]
                .route[0].host,

            "initial.example"
        );

        s.port.close();
    });

    await test("Normal reselection uses persistent cache",async () => {

        const s = await readyGeo();

        await select(s.h,1,100);

        await waitFor(() =>

            current(s.h,1)?.isLoaded === true
        );

        assert.equal(s.h.requests.length,1);

        assert.equal(

            current(s.h,1).response.route[0].host,

            "initial.example"
        );

        assert.equal(s.h.cacheCalls.writes,1);

        s.port.close();
    });

    await test("Reload deletes cache and starts real new XHR",async () => {

        const s = await readyGeo();

        await s.port.raw(reloadRequest(s));

        await waitNewRequest(s);

        assert.equal(

            acknowledgements(s.port).length,1
        );

        assert.equal(

            acknowledgements(s.port)[0].success,

            true
        );

        assert.equal(

            Object.hasOwn(
                s.h.cacheState().messages.list,
                s.hash
            ),

            false
        );

        y6bInvalidated(

            s.port,
            100,
            s.details.generation
        );

        s.h.requests[1].respond(

            200,
            geoResponse("refreshed.example")
        );

        await waitFor(() =>

            current(s.h,1)?.isLoaded === true
        );

        await flushCache(s.h);

        assert.equal(

            current(s.h,1).response.route[0].host,

            "refreshed.example"
        );

        assert.equal(

            s.h.cacheState()
                .messages.list[s.hash]
                .route[0].host,

            "refreshed.example"
        );

        assert.equal(s.h.requests.length,2);

        const reopened = y6Port(s.h);

        await reopened.request(1);

        assert.equal(

            y6Details(reopened)
                .response.route[0].host,

            "refreshed.example"
        );

        reopened.close();
        s.port.close();
    });

    await test("Reload bypasses cache even if entry reappears",async () => {

        const s = await readyGeo();

        let checks = 0;

        s.h.browser.messageDisplay.getDisplayedMessage =
            async () => {

                checks++;

                if (checks === 2) {

                    await s.h.evaluate(
                        'MailHopsLegacyCache.shared().put(' +
                        JSON.stringify(s.hash) +
                        ',{route:[{host:"reinserted.example"}]})'
                    );
                }

                return {

                    id:100,
                    author:"user@example.org"
                };
            };

        await s.port.raw(reloadRequest(s));

        await waitNewRequest(s);

        assert.equal(s.h.requests.length,2);

        assert.equal(

            s.h.cacheState()
                .messages.list[s.hash]
                .route[0].host,

            "reinserted.example"
        );

        s.port.close();
    });

    await test("Wrong message and generation cannot remove cache",async () => {

        const s = await readyGeo();

        await s.port.raw(

            reloadRequest(s,{messageId:999})
        );

        await s.port.raw(

            reloadRequest(s,{
                generation:s.details.generation+1
            })
        );

        assert.equal(s.h.cacheCalls.writes,1);

        assert.equal(s.h.requests.length,1);

        assert.equal(

            acknowledgements(s.port).length,0
        );

        s.port.close();
    });

    await test("Panel cannot choose arbitrary cache key",async () => {

        const s = await readyGeo();

        await s.h.evaluate(

            'MailHopsLegacyCache.shared().put(' +
            '"otherHash",{route:[]})'
        );

        await s.port.raw(

            reloadRequest(s,{
                hash:"otherHash"
            })
        );

        await waitNewRequest(s);

        assert.ok(

            Object.hasOwn(
                s.h.cacheState().messages.list,
                "otherHash"
            )
        );

        assert.equal(

            Object.hasOwn(
                s.h.cacheState().messages.list,
                s.hash
            ),

            false
        );

        s.port.close();
    });

    await test("Duplicate reload request is suppressed",async () => {

        const s = await readyGeo();

        const gate = deferred();
        const started = deferred();

        s.h.setCacheRead(async () => {

            started.resolve();

            await gate.promise;
        });

        const first = s.port.raw(
            reloadRequest(s)
        );

        await started.promise;

        await s.port.raw(
            reloadRequest(s)
        );

        gate.resolve();

        await first;

        await waitNewRequest(s);

        assert.equal(

            acknowledgements(s.port).length,1
        );

        assert.equal(s.h.cacheCalls.writes,2);

        s.port.close();
    });

    await test("Two concurrent panels start only one refresh",async () => {

        const s = await readyGeo();

        const second = y6Port(s.h);

        await second.request(1);

        const gate = deferred();
        const started = deferred();

        s.h.setCacheRead(async () => {

            started.resolve();

            await gate.promise;
        });

        const firstRequest = s.port.raw(
            reloadRequest(s)
        );

        await started.promise;

        const secondRequest = second.raw(
            reloadRequest(s)
        );

        gate.resolve();

        await Promise.all([

            firstRequest,
            secondRequest
        ]);

        await waitNewRequest(s);

        await flushCache(s.h);

        assert.equal(s.h.requests.length,2);

        assert.equal(

            acknowledgements(s.port)
                .filter(m => m.success).length +

            acknowledgements(second)
                .filter(m => m.success).length,

            1
        );

        assert.equal(s.h.cacheCalls.maximum,1);

        s.port.close();
        second.close();
    });

    await test("Selection change during cache read prevents removal",async () => {

        const s = await readyGeo();

        const gate = deferred();
        const started = deferred();

        s.h.setCacheRead(async () => {

            started.resolve();

            await gate.promise;
        });

        const removing = s.port.raw(
            reloadRequest(s)
        );

        await started.promise;

        y4API(s.h).begin(1);

        gate.resolve();

        await removing;

        assert.equal(s.h.cacheCalls.writes,1);

        assert.equal(s.h.requests.length,1);

        assert.equal(

            acknowledgements(s.port).length,0
        );

        assert.ok(

            Object.hasOwn(
                s.h.cacheState().messages.list,
                s.hash
            )
        );

        y6bInvalidated(

            s.port,
            100,
            s.details.generation
        );

        s.port.close();
    });

    await test("Displayed message change prevents cache removal",async () => {

        const s = await readyGeo();

        y6Displayed(s.h,200);

        await s.port.raw(reloadRequest(s));

        assert.equal(s.h.cacheCalls.writes,1);

        assert.equal(s.h.requests.length,1);

        assert.equal(

            acknowledgements(s.port).length,0
        );

        y6bInvalidated(

            s.port,
            100,
            s.details.generation
        );

        s.port.close();
    });

    await test("Storage failure acknowledged and retry succeeds",async () => {

        const s = await readyGeo();

        s.h.setCacheWrite(async () => {

            throw new Error(
                "Simulated storage failure"
            );
        });

        await s.port.raw(reloadRequest(s));

        assert.equal(

            acknowledgements(s.port).length,1
        );

        assert.equal(

            acknowledgements(s.port)[0].success,

            false
        );

        assert.equal(s.h.requests.length,1);

        s.h.setCacheWrite(async () => {});

        await s.port.raw(reloadRequest(s));

        await waitNewRequest(s);

        assert.equal(

            acknowledgements(s.port).length,2
        );

        assert.equal(

            acknowledgements(s.port)[1].success,

            true
        );

        s.port.close();
    });

    await test("Disconnect during read prevents removal",async () => {

        const s = await readyGeo();

        const gate = deferred();
        const started = deferred();

        s.h.setCacheRead(async () => {

            started.resolve();

            await gate.promise;
        });

        const removing = s.port.raw(
            reloadRequest(s)
        );

        await started.promise;

        s.port.close();

        gate.resolve();

        await removing;

        assert.equal(s.h.cacheCalls.writes,1);

        assert.equal(s.h.requests.length,1);

        assert.equal(

            acknowledgements(s.port).length,0
        );

        y6cCheckEmpty(s);
    });

    await test("Disconnect during committed write cannot refresh old selection",async () => {

        const s = await readyGeo();

        const gate = deferred();
        const started = deferred();

        s.h.setCacheWrite(async () => {

            started.resolve();

            await gate.promise;
        });

        const removing = s.port.raw(
            reloadRequest(s)
        );

        await started.promise;

        s.port.close();

        gate.resolve();

        await removing;

        // An already started write cannot be undone.

        assert.equal(s.h.cacheCalls.writes,2);

        assert.equal(

            Object.hasOwn(
                s.h.cacheState().messages.list,
                s.hash
            ),

            false
        );

        assert.equal(s.h.requests.length,1);

        assert.equal(

            acknowledgements(s.port).length,0
        );

        y6cCheckEmpty(s);
    });

    await test("Displayed message rechecked after storage transaction",async () => {

        const s = await readyGeo();

        let checks = 0;

        s.h.browser.messageDisplay.getDisplayedMessage =
            async () => ({

                id:++checks === 1 ? 100 : 200,

                author:"user@example.org"
            });

        await s.port.raw(reloadRequest(s));

        assert.equal(checks,2);

        assert.equal(s.h.cacheCalls.writes,2);

        assert.equal(s.h.requests.length,1);

        assert.equal(

            acknowledgements(s.port).length,0
        );

        y6bInvalidated(

            s.port,
            100,
            s.details.generation
        );

        s.port.close();
    });

    assert.equal(passed,14);

    console.log(

        "RESULT:",passed,

        "Integrated legacy cache checks passed"
    );
}

main().catch(error => {

    console.error(error);

    process.exitCode = 1;
});
