"use strict";

const RDAPRetention = (() => {

    const storageModule =
        typeof module !== "undefined" && module.exports
            ? require("./rdap-storage.js")
            : RDAPStorage;

    function plan(entries, options = {}) {

        const now = options.now ?? Date.now();

        const retention =
            options.retention ??
            storageModule.DEFAULT_RETENTION;

        const maxEntries =
            options.maxEntries ??
            storageModule.DEFAULT_MAX_PERSISTENT;

        const protectedKeys =
            new Set(options.protectedKeys || []);

        if (!Number.isFinite(now) ||
            !Number.isFinite(retention) ||
            retention <= 0 ||
            !Number.isInteger(maxEntries) ||
            maxEntries < 1)
            throw new Error("Invalid retention parameters");

        const expired = [];
        const candidates = [];

        let total = 0;
        let protectedCount = 0;

        for (const [key, value] of Object.entries(entries)) {

            if (!key.startsWith("rdap:") ||
                !value ||
                typeof value !== "object" ||
                value.domain !== key.slice(5) ||
                !Number.isFinite(value.lastAttempt))
                continue;

            total++;

            if (protectedKeys.has(key)) {

                protectedCount++;
                continue;
            }

            const lastAccess =
                Number.isFinite(value.lastAccess)
                    ? value.lastAccess
                    : value.lastAttempt;

            const item = {
                key,
                lastAccess,
                lastAttempt: value.lastAttempt
            };

            if (now - lastAccess >= retention)
                expired.push(item);
            else
                candidates.push(item);
        }

        candidates.sort((a, b) =>
            a.lastAccess - b.lastAccess ||
            a.key.localeCompare(b.key)
        );

        const excess = Math.max(
            0,
            total - expired.length - maxEntries
        );

        const overflow = candidates.slice(0, excess);

        const remove = [
            ...expired.map(item => ({
                ...item,
                reason: "expired"
            })),
            ...overflow.map(item => ({
                ...item,
                reason: "capacity"
            }))
        ];

        return {
            total,
            protectedCount,
            expired: expired.length,
            overflow: overflow.length,
            remaining: total - remove.length,
            remove
        };
    }

    async function maintain(storage, cache, options = {}) {

        const isProtected = key =>
            cache.inflight.has(key.slice(5)) ||
            storage.pending.has(key) ||
            storage.mutations.has(key);

        const area = storage.area;

        let entries;

        if (typeof area.getKeys === "function") {

            const keys = (await area.getKeys())
                .filter(key => key.startsWith("rdap:"));

            entries = keys.length
                ? await area.get(keys)
                : {};

        } else {

            const all = await area.get(null);

            entries = Object.fromEntries(
                Object.entries(all).filter(
                    ([key]) => key.startsWith("rdap:")
                )
            );
        }

        const protectedKeys =
            Object.keys(entries).filter(isProtected);

        const planned = plan(entries, {
            ...options,
            protectedKeys
        });

        let removed = 0;
        let skipped = 0;
        let errors = 0;

        for (const candidate of planned.remove) {

            if (isProtected(candidate.key)) {

                skipped++;
                continue;
            }

            try {

                const deleted =
                    await storage.removeIfUnchanged(
                        candidate.key,
                        candidate,
                        key => cache.inflight.has(
                            key.slice(5)
                        )
                    );

                if (deleted)
                    removed++;
                else
                    skipped++;

            } catch (error) {

                errors++;
            }
        }

        return {
            total: planned.total,
            planned: planned.remove.length,
            removed,
            skipped,
            errors,
            remaining: planned.total - removed
        };
    }

    return { plan, maintain };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAPRetention;
