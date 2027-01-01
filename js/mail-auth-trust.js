"use strict";

const MailAuthTrust = (() => {

    const A =
        typeof module !== "undefined" &&
        module.exports
            ? require("./mail-auth.js")
            : MailAuth;

    const R =
        typeof module !== "undefined" &&
        module.exports
            ? require("./mail-rspamd.js")
            : MailRspamd;

    const MAX_CONFIG_IDENTIFIERS = 64;
    const MAX_IDENTIFIER_LENGTH = 253;

    function own(object, key) {

        if (!object ||
            typeof object !== "object" ||
            !Object.hasOwn(object, key))
            return undefined;

        return object[key];
    }

    function normalizeIdentifier(value) {

        if (typeof value !== "string" ||
            value.length === 0 ||
            value.length > MAX_IDENTIFIER_LENGTH)
            return null;

        if (!/^[a-z0-9][a-z0-9._-]{0,252}$/i
                .test(value))
            return null;

        return value.toLowerCase();
    }

    function configuredIdentifiers(
        configuration,
        key
    ) {

        const values = own(configuration, key);
        const identifiers = new Set();

        if (!Array.isArray(values) ||
            values.length > MAX_CONFIG_IDENTIFIERS)
            return identifiers;

        for (const value of values) {

            const identifier =
                normalizeIdentifier(value);

            if (identifier !== null)
                identifiers.add(identifier);
        }

        return identifiers;
    }

    function result(status, ...reasons) {

        return {
            status,
            trusted: false,
            reasons
        };
    }

    function inspectReport(report) {

        if (report.status === "absent")
            return result(
                "absent",
                "HEADER_ABSENT"
            );

        if (report.status === "limit")
            return result(
                "unverified",
                "HEADER_LIMIT"
            );

        if (report.total > 1)
            return result(
                "conflict",
                "MULTIPLE_RESULT_HEADERS"
            );

        if (report.status !== "ok" ||
            report.entries.length !== 1 ||
            !report.entries[0].parsed)
            return result(
                "unverified",
                "INVALID_RESULT_HEADER"
            );

        return null;
    }

    function evaluateAuthenticationResults(
        configuration,
        report
    ) {

        const early = inspectReport(report);

        if (early)
            return early;

        const identifiers =
            configuredIdentifiers(
                configuration,
                "authservIds"
            );

        if (identifiers.size === 0)
            return result(
                "unconfigured",
                "AUTHSERV_NOT_CONFIGURED"
            );

        const parsed =
            report.entries[0].parsed;

        const identifier =
            normalizeIdentifier(
                parsed.authservId
            );

        if (identifier === null)
            return result(
                "unverified",
                "AUTHSERV_INVALID"
            );

        if (!identifiers.has(identifier))
            return result(
                "unverified",
                "AUTHSERV_UNKNOWN"
            );

        if (parsed.version !== 1)
            return result(
                "unverified",
                "AUTHSERV_RECOGNIZED",
                "AUTH_VERSION_UNSUPPORTED"
            );

        return result(
            "unverified",
            "AUTHSERV_RECOGNIZED",
            "PROVENANCE_NOT_QUALIFIED"
        );
    }

    function evaluateRspamd(
        headers,
        configuration,
        report
    ) {

        const early = inspectReport(report);

        if (early)
            return early;

        const servers =
            own(headers, "x-rspamd-server");

        if (Array.isArray(servers) &&
            servers.length > 1)
            return result(
                "conflict",
                "MULTIPLE_RSPAMD_SERVERS"
            );

        const identifiers =
            configuredIdentifiers(
                configuration,
                "rspamdServers"
            );

        if (identifiers.size === 0)
            return result(
                "unconfigured",
                "RSPAMD_NOT_CONFIGURED"
            );

        if (servers === undefined ||
            (Array.isArray(servers) &&
             servers.length === 0))
            return result(
                "unverified",
                "RSPAMD_SERVER_ABSENT"
            );

        if (!Array.isArray(servers))
            return result(
                "unverified",
                "RSPAMD_SERVER_INVALID"
            );

        const identifier =
            normalizeIdentifier(servers[0]);

        if (identifier === null)
            return result(
                "unverified",
                "RSPAMD_SERVER_INVALID"
            );

        if (!identifiers.has(identifier))
            return result(
                "unverified",
                "RSPAMD_SERVER_UNKNOWN"
            );

        return result(
            "unverified",
            "RSPAMD_SERVER_RECOGNIZED",
            "PROVENANCE_NOT_QUALIFIED"
        );
    }

    /*
     * Parse both reports internally.
     * Callers cannot supply pre-parsed reports.
     */
    function inspect(headers, configuration) {

        const authenticationReport =
            A.inspectHeaders(headers);

        const rspamdReport =
            R.inspectHeaders(headers);

        const trust = {
            authenticationResults:
                evaluateAuthenticationResults(
                    configuration,
                    authenticationReport
                ),

            rspamd:
                evaluateRspamd(
                    headers,
                    configuration,
                    rspamdReport
                )
        };

        return {
            authenticationReport,
            rspamdReport,
            trust
        };
    }

    /*
     * Preserve the original public API.
     */
    function evaluate(headers, configuration) {

        return inspect(
            headers,
            configuration
        ).trust;
    }

    return {
        evaluate,
        inspect,
        MAX_CONFIG_IDENTIFIERS,
        MAX_IDENTIFIER_LENGTH
    };

})();

if (
    typeof module !== "undefined" &&
    module.exports
) {
    module.exports = MailAuthTrust;
}
