(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ArohaWheelOverlay = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  const CAMELOT_KEYS = [
    "1A/1B", "2A/2B", "3A/3B", "4A/4B", "5A/5B", "6A/6B",
    "7A/7B", "8A/8B", "9A/9B", "10A/10B", "11A/11B", "12A/12B"
  ];

  const MARAMATAKA_PHASES = [
    "Whiro", "Tirea", "Hoata", "Ouenuku", "Okoro", "Tamatea-aio",
    "Tamatea-ngana", "Tamatea-ariki", "Tamatea-whakapau", "Huna",
    "Ari-roa", "Mawharu", "Ohua", "Atua", "Hotu", "Turu",
    "Rakaunui", "Rakaumatohi", "Takirau", "Oike", "Korekore-1",
    "Korekore-2", "Korekore-3", "Tangaroa-mua", "Tangaroa-roto",
    "Tangaroa-kiokio", "Otane", "Orongonui", "Mauri", "Mutuwhenua"
  ];

  function parsePx(val) {
    const n = parseFloat(val);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }

  function getSafeAreaInsets(win, doc) {
    const w = win || (typeof window !== "undefined" ? window : null);
    const d = doc || (typeof document !== "undefined" ? document : null);
    if (!w || !d || !d.documentElement || typeof w.getComputedStyle !== "function") {
      return { top: 0, right: 0, bottom: 0, left: 0 };
    }
    const cs = w.getComputedStyle(d.documentElement);
    return {
      top: parsePx(cs.getPropertyValue("--sat")),
      right: parsePx(cs.getPropertyValue("--sar")),
      bottom: parsePx(cs.getPropertyValue("--sab")),
      left: parsePx(cs.getPropertyValue("--sal"))
    };
  }

  function computeWheelGeometry(width, height, insets = { top: 0, right: 0, bottom: 0, left: 0 }) {
    const availW = Math.max(0, width - insets.left - insets.right);
    const availH = Math.max(0, height - insets.top - insets.bottom);
    const cx = insets.left + availW / 2;
    const cy = insets.top + availH / 2;
    const outerRadius = Math.max(40, Math.floor(Math.min(availW, availH) * 0.42));
    return {
      cx,
      cy,
      outerRadius,
      maramatakaRadius: outerRadius,
      camelotRadius: Math.floor(outerRadius * 0.80),
      spectrumRadius: Math.floor(outerRadius * 0.62),
      centerRadius: Math.max(4, Math.floor(outerRadius * 0.03))
    };
  }

  function drawWheelOverlay(ctx, width, height, options = {}) {
    if (!ctx) return null;
    const opts = {
      visible: true,
      showSpectrum: true,
      showCamelot: true,
      showMaramataka: true,
      opacity: 0.82,
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
      ...options
    };

    ctx.clearRect(0, 0, width, height);
    if (!opts.visible) return null;

    const geom = computeWheelGeometry(width, height, opts.insets);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, opts.opacity));

    // 1. Spectrum Wheel (12 segments)
    if (opts.showSpectrum) {
      const segAngle = (Math.PI * 2) / 12;
      for (let i = 0; i < 12; i++) {
        const start = i * segAngle - Math.PI / 2;
        const end = start + segAngle;
        ctx.beginPath();
        ctx.arc(geom.cx, geom.cy, geom.spectrumRadius, start, end);
        ctx.strokeStyle = `hsl(${i * 30}, 85%, 60%)`;
        ctx.lineWidth = Math.max(6, geom.outerRadius * 0.055);
        ctx.stroke();
      }
    }

    // 2. Camelot Ring (12 divisions)
    if (opts.showCamelot) {
      ctx.beginPath();
      ctx.arc(geom.cx, geom.cy, geom.camelotRadius, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(56, 189, 248, 0.72)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "rgba(224, 242, 254, 0.9)";
      ctx.font = `${Math.max(9, Math.floor(geom.outerRadius * 0.048))}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let i = 0; i < 12; i++) {
        const ang = (i * Math.PI * 2) / 12 - Math.PI / 2;
        const lx = geom.cx + Math.cos(ang) * (geom.camelotRadius - 12);
        const ly = geom.cy + Math.sin(ang) * (geom.camelotRadius - 12);
        ctx.fillText(CAMELOT_KEYS[i], lx, ly);
      }
    }

    // 3. Maramataka Ring (30 phases)
    if (opts.showMaramataka) {
      ctx.beginPath();
      ctx.arc(geom.cx, geom.cy, geom.maramatakaRadius, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(251, 191, 36, 0.68)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "rgba(253, 230, 138, 0.85)";
      ctx.font = `${Math.max(8, Math.floor(geom.outerRadius * 0.038))}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let i = 0; i < MARAMATAKA_PHASES.length; i++) {
        const ang = (i * Math.PI * 2) / 30 - Math.PI / 2;
        const tx = geom.cx + Math.cos(ang) * (geom.maramatakaRadius + 10);
        const ty = geom.cy + Math.sin(ang) * (geom.maramatakaRadius + 10);
        if (i % 3 === 0) {
          ctx.fillText(MARAMATAKA_PHASES[i], tx, ty);
        }
      }
    }

    // 4. Center Marker
    ctx.beginPath();
    ctx.arc(geom.cx, geom.cy, geom.centerRadius, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    ctx.restore();
    return geom;
  }

  function mount(canvasOrId, initialOptions = {}) {
    const canvas = typeof canvasOrId === "string" ? document.getElementById(canvasOrId) : canvasOrId;
    if (!canvas) return null;
    const ctx = canvas.getContext("2d");
    const state = {
      visible: true,
      showSpectrum: true,
      showCamelot: true,
      showMaramataka: true,
      opacity: 0.82,
      ...initialOptions
    };

    function render() {
      const vp = window.visualViewport;
      const cssW = Math.floor((vp && vp.width) || window.innerWidth || 300);
      const cssH = Math.floor((vp && vp.height) || window.innerHeight || 150);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.floor(cssW * dpr);
      canvas.height = Math.floor(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return drawWheelOverlay(ctx, cssW, cssH, {
        ...state,
        insets: getSafeAreaInsets(window, document)
      });
    }

    const onResize = () => render();
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    document.addEventListener("fullscreenchange", onResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", onResize);
    }

    render();

    return {
      state,
      render,
      setOptions(patch) {
        Object.assign(state, patch || {});
        return render();
      },
      destroy() {
        window.removeEventListener("resize", onResize);
        window.removeEventListener("orientationchange", onResize);
        document.removeEventListener("fullscreenchange", onResize);
        if (window.visualViewport) {
          window.visualViewport.removeEventListener("resize", onResize);
        }
      }
    };
  }

  return {
    CAMELOT_KEYS,
    MARAMATAKA_PHASES,
    getSafeAreaInsets,
    computeWheelGeometry,
    drawWheelOverlay,
    mount
  };
});