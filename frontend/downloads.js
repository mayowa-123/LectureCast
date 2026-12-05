/* ============================================================
   LectureCast — downloads.js
   In-app library for recordings, notes, and cached class materials.
   Blobs remain inside IndexedDB and are never sent to the device's
   normal Downloads or music folders.
   ============================================================ */
(function (window) {
  'use strict';

  var COLLECTION = 'lc:library';
  var activeUrls = [];

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }

  function getUser() {
    var user = null;
    try { user = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null'); } catch (e) {}
    var authUser = window.LectureCastFirebase && window.LectureCastFirebase.auth && window.LectureCastFirebase.auth.currentUser;
    return { id: (authUser && authUser.uid) || (user && user.uid) || 'local-user', name: (user && (user.fullName || user.displayName)) || (authUser && authUser.displayName) || 'Student' };
  }

  function id(prefix) {
    return prefix + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  }

  function save(item) {
    if (!window.LectureCastOffline) return Promise.reject(new Error('Offline storage is unavailable'));
    item = Object.assign({
      id: id('saved'),
      type: 'material',
      title: 'Class material',
      savedAt: Date.now(),
      studentId: getUser().id,
      studentName: getUser().name
    }, item || {});
    return window.LectureCastOffline.put(COLLECTION, item.id, item, { roomId: item.roomId || null });
  }

  function list() {
    if (!window.LectureCastOffline) return Promise.resolve([]);
    return window.LectureCastOffline.list(COLLECTION).then(function (rows) {
      return rows.map(function (row) { return row.data || row; }).sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
    });
  }

  function remove(itemId) { return window.LectureCastOffline.remove(COLLECTION, itemId); }

  function formatDate(ts) {
    var date = new Date(ts || Date.now());
    return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function typeLabel(type) {
    return ({ recording:'Audio recording', note:'Note', question:'Question', pdf:'PDF', image:'Image', video:'Video', audio:'Audio', material:'Class material' })[type] || 'Class material';
  }

  function clearUrls() {
    activeUrls.forEach(function (url) { try { URL.revokeObjectURL(url); } catch (e) {} });
    activeUrls = [];
  }

  function render(container) {
    if (!container) return Promise.resolve();
    clearUrls();
    return list().then(function (items) {
      if (!items.length) {
        container.innerHTML = '<div class="empty-state"><p>No saved items yet.</p><p class="body-sm text-muted">Save a recording or class note and it will stay here for offline playback.</p></div>';
        return;
      }
      container.innerHTML = items.map(function (item) {
        var hasBlob = item.blob instanceof Blob;
        var url = hasBlob ? URL.createObjectURL(item.blob) : '';
        if (url) activeUrls.push(url);
        var lecturer = item.lecturerName || 'Lecturer';
        var meta = [lecturer, formatDate(item.recordedAt || item.savedAt)].join(' · ');
        var body = item.type === 'note' || item.type === 'question'
          ? '<p style="margin:8px 0 0; white-space:pre-wrap; color:var(--text-muted)">' + esc(item.text || item.content || '') + '</p>'
          : (item.type === 'recording' && url ?
            '<audio controls preload="metadata" style="width:100%; margin-top:10px" src="' + url + '"></audio>' +
            '<div style="display:flex;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap">' +
              '<button class="btn btn-secondary btn-sm" type="button" data-library-skip="-15">−15s</button>' +
              '<button class="btn btn-secondary btn-sm" type="button" data-library-skip="15">+15s</button>' +
              '<label class="body-sm text-muted" style="display:flex;align-items:center;gap:5px;margin-left:auto">Speed <select class="form-input btn-sm" data-library-speed style="width:auto;padding:4px 8px"><option value="1">1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>' +
            '</div>' : '<p class="body-sm text-muted" style="margin-top:8px">Saved in LectureCast for offline access.</p>');
        return '<article class="info-card" style="margin-bottom:12px" data-saved-id="' + esc(item.id) + '">' +
          '<div style="display:flex; gap:10px; align-items:flex-start">' +
            '<div class="class-card-icon" style="flex:0 0 auto"><span style="font-size:0.7rem;font-weight:700">' + esc(typeLabel(item.type).split(' ')[0]) + '</span></div>' +
            '<div style="min-width:0;flex:1"><div style="font-weight:700">' + esc(item.title || typeLabel(item.type)) + '</div>' +
            '<div class="body-sm text-muted">' + esc(meta) + '</div>' + body + '</div>' +
            '<button class="btn btn-text btn-sm" data-library-remove="' + esc(item.id) + '" aria-label="Remove saved item">Remove</button>' +
          '</div></article>';
      }).join('');
      container.querySelectorAll('[data-library-remove]').forEach(function (button) {
        button.addEventListener('click', function () {
          remove(button.getAttribute('data-library-remove')).then(function () { render(container); if (window.Toast) Toast.success('Removed from LectureCast.'); });
        });
      });
      container.querySelectorAll('[data-library-skip]').forEach(function (button) {
        button.addEventListener('click', function () {
          var player = button.closest('[data-saved-id]').querySelector('audio');
          if (player) player.currentTime = Math.max(0, Math.min(player.duration || Infinity, player.currentTime + Number(button.getAttribute('data-library-skip'))));
        });
      });
      container.querySelectorAll('[data-library-speed]').forEach(function (select) {
        select.addEventListener('change', function () {
          var player = select.closest('[data-saved-id]').querySelector('audio');
          if (player) player.playbackRate = Number(select.value);
        });
      });
    });
  }

  window.LectureCastDownloads = {
    save: save,
    saveRecording: function (blob, metadata) { return save(Object.assign({ type:'recording', title:'Lecture recording', blob:blob, mimeType:blob.type, size:blob.size }, metadata || {})); },
    saveNote: function (content, metadata) { return save(Object.assign({ type:'note', title:'Lecture notes', text:content }, metadata || {})); },
    list: list,
    remove: remove,
    render: render,
    typeLabel: typeLabel
  };

  window.addEventListener('beforeunload', clearUrls);
  document.addEventListener('DOMContentLoaded', function () {
    var container = document.getElementById('savedLibraryList');
    if (container) render(container);
  });
})(window);
