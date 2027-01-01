"use strict";

const MailAuthThunderbird = (() => {

    async function analyze(message, headers) {

        const [fromDomain, service] =
            await Promise.all([
                RDAPThunderbird.senderDomain(
                    message.author
                ),
                RDAPThunderbird.getService()
            ]);

        return MailAuthAnalysis.analyze(
            headers,
            fromDomain,
            {},
            service.psl
        );
    }

    return Object.freeze({ analyze });

})();
