"use strict";

const RDAPCache = (() => {

    const parser = typeof module !== "undefined" &&
                   module.exports
        ? require("./rdap.js") : RDAP;

    const MINUTE = 60000;
    const HOUR = 60 * MINUTE;
    const DAY = 24 * HOUR;

    const TTL = Object.freeze({
        normal: 7 * DAY,
        recent: DAY,
        hidden: DAY,
        incomplete: 5 * MINUTE,
        notFound: HOUR,
        error: 5 * MINUTE,
        rateLimit: HOUR
    });

    function ttlForResult(result, now = Date.now()) {

        if (!result.complete)
            return result.registrarError === "RATE_LIMIT"
                ? TTL.rateLimit : TTL.incomplete;

        if (parser.normalizeOwner(
            result.info.owner
        ).status !== "identified")
            return TTL.hidden;

        const risk = parser.assess(result.info, now);

        return risk.level === "green"
            ? TTL.normal : TTL.recent;
    }

    function ttlForError(error) {
        switch (error.code) {
            case "NOT_FOUND":
                return TTL.notFound;
            case "RATE_LIMIT":
                return TTL.rateLimit;
            default:
                return TTL.error;
        }
    }

    function normalized(value) {
        return typeof value === "string"
            ? value.normalize("NFC")
                .trim()
                .replace(/\s+/g, " ")
                .toLowerCase()
            : null;
    }

    function detectChanges(previous, current) {

        if (!previous || !current)
            return [];

        const changes = [];

        function compare(field, before, after, level) {

            if (JSON.stringify(before) ===
                JSON.stringify(after))
                return;

            changes.push({
                field,
                before,
                after,
                level
            });
        }

        const previousOwner =
            parser.normalizeOwner(previous.owner);

        const currentOwner =
            parser.normalizeOwner(current.owner);

        if (normalized(previousOwner.name) !==
            normalized(currentOwner.name) ||
            previousOwner.status !== currentOwner.status) {

            compare("owner", {
                name: previousOwner.name,
                status: previousOwner.status
            }, {
                name: currentOwner.name,
                status: currentOwner.status
            }, "red");
        }

        if (normalized(previous.registrar) !==
            normalized(current.registrar)) {

            compare(
                "registrar",
                previous.registrar,
                current.registrar,
                "orange"
            );
        }

        compare(
            "nameservers",
            [...previous.nameservers].sort(),
            [...current.nameservers].sort(),
            "yellow"
        );

        compare(
            "created",
            previous.created,
            current.created,
            "red"
        );

        compare(
            "changed",
            previous.changed,
            current.changed,
            "yellow"
        );

        compare(
            "transferred",
            previous.transferred,
            current.transferred,
            "orange"
        );

        return changes;
    }

    class MemoryStorage {

        constructor() {
            this.entries = new Map();
        }

        async get(key) {
            const value = this.entries.get(key);

            return value === undefined
                ? null : structuredClone(value);
        }

        async set(key, value) {
            this.entries.set(
                key, structuredClone(value)
            );
        }

        async remove(key) {
            this.entries.delete(key);
        }
    }

    class Cache {

        constructor(storage, options = {}) {
            this.storage = storage;
            this.clock = options.clock || Date.now;
            this.maxHistory = options.maxHistory ?? 20;
            this.inflight = new Map();
        }

        key(domain) {
            const name = parser.normalizeDomain(domain);

            if (!name)
                throw new Error("Invalid cache domain");

            return "rdap:" + name;
        }

        async get(domain) {

            const entry = await this.storage.get(
                this.key(domain)
            );

            if (!entry)
                return null;

            return {
                ...entry,
                expired: this.clock() >= entry.expiresAt
            };
        }

        async save(domain, result) {

            const key = this.key(domain);
            const now = this.clock();

            if (result.domain !==
                parser.normalizeDomain(domain))
                throw new Error("Cache domain mismatch");

            const previous = await this.storage.get(key);

            const lastComplete =
                previous?.lastComplete || null;

            const changes = result.complete &&
                            lastComplete
                ? detectChanges(
                    lastComplete.info,
                    result.info
                )
                : [];

            const history = [
                ...(previous?.history || []),
                ...changes.map(change => ({
                    ...change,
                    observedAt: now
                }))
            ].slice(-this.maxHistory);

            const entry = {
                domain: result.domain,
                firstSeen: previous?.firstSeen ?? now,
                lastChecked: result.complete
                    ? now
                    : previous?.lastChecked ?? null,
                lastAttempt: now,
                expiresAt: now + ttlForResult(result, now),
                result,
                error: null,
                lastComplete: result.complete
                    ? result : lastComplete,
                history
            };

            await this.storage.set(key, entry);

            return entry;
        }

        async saveError(domain, error) {

            const key = this.key(domain);
            const now = this.clock();

            const previous = await this.storage.get(key);

            const entry = {
                domain: parser.normalizeDomain(domain),
                firstSeen: previous?.firstSeen ?? now,
                lastChecked: previous?.lastChecked ?? null,
                lastAttempt: now,
                expiresAt: now + ttlForError(error),
                result: null,
                error: {
                    code: error.code || "UNKNOWN",
                    message: error.message
                },
                lastComplete: previous?.lastComplete || null,
                history: previous?.history || []
            };

            await this.storage.set(key, entry);

            return entry;
        }

        async lookup(domain, lookupFn) {

            const name = parser.normalizeDomain(domain);

            if (!name)
                throw new Error("Invalid domain");

            if (this.inflight.has(name))
                return this.inflight.get(name);

            const pending = this.refresh(name, lookupFn);

            this.inflight.set(name, pending);

            try {
                return await pending;
            } finally {
                this.inflight.delete(name);
            }
        }

        async refresh(domain, lookupFn) {

            const cached = await this.get(domain);

            if (cached && !cached.expired)
                return {
                    ...cached,
                    source: "cache"
                };

            let result;

            try {
                result = await lookupFn(domain);
            } catch (error) {
                const entry = await this.saveError(
                    domain, error
                );

                return {
                    ...entry,
                    source: "network"
                };
            }

            const entry = await this.save(domain, result);

            return {
                ...entry,
                source: "network"
            };
        }

        async remove(domain) {
            await this.storage.remove(
                this.key(domain)
            );
        }
    }

    return {
        TTL,
        ttlForResult,
        ttlForError,
        detectChanges,
        MemoryStorage,
        Cache
    };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAPCache;
