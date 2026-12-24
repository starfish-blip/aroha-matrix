# AROHA PunaAccountabilityLedger Chronos Persistence & Dual Ed25519/HMAC ExternalCheckpoint Signer
# Appends incoming Chronos regime transitions to SHA-256 chained JSONL on disk,
# signs new checkpoints with asymmetric Ed25519 (falling back to HMAC-SHA256 if cryptography is absent),
# and verifies both legacy HMAC-SHA256 and Ed25519 checkpoints seamlessly.

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

try:
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import (
        Ed25519PrivateKey,
        Ed25519PublicKey,
    )
    _HAS_ED25519 = True
except ImportError:
    _HAS_ED25519 = False

router = APIRouter(prefix="/api/v1/puna/chronos", tags=["puna-chronos"])

_LOCK = threading.Lock()
_BASE_DIR = Path(__file__).resolve().parent
_REPO_ROOT = _BASE_DIR if (_BASE_DIR / "logs").exists() else _BASE_DIR.parent
_LOGS_DIR = Path(os.environ.get("AROHA_LOGS_DIR", str(_REPO_ROOT / "logs")))
_LOGS_DIR.mkdir(parents=True, exist_ok=True)

_LEDGER_PATH = _LOGS_DIR / "puna_chronos_ledger.jsonl"
_CHECKPOINTS_PATH = _LOGS_DIR / "puna_external_checkpoints.jsonl"
_HMAC_KEY_PATH = _LOGS_DIR / "puna_checkpoint.key"
_ED25519_PRIV_PATH = _LOGS_DIR / "puna_ed25519_private.pem"
_ED25519_PUB_PATH = _LOGS_DIR / "puna_ed25519_public.pem"
_GENESIS_HASH = "0" * 64


class ChronosTransitionIn(BaseModel):
    seq: Optional[int] = None
    timestampIso: Optional[str] = None
    module: str = "ArohaChronosKernel"
    fromRegime: str
    toRegime: str
    activeRegimes: List[str] = Field(default_factory=list)
    guardStatus: str = "UNATTACHED"
    guardReason: Optional[str] = None
    physics: Dict[str, Any] = Field(default_factory=dict)
    prevHash: Optional[str] = None
    entryHash: Optional[str] = None
    sinkMode: Optional[str] = None


class CheckpointRequest(BaseModel):
    label: str = "manual-checkpoint"
    issuer: str = "aroha-fastapi"
    algorithm: Optional[str] = None  # None -> Ed25519 if installed, else HMAC-SHA256


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _canonical_json(obj: Dict[str, Any]) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _load_or_create_hmac_secret() -> bytes:
    env_secret = os.environ.get("AROHA_CHECKPOINT_SECRET")
    if env_secret:
        return env_secret.encode("utf-8")
    if _HMAC_KEY_PATH.exists():
        raw = _HMAC_KEY_PATH.read_text(encoding="utf-8").strip()
        if raw:
            return raw.encode("utf-8")
    new_key = secrets.token_hex(32)
    _HMAC_KEY_PATH.write_text(new_key + "\n", encoding="utf-8")
    return new_key.encode("utf-8")


def _load_or_create_ed25519_keys() -> Tuple[Any, str, str]:
    if not _HAS_ED25519:
        raise RuntimeError("Ed25519 unavailable: install Python package 'cryptography'")
    if _ED25519_PRIV_PATH.exists():
        priv = serialization.load_pem_private_key(_ED25519_PRIV_PATH.read_bytes(), password=None)
    else:
        priv = Ed25519PrivateKey.generate()
        priv_pem = priv.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
        _ED25519_PRIV_PATH.write_bytes(priv_pem)

    pub_pem_bytes = priv.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    if not _ED25519_PUB_PATH.exists() or _ED25519_PUB_PATH.read_bytes() != pub_pem_bytes:
        _ED25519_PUB_PATH.write_bytes(pub_pem_bytes)

    pub_pem_str = pub_pem_bytes.decode("utf-8")
    pub_fp = hashlib.sha256(pub_pem_bytes).hexdigest()
    return priv, pub_pem_str, pub_fp


def _sign_hmac_sha256(payload: Dict[str, Any], secret: bytes) -> str:
    return hmac.new(secret, _canonical_json(payload).encode("utf-8"), hashlib.sha256).hexdigest()


def _sign_ed25519(payload: Dict[str, Any], priv_key: Any) -> str:
    return priv_key.sign(_canonical_json(payload).encode("utf-8")).hex()


def _verify_ed25519(payload: Dict[str, Any], sig_hex: str, pub_key: Any) -> bool:
    try:
        pub_key.verify(bytes.fromhex(sig_hex), _canonical_json(payload).encode("utf-8"))
        return True
    except (ValueError, InvalidSignature):
        return False


def _read_jsonl(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    records: List[Dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for line_no, raw_line in enumerate(fh, start=1):
            stripped = raw_line.strip()
            if not stripped:
                continue
            try:
                records.append(json.loads(stripped))
            except json.JSONDecodeError as exc:
                raise ValueError(f"Corrupt JSONL at {path.name}:{line_no}: {exc}") from exc
    return records


def _append_jsonl(path: Path, record: Dict[str, Any]) -> None:
    line = _canonical_json(record) + "\n"
    with path.open("a", encoding="utf-8") as fh:
        fh.write(line)
        fh.flush()
        os.fsync(fh.fileno())


def _model_to_dict(model: BaseModel) -> Dict[str, Any]:
    if hasattr(model, "model_dump"):
        return model.model_dump()
    return model.dict()


def _verify_all_locked() -> Dict[str, Any]:
    hmac_secret = _load_or_create_hmac_secret()
    ed_pub = None
    ed_pub_fp = None
    if _HAS_ED25519 and _ED25519_PUB_PATH.exists():
        pub_bytes = _ED25519_PUB_PATH.read_bytes()
        ed_pub = serialization.load_pem_public_key(pub_bytes)
        ed_pub_fp = hashlib.sha256(pub_bytes).hexdigest()

    ledger = _read_jsonl(_LEDGER_PATH)
    checkpoints = _read_jsonl(_CHECKPOINTS_PATH)

    expected_prev = _GENESIS_HASH
    seq_to_hash: Dict[int, str] = {}
    ledger_error: Optional[str] = None

    for idx, rec in enumerate(ledger, start=1):
        if rec.get("serverSeq") != idx:
            ledger_error = f"Sequence gap at line {idx}: found serverSeq={rec.get('serverSeq')}"
            break
        if rec.get("serverPrevHash") != expected_prev:
            ledger_error = f"Chain break at serverSeq={idx}: prevHash mismatch"
            break
        stored_hash = rec.get("serverEntryHash")
        body = {k: v for k, v in rec.items() if k != "serverEntryHash"}
        recomputed = _sha256_hex(_canonical_json(body))
        if recomputed != stored_hash:
            ledger_error = f"Tamper detected at serverSeq={idx}: hash mismatch"
            break
        expected_prev = stored_hash
        seq_to_hash[idx] = stored_hash

    cp_errors: List[str] = []
    expected_prev_sig = _GENESIS_HASH
    for cp_idx, cp in enumerate(checkpoints, start=1):
        sig = str(cp.get("signature") or "")
        alg = cp.get("algorithm", "HMAC-SHA256")
        body = {k: v for k, v in cp.items() if k != "signature"}

        if cp.get("prevCheckpointSig") != expected_prev_sig:
            cp_errors.append(f"Checkpoint #{cp_idx} ({cp.get('checkpointId')}): prevCheckpointSig chain break")

        if alg == "Ed25519":
            if not _HAS_ED25519 or ed_pub is None:
                cp_errors.append(f"Checkpoint #{cp_idx} ({cp.get('checkpointId')}): Ed25519 public key or library missing")
                continue
            if not _verify_ed25519(body, sig, ed_pub):
                cp_errors.append(f"Checkpoint #{cp_idx} ({cp.get('checkpointId')}): invalid Ed25519 signature")
                continue
        elif alg == "HMAC-SHA256":
            expected_sig = _sign_hmac_sha256(body, hmac_secret)
            if not sig or not hmac.compare_digest(sig, expected_sig):
                cp_errors.append(f"Checkpoint #{cp_idx} ({cp.get('checkpointId')}): invalid HMAC-SHA256 signature")
                continue
        else:
            cp_errors.append(f"Checkpoint #{cp_idx} ({cp.get('checkpointId')}): unsupported algorithm '{alg}'")
            continue

        rec_count = cp.get("recordCount", 0)
        head_hash = cp.get("headHash")
        expected_head = _GENESIS_HASH if rec_count == 0 else seq_to_hash.get(rec_count)
        if expected_head is None or head_hash != expected_head:
            cp_errors.append(
                f"Checkpoint #{cp_idx} ({cp.get('checkpointId')}): headHash does not match ledger at seq={rec_count}"
            )
        expected_prev_sig = sig

    return {
        "ledgerValid": ledger_error is None,
        "ledgerError": ledger_error,
        "recordCount": len(ledger),
        "headHash": expected_prev,
        "checkpointsValid": len(cp_errors) == 0,
        "checkpointCount": len(checkpoints),
        "checkpointErrors": cp_errors,
        "ed25519Available": _HAS_ED25519,
        "ed25519PublicKeySha256": ed_pub_fp,
        "ledgerPath": str(_LEDGER_PATH),
        "checkpointsPath": str(_CHECKPOINTS_PATH),
    }


@router.get("/public-key")
def get_ed25519_public_key() -> Dict[str, Any]:
    with _LOCK:
        if not _HAS_ED25519:
            raise HTTPException(status_code=503, detail="Ed25519 unavailable: install 'cryptography'")
        _, pub_pem, pub_fp = _load_or_create_ed25519_keys()
        return {
            "algorithm": "Ed25519",
            "publicKeySha256": pub_fp,
            "publicKeyPem": pub_pem,
        }


@router.post("/transition")
def record_chronos_transition(payload: ChronosTransitionIn) -> Dict[str, Any]:
    with _LOCK:
        try:
            existing = _read_jsonl(_LEDGER_PATH)
        except ValueError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

        server_seq = len(existing) + 1
        prev_hash = existing[-1]["serverEntryHash"] if existing else _GENESIS_HASH

        body = {
            "serverSeq": server_seq,
            "receivedAtUtc": _utc_now_iso(),
            "serverPrevHash": prev_hash,
            "clientRecord": _model_to_dict(payload),
        }
        entry_hash = _sha256_hex(_canonical_json(body))
        stored = {**body, "serverEntryHash": entry_hash}
        _append_jsonl(_LEDGER_PATH, stored)

        return {
            "status": "persisted",
            "serverSeq": server_seq,
            "serverPrevHash": prev_hash,
            "serverEntryHash": entry_hash,
        }


@router.post("/checkpoint")
def create_external_checkpoint(req: CheckpointRequest = CheckpointRequest()) -> Dict[str, Any]:
    with _LOCK:
        audit = _verify_all_locked()
        if not audit["ledgerValid"]:
            raise HTTPException(
                status_code=409,
                detail=f"Refusing to sign checkpoint on invalid ledger: {audit['ledgerError']}",
            )

        existing_cps = _read_jsonl(_CHECKPOINTS_PATH)
        cp_seq = len(existing_cps) + 1
        prev_cp_sig = existing_cps[-1]["signature"] if existing_cps else _GENESIS_HASH

        chosen_alg = req.algorithm or ("Ed25519" if _HAS_ED25519 else "HMAC-SHA256")
        if chosen_alg == "Ed25519" and not _HAS_ED25519:
            raise HTTPException(status_code=503, detail="Ed25519 requested but 'cryptography' is not installed")

        body: Dict[str, Any] = {
            "checkpointSeq": cp_seq,
            "checkpointId": f"puna-cp-{cp_seq:06d}-{secrets.token_hex(4)}",
            "signedAtUtc": _utc_now_iso(),
            "issuer": req.issuer,
            "label": req.label,
            "algorithm": chosen_alg,
            "recordCount": audit["recordCount"],
            "headHash": audit["headHash"],
            "prevCheckpointSig": prev_cp_sig,
        }

        if chosen_alg == "Ed25519":
            priv, _, pub_fp = _load_or_create_ed25519_keys()
            body["publicKeySha256"] = pub_fp
            signature = _sign_ed25519(body, priv)
        else:
            secret = _load_or_create_hmac_secret()
            signature = _sign_hmac_sha256(body, secret)

        signed_cp = {**body, "signature": signature}
        _append_jsonl(_CHECKPOINTS_PATH, signed_cp)
        return signed_cp


@router.get("/verify")
def verify_chronos_ledger() -> Dict[str, Any]:
    with _LOCK:
        try:
            return _verify_all_locked()
        except ValueError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc