"use strict";

const RDAPBootstrap = (() => {

    const parser = typeof module !== "undefined" &&
                   module.exports
        ? require("./rdap.js") : RDAP;

    function normalizeSuffix(value) {

        if (typeof value !== "string")
            return null;

        const domain = parser.normalizeDomain(
            "example." + value
        );

        return domain
            ? domain.slice("example.".length)
            : null;
    }

    function normalizeBase(value) {

        if (typeof value !== "string")
            return null;

        try {
            const url = new URL(value);

            if (url.protocol !== "https:" ||
                url.username || url.password ||
                url.port || url.search || url.hash)
                return null;

            if (!parser.normalizeDomain(url.hostname))
                return null;

            if (!url.pathname.endsWith("/"))
                url.pathname += "/";

            return url.href;

        } catch {
            return null;
        }
    }

    class Bootstrap {

        constructor(data) {

            if (!data ||
                data.version !== "1.0" ||
                !Array.isArray(data.services))
                throw new Error("Invalid IANA bootstrap");

            this.version = data.version;
            this.publication = data.publication || null;
            this.services = new Map();

            for (const service of data.services) {

                if (!Array.isArray(service) ||
                    service.length !== 2 ||
                    !Array.isArray(service[0]) ||
                    !Array.isArray(service[1]))
                    throw new Error("Invalid IANA service");

                const urls = [...new Set(
                    service[1]
                        .map(normalizeBase)
                        .filter(Boolean)
                )];

                if (!urls.length)
                    continue;

                for (const value of service[0]) {

                    const suffix = normalizeSuffix(value);

                    if (!suffix)
                        continue;

                    const previous =
                        this.services.get(suffix) || [];

                    this.services.set(
                        suffix,
                        [...new Set([...previous, ...urls])]
                    );
                }
            }

            if (!this.services.size)
                throw new Error("Empty IANA bootstrap");
        }

        resolve(value) {

            const domain = parser.normalizeDomain(value);

            if (!domain)
                return null;

            const labels = domain.split(".");

            for (let i = 1; i < labels.length; i++) {

                const suffix = labels.slice(i).join(".");

                const bases = this.services.get(suffix);

                if (!bases)
                    continue;

                return {
                    domain,
                    suffix,
                    bases: [...bases],
                    urls: bases.map(base =>
                        base + "domain/" +
                        encodeURIComponent(domain)
                    )
                };
            }

            return null;
        }

        statistics() {

            const bases = new Set();

            for (const urls of this.services.values())
                for (const url of urls)
                    bases.add(url);

            return {
                version: this.version,
                publication: this.publication,
                suffixes: this.services.size,
                endpoints: bases.size
            };
        }
    }

    return {
        Bootstrap,
        normalizeSuffix,
        normalizeBase
    };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAPBootstrap;
