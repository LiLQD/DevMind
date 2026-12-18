#!/usr/bin/env bash
set -euo pipefail
# Scope the rule to DevMind's destination only; Yume rules and networks stay intact.
iptables -C DOCKER-USER -d 172.30.20.2/32 -p tcp --dport 8080 ! -s 172.30.10.2/32 -j DROP 2>/dev/null ||
  iptables -I DOCKER-USER 1 -d 172.30.20.2/32 -p tcp --dport 8080 ! -s 172.30.10.2/32 -j DROP
