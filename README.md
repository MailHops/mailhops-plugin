# MailHops Thunderbird Plugin
[www.MailHops.com](https://www.mailhops.com)

<img src="https://www.mailhops.com/images/logos/logo.png" alt="MailHops logo" title="MailHops" align="right" />

MailHops is an email route API. It does a few things:

1. Returns the route an email took based on the Received header IP addresses
1. Shows you a map an email took based on the Received header IP addresses
1. Shows the weather of the sender when you provide a [OpenWeatherMap](https://openweathermap.org/api) API key.
1. Will tag and mark messages as Junk if the travel time is too long.
1. Performs DNSBL check on messages.
1. Shows DKIM and SPF Authentication results.

### Sender domain security analysis

MailHops supplements its existing route analysis with
Registration Data Access Protocol (RDAP) information
about the sender's registrable domain.

The additional information includes:

- Domain registration date and age.
- Registrant organization or owner, when disclosed.
- Registrar information.
- Registration changes and locally observed ownership changes.
- A domain risk indicator and explanatory reasons.
- Structured SPF, DKIM and DMARC authentication results.

The analysis uses the bundled Public Suffix List and
IANA RDAP bootstrap data to locate the appropriate
registration service.

RDAP results are cached locally to reduce network
traffic and provide responsive message navigation.
The persistent cache survives Thunderbird restarts.

#### Understanding the risk indicator

| Indicator | Meaning |
| --- | --- |
| Gray | Analysis pending or insufficient information. |
| Green | No elevated risk detected by the available checks. |
| Yellow | Warning or uncertainty requiring attention. |
| Orange | Elevated risk requiring particular attention. |
| Red | High risk according to the configured analysis policy. |

The RDAP policy treats an unidentified domain owner
as a high-risk signal. Legitimate domains may also
withhold registration information for privacy reasons.

A green indicator does not establish that a message
is authentic or safe.

Successful SPF, DKIM or DMARC results for a suspicious
domain do not override a high-risk RDAP result.

Authentication results are extracted from message
headers. Their provenance is not independently
verified by this extension.

RDAP cannot reliably establish historical ownership
before the first observation. Registration updates
and transfers do not necessarily indicate an actual
change of owner.

See [RDAP security analysis](docs/rdap-security.md)
for technical details, limitations and test instructions.

### MailHops Message View

<img src="images/screenshot-tb78-view.png" alt="MailHops Message View" title="MailHops Message View" style="border-radius: 10px; border: 1px solid #777;" width="300" />

### MailHops Route Map

<img src="images/screenshot-map.png" alt="MailHops Route Map" title="MailHops Route Map" style="border-radius: 10px; border: 1px solid #777;" width="300"/>

### MailHops Options

<img src="images/screenshot-tb78-preferences.png" alt="MailHops Options" title="MailHops Options" style="border-radius: 10px; border: 1px solid #777;" width="300"/>

### MailHops Dashboard

<img src="images/screenshot-dashboard.png" alt="MailHops Dashboard" title="MailHops Dashboard" style="border-radius: 10px; border: 1px solid #777;" width="300"/>

### Editing the code
1. After you make changes you can run the [build.sh](build.sh) script
1. Open Postbox or Thunderbird and goto Tools->Add-ons and "Install Add-on From File..."
1. Choose mailhops.xpi from build script

```sh
$ chmod +x build.sh
$ ./build.sh
```

### MailHops API
- [https://github.com/mailhops](https://github.com/mailhops)

### Download
- [Download this plugin from Mozilla](https://addons.mozilla.org/en-US/thunderbird/addon/mailhops/)
