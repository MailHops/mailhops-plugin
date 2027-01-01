"use strict";

var MailAuthContradictions = (() => {

    const MAX_OBSERVATIONS = 256;
    const MAX_DIAGNOSTICS = 64;

    const PASS = 1;
    const NEGATIVE = 2;
    const UNKNOWN = 4;
    const EXACT = 8;

    const AR = "authentication-results";
    const RSPAMD = "rspamd";

    const CATEGORIES = Object.freeze({

        NO_AUTH_OBSERVATIONS:
            "insufficient",

        ANALYSIS_INCOMPLETE:
            "insufficient",

        ANALYSIS_LIMIT:
            "insufficient",

        DMARC_SUPPORT_INSUFFICIENT:
            "insufficient",

        PROVENANCE_UNVERIFIED:
            "provenance",

        SOURCE_CONFLICT:
            "provenance",

        DMARC_PASS_WITHOUT_ALIGNED_PASS:
            "inconsistency",

        DMARC_FAIL_WITH_EXACT_PASS:
            "inconsistency",

        DMARC_CONFLICTING_RESULTS:
            "inconsistency",

        DMARC_FROM_MISMATCH:
            "divergence",

        DMARC_POLICY_MISMATCH:
            "divergence",

        SPF_CONFLICTING_RESULTS:
            "divergence",

        DKIM_MIXED_RESULTS:
            "divergence",

        CROSS_SOURCE_SPF_DIVERGENCE:
            "divergence",

        CROSS_SOURCE_DKIM_DIVERGENCE:
            "divergence",

        CROSS_SOURCE_DMARC_DIVERGENCE:
            "divergence"
    });

    function isObject(value) {
        return value !== null &&
            typeof value === "object" &&
            !Array.isArray(value);
    }

    function validString(value, maximum = 1024) {
        return typeof value === "string" &&
            value.length > 0 &&
            value.length <= maximum &&
            !/[\x00-\x1f\x7f]/.test(value);
    }

    function validIndex(value) {
        return Number.isSafeInteger(value) &&
            value >= 0;
    }

    function validRspamdDMARC(o) {

        if (![
            "pass",
            "reject",
            "quarantine",
            "softfail"
        ].includes(o.result)) {
            return false;
        }


        if (
            o.domain !== null ||
            o.identityType !== null ||
            o.selector !== null ||
            o.alignment.status !== "unknown" ||
            o.alignment.authenticatedDomain !== null
        ) {
            return false;
        }

        const a = o.alignment;

        if (
            a.authenticatedEffectiveDomain !== null ||
            typeof a.privateSuffix !== "boolean"
        ) {
            return false;
        }

        if (a.fromDomain === null) {

            if (
                a.fromEffectiveDomain !== null ||
                a.privateSuffix !== false
            ) {
                return false;
            }

        } else {

            if (
                !validString(a.fromDomain, 253) ||
                !validString(a.fromEffectiveDomain, 253)
            ) {
                return false;
            }

            if (
                a.fromDomain !== a.fromEffectiveDomain &&
                !a.fromDomain.endsWith(
                    "." + a.fromEffectiveDomain
                )
            ) {
                return false;
            }
        }

        if (o.metadataStatus === "invalid") {
            return o.policyDomain === null &&
                o.policy === null &&
                o.policyRelation === "unknown";
        }

        if (o.metadataStatus !== "valid") {
            return false;
        }

        const from = o.alignment.fromDomain;

        if (o.policyRelation !== "unknown") {
            if (!validString(from, 253)) {
                return false;
            }
        }

        if (
            o.policyRelation === "exact" &&
            from !== o.policyDomain
        ) {
            return false;
        }

        if (
            o.policyRelation === "organizational-parent" &&
            (
                !from.endsWith("." + o.policyDomain) ||
                o.alignment.fromEffectiveDomain !== o.policyDomain ||
                o.alignment.privateSuffix !== false
            )
        ) {
            return false;
        }

        if (
            o.policyRelation === "mismatch" &&
            from === o.policyDomain
        ) {
            return false;
        }

        return validString(o.policyDomain, 253) &&
            ["none", "quarantine", "reject"].includes(o.policy) &&
            [
                "exact",
                "organizational-parent",
                "mismatch",
                "unknown"
            ].includes(o.policyRelation);
    }

    function validObservation(o) {

        if (!isObject(o)) {
            return false;
        }

        if (o.source !== AR && o.source !== RSPAMD) {
            return false;
        }

        if (
            o.method !== "spf" &&
            o.method !== "dkim" &&
            o.method !== "dmarc"
        ) {
            return false;
        }

        if (!validString(o.result, 64)) {
            return false;
        }

        if (!validIndex(o.headerIndex)) {
            return false;
        }

        const index = o.source === AR
            ? o.resultIndex
            : o.symbolIndex;

        if (!validIndex(index)) {
            return false;
        }

        if (
            o.domain !== null &&
            !validString(o.domain)
        ) {
            return false;
        }

        if (
            o.selector !== null &&
            !validString(o.selector, 253)
        ) {
            return false;
        }

        if (
            o.identityType !== null &&
            !validString(o.identityType, 64)
        ) {
            return false;
        }

        if (
            !isObject(o.alignment) ||
            ![
                "exact",
                "organizational",
                "mismatch",
                "unknown"
            ].includes(o.alignment.status)
        ) {
            return false;
        }

        if (
            o.source === RSPAMD &&
            o.method === "dmarc"
        ) {
            return validRspamdDMARC(o);
        }

        return true;
    }

    function validSharedSPF(a, b) {

        if (
            a.source !== AR ||
            b.source !== AR ||
            a.method !== "spf" ||
            b.method !== "spf" ||
            a.result !== b.result ||
            a.selector !== null ||
            b.selector !== null ||
            a.nullReversePath !== b.nullReversePath
        ) {
            return false;
        }

        const reverse = a.nullReversePath;

        if (
            reverse !== true &&
            reverse !== false &&
            reverse !== null
        ) {
            return false;
        }

        const mail = a.identityType === "smtp.mailfrom"
            ? a : b;

        const helo = mail === a ? b : a;

        if (
            mail.identityType !== "smtp.mailfrom" ||
            helo.identityType !== "smtp.helo"
        ) {
            return false;
        }

        return reverse === false
            ? mail.domain !== null
            : mail.domain === null;
    }

    function validReferences(observations) {

        const seen = new Map();

        for (const o of observations) {

            const reference =
                o.source + ":" + o.headerIndex + ":" +
                (o.source === AR
                    ? o.resultIndex
                    : o.symbolIndex);

            if (!seen.has(reference)) {
                seen.set(reference, o);
                continue;
            }

            const previous = seen.get(reference);

            if (
                previous === null ||
                !validSharedSPF(previous, o)
            ) {
                return false;
            }

            seen.set(reference, null);
        }

        return true;
    }

    function validTrust(value) {

        return isObject(value) &&
            validString(value.status, 64) &&
            value.trusted === false;
    }

    function key(...values) {
        return JSON.stringify(values);
    }

    function diagnosticKey(code, c) {

        if (c !== null) {

            if (c.source === AR && c.domain !== undefined) {
                return "A\u0000" + code + "\u0000" +
                    c.headerIndex + "\u0000" +
                    (c.domain === null ? "N" : "S" + c.domain);
            }

            if (c.source === RSPAMD &&
                c.policyRelation !== undefined) {
                return "R\u0000" + code + "\u0000" +
                    c.headerIndex + "\u0000" +
                    (c.fromDomain === null ? "N" : "S" + c.fromDomain) +
                    "\u0000" +
                    (c.policyDomain === null ? "N" : "S" + c.policyDomain) +
                    "\u0000" + c.policyRelation;
            }
        }

        return key(code, c);
    }

    function mergeMask(map, id, mask) {

        map.set(
            id,
            (map.get(id) || 0) | mask
        );
    }

    function remember(slots, mask, index) {

        if ((mask & PASS) && slots[PASS] === undefined) {
            slots[PASS] = index;
        }

        if ((mask & NEGATIVE) && slots[NEGATIVE] === undefined) {
            slots[NEGATIVE] = index;
        }

        if ((mask & UNKNOWN) && slots[UNKNOWN] === undefined) {
            slots[UNKNOWN] = index;
        }

        if ((mask & EXACT) && slots[EXACT] === undefined) {
            slots[EXACT] = index;
        }
    }

    function rememberKey(map, id, mask, index) {

        let slots = map.get(id);

        if (!slots) {
            slots = Object.create(null);
            map.set(id, slots);
        }

        remember(slots, mask, index);
    }

    function opposition(mask) {

        return Boolean(
            (mask & PASS) &&
            (mask & NEGATIVE)
        );
    }

    function resultMask(o) {

        if (o.result === "pass") {
            return PASS;
        }

        if (o.result === "fail") {
            return NEGATIVE;
        }

        if (
            o.method === "dmarc" &&
            o.source === RSPAMD &&
            (
                o.result === "reject" ||
                o.result === "quarantine" ||
                o.result === "softfail"
            )
        ) {
            return NEGATIVE;
        }

        return 0;
    }

    function supportMask(o) {

        if (o.result === "pass") {

            if (o.domain === null) {
                return UNKNOWN;
            }

            switch (o.alignment.status) {

                case "exact":
                    return PASS | EXACT;

                case "organizational":
                    return PASS;

                case "mismatch":
                    return NEGATIVE;

                default:
                    return UNKNOWN;
            }
        }

        if (
            o.result === "fail" ||
            o.result === "softfail" ||
            o.result === "neutral" ||
            o.result === "none"
        ) {
            return NEGATIVE;
        }

        return UNKNOWN;
    }

    function spfSupport(o) {

        if (o.source === RSPAMD) {
            return supportMask(o);
        }

        if (o.identityType === "smtp.mailfrom") {

            if (o.nullReversePath === true) {
                return 0;
            }

            if (
                o.nullReversePath !== false ||
                o.domain === null
            ) {
                return UNKNOWN;
            }

            return supportMask(o);
        }

        if (o.identityType === "smtp.helo") {

            if (o.nullReversePath === true) {
                return supportMask(o);
            }

            return 0;
        }

        return UNKNOWN;
    }

    function spfCrossEligible(o) {

        if (o.source === RSPAMD) {
            return true;
        }

        if (o.source !== AR || o.domain === null) {
            return false;
        }

        return (
            o.identityType === "smtp.mailfrom" &&
            o.nullReversePath === false
        ) || (
            o.identityType === "smtp.helo" &&
            o.nullReversePath === true
        );
    }

    function newGroup(source, headerIndex) {

        return {
            source,
            headerIndex,
            spf: 0,
            spfReversePath: 0,
            spfAmbiguityEvidence: null,
            spfReverseEvidence: null,
            dkim: 0,
            dmarc: null,
            dmarcPolicies: null,
            identities: null,
            spfEvidence: null,
            dkimEvidence: null,
            dmarcEvidence: null,
            dmarcPolicyEvidence: null,
            identityEvidence: null
        };
    }

    function evaluate(analysis) {

        const output = {
            status: "invalid",
            complete: false,
            observationCount: 0,
            diagnostics: [],
            truncated: false
        };

        const emitted = new Set();

        function emit(
            code,
            context = null,
            indices = null
        ) {

            const id = diagnosticKey(code, context);

            if (emitted.has(id)) {
                return;
            }

            if (
                output.diagnostics.length >=
                MAX_DIAGNOSTICS
            ) {
                output.truncated = true;
                return;
            }

            emitted.add(id);

            const diagnostic = {
                code,
                category: CATEGORIES[code]
            };

            if (context !== null) {
                diagnostic.context = context;
            }

            if (indices !== null) {

                const evidence = [];
                const seen = new Set();

                for (const index of indices) {

                    if (
                        !validIndex(index) ||
                        index >= observations.length ||
                        seen.has(index)
                    ) {
                        continue;
                    }

                    const o = observations[index];

                    const reference = {
                        observationIndex: index,
                        source: o.source,
                        headerIndex: o.headerIndex
                    };

                    if (o.source === AR) {
                        reference.resultIndex = o.resultIndex;
                    } else {
                        reference.symbolIndex = o.symbolIndex;
                    }

                    evidence.push(reference);
                    seen.add(index);

                    if (evidence.length === 3) {
                        break;
                    }
                }

                diagnostic.evidence = evidence;
            }

            output.diagnostics.push(diagnostic);
        }

        if (
            !isObject(analysis) ||
            !Array.isArray(analysis.observations)
        ) {
            return output;
        }

        const observations = analysis.observations;

        output.observationCount =
            observations.length;

        if (
            observations.length >
            MAX_OBSERVATIONS
        ) {
            output.status = "limit";
            emit("ANALYSIS_LIMIT");
            return output;
        }

        if (
            !isObject(analysis.trust) ||
            !validTrust(
                analysis.trust.authenticationResults
            ) ||
            !validTrust(analysis.trust.rspamd)
        ) {
            return output;
        }

        if (
            ![
                "complete",
                "incomplete",
                "limit"
            ].includes(analysis.status)
        ) {
            return output;
        }

        if (
            analysis.complete !==
            (analysis.status === "complete")
        ) {
            return output;
        }

        if (
            analysis.status === "limit" &&
            observations.length !== 0
        ) {
            return output;
        }

        for (const o of observations) {

            if (!validObservation(o)) {
                return output;
            }
        }

        if (!validReferences(observations)) {
            return output;
        }

        const arTrust =
            analysis.trust.authenticationResults;

        const rspamdTrust =
            analysis.trust.rspamd;

        if (analysis.status === "limit") {

            output.status = "limit";

            emit("ANALYSIS_LIMIT");

        } else if (
            analysis.status === "incomplete"
        ) {

            output.status = "incomplete";

            emit("ANALYSIS_INCOMPLETE");

        } else {

            output.status = observations.length
                ? "evaluated"
                : "insufficient";

            output.complete = true;
        }

        if (
            arTrust.status !== "absent" ||
            rspamdTrust.status !== "absent" ||
            observations.length !== 0
        ) {
            emit("PROVENANCE_UNVERIFIED");
        }

        if (
            arTrust.status === "conflict" ||
            rspamdTrust.status === "conflict"
        ) {
            emit("SOURCE_CONFLICT");
        }

        if (!output.complete) {
            return output;
        }

        if (observations.length === 0) {

            emit("NO_AUTH_OBSERVATIONS");

            return output;
        }

        const groups = new Map();

        const cross = new Map();

        for (
            let observationIndex = 0;
            observationIndex < observations.length;
            observationIndex++
        ) {

            const o = observations[observationIndex];

            const groupKey =
                o.source + ":" + o.headerIndex;

            let group = groups.get(groupKey);

            if (!group) {

                group = newGroup(
                    o.source,
                    o.headerIndex
                );

                groups.set(groupKey, group);
            }

            const mask = resultMask(o);

            let identity = null;

            switch (o.method) {

                case "spf":

                    if (
                        o.source === AR &&
                        o.identityType === "smtp.mailfrom"
                    ) {
                        const reverseBit =
                            o.nullReversePath === false ? 1 :
                            o.nullReversePath === true ? 2 : 0;

                        group.spfReversePath |= reverseBit;

                        if (reverseBit &&
                            group.spfReverseEvidence === null) {
                            group.spfReverseEvidence =
                                Object.create(null);
                        }

                        if (
                            reverseBit &&
                            group.spfReverseEvidence[reverseBit]
                                === undefined
                        ) {
                            group.spfReverseEvidence[reverseBit] =
                                observationIndex;
                        }
                    }

                    const spfMask = spfSupport(o);

                    group.spf |= spfMask;

                    if (group.spfEvidence === null) {
                        group.spfEvidence = Object.create(null);
                    }

                    remember(
                        group.spfEvidence,
                        spfMask,
                        observationIndex
                    );

                    if (
                        o.domain !== null &&
                        o.identityType !== null
                    ) {
                        identity = key(
                            "spf",
                            o.identityType,
                            o.domain
                        );
                    }

                    break;

                case "dkim":

                    const dkimMask = supportMask(o);

                    group.dkim |= dkimMask;

                    if (group.dkimEvidence === null) {
                        group.dkimEvidence = Object.create(null);
                    }

                    remember(
                        group.dkimEvidence,
                        dkimMask,
                        observationIndex
                    );

                    if (
                        o.domain !== null &&
                        o.selector !== null
                    ) {
                        identity = key(
                            "dkim",
                            o.domain,
                            o.selector
                        );
                    }

                    break;

                case "dmarc": {

                    if (o.source === RSPAMD) {

                        const policyContext = {
                            source: o.source,
                            headerIndex: o.headerIndex,
                            fromDomain: o.alignment.fromDomain,
                            policyDomain: o.policyDomain,
                            policyRelation: o.policyRelation
                        };

                        if (
                            o.metadataStatus === "invalid" ||
                            o.policyRelation === "unknown"
                        ) {
                            emit(
                                "DMARC_SUPPORT_INSUFFICIENT",
                                policyContext,
                                [observationIndex]
                            );

                        } else if (
                            o.policyRelation === "mismatch"
                        ) {
                            emit(
                                "DMARC_POLICY_MISMATCH",
                                policyContext,
                                [observationIndex]
                            );

                        } else if (mask !== 0) {

                            const policyKey =
                                o.alignment.fromDomain + "\u0000" +
                                o.policyDomain + "\u0000" +
                                o.policyRelation;

                            if (group.dmarcPolicies === null) {
                                group.dmarcPolicies = new Map();
                                group.dmarcPolicyEvidence = new Map();
                            }

                            mergeMask(
                                group.dmarcPolicies,
                                policyKey,
                                mask
                            );

                            rememberKey(
                                group.dmarcPolicyEvidence,
                                policyKey,
                                mask,
                                observationIndex
                            );
                        }

                        break;
                    }


                    if (
                        o.domain !== null &&
                        (
                            o.alignment.status ===
                                "mismatch" ||
                            o.alignment.status ===
                                "organizational"
                        )
                    ) {

                        emit(
                            "DMARC_FROM_MISMATCH",
                            {
                                source: o.source,
                                headerIndex:
                                    o.headerIndex,
                                domain: o.domain
                            }, [observationIndex]
                        );
                    }

                    if (o.domain !== null) {

                        identity = "dmarc:" + o.domain;

                        if (
                            o.alignment.status ===
                            "exact"
                        ) {
                            if (group.dmarc === null) {
                                group.dmarc = new Map();
                                group.dmarcEvidence = new Map();
                            }

                            mergeMask(
                                group.dmarc,
                                o.domain,
                                mask
                            );

                            rememberKey(
                                group.dmarcEvidence,
                                o.domain,
                                mask,
                                observationIndex
                            );

                        } else if (
                            o.alignment.status === "unknown" &&
                            o.result === "pass"
                        ) {

                            emit(
                                "DMARC_SUPPORT_INSUFFICIENT",
                                {
                                    source: o.source,
                                    headerIndex: o.headerIndex,
                                    domain: o.domain
                                }, [observationIndex]
                            );
                        }

                    } else if (
                        o.result === "pass"
                    ) {

                        emit(
                            "DMARC_SUPPORT_INSUFFICIENT",
                            {
                                source: o.source,
                                headerIndex:
                                    o.headerIndex,
                                domain: null
                            }, [observationIndex]
                        );
                    }

                    break;
                }
            }

            if (identity !== null && mask !== 0) {

                if (group.identities === null) {
                    group.identities = new Map();
                    group.identityEvidence = new Map();
                }

                mergeMask(
                    group.identities,
                    identity,
                    mask
                );

                rememberKey(
                    group.identityEvidence,
                    identity,
                    mask,
                    observationIndex
                );
            }

            let crossKey = null;

            if (o.method === "spf") {

                if (spfCrossEligible(o)) {
                    crossKey = key("spf");
                }

            } else if (o.method === "dmarc") {

                const from = o.alignment.fromDomain;

                const eligible = o.source === AR
                    ? o.domain !== null &&
                      o.domain === from &&
                      o.alignment.status === "exact"
                    : o.metadataStatus === "valid" &&
                      (
                          o.policyRelation === "exact" ||
                          o.policyRelation === "organizational-parent"
                      );

                if (eligible && validString(from, 253)) {
                    crossKey = "dmarc-evaluation:" + from;
                }

            } else if (identity !== null) {

                crossKey = identity;
            }

            if (crossKey !== null && mask !== 0) {

                let entry = cross.get(crossKey);

                if (!entry) {

                    entry = {
                        method: o.method,
                        spfIdentity: null,
                        spfIdentityAmbiguous: false,
                        ar: 0,
                        rspamd: 0,
                        arEvidence: Object.create(null),
                        rspamdEvidence: Object.create(null)
                    };

                    cross.set(crossKey, entry);
                }

                if (o.source === AR) {

                    if (
                        o.method === "spf" &&
                        !entry.spfIdentityAmbiguous
                    ) {
                        const current = key(
                            o.identityType,
                            o.domain
                        );

                        if (entry.spfIdentity === null) {
                            entry.spfIdentity = current;
                        } else if (
                            entry.spfIdentity !== current
                        ) {
                            entry.spfIdentityAmbiguous = true;
                        }
                    }

                    entry.ar |= mask;

                    remember(
                        entry.arEvidence,
                        mask,
                        observationIndex
                    );

                } else {
                    entry.rspamd |= mask;

                    remember(
                        entry.rspamdEvidence,
                        mask,
                        observationIndex
                    );
                }
            }
        }

        for (const group of groups.values()) {

            if (output.truncated) {
                break;
            }


            const context = {
                source: group.source,
                headerIndex: group.headerIndex
            };

            for (
                const [identity, mask]
                of (group.identities ?? [])
            ) {

                if (!opposition(mask)) {
                    continue;
                }

                const parts = identity.startsWith("dmarc:")
                    ? ["dmarc", identity.slice(6)]
                    : JSON.parse(identity);

                const code = {

                    spf:
                        "SPF_CONFLICTING_RESULTS",

                    dkim:
                        "DKIM_MIXED_RESULTS",

                    dmarc:
                        "DMARC_CONFLICTING_RESULTS"

                }[parts[0]];

                emit(
                    code,
                    {
                        ...context,
                        identity: parts
                    },
                    [
                        group.identityEvidence.get(identity)[PASS],
                        group.identityEvidence.get(identity)[NEGATIVE]
                    ]
                );
            }

            if (
                group.spfReversePath === 3 ||
                opposition(group.spf)
            ) {
                group.spfAmbiguityEvidence =
                    group.spfReversePath === 3
                        ? [
                            group.spfReverseEvidence?.[1],
                            group.spfReverseEvidence?.[2]
                        ]
                        : [
                            group.spfEvidence?.[PASS],
                            group.spfEvidence?.[NEGATIVE]
                        ];

                const witness =
                    group.spfEvidence?.[UNKNOWN] ??
                    group.spfEvidence?.[NEGATIVE] ??
                    group.spfEvidence?.[PASS] ??
                    group.spfReverseEvidence?.[1] ??
                    group.spfReverseEvidence?.[2];

                group.spf = UNKNOWN;
                group.spfEvidence = Object.create(null);

                if (witness !== undefined) {
                    remember(
                        group.spfEvidence,
                        UNKNOWN,
                        witness
                    );
                }
            }

            const combined =
                group.spf | group.dkim;

            function evaluateDMARCSupport(
                mask, dmarcRefs, dmarcContext
            ) {

                if (
                    (mask & PASS) &&
                    !(combined & PASS)
                ) {

                    const spfNegative =
                        Boolean(
                            group.spf & NEGATIVE
                        ) &&
                        !(group.spf & UNKNOWN);

                    const dkimNegative =
                        Boolean(
                            group.dkim & NEGATIVE
                        ) &&
                        !(group.dkim & UNKNOWN);

                    if (
                        spfNegative &&
                        dkimNegative
                    ) {

                        emit(
                            "DMARC_PASS_WITHOUT_ALIGNED_PASS",
                            dmarcContext,
                            [
                                dmarcRefs[PASS],
                                group.spfEvidence?.[NEGATIVE],
                                group.dkimEvidence?.[NEGATIVE]
                            ]
                        );

                    } else {

                        emit(
                            "DMARC_SUPPORT_INSUFFICIENT",
                            dmarcContext,
                            [
                                dmarcRefs[PASS],
                                ...(group.spfAmbiguityEvidence ?? [
                                    group.spfEvidence?.[UNKNOWN] ??
                                        group.spfEvidence?.[NEGATIVE],
                                    group.dkimEvidence?.[UNKNOWN] ??
                                        group.dkimEvidence?.[NEGATIVE]
                                ])
                            ]
                        );
                    }
                }

                if (
                    (mask & NEGATIVE) &&
                    (combined & EXACT)
                ) {

                    emit(
                        "DMARC_FAIL_WITH_EXACT_PASS",
                        dmarcContext,
                        [
                            dmarcRefs[NEGATIVE],
                            group.spfEvidence?.[EXACT],
                            group.dkimEvidence?.[EXACT]
                        ]
                    );
                }
            }

            for (const [domain, mask] of (group.dmarc ?? [])) {

                evaluateDMARCSupport(
                    mask,
                    group.dmarcEvidence.get(domain),
                    { ...context, domain }
                );
            }

            for (
                const [policyKey, mask]
                of (group.dmarcPolicies ?? [])
            ) {
                const [
                    fromDomain,
                    policyDomain,
                    policyRelation
                ] = policyKey.split("\u0000");

                const policyContext = {
                    ...context,
                    fromDomain,
                    policyDomain,
                    policyRelation
                };

                const refs =
                    group.dmarcPolicyEvidence.get(policyKey);

                if (opposition(mask)) {
                    emit(
                        "DMARC_CONFLICTING_RESULTS",
                        policyContext,
                        [refs[PASS], refs[NEGATIVE]]
                    );
                }

                evaluateDMARCSupport(
                    mask,
                    refs,
                    policyContext
                );
            }
        }

        for (const [identity, entry] of cross) {

            if (output.truncated) {
                break;
            }


            if (
                entry.method === "spf" &&
                (
                    entry.spfIdentityAmbiguous ||
                    opposition(entry.ar) ||
                    opposition(entry.rspamd)
                )
            ) {
                continue;
            }

            if (
                entry.method === "dmarc" &&
                (
                    opposition(entry.ar) ||
                    opposition(entry.rspamd)
                )
            ) {
                continue;
            }

            const divergent = Boolean(

                (
                    (entry.ar & PASS) &&
                    (entry.rspamd & NEGATIVE)
                ) ||

                (
                    (entry.ar & NEGATIVE) &&
                    (entry.rspamd & PASS)
                )
            );

            if (!divergent) {
                continue;
            }

            const code = {

                spf:
                    "CROSS_SOURCE_SPF_DIVERGENCE",

                dkim:
                    "CROSS_SOURCE_DKIM_DIVERGENCE",

                dmarc:
                    "CROSS_SOURCE_DMARC_DIVERGENCE"

            }[entry.method];

            emit(
                code,
                entry.method === "dmarc"
                    ? {
                        evaluationDomain: identity.slice("dmarc-evaluation:".length)
                    }
                    : {
                        identity: JSON.parse(identity)
                    },
                (entry.ar & PASS) &&
                (entry.rspamd & NEGATIVE)
                    ? [
                        entry.arEvidence[PASS],
                        entry.rspamdEvidence[NEGATIVE]
                    ]
                    : [
                        entry.arEvidence[NEGATIVE],
                        entry.rspamdEvidence[PASS]
                    ]
            );
        }

        if (output.truncated) {
            output.complete = false;
        }

        return output;
    }

    return Object.freeze({
        MAX_OBSERVATIONS,
        MAX_DIAGNOSTICS,
        evaluate
    });

})();

if (
    typeof module !== "undefined" &&
    module.exports
) {
    module.exports = MailAuthContradictions;
}
