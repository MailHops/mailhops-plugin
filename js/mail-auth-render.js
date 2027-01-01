"use strict";

const MailAuthRender = (() => {

    const MAX_ROWS = 256;

    function render(document, container, snapshot) {

        const dom = MailHopsSafeDOM;

        const panel = dom.element(
            document,"div","mh-auth-panel"
        );

        function append(parent,tag,cls,value) {

            const node = dom.element(
                document,tag,cls,value
            );

            parent.appendChild(node);

            return node;
        }

        function status(value) {

            append(
                panel,"div",
                "mh-auth-status",value
            );
        }

        function finish() {

            append(
                panel,"small","mh-auth-note",
                "Declared authentication results. " +
                "Their provenance has not been verified."
            );

            dom.clear(container);
            container.appendChild(panel);

            return panel;
        }

        append(
            panel,"strong","mh-auth-heading",
            "Email authentication"
        );

        if (!snapshot ||
            snapshot.status === "pending") {

            status("Analysis pending...");

            return finish();
        }

        if (snapshot.status !== "complete") {

            status("Authentication analysis unavailable");

            return finish();
        }

        const model = snapshot.model;

        if (!model ||
            !Array.isArray(model.rows)) {

            status("Invalid authentication information");

            return finish();
        }

        if (model.rows.length > MAX_ROWS ||
            model.status === "limit") {

            status("Authentication analysis limit exceeded");

            return finish();
        }

        if (!["complete","incomplete"].includes(
            model.status
        )) {

            status("Authentication analysis unavailable");

            return finish();
        }

        function validRow(row) {

            return !!row &&
                ["dkim","spf","dmarc"].includes(
                    row.method
                ) &&
                [
                    "authentication-results",
                    "rspamd"
                ].includes(row.source);
        }

        const incomplete =
            model.status !== "complete" ||
            model.complete !== true ||
            model.rows.some(row => !validRow(row));

        if (incomplete) {

            status("Authentication analysis incomplete");

        } else if (model.rows.length === 0) {

            status("No authentication results found");

        } else {

            status(
                model.rows.length +
                " declared authentication result(s)"
            );
        }

        const list = append(
            panel,"div","mh-auth-list"
        );

        for (const observation of model.rows) {

            if (!validRow(observation))
                continue;

            const row = append(
                list,"div","mh-auth-row"
            );

            const result =
                dom.safeText(observation.result) ||
                "unknown";

            // Derive visual state from the result.
            // Never trust a supplied color or icon.

            let color = "yellow";
            let icon = "error";

            switch (result) {

            case "pass":
            case "none":
            case "neutral":
                color = "grey";
                icon = "neutral";
                break;

            case "fail":
            case "hardfail":
            case "reject":
                color = "red";
                icon = "fail";
                break;

            case "permerror":
                color = "red";
                icon = "permerror";
                break;

            case "softfail":
                icon = "softfail";
                break;

            case "temperror":
            case "policy":
                icon = "temperror";
                break;
            }

            dom.addClass(
                row,"mh-auth-"+color
            );

            row.appendChild(
                dom.icon(
                    document,
                    "/images/auth/"+icon+".png"
                )
            );

            append(
                row,"strong","mh-auth-method",
                observation.method.toUpperCase()
            );

            append(
                row,"span","mh-auth-result",
                result
            );

            const domain =
                dom.safeText(observation.domain);

            append(
                row,"div","mh-auth-domain",
                "Domain: "+(domain || "Unknown")
            );

            if (observation.identityType) {

                append(
                    row,"small","mh-auth-domain",
                    "Identity: "+
                    dom.safeText(
                        observation.identityType
                    )
                );
            }

            if (observation.selector) {

                append(
                    row,"small","mh-auth-domain",
                    "Selector: "+
                    dom.safeText(
                        observation.selector
                    )
                );
            }

            const source =
                observation.source === "rspamd"
                    ? "Rspamd"
                    : "Authentication-Results";

            append(
                row,"small","mh-auth-source",
                "Source: "+source
            );

            const alignment =
                observation.alignment?.status;

            const labels = {

                exact:"Exact domain alignment",

                organizational:
                    "Organizational domain alignment",

                mismatch:"Domain alignment mismatch",

                unknown:"Domain alignment unknown"
            };

            append(
                row,"small","mh-auth-alignment",
                typeof alignment === "string" &&
                Object.hasOwn(labels,alignment)
                    ? labels[alignment]
                    : labels.unknown
            );

            if (observation.policy) {

                append(
                    row,"small","mh-auth-domain",
                    "Policy: "+
                    dom.safeText(observation.policy)
                );
            }

            if (observation.policyDomain) {

                append(
                    row,"small","mh-auth-domain",
                    "Policy domain: "+
                    dom.safeText(
                        observation.policyDomain
                    )
                );
            }

            if (observation.symbol) {

                append(
                    row,"small","mh-auth-source",
                    "Symbol: "+
                    dom.safeText(observation.symbol)
                );
            }

            append(
                row,"small","mh-auth-note",
                "Provenance unverified"
            );
        }

        return finish();
    }

    return Object.freeze({
        render,
        MAX_ROWS
    });

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailAuthRender;
}
