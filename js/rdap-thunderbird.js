"use strict";

const RDAPThunderbird = (() => {

    let initialization = null;

    async function readLocalFile(path, json = false) {

        const url = browser.runtime.getURL(path);

        const response = await fetch(url);

        if (!response.ok)
            throw new Error(
                "Cannot load bundled RDAP data: " + path
            );

        return json
            ? response.json()
            : response.text();
    }

    async function initialize() {

        const [pslText, ianaData] = await Promise.all([
            readLocalFile("data/public_suffix_list.dat"),
            readLocalFile("data/iana-dns.json", true)
        ]);

        const storage = new RDAPStorage.PersistentStorage(
            browser.storage.local
        );

        return new RDAPService.Service({
            pslText,
            ianaData,
            storage
        });
    }

    function getService() {

        if (!initialization) {

            initialization = initialize().catch(error => {

                initialization = null;

                throw error;
            });
        }

        return initialization;
    }

    async function senderDomain(author) {

        if (typeof author !== "string" ||
            !author.trim())
            return null;

        const addresses =
            await browser.messengerUtilities
                .parseMailboxString(author);

        if (!Array.isArray(addresses) ||
            addresses.length !== 1)
            return null;

        const email = addresses[0]?.email;

        if (typeof email !== "string")
            return null;

        const at = email.lastIndexOf("@");

        if (at <= 0 || at === email.length - 1)
            return null;

        return RDAP.normalizeDomain(
            email.slice(at + 1)
        );
    }

    return {
        getService,
        senderDomain
    };

})();
