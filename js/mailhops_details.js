"use strict";

const tabId = Number(
    new URLSearchParams(
        window.location.search
    ).get("tabId")
);

const byId = id => document.getElementById(id);

const containers = {

    header:byId("hop-message-header"),

    route:byId("hop-list"),

    unsubscribe:byId("mh-auth")
};

const authContainer = byId(
    "mh-auth-structured"
);

const mapButton = byId("mh-map-button");
const reloadButton = byId("mh-reload-button");
const optionsButton = byId("mh-options-button");

let selected = null;
let disconnected = false;
let highestGeneration = -1;
let reloading = false;
let reloadTimer = null;
let reloadExpired = false;

const RELOAD_TIMEOUT_MS = 15000;

function stopReloadTimer() {

    if (reloadTimer !== null) {

        clearTimeout(reloadTimer);
        reloadTimer = null;
    }
}

function applyTheme(dark) {

    for (const id of [

        "mh-body",
        "hop-list",
        "mh-pop-segment",
        "mh-map-button",
        "mh-reload-button",
        "mh-options-button"

    ]) {

        byId(id).classList.toggle(
            "inverted",dark
        );
    }

    byId("hop-message").classList.toggle(
        "brown",dark
    );
}

function updateButtons() {

    mapButton.disabled =
        disconnected ||
        !selected?.mapURL;

    reloadButton.disabled =
        disconnected ||
        reloading ||
        reloadExpired ||
        !selected?.hash;
}

function renderAuth(snapshot) {

    // The presentation model carries its own
    // complete, incomplete or limit status.

    if (snapshot &&
        ["incomplete","limit"].includes(
            snapshot.status
        )) {

        snapshot = {

            ...snapshot,

            status:"complete"
        };
    }

    MailAuthRender.render(

        document,
        authContainer,
        snapshot
    );
}

function clearSelection(reason,pending=false) {

    stopReloadTimer();

    selected = null;
    reloading = false;
    reloadExpired = false;

    reloadButton.textContent = "Reload";

    containers.header.textContent = reason;
    containers.route.textContent = "";
    containers.unsubscribe.textContent = "";

    byId("hop-message").classList.toggle(
        "warning",!pending
    );

    renderRDAP(null,!pending);

    renderAuth({

        status:pending
            ? "pending"
            : "error"
    });

    updateButtons();
}

function validIdentity(msg) {

    return Number.isSafeInteger(
        msg.messageId
    ) &&
    msg.messageId >= 0 &&
    Number.isSafeInteger(
        msg.generation
    ) &&
    msg.generation > 0;
}

function matches(msg) {

    return !!selected &&
        validIdentity(msg) &&
        msg.messageId === selected.messageId &&
        msg.generation === selected.generation;
}

function receive(msg) {

    if (disconnected ||
        !msg ||
        typeof msg !== "object") {

        return;
    }

    if (msg.cmd === "unavailable") {

        clearSelection(
            "Message unavailable. Reopen details."
        );

        return;
    }

    if (!validIdentity(msg))
        return;

    if (msg.cmd === "details") {

        if (msg.generation <= highestGeneration)
            return;

        if (msg.message?.id !== msg.messageId)
            return;

        highestGeneration = msg.generation;

        clearSelection(
            "Loading message...",true
        );

        try {

            const result =
                MailHopsRouteRender.render(
                    document,containers,msg
                );

            applyTheme(result.dark);

            byId("hop-message")
                .classList.toggle(
                    "warning",result.error
                );

            renderRDAP(msg.rdap);
            renderAuth(msg.auth);

            const hash = msg.message.hash;

            selected = {

                messageId:msg.messageId,

                generation:msg.generation,

                mapURL:result.mapURL,

                hash:
                    typeof hash === "string" &&
                    hash.length <= 65536 &&
                    /^[A-Za-z0-9+/_-]+={0,2}$/.test(hash) &&
                    ![
                        "__proto__",
                        "constructor",
                        "prototype"
                    ].includes(hash)
                        ? hash
                        : null
            };

            updateButtons();

        } catch {

            clearSelection(
                "Message details unavailable"
            );
        }

        return;
    }

    if (msg.cmd === "cache-removed") {

        if (!matches(msg) || !reloading)
            return;

        stopReloadTimer();

        reloading = false;

        if (msg.success === true) {

            clearSelection(
                "Refreshing route. Reopen details when ready.",
                true
            );

        } else {

            reloadButton.textContent = "Reload failed";

            updateButtons();
        }

        return;
    }

    if (!["rdap","auth"].includes(msg.cmd))
        return;

    if (!matches(msg))
        return;

    if (msg.invalidated === true) {

        clearSelection(
            "Message changed. Reopen details."
        );

        return;
    }

    try {

        if (msg.cmd === "rdap")
            renderRDAP(msg.rdap);

        else
            renderAuth(msg.auth);

    } catch {

        clearSelection(
            "Message details unavailable"
        );
    }
}

mapButton.addEventListener("click",async () => {

    const current = selected;

    if (disconnected ||
        !current?.mapURL) {

        return;
    }

    try {

        await browser.tabs.create({

            url:current.mapURL
        });

    } catch {
        // Navigation failure is isolated.
    }
});

optionsButton.addEventListener(
    "click",async () => {

        try {

            await browser.tabs.create({

                url:browser.runtime.getURL(
                    "content/preferences.html"
                )
            });

        } catch {
            // Navigation failure is isolated.
        }
    }
);

reloadButton.addEventListener(
    "click",() => {

        const current = selected;

        if (disconnected ||
            reloading ||
            reloadExpired ||
            !current?.hash) {

            return;
        }

        reloading = true;

        reloadButton.textContent = "Refreshing...";

        updateButtons();

        reloadTimer = setTimeout(() => {

            reloadTimer = null;

            if (selected !== current ||
                !reloading ||
                disconnected) {

                return;
            }

            reloading = false;
            reloadExpired = true;

            reloadButton.textContent =
                "Timeout - reopen details";

            updateButtons();

        },RELOAD_TIMEOUT_MS);

        try {

            port.postMessage({

                command:"remove-cache",

                messageId:current.messageId,

                generation:current.generation
            });

        } catch {

            if (selected === current) {

                stopReloadTimer();

                reloading = false;

                reloadButton.textContent =
                    "Reload failed";

                updateButtons();
            }
        }
    }
);

clearSelection("Loading message...",true);

const port = browser.runtime.connect({

    name:"MailHops"
});

port.onMessage.addListener(receive);

port.onDisconnect.addListener(() => {

    disconnected = true;

    clearSelection(
        "Connection closed. Reopen details."
    );
});

if (Number.isSafeInteger(tabId) &&
    tabId > 0) {

    try {

        port.postMessage({

            command:"details",
            tabId
        });

    } catch {

        disconnected = true;

        clearSelection(
            "Connection unavailable"
        );
    }

} else {

    clearSelection(
        "Invalid message tab"
    );
}



function renderRDAP(result, invalidated = false) {

    const panel = document.getElementById("mh-rdap");

    function put(id, value) {

        document.getElementById(id).textContent =
            MailHopsSafeDOM.safeText(value);
    }

    function date(value) {

        if (typeof value !== "string" &&
            typeof value !== "number")
            return "Unknown";

        const d = new Date(value);

        return Number.isFinite(d.getTime())
            ? d.toLocaleDateString()
            : "Unknown";
    }

    for (const id of [
        "rdap-domain",
        "rdap-owner",
        "rdap-created",
        "rdap-registrar",
        "rdap-checked",
        "rdap-reasons"
    ])
        put(id, "");

    panel.dataset.level = "gray";

    if (invalidated) {

        put("rdap-status", "Message changed. Reopen details.");

        return;
    }

    if (!result || result.status === "pending") {

        put("rdap-status", "Analysis pending...");

        return;
    }

    const requestedLevel = result.risk?.level;

    const level = [
        "green","yellow","orange","red","gray"
    ].includes(requestedLevel)
        ? requestedLevel
        : "gray";

    const labels = {
        green: "No adverse RDAP signal detected",
        yellow: "Caution",
        orange: "Elevated risk or incomplete information",
        red: "Critical RDAP signals",
        gray: "Verification unavailable"
    };

    panel.dataset.level =
        result.stale && level !== "red"
            ? "yellow"
            : level;

    let status = labels[level] || labels.gray;

    if (result.stale)
        status = "Cached result - refreshing";

    if (result.status === "error")
        status = "RDAP lookup failed";

    put("rdap-status", status);

    const info = result.info || result.lastKnown;

    const domain =
        MailHopsSafeDOM.safeText(
            result.resolution?.rdapDomain
        ) ||
        MailHopsSafeDOM.safeText(
            result.hostname
        );

    if (domain)
        put("rdap-domain", "Domain: " + domain);

    if (info) {

        const owner = info.owner || {};

        const ownerLabels = {
            privacy: "Hidden by privacy service",
            hidden: "Redacted",
            unknown: "Not identified"
        };

        put(
            "rdap-owner",
            "Owner: " +
            (MailHopsSafeDOM.safeText(owner.name) ||
             (typeof owner.status === "string" &&
              Object.hasOwn(ownerLabels,owner.status)
                ? ownerLabels[owner.status]
                : "Unknown"))
        );

        const age = result.risk?.ageDays;

        put(
            "rdap-created",
            "Created: " + date(info.created) +
            (Number.isFinite(age)
                ? " (" + age + " days)"
                : "")
        );

        put(
            "rdap-registrar",
            "Registrar: " +
            (MailHopsSafeDOM.safeText(info.registrar) ||
             "Unknown")
        );

        if (!result.info)
            put(
                "rdap-status",
                status + " - last known information"
            );
    }

    if (result.lastChecked !== null &&
        result.lastChecked !== undefined)
        put(
            "rdap-checked",
            "Last checked: " + date(result.lastChecked)
        );

    const reasons = {
        OWNER_NOT_IDENTIFIED: "Owner not identified",
        CREATION_UNKNOWN: "Creation date unknown",
        DOMAIN_UNDER_30_DAYS: "Domain less than 30 days old",
        DOMAIN_UNDER_90_DAYS: "Domain less than 90 days old",
        DOMAIN_UNDER_ONE_YEAR: "Domain less than one year old",
        RECENT_CHANGE: "Recent registration data change",
        RECENT_TRANSFER: "Recent domain transfer",
        REGISTRATION_GRACE_PERIOD: "Registration grace period",
        LOOKUP_INCOMPLETE: "Incomplete RDAP response",
        SHARED_HOSTING_DOMAIN: "Shared hosting domain",
        DOMAIN_UNRESOLVED: "Domain cannot be resolved",
        SENDER_UNRESOLVED: "Sender cannot be resolved",
        ANALYSIS_FAILED: "Analysis failed",
        NOT_FOUND: "Domain not found"
    };

    put(
        "rdap-reasons",
        (Array.isArray(result.risk?.reasons)
            ? result.risk.reasons
            : [])
            .slice(0,32)
            .filter(reason =>
                typeof reason === "string"
            )
            .map(reason =>
                Object.hasOwn(reasons,reason)
                    ? reasons[reason]
                    : MailHopsSafeDOM.safeText(
                        reason
                    ).replace(/_/g," ")
            )
            .join(" | ")
    );
}
