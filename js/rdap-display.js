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

    function isCurrent(tabId, state) {

        return tabs.get(tabId) === state;
    }

    function enqueueBadge(tabId, state, badge) {

        const previous =
            writes.get(tabId) || Promise.resolve();

        const pending = previous.catch(() => {})
            .then(async () => {

                if (!isCurrent(tabId, state))
                    return;

                const action = browser.messageDisplayAction;

                await action.setBadgeBackgroundColor({
                    tabId,
                    color: badge.color
                });

                if (!isCurrent(tabId, state))
                    return;

                await action.setBadgeText({
                    tabId,
                    text: badge.text
                });
            });

        writes.set(tabId, pending);

        const cleanup = () => {

            if (writes.get(tabId) === pending)
                writes.delete(tabId);
        };

        pending.then(cleanup, cleanup);

        return pending;
    }

    async function publish(tabId, state, result) {

        if (!isCurrent(tabId, state))
            return false;

        state.result = result;

        notify(tabId, state);

        await enqueueBadge(
            tabId, state, badgeFor(result)
        );

        return isCurrent(tabId, state);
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

    async function analyze(tabId, message) {

        const state = {
            messageId: message.id,
            result: null
        };

        tabs.set(tabId, state);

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
