#!/usr/bin/env bash
set -u

TARGET_IP="${1:-100.64.150.117}"
FAILS=0

printf "\n=== AROHA Tailscale Mesh Probe (%s) ===\n" "$TARGET_IP"
for spec in \
  "8080|/chladni_live.html?chronos=1|aroha-matrix-app" \
  "8080|/piano-cascade.html|piano-cascade" \
  "8000|/api/v1/puna/chronos/verify|aroha-fastapi" \
  "8085|/|aroha-marimo" \
  "8086|/|aroha-chronos-marimo" \
  "8765|/|aroha-ws-relay" \
  "51379|/|hermes-mesh"; do
  IFS='|' read -r port path name <<< "$spec"
  code=$(curl -sS -o /dev/null -w "%{http_code}" --connect-timeout 2 --max-time 4 "http://${TARGET_IP}:${port}${path}" 2>/dev/null || echo "000")
  if [ "$code" = "000" ]; then
    printf "  [FAIL] %-22s :%-5s -> UNREACHABLE (HTTP 000)\n" "$name" "$port"
    FAILS=$((FAILS + 1))
  else
    printf "  [ OK ] %-22s :%-5s -> HTTP %s\n" "$name" "$port" "$code"
  fi
done

printf "\n=== Live Puna Chronos Ed25519 Integrity Check ===\n"
VERIFY_JSON=$(curl -sS --max-time 5 "http://${TARGET_IP}:8000/api/v1/puna/chronos/verify" 2>/dev/null || echo "")
PUBKEY_JSON=$(curl -sS --max-time 5 "http://${TARGET_IP}:8000/api/v1/puna/chronos/public-key" 2>/dev/null || echo "")

if [ -z "$VERIFY_JSON" ] || [ -z "$PUBKEY_JSON" ]; then
  echo "  [FAIL] Could not fetch /verify or /public-key from http://${TARGET_IP}:8000"
  exit 1
fi

if command -v python3 >/dev/null 2>&1; then
  VERIFY_JSON="$VERIFY_JSON" PUBKEY_JSON="$PUBKEY_JSON" python3 - <<'PY'
import hashlib, json, os, sys
v = json.loads(os.environ["VERIFY_JSON"])
pk = json.loads(os.environ["PUBKEY_JSON"])

pem_bytes = pk["publicKeyPem"].encode("utf-8")
recomputed_fp = hashlib.sha256(pem_bytes).hexdigest()

checks = [
    ("ledgerValid", v.get("ledgerValid") is True),
    ("checkpointsValid", v.get("checkpointsValid") is True),
    ("ed25519Available", v.get("ed25519Available") is True),
    ("publicKeySha256 matches /verify", pk.get("publicKeySha256") == v.get("ed25519PublicKeySha256")),
    ("recomputed PEM SHA-256 matches claim", recomputed_fp == pk.get("publicKeySha256")),
]

ok = True
for label, passed in checks:
    print(f"  [{'PASS' if passed else 'FAIL'}] {label}")
    if not passed:
        ok = False

print(f"  Records={v.get('recordCount')} | Checkpoints={v.get('checkpointCount')} | Head={str(v.get('headHash',''))[:16]}...")
print(f"  Ed25519 Key SHA-256={recomputed_fp[:24]}...")
sys.exit(0 if ok else 1)
PY
  PY_RC=$?
  [ "$PY_RC" -ne 0 ] && FAILS=$((FAILS + 1))
else
  echo "  [WARN] python3 not installed in Termux; printing raw JSON:"
  echo "  VERIFY: $VERIFY_JSON"
  echo "  PUBKEY: $PUBKEY_JSON"
fi

if [ "$FAILS" -eq 0 ]; then
  printf "\n[PASS] All Tailscale ports and Ed25519 fingerprint checks passed.\n"
  exit 0
else
  printf "\n[FAIL] %d check(s) failed. Verify Tailscale is connected and Windows Firewall allows 100.64.0.0/10.\n" "$FAILS"
  exit 1
fi