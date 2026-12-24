import marimo

__generated_with = "0.10.0"
app = marimo.App(width="full", app_title="AROHA Chronos Puna Ledger Live")


@app.cell
def _():
    import json
    import os
    from pathlib import Path
    import marimo as mo

    repo_root = Path(__file__).resolve().parent.parent
    logs_dir = Path(os.environ.get("AROHA_LOGS_DIR", str(repo_root / "logs")))
    ledger_path = logs_dir / "puna_chronos_ledger.jsonl"
    cp_path = logs_dir / "puna_external_checkpoints.jsonl"

    refresh = mo.ui.refresh(options=["1s", "2s", "5s", "10s"], default_interval="2s", label="Live JSONL Tail")
    tail_slider = mo.ui.slider(start=10, stop=200, step=10, value=60, label="Visible Transitions")
    mo.vstack([
        mo.md("# AROHA Chronos — Live PunaAccountabilityLedger & ExternalCheckpoint Telemetry"),
        mo.hstack([refresh, tail_slider], justify="start", gap=2),
    ])
    return cp_path, json, ledger_path, mo, refresh, tail_slider


@app.cell
def _(cp_path, json, ledger_path, refresh, tail_slider):
    _ = refresh.value

    def _read_jsonl(path):
        if not path.exists():
            return []
        rows = []
        with path.open("r", encoding="utf-8") as fh:
            for line in fh:
                s = line.strip()
                if not s:
                    continue
                try:
                    rows.append(json.loads(s))
                except Exception:
                    pass
        return rows

    all_records = _read_jsonl(ledger_path)
    all_checkpoints = _read_jsonl(cp_path)
    visible = all_records[-int(tail_slider.value):]
    return all_checkpoints, all_records, visible


@app.cell
def _(all_checkpoints, all_records, mo, visible):
    def _build_svg(records, checkpoints):
        w, h = 920, 260
        pad_l, pad_r, pad_t, pad_b = 52, 24, 22, 34
        pw, ph = w - pad_l - pad_r, h - pad_t - pad_b
        if not records:
            return (
                f'<svg width="{w}" height="{h}" xmlns="http://www.w3.org/2000/svg" '
                'style="background:#0d1117;border:1px solid #263244;border-radius:8px;">'
                '<text x="50%" y="50%" fill="#8fa6bf" font-family="monospace" font-size="14" '
                'text-anchor="middle">Waiting for logs/puna_chronos_ledger.jsonl records...</text></svg>'
            )

        seqs = [int(r.get("serverSeq", i + 1)) for i, r in enumerate(records)]
        min_s, max_s = min(seqs), max(seqs)
        span_s = max(1, max_s - min_s)

        def x_of(seq):
            return pad_l + ((seq - min_s) / span_s) * pw

        def y_of(val):
            clamped = max(0.0, min(1.0, float(val)))
            return pad_t + (1.0 - clamped) * ph

        grid_lines = []
        for tick in (0.0, 0.25, 0.5, 0.75, 1.0):
            yy = y_of(tick)
            grid_lines.append(f'<line x1="{pad_l}" y1="{yy:.1f}" x2="{w - pad_r}" y2="{yy:.1f}" stroke="#1f2937" stroke-width="1" />')
            grid_lines.append(f'<text x="{pad_l - 8}" y="{yy + 4:.1f}" fill="#8fa6bf" font-family="monospace" font-size="10" text-anchor="end">{tick:.2f}</text>')

        paths = []
        for field, color in (("srFactor", "#4ea8de"), ("grFactor", "#f4a261"), ("interferenceVisibility", "#80ed99")):
            pts = [f"{x_of(s):.1f},{y_of(((r.get('clientRecord') or {}).get('physics') or {}).get(field, 1.0)):.1f}" for r, s in zip(records, seqs)]
            paths.append(f'<polyline fill="none" stroke="{color}" stroke-width="2.2" points="{" ".join(pts)}" />')

        cp_markers = []
        for cp in checkpoints:
            rc = int(cp.get("recordCount", 0))
            if min_s <= rc <= max_s:
                cx = x_of(rc)
                cp_id = f"{cp.get('checkpointId', 'cp')} ({cp.get('algorithm', '')})"
                cp_markers.append(f'<line x1="{cx:.1f}" y1="{pad_t}" x2="{cx:.1f}" y2="{h - pad_b}" stroke="#ffd166" stroke-dasharray="4 3" stroke-width="1.5" />')
                cp_markers.append(f'<text x="{cx + 4:.1f}" y="{pad_t + 12}" fill="#ffd166" font-family="monospace" font-size="10">{cp_id}</text>')

        legend = (
            '<g font-family="monospace" font-size="11">'
            '<text x="58" y="15" fill="#4ea8de">■ SR Rate</text>'
            '<text x="155" y="15" fill="#f4a261">■ GR Rate</text>'
            '<text x="255" y="15" fill="#80ed99">■ Visibility V</text>'
            '<text x="385" y="15" fill="#ffd166">┆ Signed ExternalCheckpoint</text></g>'
        )
        x_labels = (
            f'<text x="{pad_l}" y="{h - 10}" fill="#8fa6bf" font-family="monospace" font-size="10">seq #{min_s}</text>'
            f'<text x="{w - pad_r}" y="{h - 10}" fill="#8fa6bf" font-family="monospace" font-size="10" text-anchor="end">seq #{max_s}</text>'
        )
        return (
            f'<svg width="{w}" height="{h}" viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg" '
            'style="background:#0d1117;border:1px solid #263244;border-radius:8px;max-width:100%;">'
            + "".join(grid_lines) + "".join(cp_markers) + "".join(paths) + legend + x_labels + "</svg>"
        )

    head_hash = all_records[-1].get("serverEntryHash", "genesis")[:16] if all_records else "genesis"
    last_cp = f"{all_checkpoints[-1].get('checkpointId')} [{all_checkpoints[-1].get('algorithm')}]" if all_checkpoints else "none"
    summary = mo.md(f"**Records:** `{len(all_records)}` | **Checkpoints:** `{len(all_checkpoints)}` | **Head:** `{head_hash}...` | **Latest CP:** `{last_cp}`")
    table_rows = []
    for r in reversed(visible[-20:]):
        cr = r.get("clientRecord") or {}
        phys = cr.get("physics") or {}
        table_rows.append({
            "seq": r.get("serverSeq"), "utc": r.get("receivedAtUtc"),
            "from": cr.get("fromRegime"), "to": cr.get("toRegime"),
            "sr": phys.get("srFactor"), "gr": phys.get("grFactor"),
            "vis": phys.get("interferenceVisibility"), "beatHz": phys.get("acousticBeatHz"),
            "sha256": str(r.get("serverEntryHash", ""))[:12],
        })
    mo.vstack([summary, mo.Html(_build_svg(visible, all_checkpoints)), mo.ui.table(table_rows, selection=None)])
    return


if __name__ == "__main__":
    app.run()