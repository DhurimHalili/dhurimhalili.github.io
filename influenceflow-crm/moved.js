// The old address (https://dhurimhalili.github.io/influenceflow-crm/) after the move to Cloudflare, Dec 2026.
// Served from the public DhurimHalili.github.io repo; the source of truth is moved/ in the app repo
// (docs/product/platform.md → Hosting → "The old address").
//
// Every old link (bookmarks, media kits sent to brands, weekly-report and password-reset emails) lands on the same
// page at the new address: path, query and #hash are kept. A browser that used the app here keeps its things too:
// storage belongs to an address, so this page (same address as the old app) reads what the app left in this
// browser and hands it to the new address in one POST, never in a URL:
//   - settings and choices (if.*), the sign-in (so nobody signs in again) and this tab's unsaved drafts;
//   - edits the cloud never confirmed (a "pending" workspace copy), which the app there merges and pushes the way it
//     does after any offline spell.
// The new address writes only what it doesn't have yet, then sends the browser back here with the one-time code
// made below; only then is the old copy wiped from this browser. A failed or refused hand-over wipes nothing.
(function () {
  "use strict";
  var me = document.currentScript;
  var NEW = me.getAttribute("data-new"); // e.g. https://influenceflow-crm.example.workers.dev
  var PREFIX = me.getAttribute("data-old-path"); // "/influenceflow-crm"
  var REF = me.getAttribute("data-supabase-ref"); // the sign-in key is sb-<ref>-auth-token
  var STATE = "if-move.pending"; // { nonce, target, at } while a hand-over is out; never carried
  var DB = "influenceflow-workspace";
  var STORE = "copies";
  var msg = document.getElementById("msg");
  var go = document.getElementById("go");
  var say = function (text) { if (msg) msg.textContent = text; };

  // ---- where to land -----------------------------------------------------------------------------------------
  var path = location.pathname;
  if (path !== PREFIX && path.indexOf(PREFIX + "/") !== 0) {
    // A different page of this github.io address that doesn't exist: not ours, nothing to move.
    document.title = "Page not found";
    say("There's no page at this address.");
    if (go) go.hidden = true;
    return;
  }
  var rest = path.slice(PREFIX.length) || "/";
  if (rest === "/index.html") rest = "/";
  var params = new URLSearchParams(location.search);
  var returned = params.get("moved");
  var kept = params.get("kept") === "1";
  ["v", "moved", "kept"].forEach(function (k) { params.delete(k); }); // v = the old app's "load the new build" mark
  var query = params.toString();
  var target = rest + (query ? "?" + query : "") + location.hash;
  if (go) go.href = NEW + target;
  var leave = function (to) { location.replace(NEW + (to || target)); };

  var ls = (function () { try { return window.localStorage; } catch { return null; } })();
  var ss = (function () { try { return window.sessionStorage; } catch { return null; } })();
  var readState = function () { try { return JSON.parse((ls && ls.getItem(STATE)) || "null"); } catch { return null; } };

  // Keys the app writes (web/src: if.*, if-*, influenceflow.*, and supabase-js's own sign-in key).
  var OURS = function (k) { return /^(if\.|if-|influenceflow\.)/.test(k) || k === "sb-" + REF + "-auth-token"; };
  // Never carried as plain keys: the workspace copy goes as a pair (below) or not at all, and one-time or
  // security counters belong to this address only.
  var SKIP = /^(influenceflow\.(workspace\.v2|sync-base|pending-sync|deleted)\.|influenceflow\.login-attempts|influenceflow\.reset-sent\.|if\.gmail\.connect$|if-move\.)/;

  var keys = function (store) {
    var out = [];
    if (!store) return out;
    for (var i = 0; i < store.length; i++) { var k = store.key(i); if (k !== null) out.push(k); }
    return out;
  };

  // Open the app's IndexedDB only if it exists: opening a missing database would create it.
  var openDb = function () {
    return new Promise(function (resolve) {
      try {
        if (!window.indexedDB) return resolve(null);
        var req = indexedDB.open(DB);
        req.onupgradeneeded = function () { req.transaction.abort(); }; // didn't exist: create nothing
        req.onsuccess = function () { resolve(req.result.objectStoreNames.contains(STORE) ? req.result : (req.result.close(), null)); };
        req.onerror = req.onblocked = function () { resolve(null); };
      } catch { resolve(null); }
    });
  };
  var readPairs = function (db, ids) {
    return Promise.all(ids.map(function (id) {
      return new Promise(function (resolve) {
        if (!db) return resolve(null);
        try {
          var req = db.transaction(STORE, "readonly").objectStore(STORE).get(id);
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
        } catch { resolve(null); }
      });
    }));
  };

  // ---- the way back: the new address has it, so this browser's old copy goes --------------------------------
  if (returned) {
    var st = readState();
    if (!st || st.nonce !== returned) { leave(); return; } // not our hand-over: touch nothing
    var to = st.target;
    if (kept) { try { ls.removeItem(STATE); } catch { /* storage off */ } leave(to); return; }
    say("Tidying up this browser…");
    keys(ls).forEach(function (k) { if (OURS(k)) try { ls.removeItem(k); } catch { /* storage off */ } });
    keys(ss).forEach(function (k) { if (OURS(k)) try { ss.removeItem(k); } catch { /* storage off */ } });
    var tasks = [];
    if (window.indexedDB) ["influenceflow-workspace", "influenceflow-match"].forEach(function (name) {
      tasks.push(new Promise(function (resolve) { try { var r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = function () { resolve(); }; } catch { resolve(); } }));
    });
    if (window.caches) tasks.push(caches.keys().then(function (all) { return Promise.all(all.filter(function (k) { return k.indexOf("if-") === 0; }).map(function (k) { return caches.delete(k); })); }).catch(function () {}));
    if (navigator.serviceWorker) tasks.push(navigator.serviceWorker.getRegistrations().then(function (regs) {
      return Promise.all(regs.filter(function (r) { return new URL(r.scope).pathname.indexOf(PREFIX + "/") === 0; }).map(function (r) { return r.unregister(); }));
    }).catch(function () {}));
    var done = function () { leave(to); };
    Promise.all(tasks).then(done, done);
    setTimeout(done, 4000); // a blocked delete never holds anyone here
    return;
  }

  // ---- the way out -------------------------------------------------------------------------------------------
  var local = {};
  var session = {};
  var count = 0;
  keys(ls).forEach(function (k) { if (OURS(k) && !SKIP.test(k)) { var v = ls.getItem(k); if (v !== null) { local[k] = v; count++; } } });
  keys(ss).forEach(function (k) { if (k.startsWith("if.")) { var v = ss.getItem(k); if (v !== null) { session[k] = v; count++; } } });
  var pending = keys(ls).filter(function (k) { return k.startsWith("influenceflow.pending-sync.") && ls.getItem(k) === "1"; })
    .map(function (k) { return k.slice("influenceflow.pending-sync.".length); })
    .filter(function (id) { return /^[0-9a-f-]{36}$/i.test(id); });

  (pending.length ? openDb() : Promise.resolve(null)).then(function (db) {
    return readPairs(db, pending).then(function (found) { if (db) db.close(); return found; });
  }).then(function (found) {
    var pairs = [];
    pending.forEach(function (id, i) {
      var pair = found[i];
      try {
        // Older releases kept the copy in localStorage; IndexedDB wins where both exist (lib/workspaceCopy.ts).
        if (!pair || !pair.ws) {
          var ws = ls.getItem("influenceflow.workspace.v2." + id);
          var base = ls.getItem("influenceflow.sync-base." + id);
          pair = ws ? { ws: JSON.parse(ws), base: base ? JSON.parse(base) : null, at: new Date().toISOString() } : null;
        }
      } catch { pair = null; }
      if (!pair || !pair.ws || typeof pair.ws !== "object") return;
      pairs.push({ user: id, ws: pair.ws, base: pair.base || null, at: pair.at || new Date().toISOString(), deleted: ls.getItem("influenceflow.deleted." + id) });
    });

    if (!count && !pairs.length) { leave(); return; } // a brand opening a media kit, a new device: straight through

    var bytes = new Uint8Array(18);
    crypto.getRandomValues(bytes);
    var nonce = btoa(String.fromCharCode.apply(null, bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    try { ls.setItem(STATE, JSON.stringify({ nonce: nonce, target: target, at: new Date().toISOString() })); }
    catch { leave(); return; } // can't remember the hand-over: go without it rather than wipe on return
    say(pairs.length ? "Bringing your unsaved changes and settings along…" : "Bringing your settings along…");
    var form = document.createElement("form");
    form.method = "POST";
    form.enctype = "multipart/form-data";
    form.action = NEW + "/__move";
    var field = document.createElement("input");
    field.type = "hidden";
    field.name = "payload";
    field.value = JSON.stringify({ v: 1, nonce: nonce, target: target, local: local, session: session, pairs: pairs });
    form.appendChild(field);
    document.body.appendChild(form);
    form.submit();
  }).catch(function () { leave(); });
})();
