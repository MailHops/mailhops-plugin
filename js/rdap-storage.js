"use strict";

const RDAPStorage = (() => {

    const DEFAULT_MAX_MEMORY = 500;
    const DAY = 86400000;
    const DEFAULT_ACCESS_INTERVAL = DAY;
    const DEFAULT_RETENTION = 90 * DAY;
    const DEFAULT_MAX_PERSISTENT = 5000;

    class PersistentStorage {

        constructor(area, options = {}) {

            if (!area ||
                typeof area.get !== "function" ||
                typeof area.set !== "function" ||
                typeof area.remove !== "function")
                throw new Error("Invalid storage area");

            this.area = area;
            this.clock = options.clock || Date.now;

            this.accessInterval =
                options.accessInterval ??
                DEFAULT_ACCESS_INTERVAL;

            this.maxMemory =
                options.maxMemory ?? DEFAULT_MAX_MEMORY;

            if (!Number.isInteger(this.maxMemory) ||
                this.maxMemory < 1)
                throw new Error("Invalid memory limit");

            this.memory = new Map();

            this.counters = {
                memoryHits: 0,
                diskHits: 0,
                misses: 0,
                writes: 0,
                evictions: 0,
                errors: 0,
                accessUpdates: 0
            };

            this.pending = new Map();
            this.mutations = new Map();
        }

        checkKey(key) {

            if (typeof key !== "string" ||
                !key.startsWith("rdap:") ||
                key.length <= 5)
                throw new Error("Invalid RDAP storage key");
        }

        remember(key, value) {

            this.memory.delete(key);

            this.memory.set(
                key, structuredClone(value)
            );

            while (this.memory.size > this.maxMemory) {

                const oldest =
                    this.memory.keys().next().value;

                this.memory.delete(oldest);

                this.counters.evictions++;
            }
        }

        enqueueMutation(key, task) {

            const previous =
                this.mutations.get(key) ||
                Promise.resolve();

            const pending = previous
                .catch(() => {})
                .then(task);

            this.mutations.set(key, pending);

            const cleanup = () => {

                if (this.mutations.get(key) === pending)
                    this.mutations.delete(key);
            };

            pending.then(cleanup, cleanup);

            return pending;
        }

        touch(key, value) {

            if (!value ||
                typeof value !== "object" ||
                !Number.isFinite(value.lastAttempt))
                return;

            const now = this.clock();

            const lastAccess =
                value.lastAccess ?? value.lastAttempt;

            if (now - lastAccess < this.accessInterval)
                return;

            if (this.mutations.has(key))
                return;

            void this.enqueueMutation(key, async () => {

                const pending = this.pending.get(key);

                if (pending)
                    await pending;

                let current = this.memory.get(key);

                if (!current) {

                    const data = await this.area.get(key);

                    current = data?.[key];
                }

                if (!current ||
                    !Number.isFinite(current.lastAttempt))
                    return;

                const previous =
                    current.lastAccess ??
                    current.lastAttempt;

                const timestamp = this.clock();

                if (timestamp - previous <
                    this.accessInterval)
                    return;

                const updated = {
                    ...current,
                    lastAccess: timestamp
                };

                this.remember(key, updated);

                await this.area.set({
                    [key]: updated
                });

                this.counters.writes++;
                this.counters.accessUpdates++;

            }).catch(() => {
                this.counters.errors++;
            });
        }

        async get(key) {

            this.checkKey(key);

            while (this.mutations.has(key)) {

                await this.mutations.get(key)
                    .catch(() => {});
            }

            if (this.memory.has(key)) {

                const value = this.memory.get(key);

                this.memory.delete(key);
                this.memory.set(key, value);

                this.counters.memoryHits++;

                this.touch(key, value);

                return structuredClone(value);
            }

            if (this.pending.has(key))
                return structuredClone(
                    await this.pending.get(key)
                );

            const pending = this.readDisk(key);

            this.pending.set(key, pending);

            try {

                const value = await pending;

                this.touch(key, value);

                return structuredClone(value);

            } finally {

                this.pending.delete(key);
            }
        }

        async readDisk(key) {

            try {

                const data = await this.area.get(key);

                if (this.memory.has(key))
                    return this.memory.get(key);

                const value = data?.[key];

                if (value === undefined ||
                    value === null) {

                    this.counters.misses++;

                    return null;
                }

                this.remember(key, value);

                this.counters.diskHits++;

                return value;

            } catch (error) {

                this.counters.errors++;

                return null;
            }
        }

        async set(key, value) {

            this.checkKey(key);

            const copy = structuredClone(value);

            if (copy &&
                typeof copy === "object" &&
                Number.isFinite(copy.lastAttempt)) {

                copy.lastAccess = this.clock();
            }

            return this.enqueueMutation(key, async () => {

                const pending = this.pending.get(key);

                if (pending)
                    await pending;

                this.remember(key, copy);

                try {

                    await this.area.set({
                        [key]: copy
                    });

                    this.counters.writes++;

                } catch (error) {

                    this.counters.errors++;
                }
            });
        }

        async remove(key) {

            this.checkKey(key);

            return this.enqueueMutation(key, async () => {

                const pending = this.pending.get(key);

                if (pending)
                    await pending;

                try {

                    await this.area.remove(key);

                    this.memory.delete(key);

                } catch (error) {

                    this.counters.errors++;

                    throw error;
                }
            });
        }

        async removeIfUnchanged(
            key,
            expected,
            isProtected = () => false
        ) {

            this.checkKey(key);

            if (this.pending.has(key) ||
                this.mutations.has(key) ||
                isProtected(key))
                return false;

            return this.enqueueMutation(key, async () => {

                try {

                    const data = await this.area.get(key);

                    const persisted = data?.[key];

                    const current =
                        this.memory.get(key) ??
                        persisted;

                    if (!current || !persisted)
                        return false;

                    if (current.domain !== key.slice(5) ||
                        persisted.domain !== key.slice(5))
                        return false;

                    const unchanged = value =>
                        value.lastAttempt ===
                            expected.lastAttempt &&
                        (value.lastAccess ??
                            value.lastAttempt) ===
                            expected.lastAccess;

                    if (!unchanged(current) ||
                        !unchanged(persisted))
                        return false;

                    if (this.pending.has(key) ||
                        isProtected(key))
                        return false;

                    await this.area.remove(key);

                    this.memory.delete(key);

                    return true;

                } catch (error) {

                    this.counters.errors++;

                    throw error;
                }
            });
        }

        statistics() {

            return {
                ...this.counters,
                memoryEntries: this.memory.size,
                maxMemory: this.maxMemory,
                pendingReads: this.pending.size,
                pendingMutations: this.mutations.size
            };
        }
    }

    return {
        DEFAULT_MAX_MEMORY,
        DEFAULT_ACCESS_INTERVAL,
        DEFAULT_RETENTION,
        DEFAULT_MAX_PERSISTENT,
        PersistentStorage
    };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAPStorage;
