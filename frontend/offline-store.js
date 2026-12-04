/* ============================================================
   LectureCast — offline-store.js
   Durable local state, drafts, and replay-safe outbox.
   This layer deliberately does not add product features; it makes
   existing LectureCast workflows resilient when connectivity drops.
   ============================================================ */
(function (window) {
  'use strict';

  var DB_NAME = 'lecturecast-local';
  var DB_VERSION = 1;
  var RECORDS = 'records';
  var OUTBOX = 'outbox';
  var META = 'meta';
  var handlers = {};
  var dbPromise;

  function requestToPromise(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('IndexedDB request failed')); };
    });
  }

  function transaction(storeNames, mode) {
    return dbPromise.then(function (db) {
      return db.transaction(storeNames, mode);
    });
  }

  function open() {
    if (dbPromise) return dbPromise;
    if (!window.indexedDB) return Promise.reject(new Error('IndexedDB is not available'));
    dbPromise = new Promise(function (resolve, reject) {
      var request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function (event) {
        var db = event.target.result;
        var records;
        if (!db.objectStoreNames.contains(RECORDS)) {
          records = db.createObjectStore(RECORDS, { keyPath: 'key' });
          records.createIndex('collection', 'collection', { unique: false });
          records.createIndex('roomId', 'roomId', { unique: false });
          records.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(OUTBOX)) {
          var outbox = db.createObjectStore(OUTBOX, { keyPath: 'opId' });
          outbox.createIndex('status', 'status', { unique: false });
          outbox.createIndex('createdAt', 'createdAt', { unique: false });
          outbox.createIndex('dedupeKey', 'dedupeKey', { unique: false });
        }
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' });
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('IndexedDB could not be opened')); };
    });
    return dbPromise;
  }

  function id() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'lc-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  }

  function recordKey(collection, recordId) {
    return String(collection) + ':' + String(recordId);
  }

  function emit(type, detail) {
    try { window.dispatchEvent(new CustomEvent(type, { detail: detail || {} })); } catch (e) {}
  }

  function putRecord(collection, recordId, data, extra) {
    var value = Object.assign({
      key: recordKey(collection, recordId),
      collection: collection,
      id: recordId,
      data: data,
      updatedAt: Date.now()
    }, extra || {});
    return transaction([RECORDS], 'readwrite').then(function (tx) {
      return requestToPromise(tx.objectStore(RECORDS).put(value));
    }).then(function () {
      emit('lc:local-write', value);
      return value;
    });
  }

  function getRecord(collection, recordId) {
    return transaction([RECORDS], 'readonly').then(function (tx) {
      return requestToPromise(tx.objectStore(RECORDS).get(recordKey(collection, recordId)));
    }).then(function (value) { return value || null; });
  }

  function listRecords(collection, roomId) {
    return transaction([RECORDS], 'readonly').then(function (tx) {
      var store = tx.objectStore(RECORDS);
      var source = roomId ? store.index('roomId') : store.index('collection');
      var query = roomId ? IDBKeyRange.only(roomId) : IDBKeyRange.only(collection);
      return requestToPromise(source.getAll(query));
    }).then(function (rows) {
      return rows.filter(function (row) { return !collection || row.collection === collection; });
    });
  }

  function deleteRecord(collection, recordId) {
    return transaction([RECORDS], 'readwrite').then(function (tx) {
      return requestToPromise(tx.objectStore(RECORDS).delete(recordKey(collection, recordId)));
    }).then(function () {
      emit('lc:local-delete', { collection: collection, id: recordId });
    });
  }

  function setMeta(key, value) {
    return transaction([META], 'readwrite').then(function (tx) {
      return requestToPromise(tx.objectStore(META).put({ key: key, value: value, updatedAt: Date.now() }));
    });
  }

  function getMeta(key) {
    return transaction([META], 'readonly').then(function (tx) {
      return requestToPromise(tx.objectStore(META).get(key));
    }).then(function (row) { return row ? row.value : null; });
  }

  function queue(type, payload, options) {
    options = options || {};
    var operation = {
      opId: options.opId || id(),
      type: type,
      payload: payload,
      dedupeKey: options.dedupeKey || null,
      status: 'pending',
      retryCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    return transaction([OUTBOX], 'readwrite').then(function (tx) {
      var store = tx.objectStore(OUTBOX);
      if (!operation.dedupeKey) return requestToPromise(store.put(operation));
      return requestToPromise(store.index('dedupeKey').getAll(operation.dedupeKey)).then(function (existing) {
        var current = existing.filter(function (row) { return row.status !== 'done'; })[0];
        if (current) {
          operation.opId = current.opId;
          operation.createdAt = current.createdAt || operation.createdAt;
        }
        var writes = [requestToPromise(store.put(operation))];
        existing.forEach(function (row) {
          if (row.opId !== operation.opId && row.status !== 'syncing') writes.push(requestToPromise(store.delete(row.opId)));
        });
        return Promise.all(writes);
      });
    }).then(function () {
      emit('lc:queue-changed', operation);
      flush();
      return operation;
    });
  }

  function findQueued(dedupeKey) {
    if (!dedupeKey) return Promise.resolve(null);
    return transaction([OUTBOX], 'readonly').then(function (tx) {
      return requestToPromise(tx.objectStore(OUTBOX).index('dedupeKey').get(dedupeKey));
    });
  }

  function listQueue() {
    return transaction([OUTBOX], 'readonly').then(function (tx) {
      return requestToPromise(tx.objectStore(OUTBOX).index('createdAt').getAll());
    }).then(function (rows) {
      return rows.filter(function (row) { return row.status !== 'done'; });
    });
  }

  function updateOperation(operation) {
    operation.updatedAt = Date.now();
    return transaction([OUTBOX], 'readwrite').then(function (tx) {
      return requestToPromise(tx.objectStore(OUTBOX).put(operation));
    });
  }

  function removeOperation(opId) {
    return transaction([OUTBOX], 'readwrite').then(function (tx) {
      return requestToPromise(tx.objectStore(OUTBOX).delete(opId));
    });
  }

  function registerHandler(type, handler) { handlers[type] = handler; }

  var flushing = false;
  var flushTimer = null;
  var MAX_OPERATIONS_PER_FLUSH = 3;
  var FLUSH_GAP_MS = 250;
  function flush() {
    if (flushing || !navigator.onLine) return Promise.resolve({ skipped: true });
    flushing = true;
    emit('lc:sync-start');
    return listQueue().then(function (rows) {
      var processed = 0;
      return rows.reduce(function (chain, operation) {
        return chain.then(function () {
          if (processed >= MAX_OPERATIONS_PER_FLUSH) return;
          if (!navigator.onLine || !handlers[operation.type]) return;
          if (operation.nextRetryAt && operation.nextRetryAt > Date.now()) return;
          processed += 1;
          operation.status = 'syncing';
          return updateOperation(operation).then(function () {
            return Promise.resolve(handlers[operation.type](operation.payload, operation)).then(function () {
              return removeOperation(operation.opId).then(function () {
                emit('lc:sync-success', operation);
              });
            }).catch(function (error) {
              operation.status = 'pending';
              operation.retryCount = (operation.retryCount || 0) + 1;
              operation.lastError = String(error && error.message || error || 'Sync failed');
              operation.nextRetryAt = Date.now() + Math.min(300000, Math.pow(2, operation.retryCount) * 1000);
              return updateOperation(operation).then(function () { emit('lc:sync-error', operation); });
            });
          });
        });
      }, Promise.resolve()).then(function () {
        if (navigator.onLine && processed >= MAX_OPERATIONS_PER_FLUSH && !flushTimer) {
          flushTimer = setTimeout(function () {
            flushTimer = null;
            flush();
          }, FLUSH_GAP_MS);
        }
      });
    }).finally(function () {
      flushing = false;
      emit('lc:sync-complete');
    });
  }

  function saveDraft(kind, draftId, data) {
    return putRecord('draft:' + kind, draftId, data, { draft: true });
  }

  function getDraft(kind, draftId) { return getRecord('draft:' + kind, draftId); }

  window.LectureCastOffline = {
    open: open,
    put: putRecord,
    get: getRecord,
    list: listRecords,
    remove: deleteRecord,
    setMeta: setMeta,
    getMeta: getMeta,
    queue: queue,
    findQueued: findQueued,
    listQueue: listQueue,
    registerHandler: registerHandler,
    flush: flush,
    saveDraft: saveDraft,
    getDraft: getDraft,
    isOnline: function () { return navigator.onLine !== false; }
  };

  open().catch(function (error) { console.warn('[LectureCast] Offline store unavailable:', error); });
  window.addEventListener('online', flush);
  window.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') flush(); });
})(window);
