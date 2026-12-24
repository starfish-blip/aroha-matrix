#!/usr/bin/env python3
"""Offline SHA-256 ledger + dual Ed25519 / legacy HMAC-SHA256 ExternalCheckpoint verifier."""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    HAS_ED25519 = True
except ImportError:
    HAS_ED25519 = False

GENESIS_HASH = "0" * 64


def canonical_json(obj: Dict[str, Any]) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sign_hmac_sha256(payload: Dict[str, Any], secret: bytes) -> str:
    return hmac.new(secret, canonical_json(payload).encode("utf-8"), hashlib.sha256).hexdigest()


def verify_ed25519(payload: Dict[str, Any], sig_hex: str, pub_key: Any) -> bool:
    try:
        pub_key.verify(bytes.fromhex(sig_hex), canonical_json(payload).encode("utf-8"))
        return True
    except (ValueError, InvalidSignature):
        return False


def read_jsonl(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    out: List[Dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for line_no, raw in enumerate(fh, start=1):
            stripped = raw.strip()
            if not stripped:
                continue
            try:
                out.append(json.loads(stripped))
            except json.JSONDecodeError as exc:
                raise ValueError(f"Corrupt JSONL at {path.name}:{line_no}: {exc}") from exc
    return out


def verify_paths(
    ledger_path: Path,
    checkpoints_path: Path,
    hmac_key_path: Path,
    ed_pub_path: Path,
    require_files: bool = False,
    public_only: bool = False,
) -> Tuple[bool, Dict[str, Any]]:
    errors: List[str] = []
    warnings: List[str] = []

    if require_files and not ledger_path.exists():
        errors.append(f"Missing required ledger file: {ledger_path}")
    if require_files and not checkpoints_path.exists():
        errors.append(f"Missing required checkpoints file: {checkpoints_path}")

    try:
        ledger = read_jsonl(ledger_path)
        checkpoints = read_jsonl(checkpoints_path)
    except ValueError as exc:
        return False, {"ok": False, "errors": [str(exc)], "warnings": []}

    expected_prev = GENESIS_HASH
    seq_to_hash: Dict[int, str] = {}

    for idx, rec in enumerate(ledger, start=1):
        if rec.get("serverSeq") != idx:
            errors.append(f"Ledger sequence gap at line {idx}: found serverSeq={rec.get('serverSeq')}")
            break
        if rec.get("serverPrevHash") != expected_prev:
            errors.append(f"Ledger chain break at serverSeq={idx}: serverPrevHash mismatch")
            break
        stored_hash = rec.get("serverEntryHash")
        body = {k: v for k, v in rec.items() if k != "serverEntryHash"}
        if sha256_hex(canonical_json(body)) != stored_hash:
            errors.append(f"Ledger tamper detected at serverSeq={idx}: SHA-256 mismatch")
            break
        expected_prev = stored_hash
        seq_to_hash[idx] = stored_hash

    hmac_secret: Optional[bytes] = None
    if not public_only:
        env_secret = os.environ.get("AROHA_CHECKPOINT_SECRET")
        if env_secret:
            hmac_secret = env_secret.encode("utf-8")
        elif hmac_key_path.exists():
            raw_key = hmac_key_path.read_text(encoding="utf-8").strip()
            if raw_key:
                hmac_secret = raw_key.encode("utf-8")

    ed_pub = None
    ed_pub_fp = None
    if HAS_ED25519 and ed_pub_path.exists():
        pub_bytes = ed_pub_path.read_bytes()
        ed_pub = serialization.load_pem_public_key(pub_bytes)
        ed_pub_fp = hashlib.sha256(pub_bytes).hexdigest()

    expected_prev_sig = GENESIS_HASH
    ed_verified = 0
    hmac_verified = 0

    for cp_idx, cp in enumerate(checkpoints, start=1):
        cp_id = cp.get("checkpointId")
        if cp.get("checkpointSeq") != cp_idx:
            errors.append(f"Checkpoint sequence gap at line {cp_idx}: found checkpointSeq={cp.get('checkpointSeq')}")
            continue
        if cp.get("prevCheckpointSig") != expected_prev_sig:
            errors.append(f"Checkpoint chain break at #{cp_idx} ({cp_id}): prevCheckpointSig mismatch")

        sig = str(cp.get("signature") or "")
        alg = cp.get("algorithm", "HMAC-SHA256")
        body = {k: v for k, v in cp.items() if k != "signature"}

        if alg == "Ed25519":
            if not HAS_ED25519 or ed_pub is None:
                errors.append(f"Checkpoint #{cp_idx} ({cp_id}): Ed25519 public key ({ed_pub_path.name}) or cryptography missing")
                continue
            if cp.get("publicKeySha256") and ed_pub_fp and cp.get("publicKeySha256") != ed_pub_fp:
                errors.append(f"Checkpoint #{cp_idx} ({cp_id}): publicKeySha256 does not match {ed_pub_path.name}")
                continue
            if not verify_ed25519(body, sig, ed_pub):
                errors.append(f"Checkpoint #{cp_idx} ({cp_id}): invalid Ed25519 signature")
                continue
            ed_verified += 1
        elif alg == "HMAC-SHA256":
            if hmac_secret is None:
                if public_only:
                    warnings.append(f"Legacy HMAC checkpoint #{cp_idx} ({cp_id}) signature skipped in --public-only mode (headHash still anchored).")
                else:
                    errors.append(f"Checkpoint #{cp_idx} ({cp_id}): missing HMAC secret at {hmac_key_path}")
                    continue
            else:
                expected_sig = sign_hmac_sha256(body, hmac_secret)
                if not sig or not hmac.compare_digest(sig, expected_sig):
                    errors.append(f"Checkpoint #{cp_idx} ({cp_id}): invalid HMAC-SHA256 signature")
                    continue
                hmac_verified += 1
        else:
            errors.append(f"Checkpoint #{cp_idx} ({cp_id}): unsupported algorithm '{alg}'")
            continue

        rec_count = cp.get("recordCount", 0)
        head_hash = cp.get("headHash")
        expected_head = GENESIS_HASH if rec_count == 0 else seq_to_hash.get(rec_count)
        if expected_head is None or head_hash != expected_head:
            errors.append(f"Checkpoint #{cp_idx} ({cp_id}): headHash mismatch at recordCount={rec_count}")

        expected_prev_sig = sig

    report = {
        "ok": len(errors) == 0,
        "recordCount": len(ledger),
        "checkpointCount": len(checkpoints),
        "ed25519Verified": ed_verified,
        "hmacVerified": hmac_verified,
        "headHash": expected_prev,
        "errors": errors,
        "warnings": warnings,
    }
    return len(errors) == 0, report


def run_self_test() -> int:
    with tempfile.TemporaryDirectory(prefix="aroha_chronos_selftest_") as tmp:
        d = Path(tmp)
        ledger_p = d / "puna_chronos_ledger.jsonl"
        cp_p = d / "puna_external_checkpoints.jsonl"
        hmac_p = d / "puna_checkpoint.key"
        pub_p = d / "puna_ed25519_public.pem"

        secret = b"selftest-hmac-secret-0123456789"
        hmac_p.write_text(secret.decode("utf-8") + "\n", encoding="utf-8")

        rec_body = {
            "serverSeq": 1,
            "receivedAtUtc": "2026-12-24T00:00:00Z",
            "serverPrevHash": GENESIS_HASH,
            "clientRecord": {"fromRegime": "BASELINE_COORDINATE", "toRegime": "SPECIAL_RELATIVITY"},
        }
        rec_hash = sha256_hex(canonical_json(rec_body))
        rec_full = {**rec_body, "serverEntryHash": rec_hash}
        ledger_p.write_text(canonical_json(rec_full) + "\n", encoding="utf-8")

        # CP #1: Legacy HMAC-SHA256
        cp1_body = {
            "checkpointSeq": 1,
            "checkpointId": "puna-cp-hmac-selftest",
            "signedAtUtc": "2026-12-24T00:00:01Z",
            "issuer": "self-test",
            "label": "legacy-hmac",
            "algorithm": "HMAC-SHA256",
            "recordCount": 1,
            "headHash": rec_hash,
            "prevCheckpointSig": GENESIS_HASH,
        }
        cp1_sig = sign_hmac_sha256(cp1_body, secret)
        cps = [{**cp1_body, "signature": cp1_sig}]

        # CP #2: Asymmetric Ed25519 chained after legacy HMAC
        if HAS_ED25519:
            priv = Ed25519PrivateKey.generate()
            pub_bytes = priv.public_key().public_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PublicFormat.SubjectPublicKeyInfo,
            )
            pub_p.write_bytes(pub_bytes)
            cp2_body = {
                "checkpointSeq": 2,
                "checkpointId": "puna-cp-ed25519-selftest",
                "signedAtUtc": "2026-12-24T00:00:02Z",
                "issuer": "self-test",
                "label": "asymmetric-ed25519",
                "algorithm": "Ed25519",
                "publicKeySha256": hashlib.sha256(pub_bytes).hexdigest(),
                "recordCount": 1,
                "headHash": rec_hash,
                "prevCheckpointSig": cp1_sig,
            }
            cp2_sig = priv.sign(canonical_json(cp2_body).encode("utf-8")).hex()
            cps.append({**cp2_body, "signature": cp2_sig})

        cp_p.write_text("\n".join(canonical_json(c) for c in cps) + "\n", encoding="utf-8")

        ok_clean, rep = verify_paths(ledger_p, cp_p, hmac_p, pub_p, require_files=True)
        if not ok_clean:
            print(f"[FAIL] Self-test clean dual chain failed: {rep}", file=sys.stderr)
            return 1

        # Public-only verification check (no HMAC secret required for Ed25519)
        ok_pub, _ = verify_paths(ledger_p, cp_p, d / "absent.key", pub_p, require_files=True, public_only=True)
        if not ok_pub:
            print("[FAIL] Self-test --public-only verification failed.", file=sys.stderr)
            return 1

        # Tamper ledger
        bad_rec = {**rec_full, "clientRecord": {"fromRegime": "BASELINE_COORDINATE", "toRegime": "TAMPERED"}}
        ledger_p.write_text(canonical_json(bad_rec) + "\n", encoding="utf-8")
        ok_t1, _ = verify_paths(ledger_p, cp_p, hmac_p, pub_p, require_files=True)
        if ok_t1:
            print("[FAIL] Self-test failed to catch ledger tamper.", file=sys.stderr)
            return 1

        # Restore ledger, tamper last checkpoint signature
        ledger_p.write_text(canonical_json(rec_full) + "\n", encoding="utf-8")
        tampered_cps = [c.copy() for c in cps]
        tampered_cps[-1]["signature"] = "a" * len(tampered_cps[-1]["signature"])
        cp_p.write_text("\n".join(canonical_json(c) for c in tampered_cps) + "\n", encoding="utf-8")
        ok_t2, _ = verify_paths(ledger_p, cp_p, hmac_p, pub_p, require_files=True)
        if ok_t2:
            print("[FAIL] Self-test failed to catch checkpoint signature tamper.", file=sys.stderr)
            return 1

    mode = "HMAC + Ed25519" if HAS_ED25519 else "HMAC only"
    print(f"[PASS] Offline Puna Chronos verifier self-test passed ({mode}, tamper checks OK).")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify Puna Chronos JSONL ledger & Ed25519/HMAC checkpoints.")
    parser.add_argument("--logs-dir", default=None, help="Directory holding ledger and checkpoint files")
    parser.add_argument("--require-files", action="store_true", help="Fail if files are absent")
    parser.add_argument("--public-only", action="store_true", help="Verify SHA-256 chain + Ed25519 using public PEM only")
    parser.add_argument("--self-test", action="store_true", help="Run isolated tamper-detection self-test")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()

    repo_root = Path(__file__).resolve().parent.parent
    logs_dir = Path(args.logs_dir) if args.logs_dir else Path(os.environ.get("AROHA_LOGS_DIR", str(repo_root / "logs")))
    ok, report = verify_paths(
        logs_dir / "puna_chronos_ledger.jsonl",
        logs_dir / "puna_external_checkpoints.jsonl",
        logs_dir / "puna_checkpoint.key",
        logs_dir / "puna_ed25519_public.pem",
        require_files=args.require_files,
        public_only=args.public_only,
    )

    for w in report.get("warnings", []):
        print(f"[WARN] {w}")

    if ok:
        print(
            f"[PASS] Puna Chronos offline check: {report['recordCount']} ledger record(s), "
            f"{report['checkpointCount']} checkpoint(s) (Ed25519={report['ed25519Verified']}, "
            f"HMAC={report['hmacVerified']}), head={report['headHash'][:12]}..."
        )
        return 0

    print("[FAIL] Puna Chronos offline integrity violation:", file=sys.stderr)
    for err in report.get("errors", []):
        print(f"  - {err}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())