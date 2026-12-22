#!/bin/sh
set -eu

proxy_url="${BROWSER_HTTP_PROXY:-}"
case "$proxy_url" in
  http://*) ;;
  *) echo "BROWSER_HTTP_PROXY must point to the private HTTP egress proxy." >&2; exit 1 ;;
esac
proxy_authority="${proxy_url#http://}"
proxy_host="${proxy_authority%%:*}"
proxy_port="${proxy_authority##*:}"
case "$proxy_host" in
  ''|*/*|*\?*|*\#*) echo "BROWSER_HTTP_PROXY host is invalid." >&2; exit 1 ;;
esac
case "$proxy_port" in
  ''|*[!0-9]*) echo "BROWSER_HTTP_PROXY port is invalid." >&2; exit 1 ;;
esac

proxy_ip="$(getent ahostsv4 "$proxy_host" | awk 'NR == 1 { print $1; exit }')"
case "$proxy_ip" in
  ''|*[!0-9.]*) echo "The private outbound proxy did not resolve to IPv4." >&2; exit 1 ;;
esac

# Chromium and the browser service may open new outbound sockets only to the
# policy proxy. Established replies are allowed; direct egress fails closed.
iptables -F OUTPUT
iptables -P OUTPUT DROP
iptables -A OUTPUT -o lo -j ACCEPT
iptables -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -A OUTPUT -d "$proxy_ip" -p tcp --dport "$proxy_port" -j ACCEPT
ip6tables -F OUTPUT
ip6tables -P OUTPUT DROP
ip6tables -A OUTPUT -o lo -j ACCEPT
ip6tables -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT

export BROWSER_PROXY_SERVER="http://${proxy_ip}:${proxy_port}"
export BROWSER_PROXY_CONTROL_URL="${BROWSER_PROXY_SERVER}"
exec setpriv --bounding-set=-all,+sys_chroot --reuid=1000 --regid=1000 --init-groups --inh-caps=-all --ambient-caps=-all "$@"
