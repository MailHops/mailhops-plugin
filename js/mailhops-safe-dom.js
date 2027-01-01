"use strict";

const MailHopsSafeDOM = (() => {

    const MAX_TEXT_LENGTH = 1024;

    const ALLOWED_TAGS = Object.freeze([
        "div",
        "span",
        "p",
        "strong",
        "small",
        "ul",
        "li",
        "img"
    ]);

    const ALLOWED_CLASSES = Object.freeze([
        "mh-auth-panel",
        "mh-auth-heading",
        "mh-auth-status",
        "mh-auth-note",
        "mh-auth-list",
        "mh-auth-row",
        "mh-auth-method",
        "mh-auth-result",
        "mh-auth-source",
        "mh-auth-domain",
        "mh-auth-alignment",
        "mh-auth-icon",
        "mh-auth-grey",
        "mh-auth-yellow",
        "mh-auth-red"
    ]);

    const ALLOWED_ICONS = Object.freeze([
        "/images/auth/neutral.png",
        "/images/auth/fail.png",
        "/images/auth/permerror.png",
        "/images/auth/softfail.png",
        "/images/auth/temperror.png",
        "/images/auth/error.png"
    ]);

    function safeText(value) {

        if (typeof value !== "string")
            return "";

        const bounded = value.slice(
            0, MAX_TEXT_LENGTH
        );

        return bounded.replace(
            /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
            "\ufffd"
        );
    }

    function setText(node, value) {

        node.textContent = safeText(value);

        return node;
    }

    function element(
        document,
        tag,
        className = null,
        value = undefined
    ) {

        if (!ALLOWED_TAGS.includes(tag))
            throw new TypeError(
                "Unsupported DOM element"
            );

        if (className !== null &&
            !ALLOWED_CLASSES.includes(className))
            throw new TypeError(
                "Unsupported DOM class"
            );

        const node = document.createElementNS(
            "http://www.w3.org/1999/xhtml",
            tag
        );

        if (className !== null)
            node.classList.add(className);

        if (value !== undefined)
            setText(node, value);

        return node;
    }

    function addClass(node, className) {

        if (!ALLOWED_CLASSES.includes(className))
            throw new TypeError(
                "Unsupported DOM class"
            );

        node.classList.add(className);

        return node;
    }

    function icon(document, path) {

        const source = ALLOWED_ICONS.includes(path)
            ? path
            : "/images/auth/error.png";

        const node = element(
            document,
            "img",
            "mh-auth-icon"
        );

        node.setAttribute("src", source);
        node.setAttribute("alt", "");

        return node;
    }

    function clear(node) {

        node.textContent = "";

        return node;
    }

    return Object.freeze({
        safeText,
        setText,
        element,
        addClass,
        icon,
        clear,
        MAX_TEXT_LENGTH
    });

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailHopsSafeDOM;
}
