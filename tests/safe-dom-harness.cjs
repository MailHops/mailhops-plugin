"use strict";

const assert = require("node:assert/strict");

const XHTML_NS =
    "http://www.w3.org/1999/xhtml";

function createHarness() {

    const operations = [];

    class MockElement {

        constructor(namespace,tag) {

            this.namespaceURI = namespace;
            this.localName = tag;

            this.children = [];
            this.attributes = new Map();

            this._text = "";

            const classes = new Set();

            this.classList = {

                add(value) {

                    assert.equal(
                        typeof value,"string"
                    );

                    assert.ok(value.length > 0);

                    assert.ok(
                        !/\s/.test(value)
                    );

                    operations.push({
                        operation:"classList.add",
                        value
                    });

                    classes.add(value);
                },

                contains(value) {

                    return classes.has(value);
                },

                values() {

                    return [...classes];
                }
            };
        }

        set textContent(value) {

            assert.equal(
                typeof value,"string"
            );

            operations.push({
                operation:"textContent",
                value
            });

            this._text = value;
            this.children.length = 0;
        }

        get textContent() {

            return this._text +
                this.children.map(
                    child => child.textContent
                ).join("");
        }

        set innerHTML(value) {

            throw new Error(
                "Forbidden innerHTML assignment"
            );
        }

        get innerHTML() {

            throw new Error(
                "Forbidden innerHTML access"
            );
        }

        set outerHTML(value) {

            throw new Error(
                "Forbidden outerHTML assignment"
            );
        }

        insertAdjacentHTML() {

            throw new Error(
                "Forbidden insertAdjacentHTML"
            );
        }

        setAttribute(name,value) {

            assert.ok(
                ["src","alt"].includes(name),
                "Forbidden attribute: " + name
            );

            assert.equal(
                typeof value,"string"
            );

            if (name === "src") {

                assert.equal(
                    this.localName,"img"
                );

                assert.match(
                    value,
                    /^\/images\/auth\/(?:neutral|fail|permerror|softfail|temperror|error)\.png$/
                );
            }

            operations.push({
                operation:"setAttribute",
                name,
                value
            });

            this.attributes.set(name,value);
        }

        getAttribute(name) {

            return this.attributes.has(name)
                ? this.attributes.get(name)
                : null;
        }

        appendChild(child) {

            assert.ok(
                child instanceof MockElement
            );

            operations.push({
                operation:"appendChild",
                tag:child.localName
            });

            this.children.push(child);

            return child;
        }
    }

    const document = {

        createElementNS(namespace,tag) {

            assert.equal(namespace,XHTML_NS);

            assert.ok(
                [
                    "div","span","p","strong",
                    "small","ul","li","img"
                ].includes(tag),
                "Forbidden element: " + tag
            );

            operations.push({
                operation:"createElementNS",
                namespace,
                tag
            });

            return new MockElement(
                namespace,tag
            );
        },

        createElement() {

            throw new Error(
                "Explicit namespace required"
            );
        },

        write() {

            throw new Error(
                "Forbidden document.write"
            );
        }
    };

    return {

        document,
        operations,
        MockElement
    };
}

module.exports = Object.freeze({
    createHarness,
    XHTML_NS
});
