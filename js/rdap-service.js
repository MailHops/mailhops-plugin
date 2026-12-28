"use strict";

const RDAPService = (() => {

    const node = typeof module !== "undefined" &&
                 module.exports;

    const parser = node
        ? require("./rdap.js") : RDAP;

    const client = node
        ? require("./rdap-client.js") : RDAPClient;

    const cacheModule = node
        ? require("./rdap-cache.js") : RDAPCache;

    const domainModule = node
        ? require("./rdap-domain.js") : RDAPDomain;

    const bootstrapModule = node
        ? require("./rdap-bootstrap.js") : RDAPBootstrap;

    const DAY = 86400000;

    const LEVELS = [
        "gray", "green", "yellow", "orange", "red"
    ];

    function raise(risk, level, reason) {

        if (LEVELS.indexOf(level) >
            LEVELS.indexOf(risk.level))
            risk.level = level;

        if (!risk.reasons.includes(reason))
            risk.reasons.push(reason);
    }

    class Service {

        constructor(options) {

            this.psl = new domainModule.PublicSuffixList(
                options.pslText
            );

            this.bootstrap = new bootstrapModule.Bootstrap(
                options.ianaData
            );

            this.clock = options.clock || Date.now;

            this.cache = new cacheModule.Cache(
                options.storage ||
                    new cacheModule.MemoryStorage(),
                { clock: this.clock }
            );

            this.networkOptions = {
                ...options.networkOptions,
                bootstrap: this.bootstrap
            };

            this.lookupFn = options.lookupFn ||
                (domain => client.lookup(
                    domain, this.networkOptions
                ));
        }

        async analyze(hostname) {

            return this.inspect(hostname, false);
        }

        async peek(hostname) {

            return this.inspect(hostname, true);
        }

        async inspect(hostname, cacheOnly) {

            const resolution = this.psl.analyze(hostname);

            if (!resolution ||
                !resolution.rdapDomain ||
                !resolution.knownSuffix) {

                return {
                    hostname,
                    status: "unresolved",
                    resolution,
                    risk: {
                        level: "gray",
                        reasons: ["DOMAIN_UNRESOLVED"]
                    }
                };
            }

            let entry;

            if (cacheOnly) {

                entry = await this.cache.get(
                    resolution.rdapDomain
                );

                if (!entry)
                    return {
                        hostname: resolution.hostname,
                        resolution,
                        status: "pending",
                        source: "cache",
                        risk: {
                            level: "gray",
                            reasons: ["CACHE_MISS"]
                        }
                    };

                entry = {
                    ...entry,
                    source: "cache"
                };

            } else {

                entry = await this.cache.lookup(
                    resolution.rdapDomain,
                    this.lookupFn
                );
            }

            const stale =
                this.clock() >= entry.expiresAt;

            if (entry.error) {

                const notFound =
                    entry.error.code === "NOT_FOUND";

                return {
                    hostname: resolution.hostname,
                    resolution,
                    status: "error",
                    source: entry.source,
                    stale,
                    expiresAt: entry.expiresAt,
                    error: entry.error,
                    lastKnown: entry.lastComplete?.info || null,
                    lastChecked: entry.lastChecked,
                    risk: {
                        level: notFound ? "red" : "gray",
                        reasons: [entry.error.code]
                    }
                };
            }

            const info = entry.result.info;

            const risk = parser.assess(
                info, this.clock()
            );

            if (!entry.result.complete) {

                if (info.owner.status === "unknown") {

                    risk.reasons = risk.reasons.filter(
                        reason =>
                            reason !== "OWNER_NOT_IDENTIFIED"
                    );

                    risk.level = "green";

                    if (risk.ageDays === null)
                        raise(risk, "red", "CREATION_UNKNOWN");
                    else if (risk.ageDays < 30)
                        raise(risk, "red", "DOMAIN_UNDER_30_DAYS");
                    else if (risk.ageDays < 90)
                        raise(risk, "orange", "DOMAIN_UNDER_90_DAYS");
                    else if (risk.ageDays < 365)
                        raise(risk, "yellow", "DOMAIN_UNDER_ONE_YEAR");

                    if (risk.reasons.includes("RECENT_CHANGE"))
                        raise(risk, "yellow", "RECENT_CHANGE");

                    if (risk.reasons.includes("RECENT_TRANSFER"))
                        raise(risk, "orange", "RECENT_TRANSFER");

                    if (risk.reasons.includes(
                        "REGISTRATION_GRACE_PERIOD"
                    ))
                        raise(risk, "red",
                            "REGISTRATION_GRACE_PERIOD");
                }

                raise(risk, "orange", "LOOKUP_INCOMPLETE");
            }

            if (resolution.privateSuffix)
                raise(
                    risk, "orange",
                    "SHARED_HOSTING_DOMAIN"
                );

            const recentHistory = entry.history.filter(
                change =>
                    this.clock() - change.observedAt <
                    30 * DAY
            );

            for (const change of recentHistory) {

                raise(
                    risk,
                    change.level,
                    "OBSERVED_" +
                    change.field.toUpperCase() +
                    "_CHANGE"
                );
            }

            return {
                hostname: resolution.hostname,
                resolution,
                status: entry.result.complete
                    ? "ok" : "incomplete",
                source: entry.source,
                stale,
                info,
                risk,
                firstSeen: entry.firstSeen,
                lastChecked: entry.lastChecked,
                expiresAt: entry.expiresAt,
                history: entry.history
            };
        }
    }

    return { Service };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAPService;
