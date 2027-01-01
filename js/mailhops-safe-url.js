"use strict";

const MailHopsSafeURL = (() => {

    const MAX_URL_LENGTH = 8192;
    const MAX_ROUTE_LENGTH = 256;

    const FLAGS = new Set(["ad", "ae", "af", "ag", "ai", "al", "am", "an", "ao", "ar", "as", "at", "au", "aw", "ax", "az", "ba", "bb", "bd", "be", "bf", "bg", "bh", "bi", "bj", "bm", "bn", "bo", "br", "bs", "bt", "bv", "bw", "by", "bz", "ca", "catalonia", "cc", "cd", "cf", "cg", "ch", "ci", "ck", "cl", "cm", "cn", "co", "cr", "cs", "cu", "cv", "cx", "cy", "cz", "de", "dj", "dk", "dm", "do", "dz", "ec", "ee", "eg", "eh", "england", "er", "es", "et", "europeanunion", "fam", "fi", "fj", "fk", "fm", "fo", "fr", "ga", "gb", "gd", "ge", "gf", "gh", "gi", "gl", "gm", "gn", "gp", "gq", "gr", "gs", "gt", "gu", "gw", "gy", "hk", "hm", "hn", "hr", "ht", "hu", "id", "ie", "il", "in", "io", "iq", "ir", "is", "it", "jm", "jo", "jp", "ke", "kg", "kh", "ki", "km", "kn", "kp", "kr", "kw", "ky", "kz", "la", "lb", "lc", "li", "lk", "lr", "ls", "lt", "lu", "lv", "ly", "ma", "mc", "md", "me", "mg", "mh", "mk", "ml", "mm", "mn", "mo", "mp", "mq", "mr", "ms", "mt", "mu", "mv", "mw", "mx", "my", "mz", "na", "nc", "ne", "nf", "ng", "ni", "nl", "no", "np", "nr", "nu", "nz", "om", "pa", "pe", "pf", "pg", "ph", "pk", "pl", "pm", "pn", "pr", "ps", "pt", "pw", "py", "qa", "re", "ro", "rs", "ru", "rw", "sa", "sb", "sc", "scotland", "sd", "se", "sg", "sh", "si", "sj", "sk", "sl", "sm", "sn", "so", "sr", "st", "sv", "sy", "sz", "tc", "td", "tf", "tg", "th", "tj", "tk", "tl", "tm", "tn", "to", "tr", "tt", "tv", "tw", "tz", "ua", "ug", "um", "us", "uy", "uz", "va", "vc", "ve", "vg", "vi", "vn", "vu", "wales", "wf", "ws", "ye", "yt", "za", "zm", "zw"]);

    const FORBIDDEN =
        /[\x00-\x20\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\\]/;


    function unsubscribe(value) {

        if (typeof value !== "string" ||
            value.length === 0 ||
            value.length > MAX_URL_LENGTH ||
            FORBIDDEN.test(value)) {

            return null;
        }

        try {

            const decoded = decodeURIComponent(value);

            // Encoded spaces are legitimate, but control
            // characters and directional overrides are not.
            if (FORBIDDEN.test(
                decoded.replace(/ /g,"")
            )) {

                return null;
            }

            // Reject nested percent encoding.
            if (/%[0-9a-f]{2}/i.test(decoded))
                return null;

            if (!/^(?:https?:\/\/[^/?#\\]|mailto:)/i.test(value))
                return null;

            const url = new URL(value);

            if (url.protocol === "mailto:") {

                if (url.host || url.hash)
                    return null;

                const address =
                    decodeURIComponent(url.pathname);

                // Deliberately conservative single mailbox.
                if (!/^[A-Za-z0-9.!#$&'*+\/=_~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(address))
                    return null;

                if (address.includes("..") ||
                    address.startsWith(".") ||
                    address.includes(".@")) {

                    return null;
                }

                const seen = new Set();

                for (const [key,parameter] of url.searchParams) {

                    const name = key.toLowerCase();

                    if (!["subject","body"].includes(name) ||
                        seen.has(name) ||
                        parameter.length > 1024) {

                        return null;
                    }

                    seen.add(name);
                }

                return url.href;
            }

            if (!["https:","http:"].includes(url.protocol) ||
                !url.hostname ||
                url.username ||
                url.password) {

                return null;
            }

            return url.href.length <= MAX_URL_LENGTH
                ? url.href
                : null;

        } catch {

            return null;
        }
    }

    function ip(value) {

        if (typeof value !== "string" ||
            value.length > 45 ||
            value.length === 0) {

            return null;
        }

        // Strict dotted-decimal IPv4.

        if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) {

            const parts = value.split(".");

            if (parts.every(part =>
                /^(?:0|[1-9]\d{0,2})$/.test(part) &&
                Number(part) <= 255
            )) {

                return value;
            }

            return null;
        }

        // IPv6: use the platform URL parser only
        // after rejecting non-address characters.

        if (!value.includes(":") ||
            !/^[0-9a-f:.]+$/i.test(value)) {

            return null;
        }

        try {

            const url = new URL(
                "https://["+value+"]/"
            );

            if (!url.hostname.startsWith("[") ||
                !url.hostname.endsWith("]")) {

                return null;
            }

            return url.hostname.slice(1,-1);

        } catch {

            return null;
        }
    }

    function whois(value) {

        const address = ip(value);

        return address === null
            ? null
            : "https://www.mailhops.com/whois/" +
              encodeURIComponent(address);
    }

    function asn(value) {

        if (typeof value === "number") {

            if (!Number.isSafeInteger(value))
                return null;

            value = String(value);
        }

        if (typeof value !== "string" ||
            !/^(?:AS)?[0-9]{1,10}$/i.test(value)) {

            return null;
        }

        const number = Number(
            value.replace(/^AS/i,"")
        );

        if (number < 1 ||
            number > 4294967295) {

            return null;
        }

        const url = new URL(
            "https://dnschecker.org/asn-whois-lookup.php"
        );

        url.searchParams.set(
            "query",String(number)
        );

        return url.href;
    }

    function flag(value) {

        if (typeof value !== "string" ||
            value.length > 20 ||
            !/^[a-z]+$/i.test(value)) {

            return "/images/local.png";
        }

        const code = value.toLowerCase();

        return FLAGS.has(code)
            ? "/images/flags/"+code+".png"
            : "/images/local.png";
    }

    function map(route,options,message) {

        if (!Array.isArray(route) ||
            route.length === 0 ||
            route.length > MAX_ROUTE_LENGTH) {

            return null;
        }

        const addresses = [];

        for (const hop of route) {

            const address = ip(hop?.ip);

            if (address === null)
                return null;

            addresses.push(address);
        }

        const url = new URL(
            "https://api.mailhops.com/v2/map/"
        );

        function put(key,value,max=1024) {

            if (typeof value === "number" &&
                Number.isFinite(value)) {

                value = String(value);
            }

            if (typeof value === "string" &&
                value.length > 0 &&
                value.length <= max &&
                !/[\x00-\x1f\x7f-\x9f]/.test(value)) {

                url.searchParams.set(key,value);
            }
        }

        put("app",options?.version,64);
        put("api_key",options?.api_key);

        url.searchParams.set(
            "r",addresses.join(",")
        );

        const lang = options?.lang;

        put(
            "l",
            typeof lang === "string" &&
            /^[a-z]{2,3}(?:[-_][a-z]{2,4})?$/i.test(lang)
                ? lang
                : "en",
            16
        );

        url.searchParams.set(
            "u",
            options?.unit === "km"
                ? "km"
                : "mi"
        );

        put("owm_key",options?.owm_key);
        put("t",message?.time,64);
        put("d",message?.date,64);

        return url.href.length <= MAX_URL_LENGTH
            ? url.href
            : null;
    }

    return Object.freeze({

        unsubscribe,
        ip,
        whois,
        asn,
        flag,
        map,

        MAX_URL_LENGTH,
        MAX_ROUTE_LENGTH
    });

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailHopsSafeURL;
}
