# P03 - Thunderbird RDAP integration validation

## Environment

- Validation date: 2026-12-28
- Operating system: Debian 13
- Thunderbird: 153.9.0
- Upstream MailHops version: 4.5.0
- Upstream baseline: 151c08b
- Previous RDAP commit: 92f3fa7
- Manifest version: 2
- Background scripts: 15

## Qualified package

- Package: mailhops-rdap.xpi
- SHA256:
  eec36d777d0016d26986a8595a3d29621cdc60533820eb18eeba0912ab8fabb6

## Automated validation

- 277 automated tests passed.
- 35 JavaScript syntax checks passed.
- Git diff check passed.
- XPI archive integrity verified.
- Bundled PSL and IANA data integrity verified.
- Private test fixtures excluded from the package.

## Thunderbird integration

The experimental extension was loaded temporarily
using the original MailHops extension ID.

Validated features:

- Sender domain extraction.
- RDAP registry and supported registrar queries.
- Domain owner and registration date display.
- Risk badges in the message toolbar.
- Detailed RDAP information in the MailHops popup.
- Independent operation from the legacy MailHops API.
- Persistent local cache.
- Automatic restoration of the original extension
  after Thunderbird restart.

## Real-world observations

The extension was tested against actual unsolicited
and suspected phishing messages.

Initial badge display was reported to take approximately
one second, which was considered acceptable.

Four successful RDAP HTTP requests were observed
with response times of 38, 59, 286 and 365 ms.

These measurements represent individual HTTP requests,
not complete end-to-end analysis latency.

The legacy MailHops API returned HTTP 401 during
the same network observation.

## Cache validation

A snapshot contained 18 cached domains.

Serialized JSON size: 18410 bytes.

Observed cache TTL values:

- Normal complete results: 7 days.
- Selected higher-risk complete results: 24 hours.
- Incomplete results: 5 minutes.
- Unsupported TLD errors: 5 minutes.
- Rate-limit errors: 60 minutes.
- Not-found errors: 60 minutes.

Repeated message display produced no additional
RDAP requests for three selected valid cache entries.

After a complete Thunderbird shutdown, restoration
of the original extension and temporary reinstallation
of the experimental extension, all three reference
lastAttempt timestamps remained unchanged.

Result: PASS - persistent cache preserved.

## Original extension protection

The original XPI and its storage were backed up
before temporary installation.

The original XPI checksum and backup integrity
were verified after Thunderbird shutdown.

No manual restoration was required.

## Known limitations

- An unidentified owner may receive an orange badge
  when the registrar response is incomplete.
- Some anonymized owner names are not recognized.
- Some registrar endpoints are not supported.
- Some TLDs, including .de and .eu, lack coverage
  in the bundled RDAP bootstrap data.
- Unsupported TLD cache TTL requires reconsideration.
- RDAP cannot authenticate a message or its sender.
- Message links are not analyzed yet.
- Owner and registration date require opening the popup.
- Automatic cache retention maintenance is not enabled.
- Rate-limit suspension is not persistent across restarts.
- A generic console error was observed with the
  original extension; its cause was not established.

## Next phase

P04 will enforce a red warning whenever RDAP data
is available but the owner cannot be identified.

Complete RDAP lookup failures will remain gray.

Owner anonymization and incomplete-response handling
will receive dedicated regression tests.

## Conclusion

P03 Thunderbird integration and cache persistence
are qualified for the tested scenarios.

This is an experimental baseline, not a production-ready
phishing detection solution.
