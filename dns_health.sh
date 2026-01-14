#!/bin/sh

# dns_health.sh
# Portable shell script to check DNS server health and generate a static HTML page.
# Compatible with Ubuntu (dig) and OpenBSD (drill).

OUTPUT_FILE="/var/www/htdocs/dns/index.html"
HISTORY_FILE="dns_history.log"
TIMESTAMP=$(date -u "+%Y-%m-%d %H:%M:%S")
VERSION="v1.0 (Last Modified: 2025-12-06)"

# List of DNS Servers to check
# Format: "Provider_Name|Category|Nameserver_Name|IP_Address"
SERVERS="
Google|Public DNS|dns.google|8.8.8.8
Google|Public DNS|dns.google|8.8.4.4
Cloudflare|Public DNS|one.one.one.one|1.1.1.1
Cloudflare|Public DNS|one.one.one.one|1.0.0.1
Quad9|Security|dns9.quad9.net|9.9.9.9
Quad9|Security|dns.quad9.net|149.112.112.112
Cloudflare Security|Security|security.cloudflare-dns.com|1.1.1.2
Cloudflare Security|Security|security.cloudflare-dns.com|1.0.0.2
CIRA Protected|Security|protected.canadianshield.cira.ca|149.112.121.20
DNS0.EU|Security|dns0.eu|193.110.81.0
SafeDNS|Security|dns1.safedns.com|195.46.39.39
SafeDNS|Security|dns2.safedns.com|195.46.39.40
OpenDNS|Security|dns.opendns.com|208.67.222.222
OpenDNS|Security|dns.opendns.com|208.67.220.220
Fortinet|Security Vendor|ns-a1.fortinet.com|52.41.128.72
Fortinet|Security Vendor|ns3.fortinet.com|208.91.113.63
Akamai|Security Vendor|a5-66.akam.net|95.100.168.66
Akamai|Security Vendor|a1-184.akam.net|193.108.91.184
CleanBrowsing|Family Safety|security-filter-dns.cleanbrowsing.org|185.228.168.9
CleanBrowsing|Family Safety|security-filter-dns2.cleanbrowsing.org|185.228.169.9
Cloudflare Family|Family Safety|family.cloudflare-dns.com|1.1.1.3
Cloudflare Family|Family Safety|family.cloudflare-dns.com|1.0.0.3
OpenDNS Family|Family Safety|familyshield.opendns.com|208.67.222.123
OpenDNS Family|Family Safety|familyshield.opendns.com|208.67.220.123
AdGuard Family|Family Safety|family.adguard-dns.com|94.140.14.15
AdGuard Family|Family Safety|family.adguard-dns.com|94.140.15.16
CIRA Family|Family Safety|family.canadianshield.cira.ca|149.112.121.30
DNS0.EU Kids|Family Safety|kids.dns0.eu|193.110.81.9
AdGuard|Privacy|dns.adguard-dns.com|94.140.14.14
AdGuard|Privacy|dns.adguard-dns.com|94.140.15.15
ControlD|Privacy|p0.freedns.controld.com|76.76.2.0
ControlD|Privacy|s0.freedns.controld.com|76.76.10.0
Mullvad|Privacy|doh.mullvad.net|194.242.2.2
Mullvad|Privacy|adblock.doh.mullvad.net|194.242.2.3
CIRA Private|Privacy|private.canadianshield.cira.ca|149.112.121.10
Samsung|Consumer Electronics|dns-gi1.samsung.com|203.241.132.185
Samsung|Consumer Electronics|dnssm.samsung.com|203.241.132.51
LG|Consumer Electronics|prmns.lg.co.kr|165.243.5.15
LG|Consumer Electronics|secns.lg.co.kr|27.122.242.230
Panasonic|Consumer Electronics|ns5.panasonic.com|140.212.161.21
Panasonic|Consumer Electronics|ns7.panasonic.com|140.212.97.21
Sharp|Consumer Electronics|ns1.sharp.com|199.164.159.28
Sharp|Consumer Electronics|ns2.sharp.com|199.164.160.25
NextDNS|Ad-Blocking|dns1.nextdns.io|45.90.28.190
NextDNS|Ad-Blocking|dns2.nextdns.io|45.90.30.190
DNSForge.de|Ad-Blocking|dnsforge.de|176.9.93.198
DNSForge.de|Ad-Blocking|secondary.dnsforge.de|176.9.1.117
GoDaddy|Registrar|cns1.godaddy.com|97.74.96.100
GoDaddy|Registrar|cns2.godaddy.com|173.201.64.100
GoDaddy|Registrar|cns3.godaddy.com|97.74.97.102
GoDaddy|Registrar|cns4.godaddy.com|173.201.65.102
Namecheap|Registrar|edns1.registrar-servers.com|51.89.217.44
Namecheap|Registrar|edns2.registrar-servers.com|51.222.46.83
Tucows|Registrar|ns1.tucows.com|216.40.47.233
Tucows|Registrar|ns2.tucows.com|64.98.148.121
Tucows|Registrar|ns3.tucows.com|216.40.47.234
Gandi|Registrar|dns1.gandi.net|217.70.177.45
Gandi|Registrar|dns2.gandi.net|217.70.183.211
Gandi|Registrar|dns3.gandi.net|217.70.184.14
Gandi|Registrar|dns4.gandi.net|217.70.186.184
IONOS|Registrar|ns-1and1.ui-dns.com|217.160.82.200
IONOS|Registrar|ns-1and1.ui-dns.biz|217.160.81.200
Spamhaus|DNS Blocklist|musashi.spamhaus.org|162.159.25.27
Spamhaus|DNS Blocklist|hideyoshi.spamhaus.org|162.159.24.35
DNSWL|DNS Blocklist|zone-ns1.dnswl.org|168.119.229.146
DNSWL|DNS Blocklist|zone-ns2.dnswl.org|94.130.169.93
DNSWL|DNS Blocklist|zone-ns3.dnswl.org|178.79.182.197
DNSWL|DNS Blocklist|zone-ns4.dnswl.org|173.255.240.115
SpamRats|DNS Blocklist|ns.linuxmagic.com|104.128.145.1
SpamRats|DNS Blocklist|ns2.linuxmagic.com|104.128.145.65
SpamRats|DNS Blocklist|ns3.linuxmagic.com|65.39.244.13
Level3|ISP/Carrier|a.resolvers.level3.net|4.2.2.1
Level3|ISP/Carrier|b.resolvers.level3.net|4.2.2.2
Level3|ISP/Carrier|c.resolvers.level3.net|4.2.2.3
Level3|ISP/Carrier|d.resolvers.level3.net|4.2.2.4
Level3|ISP/Carrier|e.resolvers.level3.net|4.2.2.5
Level3|ISP/Carrier|f.resolvers.level3.net|4.2.2.6
Verisign|Public DNS|rec1pubns1.ultradns.net|64.6.64.6
Verisign|Public DNS|rec1pubns2.ultradns.net|64.6.65.6
DNS.WATCH|Public DNS|resolver2.dns.watch|84.200.70.40
Yandex|Public DNS|dns.yandex.ru|77.88.8.8
Yandex|Public DNS|secondary.dns.yandex.ru|77.88.8.1
Neustar|Public DNS|rdns1.ultradns.net|156.154.70.1
Neustar|Public DNS|rdns2.ultradns.net|156.154.71.1
AWS Route53|Cloud Provider|ns-1024.awsdns-00.org|205.251.196.0
AWS Route53|Cloud Provider|ns-512.awsdns-00.net|205.251.194.0
AWS Route53|Cloud Provider|ns-1536.awsdns-00.co.uk|205.251.198.0
AWS Route53|Cloud Provider|ns-81.awsdns-10.com|205.251.192.81
AWS Route53|Cloud Provider|ns-659.awsdns-18.net|205.251.194.147
Azure DNS|Cloud Provider|ns1-01.azure-dns.com|13.107.236.1
Azure DNS|Cloud Provider|ns2-01.azure-dns.net|150.171.21.1
Azure DNS|Cloud Provider|ns3-01.azure-dns.org|204.14.183.1
Azure DNS|Cloud Provider|ns4-01.azure-dns.info|208.84.5.1
Google Cloud|Cloud Provider|ns1.google.com|216.239.32.10
Google Cloud|Cloud Provider|ns2.google.com|216.239.34.10
Google Cloud|Cloud Provider|ns3.google.com|216.239.36.10
Google Cloud|Cloud Provider|ns4.google.com|216.239.38.10
Oracle Cloud|Cloud Provider|ns1.p201.dns.oraclecloud.net|108.59.166.201
Oracle Cloud|Cloud Provider|ns2.p201.dns.oraclecloud.net|108.59.168.201
IBM Cloud|Cloud Provider|ns1.softlayer.com|67.228.254.4
IBM Cloud|Cloud Provider|ns2.softlayer.com|67.228.255.5
Comcast|ISP/Carrier|dns101.comcast.net|69.252.250.103
Comcast|ISP/Carrier|dns102.comcast.net|68.87.85.132
NTT|ISP/Carrier|auth21.ns.gin.ntt.net|129.250.35.230
NTT|ISP/Carrier|auth22.ns.gin.ntt.net|129.250.35.251
Google Fiber|ISP/Carrier|ns-cloud-a1.googledomains.com|216.239.32.106
Google Fiber|ISP/Carrier|ns-cloud-a2.googledomains.com|216.239.34.106
Cox|ISP/Carrier|ns.east.cox.net|68.1.16.108
Cox|ISP/Carrier|ns.west.cox.net|68.111.106.68
Altafiber|ISP/Carrier|ns1.cinbell.com|161.155.111.57
Altafiber|ISP/Carrier|ns2.cinbell.com|161.155.111.59
MetroNet|ISP/Carrier|ns1.qservco.com|206.225.75.131
MetroNet|ISP/Carrier|ns2.qservco.com|152.117.70.210
T-Mobile|ISP/Carrier|ns10.tmobileus.net|208.54.99.244
AT&T|ISP/Carrier|dns1.att.net|68.94.156.1
AT&T|ISP/Carrier|dns2.att.net|68.94.157.1
Windstream|ISP/Carrier|ns5-auth.windstream.net|172.64.52.11
Windstream|ISP/Carrier|ns6-auth.windstream.net|172.64.53.106
Midco|ISP/Carrier|dns3-410.midco.net|24.220.0.100
Midco|ISP/Carrier|dns4.midco.net|24.220.134.26
Spectrum|ISP/Carrier|ns1.charter.com|24.216.90.1
Spectrum|ISP/Carrier|ns2.charter.com|24.216.90.2
Spectrum|ISP/Carrier|dns1.rr.com|69.134.7.5
Spectrum|ISP/Carrier|dns2.rr.com|69.134.147.5
Bluehost|Web Hosting|ns1.bluehost.com|162.159.24.80
Bluehost|Web Hosting|ns2.bluehost.com|162.159.25.175
HostGator|Web Hosting|ns1.hostgator.com|162.214.129.149
HostGator|Web Hosting|ns3.hostgator.com|192.185.5.3
DreamHost|Web Hosting|ns1.dreamhost.com|162.159.26.14
DreamHost|Web Hosting|ns2.dreamhost.com|162.159.26.81
DreamHost|Web Hosting|ns3.dreamhost.com|162.159.27.84
Squarespace|Web Hosting|ns01.squarespacedns.com|45.54.22.1
Squarespace|Web Hosting|ns02.squarespacedns.com|45.54.22.65
Squarespace|Web Hosting|ns03.squarespacedns.com|45.54.22.129
Squarespace|Web Hosting|ns04.squarespacedns.com|45.54.22.193
DNSimple|Managed DNS|ns1.dnsimple.com|162.159.24.4
DNSimple|Managed DNS|ns2.dnsimple.com|199.247.153.53
DNSimple|Managed DNS|ns3.dnsimple.com|162.159.26.4
DNSimple|Managed DNS|ns4.dnsimple.com|199.247.155.53
DNS Made Easy|Managed DNS|ns1.dnsmadeeasy.com|208.80.124.2
DNS Made Easy|Managed DNS|ns2.dnsmadeeasy.com|208.80.126.2
DNS Made Easy|Managed DNS|ns3.dnsmadeeasy.com|208.80.125.2
DNS Made Easy|Managed DNS|ns4.dnsmadeeasy.com|208.80.127.2
Constellix|Managed DNS|ns11.constellix.com|96.45.80.1
Constellix|Managed DNS|ns21.constellix.com|46.31.236.1
Constellix|Managed DNS|ns31.constellix.com|43.247.170.1
"

# Check Internet Connectivity
# Prevents generating a report full of "DOWN" statuses if the local network is offline.
OS="$(uname -s)"
if [ "$OS" = "OpenBSD" ]; then
    PING_FLAGS="-c 1 -w 2"
else
    # Linux (and others defaulting to -W for timeout)
    PING_FLAGS="-c 1 -W 2"
fi

if ! ping $PING_FLAGS 1.1.1.1 >/dev/null 2>&1 && ! ping $PING_FLAGS 8.8.8.8 >/dev/null 2>&1; then
    echo "Error: No internet connection detected. Aborting health check." >&2
    exit 1
fi

# Determine which tool to use
if command -v dig >/dev/null 2>&1; then
    TOOL="dig"
elif command -v drill >/dev/null 2>&1; then
    TOOL="drill"
else
    echo "Error: Neither 'dig' nor 'drill' found." >&2
    exit 1
fi

# Ensure history file exists
touch "$HISTORY_FILE"

# Function to perform DNS check
# Returns: latency_in_ms (or "DOWN")
check_dns() {
    ip=$1
    if [ "$TOOL" = "dig" ]; then
        result=$(dig @$ip example.com +noall +stats +time=2 +tries=1 2>/dev/null | grep "Query time:" | awk '{print $4}')
    else
        result=$(drill @$ip example.com 2>/dev/null | grep "Query time:" | awk '{print $4}')
    fi

    if [ -n "$result" ]; then
        echo "$result"
    else
        echo "DOWN"
    fi
}

# Function to generate ASCII trend (Last 10)
get_trend() {
    target_ip=$1
    grep "|${target_ip}|" "$HISTORY_FILE" | tail -n 10 | awk -F'|' '
    {
        lat=$4
        if (lat == "DOWN") {
            printf "X"
        } else if (lat < 20) {
            printf "."
        } else if (lat < 50) {
            printf "+"
        } else if (lat < 100) {
            printf "*"
        } else {
            printf "!"
        }
    }
    END { printf "" }
    '
}

# Function to calculate average latency
get_avg() {
    target_ip=$1
    grep "|${target_ip}|" "$HISTORY_FILE" | awk -F'|' '
    $4 != "DOWN" { sum += $4; count++ }
    END { if (count > 0) print int(sum/count); else print "-" }
    '
}

# Function to calculate max latency
get_max() {
    target_ip=$1
    grep "|${target_ip}|" "$HISTORY_FILE" | awk -F'|' '
    $4 != "DOWN" { if ($4 > max) max = $4 }
    END { if (max > 0) print max; else print "-" }
    '
}

# Function to calculate min latency
get_min() {
    target_ip=$1
    grep "|${target_ip}|" "$HISTORY_FILE" | awk -F'|' '
    BEGIN { min = 999999 }
    $4 != "DOWN" { if ($4 < min) min = $4 }
    END { if (min < 999999) print min; else print "-" }
    '
}

# Start generating HTML with pre tag
# Adjusted column widths for proper alignment
# Provider: 20, Category: 22, Nameserver: 40, IP: 18, State: 8 ...
cat <<EOF > "$OUTPUT_FILE"
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Global DNS Health</title>
</head>
<body>
<pre>
Global DNS Health
Snapshot taken at: $TIMESTAMP UTC

PROVIDER             CATEGORY               NAMESERVER                               IP ADDRESS         STATE    LATEST    MIN       AVG       MAX       TREND (Last 10)
----------------------------------------------------------------------------------------------------------------------------------------------------------------------
EOF

# Process servers
# Sort by Category (2), Provider (1), Nameserver (3)
# Also add separators between categories
prev_category=""
server_count=0
echo "$SERVERS" | sort -t'|' -k2,2 -k1,1 -k3,3 | while IFS="|" read -r provider category nameserver ip; do
    [ -z "$provider" ] && continue
    server_count=$((server_count + 1))

    # Category Separator
    if [ -n "$prev_category" ] && [ "$category" != "$prev_category" ]; then
        echo "----------------------------------------------------------------------------------------------------------------------------------------------------------------------" >> "$OUTPUT_FILE"
    fi
    prev_category="$category"

    latency=$(check_dns "$ip")
    
    # Save to history
    echo "${TIMESTAMP}|${provider}|${ip}|${latency}" >> "$HISTORY_FILE"

    if [ "$latency" = "DOWN" ]; then
        state="DOWN"
        latest_text="-"
    else
        state="UP"
        latest_text="${latency} ms"
    fi

    # Get expanded metrics
    trend=$(get_trend "$ip")
    avg=$(get_avg "$ip")
    max=$(get_max "$ip")
    min=$(get_min "$ip")
    
    avg_text="-"
    [ "$avg" != "-" ] && avg_text="${avg} ms"
    
    max_text="-"
    [ "$max" != "-" ] && max_text="${max} ms"
    
    min_text="-"
    [ "$min" != "-" ] && min_text="${min} ms"

    # Append formatted line to file
    # Updated formatting string for alignment
    awk_line=$(printf "%-20s %-22s %-40s %-18s %-8s %-9s %-9s %-9s %-9s %s" \
        "$provider" "$category" "$nameserver" "$ip" "$state" "$latest_text" "$min_text" "$avg_text" "$max_text" "$trend")
    echo "$awk_line" >> "$OUTPUT_FILE"
done

# Prune history file (keep last 10 runs)
# Count actual lines in SERVERS to determine rotation size.
# Each run adds 1 line per server.
# To keep 10 runs, we keep (Number of Servers * 10) lines.
# We estimate line count by counting non-empty lines in $SERVERS.
num_servers=$(echo "$SERVERS" | grep -c '|')
max_history_lines=$((num_servers * 10))

# Add a small buffer just in case
max_history_lines=$((max_history_lines + 50))

if [ $(wc -l < "$HISTORY_FILE") -gt "$max_history_lines" ]; then
    tail -n "$max_history_lines" "$HISTORY_FILE" > "${HISTORY_FILE}.tmp" && mv "${HISTORY_FILE}.tmp" "$HISTORY_FILE"
fi

# Finish HTML with ASCII Art
cat <<EOF >> "$OUTPUT_FILE"

Legend:
 .  < 20ms  (Excellent)
 +  < 50ms  (Good)
 *  < 100ms (Fair)
 !  > 100ms (Poor)
 X  DOWN    (Timeout/Error)

Version: $VERSION

  ____ _____ _____ ____ _____  _  _____      ____  _______     __
 / ___| ____|_   _/ ___|_   _|/ \|_   _|    |  _ \| ____\ \   / /
| |  _|  _|   | | \___ \ | | / _ \ | |      | | | |  _|  \ \ / / 
| |_| | |___  | |  ___) || |/ ___ \| |   _  | |_| | |___  \ V /  
 \____|_____| |_| |____/ |_/_/   \_\_|  (_) |____/|_____|  \_/   

</pre>
</body>
</html>
EOF

echo "Health check complete. Output saved to $OUTPUT_FILE"
