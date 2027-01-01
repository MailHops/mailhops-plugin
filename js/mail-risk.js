"use strict";

const MailRisk = (() => {

const H =
    typeof module !== "undefined" &&
    module.exports
        ? require("./mail-auth-contradictions.js")
        : MailAuthContradictions;

const LEVELS = Object.freeze([
    "gray", "green", "yellow", "orange", "red"
]);

const DIAGNOSTIC_LEVELS = Object.freeze({
    NO_AUTH_OBSERVATIONS: "gray",
    PROVENANCE_UNVERIFIED: "gray",
    ANALYSIS_INCOMPLETE: "yellow",
    ANALYSIS_LIMIT: "yellow",
    DMARC_SUPPORT_INSUFFICIENT: "yellow",
    DKIM_MIXED_RESULTS: "yellow",
    CROSS_SOURCE_DKIM_DIVERGENCE: "yellow",
    SOURCE_CONFLICT: "orange",
    DMARC_PASS_WITHOUT_ALIGNED_PASS: "orange",
    DMARC_FAIL_WITH_EXACT_PASS: "orange",
    DMARC_CONFLICTING_RESULTS: "orange",
    DMARC_FROM_MISMATCH: "orange",
    DMARC_POLICY_MISMATCH: "orange",
    SPF_CONFLICTING_RESULTS: "orange",
    CROSS_SOURCE_SPF_DIVERGENCE: "orange",
    CROSS_SOURCE_DMARC_DIVERGENCE: "orange"
});

function maxLevel(a, b) {
    return LEVELS[Math.max(
        LEVELS.indexOf(a),
        LEVELS.indexOf(b)
    )];
}

function normalizeRDAP(result) {

    if (result === undefined || result === null) {
        return {
            level: "gray",
            reasons: ["RDAP_RESULT_MISSING"]
        };
    }

    if (
        typeof result !== "object" ||
        Array.isArray(result) ||
        !result.risk ||
        typeof result.risk !== "object" ||
        Array.isArray(result.risk)
    ) {
        return {
            level: "gray",
            reasons: ["RDAP_RESULT_INVALID"]
        };
    }

    const risk = result.risk;
    const reasons = [];

    let level = risk.level;

    if (!LEVELS.includes(level)) {
        level = "gray";
        reasons.push("RDAP_LEVEL_INVALID");
    }

    let invalidReasons = !Array.isArray(risk.reasons);

    if (!invalidReasons) {
        for (const reason of risk.reasons) {
            if (typeof reason === "string" && reason.length > 0) {
                reasons.push(reason);
            } else {
                invalidReasons = true;
            }
        }
    }

    if (invalidReasons &&
        !reasons.includes("RDAP_REASONS_INVALID")) {
        reasons.push("RDAP_REASONS_INVALID");
    }

    return { level, reasons };
}

function applicableDMARCFailure(o) {

    if (o.method !== "dmarc") {
        return false;
    }

    if (o.source === "authentication-results") {
        return o.result === "fail" &&
            o.identityType === "header.from" &&
            o.domain !== null &&
            o.alignment.status === "exact";
    }

    if (o.source === "rspamd") {
        return (
            o.result === "reject" ||
            o.result === "quarantine" ||
            o.result === "softfail"
        ) &&
            o.metadataStatus === "valid" &&
            o.policyDomain !== null &&
            (
                o.policyRelation === "exact" ||
                o.policyRelation === "organizational-parent"
            );
    }

    return false;
}

function relevantSPFDKIM(o) {

    if (o.method === "spf") {

        if (o.source === "rspamd") {
            return true;
        }

        return o.domain !== null && (
            (
                o.identityType === "smtp.mailfrom" &&
                o.nullReversePath === false
            ) || (
                o.identityType === "smtp.helo" &&
                o.nullReversePath === true
            )
        );
    }

    return o.method === "dkim";
}

function belongsToDomain(domain, parent) {

    return typeof domain === "string" &&
        typeof parent === "string" &&
        parent.length > 0 &&
        (
            domain === parent ||
            domain.endsWith("." + parent)
        );
}

function alignedPass(o) {

    if (o.result !== "pass" || !o.domain) {
        return false;
    }

    const a = o.alignment;

    if (
        typeof a.fromDomain !== "string" ||
        a.authenticatedDomain !== o.domain
    ) {
        return false;
    }

    if (o.method === "dkim" &&
        o.identityType !== "header.d") {
        return false;
    }

    if (a.status === "exact") {
        return a.fromDomain === o.domain;
    }

    return a.status === "organizational" &&
        a.privateSuffix === false &&
        typeof a.fromEffectiveDomain === "string" &&
        a.fromEffectiveDomain ===
            a.authenticatedEffectiveDomain &&
        belongsToDomain(
            a.fromDomain, a.fromEffectiveDomain
        ) &&
        belongsToDomain(
            o.domain, a.authenticatedEffectiveDomain
        );
}

function collectSPFDKIM(observations) {

    const groups = new Map();

    for (let i = 0; i < observations.length; i++) {

        const o = observations[i];

        if (!relevantSPFDKIM(o)) {
            continue;
        }

        const from = o.alignment.fromDomain;

        if (typeof from !== "string" || !from) {
            continue;
        }

        const key = JSON.stringify([
            o.source, o.headerIndex, from
        ]);

        let g = groups.get(key);

        if (!g) {
            g = {
                pass: false,
                spfFail: [],
                spfSoftFail: [],
                dkimFail: [],
                errors: []
            };

            groups.set(key, g);
        }

        if (alignedPass(o)) {
            g.pass = true;
        }

        if (o.method === "spf" &&
            o.result === "softfail") {
            g.spfSoftFail.push(i);
        }

        if (o.result === "fail") {
            const target = o.method === "spf"
                ? g.spfFail : g.dkimFail;

            target.push(i);
        }

        if (
            o.result === "temperror" ||
            o.result === "permerror"
        ) {
            g.errors.push(i);
        }
    }

    return groups;
}

function evaluateSPFDKIM(observations, raise, evidence,
    allowPassSupport = true) {

    function record(code, level, indices) {

        if (indices.length === 0) {
            return;
        }

        raise(level, code);

        for (const i of indices) {

            const o = observations[i];

            const e = {
                code,
                observationIndex: i,
                source: o.source,
                headerIndex: o.headerIndex
            };

            if (o.source === "rspamd") {
                e.symbolIndex = o.symbolIndex;
            } else {
                e.resultIndex = o.resultIndex;
            }

            evidence.push(e);
        }
    }

    for (const g of collectSPFDKIM(observations).values()) {

        record("AUTH_TEMP_OR_PERM_ERROR",
            "yellow", g.errors);

        if (allowPassSupport && g.pass) {
            continue;
        }

        record("AUTH_SPF_SOFTFAIL",
            "yellow", g.spfSoftFail);

        if (g.spfFail.length && g.dkimFail.length) {

            record("AUTH_SPF_DKIM_FAILURE",
                "orange", g.spfFail);

            record("AUTH_SPF_DKIM_FAILURE",
                "orange", g.dkimFail);

        } else {

            record("AUTH_SPF_FAILURE",
                "yellow", g.spfFail);

            record("AUTH_DKIM_FAILURE",
                "yellow", g.dkimFail);
        }
    }
}

function evaluate(rdapResult, authAnalysis) {

    const rdap = normalizeRDAP(rdapResult);

    const contradictions = H.evaluate(authAnalysis);

    let authLevel = "gray";
    const authReasons = [];

    function raise(level, reason) {
        authLevel = maxLevel(authLevel, level);

        if (!authReasons.includes(reason)) {
            authReasons.push(reason);
        }
    }

    if (contradictions.status === "invalid") {
        raise("yellow", "AUTH_ANALYSIS_INVALID");
    }

    if (contradictions.truncated) {
        raise("yellow", "AUTH_DIAGNOSTICS_TRUNCATED");
    }

    for (const d of contradictions.diagnostics) {
        const level = Object.hasOwn(
            DIAGNOSTIC_LEVELS, d.code
        ) ? DIAGNOSTIC_LEVELS[d.code] : "yellow";

        raise(level, d.code);
    }

    const directEvidence = [];

    if (
        contradictions.status === "evaluated" ||
        contradictions.status === "incomplete"
    ) {
        const observations = authAnalysis.observations;

        for (let i = 0; i < observations.length; i++) {
            const o = observations[i];

            if (
                o.source === "rspamd" &&
                o.method === "spf" &&
                o.result === "plusall" &&
                o.symbol === "R_SPF_PLUSALL"
            ) {
                raise("orange", "AUTH_SPF_PLUSALL");

                directEvidence.push({
                    code: "AUTH_SPF_PLUSALL",
                    observationIndex: i,
                    source: o.source,
                    headerIndex: o.headerIndex,
                    symbolIndex: o.symbolIndex
                });

                continue;
            }

            if (!applicableDMARCFailure(o)) {
                continue;
            }

            raise("orange", "AUTH_DMARC_FAILURE");

            const evidence = {
                code: "AUTH_DMARC_FAILURE",
                observationIndex: i,
                source: o.source,
                headerIndex: o.headerIndex
            };

            if (o.source === "authentication-results") {
                evidence.resultIndex = o.resultIndex;
            } else {
                evidence.symbolIndex = o.symbolIndex;
            }

            directEvidence.push(evidence);
        }
    }

    if (
        contradictions.status === "evaluated" ||
        contradictions.status === "incomplete"
    ) {
        evaluateSPFDKIM(
            authAnalysis.observations,
            raise,
            directEvidence,
            contradictions.complete === true
        );
    }

    return {
        level: maxLevel(rdap.level, authLevel),
        rdapLevel: rdap.level,
        authLevel,
        complete: contradictions.complete,
        provenance: "unverified",
        rdapReasons: rdap.reasons,
        authReasons,
        directEvidence,
        contradictions
    };
}

return Object.freeze({ evaluate });

})();

if (typeof module !== "undefined" &&
    module.exports) {
    module.exports = MailRisk;
}
