/* ============================================================
   LectureCast — library.js
   Dedicated offline library for recordings and future PDF materials.
   ============================================================ */
(function (window) {
  'use strict';

  var items = [];
  var activeUrl = null;
  var audio;
  var currentItem = null;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }

  function dateText(value) {
    var date = new Date(value || Date.now());
    return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function durationText(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '0:00';
    var minutes = Math.floor(seconds / 60);
    var secs = Math.floor(seconds % 60);
    return minutes + ':' + String(secs).padStart(2, '0');
  }

  function clearUrl() {
    if (activeUrl) { URL.revokeObjectURL(activeUrl); activeUrl = null; }
  }

  function recordings() {
    return items.filter(function (item) { return item.type === 'recording' && item.blob instanceof Blob; });
  }

  function pdfs() {
    return items.filter(function (item) { return item.type === 'pdf' || item.mimeType === 'application/pdf'; });
  }

  function renderRecordings() {
    var container = document.getElementById('recordingsList');
    var rows = recordings();
    if (!rows.length) {
      container.innerHTML = '<div class="empty-state"><p>No recordings yet.</p><p class="body-sm text-muted">Record a lecture while listening and it will appear here.</p></div>';
      return;
    }
    container.innerHTML = rows.map(function (item) {
      return '<button type="button" class="info-card" data-recording-id="' + esc(item.id) + '" style="width:100%;text-align:left;display:flex;align-items:center;gap:12px;margin-bottom:12px;border:0;cursor:pointer;color:inherit">' +
        '<div style="width:46px;height:46px;border-radius:50%;background:var(--primary);color:#fff;display:flex;align-items:center;justify-content:center;flex:0 0 auto">▶</div>' +
        '<div style="min-width:0;flex:1"><div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(item.title || 'Lecture recording') + '</div>' +
        '<div class="body-sm text-muted">' + esc(item.lecturerName || 'Lecturer') + '</div>' +
        '<div class="body-sm text-muted">' + esc(dateText(item.attendanceAt || item.recordedAt || item.savedAt)) + (item.durationSeconds ? ' · ' + durationText(item.durationSeconds) : '') + '</div></div>' +
        '<span aria-hidden="true">›</span></button>';
    }).join('');
    container.querySelectorAll('[data-recording-id]').forEach(function (button) {
      button.addEventListener('click', function () { openPlayer(button.getAttribute('data-recording-id')); });
    });
  }

  function renderPdfs() {
    var container = document.getElementById('pdfsList');
    var rows = pdfs();
    if (!rows.length) {
      container.innerHTML = '<div class="empty-state"><p>No PDFs saved yet.</p><p class="body-sm text-muted">PDF class materials will appear here when that feature is available.</p></div>';
      return;
    }
    container.innerHTML = rows.map(function (item) {
      return '<button type="button" class="info-card" data-pdf-id="' + esc(item.id) + '" style="width:100%;text-align:left;display:flex;align-items:center;gap:12px;margin-bottom:12px;border:0;cursor:pointer;color:inherit">' +
        '<div style="width:42px;height:46px;border-radius:8px;background:#ef4444;color:#fff;display:flex;align-items:center;justify-content:center;font-size:.7rem;font-weight:800">PDF</div>' +
        '<div><div style="font-weight:700">' + esc(item.title || item.filename || 'Class PDF') + '</div><div class="body-sm text-muted">' + esc(item.lecturerName || 'Lecturer') + ' · ' + esc(dateText(item.savedAt)) + '</div></div></button>';
    }).join('');
    container.querySelectorAll('[data-pdf-id]').forEach(function (button) {
      button.addEventListener('click', function () { openPdf(button.getAttribute('data-pdf-id')); });
    });
  }

  function openPlayer(id) {
    currentItem = items.find(function (item) { return item.id === id; });
    if (!currentItem || !(currentItem.blob instanceof Blob)) return;
    clearUrl();
    activeUrl = URL.createObjectURL(currentItem.blob);
    audio.src = activeUrl;
    audio.currentTime = 0;
    document.getElementById('playerTitle').textContent = currentItem.title || 'Lecture recording';
    document.getElementById('playerMeta').textContent = [currentItem.lecturerName || 'Lecturer', currentItem.courseCode || currentItem.courseTitle || '', dateText(currentItem.attendanceAt || currentItem.recordedAt || currentItem.savedAt)].filter(Boolean).join(' · ');
    document.getElementById('playerCurrent').textContent = '0:00';
    document.getElementById('playerDuration').textContent = durationText(currentItem.durationSeconds || 0);
    document.getElementById('playerSeek').value = 0;
    document.getElementById('audioPlayerPanel').hidden = false;
    document.getElementById('recordingsPanel').hidden = true;
    document.getElementById('pdfsPanel').hidden = true;
    document.getElementById('recordingsTab').parentElement.hidden = true;
    audio.load();
  }

  function closePlayer() {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    clearUrl();
    document.getElementById('audioPlayerPanel').hidden = true;
    document.getElementById('recordingsPanel').hidden = false;
    document.getElementById('recordingsTab').parentElement.hidden = false;
  }

  function openPdf(id) {
    var item = items.find(function (row) { return row.id === id; });
    if (!item || !(item.blob instanceof Blob)) return;
    var url = URL.createObjectURL(item.blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function showTab(tab) {
    var recordingsTab = document.getElementById('recordingsTab');
    var pdfsTab = document.getElementById('pdfsTab');
    var recordingsPanel = document.getElementById('recordingsPanel');
    var pdfsPanel = document.getElementById('pdfsPanel');
    var isRecordings = tab === 'recordings';
    recordingsTab.classList.toggle('active', isRecordings);
    pdfsTab.classList.toggle('active', !isRecordings);
    recordingsTab.style.borderColor = isRecordings ? 'var(--primary)' : 'var(--border)';
    pdfsTab.style.borderColor = isRecordings ? 'var(--border)' : 'var(--primary)';
    recordingsTab.setAttribute('aria-selected', String(isRecordings));
    pdfsTab.setAttribute('aria-selected', String(!isRecordings));
    recordingsPanel.hidden = !isRecordings;
    pdfsPanel.hidden = isRecordings;
  }

  function bind() {
    audio = document.getElementById('libraryAudio');
    var recordingsTab = document.getElementById('recordingsTab');
    var pdfsTab = document.getElementById('pdfsTab');
    recordingsTab.addEventListener('click', function () { showTab('recordings'); });
    pdfsTab.addEventListener('click', function () { showTab('pdfs'); });
    if (window.bindSwipeTabStrip) {
      var librarySurface = document.querySelector('.page-content');
      bindSwipeTabStrip(recordingsTab.parentElement, [recordingsTab, pdfsTab], function (tab) { tab.click(); }, librarySurface);
    }
    document.getElementById('closePlayerBtn').addEventListener('click', closePlayer);
    document.getElementById('playerPlay').addEventListener('click', function () {
      if (audio.paused) audio.play(); else audio.pause();
    });
    document.getElementById('playerBack15').addEventListener('click', function () { audio.currentTime = Math.max(0, audio.currentTime - 15); });
    document.getElementById('playerForward15').addEventListener('click', function () { audio.currentTime = Math.min(audio.duration || Infinity, audio.currentTime + 15); });
    document.getElementById('playerSpeed').addEventListener('change', function (e) { audio.playbackRate = Number(e.target.value); });
    document.getElementById('playerSeek').addEventListener('input', function (e) { if (audio.duration) audio.currentTime = Number(e.target.value) / 100 * audio.duration; });
    audio.addEventListener('loadedmetadata', function () { document.getElementById('playerDuration').textContent = durationText(audio.duration); });
    audio.addEventListener('timeupdate', function () {
      document.getElementById('playerCurrent').textContent = durationText(audio.currentTime);
      document.getElementById('playerSeek').value = audio.duration ? audio.currentTime / audio.duration * 100 : 0;
    });
    audio.addEventListener('play', function () { document.getElementById('playerPlay').textContent = 'Pause'; document.getElementById('playerDisc').style.animation = 'lcDiscSpin 4s linear infinite'; });
    audio.addEventListener('pause', function () { document.getElementById('playerPlay').textContent = 'Play'; document.getElementById('playerDisc').style.animation = 'none'; });
    var style = document.createElement('style');
    style.textContent = '@keyframes lcDiscSpin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}';
    document.head.appendChild(style);
  }

  document.addEventListener('DOMContentLoaded', function () {
    bind();
    window.LectureCastDownloads.list().then(function (rows) { items = rows; renderRecordings(); renderPdfs(); }).catch(function () { renderRecordings(); renderPdfs(); });
  });
  window.addEventListener('beforeunload', function () { if (audio) audio.pause(); clearUrl(); });
})(window);
