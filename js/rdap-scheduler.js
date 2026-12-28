"use strict";

const RDAPScheduler = (() => {

    const HOUR = 3600000;

    class SchedulerError extends Error {

        constructor(code, message, retryAfterMs = null) {
            super(message);
            this.name = "SchedulerError";
            this.code = code;
            this.retryAfterMs = retryAfterMs;
        }
    }

    class Scheduler {

        constructor(options = {}) {

            this.maxConcurrent =
                options.maxConcurrent ?? 3;

            this.maxQueue =
                options.maxQueue ?? 32;

            this.clock =
                options.clock || Date.now;

            this.active = 0;
            this.activeHosts = new Set();
            this.blockedHosts = new Map();
            this.queue = [];
        }

        host(url) {

            const u = new URL(url);

            if (u.protocol !== "https:" ||
                u.username || u.password ||
                u.port)
                throw new SchedulerError(
                    "INVALID_URL",
                    "HTTPS URL required"
                );

            return u.hostname;
        }

        remaining(host) {

            const until =
                this.blockedHosts.get(host) || 0;

            const delay = until - this.clock();

            if (delay <= 0) {
                this.blockedHosts.delete(host);
                return 0;
            }

            return delay;
        }

        block(host, delay) {

            if (!Number.isFinite(delay) || delay < 0)
                delay = HOUR;

            const until = Math.min(
                Number.MAX_SAFE_INTEGER,
                this.clock() + delay
            );

            this.blockedHosts.set(
                host,
                Math.max(
                    this.blockedHosts.get(host) || 0,
                    until
                )
            );
        }

        async run(url, task) {

            const host = this.host(url);

            const delay = this.remaining(host);

            if (delay > 0)
                throw new SchedulerError(
                    "RATE_LIMIT",
                    "RDAP server temporarily suspended",
                    delay
                );

            if (this.queue.length >= this.maxQueue)
                throw new SchedulerError(
                    "QUEUE_FULL",
                    "RDAP request queue full"
                );

            return new Promise((resolve, reject) => {

                this.queue.push({
                    host,
                    task,
                    resolve,
                    reject
                });

                this.drain();
            });
        }

        drain() {

            for (let i = 0; i < this.queue.length;) {

                const job = this.queue[i];

                const delay = this.remaining(job.host);

                if (delay > 0) {

                    this.queue.splice(i, 1);

                    job.reject(new SchedulerError(
                        "RATE_LIMIT",
                        "RDAP server temporarily suspended",
                        delay
                    ));

                    continue;
                }

                if (this.active >= this.maxConcurrent ||
                    this.activeHosts.has(job.host)) {

                    i++;
                    continue;
                }

                this.queue.splice(i, 1);

                this.active++;
                this.activeHosts.add(job.host);

                void this.execute(job);
            }
        }

        async execute(job) {

            try {

                job.resolve(await job.task());

            } catch (error) {

                if (error.code === "RATE_LIMIT") {

                    this.block(
                        job.host,
                        Math.max(
                            1000,
                            error.retryAfterMs ?? HOUR
                        )
                    );

                } else if (
                    error.code === "SERVER_ERROR" &&
                    error.retryAfterMs != null
                ) {

                    this.block(
                        job.host,
                        error.retryAfterMs
                    );
                }

                job.reject(error);

            } finally {

                this.active--;
                this.activeHosts.delete(job.host);

                this.drain();
            }
        }

        statistics() {

            return {
                active: this.active,
                queued: this.queue.length,
                activeHosts: [...this.activeHosts],
                blockedHosts: [...this.blockedHosts]
                    .filter(([host, until]) =>
                        until > this.clock()
                    )
                    .map(([host, until]) => ({
                        host,
                        until,
                        remainingMs:
                            until - this.clock()
                    }))
            };
        }
    }

    return {
        Scheduler,
        SchedulerError
    };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAPScheduler;
