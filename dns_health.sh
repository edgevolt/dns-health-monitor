#!/bin/sh

# dns_health.sh
# Portable shell script to check DNS server health and generate a static HTML page.
# Compatible with Ubuntu (dig) and OpenBSD (drill).

OUTPUT_FILE="${OUTPUT_FILE:-/var/www/htdocs/dns/index.html}"
HISTORY_FILE="${HISTORY_FILE:-dns_history.log}"
TIMESTAMP=$(date -u "+%Y-%m-%d %H:%M:%S")
VERSION="v1.0 (Last Modified: 2025-12-06)"

# List of DNS Servers to check
# Format: "Provider_Name|Category|Nameserver_Name|IP_Address"
SERVERS=$(grep "|" "$(dirname "$0")/servers.txt") || { echo "Error: servers.txt not found or empty." >&2; exit 1; }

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
