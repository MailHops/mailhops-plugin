# MailHops Privacy Policy

MailHops parses IP addresses from the Received headers to send to the MailHops service.  Please see the MailHops privacy policy for more details. [https://www.mailhops.com/privacy/](https://www.mailhops.com/privacy)


## RDAP sender domain analysis

When a message is displayed, the extension extracts
the sender domain locally using Thunderbird's mailbox
parser and the bundled Public Suffix List.

Only the registrable domain is submitted to the
appropriate RDAP registry and, when necessary, to
a supported registrar over HTTPS.

The RDAP feature does not transmit the sender's
complete email address, message subject, message body,
attachments or embedded URLs.

RDAP providers may receive the queried domain, the
user's public IP address and ordinary HTTPS request
metadata. Their own privacy policies and terms apply.

RDAP results, lookup timestamps and observed changes
in registration information are cached locally in
Thunderbird extension storage.

The RDAP feature does not automatically move, delete,
mark messages as junk or open links contained in
messages.

RDAP information is an additional security signal.
It does not establish the identity of the actual
sender or guarantee that a message is legitimate.

## Authentication result analysis

SPF, DKIM and DMARC results are extracted from message
headers and analyzed locally.

The authentication analysis does not independently
verify cryptographic signatures or establish the
provenance of Authentication-Results headers.

The new authentication analysis does not introduce
additional external requests containing message
headers or message content.

## RDAP network access

RDAP requests use HTTPS and are restricted by the
extension's endpoint validation rules.

The extension relies on RDAP providers allowing
cross-origin requests through CORS. It does not
request blanket host access to RDAP providers.

Some providers may restrict access or withhold
registration information.

Registration data is used as a security signal,
not as proof of the identity or intentions of
the actual message sender.

The existing MailHops route API remains a separate
feature with its own data processing requirements.
