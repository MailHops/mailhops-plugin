# RDAP sender domain security analysis

## Purpose

MailHops supplements its existing email route analysis
with domain registration information and structured
authentication result analysis.

The objective is to provide additional security signals
without significantly delaying message navigation.

This feature is not a replacement for server-side
spam filtering, cryptographic authentication or
professional threat intelligence.

## Architecture

The RDAP implementation separates the following
responsibilities:

- Sender mailbox and domain extraction.
- Public Suffix List processing.
- IANA RDAP bootstrap resolution.
- HTTPS endpoint validation.
- Network request scheduling.
- Bounded response processing.
- RDAP response parsing.
- Registry and registrar result merging.
- Domain risk assessment.
- Local caching and persistent storage.
- Cache retention and retry handling.
- Thunderbird integration and message presentation.

The Public Suffix List and IANA bootstrap data are
bundled locally.

RDAP queries use the registrable domain rather than
the complete sender email address.

## Domain ownership policy

An unidentified registrant is considered a high-risk
signal by the current RDAP policy.

This includes registration information that is hidden
or protected by a privacy service.

Additional risk signals include recent registration,
recent registration changes and observed changes
in registration information.

A privacy-protected domain is not necessarily malicious.

An identified owner is not necessarily the actual
sender of an email.

A domain registered many years ago may have changed
ownership recently. Its original registration date
does not establish the duration of current ownership.

RDAP does not provide a complete historical ownership
database.

Locally observed changes are limited to information
available during previous successful lookups.

## Authentication results

The extension extracts and analyzes SPF, DKIM and
DMARC results declared in message headers.

It examines authentication identities and their
relationship to the sender domain.

The provenance of these authentication results is
not independently established.

The extension does not perform independent DKIM
signature verification.

A successful authentication result for a suspicious
domain must not override a high-risk RDAP result.

A green indicator must not be interpreted as proof
that a message is genuine or safe.

## Network access and permissions

RDAP requests are made over HTTPS.

The client validates registry and supported registrar
endpoints before performing network requests.

Network responses are bounded and requests are
scheduled to limit resource consumption.

The final manifest retains five permissions:

- accountsRead
- messagesRead
- messagesUpdate
- storage
- https://api.mailhops.com/*

The MailHops API host permission supports the
existing route analysis service.

RDAP requests rely on cross-origin resource sharing
(CORS) supported by the remote providers.

No RDAP host permissions are requested.

### CORS qualification

An independent Thunderbird test extension with no
declared permissions was used to verify RDAP access.

The initial qualification produced seven readable
HTTP 200 responses.

An extended international qualification produced
sixteen readable responses:

- Fifteen HTTP 200 responses.
- One HTTP 404 response.
- Zero unreadable responses.

A readable HTTP 404 is not a successful domain
lookup, but demonstrates that the HTTP response
was accessible to the extension.

These results demonstrate compatibility with the
tested endpoints, not universal RDAP compatibility.

Providers may change their CORS policies.

Some domain suffixes have no HTTPS RDAP endpoint
in the bundled IANA bootstrap data.

Such limitations must not be interpreted as evidence
that a domain is legitimate.

The Retry-After response header may not be exposed
to cross-origin JavaScript by every provider.

The extension must tolerate unavailable response
headers and unsuccessful network requests.

## Cache and responsiveness

RDAP results are cached locally.

The cache uses bounded retention and expiration
policies to reduce unnecessary network requests.

Cached results may become stale and require
revalidation.

The implementation distinguishes cached information
from newly retrieved information.

A full Thunderbird shutdown and restart was tested
using the permanently installed extension.

All five previously analyzed domains were recovered
from the persistent cache.

Observed lookup times after restart were between
one and three milliseconds.

These timings describe the qualification environment
and are not guaranteed performance figures.

## Message navigation and presentation

Asynchronous results are associated with the current
message selection.

Obsolete results must not overwrite information
belonging to a subsequently selected message.

Untrusted text is rendered without interpreting
it as executable HTML in the updated message view.

Displayed text is bounded and control characters
are neutralized by the new rendering helpers.

External URLs opened by the updated message view
are validated.

The message view uses locally bundled styles.

## Reproducing the RDAP tests

Requirements:

- Node.js 20 or a compatible later version.
- The repository source files.
- The bundled PSL and IANA bootstrap resources.
- The sanitized RDAP JSON test fixtures.

From the repository root, run:

    set -e
    for suite in tests/test-rdap*.js
    do
        echo "=== $suite ==="
        node --unhandled-rejections=strict "$suite"
    done

The RDAP regression suites use simulated network
responses and do not require live RDAP access.

The JSON fixtures are reduced to fields needed
by the parser and regression tests.

The test fixtures are not included in the
distributed Thunderbird extension.

The PSL and IANA bootstrap resources are shared
with the application rather than duplicated in
the fixture directory.

## Qualification results

Qualification date: 2027-01-01.

| Check | Result |
| --- | --- |
| RDAP regression suites | 20 passed, 0 failed |
| RDAP regression tests | 310 passed, 0 failed |
| Independent initial CORS requests | 7 readable |
| Independent extended CORS requests | 16 readable |
| Live RDAP engine network lookups | 2 passed |
| Standard XPI installation | Passed |
| Installed XPI integrity | Passed |
| Permanent profile installation | Passed |
| Declared permissions | 5 |
| Synthetic message presentation | 5 scenarios passed |
| Persistent cache after full restart | 5 domains recovered |
| Cached lookup latency after restart | 1-3 ms |

The standard XPI installation was verified in
Thunderbird 153.9.0.

The installed XPI was compared byte for byte
with the qualified package.

The synthetic message scenarios covered identified
domains, suspicious domains, authentication failures
and successful authentication for a suspicious domain.

The regression suite results and the live Thunderbird
checks are separate forms of qualification.

## Known limitations

- RDAP information may be incomplete or inaccurate.
- Legitimate registrants may use privacy protection.
- Domain registration age is not proof of legitimacy.
- Historical ownership cannot always be established.
- RDAP and CORS availability vary between providers.
- Authentication header provenance is not independently
  verified.
- A green indicator is not a guarantee of message safety.
- Compatibility with every supported Thunderbird
  version has not been established by this qualification.
- Live provider availability and latency may change.

The existing MailHops route service remains separate
from the RDAP and authentication analysis features.

See also the repository privacy policy.
