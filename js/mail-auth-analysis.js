"use strict";

const MailAuthAnalysis = (() => {

    const T =
        typeof module !== "undefined" &&
        module.exports
            ? require("./mail-auth-trust.js")
            : MailAuthTrust;

    const I =
        typeof module !== "undefined" &&
        module.exports
            ? require("./mail-auth-identities.js")
            : MailAuthIdentities;

    const L =
        typeof module !== "undefined" &&
        module.exports
            ? require("./mail-auth-alignment.js")
            : MailAuthAlignment;

    const MAX_OBSERVATIONS = 256;
    const MAX_CACHE_ENTRIES = MAX_OBSERVATIONS + 1;

    /*
     * Conservative aggregate work budget.
     *
     * SPF: up to two identities.
     * Other authentication results: one.
     * Rspamd symbols: one.
     *
     * Unsupported methods and auxiliary symbols
     * also consume the budget.
     */
    function estimateBudget(ar, rr) {

        let potential = 0;

        for (const entry of ar.entries) {

            if (!entry.parsed)
                continue;

            for (const result of entry.parsed.results) {

                potential +=
                    result.method === "spf" ? 2 : 1;
            }
        }

        for (const entry of rr.entries) {

            if (!entry.parsed)
                continue;

            potential += entry.parsed.symbols.length;
        }

        return potential;
    }

    function analyze(
        headers,
        fromDomain,
        configuration,
        psl
    ) {

        const budget = MAX_OBSERVATIONS;

        const {
            authenticationReport: ar,
            rspamdReport: rr,
            trust
        } = T.inspect(headers, configuration);

        const potential = estimateBudget(ar, rr);

        let pslCalls = 0;
        let resolutionHits = 0;

        const base = {
            potential,
            budget,
            trust,
            parserStatus: {
                authenticationResults: ar.status,
                rspamd: rr.status
            }
        };

        if (potential > budget) {

            return {
                ...base,
                status: "limit",
                reason: "OBSERVATION_BUDGET_EXCEEDED",
                complete: false,
                observations: [],
                pslCalls,
                resolutionHits,
                cacheEntries: 0
            };
        }

        /*
         * Do not present parser failures as
         * complete authentication analysis.
         */

        const parserComplete =
            ["ok", "absent"].includes(ar.status) &&
            ["ok", "absent"].includes(rr.status);

        const cache = new Map();

        const resolver = {

            analyze(value) {

                if (cache.has(value)) {

                    resolutionHits++;
                    return cache.get(value);
                }

                pslCalls++;

                let result = null;

                try {
                    result = psl.analyze(value);
                } catch {
                    // Cache resolution failures for this message only.
                }

                if (cache.size < MAX_CACHE_ENTRIES)
                    cache.set(value, result);

                return result;
            }
        };

        const observations = [];

        function append(report, extractor) {

            for (const entry of report.entries) {

                if (!entry.parsed)
                    continue;

                for (const item of extractor(entry.parsed)) {

                    if (item.source === "rspamd" &&
                        item.method === "dmarc") {

                        item.policyRelation = L.comparePolicy(
                            fromDomain,
                            item.policyDomain,
                            resolver
                        );
                    }

                    observations.push({
                        ...item,
                        headerIndex: entry.index,
                        alignment: L.compare(
                            fromDomain,
                            item.domain,
                            resolver
                        )
                    });
                }
            }
        }

        append(ar, I.fromAuthenticationResults);
        append(rr, I.fromRspamd);

        return {
            ...base,
            status: parserComplete
                ? "complete"
                : "incomplete",
            reason: parserComplete
                ? null
                : "PARSER_INCOMPLETE",
            complete: parserComplete,
            observations,
            pslCalls,
            resolutionHits,
            cacheEntries: cache.size
        };
    }

    return {
        analyze,
        MAX_OBSERVATIONS,
        MAX_CACHE_ENTRIES
    };

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailAuthAnalysis;
}
