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
