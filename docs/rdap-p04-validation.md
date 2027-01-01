# P04 - RDAP owner policy validation

Validation date: 2026-12-28

## 1. Objective

Correct the sender-domain risk assessment when the
registrant is anonymous, hidden or not identified.

An incomplete RDAP response must not downgrade an
unidentified registrant from red to orange.

A complete absence of RDAP data remains distinguishable
from a successful response with an unidentified owner.

## 2. Reference baseline

Branch: feature/rdap-domain-info

P03 commit:

    fbc3dd51b5fe8c68ab6e7d33041c6f82923ade78

Upstream master:

    151c08bb88f50cbae3d6b3f2623ee3475f8e9c01

The P03 package and validation report were archived
and their SHA256 checksums verified.

## 3. Implementation

Modified files:

- js/rdap.js
- js/rdap-service.js
- js/rdap-cache.js

New regression test:

- tests/test-rdap-owner-policy.js

Changes include:

- Recognition of anonymous registrant placeholders.
- Normalization of legacy cached owner information.
- Strict red risk assessment for unidentified owners.
- Preservation of incomplete-response diagnostics.
- Normalized owner comparison in change history.
- Normalized owner status in cache TTL selection.

No persistent cache migration is required.

Existing cached records are normalized when interpreted.

No new network requests, host permissions or runtime
dependencies were introduced by P04.

## 4. Automated validation

The new owner-policy suite contains 31 tests.

Against the P03 baseline:

- 18 passed.
- 13 failed.

Against P04:

- 31 passed.
- 0 failed.

Full regression results:

- 20 test suites.
- 308 tests passed.
- 0 tests failed.
- 36 JavaScript syntax checks passed.
- No live HTTPS requests during regression testing.

## 5. Thunderbird validation

Environment:

- Debian 13.
- Thunderbird 153.9.0esr.
- MailHops 4.5.0 experimental RDAP extension.
- Temporary extension installation.

Seven reference cases were validated:

| Domain | P03 | P04 |
| --- | --- | --- |
| secureacces.fr | Green | Red |
| cajungrown.com | Orange | Red |
| tmallhorse.com | Orange | Red |
| agirh.fr | Yellow | Yellow |
| wechselplaner.de | Gray | Gray |
| sunandreams.com | Red | Red |
| socgen.com | Green | Green |

All seven cases matched the expected P04 policy.

The three known P03 owner-policy anomalies were corrected.

## 6. Legacy cache compatibility

The existing secureacces.fr cache entry was reused.

Verified values:

    lastAttempt = 1798471946053
    lastChecked = 1798471946053
    expiresAt   = 1799076746053
    expired     = false
    preserved   = true
    history     = []

The legacy anonymous owner was interpreted as hidden.

The red badge was displayed without changing the
recorded lookup timestamps or creating a false
ownership-change event.

## 7. Additional real-world spam campaign

Sixteen additional messages identified by the tester
as spam or suspected phishing were examined.

Results:

| RDAP badge | Count | Percentage |
| --- | ---: | ---: |
| Red | 8 | 50.00% |
| Gray | 5 | 31.25% |
| Green | 3 | 18.75% |
| Total | 16 | 100.00% |

All observed results were consistent with the
implemented RDAP policy.

Combined manual functional validation:

- 7 reference cases.
- 16 additional message cases.
- 23 conforming observations.
- No P04 regression observed.

These are message-level observations, not necessarily
independent domains.

The 50% red-badge rate describes this small selected
sample only. It is not a general spam detection rate.

A representative legitimate-message corpus is still
required to measure false-positive rates.

## 8. Performance

Previously measured P04 cache benchmarks:

| Operation | P95 |
| --- | ---: |
| Cache peek | 0.057 ms |
| Cached analysis | 0.087 ms |
| Storage access | 0.084 ms |

One thousand cached operations generated no additional
network requests in the regression benchmark.

During the real-world Thunderbird campaign, the tester
reported no noticeable slowdown and no application
blocking or freezing.

This is a qualitative observation, not a measured
end-to-end network latency distribution.

## 9. Package validation

Package:

    mailhops-rdap.xpi

SHA256:

    4721986b186a55b8d24375ba13253fd39f5e228bf32402e52389c2948ee703f1

Package contents:

- 327 files.
- Same manifest as P03.
- Same background script list as P03.
- Same permissions as P03.
- Only three JavaScript package files changed.

ZIP integrity verification passed.

The P03 backup remains intact.

## 10. Known limitations

RDAP domain registration information does not
authenticate a sender or a message.

Observed limitations include:

- Spoofing of established legitimate domains.
- Potential misuse of legitimate registered domains.
- Unsupported TLDs, including DE, ES and EU.
- Repeated suspicious messages using different
  subdomains of the same registrable domain.
- Phishing messages containing telephone numbers
  rather than hyperlinks.
- Authentication failures not reflected in the
  current RDAP-only badge.

A green RDAP badge must not be interpreted as proof
that a message is legitimate.

The existing MailHops service also displayed rate-limit
errors during testing. These are separate from the
RDAP owner-policy assessment.

The current extension remains experimental.

## 11. Proposed next development priorities

P05:

- Trusted Authentication-Results parsing.
- SPF, DKIM and DMARC assessment.
- Domain alignment.
- Combined risk assessment.

P06:

- Persistent local domain blocklist.
- Registrable-domain matching.
- Manual addition and removal.

P07:

- Reply-To analysis.
- Disposable email domain detection.
- Local disposable-domain dataset.

P08:

- Local extraction of message links.
- RDAP assessment of link domains.
- No navigation to extracted URLs.

P09:

- Additional RDAP and WHOIS coverage.
- Registry-specific access and retention constraints.

P10:

- Local message-content analysis.
- Telephone-number extraction and local blocklist.

P11:

- Direct display of owner and domain age.
- Reduced dependence on opening the details popup.

Priorities may be revised as validation progresses.

## 12. Conclusion

P04 corrects the three observed P03 owner-policy
anomalies while preserving legacy cache compatibility.

Automated regression and manual Thunderbird validation
support acceptance of the P04 owner-policy correction.

No noticeable performance degradation was reported
during the manual spam campaign.

Further development is required before the extension
can be considered a comprehensive phishing detector.
