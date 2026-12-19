/* LectureCast share actions: native share sheet first, clipboard/manual fallback. */
(function () {
  'use strict';

  var APP_TITLE = 'LectureCast';
  var APP_DESCRIPTION = 'Join live classes, mark attendance by location, and learn without stress.';

  function copyText(text, successMessage) {
    var copied = function () {
      if (window.Toast && Toast.success) Toast.success(successMessage || 'Copied to clipboard.');
      else window.alert(successMessage || 'Copied to clipboard.');
    };
    var failed = function () {
      window.prompt('Copy this text:', text);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(copied).catch(failed);
    }
    failed();
    return Promise.resolve(false);
  }

  async function share(payload, fallbackText, successMessage) {
    if (navigator.share) {
      try {
        await navigator.share(payload);
        return true;
      } catch (error) {
        if (error && error.name === 'AbortError') return false;
      }
    }
    return copyText(fallbackText, successMessage);
  }

  window.LectureCastShare = {
    app: function () {
      var url = window.location.origin + '/';
      return share(
        { title: APP_TITLE, url: url },
        url,
        'LectureCast link copied.'
      );
    },
    liveClass: function (room) {
      room = room || {};
      var code = String(room.code || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(code)) {
        if (window.Toast && Toast.error) Toast.error('This class share link is not available yet.');
        return Promise.resolve(false);
      }
      var url = window.location.origin + '/join/' + encodeURIComponent(code);
      var message = 'Join this live class on LectureCast. Room Code: ' + code + ' Link: ' + url;
      return share(
        { title: (room.courseTitle || room.courseCode || 'Live class') + ' — LectureCast', text: message },
        message,
        'Class invitation copied.'
      );
    }
  };

  document.addEventListener('DOMContentLoaded', function () {
    var appButton = document.getElementById('shareLectureCastButton');
    if (appButton) appButton.addEventListener('click', function () { window.LectureCastShare.app(); });

    var classButton = document.getElementById('shareLiveClassButton');
    if (classButton) classButton.addEventListener('click', function () {
      var room = window.BroadcastScreen && window.BroadcastScreen.roomData;
      if (!room && window.ListeningScreen) room = window.ListeningScreen.roomData;
      window.LectureCastShare.liveClass(room);
    });
  });
})();
