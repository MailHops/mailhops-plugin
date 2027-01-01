"use strict";

const MailAuthIdentities = (() => {

    const parser =
        typeof module !== "undefined" &&
        module.exports
            ? require("./rdap.js")
            : RDAP;

    const MAX_IDENTITY_LENGTH = 1024;
    const MAX_AUTH_RESULTS = 2048;
    const MAX_RSPAMD_SYMBOLS = 512;

    const RSPAMD_RESULTS = Object.freeze({

        R_SPF_ALLOW:
            ["spf", "pass"],

        R_SPF_FAIL:
            ["spf", "fail"],

        R_SPF_SOFTFAIL:
            ["spf", "softfail"],

        R_SPF_NEUTRAL:
            ["spf", "neutral"],

        R_SPF_DNSFAIL:
            ["spf", "temperror"],

        R_SPF_PERMFAIL:
            ["spf", "permerror"],

        R_SPF_NA:
            ["spf", "none"],

        R_SPF_PLUSALL:
            ["spf", "plusall"],

        R_DKIM_ALLOW:
            ["dkim", "pass"],

        R_DKIM_REJECT:
            ["dkim", "fail"],

        R_DKIM_TEMPFAIL:
            ["dkim", "temperror"],

        R_DKIM_PERMFAIL:
            ["dkim", "permerror"],

        R_DKIM_NA:
            ["dkim", "none"],

        DMARC_POLICY_ALLOW:
            ["dmarc", "pass"],

        DMARC_POLICY_QUARANTINE:
            ["dmarc", "quarantine"],

        DMARC_POLICY_REJECT:
            ["dmarc", "reject"],

        DMARC_POLICY_SOFTFAIL:
            ["dmarc", "softfail"]
    });

    function validText(value) {

        return (
            typeof value === "string" &&
            value.length > 0 &&
            value.length <= MAX_IDENTITY_LENGTH &&
            !/[\x00-\x1f\x7f]/.test(value)
        );
    }

    function normalizeDomain(value) {

        if (!validText(value))
            return null;

        try {

            return parser.normalizeDomain(value) ||
                null;

        } catch {

            return null;
        }
    }

    function mailboxDomain(value) {

        if (!validText(value))
            return null;

        const text = value.trim();

        if (!text || text === "<>")
            return null;

        if (/[<>\s]/u.test(text))
            return null;

        const first = text.indexOf("@");

        if (first === -1)
            return normalizeDomain(text);

        if (first === 0 ||
            first !== text.lastIndexOf("@") ||
            first === text.length - 1)
            return null;

        const localPart = text.slice(0, first);

        const dotAtom =
            /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;

        if (localPart.length > 64 ||
            !dotAtom.test(localPart))
            return null;

        return normalizeDomain(
            text.slice(first + 1)
        );
    }

    function normalizeSelector(value) {

        if (!validText(value) ||
            value.length > 253)
            return null;

        const labels = value.split(".");

        if (!labels.every(label =>
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
                .test(label)
        ))
            return null;

        return value;
    }

    function property(properties, key) {

        if (!properties ||
            typeof properties !== "object" ||
            !Object.hasOwn(properties, key))
            return undefined;

        return properties[key];
    }

    function observation(
        source,
        method,
        result,
        identityType = null,
        domain = null,
        selector = null
    ) {

        return {
            source,
            method,
            result,
            identityType,
            domain,
            selector
        };
    }

    function fromAuthenticationResults(parsed) {

        if (!parsed ||
            !Array.isArray(parsed.results) ||
            parsed.results.length > MAX_AUTH_RESULTS)
            return [];

        const observations = [];

        for (
            let resultIndex = 0;
            resultIndex < parsed.results.length;
            resultIndex++
        ) {

            const item = parsed.results[resultIndex];

            if (!item ||
                typeof item !== "object" ||
                typeof item.result !== "string" ||
                !/^[a-z][a-z0-9_-]{0,63}$/
                    .test(item.result))
                continue;

            const properties = item.properties;

            const source =
                "authentication-results";

            const method = item.method;
            const result = item.result;

            const firstObservation = observations.length;

            let nullReversePath = null;

            if (method === "spf") {

                const mailfrom = property(
                    properties,
                    "smtp.mailfrom"
                );

                const helo = property(
                    properties,
                    "smtp.helo"
                );

                const mailfromDomain =
                    mailboxDomain(mailfrom);

                if (validText(mailfrom) &&
                    mailfrom.trim() === "<>") {

                    nullReversePath = true;

                } else if (mailfromDomain !== null) {

                    nullReversePath = false;
                }

                if (mailfrom !== undefined) {

                    observations.push(
                        observation(
                            source,
                            method,
                            result,
                            "smtp.mailfrom",
                            mailfromDomain
                        )
                    );
                }

                if (helo !== undefined) {

                    observations.push(
                        observation(
                            source,
                            method,
                            result,
                            "smtp.helo",
                            normalizeDomain(helo)
                        )
                    );
                }

                if (mailfrom === undefined &&
                    helo === undefined) {

                    observations.push(
                        observation(
                            source,
                            method,
                            result
                        )
                    );
                }

            } else if (method === "dkim") {

                const domain = property(
                    properties,
                    "header.d"
                );

                const selector = property(
                    properties,
                    "header.s"
                );

                observations.push(
                    observation(
                        source,
                        method,
                        result,
                        domain === undefined
                            ? null
                            : "header.d",
                        normalizeDomain(domain),
                        normalizeSelector(selector)
                    )
                );

            } else if (method === "dmarc") {

                const domain = property(
                    properties,
                    "header.from"
                );

                observations.push(
                    observation(
                        source,
                        method,
                        result,
                        domain === undefined
                            ? null
                            : "header.from",
                        normalizeDomain(domain)
                    )
                );
            }

            for (
                let index = firstObservation;
                index < observations.length;
                index++
            ) {

                const current = observations[index];

                current.resultIndex = resultIndex;

                if (method === "spf")
                    current.nullReversePath = nullReversePath;
            }
        }

        return observations;
    }

    function rspamdDKIM(args) {

        if (!validText(args))
            return {
                domain: null,
                selector: null
            };

        const match =
            /^([^:=,\s]+):s[=:]([^:=,\s]+)$/
                .exec(args);

        if (!match)
            return {
                domain: null,
                selector: null
            };

        const domain = normalizeDomain(
            match[1]
        );

        return {
            domain,
            selector: domain
                ? normalizeSelector(match[2])
                : null
        };
    }

    function rspamdDMARC(args, result) {

        if (!validText(args))
            return {
                domain: null,
                policy: null
            };

        const match =
            /^([^,\s:]+)(?: : ([^\r\n]*))?,(none|quarantine|reject)(?:,(sampled_out|local_policy))?$/
                .exec(args);

        if (match) {
            const reason = match[2];

            const spf =
                /^(?:No valid SPF|SPF not aligned \((?:strict|relaxed)\))$/;

            const dkim =
                /^(?:No valid DKIM|DKIM not aligned \((?:strict|relaxed)\))$/;

            let valid = true;

            if (reason === undefined) {
                valid = !match[4];
            } else if (reason.length > 53) {
                valid = false;
            } else if (reason !== "") {
                const parts = reason.split(", ");

                valid =
                    (parts.length === 1 &&
                        (spf.test(parts[0]) ||
                         dkim.test(parts[0]))) ||
                    (parts.length === 2 &&
                        spf.test(parts[0]) &&
                        dkim.test(parts[1]));
            }

            const policy = match[3];
            const flag = match[4];

            if (result === "pass") {
                valid = valid &&
                    reason === undefined &&
                    flag === undefined;
            } else if (result === "reject") {
                valid = valid &&
                    policy === "reject" &&
                    flag !== "sampled_out";
            } else if (result === "quarantine") {
                valid = valid &&
                    (
                        (policy === "quarantine" &&
                         flag !== "sampled_out") ||
                        (policy === "reject" &&
                         flag === "sampled_out")
                    );
            } else if (result === "softfail") {
                valid = valid &&
                    (
                        (policy === "none" &&
                         flag === undefined) ||
                        (policy === "quarantine" &&
                         flag === "sampled_out")
                    );
            } else {
                valid = false;
            }

            if (!valid)
                return {
                    domain: null,
                    policy: null
                };
        }

        if (!match)
            return {
                domain: null,
                policy: null
            };

        const domain = normalizeDomain(
            match[1]
        );

        return {
            domain,
            policy: domain
                ? match[3]
                : null
        };
    }

    function fromRspamd(parsed) {

        if (!parsed ||
            !Array.isArray(parsed.symbols) ||
            parsed.symbols.length > MAX_RSPAMD_SYMBOLS)
            return [];

        const observations = [];

        for (
            let symbolIndex = 0;
            symbolIndex < parsed.symbols.length;
            symbolIndex++
        ) {

            const symbol = parsed.symbols[symbolIndex];

            if (!symbol ||
                typeof symbol.name !== "string" ||
                !Object.hasOwn(
                    RSPAMD_RESULTS,
                    symbol.name
                ))
                continue;

            const [method, result] =
                RSPAMD_RESULTS[symbol.name];

            const item = observation(
                "rspamd",
                method,
                result
            );

            item.symbol = symbol.name;
            item.symbolIndex = symbolIndex;

            if (method === "dkim") {

                const identity = rspamdDKIM(
                    symbol.arguments
                );

                item.domain = identity.domain;
                item.selector = identity.selector;

                if (identity.domain)
                    item.identityType = "header.d";

            } else if (method === "dmarc") {

                const identity = rspamdDMARC(
                    symbol.arguments,
                    result
                );

                item.policyDomain = identity.domain;
                item.policy = identity.policy;

                item.metadataStatus = identity.domain === null
                    ? "invalid"
                    : "valid";
            }

            observations.push(item);
        }

        return observations;
    }

    return {
        fromAuthenticationResults,
        fromRspamd,
        MAX_IDENTITY_LENGTH,
        MAX_AUTH_RESULTS,
        MAX_RSPAMD_SYMBOLS
    };

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailAuthIdentities;
}
