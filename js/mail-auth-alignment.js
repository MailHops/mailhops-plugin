"use strict";

const MailAuthAlignment = (() => {

    const MAX_DOMAIN_INPUT_LENGTH = 1024;

    function resolve(value, psl) {

        if (typeof value !== "string" ||
            !value.trim() ||
            value.length > MAX_DOMAIN_INPUT_LENGTH)
            return null;

        // Reject control characters before normalization.
        if (/[\x00-\x1f\x7f]/.test(value))
            return null;

        if (!psl ||
            typeof psl.analyze !== "function")
            return null;

        try {

            const result = psl.analyze(value);

            if (!result ||
                result.knownSuffix !== true ||
                typeof result.hostname !== "string" ||
                !result.hostname ||
                typeof result.effectiveDomain !== "string" ||
                !result.effectiveDomain)
                return null;

            return {
                domain: result.hostname,
                effectiveDomain: result.effectiveDomain,
                privateSuffix: result.privateSuffix === true
            };

        } catch {

            return null;
        }
    }

    function compare(from, authenticated, psl) {

        const left = resolve(from, psl);

        const right = resolve(authenticated, psl);

        const result = {
            status: "unknown",

            fromDomain:
                left?.domain ?? null,

            authenticatedDomain:
                right?.domain ?? null,

            fromEffectiveDomain:
                left?.effectiveDomain ?? null,

            authenticatedEffectiveDomain:
                right?.effectiveDomain ?? null,

            privateSuffix:
                left?.privateSuffix === true ||
                right?.privateSuffix === true
        };

        if (!left || !right)
            return result;

        if (left.domain === right.domain) {

            result.status = "exact";

        } else if (
            left.effectiveDomain ===
            right.effectiveDomain
        ) {

            result.status = "organizational";

        } else {

            result.status = "mismatch";
        }

        return result;
    }

    function comparePolicy(from, policy, psl) {

        const left = resolve(from, psl);
        const right = resolve(policy, psl);

        if (!left || !right)
            return "unknown";

        if (left.domain === right.domain)
            return "exact";

        if (left.privateSuffix &&
            left.domain.endsWith("." + right.domain) &&
            left.effectiveDomain !== right.effectiveDomain)
            return "unknown";

        if (left.effectiveDomain === right.effectiveDomain &&
            right.domain === left.effectiveDomain &&
            left.domain.endsWith("." + right.domain)) {

            if (left.privateSuffix || right.privateSuffix)
                return "unknown";

            return "organizational-parent";
        }

        return "mismatch";
    }

    return {
        compare,
        comparePolicy,
        MAX_DOMAIN_INPUT_LENGTH
    };

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailAuthAlignment;
}
