#!/bin/sh
set -eu

# Compose starts this service directly as UID/GID 1000 with all capabilities
# removed; this wrapper preserves that identity for the Node process.
exec "$@"
