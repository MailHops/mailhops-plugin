"use strict";

const MailAuth = (() => {

    const MAX_HEADER_LENGTH = 32768;
    const MAX_HEADERS = 32;
    const MAX_COMMENT_DEPTH = 16;
    const MAX_TOKENS = 2048;

    function unfold(header) {

        if (typeof header !== "string" ||
            !header.trim() ||
            header.length > MAX_HEADER_LENGTH)
            return null;

        const value = header.replace(
            /\r?\n[ \t]+/g, " "
        );

        // Reject remaining line breaks and control
        // characters, except horizontal tabs.
        if (/[\x00-\x08\x0a-\x1f\x7f]/.test(value))
            return null;

        return value;
    }

    function tokenize(header) {

        const tokens = [];

        let i = 0;

        function add(type, value) {

            tokens.push({ type, value });

            if (tokens.length > MAX_TOKENS)
                throw new Error("Too many tokens");
        }

        while (i < header.length) {

            const c = header[i];

            // Folding whitespace.
            if (c === " " || c === "\t") {
                i++;
                continue;
            }

            // Comments, including nested comments.
            if (c === "(") {

                let depth = 1;

                i++;

                while (i < header.length && depth) {

                    const ch = header[i++];

                    if (ch === "\\") {

                        if (i >= header.length)
                            return null;

                        i++;

                    } else if (ch === "(") {

                        depth++;

                        if (depth > MAX_COMMENT_DEPTH)
                            return null;

                    } else if (ch === ")") {

                        depth--;
                    }
                }

                if (depth !== 0)
                    return null;

                continue;
            }

            // Quoted strings.
            if (c === '"') {

                let value = "";
                let closed = false;

                i++;

                while (i < header.length) {

                    const ch = header[i++];

                    if (ch === "\\") {

                        if (i >= header.length)
                            return null;

                        value += header[i++];

                    } else if (ch === '"') {

                        closed = true;
                        break;

                    } else {

                        value += ch;
                    }
                }

                if (!closed)
                    return null;

                add("quoted", value);

                continue;
            }

            // Structural separators.
            if (c === ";" || c === "=") {

                add(c, c);

                i++;

                continue;
            }

            // Unexpected closing comment.
            if (c === ")")
                return null;

            // Unquoted token.
            const start = i;

            while (i < header.length &&
                   !/[ \t();="]/.test(header[i])) {

                if (header[i] === "\\")
                    return null;

                i++;
            }

            if (i === start)
                return null;

            add("atom", header.slice(start, i));
        }

        return tokens;
    }

    function isValue(token) {

        return token &&
            (token.type === "atom" ||
             token.type === "quoted");
    }

    function parseAuthserv(tokens) {

        if (tokens.length < 1 ||
            tokens.length > 2 ||
            !isValue(tokens[0]))
            return null;

        const authservId =
            tokens[0].value.toLowerCase();

        // Conservative identifier syntax.
        if (!/^[a-z0-9][a-z0-9._-]{0,252}$/
                .test(authservId))
            return null;

        let version = 1;

        if (tokens.length === 2) {

            if (tokens[1].type !== "atom" ||
                !/^[0-9]{1,6}$/
                    .test(tokens[1].value))
                return null;

            version = Number(tokens[1].value);
        }

        return { authservId, version };
    }

    function parseResult(tokens) {

        if (tokens.length < 3)
            return null;

        if (tokens[0].type !== "atom" ||
            tokens[1].type !== "=" ||
            tokens[2].type !== "atom")
            return null;

        const methodMatch =
            /^([a-z][a-z0-9_-]*)(?:\/([0-9]+))?$/i
                .exec(tokens[0].value);

        if (!methodMatch)
            return null;

        const method =
            methodMatch[1].toLowerCase();

        const result =
            tokens[2].value.toLowerCase();

        if (!/^[a-z][a-z0-9_-]*$/.test(result))
            return null;

        const properties = Object.create(null);

        let reason = null;

        let i = 3;

        while (i < tokens.length) {

            const keyToken = tokens[i++];
            const separator = tokens[i++];
            const valueToken = tokens[i++];

            if (keyToken?.type !== "atom" ||
                separator?.type !== "=" ||
                !isValue(valueToken))
                return null;

            const key =
                keyToken.value.toLowerCase();

            const value = valueToken.value;

            if (key === "reason") {

                if (reason !== null &&
                    reason !== value)
                    return null;

                reason = value;

                continue;
            }

            if (!/^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_-]*$/
                    .test(key))
                return null;

            if (Object.hasOwn(properties, key) &&
                properties[key] !== value)
                return null;

            properties[key] = value;
        }

        const parsed = {
            method,
            result,
            properties
        };

        if (methodMatch[2] !== undefined)
            parsed.methodVersion = methodMatch[2];

        if (reason !== null)
            parsed.reason = reason;

        return parsed;
    }

    function parse(header) {

        try {

            const value = unfold(header);

            if (value === null)
                return null;

            const tokens = tokenize(value);

            if (!tokens || !tokens.length)
                return null;

            const sections = [[]];

            for (const token of tokens) {

                if (token.type === ";") {

                    sections.push([]);

                } else {

                    sections[
                        sections.length - 1
                    ].push(token);
                }
            }

            if (sections.length < 2)
                return null;

            const server =
                parseAuthserv(sections[0]);

            if (!server)
                return null;

            const results = [];

            // Accept a single optional trailing
            // semicolon.
            if (sections.at(-1).length === 0)
                sections.pop();

            if (sections.length < 2)
                return null;

            // "none" means no authentication
            // methods were performed.
            if (sections.length === 2 &&
                sections[1].length === 1 &&
                sections[1][0].type === "atom" &&
                sections[1][0].value.toLowerCase()
                    === "none") {

                return {
                    ...server,
                    results
                };
            }

            for (let i = 1;
                 i < sections.length;
                 i++) {

                const result =
                    parseResult(sections[i]);

                if (!result)
                    return null;

                results.push(result);
            }

            return {
                ...server,
                results
            };

        } catch {

            // Malformed or excessive input.
            return null;
        }
    }

    function inspectHeaders(headers) {

        const report = {
            status: "absent",
            total: 0,
            invalid: 0,
            entries: []
        };

        if (!headers ||
            typeof headers !== "object")
            return report;

        if (!Object.hasOwn(
                headers, "authentication-results"
            ))
            return report;

        const values =
            headers["authentication-results"];

        if (!Array.isArray(values)) {

            report.status = "invalid";
            report.invalid = 1;

            return report;
        }

        report.total = values.length;

        if (!values.length)
            return report;

        if (values.length > MAX_HEADERS) {

            report.status = "limit";

            return report;
        }

        // Reject excessive input before parsing
        // any individual header.
        for (const value of values) {

            if (typeof value === "string" &&
                value.length > MAX_HEADER_LENGTH) {

                report.status = "limit";

                return report;
            }
        }

        for (let index = 0;
             index < values.length;
             index++) {

            const parsed = parse(values[index]);

            report.entries.push({
                index,
                parsed
            });

            if (parsed === null)
                report.invalid++;
        }

        if (report.invalid === 0) {

            report.status = "ok";

        } else if (report.invalid === report.total) {

            report.status = "invalid";

        } else {

            report.status = "partial";
        }

        return report;
    }

    function parseHeaders(headers) {

        if (!headers ||
            typeof headers !== "object")
            return [];

        const values =
            headers["authentication-results"];

        if (!Array.isArray(values))
            return [];

        // Reject excessive header multiplicity
        // instead of silently truncating it.
        if (values.length > MAX_HEADERS)
            return [];

        const parsed = [];

        for (const value of values) {

            const result = parse(value);

            if (result)
                parsed.push(result);
        }

        return parsed;
    }

    return {
        parse,
        parseHeaders,
        inspectHeaders,
        MAX_HEADER_LENGTH,
        MAX_HEADERS,
        MAX_COMMENT_DEPTH,
        MAX_TOKENS
    };

})();

if (typeof module !== "undefined" &&
    module.exports) {

    module.exports = MailAuth;
}
