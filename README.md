# DNS Health Monitor

The code behind **https://dns.getstat.dev**, a free site that does two things:

- **Country-code DNS log**: records changes to the DNS servers behind every country-code domain, such as `.gh` and `.uk`, and behind more than 1,100 well-known domains under them, such as `google.com.gh`. It labels the changes that look like a possible hijack.
- **DNS server health**: checks whether more than 130 public DNS servers are answering, and how quickly.

You can also run the original shell script, `dns_health.sh`, [on your own computer](#-running-the-script-yourself).

What changed and when is in the [change log](CHANGELOG.md).

## 🌍 Country-code DNS log

In September 2026, attackers changed DNS records under `.gh`, `.sl` and `.as` and obtained valid certificates for well-known domains, [according to Google](https://blog.google/security/chromes-response-to-recent-cctld-registry-hijacks/). This log keeps a public record of changes like those, so researchers have something to check them against.

| What | How often | Source |
|------|-----------|--------|
| The servers behind every country code | Every hour | The public [root zone](https://www.iana.org/domains/root/files) |
| The servers behind the domains in `names.txt` | Every 15 minutes | Each country code's own DNS servers |
| Certificates for those domains | A few domains every 15 minutes, starting with any that changed in the last 7 days | Public certificate logs, through [SSLMate](https://sslmate.com/ct_search_api/) |

### How changes are labeled

A change is **suspicious** if it matches any of these rules, and **routine** if it doesn't:

- **Full replacement**: every name server is replaced at once, and none of the old addresses are still in use. Moves between servers already known for the same brand don't count.
- **Brand leaves home**: a big brand's domain points to a server never seen for that brand before. A brand moving in five or more country codes at once doesn't count.
- **Moving together**: two or more unrelated domains in one country code move to the same new servers within 24 hours.
- **Quick reversal**: the change is undone within 7 days. Both changes are marked.
- **Unexpected certificate**: within 7 days of a change, the domain gets a certificate from an issuer not seen for it before.

The labels are automatic, and nobody reviews them. "Suspicious" doesn't mean that anyone was hacked. The log can miss domains that aren't on the list, and changes that are made and undone between two checks.

### Getting the data

Everything is free to download, with no account. The full list is at https://dns.getstat.dev/#data, the [format guide](https://dns.getstat.dev/#format) explains every field, and the [FAQ](https://dns.getstat.dev/#faq) covers the rest. All times are in UTC.

- DNS change log: [CSV](https://api.getstat.dev/data/changes.csv) or [JSON](https://api.getstat.dev/data/changes.json)
- Change alerts, suspicious only: [RSS](https://api.getstat.dev/feeds/suspicious.xml) or [JSON](https://api.getstat.dev/feeds/suspicious.json)
- Change alerts, all: [RSS](https://api.getstat.dev/feeds/all.xml) or [JSON](https://api.getstat.dev/feeds/all.json)

The data is released under [CC0](https://creativecommons.org/publicdomain/zero/1.0/) and provided as-is. It may be wrong or incomplete, so check it yourself before relying on it. Credit is welcome but not required.

## ☁️ How the site works

Scheduled AWS Lambda functions in Oregon (`us-west-2`) do the checks. They all run from one container image (`Dockerfile`), and a push to `main` deploys them and checks that each one runs.

| File | What it does |
|------|--------------|
| `handler.py` | Checks every server in `servers.txt` every 15 minutes with `dig`. A server that doesn't answer gets two more tries, a few seconds apart, before it counts as DOWN. Results are kept in DynamoDB for 7 days. |
| `zone_check.py` | Reads the root zone every hour and records changes to the country codes in a private S3 bucket. |
| `name_check.py` | Asks about the domains in `names.txt` every 15 minutes. If an answer changes, it asks every server for that country code before recording it. |
| `certificates.py` | Looks up certificates. It runs as part of `name_check.py`. |
| `api.py` | Serves the results, feeds and downloads at `https://api.getstat.dev`. |
| `public/` | The website, a static page that loads its data from the API. Its fonts, IBM Plex, are included under the SIL Open Font License. |

### Trying the checks on your own computer

You need `dig` and a recent version of Python 3. The site uses 3.14.

```bash
python3 zone_check.py
python3 name_check.py
```

They save to a local `zone-data` folder unless `BUCKET_NAME` is set. Certificate lookups are skipped unless `SSLMATE_KEY` holds an SSLMate API key.

To run the tests:

```bash
python3 -m unittest discover tests
```

## 🐚 Running the script yourself

`dns_health.sh` checks the servers in `servers.txt` and writes its own HTML page and history file. It works on Linux (using `dig`) and OpenBSD (using `drill`), and doesn't use AWS or the country-code log.

### 📋 Requirements
- Linux (Ubuntu, Debian, etc.) or OpenBSD
- One of the following DNS query tools:
  - `dig` (dnsutils package) - preferred for Ubuntu/Debian
  - `drill` - standard on OpenBSD

#### Permissions
- Write access to the output directory (default: `/var/www/htdocs/dns/`)
- Write access to current directory for history file

### 🚀 Installation

#### Ubuntu/Debian

```bash
# Install dig (if not already installed)
sudo apt update
sudo apt install dnsutils

# Clone the repository
git clone https://github.com/edgevolt/dns-health-monitor.git
cd dns-health-monitor

# Make the script executable
chmod +x dns_health.sh
```

#### OpenBSD

```bash
# drill is included by default

# Clone the repository
git clone https://github.com/edgevolt/dns-health-monitor.git
cd dns-health-monitor

# Make the script executable
chmod +x dns_health.sh
```

### 💻 Usage

#### Basic Usage

```bash
# Run the health check (requires sudo for default output location)
sudo ./dns_health.sh
```

#### Custom Output Location

You can modify the output location by editing these variables in the script:

```bash
OUTPUT_FILE="/path/to/your/output/index.html"
HISTORY_FILE="/path/to/your/dns_history.log"
```

#### Automated Monitoring

Set up a cron job for regular monitoring:

```bash
# Edit crontab
crontab -e

# Run every hour
0 * * * * /path/to/dns_health.sh

# Run every 15 minutes
*/15 * * * * /path/to/dns_health.sh

# Run daily at 2 AM
0 2 * * * /path/to/dns_health.sh
```

### 📊 Understanding the Output

The script generates an HTML report with the following columns:

| Column | Description |
|--------|-------------|
| **Provider** | DNS service provider name |
| **Category** | Type of service (Public DNS, Security, etc.) |
| **Nameserver** | DNS server hostname |
| **IP Address** | Server IP address |
| **State** | Current status (UP/DOWN) |
| **Latest** | Most recent query latency |
| **Min** | Minimum recorded latency |
| **Avg** | Average latency across all checks |
| **Max** | Maximum recorded latency |
| **Trend** | Visual history of last 10 checks |

#### Trend Legend

The ASCII trend shows the last 10 health checks:

- `.` - Excellent (< 20ms)
- `+` - Good (< 50ms)
- `*` - Fair (< 100ms)
- `!` - Poor (> 100ms)
- `X` - Down (timeout/error)

Example: `..+.+.*+..` indicates mostly excellent performance with one fair response

### 🔧 Customization

#### Adding Custom DNS Servers

Add a line to `servers.txt` for each DNS server:

```bash
MyDNS|Custom|my.dns.server.com|192.168.1.1
```

Format: `Provider|Category|Nameserver_Name|IP_Address`

#### Adjusting History Length

The script keeps the last 10 runs by default. To change this, modify the calculation in the script:

```bash
# Currently: keeps 10 runs
max_history_lines=$((num_servers * 10))

# Example: keep 20 runs
max_history_lines=$((num_servers * 20))
```

#### Timeout Settings

The script uses a 2-second timeout for DNS queries. To adjust:

For `dig`:
```bash
result=$(dig @$ip example.com +noall +stats +time=5 +tries=1 2>/dev/null | grep "Query time:" | awk '{print $4}')
```

For `drill`:
```bash
# Note: drill timeout is system-dependent
```

### 📁 Output Files

- **index.html** - HTML report with current status and historical data
- **dns_history.log** - Raw data log in pipe-delimited format

### 🐛 Troubleshooting

#### "No internet connection detected"
- Verify your network connection
- Check firewall rules for ICMP (ping) traffic

#### "Neither 'dig' nor 'drill' found"
```bash
# Ubuntu/Debian
sudo apt install dnsutils

# OpenBSD: drill is included by default
```

#### Permission Denied
```bash
# Run with sudo or change output directory
sudo ./dns_health.sh

# OR modify the script to use a user-writable location
OUTPUT_FILE="$HOME/dns_report.html"
HISTORY_FILE="$HOME/dns_history.log"
```

#### Some servers show as DOWN
- This is expected - not all DNS servers respond to queries from all locations
- Some servers may be geo-restricted or have rate limiting
- The script uses `example.com` as a test query

## 🤝 Contributing

This project does not accept pull requests. To suggest a DNS server or report a bug, please open an issue.

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

Copyright (c) 2026 Mike Berggren

## 🙏 Acknowledgments

- DNS server lists compiled from public sources
- Inspired by the need for transparent DNS monitoring

## 📧 Contact

For questions or suggestions, please open an issue on GitHub.

---

**Note**: This script is for monitoring purposes only. Always respect the terms of service of DNS providers and avoid excessive queries that could be considered abusive.
