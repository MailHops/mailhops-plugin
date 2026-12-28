"use strict";

const RDAP = (() => {

    const DAY_MS = 86400000;

    function normalizeDomain(value) {
        if (typeof value !== "string")
            return null;

        const domain = value.trim()
            .toLowerCase().replace(/\.$/, "");

        if (!domain || /[\s\/\\:@?#%]/u.test(domain))
            return null;

        try {
            const host = new URL("https://" + domain).hostname;

            if (host.length > 253 || !host.includes("."))
                return null;

            if (/^\d+\.\d+\.\d+\.\d+$/.test(host))
                return null;

            if (!host.split(".").every(label =>
                /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
                return null;

            return host;
        } catch {
            return null;
        }
    }

    function getEvent(data, action) {
        const events = Array.isArray(data?.events)
            ? data.events : [];

        const dates = events
            .filter(e => e?.eventAction === action)
            .map(e => Date.parse(e.eventDate))
            .filter(Number.isFinite);

        if (!dates.length)
            return null;

        const date = action === "registration"
            ? Math.min(...dates)
            : Math.max(...dates);

        return new Date(date).toISOString();
    }

    function getEntities(data, role) {
        return (Array.isArray(data?.entities)
            ? data.entities : [])
            .filter(e => Array.isArray(e?.roles) &&
                         e.roles.includes(role));
    }

    function getVcard(entity, field) {
        const entries = entity?.vcardArray?.[1];

        if (!Array.isArray(entries))
            return null;

        const entry = entries.find(e =>
            Array.isArray(e) && e[0] === field);

        if (!entry)
            return null;

        const value = Array.isArray(entry[3])
            ? entry[3].join(" ")
            : entry[3];

        return typeof value === "string"
            ? value.trim() || null
            : null;
    }

    function isHidden(value) {
        if (typeof value !== "string" || !value.trim())
            return true;

        const normalized = value.normalize("NFC")
            .trim()
            .replace(/\s+/gu, " ")
            .toLowerCase();

        if (normalized === "anonymous" ||
            normalized === "ano nymous")
            return true;

        return /^(redacted\b|not disclosed\b|data protected\b|withheld\b|not available$|n\/a$|unknown$)/i
            .test(normalized);
    }

    function isPrivacyService(value) {
        if (!value)
            return false;

        return /privacy service|super privacy|domains by proxy|contact privacy|whois privacy|identity protect|privacy protection|withheld for privacy|private registration/i
            .test(value);
    }

    function normalizeOwner(owner) {

        if (!owner || typeof owner !== "object")
            return {
                name: null,
                status: "unknown",
                privacyService: null
            };

        if (owner.status === "identified") {

            if (isPrivacyService(owner.name))
                return {
                    name: null,
                    status: "privacy",
                    privacyService: owner.name
                };

            if (isHidden(owner.name))
                return {
                    name: null,
                    status: "hidden",
                    privacyService: null
                };

            return { ...owner };
        }

        return {
            ...owner,
            name: null
        };
    }

    function getOwner(data) {
        const entities = getEntities(data, "registrant");

        let privacy = null;

        for (const entity of entities) {
            const org = getVcard(entity, "org");
            const fn = getVcard(entity, "fn");

            if (isPrivacyService(org) ||
                isPrivacyService(fn)) {

                privacy = org || fn;
                continue;
            }

            for (const value of [org, fn]) {
                if (!isHidden(value)) {
                    return {
                        name: value,
                        status: "identified",
                        privacyService: null
                    };
                }
            }
        }

        if (privacy) {
            return {
                name: null,
                status: "privacy",
                privacyService: privacy
            };
        }

        const redacted = Array.isArray(data?.redacted)
            ? data.redacted : [];

        const explicit = redacted.some(r =>
            /^registrant (name|organization)$/i.test(
                r?.name?.type ||
                r?.name?.description || ""
            )
        );

        return {
            name: null,
            status: entities.length || explicit
                ? "hidden" : "unknown",
            privacyService: null
        };
    }

    function getRegistrar(data) {
        const entity = getEntities(data, "registrar")[0];

        return getVcard(entity, "org") ||
               getVcard(entity, "fn");
    }

    function getCountry(data) {
        const entity = getEntities(data, "registrant")[0];
        const entries = entity?.vcardArray?.[1];

        if (!Array.isArray(entries))
            return null;

        const adr = entries.find(e =>
            Array.isArray(e) && e[0] === "adr");

        return adr?.[1]?.cc || null;
    }

    function getNameservers(data) {
        const servers = Array.isArray(data?.nameservers)
            ? data.nameservers : [];

        return [...new Set(servers
            .map(n => normalizeDomain(n?.ldhName))
            .filter(Boolean))].sort();
    }

    function getRegistrarURL(data) {
        const links = Array.isArray(data?.links)
            ? data.links : [];

        for (const link of links) {
            if (link?.rel !== "related" ||
                link?.type !== "application/rdap+json")
                continue;

            try {
                const url = new URL(link.href);

                if (url.protocol === "https:" &&
                    !url.username && !url.password &&
                    !url.port)
                    return url.href;
            } catch {
                continue;
            }
        }

        return null;
    }

    function parse(data) {
        if (!data || data.objectClassName !== "domain")
            throw new Error("Invalid RDAP domain response");

        const domain = normalizeDomain(data.ldhName);

        if (!domain)
            throw new Error("Invalid RDAP domain name");

        return {
            domain,
            created: getEvent(data, "registration"),
            changed: getEvent(data, "last changed"),
            transferred: getEvent(data, "transfer"),
            expires: getEvent(data, "expiration"),
            registrar: getRegistrar(data),
            registrarURL: getRegistrarURL(data),
            owner: getOwner(data),
            country: getCountry(data),
            nameservers: getNameservers(data),
            statuses: Array.isArray(data.status)
                ? data.status.filter(s => typeof s === "string")
                : []
        };
    }

    function merge(registry, registrar = null) {
        if (!registrar)
            return { ...registry };

        if (registry.domain !== registrar.domain)
            throw new Error("RDAP domain mismatch");

        const ownerFromRegistrar =
            registrar.owner.status !== "unknown";

        return {
            ...registry,

            created: registry.created ||
                     registrar.created,

            changed: [registry.changed, registrar.changed]
                .filter(Boolean).sort().pop() || null,

            transferred: [
                registry.transferred,
                registrar.transferred
            ].filter(Boolean).sort().pop() || null,

            expires: registry.expires ||
                     registrar.expires,

            registrar: registry.registrar ||
                       registrar.registrar,

            owner: ownerFromRegistrar
                ? registrar.owner : registry.owner,

            country: ownerFromRegistrar
                ? registrar.country : registry.country,

            nameservers: registry.nameservers.length
                ? registry.nameservers
                : registrar.nameservers,

            statuses: [...new Set([
                ...registry.statuses,
                ...registrar.statuses
            ])]
        };
    }

    function ageDays(date, now = Date.now()) {
        if (!date)
            return null;

        const timestamp = Date.parse(date);

        if (!Number.isFinite(timestamp) || timestamp > now)
            return null;

        return Math.floor((now - timestamp) / DAY_MS);
    }

    function assess(info, now = Date.now()) {
        const age = ageDays(info.created, now);
        const changeAge = ageDays(info.changed, now);
        const transferAge = ageDays(info.transferred, now);

        const reasons = [];

        let level = "green";

        function raise(color, reason) {
            const levels = ["green", "yellow", "orange", "red"];

            if (levels.indexOf(color) > levels.indexOf(level))
                level = color;

            reasons.push(reason);
        }

        if (normalizeOwner(info.owner).status !== "identified")
            raise("red", "OWNER_NOT_IDENTIFIED");

        if (age === null)
            raise("red", "CREATION_UNKNOWN");
        else if (age < 30)
            raise("red", "DOMAIN_UNDER_30_DAYS");
        else if (age < 90)
            raise("orange", "DOMAIN_UNDER_90_DAYS");
        else if (age < 365)
            raise("yellow", "DOMAIN_UNDER_ONE_YEAR");

        if (changeAge !== null && changeAge < 30)
            raise("yellow", "RECENT_CHANGE");

        if (transferAge !== null && transferAge < 30)
            raise("orange", "RECENT_TRANSFER");

        if (info.statuses.includes("add period"))
            raise("red", "REGISTRATION_GRACE_PERIOD");

        return {
            level,
            ageDays: age,
            changeAgeDays: changeAge,
            transferAgeDays: transferAge,
            reasons
        };
    }

    return {
        normalizeDomain,
        getEvent,
        getOwner,
        normalizeOwner,
        getRegistrarURL,
        parse,
        merge,
        ageDays,
        assess
    };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAP;
