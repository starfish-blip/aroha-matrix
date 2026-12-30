(function () {
  "use strict";

  var VERSION = "20261231-1";
  var resolver = null;
  var pending = null;
  var els = {};

  function readCore() {
    var fallback = { version: 1, entries: [] };
    try {
      var raw = localStorage.getItem("aroha_core");
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return { version: 1, entries: parsed };
      if (parsed && Array.isArray(parsed.entries)) return parsed;
      return { version: 1, legacy: parsed, entries: [] };
    } catch (e) {
      return fallback;
    }
  }

  function writeCore(core) {
    try {
      localStorage.setItem("aroha_core", JSON.stringify(core));
      return true;
    } catch (e) {
      return false;
    }
  }

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function ensureUi() {
    if (els.root) return;

    var style = make("style");
    style.textContent = [
      ".ag-root{position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.72);backdrop-filter:blur(10px)}",
      ".ag-root.ag-open{display:flex}",
      ".ag-panel{width:100%;max-width:520px;max-height:calc(100vh - 32px);overflow:auto;background:rgba(8,8,8,.96);color:#f5e7bd;border:1px solid rgba(212,175,55,.65);border-radius:18px;padding:22px;box-shadow:0 24px 80px rgba(0,0,0,.65);font-family:inherit}",
      ".ag-kicker{font-size:11px;letter-spacing:.22em;color:#d4af37;margin-bottom:8px}",
      ".ag-title{font-size:24px;line-height:1.15;margin:0 0 10px;color:#fff3cf}",
      ".ag-summary{font-size:15px;line-height:1.5;margin:0 0 14px;color:#e8dcc0}",
      ".ag-preview{white-space:pre-wrap;word-break:break-word;background:rgba(212,175,55,.08);border:1px solid rgba(212,175,55,.25);border-radius:12px;padding:12px;font-size:12px;line-height:1.45;max-height:180px;overflow:auto;color:#f5e7bd}",
      ".ag-error{min-height:20px;color:#ffb4a2;font-size:13px;margin:10px 0 0}",
      ".ag-actions{display:flex;gap:12px;margin-top:16px}",
      ".ag-btn{flex:1;border-radius:999px;padding:13px 16px;font-size:15px;cursor:pointer}",
      ".ag-accept{background:#d4af37;color:#000;border:1px solid #d4af37;font-weight:700}",
      ".ag-decline{background:transparent;color:#f5e7bd;border:1px solid rgba(212,175,55,.65)}",
      ".ag-test{position:fixed;right:16px;bottom:16px;z-index:99998;background:#000;color:#d4af37;border:1px solid rgba(212,175,55,.8);border-radius:999px;padding:11px 15px;cursor:pointer}"
    ].join("\n");
    document.head.appendChild(style);

    els.root = make("div", "ag-root");
    els.root.setAttribute("aria-hidden", "true");

    var panel = make("div", "ag-panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");

    panel.appendChild(make("div", "ag-kicker", "AROHA GATE"));
    els.title = make("h2", "ag-title", "Accept into aroha_core?");
    els.summary = make("p", "ag-summary", "Nothing is saved permanently until you accept.");
    els.preview = make("pre", "ag-preview", "{}");
    els.error = make("p", "ag-error", "");

    var actions = make("div", "ag-actions");
    els.decline = make("button", "ag-btn ag-decline", "Decline");
    els.accept = make("button", "ag-btn ag-accept", "Accept");
    els.decline.type = "button";
    els.accept.type = "button";
    actions.appendChild(els.decline);
    actions.appendChild(els.accept);

    panel.appendChild(els.title);
    panel.appendChild(els.summary);
    panel.appendChild(els.preview);
    panel.appendChild(els.error);
    panel.appendChild(actions);
    els.root.appendChild(panel);
    document.body.appendChild(els.root);

    els.decline.addEventListener("click", decline);
    els.accept.addEventListener("click", accept);
    els.root.addEventListener("click", function (event) {
      if (event.target === els.root) decline();
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && resolver) decline();
    });
  }

  function close(result) {
    els.root.classList.remove("ag-open");
    els.root.setAttribute("aria-hidden", "true");
    var done = resolver;
    resolver = null;
    pending = null;
    if (done) done(result);
  }

  function decline() {
    try {
      sessionStorage.setItem("aroha_last_decline", new Date().toISOString());
    } catch (e) {}
    window.dispatchEvent(new CustomEvent("aroha:declined"));
    close(false);
  }

  function accept() {
    var detail = pending || {};
    var core = readCore();
    var entry = {
      id: "aroha-" + Date.now().toString(36),
      acceptedAt: new Date().toISOString(),
      type: detail.type || "general",
      title: detail.title || "",
      payload: detail.payload || {}
    };

    core.entries.push(entry);
    if (core.entries.length > 200) {
      core.entries = core.entries.slice(core.entries.length - 200);
    }
    core.updatedAt = entry.acceptedAt;

    if (!writeCore(core)) {
      els.error.textContent = "Could not save to this device. Nothing was accepted.";
      return;
    }

    window.dispatchEvent(new CustomEvent("aroha:accepted", { detail: entry }));
    close(true);
  }

  function requestAccept(detail) {
    ensureUi();
    if (resolver) return Promise.resolve(false);

    pending = detail || {};
    els.title.textContent = pending.title || "Accept into aroha_core?";
    els.summary.textContent = pending.summary || "Nothing is saved permanently until you accept.";
    els.error.textContent = "";

    var preview = "";
    try {
      preview = JSON.stringify(pending.payload || {}, null, 2);
    } catch (e) {
      preview = String(pending.payload || {});
    }
    els.preview.textContent = preview.slice(0, 2000);

    els.root.classList.add("ag-open");
    els.root.setAttribute("aria-hidden", "false");

    return new Promise(function (resolve) {
      resolver = resolve;
      els.accept.focus();
    });
  }

  function wire() {
    ensureUi();

    var nodes = document.querySelectorAll("[data-aroha-accept]");
    Array.prototype.forEach.call(nodes, function (node) {
      node.addEventListener("click", function (event) {
        event.preventDefault();
        var payload = {};
        var raw = node.getAttribute("data-payload");
        if (raw) {
          try { payload = JSON.parse(raw); } catch (e) { payload = { value: raw }; }
        } else if (node.closest && node.closest("form")) {
          new FormData(node.closest("form")).forEach(function (value, key) {
            payload[key] = String(value);
          });
        }
        requestAccept({
          title: node.getAttribute("data-title") || "Accept into aroha_core?",
          summary: node.getAttribute("data-summary") || "Nothing is saved permanently until you accept.",
          type: node.getAttribute("data-type") || "general",
          payload: payload
        });
      });
    });

    if (window.location.search.indexOf("gate=test") !== -1) {
      var test = make("button", "ag-test", "Test Accept gate");
      test.type = "button";
      test.addEventListener("click", function () {
        requestAccept({
          title: "Accept this test into aroha_core?",
          summary: "Accept saves one test entry on this device. Decline saves nothing permanent.",
          type: "gate-test",
          payload: { source: "gate-test", at: new Date().toISOString() }
        }).then(function (saved) {
          test.textContent = saved ? "Saved to aroha_core" : "Declined, nothing saved";
        });
      });
      document.body.appendChild(test);
    }
  }

  window.ArohaGate = {
    version: VERSION,
    requestAccept: requestAccept,
    readCore: readCore
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wire);
  } else {
    wire();
  }
})();