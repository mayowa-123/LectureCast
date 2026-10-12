/* ============================================================
   LectureCast — location-service.js
   Geofencing: Check if student within 1km of lecture room
   Background location tracking
   ============================================================ */

var LocationService = {
  _isSupported: !!navigator.geolocation,
  _watchId: null,
  _lastLocation: null,

  /**
   * Start background location tracking
   * Called once when student logs in
   */
  startTracking: function() {
    if (!this._isSupported) {
      console.warn('[Location] Geolocation not supported on this device');
      Toast.warning('Location services not available on your device');
      return;
    }

    console.log('[Location] Starting background tracking...');

    // Request permission once
    navigator.geolocation.getCurrentPosition(
      function(position) {
        console.log('[Location] ✅ Permission granted');
        console.log('[Location] Current location:', position.coords.latitude, position.coords.longitude);
        LocationService._lastLocation = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: Date.now()
        };
      },
      function(error) {
        console.warn('[Location] Permission denied or error:', error.message);
        Toast.warning('Location permission denied. You may not be able to join classes from outside campus.');
      },
      {
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 0
      }
    );

    // Watch location (background)
    this._watchId = navigator.geolocation.watchPosition(
      function(position) {
        LocationService._lastLocation = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: Date.now()
        };
        console.log('[Location] Updated:', position.coords.latitude, position.coords.longitude);
      },
      function(error) {
        console.warn('[Location] Watch error:', error.message);
      },
      {
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 5000 // Cache location for 5 seconds
      }
    );
  },

  /**
   * Stop background tracking
   */
  stopTracking: function() {
    if (this._watchId !== null) {
      navigator.geolocation.clearWatch(this._watchId);
      this._watchId = null;
      console.log('[Location] Tracking stopped');
    }
  },

  /**
   * Get current location
   */
  getCurrentLocation: function() {
    return new Promise(function(resolve, reject) {
      if (!LocationService._isSupported) {
        reject(new Error('Geolocation not supported'));
        return;
      }

      navigator.geolocation.getCurrentPosition(
        function(position) {
          resolve({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy
          });
        },
        function(error) {
          var reason = error.code === 1 ? 'Location permission denied'
                       : error.code === 2 ? 'Location unavailable (turn on GPS)'
                       : error.code === 3 ? 'Location timed out'
                       : 'Location error';
          reject(new Error(reason + ': ' + error.message));
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 0
        }
      );
    });
  },

  /**
   * Calculate distance between two points (Haversine formula)
   * Returns distance in kilometers
   */
  calculateDistance: function(lat1, lng1, lat2, lng2) {
    var R = 6371; // Earth's radius in km
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLng = (lng2 - lng1) * Math.PI / 180;
    var a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    var distance = R * c;
    return distance;
  },

  /**
   * Check if student is within range of lecture room
   * Returns: { allowed: boolean, distance: number, message: string }
   */
  checkProximity: async function(roomLat, roomLng, maxDistanceKm) {
    console.log('[Location] Checking proximity...');
    
    if (!this._isSupported) {
      console.warn('[Location] Geolocation not supported');
      return {
        allowed: false,
        distance: null,
        message: 'Location services not available on your device'
      };
    }

    try {
      var studentLoc = await this.getCurrentLocation();
      var distance = this.calculateDistance(
        studentLoc.lat, studentLoc.lng,
        roomLat, roomLng
      );

      console.log('[Location] Student distance from room: ' + distance.toFixed(2) + ' km');

      if (distance <= maxDistanceKm) {
        console.log('[Location] ✅ Within range');
        return {
          allowed: true,
          distance: distance,
          message: null
        };
      } else {
        console.log('[Location] ❌ Too far (' + distance.toFixed(2) + ' km)');
        return {
          allowed: false,
          distance: distance,
          message: `Too far from lecture room (${distance.toFixed(2)} km away). Please get closer.`
        };
      }
    } catch(err) {
      console.error('[Location] Error checking proximity:', err.message);
      return {
        allowed: false,
        distance: null,
        message: 'Could not determine your location. Location permission may be disabled.'
      };
    }
  },

  /**
   * Get last known location (if available)
   */
  getLastLocation: function() {
    return this._lastLocation;
  },

  /**
   * Check if location is supported
   */
  isSupported: function() {
    return this._isSupported;
  },
};

window.LocationService = LocationService;
