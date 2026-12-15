(function () {
  if (window.ArohaBridgeKeepalive) return;
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeCancelRaf = window.cancelAnimationFrame.bind(window);
  let bgFps = 30;
  let nextHandle = 1;
  const pending = new Map();
  const workerSrc = [
    "let timer = null;",
    "self.onmessage = function (e) {",
    "  if (e.data && e.data.cmd === \"start\") {",
    "    if (timer) clearInterval(timer);",
    "    timer = setInterval(function () { self.postMessage(performance.now()); }, e.data.ms);",
    "  } else if (e.data && e.data.cmd === \"stop\") {",
    "    if (timer) { clearInterval(timer); timer = null; }",
    "  }",
    "};"
  ].join("\n");
  let worker = null;
  try {
    const blob = new Blob([workerSrc], { type: "application/javascript" });
    worker = new Worker(URL.createObjectURL(blob));
    worker.onmessage = function () {
      if (!document.hidden || pending.size === 0) return;
      const batch = Array.from(pending.entries());
      pending.clear();
      const now = performance.now();
      for (const [, cb] of batch) {
        try { cb(now); } catch (err) { console.error("[ArohaBridgeKeepalive]", err); }
      }
    };
  } catch (err) {
    console.warn("[ArohaBridgeKeepalive] Worker fallback unavailable:", err);
  }
  function syncWorkerState() {
    if (!worker) return;
    if (document.hidden && bgFps > 0 && pending.size > 0) {
      worker.postMessage({ cmd: "start", ms: Math.max(16, Math.round(1000 / bgFps)) });
    } else {
      worker.postMessage({ cmd: "stop" });
    }
  }
  window.requestAnimationFrame = function (cb) {
    if (!document.hidden || !worker || bgFps <= 0) {
      return nativeRaf(cb);
    }
    const id = nextHandle++;
    const wasEmpty = pending.size === 0;
    pending.set(id, cb);
    if (wasEmpty) syncWorkerState();
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    if (pending.has(id)) {
      pending.delete(id);
      if (pending.size === 0) syncWorkerState();
      return;
    }
    return nativeCancelRaf(id);
  };
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && pending.size > 0) {
      const batch = Array.from(pending.entries());
      pending.clear();
      syncWorkerState();
      for (const [, cb] of batch) nativeRaf(cb);
    } else {
      syncWorkerState();
    }
  });
  if (navigator.locks && navigator.locks.request) {
    navigator.locks.request("aroha_bridge_keepalive_" + location.pathname, function () {
      return new Promise(function () {});
    }).catch(function () {});
  }
  window.ArohaBridgeKeepalive = {
    setBackgroundFps: function (fps) {
      bgFps = Math.max(0, Number(fps) || 0);
      syncWorkerState();
    },
    getStatus: function () {
      return { hidden: document.hidden, bgFps: bgFps, queued: pending.size, workerActive: Boolean(worker) };
    }
  };
})();
