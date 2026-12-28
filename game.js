// ============================================================
// Sparkwild — ALL shared JS in one file.
// Loaded by index.html and updates.html.
// ============================================================

const FIREBASE = {
  apiKey: "AIzaSyBFvsZ683LGknadk8CA5soqlkb_r95z2GU",
  authDomain: "sparkwild-ac6a0.firebaseapp.com",
  databaseURL: "https://sparkwild-ac6a0-default-rtdb.firebaseio.com",
  projectId: "sparkwild-ac6a0",
  storageBucket: "sparkwild-ac6a0.firebasestorage.app",
  messagingSenderId: "647081565988",
  appId: "1:647081565988:web:e1e68e4a46d925f5b21db1",
  measurementId: "G-JN28SRMKVH"
};
const DB = FIREBASE.databaseURL.replace(/\/+$/, "");
const $ = i => document.getElementById(i);

// ---------- helpers ----------
function cleanName(v) {
  return v.replace(/[^A-Za-z0-9 ]/g, "").trim().slice(0, 12);
}
function setCookie(k, v, days = 365) {
  try {
    document.cookie = k + "=" + encodeURIComponent(v) +
      "; max-age=" + days * 86400 + "; path=/; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
  } catch (e) {}
}
function getCookie(k) {
  try {
    const m = document.cookie.match(new RegExp("(?:^|; )" + k + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : "";
  } catch (e) { return ""; }
}
const now2 = () => Date.now() + (typeof clock !== "undefined" ? clock : 0);

// ---------- version auto-reload ----------
let __verHash = null;
async function __checkVer() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return;
    const d = await r.json();
    const h = d.hash || d.commit || d.version;
    if (!h) return;
    if (__verHash === null) { __verHash = h; return; }
    if (h !== __verHash) {
      if (typeof saving !== "undefined" && !saving &&
          (typeof duel === "undefined" || duel.state === "")) {
        location.href = "index.html?v=" + encodeURIComponent(h);
      } else {
        setTimeout(__checkVer, 2000);
      }
    }
  } catch (e) {}
}
__checkVer();
setInterval(__checkVer, 30000);

// ---------- voice chat ----------
const voice = { enabled:false, talking:false, stream:null, peers:{}, range:20, fail:false };
async function voiceInit() {
  if (voice.stream) return true;
  try {
    voice.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true }
    });
    voice.enabled = true;
    return true;
  } catch (e) {
    voice.fail = true;
    if (typeof say === "function") say("Microphone unavailable: " + e.message, 300);
    return false;
  }
}
function voiceTalk(on) {
  if (!voice.enabled) return;
  voice.talking = on;
  if (voice.stream) voice.stream.getAudioTracks().forEach(t => { t.enabled = on; });
}
function voiceStopAll() {
  for (const id in voice.peers) {
    const p = voice.peers[id];
    try { p.pc.close(); } catch (e) {}
    if (p.audio) p.audio.remove();
  }
  voice.peers = {};
}
let voicePoll = 0;
async function voiceTick() {
  if (typeof ONLINE === "undefined" || !ONLINE) return;
  if (typeof session === "undefined" || !session) return;
  if (!voice.enabled) return;
  if (Date.now() - voicePoll < 1000) return;
  voicePoll = Date.now();

  const me = session.uid;
  const near = here().filter(([id, o]) => Math.abs(o.x - S().px) <= voice.range);
  const nearIds = new Set(near.map(([id]) => id));

  for (const id in voice.peers) {
    if (!nearIds.has(id)) {
      try { voice.peers[id].pc.close(); } catch (e) {}
      if (voice.peers[id].audio) voice.peers[id].audio.remove();
      delete voice.peers[id];
    }
  }

  await fetch(DB + "/voice/" + me + ".json", {
    method: "PUT",
    body: JSON.stringify({ t:{".sv":"timestamp"}, range:voice.range, talking:voice.talking })
  }).catch(() => {});

  for (const [id, o] of near) {
    if (voice.peers[id]) continue;
    try {
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
      });
      voice.peers[id] = { pc, audio: null };
      voice.stream.getTracks().forEach(t => pc.addTrack(t, voice.stream));
      pc.ontrack = e => {
        const a = new Audio(e.streams[0]);
        a.autoplay = true; a.volume = 0;
        document.body.appendChild(a);
        voice.peers[id].audio = a;
      };
      pc.onicecandidate = e => {
        if (e.candidate) {
          fetch(DB + "/voice/" + me + "/ice/" + id + ".json", {
            method: "POST", body: JSON.stringify(e.candidate)
          }).catch(() => {});
        }
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await fetch(DB + "/voice/" + me + "/offer/" + id + ".json", {
        method: "PUT", body: JSON.stringify(offer)
      }).catch(() => {});
      const ansRef = DB + "/voice/" + id + "/answer/" + me + ".json";
      const poll = setInterval(async () => {
        const r = await fetch(ansRef).catch(() => null);
        if (!r || !r.ok) return;
        const ans = await r.json();
        if (!ans) return;
        clearInterval(poll);
        try { await pc.setRemoteDescription(ans); } catch (e) {}
      }, 1000);
      voice.peers[id].answerPoll = poll;
    } catch (e) {}
  }

  for (const [id, o] of near) {
    const p = voice.peers[id];
    if (!p || !p.audio) continue;
    const dist = Math.abs(o.x - S().px);
    p.audio.volume = Math.max(0, Math.min(1, 1 - dist / voice.range));
  }
}

// ---------- trades ----------
const trade = { state:"", peer:"", incoming:"", tradeId:"", poll:0 };
function tradeEnd() { trade.state=""; trade.peer=""; trade.incoming=""; trade.tradeId=""; }
function tradeKey() {
  if (typeof mode === "undefined" || mode !== "play") return;
  if (trade.incoming) { tradeAnswer(true); return; }
  if (trade.state === "offer") { tradeSend(); return; }
  if (trade.state) { tradeEnd(); say("Trade cancelled."); return; }
  const near = here().filter(([id, o]) => Math.abs(o.x - S().px) <= 3);
  if (!near.length) { say("Nobody close enough to trade with.", 300); return; }
  const [id, o] = near[0];
  trade.state = "offer"; trade.peer = id;
  say("Trade with " + o.name +
      "? Open bag (T), pick an item, then press R again to send the offer.", 300);
}
async function tradeSend() {
  if (trade.state !== "offer" || !picked) {
    say("Pick an item in your bag first.", 300); return;
  }
  const id = now2().toString(36) + Math.random().toString(36).slice(2, 6);
  await fetch(DB + "/trades/" + id + ".json", {
    method: "PUT",
    body: JSON.stringify({
      from: session.uid, fromName: cleanName(G.name),
      to: trade.peer, offer: picked, request: "",
      status: "open", at: { ".sv": "timestamp" }
    })
  }).catch(() => {});
  trade.state = "sent"; trade.tradeId = id;
  say("Trade offer sent. Waiting for response…", 300);
}
function tradeAnswer(accept) {
  if (!trade.incoming) return;
  fetch(DB + "/trades/" + trade.incoming + "/status.json", {
    method: "PUT", body: JSON.stringify(accept ? "accepted" : "declined")
  }).catch(() => {});
  trade.incoming = "";
  say(accept ? "Trade accepted." : "Trade declined.", 300);
}
async function tradeTick() {
  if (typeof session === "undefined" || !session) return;
  if (Date.now() - trade.poll < 1000) return;
  trade.poll = Date.now();

  if (trade.state === "sent" && trade.tradeId) {
    const r = await fetch(DB + "/trades/" + trade.tradeId + ".json").catch(() => null);
    if (!r || !r.ok) return;
    const t = await r.json();
    if (t && t.status === "accepted") {
      G.inv[t.offer] = (G.inv[t.offer] || 0) - 1;
      if (!G.inv[t.offer]) delete G.inv[t.offer];
      gain(t.request);
      save();
      say("Trade complete!", 520);
      tradeEnd();
    } else if (t && t.status === "declined") {
      say("Trade declined.", 300);
      tradeEnd();
    }
  }

  if (!trade.incoming) {
    const inbox = await fetch(DB + "/trades.json").catch(() => null);
    if (!inbox || !inbox.ok) return;
    const all = await inbox.json();
    if (!all) return;
    for (const [id, t] of Object.entries(all)) {
      if (t && t.status === "open" && t.to === session.uid) {
        trade.incoming = id;
        say((t.fromName || "Someone") + " offers " + itemName(t.offer) +
            ". Press R to accept, Q to decline.", 520);
        return;
      }
    }
  }
}

// ---------- profile viewer ----------
async function loadProfileFor(uid) {
  const [s, p] = await Promise.all([
    fetch(DB + "/saves/" + encodeURIComponent(uid) + ".json")
      .then(r => r.ok ? r.json() : null),
    fetch(DB + "/players/" + encodeURIComponent(uid) + ".json")
      .then(r => r.ok ? r.json() : null)
  ]);
  return {
    save: s ? {
      name: s.name, rev: s.rev, wins: s.wins, xp: s.xp,
      kills: s.kills, chests: s.chests, champion: s.champion,
      road: s.main && s.main.best, dungeon: s.dun && s.dun.best
    } : null,
    online: p ? {
      name: p.name, stage: p.stage, track: p.track,
      lv: p.lv, champ: p.champ, x: p.x
    } : null
  };
}

// ---------- trade board ----------
async function loadTrades() {
  const r = await fetch(DB + "/trades.json");
  const d = await r.json();
  if (!d) return [];
  return Object.entries(d)
    .filter(([, t]) => t && t.status === "open")
    .map(([id, t]) => ({
      id, from: t.fromName || t.from, to: t.toName || t.to,
      offer: t.offer, at: t.at
    }));
}

// ---------- mic tester ----------
const micTest = { stream: null, ctx: null, raf: 0 };
async function micStart(onLevel) {
  micTest.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  micTest.ctx = new (window.AudioContext || window.webkitAudioContext)();
  const src = micTest.ctx.createMediaStreamSource(micTest.stream);
  const an = micTest.ctx.createAnalyser();
  an.fftSize = 512; src.connect(an);
  const buf = new Uint8Array(an.frequencyBinCount);
  const loop = () => {
    an.getByteFrequencyData(buf);
    let s = 0; for (const v of buf) s += v;
    onLevel(Math.min(1, s / buf.length / 128));
    micTest.raf = requestAnimationFrame(loop);
  };
  loop();
}
function micStop() {
  cancelAnimationFrame(micTest.raf);
  if (micTest.stream) micTest.stream.getTracks().forEach(t => t.stop());
  if (micTest.ctx) micTest.ctx.close();
  micTest.stream = null; micTest.ctx = null;
}

// ============================================================
// index.html wire-in — hooks into the game automatically
// ============================================================
function __wireGameKeys() {
  // Only run on the game page, not updates.html
  if (!document.getElementById("c") || typeof mode === "undefined") return;

  window.addEventListener("keydown", e => {
    const k = e.key.toLowerCase();
    if (mode !== "play" || e.target.tagName === "INPUT" || e.ctrlKey || e.metaKey) return;
    if (k === "c" && !e.repeat) {
      voiceInit().then(ok => { if (ok) voiceTalk(true); });
    }
    if (k === "r" && !e.repeat) {
      tradeKey();
    }
  });

  window.addEventListener("keyup", e => {
    if (e.key.toLowerCase() === "c") voiceTalk(false);
  });

  // Extend the game's main tick with voice + trade polling
  if (typeof duelTick === "function") {
    const origDuelTick = duelTick;
    duelTick = async function () {
      await origDuelTick();
      await voiceTick();
      await tradeTick();
    };
  }
}

// ============================================================
// updates.html wiring — only runs if #updates-root exists
// ============================================================
function __initUpdatesPage() {
  const root = document.getElementById("updates-root");
  if (!root) return;

  const setVer = (t, cls) => {
    const e = $("verline"); if (!e) return;
    e.textContent = t; e.className = cls || "";
  };

  async function checkVersion() {
    try {
      const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) throw Error("HTTP " + r.status);
      const d = await r.json();
      setVer("Current build: " + (d.hash || d.commit || "unknown"), "ok");
    } catch (e) { setVer("version.json not found", "bad"); }
  }
  $("checknow").onclick = checkVersion;
  $("forcereload").onclick = () => { location.href = "index.html?t=" + Date.now(); };

  $("loadprofile").onclick = async () => {
    const uid = $("uid").value.trim();
    if (!uid) { $("profile").textContent = "Enter a UID first."; return; }
    $("profile").textContent = "Loading…";
    try { $("profile").textContent = JSON.stringify(await loadProfileFor(uid), null, 2); }
    catch (e) { $("profile").textContent = "Failed: " + e.message; }
  };

  $("micstart").onclick = async () => {
    try {
      await micStart(v => { $("micmeter").value = v; });
      $("micstatus").textContent = "Mic live."; $("micstatus").className = "ok";
      $("micstop").disabled = false; $("micstart").disabled = true;
    } catch (e) {
      $("micstatus").textContent = "Mic failed: " + e.message;
      $("micstatus").className = "bad";
    }
  };
  $("micstop").onclick = () => {
    micStop();
    $("micmeter").value = 0; $("micstatus").textContent = "Stopped.";
    $("micstatus").className = "";
    $("micstop").disabled = true; $("micstart").disabled = false;
  };

  $("loadtrades").onclick = async () => {
    $("trades").textContent = "Loading…";
    try {
      const list = await loadTrades();
      $("trades").textContent = list.length ? JSON.stringify(list, null, 2) : "No open trades.";
    } catch (e) { $("trades").textContent = "Failed: " + e.message; }
  };

  (async () => {
    try {
      const r = await fetch("changelog.json?t=" + Date.now(), { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        $("changelog").textContent = Array.isArray(d) ? d.join("\n") : JSON.stringify(d, null, 2);
      }
    } catch (e) {}
  })();

  checkVersion();
}
document.addEventListener("DOMContentLoaded", () => {
  __wireGameKeys();
  __initUpdatesPage();
});