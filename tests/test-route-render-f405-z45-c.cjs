"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const context = vm.createContext({URL});

for (const file of [

    "js/utils.js",
    "js/mailhops-safe-dom.js",
    "js/mailhops-safe-url.js",
    "js/mailhops-route-render.js"

]) {

    vm.runInContext(
        fs.readFileSync(file,"utf8"),
        context,
        {filename:file}
    );
}

const renderer = vm.runInContext(
    "MailHopsRouteRender",context
);

const TAGS = new Set([
    "div","span","a","img","br"
]);

class Element {

    constructor(tag) {

        assert.ok(TAGS.has(tag),tag);

        this.localName = tag;
        this.children = [];
        this.attributes = new Map();
        this.classes = new Set();

        this.classList = {
            add:cls => this.classes.add(cls)
        };

        this._text = "";
    }

    set textContent(value) {

        assert.equal(typeof value,"string");

        this._text = value;
        this.children.length = 0;
    }

    get textContent() {

        return this._text+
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

        assert.ok([

            "src","alt","title",
            "href","target","rel"

        ].includes(name));

        assert.equal(typeof value,"string");

        if (name === "src") {

            assert.equal(
                this.localName,"img"
            );

            assert.match(
                value,
                /^\/images\/(?:local\.png|auth\/lock\.png|flags\/[a-z]+\.png)$/
            );
        }

        if (name === "href") {

            assert.equal(
                this.localName,"a"
            );

            assert.ok([

                "http:",
                "https:",
                "mailto:"

            ].includes(new URL(value).protocol));
        }

        this.attributes.set(name,value);
    }

    getAttribute(name) {

        return this.attributes.get(name) || null;
    }
}

const document = {

    createElementNS(namespace,tag) {

        assert.equal(
            namespace,
            "http://www.w3.org/1999/xhtml"
        );

        return new Element(tag);
    }
};

function setup() {

    return {

        header:new Element("div"),
        route:new Element("div"),
        unsubscribe:new Element("div")
    };
}

function descendants(element) {

    return [
        element,
        ...element.children.flatMap(descendants)
    ];
}

function elements(container,tag) {

    return descendants(container).filter(
        element => element.localName === tag
    );
}

function sample() {

    return {

        message:{

            id:100,
            secure:["8.8.8.8"],
            sender:{coords:[2.35,48.85]},

            auth:[{
                type:"Unsubscribe",
                link:"https://example.org/unsubscribe"
            }]
        },

        options:{
            version:"1.0",
            unit:"km",
            lang:"fr"
        },

        response:{

            route:[{

                ip:"8.8.8.8",
                city:"Paris",
                countryCode:"FR",
                host:"mx.example.org",

                whois:{
                    descr:"Example network",
                    netname:"EXAMPLE"
                },

                weather:{
                    temp:12.4,
                    temp_unit:"C",
                    summary:"Cloudy",
                    icon_url:"https://evil.invalid/track"
                },

                asn:{
                    autonomous_system_number:15169,
                    autonomous_system_organization:
                        "Example organization"
                }

            },{

                ip:"2001:db8::1",
                countryCode:"GB",
                city:"London",
                client:true,
                coords:[-0.12,51.5]
            }]
        }
    };
}

let passed = 0;

function test(name,fn) {

    fn();

    passed++;

    console.log("PASS:",name);
}

test("Complete historical route",() => {

    const c = setup();

    const result = renderer.render(
        document,c,sample()
    );

    assert.equal(result.hopCount,2);

    assert.match(
        c.header.textContent,
        /^2 Hops over [\d,]+ km$/
    );

    for (const value of [

        "Paris","London","8.8.8.8",
        "2001:db8::1","mx.example.org",
        "Example network","EXAMPLE",
        "15169","Example organization",
        "12°C","Cloudy"

    ]) {

        assert.ok(
            c.route.textContent.includes(value),
            value
        );
    }

    assert.equal(result.unsubscribeCount,1);

    assert.ok(result.mapURL);
});

test("Local flags and TLS icon",() => {

    const c = setup();

    renderer.render(document,c,sample());

    const sources = elements(
        c.route,"img"
    ).map(element =>
        element.getAttribute("src")
    );

    assert.deepEqual(sources,[

        "/images/flags/fr.png",
        "/images/auth/lock.png",
        "/images/flags/gb.png"
    ]);
});

test("Remote weather image never loaded",() => {

    const c = setup();

    renderer.render(document,c,sample());

    assert.ok(elements(c.route,"img").every(

        element => element
            .getAttribute("src")
            .startsWith("/images/")
    ));

    assert.match(
        c.route.textContent,/Cloudy/
    );
});

test("WHOIS and ASN destinations fixed",() => {

    const c = setup();

    renderer.render(document,c,sample());

    const urls = elements(
        c.route,"a"
    ).map(element =>
        new URL(element.getAttribute("href"))
    );

    assert.equal(urls.length,3);

    assert.equal(
        urls[0].origin,
        "https://www.mailhops.com"
    );

    assert.equal(
        urls[1].origin,
        "https://dnschecker.org"
    );

    assert.equal(
        urls[2].origin,
        "https://www.mailhops.com"
    );
});

test("Hostile route text remains literal",() => {

    const c = setup();
    const msg = sample();

    const payload =
        '<img src=x onerror="alert(1)">';

    const hop = msg.response.route[0];

    hop.city = payload;
    hop.host = payload;
    hop.whois.descr = payload;
    hop.asn.autonomous_system_organization =
        payload;

    renderer.render(document,c,msg);

    assert.ok(
        c.route.textContent.includes(payload)
    );

    assert.equal(
        elements(c.route,"img").length,3
    );
});

test("Invalid IP and ASN cannot create links",() => {

    const c = setup();
    const msg = sample();

    msg.response.route = [{

        ip:"javascript:alert(1)",

        asn:{
            autonomous_system_number:
                "15169&evil=1"
        }
    }];

    const result = renderer.render(
        document,c,msg
    );

    assert.equal(
        elements(c.route,"a").length,0
    );

    assert.equal(result.mapURL,null);
});

test("Hostile flag falls back locally",() => {

    const c = setup();
    const msg = sample();

    msg.response.route[0].countryCode =
        "../../evil";

    renderer.render(document,c,msg);

    assert.equal(

        elements(c.route,"img")[0]
            .getAttribute("src"),

        "/images/local.png"
    );
});

test("Unsubscribe links validated and deduplicated",() => {

    const c = setup();
    const msg = sample();

    msg.message.auth = [

        "https://example.org/u",
        "https://example.org/u",
        "mailto:user@example.org",
        "javascript:alert(1)",
        "data:text/html,test",
        "https://user@evil.invalid/"

    ].map(link => ({

        type:"Unsubscribe",
        link
    }));

    const result = renderer.render(
        document,c,msg
    );

    assert.equal(result.unsubscribeCount,2);

    const links = elements(
        c.unsubscribe,"a"
    );

    assert.equal(links.length,2);

    for (const element of links) {

        assert.equal(

            element.getAttribute("rel"),

            "noopener noreferrer"
        );

        assert.match(
            element.textContent,/unverified/
        );
    }
});

test("Historical AUTH HTML is not rendered",() => {

    const c = setup();
    const msg = sample();

    msg.message.auth = [{

        type:"DKIM",
        color:"green",
        icon:"/images/auth/pass.png",
        copy:"<script>alert(1)</script>"
    }];

    renderer.render(document,c,msg);

    assert.equal(
        c.unsubscribe.textContent,""
    );
});

test("Map URL rebuilt from validated route",() => {

    const c = setup();
    const msg = sample();

    msg.message.map_url =
        "https://evil.invalid/";

    const result = renderer.render(
        document,c,msg
    );

    const url = new URL(result.mapURL);

    assert.equal(
        url.origin,
        "https://api.mailhops.com"
    );

    assert.equal(
        url.searchParams.get("r"),
        "8.8.8.8,2001:db8::1"
    );
});

test("Error text remains literal",() => {

    const c = setup();
    const msg = sample();

    msg.message.error =
        "<script>alert(1)</script>";

    const result = renderer.render(
        document,c,msg
    );

    assert.equal(
        c.header.textContent,
        msg.message.error
    );

    assert.equal(result.error,true);
    assert.equal(result.mapURL,null);
});

test("Missing route is handled",() => {

    const c = setup();

    const result = renderer.render(
        document,c,{}
    );

    assert.equal(
        c.header.textContent,"0 Hops"
    );

    assert.equal(result.hopCount,0);
    assert.equal(result.mapURL,null);
});

test("Malformed route entries are handled",() => {

    const c = setup();
    const msg = sample();

    msg.response.route = [

        null,
        123,
        {},
        {
            ip:{},
            city:{},
            weather:{temp:{}},
            asn:{}
        }
    ];

    const result = renderer.render(
        document,c,msg
    );

    assert.equal(result.mapURL,null);
});

test("Route display budget enforced",() => {

    const c = setup();
    const msg = sample();

    msg.response.route = Array.from(

        {length:1000},

        () => ({ip:"8.8.8.8"})
    );

    const result = renderer.render(
        document,c,msg
    );

    assert.equal(result.hopCount,256);

    assert.equal(
        elements(c.route,"a").length,256
    );

    assert.match(
        c.header.textContent,/display limited/
    );

    assert.equal(result.mapURL,null);
});

test("Unsubscribe display budget enforced",() => {

    const c = setup();
    const msg = sample();

    msg.message.auth = Array.from(

        {length:1000},

        (_,i) => ({

            type:"Unsubscribe",

            link:"https://example.org/u/"+i
        })
    );

    const result = renderer.render(
        document,c,msg
    );

    assert.equal(result.unsubscribeCount,32);
});

test("Repeated rendering removes old content",() => {

    const c = setup();

    renderer.render(document,c,sample());

    renderer.render(document,c,{});

    assert.equal(c.route.textContent,"");

    assert.equal(
        c.unsubscribe.textContent,""
    );

    assert.equal(
        elements(c.route,"a").length,0
    );

    assert.equal(
        elements(c.route,"img").length,0
    );
});

test("Theme state is explicit",() => {

    const c = setup();
    const msg = sample();

    msg.options.theme = "dark";

    assert.equal(

        renderer.render(document,c,msg).dark,

        true
    );

    msg.options.theme = "light";

    assert.equal(

        renderer.render(document,c,msg).dark,

        false
    );
});

test("Invalid coordinates do not produce distance",() => {

    const c = setup();
    const msg = sample();

    msg.message.sender.coords = [999,999];

    renderer.render(document,c,msg);

    assert.equal(
        c.header.textContent,"2 Hops"
    );
});

assert.equal(passed,18);

console.log(
    "RESULT:",
    passed,
    "Route rendering checks passed"
);
