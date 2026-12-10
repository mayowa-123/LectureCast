
/* ============================================================
   LectureCast — location-service.js
   Geofencing and device location helpers
   ============================================================ */

var LocationService = {
  _isSupported: !!navigator.geolocation,
  _watchId: null,
  _lastLocation: null,

  RADIUS_OPTIONS: [
    { value: 0.1, label: '100 metres', help: 'Small room or one building' },
    { value: 0.25, label: '250 metres', help: 'Large building or nearby rooms' },
    { value: 1, label: '1 kilometre (recommended)', help: 'Most campus classes' },
    { value: 3, label: '3 kilometres', help: 'Wide campus area' }
  ],
  DEFAULT_RADIUS_KM: 1,
  MAX_RADIUS_KM: 5,

  startTracking: function() {
    if (!this._isSupported) return;
    var remember = function(position) {
      LocationService._remember({ lat: position.coords.latitude, lng: position.coords.longitude,
        accuracy: position.coords.accuracy, timestamp: Date.now() });
    };
    navigator.geolocation.getCurrentPosition(remember, function(e) { console.warn('[Location] Initial location error:', e.message); },
      { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 });
    this._watchId = navigator.geolocation.watchPosition(remember, function(e) { console.warn('[Location] Watch error:', e.message); },
      { enableHighAccuracy: true, timeout: 25000, maximumAge: 5000 });
  },

  stopTracking: function() {
    if (this._watchId !== null) { navigator.geolocation.clearWatch(this._watchId); this._watchId = null; }
  },

  _remember: function(loc) {
    this._lastLocation = loc;
    try { localStorage.setItem('lc_last_location', JSON.stringify(loc)); } catch (e) {}
  },

  getRecentLocation: function(maxAgeMs) {
    var loc = this._lastLocation;
    if (!loc) { try { loc = JSON.parse(localStorage.getItem('lc_last_location') || 'null'); } catch (e) { loc = null; } }
    if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') return null;
    if (Date.now() - (loc.timestamp || 0) > (maxAgeMs || 15 * 60 * 1000)) return null;
    return loc;
  },

  getCurrentLocation: function() {
    if (!this._isSupported) return Promise.reject(new Error('Location services are not available on this device.'));
    function attempt(options) {
      return new Promise(function(resolve, reject) {
        navigator.geolocation.getCurrentPosition(function(position) {
          resolve({ lat: position.coords.latitude, lng: position.coords.longitude,
            accuracy: position.coords.accuracy, timestamp: Date.now() });
        }, function(error) {
          var reason = error.code === 1 ? 'Location permission denied' : error.code === 2 ? 'Location unavailable' : error.code === 3 ? 'Location timed out' : 'Location error';
          var err = new Error(reason + ': ' + error.message); err.code = error.code; reject(err);
        }, options);
      });
    }
    return attempt({ enableHighAccuracy: true, timeout: 25000, maximumAge: 0 }).catch(function(err) {
      if (err.code === 1) throw err;
      return attempt({ enableHighAccuracy: false, timeout: 15000, maximumAge: 15000 });
    }).then(function(location) { LocationService._remember(location); return location; });
  },

  GEOFENCE_KM: 1,
  MAX_ACCURACY_METERS: 150,
  RECENT_LOCATION_MAX_AGE_MS: 90 * 1000,

  normalizeRadius: function(value) {
    var km = Number(value);
    if (!isFinite(km)) return this.DEFAULT_RADIUS_KM;
    return Math.max(0.1, Math.min(this.MAX_RADIUS_KM, Math.round(km * 100) / 100));
  },

  radiusLabel: function(value) {
    var km = this.normalizeRadius(value);
    if (km < 1) return Math.round(km * 1000) + ' metres';
    return km + ' kilometre' + (km === 1 ? '' : 's');
  },

  calculateDistance: function(lat1, lng1, lat2, lng2) {
    var R = 6371, dLat = (lat2 - lat1) * Math.PI / 180, dLng = (lng2 - lng1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  },

  checkProximity: async function(roomLat, roomLng, maxDistanceKm) {
    if (!this._isSupported) return { allowed: false, distance: null, message: 'Location could not be confirmed on this device. Turn on location access and try again.' };
    try {
      var studentLoc = this.getRecentLocation(this.RECENT_LOCATION_MAX_AGE_MS);
      if (!studentLoc || typeof studentLoc.accuracy !== 'number' || studentLoc.accuracy > this.MAX_ACCURACY_METERS) studentLoc = await this.getCurrentLocation();
      if (typeof studentLoc.accuracy !== 'number' || !isFinite(studentLoc.accuracy) || studentLoc.accuracy > this.MAX_ACCURACY_METERS) return { allowed: false, distance: null, message: 'Your location could not be confirmed accurately. Turn on precise location/GPS and try again.' };
      var distance = this.calculateDistance(studentLoc.lat, studentLoc.lng, roomLat, roomLng);
      if (distance <= this.normalizeRadius(maxDistanceKm)) return { allowed: true, distance: distance, message: null };
      return { allowed: false, distance: distance, message: 'You are outside the location range set for this class. Move closer to the classroom or contact the lecturer.' };
    } catch (err) {
      return { allowed: false, distance: null, message: err && err.code === 1 ? 'Location access is off. Enable location access and retry.' : 'Location could not be confirmed. Turn on location access and try again.' };
    }
  },

  getLastLocation: function() { return this._lastLocation; },
  isSupported: function() { return this._isSupported; }
};

window.LocationService = LocationService;
