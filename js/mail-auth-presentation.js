"use strict";

const MailAuthPresentation = (() => {

    const MAX_OBSERVATIONS = 256;
    const MAX_TEXT_LENGTH = 1024;

    function text(value) {

        if (typeof value !== "string" ||
            value.length === 0 ||
            value.length > MAX_TEXT_LENGTH ||
            /[\x00-\x1f\x7f]/.test(value))
            return null;

        return value;
    }

    function index(value) {

        return Number.isSafeInteger(value) &&
            value >= 0
                ? value
                : null;
    }

    function choice(value, allowed, fallback) {

        return allowed.includes(value)
            ? value
            : fallback;
    }

    function presentation(result) {

        switch (result) {

        case "pass":
        case "none":
        case "neutral":
            return {
                color:"grey",
                icon:"neutral"
            };

        case "fail":
        case "hardfail":
        case "reject":
            return {
                color:"red",
                icon:"fail"
            };

        case "permerror":
            return {
                color:"red",
                icon:"permerror"
            };

        case "softfail":
            return {
                color:"yellow",
                icon:"softfail"
            };

        case "temperror":
        case "policy":
            return {
                color:"yellow",
                icon:"temperror"
            };

        default:
            return {
                color:"yellow",
                icon:"error"
            };
        }
    }

    function provenance(value) {

        return {
            status:choice(
                value?.status,
                ["absent","unverified","conflict"],
                "unknown"
            ),

            // This presentation layer cannot establish trust.
            trusted:false,

            reasons:Array.isArray(value?.reasons)
                ? value.reasons.slice(0,32)
                    .map(text)
                    .filter(value => value !== null)
                : []
        };
    }

    function empty(status, reason = null) {

        return {
            status,
            complete:false,
            reason,
            provenance:"unverified",
            sources:{
                authenticationResults:provenance(null),
                rspamd:provenance(null)
            },
            rows:[]
        };
    }

    function build(analysis) {

        if (!analysis ||
            typeof analysis !== "object" ||
            !Array.isArray(analysis.observations))
            return empty("error","INVALID_ANALYSIS");

        if (analysis.observations.length >
            MAX_OBSERVATIONS)
            return empty("limit","PRESENTATION_BUDGET_EXCEEDED");

        let status = choice(
            analysis.status,
            ["complete","incomplete","limit"],
            "error"
        );

        // A complete status requires explicit completeness.
        const inconsistentCompleteness =
            status === "complete" &&
            analysis.complete !== true;

        if (inconsistentCompleteness)
            status = "incomplete";

        const sources = {
            authenticationResults:provenance(
                analysis.trust?.authenticationResults
            ),

            rspamd:provenance(
                analysis.trust?.rspamd
            )
        };

        const model = {
            status,

            complete:
                status === "complete" &&
                analysis.complete === true,

            reason:inconsistentCompleteness
                ? "INCONSISTENT_COMPLETENESS"
                : text(analysis.reason),

            provenance:"unverified",

            sources,

            rows:[]
        };

        if (status === "limit" ||
            status === "error")
            return model;

        for (const observation of analysis.observations) {

            if (!observation ||
                typeof observation !== "object") {

                model.status = "incomplete";
                model.complete = false;
                model.reason = "INVALID_OBSERVATION";
                continue;
            }

            const method = choice(
                observation.method,
                ["dkim","spf","dmarc"],
                null
            );

            const source = choice(
                observation.source,
                ["authentication-results","rspamd"],
                null
            );

            if (!method || !source) {

                model.status = "incomplete";
                model.complete = false;
                model.reason = "INVALID_OBSERVATION";
                continue;
            }

            const result =
                text(observation.result) ?? "unknown";

            const visual = presentation(result);

            const sourceTrust =
                source === "rspamd"
                    ? sources.rspamd
                    : sources.authenticationResults;

            model.rows.push({

                method,
                source,
                result,

                declared:true,
                trusted:false,

                provenance:sourceTrust.status,

                color:visual.color,

                icon:"/images/auth/" +
                    visual.icon + ".png",

                identityType:text(
                    observation.identityType
                ),

                domain:text(observation.domain),

                selector:text(observation.selector),

                headerIndex:index(
                    observation.headerIndex
                ),

                resultIndex:index(
                    observation.resultIndex
                ),

                symbolIndex:index(
                    observation.symbolIndex
                ),

                symbol:text(observation.symbol),

                nullReversePath:
                    typeof observation.nullReversePath
                        === "boolean"
                        ? observation.nullReversePath
                        : null,

                alignment:{
                    status:choice(
                        observation.alignment?.status,
                        [
                            "exact",
                            "organizational",
                            "mismatch",
                            "unknown"
                        ],
                        "unknown"
                    ),

                    fromDomain:text(
                        observation.alignment?.fromDomain
                    ),

                    authenticatedDomain:text(
                        observation.alignment?.authenticatedDomain
                    ),

                    fromEffectiveDomain:text(
                        observation.alignment?.fromEffectiveDomain
                    ),

                    authenticatedEffectiveDomain:text(
                        observation.alignment?.authenticatedEffectiveDomain
                    ),

                    privateSuffix:
                        observation.alignment?.privateSuffix
                            === true
                },

                policyDomain:text(
                    observation.policyDomain
                ),

                policy:text(observation.policy),

                metadataStatus:text(
                    observation.metadataStatus
                ),

                policyRelation:choice(
                    observation.policyRelation,
                    [
                        "exact",
                        "organizational-parent",
                        "mismatch",
                        "unknown"
                    ],
                    null
                )
            });
        }

        return model;
    }

    return Object.freeze({
        build,
        MAX_OBSERVATIONS
    });

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailAuthPresentation;
}
