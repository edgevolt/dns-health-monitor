# DNS Health Monitor

A portable shell script that monitors the health and performance of 150+ DNS servers across multiple categories including public DNS, security-focused DNS, family safety filters, privacy-focused services, and infrastructure providers.

## 🌟 Features

- **Comprehensive Coverage**: Monitors DNS servers from major providers including:
  - Public DNS (Google, Cloudflare, Quad9)
  - Security-focused DNS (OpenDNS, Cloudflare Security, DNS0.EU)
  - Family Safety filters (CleanBrowsing, OpenDNS Family Shield)
  - Privacy-focused DNS (AdGuard, Mullvad, ControlD)
  - Cloud providers (AWS Route53, Azure DNS, Google Cloud)
  - ISP/Carrier DNS servers
  - Web hosting and managed DNS services

- **Cross-Platform**: Works on both Ubuntu (using `dig`) and OpenBSD (using `drill`)

- **Real-time Monitoring**: Tests DNS resolution latency for each server

- **Historical Trends**: Tracks performance over time with ASCII trend visualization

- **Static HTML Output**: Generates a clean, pre-formatted HTML page for easy viewing

- **Smart Rotation**: Automatically maintains a rolling history of the last 10 check runs

- **Network Safety**: Validates internet connectivity before running checks

## 📋 Requirements

### System Requirements
- Linux (Ubuntu, Debian, etc.) or OpenBSD
- One of the following DNS query tools:
  - `dig` (dnsutils package) - preferred for Ubuntu/Debian
  - `drill` - standard on OpenBSD

### Permissions
- Write access to the output directory (default: `/var/www/htdocs/dns/`)
- Write access to current directory for history file

## 🚀 Installation

### Ubuntu/Debian

```bash
# Install dig (if not already installed)
sudo apt update
sudo apt install dnsutils

# Clone the repository
git clone https://github.com/YOUR-USERNAME/dns-health-monitor.git
cd dns-health-monitor

# Make the script executable
chmod +x dns_health.sh
```

### OpenBSD

```bash
# drill is included by default

# Clone the repository
git clone https://github.com/YOUR-USERNAME/dns-health-monitor.git
cd dns-health-monitor

# Make the script executable
chmod +x dns_health.sh
```

## 💻 Usage

### Basic Usage

```bash
# Run the health check (requires sudo for default output location)
sudo ./dns_health.sh
```

### Custom Output Location

You can modify the output location by editing these variables in the script:

```bash
OUTPUT_FILE="/path/to/your/output/index.html"
HISTORY_FILE="/path/to/your/dns_history.log"
```

### Automated Monitoring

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

## 📊 Understanding the Output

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

### Trend Legend

The ASCII trend shows the last 10 health checks:

- `.` - Excellent (< 20ms)
- `+` - Good (< 50ms)
- `*` - Fair (< 100ms)
- `!` - Poor (> 100ms)
- `X` - Down (timeout/error)

Example: `..+.+.*+..` indicates mostly excellent performance with one fair response

## 🔧 Customization

### Adding Custom DNS Servers

Edit the `SERVERS` variable in the script to add your own DNS servers:

```bash
SERVERS="
...existing servers...
MyDNS|Custom|my.dns.server.com|192.168.1.1
"
```

Format: `Provider|Category|Nameserver_Name|IP_Address`

### Adjusting History Length

The script keeps the last 10 runs by default. To change this, modify the calculation in the script:

```bash
# Currently: keeps 10 runs
max_history_lines=$((num_servers * 10))

# Example: keep 20 runs
max_history_lines=$((num_servers * 20))
```

### Timeout Settings

The script uses a 2-second timeout for DNS queries. To adjust:

For `dig`:
```bash
result=$(dig @$ip example.com +noall +stats +time=5 +tries=1 2>/dev/null | grep "Query time:" | awk '{print $4}')
```

For `drill`:
```bash
# Note: drill timeout is system-dependent
```

## 📁 Output Files

- **index.html** - HTML report with current status and historical data
- **dns_history.log** - Raw data log in pipe-delimited format

## 🐛 Troubleshooting

### "No internet connection detected"
- Verify your network connection
- Check firewall rules for ICMP (ping) traffic

### "Neither 'dig' nor 'drill' found"
```bash
# Ubuntu/Debian
sudo apt install dnsutils

# OpenBSD: drill is included by default
```

### Permission Denied
```bash
# Run with sudo or change output directory
sudo ./dns_health.sh

# OR modify the script to use a user-writable location
OUTPUT_FILE="$HOME/dns_report.html"
HISTORY_FILE="$HOME/dns_history.log"
```

### Some servers show as DOWN
- This is expected - not all DNS servers respond to queries from all locations
- Some servers may be geo-restricted or have rate limiting
- The script uses `example.com` as a test query

## 🤝 Contributing

Contributions are welcome! Here are some ways you can help:

- Add more DNS servers to the list
- Improve cross-platform compatibility
- Add support for DoH (DNS over HTTPS) testing
- Create graphical visualizations
- Add export formats (JSON, CSV, etc.)

Please submit pull requests or open issues for bugs and feature requests.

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
