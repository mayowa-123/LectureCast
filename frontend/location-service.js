
/* ============================================================
   LectureCast — location-service.js
   Geofencing: Check if student within 1km of lecture room
   Background location tracking
   ============================================================ */

var LocationService = {
  _isSupported: !!navigator.geolocation,
  _watchId: null,
  _lastLocation: null,

  startTracking: function() {
    if (!this._isSupported) {
      console.warn('[Location] Geolocation not supported');
      return;
    }

    console.log('[Location] Starting location tracking...');

    navigator.geolocation.getCurrentPosition(
      function(position) {
        LocationService._remember({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: Date.now()
        });
      },
      function(error) {
        console.warn('[Location] Initial location error:', error.message);
      },
      {
        enableHighAccuracy: true,
        timeout: 25000,
        maximumAge: 0
      }
    );

    this._watchId = navigator.geolocation.watchPosition(
      function(position) {
        LocationService._remember({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: Date.now()
        });
      },
      function(error) {
        console.warn('[Location] Watch error:', error.message);
      },
      {
        enableHighAccuracy: true,
        timeout: 25000,
        maximumAge: 5000
      }
    );
  },

  stopTracking: function() {
    if (this._watchId !== null) {
      navigator.geolocation.clearWatch(this._watchId);
      this._watchId = null;
      console.log('[Location] Tracking stopped');
    }
  },

  _remember: function(loc) {
    LocationService._lastLocation = loc;
    try {
      localStorage.setItem('lc_last_location', JSON.stringify(loc));
    } catch (e) {
      console.warn('[Location] Could not cache location:', e);
    }
  },

  getRecentLocation: function(maxAgeMs) {
    var loc = LocationService._lastLocation;

    if (!loc) {
      try {
        loc = JSON.parse(localStorage.getItem('lc_last_location') || 'null');
      } catch (e) {
        loc = null;
      }
    }

    if (!loc || typeof loc.lat !== 'number' ||
        typeof loc.lng !== 'number') {
      return null;
    }

    if (Date.now() - (loc.timestamp || 0) >
        (maxAgeMs || 15 * 60 * 1000)) {
      return null;
    }

    return loc;
  },

  getCurrentLocation: function() {
    if (!LocationService._isSupported) {
      return Promise.reject(
        new Error('Geolocation not supported')
      );
    }

    function attempt(options) {
      return new Promise(function(resolve, reject) {
        navigator.geolocation.getCurrentPosition(
          function(position) {
            resolve({
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              accuracy: position.coords.accuracy,
              timestamp: Date.now()
            });
          },
          function(error) {
            var reason =
              error.code === 1 ? 'Location permission denied' :
              error.code === 2 ? 'Location unavailable' :
              error.code === 3 ? 'Location timed out' :
              'Location error';

            var err = new Error(reason + ': ' + error.message);
            err.code = error.code;
            reject(err);
          },
          options
        );
      });
    }

    return attempt({
      enableHighAccuracy: true,
      timeout: 25000,
      maximumAge: 0
    }).catch(function(err) {
      if (err.code === 1) throw err;

      console.warn(
        '[Location] GPS attempt failed; trying fallback:',
        err.message
      );

      return attempt({
        enableHighAccuracy: false,
        timeout: 15000,
        maximumAge: 15000
      });
    }).then(function(location) {
      LocationService._remember(location);
      return location;
    });
  },

  GEOFENCE_KM: 1,
  MAX_ACCURACY_METERS: 150,
  RECENT_LOCATION_MAX_AGE_MS: 90 * 1000,

  calculateDistance: function(lat1, lng1, lat2, lng2) {
    var R = 6371;

    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLng = (lng2 - lng1) * Math.PI / 180;

    var a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) *
      Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);

    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c;
  },

  checkProximity: async function(roomLat, roomLng, maxDistanceKm) {
    console.log('[Location] Checking proximity...');

    if (!this._isSupported) {
      return {
        allowed: false,
        distance: null,
        message: 'Location services are not available on this device.'
      };
    }

    try {
      var studentLoc = this.getRecentLocation(
        this.RECENT_LOCATION_MAX_AGE_MS
      );

      var cachedIsAccurate =
        studentLoc &&
        typeof studentLoc.accuracy === 'number' &&
        isFinite(studentLoc.accuracy) &&
        studentLoc.accuracy <= this.MAX_ACCURACY_METERS;

      if (!cachedIsAccurate) {
        studentLoc = await this.getCurrentLocation();
      }

      if (typeof studentLoc.accuracy !== 'number' ||
          !isFinite(studentLoc.accuracy) ||
          studentLoc.accuracy > this.MAX_ACCURACY_METERS) {
        return {
          allowed: false,
          distance: null,
          message:
            'Your location is not accurate enough (' +
            (typeof studentLoc.accuracy === 'number'
              ? Math.round(studentLoc.accuracy) + 'm'
              : 'unknown accuracy') +
            '). Turn on precise location/GPS and try again in an open area.'
        };
      }

      var distance = this.calculateDistance(
        studentLoc.lat,
        studentLoc.lng,
        roomLat,
        roomLng
      );

      console.log(
        '[Location] Student distance:',
        distance.toFixed(2),
        'km'
      );

      if (distance <= maxDistanceKm) {
        return {
          allowed: true,
          distance: distance,
          message: null
        };
      }

      return {
        allowed: false,
        distance: distance,
        message:
          'Too far from lecture room (' +
          distance.toFixed(2) +
          ' km away). Please get closer.'
      };

    } catch(err) {
      console.error(
        '[Location] Proximity error:',
        err.message
      );

      return {
        allowed: false,
        distance: null,
        message:
          err && err.code === 1
            ? 'Location permission is denied. Allow precise location for this site.'
            : err && err.code === 3
              ? 'Location request timed out. Keep GPS on and try again.'
              : 'Could not determine your location. Check GPS and browser location permission.'
      };
    }
  },

  getLastLocation: function() {
    return this._lastLocation;
  },

  isSupported: function() {
    return this._isSupported;
  }
};

window.LocationService = LocationService;
