(function () {
  "use strict";
  var SYNODIC = 29.530588853;
  var NAMES = ["Whiro","Tirea","Hoata","\u014cuenuku","Okoro","Tamatea-ngana","Tamatea-kai-ariki","Huna","Ari-roa","Maure","M\u0101wharu","Ohua","Hotu","Atua","Turu","R\u0101kaunui","R\u0101kau-matohi","Takirau","Oike","Korekore-te-whiwhia","Korekore-te-rawea","Korekore-hahani","Tangaroa-\u0101-mua","Tangaroa-\u0101-roto","Tangaroa-kiokio","\u014ct\u0101ne","\u014crongonui","Mauri","\u014cmutu","Mutuwhenua"];
  var PRACTICES = [
    "Rest in the dark. Plant one quiet intention.",
    "Notice the first returning light. Start very small.",
    "Take one gentle step and let it be seen.",
    "Get to work on the one thing that matters.",
    "Keep going. The afternoon carries it further.",
    "Expect changeable weather, inside and out. Stay loose.",
    "The weather improves. Mend one connection.",
    "Protect what is tender. Do not force growth today.",
    "Gather what the tide brings. Share food or time.",
    "A fine, clear day. Finish something cleanly.",
    "Tend the body. Eat well, move, sleep early.",
    "A good working moon. Build with both hands.",
    "Rough seas possible. Slow down before reacting.",
    "Step back from friction. Let the night pass.",
    "Gather in what you have grown. Give thanks.",
    "R\u0101kaunui. Full light. Celebrate, decide, be seen.",
    "The light begins to return. Release one thing with grace.",
    "Use the clear morning. Sort and store.",
    "A favourable afternoon. Do the kind, practical thing.",
    "Low tide energy. Rest is the work.",
    "Low tide energy. Do less, on purpose.",
    "Energy steadies. One small repair.",
    "Good fishing, literal or otherwise. Cast one line.",
    "Good fishing. Follow up where the water moved.",
    "Excellent gathering moon. Collect what you need.",
    "Work into the evening if it feels alive.",
    "Sweet water. Notice what is nourishing you.",
    "The moon darkens. Begin closing the cycle.",
    "Let the last things fall away.",
    "The moon has expired. Empty out before Whiro."
  ];
  var STATE_MAP = { Low: "Low", Steady: "Calm", Bright: "Energised" };
  function nzDay(date) {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
    } catch (e) { return date.toISOString().slice(0, 10); }
  }
  function moonFromPhase(phase, illum) {
    var age = phase * SYNODIC;
    var night = Math.min(29, Math.floor(age));
    if (typeof illum !== "number") illum = (1 - Math.cos(2 * Math.PI * phase)) / 2;
    return { age: age, phase: phase, illum: illum, night: night, name: NAMES[night], waxing: phase < 0.5 };
  }
  function moonAt(date) {
    var RAD = Math.PI / 180;
    var d = date.getTime() / 86400000 - 0.5 + 2440588 - 2451545;
    var Ms = RAD * (357.5291 + 0.98560028 * d);
    var sunLon = Ms + RAD * (1.9148 * Math.sin(Ms) + 0.02 * Math.sin(2 * Ms) + 0.0003 * Math.sin(3 * Ms)) + RAD * 102.9372 + Math.PI;
    var Lm = RAD * (218.316 + 13.176396 * d);
    var Mm = RAD * (134.963 + 13.064993 * d);
    var F = RAD * (93.272 + 13.22935 * d);
    var moonLon = Lm + RAD * 6.289 * Math.sin(Mm);
    var moonLat = RAD * 5.128 * Math.sin(F);
    var e = RAD * 23.4397;
    function eq(lon, lat) {
      return {
        ra: Math.atan2(Math.sin(lon) * Math.cos(e) - Math.tan(lat) * Math.sin(e), Math.cos(lon)),
        dec: Math.asin(Math.sin(lat) * Math.cos(e) + Math.cos(lat) * Math.sin(e) * Math.sin(lon))
      };
    }
    var s = eq(sunLon, 0), m = eq(moonLon, moonLat);
    var phi = Math.acos(Math.max(-1, Math.min(1,
      Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra))));
    var inc = Math.atan2(149598000 * Math.sin(phi), 385001 - 149598000 * Math.cos(phi));
    var angle = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra),
      Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
    var phase = 0.5 + 0.5 * inc / Math.PI * (angle < 0 ? -1 : 1);
    return moonFromPhase(phase, (1 + Math.cos(inc)) / 2);
  }
  function phaseWords(m) {
    if (m.phase < 0.03 || m.phase > 0.97) return "New moon";
    if (m.phase < 0.22) return "Waxing crescent";
    if (m.phase < 0.28) return "First quarter";
    if (m.phase < 0.47) return "Waxing gibbous";
    if (m.phase < 0.53) return "Full moon";
    if (m.phase < 0.72) return "Waning gibbous";
    if (m.phase < 0.78) return "Last quarter";
    return "Waning crescent";
  }
  function fmt(n, d) { return n.toFixed(d); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }
  function init(root) {
    var tonight = moonAt(new Date());
    var tonightPoint = Math.floor(tonight.phase * 13) % 13;
    var selected = tonightPoint;
    var checkin = "";
    var hemisphere = "south";
    var history = [];
    var logCount = 0;
    var lastAt = 0;
    var audio = null;
    try {
      var saved = JSON.parse(localStorage.getItem("aroha_state_v1") || "{}");
      if (saved.checkin) checkin = saved.checkin;
      if (saved.hemisphere) hemisphere = saved.hemisphere;
      if (Array.isArray(saved.history)) history = saved.history;
      lastAt = saved.at || 0;
    } catch (e) {}
    try {
      var log = JSON.parse(localStorage.getItem("aroha-checkins-v1") || "[]");
      if (Array.isArray(log)) logCount = log.length;
    } catch (e) {}
    function publish() {
      window.ArohaState = { checkin: checkin, hemisphere: hemisphere, history: history, moon: tonight, point: tonightPoint + 1 };
    }
    function updateChip() {
      var chip = document.getElementById("moonChip");
      if (!chip) return;
      var toFull = (SYNODIC / 2 - tonight.age + SYNODIC) % SYNODIC;
      var toNew = (SYNODIC - tonight.age) % SYNODIC;
      var next = toNew <= toFull ? fmt(toNew, 1) + " days to Whiro" : fmt(toFull, 1) + " days to R\u0101kaunui";
      chip.textContent = "Tonight: " + tonight.name + " \u00b7 " + phaseWords(tonight) + " \u00b7 " + fmt(tonight.illum * 100, 0) + "% lit \u00b7 " + next;
    }
    function placeAfterHero() {
      var chip = document.getElementById("moonChip");
      if (!chip) return;
      var host = null;
      if (chip.closest) host = chip.closest("section, .hero, header");
      if (!host) {
        host = chip;
        while (host.parentNode && host.parentNode.tagName !== "MAIN" && host.parentNode.tagName !== "BODY") {
          host = host.parentNode;
        }
      }
      if (host && host.parentNode && host !== root) {
        host.parentNode.insertBefore(root, host.nextSibling);
      }
    }
    function writeCheckinLog(label) {
      try {
        var list = JSON.parse(localStorage.getItem("aroha-checkins-v1") || "[]");
        if (!Array.isArray(list)) list = [];
        var day = nzDay(new Date());
        var entry = null;
        for (var i = 0; i < list.length; i++) {
          if (list[i].day === day && list[i].source === "homepage-ring") entry = list[i];
        }
        var data = {
          day: day,
          savedAt: new Date().toISOString(),
          state: STATE_MAP[label] || label,
          intention: PRACTICES[tonight.night],
          reflection: "30-second check-in from the homepage ring.",
          moon: tonight.name + " " + Math.round(tonight.illum * 100) + "% lit",
          source: "homepage-ring"
        };
        if (entry) {
          for (var k in data) entry[k] = data[k];
        } else {
          list.push(data);
        }
        localStorage.setItem("aroha-checkins-v1", JSON.stringify(list));
        logCount = list.length;
      } catch (e) {}
    }
    placeAfterHero();
    root.classList.add("alr");
    root.innerHTML = "";
    var card = el("section", "alr-card");
    card.setAttribute("aria-label", "Live 13 ring, tonight's moon");
    var canvas = el("canvas", "alr-canvas");
    var inner = el("div", "alr-inner");
    var ringWrap = el("div", "alr-ringwrap");
    var ring = el("div", "alr-ring");
    var moonCanvas = el("canvas", "alr-moon");
    moonCanvas.width = 320; moonCanvas.height = 320;
    ringWrap.appendChild(ring);
    ringWrap.appendChild(moonCanvas);
    var nodes = [];
    for (var i = 0; i < 13; i++) {
      var b = el("button", "alr-node", String(i + 1));
      b.type = "button";
      var ang = (i / 13) * Math.PI * 2 - Math.PI / 2;
      b.style.left = (50 + Math.cos(ang) * 46) + "%";
      b.style.top = (50 + Math.sin(ang) * 46) + "%";
      b.setAttribute("aria-label", "Point " + (i + 1) + " of 13, hear its tone");
      (function (idx) { b.addEventListener("click", function () { select(idx, true); }); })(i);
      nodes.push(b);
      ringWrap.appendChild(b);
    }
    var info = el("div", "alr-info");
    var eyebrow = el("p", "alr-eyebrow", "Tonight \u00b7 Live 13 ring");
    var title = el("h2", "alr-title");
    var sub = el("p", "alr-sub");
    var stats = el("div", "alr-stats");
    var because = el("p", "alr-because");
    because.setAttribute("aria-live", "polite");
    var actions = el("div", "alr-actions");
    var toneBtn = el("button", "alr-btn", "Hear tonight's tone");
    toneBtn.type = "button";
    var tonightBtn = el("button", "alr-btn is-quiet", "Back to tonight");
    tonightBtn.type = "button";
    var locBtn = el("button", "alr-btn is-quiet", "Use my location");
    locBtn.type = "button";
    actions.appendChild(toneBtn); actions.appendChild(tonightBtn); actions.appendChild(locBtn);
    var checkWrap = el("div", "alr-checkin");
    checkWrap.appendChild(el("p", "", "30-second check-in. How is the body right now?"));
    var checkBtns = {};
    ["Low", "Steady", "Bright"].forEach(function (label) {
      var cb = el("button", "alr-btn", label);
      cb.type = "button";
      cb.setAttribute("aria-pressed", checkin === label ? "true" : "false");
      cb.addEventListener("click", function () { setCheckin(label); });
      checkBtns[label] = cb;
      checkWrap.appendChild(cb);
      checkWrap.appendChild(document.createTextNode(" "));
    });
    var note = el("p", "alr-note", "Maramataka names vary by rohe. This list follows one adapted Ng\u0101ti Kahungunu list. Check-ins stay on this device and count in your check-in log.");
    info.appendChild(eyebrow); info.appendChild(title); info.appendChild(sub);
    info.appendChild(stats); info.appendChild(because); info.appendChild(actions);
    info.appendChild(checkWrap); info.appendChild(note);
    inner.appendChild(ringWrap); inner.appendChild(info);
    card.appendChild(canvas); card.appendChild(inner);
    root.appendChild(card);
    function save() {
      try { localStorage.setItem("aroha_state_v1", JSON.stringify({ checkin: checkin, hemisphere: hemisphere, at: Date.now(), history: history })); } catch (e) {}
      publish();
    }
    function drawMoon(m) {
      var ctx = moonCanvas.getContext("2d");
      var w = moonCanvas.width, c = w / 2, r = w * 0.44;
      ctx.clearRect(0, 0, w, w);
      ctx.save();
      if (hemisphere === "south") { ctx.translate(w, 0); ctx.scale(-1, 1); }
      ctx.beginPath(); ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(245,238,218,0.08)"; ctx.fill();
      ctx.strokeStyle = "rgba(212,175,55,0.55)"; ctx.lineWidth = 2; ctx.stroke();
      var rx = Math.abs(Math.cos(2 * Math.PI * m.phase)) * r;
      ctx.beginPath();
      if (m.waxing) {
        ctx.arc(c, c, r, -Math.PI / 2, Math.PI / 2, false);
        ctx.ellipse(c, c, Math.max(rx, 0.1), r, 0, Math.PI / 2, -Math.PI / 2, m.phase < 0.25);
      } else {
        ctx.arc(c, c, r, -Math.PI / 2, Math.PI / 2, true);
        ctx.ellipse(c, c, Math.max(rx, 0.1), r, 0, Math.PI / 2, -Math.PI / 2, m.phase < 0.75);
      }
      ctx.closePath();
      var g = ctx.createRadialGradient(c - r * 0.3, c - r * 0.3, r * 0.1, c, c, r);
      g.addColorStop(0, "#fff8e1"); g.addColorStop(0.6, "#ecd28a"); g.addColorStop(1, "#b8912f");
      ctx.fillStyle = g; ctx.fill();
      ctx.restore();
    }
    var chladni = { n: 3, m: 5, t: 0 };
    function drawChladni() {
      var rect = card.getBoundingClientRect();
      var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(320, rect.width * dpr);
      canvas.height = Math.max(320, rect.height * dpr);
      var ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      var step = 13 * dpr;
      for (var x = step / 2; x < canvas.width; x += step) {
        for (var y = step / 2; y < canvas.height; y += step) {
          var u = x / canvas.width, v = y / canvas.height;
          var val = Math.sin(chladni.n * Math.PI * u + chladni.t) * Math.sin(chladni.m * Math.PI * v)
                  + Math.sin(chladni.m * Math.PI * u) * Math.sin(chladni.n * Math.PI * v - chladni.t);
          var a = Math.max(0, 1 - Math.abs(val) * 2.4);
          if (a > 0.25) {
            ctx.beginPath();
            ctx.arc(x, y, (0.6 + a * 1.5) * dpr, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(232,197,106," + (a * 0.55).toFixed(3) + ")";
            ctx.fill();
          }
        }
      }
    }
    var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    function animate() {
      chladni.t += 0.008;
      drawChladni();
      if (!reduced) requestAnimationFrame(function () { setTimeout(animate, 90); });
    }
    function playTone(point) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audio) audio = new AC();
      if (audio.state === "suspended") audio.resume();
      var freq = 196 * Math.pow(2, point / 12);
      var now = audio.currentTime;
      var gain = audio.createGain();
      var peak = checkin === "Low" ? 0.08 : checkin === "Bright" ? 0.16 : 0.12;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.4);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 3.6);
      var filter = audio.createBiquadFilter();
      filter.type = "lowpass"; filter.frequency.value = checkin === "Bright" ? 2400 : 1400;
      gain.connect(filter); filter.connect(audio.destination);
      [[freq, 1], [freq * 2, 0.35], [freq * 3, checkin === "Bright" ? 0.16 : 0.07]].forEach(function (pair) {
        var o = audio.createOscillator();
        o.type = "sine"; o.frequency.value = pair[0];
        var og = audio.createGain(); og.gain.value = pair[1];
        o.connect(og); og.connect(gain);
        o.start(now); o.stop(now + 3.8);
      });
    }
    function render() {
      publish();
      updateChip();
      var isTonight = selected === tonightPoint;
      var m = tonight;
      if (!isTonight) m = moonFromPhase((selected + 0.5) / 13);
      eyebrow.textContent = isTonight ? "Tonight \u00b7 Live 13 ring" : "Previewing point " + (selected + 1) + " of 13 \u00b7 tonight is point " + (tonightPoint + 1);
      title.textContent = m.name;
      sub.textContent = phaseWords(m) + ", " + (m.waxing ? "energy rising" : "energy falling") + ". " + PRACTICES[m.night];
      var toFull = (SYNODIC / 2 - tonight.age + SYNODIC) % SYNODIC;
      var toNew = (SYNODIC - tonight.age) % SYNODIC;
      var near = toNew <= toFull ? [fmt(toNew, 1), "days to Whiro"] : [fmt(toFull, 1), "days to R\u0101kaunui"];
      var far = toNew <= toFull ? [fmt(toFull, 1), "days to R\u0101kaunui"] : [fmt(toNew, 1), "days to Whiro"];
      stats.innerHTML = "";
      [[fmt(m.illum * 100, 0) + "%", "lit"], [fmt(m.age, 1), "days into cycle"],
       near, far,
       [String(Math.round(196 * Math.pow(2, selected / 12))), "Hz tone"]].forEach(function (pair) {
        var s = el("span", "alr-stat");
        var b = el("b", "", pair[0] + " ");
        s.appendChild(b); s.appendChild(document.createTextNode(pair[1]));
        stats.appendChild(s);
      });
      var line = "Because the moon is " + (tonight.waxing ? "rising" : "falling") + " under " + tonight.name;
      if (checkin === "Low") line += " and you checked in low, tonight's tone softens and the practice is rest, not push.";
      else if (checkin === "Bright") line += " and you checked in bright, tonight's tone opens up. Spend the light on one real thing.";
      else if (checkin === "Steady") line += " and you checked in steady, tonight's tone holds the middle. Keep the rhythm.";
      else line += ", tap a point to hear it, or check in and watch the pattern answer.";
      if (logCount > 0) line += " Your check-in log holds " + logCount + (logCount === 1 ? " entry." : " entries.");
      if (lastAt && Date.now() - lastAt > 36 * 3600000 && checkin) {
        line += " Last check-in was " + checkin.toLowerCase() + ", " + Math.round((Date.now() - lastAt) / 86400000) + " days ago.";
      }
      because.textContent = line;
      toneBtn.textContent = isTonight ? "Hear tonight's tone" : "Hear point " + (selected + 1);
      nodes.forEach(function (b, idx) {
        b.classList.toggle("is-tonight", idx === tonightPoint);
        b.classList.toggle("is-selected", idx === selected);
      });
      chladni.n = 2 + (selected % 5) + (checkin === "Bright" ? 1 : 0);
      chladni.m = 3 + ((selected * 2) % 6) - (checkin === "Low" ? 1 : 0);
      drawMoon(m);
      drawChladni();
    }
    function select(idx, sound) { selected = idx; render(); if (sound) playTone(idx); }
    function setCheckin(label) {
      var nowMs = Date.now();
      var lastEntry = history.length ? history[history.length - 1] : null;
      if (lastEntry && lastEntry.label === label && nowMs - lastEntry.at < 1800000) {
        lastEntry.at = nowMs;
      } else {
        history.push({ label: label, at: nowMs, moon: tonight.name, point: tonightPoint + 1, illum: Math.round(tonight.illum * 100) });
        if (history.length > 60) history = history.slice(-60);
      }
      checkin = label; lastAt = nowMs; save();
      writeCheckinLog(label);
      Object.keys(checkBtns).forEach(function (k) { checkBtns[k].setAttribute("aria-pressed", k === label ? "true" : "false"); });
      render(); playTone(selected);
      try {
        window.dispatchEvent(new CustomEvent("aroha:checkin", { detail: { checkin: label, moon: tonight.name, point: tonightPoint + 1, at: nowMs } }));
      } catch (e) {}
    }
    toneBtn.addEventListener("click", function () { playTone(selected); });
    tonightBtn.addEventListener("click", function () { select(tonightPoint, true); });
    locBtn.addEventListener("click", function () {
      if (!navigator.geolocation) { locBtn.textContent = "Location not available"; return; }
      navigator.geolocation.getCurrentPosition(function (pos) {
        hemisphere = pos.coords.latitude < 0 ? "south" : "north";
        save(); render();
        locBtn.textContent = hemisphere === "south" ? "Southern Hemisphere moon" : "Northern Hemisphere moon";
      }, function () { locBtn.textContent = "Location declined, Southern moon kept"; });
    });
    window.addEventListener("resize", drawChladni);
    render();
    setTimeout(updateChip, 900);
    animate();
  }
  function boot() {
    var mounts = document.querySelectorAll("[data-aroha-live-ring]");
    for (var i = 0; i < mounts.length; i++) init(mounts[i]);
  }
  window.ArohaLiveRing = { moonAt: moonAt, names: NAMES, practices: PRACTICES, tonight: function () { return moonAt(new Date()); } };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();