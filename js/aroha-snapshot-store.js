(function (global) {
  'use strict';

  var DB_NAME = 'arohadb';
  var STORE_NAME = 'phoneme_locks';

  var CSV_COLUMNS = [
    'id', 'isoTime', 'trigger', 'tag',
    'wheel1', 'wheel1Label', 'wheel2', 'wheel2Label',
    'rawF0', 'carrierL', 'carrierR', 'beatHz', 'band', 'focus',
    'phase1', 'phase2', 'drift1', 'damping1', 'boundaryMode',
    'breathGain', 'emergentGain', 'viewMode',
    'solidW', 'liquidW', 'gasW',
    'm1', 'n1', 'm2', 'n2', 'midiNote'
  ];

  function openStoreDB() {
    return new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error('IndexedDB unavailable in this browser.'));
        return;
      }
      var probe = global.indexedDB.open(DB_NAME);
      probe.onerror = function () {
        reject(probe.error || new Error('Failed to open arohadb.'));
      };
      probe.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          var s = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
          s.createIndex('ts', 'ts', { unique: false });
          s.createIndex('band', 'band', { unique: false });
        }
      };
      probe.onsuccess = function (ev) {
        var db = ev.target.result;
        if (db.objectStoreNames.contains(STORE_NAME)) {
          resolve(db);
          return;
        }
        var nextVersion = db.version + 1;
        db.close();
        var upg = global.indexedDB.open(DB_NAME, nextVersion);
        upg.onerror = function () {
          reject(upg.error || new Error('Failed to upgrade arohadb schema.'));
        };
        upg.onupgradeneeded = function (ev2) {
          var db2 = ev2.target.result;
          if (!db2.objectStoreNames.contains(STORE_NAME)) {
            var s2 = db2.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
            s2.createIndex('ts', 'ts', { unique: false });
            s2.createIndex('band', 'band', { unique: false });
          }
        };
        upg.onsuccess = function (ev2) { resolve(ev2.target.result); };
      };
    });
  }

  function saveLock(record) {
    return openStoreDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var req = store.add(record);
        req.onsuccess = function (ev) {
          record.id = ev.target.result;
          resolve(record);
        };
        req.onerror = function () { reject(req.error); };
        tx.oncomplete = function () { db.close(); };
      });
    });
  }

  function listLocks() {
    return openStoreDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var store = tx.objectStore(STORE_NAME);
        var req = store.getAll();
        req.onsuccess = function (ev) {
          var rows = ev.target.result || [];
          rows.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
          resolve(rows);
        };
        req.onerror = function () { reject(req.error); };
        tx.oncomplete = function () { db.close(); };
      });
    });
  }

  function deleteLock(id) {
    return openStoreDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var req = store.delete(id);
        req.onsuccess = function () { resolve(true); };
        req.onerror = function () { reject(req.error); };
        tx.oncomplete = function () { db.close(); };
      });
    });
  }

  function clearLocks() {
    return openStoreDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var req = store.clear();
        req.onsuccess = function () { resolve(true); };
        req.onerror = function () { reject(req.error); };
        tx.oncomplete = function () { db.close(); };
      });
    });
  }

  function csvEscape(v) {
    if (v === null || typeof v === 'undefined') return '';
    var s = String(v);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function fileStamp() {
    var d = new Date();
    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' +
      pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }

  function triggerDownload(filename, mime, content) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 150);
  }

  function exportJSON(rows) {
    var payload = {
      schema: 'aroha_phoneme_locks_v1',
      exportedAt: new Date().toISOString(),
      count: rows.length,
      locks: rows
    };
    triggerDownload(
      'aroha_phoneme_locks_' + fileStamp() + '.json',
      'application/json;charset=utf-8',
      JSON.stringify(payload, null, 2)
    );
  }

  function exportCSV(rows) {
    var lines = [CSV_COLUMNS.join(',')];
    rows.forEach(function (r) {
      var line = CSV_COLUMNS.map(function (col) {
        return csvEscape(r[col]);
      }).join(',');
      lines.push(line);
    });
    triggerDownload(
      'aroha_phoneme_locks_' + fileStamp() + '.csv',
      'text/csv;charset=utf-8',
      lines.join('\r\n')
    );
  }

  global.ArohaSnapshotStore = {
    DB_NAME: DB_NAME,
    STORE_NAME: STORE_NAME,
    saveLock: saveLock,
    listLocks: listLocks,
    deleteLock: deleteLock,
    clearLocks: clearLocks,
    exportJSON: exportJSON,
    exportCSV: exportCSV
  };
})(typeof window !== 'undefined' ? window : globalThis);