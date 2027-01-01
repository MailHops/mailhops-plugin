"use strict";

const RDAPDomain = (() => {

    const parser = typeof module !== "undefined" &&
                   module.exports
        ? require("./rdap.js") : RDAP;

    function normalizeRule(value) {
        try {
            const url = new URL("https://" + value);

            return url.hostname.toLowerCase();
        } catch {
            return null;
        }
    }

    class PublicSuffixList {

        constructor(text) {

            this.icann = {
                exact: new Set(),
                wildcard: new Set(),
                exception: new Set()
            };

            this.private = {
                exact: new Set(),
                wildcard: new Set(),
                exception: new Set()
            };

            let section = null;

            for (const raw of text.split(/\r?\n/)) {

                const line = raw.trim();

                if (line.includes("===BEGIN ICANN DOMAINS===")) {
                    section = this.icann;
                    continue;
                }

                if (line.includes("===BEGIN PRIVATE DOMAINS===")) {
                    section = this.private;
                    continue;
                }

                if (line.includes("===END ICANN DOMAINS===") ||
                    line.includes("===END PRIVATE DOMAINS===")) {
                    section = null;
                    continue;
                }

                if (!section || !line ||
                    line.startsWith("//"))
                    continue;

                let type = "exact";
                let value = line;

                if (line.startsWith("!")) {
                    type = "exception";
                    value = line.slice(1);
                } else if (line.startsWith("*.")) {
                    type = "wildcard";
                    value = line.slice(2);
                }

                const rule = normalizeRule(value);

                if (rule)
                    section[type].add(rule);
            }

            if (!this.icann.exact.size)
                throw new Error("Invalid Public Suffix List");
        }

        statistics() {

            function stats(section) {
                return {
                    exact: section.exact.size,
                    wildcard: section.wildcard.size,
                    exception: section.exception.size
                };
            }

            return {
                icann: stats(this.icann),
                private: stats(this.private)
            };
        }

        resolve(value, includePrivate = false) {

            const domain = parser.normalizeDomain(value);

            if (!domain)
                return null;

            const labels = domain.split(".");

            const sections = includePrivate
                ? [
                    ["icann", this.icann],
                    ["private", this.private]
                ]
                : [["icann", this.icann]];

            let best = {
                length: 1,
                rule: "*",
                section: "default"
            };

            let exception = null;

            for (let i = 0; i < labels.length; i++) {

                const suffix = labels.slice(i).join(".");
                const length = labels.length - i;

                for (const [name, rules] of sections) {

                    if (rules.exception.has(suffix)) {
                        if (!exception ||
                            length > exception.length) {

                            exception = {
                                length,
                                rule: "!" + suffix,
                                section: name
                            };
                        }
                    }

                    if (rules.exact.has(suffix) &&
                        (length > best.length ||
                         best.section === "default")) {

                        best = {
                            length,
                            rule: suffix,
                            section: name
                        };
                    }

                    if (i > 0 &&
                        rules.wildcard.has(suffix) &&
                        length + 1 > best.length) {

                        best = {
                            length: length + 1,
                            rule: "*." + suffix,
                            section: name
                        };
                    }
                }
            }

            if (exception) {
                best = {
                    ...exception,
                    length: exception.length - 1
                };
            }

            const suffixLength = best.length;

            const publicSuffix = labels
                .slice(-suffixLength).join(".");

            const registeredDomain =
                labels.length > suffixLength
                    ? labels.slice(
                        -(suffixLength + 1)
                      ).join(".")
                    : null;

            const subdomain = registeredDomain
                ? labels.slice(
                    0, -(suffixLength + 1)
                  ).join(".") || null
                : null;

            return {
                hostname: domain,
                publicSuffix,
                registeredDomain,
                subdomain,
                rule: best.rule,
                section: best.section
            };
        }

        analyze(value) {

            const icann = this.resolve(value, false);
            const full = this.resolve(value, true);

            if (!icann || !full)
                return null;

            return {
                hostname: icann.hostname,
                rdapDomain: icann.registeredDomain,
                effectiveDomain: full.registeredDomain,
                publicSuffix: icann.publicSuffix,
                effectiveSuffix: full.publicSuffix,
                subdomain: icann.subdomain,
                privateSuffix: full.section === "private",
                knownSuffix: icann.section !== "default",
                rule: icann.rule,
                effectiveRule: full.rule
            };
        }
    }

    return { PublicSuffixList };

})();

if (typeof module !== "undefined" && module.exports)
    module.exports = RDAPDomain;
