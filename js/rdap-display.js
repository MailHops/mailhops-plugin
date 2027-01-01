"use strict";

const RDAPDisplay = (() => {

    const tabs = new Map();
    const writes = new Map();
    const listeners = new Set();

    function subscribe(listener) {

        listeners.add(listener);

        return () => listeners.delete(listener);
    }

    function notify(tabId, state) {

        for (const listener of listeners) {

            try {

                listener(
                    tabId,
                    state.messageId,
                    state.result
                );

            } catch {
                // A disconnected popup must not affect RDAP.
            }
        }
    }

    const badges = Object.freeze({

        green:  { text: "OK",  color: "#15803d" },
        yellow: { text: "!",   color: "#a16207" },
        orange: { text: "!!",  color: "#c2410c" },
        red:    { text: "!!!", color: "#b91c1c" },
        gray:   { text: "?",   color: "#64748b" }
    });

    function badgeFor(result) {

        if (!result)
            return { text: "...", color: "#64748b" };

        if (result.stale) {

            if (result.risk?.level === "red")
                return { text: "!~", color: "#b91c1c" };

            return { text: "~", color: "#a16207" };
        }

        if (result.status === "pending")
            return { text: "...", color: "#64748b" };

        return badges[result.risk?.level] ||
               badges.gray;
    }

    function combinedBadgeFor(
        result, combinedRisk, previousRed = false
    ) {

        if (result?.risk?.level === "red" &&
            result.stale === false)
            return badges.red;

        if (previousRed ||
            (result?.stale &&
             result?.risk?.level === "red")) {

            return {
                ...badges.red,
                text: "!~"
            };
        }

        if (result?.risk?.level === "red" ||
            combinedRisk?.level === "red")
            return badges.red;

        if (result?.risk?.level === "orange" ||
            combinedRisk?.level === "orange")
            return badges.orange;

        if (result?.risk?.level === "yellow" ||
            combinedRisk?.level === "yellow")
            return badges.yellow;

        return badgeFor(result);
    }

    function isCurrent(tabId, state) {

        return tabs.get(tabId) === state;
    }

    function enqueueBadge(tabId, state, badge) {

        const revision = (state.badgeRevision || 0) + 1;
        state.badgeRevision = revision;

        const isLatest = () =>
            isCurrent(tabId, state) &&
            state.badgeRevision === revision;


        const previous =
            writes.get(tabId) || Promise.resolve();

        const pending = previous.catch(() => {})
            .then(async () => {

                if (!isLatest())
                    return;

                const action = browser.messageDisplayAction;

                await action.setBadgeBackgroundColor({
                    tabId,
                    color: badge.color
                });

                if (!isLatest())
                    return;

                await action.setBadgeText({
                    tabId,
                    text: badge.text
                });
            }).catch(() => {
                // Badge API failure must not affect analysis.
            });

        writes.set(tabId, pending);

        const cleanup = () => {

            if (writes.get(tabId) === pending)
                writes.delete(tabId);
        };

        pending.then(cleanup, cleanup);

        return pending;
    }

    function updatePreviousRed(state, result) {

        if (!result)
            return;

        if (result.risk?.level === "red") {
            state.previousRed = true;
            return;
        }

        if (result.status === "ok" &&
            result.stale === false &&
            ["green", "yellow", "orange"].includes(
                result.risk?.level
            )) {

            state.previousRed = false;
        }
    }

    function recomputeRisk(state) {

        if (!state.combinedMode)
            return;

        if (state.authStatus !== "complete") {
            state.combinedRisk = null;
            return;
        }

        try {

            state.combinedRisk = MailRisk.evaluate(
                state.result,
                state.authAnalysis
            );

        } catch {

            state.combinedRisk = null;
            state.authStatus = "error";
        }
    }

    function badgeForState(state) {

        if (!state.combinedMode)
            return badgeFor(state.result);

        const badge = combinedBadgeFor(
            state.result,
            state.combinedRisk,
            state.previousRed
        );

        if (badge.text === "OK") {

            if (state.authStatus === "pending")
                return badgeFor(null);

            if (state.authStatus !== "complete")
                return badges.yellow;
        }

        return badge;
    }

    async function publish(tabId, state, result) {

        if (!isCurrent(tabId, state))
            return false;

        if (state.combinedMode)
            updatePreviousRed(state, result);

        state.result = result;

        recomputeRisk(state);

        notify(tabId, state);

        await enqueueBadge(
            tabId, state, badgeForState(state)
        );

        return isCurrent(tabId, state);
    }

    async function publishAuth(
        tabId, state, analysis, status
    ) {

        if (!isCurrent(tabId, state))
            return false;

        if (!state.combinedMode ||
            state.authStatus !== "pending")
            return false;

        state.authAnalysis = analysis;
        state.authStatus = status;

        recomputeRisk(state);

        notify(tabId, state);

        await enqueueBadge(
            tabId, state, badgeForState(state)
        );

        return isCurrent(tabId, state);
    }

    async function analyzeAuth(
        tabId, state, message, headersPromise,
        authPromise
    ) {

        let analysis = null;
        let status = "error";

        try {

            if (authPromise !== undefined) {

                // Reuse the analysis owned by this generation.
                analysis = await authPromise;

            } else {

                // Preserve the historical standalone interface.
                const headers = await headersPromise;

                if (!isCurrent(tabId, state))
                    return false;

                analysis = await MailAuthThunderbird.analyze(
                    message, headers
                );
            }

            status = "complete";

        } catch {

            analysis = null;
        }

        return publishAuth(
            tabId, state, analysis, status
        );
    }

    function unavailable(reason) {

        return {
            status: "unresolved",
            risk: {
                level: "gray",
                reasons: [reason]
            }
        };
    }

    async function analyze(
        tabId, message, headersPromise, authPromise
    ) {

        const combinedMode =
            headersPromise !== undefined ||
            authPromise !== undefined;

        const state = {
            messageId: message.id,
            result: null,
            authAnalysis: null,
            combinedMode,
            authStatus: "pending",
            combinedRisk: null,
            previousRed: false
        };

        tabs.set(tabId, state);

        if (!combinedMode)
            return analyzeRDAP(tabId, state, message);

        await Promise.allSettled([
            analyzeAuth(
                tabId, state, message, headersPromise,
                authPromise
            ),
            analyzeRDAP(tabId, state, message)
        ]);
    }

    async function analyzeRDAP(tabId, state, message) {

        try {

            if (!await publish(tabId, state, null))
                return;

            const hostname =
                await RDAPThunderbird.senderDomain(
                    message.author
                );

            if (!isCurrent(tabId, state))
                return;

            if (!hostname) {

                await publish(
                    tabId,
                    state,
                    unavailable("SENDER_UNRESOLVED")
                );

                return;
            }

            const service =
                await RDAPThunderbird.getService();

            if (!isCurrent(tabId, state))
                return;

            const cached =
                await service.peek(hostname);

            if (!await publish(tabId, state, cached))
                return;

            if (cached.status !== "pending" &&
                !cached.stale)
                return;

            const result =
                await service.analyze(hostname);

            await publish(tabId, state, result);

        } catch (error) {

            if (!isCurrent(tabId, state))
                return;

            try {

                await publish(
                    tabId,
                    state,
                    unavailable("ANALYSIS_FAILED")
                );

            } catch {

                // The tab may have disappeared.
            }
        }
    }

    function getResult(tabId, messageId) {

        const state = tabs.get(tabId);

        if (!state || state.messageId !== messageId)
            return null;

        return state.result;
    }

    function clear(tabId) {

        const state = {
            messageId: null,
            result: null
        };

        tabs.set(tabId, state);

        notify(tabId, state);

        return enqueueBadge(tabId, state, {
            text: "",
            color: "#64748b"
        }).finally(() => {

            if (isCurrent(tabId, state))
                tabs.delete(tabId);
        });
    }

    function forget(tabId) {

        tabs.delete(tabId);
    }

    return {
        analyze,
        subscribe,
        getResult,
        clear,
        forget,
        badgeFor
    };

})();
