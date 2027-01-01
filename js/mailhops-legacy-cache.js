"use strict";

const MailHopsLegacyCache = (() => {

    const MAX_HASH_LENGTH = 65536;

    function validHash(hash) {

        return typeof hash === "string" &&
            hash.length > 0 &&
            hash.length <= MAX_HASH_LENGTH &&
            /^[A-Za-z0-9+/_-]+={0,2}$/.test(hash) &&
            ![
                "__proto__",
                "constructor",
                "prototype"
            ].includes(hash);
    }

    function validResponse(response) {

        return !!response &&
            typeof response === "object" &&
            Array.isArray(response.route);
    }

    function dateKey(date) {

        // Preserve the historical date format,
        // including the zero-based UTC month.

        return date.getUTCFullYear() +
            "-" + date.getUTCMonth() +
            "-" + date.getUTCDate();
    }

    function create(storage,now=()=>new Date()) {

        let tail = Promise.resolve();

        function enqueue(operation) {

            const result = tail.then(operation);

            // A failed operation must not poison
            // subsequent transactions.

            tail = result.then(
                () => undefined,
                () => undefined
            );

            return result;
        }

        async function readState() {

            const data = await storage.get("messages");

            const cached = dateKey(now());

            const messages = {

                cached,

                list:Object.create(null)
            };

            const previous = data?.messages;

            if (previous?.cached !== cached ||
                !previous.list ||
                typeof previous.list !== "object") {

                return messages;
            }

            // Migrate historical arrays and objects
            // into a plain serializable dictionary.

            for (const key of Object.keys(previous.list)) {

                if (validHash(key) &&
                    validResponse(previous.list[key])) {

                    messages.list[key] =
                        previous.list[key];
                }
            }

            return messages;
        }

        function get(hash,isCurrent=()=>true) {

            if (!validHash(hash))
                return Promise.resolve(null);

            return enqueue(async () => {

                if (!isCurrent())
                    return null;

                const state = await readState();

                if (!isCurrent())
                    return null;

                return Object.hasOwn(state.list,hash)
                    ? state.list[hash]
                    : null;
            });
        }

        function put(hash,response,isCurrent=()=>true) {

            if (!validHash(hash) ||
                !validResponse(response)) {

                return Promise.resolve(false);
            }

            return enqueue(async () => {

                if (!isCurrent())
                    return false;

                const state = await readState();

                if (!isCurrent())
                    return false;

                state.list[hash] = response;

                await storage.set({

                    messages:state
                });

                return true;
            });
        }

        function remove(hash,isCurrent=()=>true) {

            if (!validHash(hash))
                return Promise.resolve(false);

            return enqueue(async () => {

                if (!isCurrent())
                    return false;

                const state = await readState();

                if (!isCurrent())
                    return false;

                if (!Object.hasOwn(state.list,hash))
                    return true;

                delete state.list[hash];

                await storage.set({

                    messages:state
                });

                return true;
            });
        }

        return Object.freeze({

            get,
            put,
            remove
        });
    }

    // One instance for the entire background context.

    let instance = null;

    function shared() {

        if (instance === null) {

            instance = create(
                browser.storage.local
            );
        }

        return instance;
    }

    return Object.freeze({

        create,
        shared,
        validHash,
        validResponse,
        dateKey,
        MAX_HASH_LENGTH
    });

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailHopsLegacyCache;
}
