/**
 * Advanced Security System — Additive Module (Website & Capacitor Android)
 * Handles:
 *  - 5-attempt Admin PIN lockout + auto-pause all Village Operators
 *  - Mandatory GPS location capture & 200m Haversine radius restriction
 *  - Temporary 24-hour location bypass (auto-expires back to 200m)
 *  - Device limit tracking & registered device info
 *  - Login history & security alerts (Admin-only, synced via dbHelper)
 *
 * Note: Android 10+ restricts hardware IMEI 1 / IMEI 2 access to privileged
 * system apps; a persistent app-scoped Device ID is used instead.
 */
(function () {
  const DEFAULT_RADIUS_METERS = 200;
  const MAX_ADMIN_ATTEMPTS = 5;

  function getOrCreateDeviceId() {
    try {
      let id = localStorage.getItem('vd_device_id');
      if (!id) {
        id = 'DEV-' + (crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : Date.now().toString(36) + Math.random().toString(36).slice(2, 6)).toUpperCase();
        localStorage.setItem('vd_device_id', id);
      }
      return id;
    } catch {
      return 'DEV-UNKNOWN';
    }
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function requestGpsPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('Location services are not supported on this device.'));
        return;
      }
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        reject(new Error('Location requires a secure HTTPS connection.'));
        return;
      }
      const onSuccess = (pos) => resolve({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        timestamp: Date.now()
      });
      const formatErr = (err) => {
        if (!err) return 'Location permission is required to log in.';
        if (err.code === 1) return 'Location permission denied. Please allow Location access in your browser/site settings and try again.';
        if (err.code === 2) return 'Location unavailable. Please turn on device GPS/Location and try again.';
        if (err.code === 3) return 'Location request timed out. Please try again.';
        return 'Location permission is required to log in.';
      };
      navigator.geolocation.getCurrentPosition(
        onSuccess,
        (err) => {
          // On Android & Safari, high-accuracy GPS can fail indoors or time out — retry with standard accuracy
          if (err && (err.code === 2 || err.code === 3)) {
            navigator.geolocation.getCurrentPosition(
              onSuccess,
              (retryErr) => reject(new Error(formatErr(retryErr))),
              { enableHighAccuracy: false, timeout: 15000, maximumAge: 30000 }
            );
          } else {
            reject(new Error(formatErr(err)));
          }
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    });
  }

  async function fetchPublicIp() {
    if (!navigator.onLine) return 'offline';
    try {
      const res = await fetch('https://api.ipify.org?format=json', { cache: 'no-store' });
      const data = await res.json();
      return data.ip || 'unknown';
    } catch {
      return 'unknown';
    }
  }

  async function appendSecurityLog(entry) {
    try {
      const raw = await dbHelper.getSetting('securityLogs', []);
      const logs = Array.isArray(raw) ? raw : [];
      logs.unshift({ ...entry, dateTime: new Date().toISOString() });
      if (logs.length > 500) logs.length = 500;
      await dbHelper.setSetting('securityLogs', logs);
    } catch {}
  }

  window.vdSecurity = {
    DEFAULT_RADIUS_METERS,
    MAX_ADMIN_ATTEMPTS,
    getOrCreateDeviceId,
    haversineMeters,
    requestGpsPosition,
    fetchPublicIp,
    appendSecurityLog,

    async hashPassword(plain) {
      const enc = new TextEncoder();
      const saltArr = new Uint8Array(16);
      crypto.getRandomValues(saltArr);
      const saltHex = [...saltArr].map((b) => b.toString(16).padStart(2, '0')).join('');
      const buf = await crypto.subtle.digest('SHA-256', enc.encode(`${saltHex}:${String(plain || '')}`));
      const hashHex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
      return `sha256$${saltHex}$${hashHex}`;
    },

    async verifyPassword(plain, op) {
      if (!op) return false;
      if (op.passwordHash && String(op.passwordHash).startsWith('sha256$')) {
        const [, saltHex, expectedHex] = String(op.passwordHash).split('$');
        if (!saltHex || !expectedHex) return false;
        const enc = new TextEncoder();
        const buf = await crypto.subtle.digest('SHA-256', enc.encode(`${saltHex}:${String(plain || '')}`));
        const actualHex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
        return actualHex === expectedHex;
      }
      // Backward compatibility for legacy existing accounts (never breaks or locks them out)
      return op.password === String(plain || '');
    },

    async isAdminLocked() {
      return Boolean(await dbHelper.getSetting('adminLocked', false));
    },

    async recordAdminFailedAttempt() {
      const count = (Number(await dbHelper.getSetting('adminFailedAttempts', 0)) || 0) + 1;
      await dbHelper.setSetting('adminFailedAttempts', count);
      if (count >= MAX_ADMIN_ATTEMPTS) {
        await dbHelper.setSetting('adminLocked', true);
        // Automatically pause ALL village operators on Admin lockout
        const rawOps = await dbHelper.getSetting('villageOperators', []);
        if (Array.isArray(rawOps) && rawOps.length > 0) {
          const pausedOps = rawOps.map((o) => ({ ...o, paused: true }));
          await dbHelper.setSetting('villageOperators', pausedOps);
        }
        await appendSecurityLog({
          type: 'ADMIN_LOCKED',
          status: 'locked',
          reason: `Admin locked after ${count} failed PIN attempts. All operators paused.`,
          deviceId: getOrCreateDeviceId(),
          ip: await fetchPublicIp()
        });
        return { locked: true, attempts: count };
      }
      return { locked: false, attempts: count };
    },

    async resetAdminLockAfterRecovery() {
      await dbHelper.setSetting('adminFailedAttempts', 0);
      await dbHelper.setSetting('adminLocked', false);
      // Note: Operators intentionally remain paused until Admin manually resumes them.
      await appendSecurityLog({
        type: 'ADMIN_RECOVERED',
        status: 'ok',
        reason: 'Admin unlocked after recovery. Operators remain paused pending manual resume.',
        deviceId: getOrCreateDeviceId(),
        ip: await fetchPublicIp()
      });
    },

    async setAllOperatorsPaused(paused) {
      const rawOps = await dbHelper.getSetting('villageOperators', []);
      if (!Array.isArray(rawOps)) return [];
      const next = rawOps.map((o) => ({ ...o, paused: Boolean(paused) }));
      await dbHelper.setSetting('villageOperators', next);
      localStorage.setItem('vd_ops_updated', String(Date.now()));
      return next;
    },

    async grantTempLocationBypass(opId, hours = 24) {
      const rawOps = await dbHelper.getSetting('villageOperators', []);
      const ops = Array.isArray(rawOps) ? [...rawOps] : [];
      const target = ops.find((o) => o.id === opId);
      if (!target) return false;
      target.tempLocationUntil = Date.now() + hours * 60 * 60 * 1000;
      await dbHelper.setSetting('villageOperators', ops);
      return true;
    },

    async revokeTempLocationBypass(opId) {
      const rawOps = await dbHelper.getSetting('villageOperators', []);
      const ops = Array.isArray(rawOps) ? [...rawOps] : [];
      const target = ops.find((o) => o.id === opId);
      if (!target) return false;
      target.tempLocationUntil = null;
      await dbHelper.setSetting('villageOperators', ops);
      return true;
    },

    async verifyOperatorLoginSecurity(op) {
      const deviceId = getOrCreateDeviceId();
      const ip = await fetchPublicIp();
      const ua = navigator.userAgent || '';

      // 1. Mandatory GPS Location Permission
      let loc;
      try {
        loc = await requestGpsPosition();
      } catch (err) {
        await appendSecurityLog({
          type: 'OP_LOGIN_BLOCKED',
          operatorId: op.id,
          status: 'location_denied',
          reason: err.message,
          deviceId,
          ip,
          ua
        });
        return { allowed: false, message: 'Location permission is required to log in.' };
      }

      // 2. Basic accuracy / spoofing heuristic warning
      if (loc.accuracy && loc.accuracy > 500) {
        await appendSecurityLog({
          type: 'SECURITY_ALERT',
          operatorId: op.id,
          status: 'low_accuracy_alert',
          reason: `Low GPS accuracy (${Math.round(loc.accuracy)}m)`,
          lat: loc.lat,
          lng: loc.lng,
          accuracy: loc.accuracy,
          deviceId,
          ip
        });
      }

      // 3. 200m Village Radius Check (unless active 24h temp bypass)
      const bypassActive = op.tempLocationUntil && Number(op.tempLocationUntil) > Date.now();
      let distanceMeters = null;
      if (!bypassActive && typeof op.villageLat === 'number' && typeof op.villageLng === 'number') {
        const radius = Number(op.radiusMeters) || DEFAULT_RADIUS_METERS;
        distanceMeters = haversineMeters(loc.lat, loc.lng, op.villageLat, op.villageLng);
        if (distanceMeters > radius) {
          await appendSecurityLog({
            type: 'OP_LOGIN_BLOCKED',
            operatorId: op.id,
            status: 'outside_radius',
            distanceMeters: Math.round(distanceMeters),
            lat: loc.lat,
            lng: loc.lng,
            accuracy: loc.accuracy,
            deviceId,
            ip,
            ua
          });
          return {
            allowed: false,
            message: `Login blocked: You are ${Math.round(distanceMeters)}m away (max ${radius}m allowed).`
          };
        }
      }

      // 4. Device Limit Check
      const maxDevices = Number(op.maxDevices) || 1;
      const devices = Array.isArray(op.registeredDevices) ? op.registeredDevices : [];
      if (!devices.includes(deviceId) && devices.length >= maxDevices) {
        await appendSecurityLog({
          type: 'OP_LOGIN_BLOCKED',
          operatorId: op.id,
          status: 'device_limit',
          deviceId,
          maxDevices,
          ip,
          ua
        });
        return {
          allowed: false,
          message: `Device limit reached (${maxDevices} allowed). Contact Admin.`
        };
      }

      // Log successful login with GPS + IP + Device info
      await appendSecurityLog({
        type: 'OP_LOGIN_OK',
        operatorId: op.id,
        status: bypassActive ? 'allowed_temp_bypass' : 'allowed',
        lat: loc.lat,
        lng: loc.lng,
        accuracy: loc.accuracy,
        distanceMeters: distanceMeters !== null ? Math.round(distanceMeters) : null,
        deviceId,
        ip,
        ua
      });

      return { allowed: true, deviceId, loc, ip };
    }
  };
})();
