# Change log

The site deploys on every push, so changes are listed by date instead of by version.

## December 24, 2026

### Removed

- `dns_health.sh`, the original shell script, and its instructions. The checks on https://dns.getstat.dev replaced it, and it never ran as part of the site.

## December 23, 2026

### Added

- **Country-code DNS log.** An hourly check records changes to the servers, addresses and DNSSEC keys behind every country-code domain. Recording began on this date.
- **Well-known names.** More than 1,100 names, such as `google.com.gh`, are checked every 15 minutes against each country code's own servers.
- **Labels.** Five published rules mark a change as suspicious. Everything else is routine.
- **Certificate lookups.** The site shows recent certificates for the well-known names, and one of the rules uses them.
- **Feeds and downloads.** Every change is available as RSS, JSON and CSV, along with daily snapshots, check logs and the watch list. The data is released under CC0.

### Changed

- The site has a new design, with the country-code log on the home page and the DNS server results on their own page.
- A server that doesn't answer is asked twice more before it counts as DOWN ([#5](https://github.com/edgevolt/dns-health-monitor/issues/5)).

## December 22, 2026

### Added

- **Hosted version** at https://dns.getstat.dev, with checks every 15 minutes from AWS and a public API.

### Changed

- The server list moved to its own file, `servers.txt`.
- The checker measures response times more precisely.

### Removed

- DNS servers that no longer answer. Cox's addresses were updated.

## January 14, 2026

### Added

- `dns_health.sh`, a shell script that checks DNS servers and writes an HTML page, with its documentation and the MIT license.
