"use strict";

const MailRspamd = (() => {

    const MAX_HEADER_LENGTH = 32768;
    const MAX_HEADERS = 8;
    const MAX_SYMBOLS = 512;
    const MAX_BRACKET_DEPTH = 16;

    const HEADER_NAME = "x-spamd-result";

    const NUMBER_PATTERN =
        "[+-]?[0-9]+(?:\\.[0-9]+)?";

    const METRIC_PATTERN = new RegExp(
        "^([A-Za-z0-9_-]+)[ \\t]*:" +
        "[ \\t]*(True|False)[ \\t]*" +
        "\\[[ \\t]*(" + NUMBER_PATTERN + ")" +
        "[ \\t]*/[ \\t]*(" +
        NUMBER_PATTERN + ")[ \\t]*\\]" +
        "[ \\t]*;"
    );

    function unfold(value) {

        if (typeof value !== "string" ||
            value.length === 0 ||
            value.length > MAX_HEADER_LENGTH)
            return null;

        const unfolded = value.replace(
            /\r?\n[ \t]+/g,
            " "
        );

        if (/[\x00-\x08\x0a-\x1f\x7f]/.test(
                unfolded
            ))
            return null;

        const text = unfolded.trim();

        return text.length ? text : null;
    }

    function parse(value) {

        const text = unfold(value);

        if (text === null)
            return null;

        const metricMatch =
            METRIC_PATTERN.exec(text);

        if (!metricMatch)
            return null;

        const metric = metricMatch[1];

        const spam =
            metricMatch[2] === "True";

        const score =
            Number(metricMatch[3]);

        const threshold =
            Number(metricMatch[4]);

        if (!Number.isFinite(score) ||
            !Number.isFinite(threshold))
            return null;

        const symbols = [];

        let pos = metricMatch[0].length;

        const symbolPattern = new RegExp(
            "([A-Z][A-Z0-9_]*)" +
            "\\((" + NUMBER_PATTERN + ")\\)" +
            "[ \\t]*\\[",
            "y"
        );

        function skipWhitespace() {

            while (
                pos < text.length &&
                (
                    text[pos] === " " ||
                    text[pos] === "\t"
                )
            )
                pos++;
        }

        skipWhitespace();

        while (pos < text.length) {

            if (symbols.length >= MAX_SYMBOLS)
                return null;

            symbolPattern.lastIndex = pos;

            const match =
                symbolPattern.exec(text);

            if (!match)
                return null;

            const name = match[1];

            const symbolScore =
                Number(match[2]);

            if (!Number.isFinite(symbolScore))
                return null;

            pos = symbolPattern.lastIndex;

            const argumentStart = pos;

            let depth = 1;

            while (pos < text.length) {

                const ch = text[pos];

                if (ch === "[") {

                    depth++;

                    if (depth > MAX_BRACKET_DEPTH)
                        return null;

                } else if (ch === "]") {

                    depth--;

                    if (depth === 0)
                        break;
                }

                pos++;
            }

            if (depth !== 0)
                return null;

            const args = text.slice(
                argumentStart,
                pos
            );

            // Consume the closing bracket.
            pos++;

            symbols.push({
                name,
                score: symbolScore,
                arguments: args
            });

            skipWhitespace();

            if (pos === text.length)
                break;

            if (text[pos] !== ";")
                return null;

            pos++;

            skipWhitespace();
        }

        return {
            metric,
            spam,
            score,
            threshold,
            symbols
        };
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
                headers,
                HEADER_NAME
            ))
            return report;

        const values = headers[HEADER_NAME];

        if (!Array.isArray(values)) {

            report.status = "invalid";
            report.invalid = 1;

            return report;
        }

        report.total = values.length;

        if (values.length === 0)
            return report;

        if (values.length > MAX_HEADERS) {

            report.status = "limit";

            return report;
        }

        if (values.some(value =>
            typeof value === "string" &&
            value.length > MAX_HEADER_LENGTH
        )) {

            report.status = "limit";

            return report;
        }

        for (
            let index = 0;
            index < values.length;
            index++
        ) {

            const parsed =
                parse(values[index]);

            report.entries.push({
                index,
                parsed
            });

            if (parsed === null)
                report.invalid++;
        }

        if (report.invalid === 0) {

            report.status = "ok";

        } else if (
            report.invalid === report.total
        ) {

            report.status = "invalid";

        } else {

            report.status = "partial";
        }

        return report;
    }

    return {
        parse,
        inspectHeaders,
        MAX_HEADER_LENGTH,
        MAX_HEADERS,
        MAX_SYMBOLS,
        MAX_BRACKET_DEPTH
    };

})();

if (
    typeof module !== "undefined" &&
    module.exports
) {
    module.exports = MailRspamd;
}
