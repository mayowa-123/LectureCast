/* ============================================================
   LectureCast — offline-ui.js
   Shared connectivity, sync status, and durable draft helpers.
   ============================================================ */
(function (window, document) {
  'use strict';

  var store = window.LectureCastOffline;
  var status = { online: navigator.onLine !== false, syncing: false, pending: 0, failed: 0 };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char];
    });
  }

  function mount() {
    if (!document.body || document.getElementById('lcOfflineBar')) return;
    var bar = document.createElement('div');
    bar.id = 'lcOfflineBar';
    bar.setAttribute('role', 'status');
    bar.setAttribute('aria-live', 'polite');
    bar.innerHTML = '<span class="lc-offline-dot"></span><span id="lcOfflineLabel">Online</span><button id="lcSyncNow" type="button" class="lc-offline-sync">Sync now</button>';
    document.body.insertBefore(bar, document.body.firstChild);
    var button = document.getElementById('lcSyncNow');
    if (button) button.addEventListener('click', function () {
      if (store) store.flush().then(update);
    });
    update();
  }

  function update() {
    var bar = document.getElementById('lcOfflineBar');
    var label = document.getElementById('lcOfflineLabel');
    var button = document.getElementById('lcSyncNow');
    if (!bar || !label) return;
    status.online = navigator.onLine !== false;
    bar.className = 'lc-offline-bar ' + (status.online ? (status.syncing ? 'lc-syncing' : '') : 'lc-is-offline');
    bar.hidden = status.online && !status.syncing && !status.pending;
    bar.style.display = bar.hidden ? 'none' : '';
    if (!status.online) label.textContent = status.pending ? 'Offline · ' + status.pending + ' pending' : 'Offline · saved on this device';
    else if (status.syncing) label.textContent = 'Syncing…';
    else if (status.pending) label.textContent = status.pending + ' pending · saved locally';
    else label.textContent = 'Online · all changes saved';
    if (button) button.hidden = !status.online || !status.pending;
  }

  function refreshQueueCount() {
    if (!store) return;
    store.listQueue().then(function (rows) {
      status.pending = rows.length;
      status.failed = rows.filter(function (row) { return row.lastError; }).length;
      update();
    }).catch(function () {});
  }

  function toast(message, type) {
    if (window.Toast && typeof window.Toast.info === 'function') {
      if (type === 'error' && window.Toast.error) window.Toast.error(message);
      else if (type === 'success' && window.Toast.success) window.Toast.success(message);
      else window.Toast.info(message);
      return;
    }
    var node = document.createElement('div');
    node.className = 'lc-offline-toast ' + (type || '');
    node.textContent = message;
    document.body.appendChild(node);
    setTimeout(function () { node.classList.add('lc-offline-toast-hide'); setTimeout(function () { node.remove(); }, 250); }, 3600);
  }

  function registerDefaultHandlers() {
    if (!store) return;
    store.registerHandler('local.record', function (payload) {
      if (!payload || !payload.collection || !payload.id) throw new Error('Invalid local record operation');
      return store.put(payload.collection, payload.id, payload.data, payload.extra);
    });
    store.registerHandler('local.delete', function (payload) {
      return store.remove(payload.collection, payload.id);
    });
    var firebaseApi = window.LectureCastFirebase;
    if (!firebaseApi) return;
    store.registerHandler('firebase.rtdb.set', function (payload) {
      return firebaseApi.rtdb.ref(payload.path).set(payload.value);
    });
    store.registerHandler('firebase.rtdb.update', function (payload) {
      return firebaseApi.rtdb.ref(payload.path).update(payload.value);
    });
    store.registerHandler('firebase.rtdb.remove', function (payload) {
      return firebaseApi.rtdb.ref(payload.path).remove();
    });
    store.registerHandler('firebase.firestore.set', function (payload) {
      return firebaseApi.db.collection(payload.collection).doc(payload.id).set(payload.value, payload.options || {});
    });
    store.registerHandler('firebase.firestore.update', function (payload) {
      return firebaseApi.db.collection(payload.collection).doc(payload.id).update(payload.value);
    });
    store.registerHandler('firebase.firestore.pathSet', function (payload) {
      return firebaseApi.db.doc(payload.path).set(payload.value, payload.options || {});
    });
  }

  function queueRemote(type, payload, dedupeKey) {
    if (!store) return Promise.reject(new Error('Offline storage is unavailable'));
    return store.queue(type, payload, { dedupeKey: dedupeKey }).then(function (operation) {
      refreshQueueCount();
      return operation;
    });
  }

  function cacheRtdbSnapshot(snapshotId, value, roomId, path) {
    if (!store) return Promise.resolve(null);
    return store.put('rtdb:snapshot', snapshotId, value, { roomId: roomId || null, path: path || null });
  }

  function queueRtdbSet(path, value, dedupeKey) {
    return queueRemote('firebase.rtdb.set', { path: path, value: value }, dedupeKey || 'rtdb:set:' + path);
  }

  function queueRtdbUpdate(path, value, dedupeKey) {
    return queueRemote('firebase.rtdb.update', { path: path, value: value }, dedupeKey || 'rtdb:update:' + path);
  }

  function queueFirestoreSet(collection, id, value, options, dedupeKey) {
    return queueRemote('firebase.firestore.set', { collection: collection, id: id, value: value, options: options || { merge: true } }, dedupeKey || 'firestore:set:' + collection + ':' + id);
  }

  function queueFirestorePathSet(path, value, options, dedupeKey) {
    return queueRemote('firebase.firestore.pathSet', { path: path, value: value, options: options || { merge: true } }, dedupeKey || 'firestore:pathSet:' + path);
  }

  function queueFirestoreUpdate(collection, id, value, dedupeKey) {
    return queueRemote('firebase.firestore.update', { collection: collection, id: id, value: value }, dedupeKey || 'firestore:update:' + collection + ':' + id);
  }

  function queueLocalRecord(collection, id, data, extra, dedupeKey) {
    if (!store) return Promise.reject(new Error('Offline storage is unavailable'));
    return store.put(collection, id, data, extra).then(function () {
      return store.queue('local.record', { collection: collection, id: id, data: data, extra: extra }, { dedupeKey: dedupeKey });
    }).then(function (operation) {
      refreshQueueCount();
      return operation;
    });
  }

  function saveDraft(kind, id, data) {
    if (!store) return Promise.resolve(null);
    return store.saveDraft(kind, id, data).then(function () {
      refreshQueueCount();
      return data;
    });
  }

  window.LectureCastOfflineUI = {
    update: update,
    refreshQueueCount: refreshQueueCount,
    toast: toast,
    queueLocalRecord: queueLocalRecord,
    queueRemote: queueRemote,
    cacheRtdbSnapshot: cacheRtdbSnapshot,
    queueRtdbSet: queueRtdbSet,
    queueRtdbUpdate: queueRtdbUpdate,
    queueFirestoreSet: queueFirestoreSet,
    queueFirestorePathSet: queueFirestorePathSet,
    queueFirestoreUpdate: queueFirestoreUpdate,
    saveDraft: saveDraft
  };

  window.addEventListener('online', function () {
    status.online = true;
    update();
    refreshQueueCount();
    toast('Connection restored. Your saved changes will sync now.', 'success');
  });
  window.addEventListener('offline', function () {
    status.online = false;
    update();
    toast('You are offline. Changes will be saved on this device.', '');
  });
  window.addEventListener('lc:sync-start', function () { status.syncing = true; update(); });
  window.addEventListener('lc:sync-complete', function () { status.syncing = false; refreshQueueCount(); update(); });
  window.addEventListener('lc:sync-error', function (event) {
    status.syncing = false;
    refreshQueueCount();
    if (event.detail && event.detail.lastError) toast('A saved change will retry when the connection is stable.', '');
  });

  document.addEventListener('DOMContentLoaded', function () {
    mount();
    registerDefaultHandlers();
    refreshQueueCount();
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('service-worker.js').catch(function (error) {
        console.warn('[LectureCast] Service worker registration failed:', error);
      });
    }
  });
})(window, document);
