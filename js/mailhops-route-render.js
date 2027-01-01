"use strict";

const MailHopsRouteRender = (() => {

    const NS = "http://www.w3.org/1999/xhtml";
    const MAX_HOPS = 256;
    const MAX_LINKS = 32;

    function text(value) {

        if (typeof value === "number" &&
            Number.isFinite(value)) {

            value = String(value);
        }

        return MailHopsSafeDOM.safeText(value);
    }

    function node(document,tag,classes=[],value="") {

        const element =
            document.createElementNS(NS,tag);

        for (const cls of classes)
            element.classList.add(cls);

        element.textContent = text(value);

        return element;
    }

    function append(parent,document,tag,classes,value) {

        const element = node(
            document,tag,classes,value
        );

        parent.appendChild(element);

        return element;
    }

    function link(document,label,url) {

        if (!url)
            return node(document,"span",[],label);

        const element = node(
            document,"a",[],label
        );

        element.setAttribute("href",url);
        element.setAttribute("target","_blank");

        element.setAttribute(
            "rel","noopener noreferrer"
        );

        return element;
    }

    function image(document,source,title="") {

        const element = node(
            document,"img"
        );

        element.setAttribute("src",source);
        element.setAttribute("alt","");
        element.setAttribute("title",title);

        return element;
    }

    function coordinates(hop) {

        if (!Array.isArray(hop?.coords) ||
            hop.coords.length !== 2) {

            return null;
        }

        const values = hop.coords.map(value => {

            if (typeof value === "number")
                return value;

            if (typeof value === "string" &&
                /^-?\d+(?:\.\d+)?$/.test(value)) {

                return Number(value);
            }

            return NaN;
        });

        if (!values.every(Number.isFinite) ||
            Math.abs(values[0]) > 180 ||
            Math.abs(values[1]) > 90) {

            return null;
        }

        return {coords:values};
    }

    function render(document,containers,msg) {

        const safe = MailHopsSafeURL;

        const message = msg?.message || {};
        const options = msg?.options || {};

        const source = Array.isArray(
            msg?.response?.route
        ) ? msg.response.route : [];

        const route = source.slice(0,MAX_HOPS);

        const unit = options.unit === "km"
            ? "km" : "mi";

        const secure = new Set(
            Array.isArray(message.secure)
                ? message.secure
                    .slice(0,MAX_HOPS)
                    .map(value => safe.ip(value))
                    .filter(value => value !== null)
                : []
        );

        const routePanel = node(
            document,"div"
        );

        const unsubscribePanel = node(
            document,"div"
        );

        let client = null;

        for (let i=0; i<route.length; i++) {

            const hop = route[i];

            if (!hop || typeof hop !== "object")
                continue;

            if (hop.client)
                client = coordinates(hop);

            const item = append(
                routePanel,document,"div",["item"]
            );

            const content = append(
                item,document,"div",["content"]
            );

            const header = append(
                content,document,"div",["header"]
            );

            header.appendChild(
                image(
                    document,
                    safe.flag(hop.countryCode)
                )
            );

            const city = text(hop.city);
            const state = text(hop.state);
            const country = text(hop.countryCode);

            const location =
                city && state
                    ? city+", "+state
                    : city && country
                        ? city+", "+country
                        : city || state ||
                          text(hop.countryName) ||
                          "Private";

            append(
                header,document,"span",[],
                " "+location
            );

            const weather = hop.weather;

            if (weather &&
                typeof weather === "object") {

                const temperature =
                    Number.isFinite(weather.temp)
                        ? Math.round(weather.temp)+"°"+
                          text(weather.temp_unit)
                        : "";

                const summary = text(
                    weather.summary
                );

                append(
                    header,document,"span",[],
                    " "+[temperature,summary]
                        .filter(Boolean).join(" ")
                );
            }

            append(
                header,document,"span",
                ["ui","circular","label"],
                String(i+1)
            );

            const description = append(
                content,document,"div",
                ["description"]
            );

            const address = safe.ip(hop.ip);

            description.appendChild(
                link(
                    document,
                    address || text(hop.ip) ||
                        "Unknown IP",
                    safe.whois(hop.ip)
                )
            );

            append(
                description,document,"br",[]
            );

            if (address && secure.has(address)) {

                description.appendChild(
                    image(
                        document,
                        "/images/auth/lock.png",
                        "Used TLS or SSL"
                    )
                );
            }

            for (const value of [

                hop.host,
                hop.whois?.descr,
                hop.whois?.netname

            ]) {

                const label = text(value);

                if (label) {

                    append(
                        description,
                        document,"div",[],label
                    );
                }
            }

            if (hop.asn &&
                typeof hop.asn === "object") {

                const asn = append(
                    description,
                    document,"div",[]
                );

                append(
                    asn,document,"span",[],
                    "ASN Org: "+
                    text(
                        hop.asn
                            .autonomous_system_organization
                    )+" "
                );

                const number =
                    hop.asn.autonomous_system_number;

                asn.appendChild(
                    link(
                        document,
                        text(number),
                        safe.asn(number)
                    )
                );
            }
        }

        const auth = Array.isArray(message.auth)
            ? message.auth.slice(0,MAX_LINKS)
            : [];

        const seen = new Set();

        for (const entry of auth) {

            if (entry?.type !== "Unsubscribe")
                continue;

            const url = safe.unsubscribe(
                entry.link
            );

            if (!url || seen.has(url))
                continue;

            seen.add(url);

            const element = link(
                document,
                "Unsubscribe (unverified): " +
                (new URL(url).protocol === "mailto:"
                    ? new URL(url).pathname
                    : new URL(url).origin),
                url
            );

            for (const cls of [
                "tiny","ui","label","grey"
            ]) {

                element.classList.add(cls);
            }

            element.setAttribute("title",url);

            unsubscribePanel.appendChild(element);

            append(
                unsubscribePanel,
                document,
                "div",
                ["mh-unsubscribe-warning"],
                "Unverified destination. Do not use for suspicious messages."
            );
        }

        let heading = route.length+" Hops";

        if (source.length > MAX_HOPS) {

            heading += " (display limited)";
        }

        const sender = coordinates(message.sender);

        if (sender && client) {

            try {

                const distance =
                    MailHopsUtils.getDistance(
                        sender,client,unit
                    );

                if (/^[\d,]+$/.test(
                    String(distance)
                )) {

                    heading += " over "+
                        distance+" "+unit;
                }

            } catch {
                // Distance is optional.
            }
        }

        const error = text(message.error);

        containers.header.textContent =
            error || heading;

        containers.route.textContent = "";

        containers.route.appendChild(
            routePanel
        );

        containers.unsubscribe.textContent = "";

        containers.unsubscribe.appendChild(
            unsubscribePanel
        );

        return {

            error:!!error,

            dark:options.theme === "dark",

            mapURL:error
                ? null
                : safe.map(
                    source,options,message
                ),

            hopCount:route.length,

            unsubscribeCount:seen.size
        };
    }

    return Object.freeze({
        render,
        MAX_HOPS,
        MAX_LINKS
    });

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailHopsRouteRender;
}
