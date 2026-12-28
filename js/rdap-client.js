"use strict";

const RDAPClient = (() => {

    const parser = typeof module !== "undefined" &&
                   module.exports
        ? require("./rdap.js") : RDAP;

    const REGISTRIES = Object.freeze({
        com: "https://rdap.verisign.com/com/v1/domain/",
        fr:  "https://rdap.nic.fr/domain/",
        app: "https://pubapi.registry.google/rdap/domain/"
    });

    const REGISTRARS = Object.freeze({
        "rdap.cscglobal.com":
            "/dbs/rdap-api/v1/domain/",
        "rdap.markmonitor.com":
            "/rdap/domain/",
        "rdap.comlaude.com":
            "/rdap/domain/",
        "rdap.dynadot.com":
            "/domain/",
        "rdap.gandi.net":
            "/domain/",
        "opensrs.rdap.tucows.com":
            "/domain/"
    });

    class RDAPError extends Error {
        constructor(code, message, status = null) {
            super(message);
            this.name = "RDAPError";
            this.code = code;
            this.status = status;
        }
    }

    function registryURL(domain, bootstrap = null) {

        if (bootstrap) {

            const resolved = bootstrap.resolve(domain);

            if (!resolved || !resolved.urls.length)
                throw new RDAPError(
                    "UNSUPPORTED_TLD",
                    "No HTTPS RDAP service for " + domain
                );

            return resolved.urls[0];
        }

        const tld = domain.split(".").pop();

        if (!Object.hasOwn(REGISTRIES, tld))
            throw new RDAPError(
                "UNSUPPORTED_TLD",
                "Unsupported TLD: " + tld
            );

        return REGISTRIES[tld] +
               encodeURIComponent(domain);
    }

    function allowedRegistrarURL(value, domain) {
        try {
            const url = new URL(value);

            if (url.protocol !== "https:" ||
                url.username || url.password ||
                url.port || url.search || url.hash)
                return false;

            if (!Object.hasOwn(REGISTRARS, url.hostname))
                return false;

            const prefix = REGISTRARS[url.hostname];

            if (!url.pathname.startsWith(prefix))
                return false;

            const name = decodeURIComponent(
                url.pathname.slice(prefix.length)
            );

            return name.toLowerCase() === domain;

        } catch {
            return false;
        }
    }

    async function request(url, options = {}) {
        const fetchFn = options.fetchFn || fetch;
        const timeout = options.timeout ?? 15000;

        let response;
        let body;

        const controller = new AbortController();

        const timer = setTimeout(
            () => controller.abort(), timeout
        );

        try {
            response = await fetchFn(url, {
                method: "GET",
                headers: {
                    Accept: "application/rdap+json, application/json"
                },
                credentials: "omit",
                redirect: "error",
                referrerPolicy: "no-referrer",
                cache: "no-store",
                signal: controller.signal
            });

            if (response.status !== 200) {
                const status = response.status;

                let code = "HTTP_ERROR";

                if (status === 404)
                    code = "NOT_FOUND";
                else if (status === 429)
                    code = "RATE_LIMIT";
                else if (status === 403)
                    code = "FORBIDDEN";
                else if (status >= 500)
                    code = "SERVER_ERROR";

                throw new RDAPError(
                    code, "HTTP " + status, status
                );
            }

            body = await response.text();

        } catch (e) {
            if (e instanceof RDAPError)
                throw e;

            if (controller.signal.aborted)
                throw new RDAPError(
                    "TIMEOUT", "RDAP request timed out"
                );

            throw new RDAPError(
                "NETWORK_ERROR", e.message
            );

        } finally {
            clearTimeout(timer);
        }

        if (body.length > 2000000)
            throw new RDAPError(
                "RESPONSE_TOO_LARGE",
                "RDAP response too large"
            );

        try {
            return JSON.parse(body);
        } catch {
            throw new RDAPError(
                "INVALID_JSON", "Invalid RDAP JSON"
            );
        }
    }

    async function query(url, domain, options) {
        const data = await request(url, options);

        let parsed;

        try {
            parsed = parser.parse(data);
        } catch (e) {
            throw new RDAPError(
                "INVALID_RDAP", e.message
            );
        }

        if (parsed.domain !== domain)
            throw new RDAPError(
                "DOMAIN_MISMATCH",
                "Unexpected RDAP domain"
            );

        return parsed;
    }

    async function lookup(value, options = {}) {

        const domain = parser.normalizeDomain(value);

        if (!domain)
            throw new RDAPError(
                "INVALID_DOMAIN", "Invalid domain"
            );

        // Temporary restriction:
        // only registered domains under com, fr, app.
        // Subdomain resolution will be added separately.

        if (!options.bootstrap && domain.split(".").length !== 2)
            throw new RDAPError(
                "DOMAIN_RESOLUTION_REQUIRED",
                "Registered domain required"
            );

        const registry = await query(
            registryURL(domain, options.bootstrap), domain, options
        );

        const result = {
            domain,
            registryStatus: "ok",
            registrarStatus: "not_required",
            registrarError: null,
            complete: true,
            info: registry
        };

        if (registry.owner.status === "identified")
            return result;

        if (!registry.registrarURL) {
            if (registry.owner.status === "unknown") {
                result.registrarStatus = "no_referral";
                result.complete = false;
            }

            return result;
        }

        if (!allowedRegistrarURL(
            registry.registrarURL, domain
        )) {
            result.registrarStatus = "blocked";
            result.complete = false;
            return result;
        }

        try {
            const registrar = await query(
                registry.registrarURL, domain, options
            );

            result.info = parser.merge(
                registry, registrar
            );

            result.registrarStatus = "ok";

            if (result.info.owner.status === "unknown")
                result.complete = false;

        } catch (e) {
            result.registrarStatus = "error";
            result.registrarError = e.code || "UNKNOWN";
            result.complete = false;
        }

        return result;
    }

    return {
        RDAPError,
        registryURL,
        allowedRegistrarURL,
        request,
        lookup
    };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAPClient;
