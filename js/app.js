/**
 * Village Household Data Management Dashboard - Main Application
 */

const state = {
  villages: [],
  members: [],
  customColumns: [],
  lang: localStorage.getItem('vd_lang') || 'en',
  theme: localStorage.getItem('vd_theme') || 'light',
  isAdmin: false,
  villageOperator: null,
  adminPin: '2852',
  maskAadhaar: false,
  viewMode: 'card',
  selectedVillageId: 'ALL',
  searchQuery: ''
};

// ==================== INITIALIZATION ====================
document.addEventListener('DOMContentLoaded', async () => {
  await dbHelper.init();
  await loadAllData();
  registerServiceWorker();
  bindEvents();
  applyTheme(state.theme);
  applyLanguage(state.lang);
  updateAdminUI();
  updateViewToggleUI();
  renderAll();

  // Separate single-session enforcement per account (Admin vs each Village Operator)
  window.addEventListener('storage', async (e) => {
    if (e.key === 'vd_ops_updated' && state.villageOperator) {
      const ops = await dbHelper.getSetting('villageOperators', []);
      const updated = ops.find((o) => o.id === state.villageOperator.id);
      if (updated) {
        if (updated.paused) {
          state.villageOperator = null;
          state.selectedVillageId = 'ALL';
          updateAdminUI();
          renderAll();
          const lockOverlay = document.getElementById('appLockOverlay');
          const lockInput = document.getElementById('appLockPinInput');
          if (lockInput) lockInput.value = '';
          if (lockOverlay) lockOverlay.classList.remove('hidden');
          showToast('Your login ID has been paused by Admin.', 'error');
          return;
        }
        state.villageOperator.canEditFamily = Boolean(updated.canEditFamily);
        updateAdminUI();
        if (typeof renderAll === 'function') renderAll();
      }
      return;
    }
    if (state.isAdmin && e.key === 'vd_active_session_ADMIN' && e.newValue && e.newValue !== state.sessionToken) {
      state.isAdmin = false;
      state.selectedVillageId = 'ALL';
      updateAdminUI();
      renderAll();
      const lockOverlay = document.getElementById('appLockOverlay');
      const lockInput = document.getElementById('appLockPinInput');
      if (lockInput) lockInput.value = '';
      if (lockOverlay) lockOverlay.classList.remove('hidden');
      showToast('Admin logged out: Admin logged in from another tab/window!', 'warning');
    } else if (
      state.villageOperator &&
      e.key === `vd_active_session_${state.villageOperator.id}` &&
      e.newValue &&
      e.newValue !== state.sessionToken
    ) {
      const opId = state.villageOperator.id;
      state.villageOperator = null;
      state.selectedVillageId = 'ALL';
      updateAdminUI();
      renderAll();
      const lockOverlay = document.getElementById('appLockOverlay');
      const lockInput = document.getElementById('appLockPinInput');
      if (lockInput) lockInput.value = '';
      if (lockOverlay) lockOverlay.classList.remove('hidden');
      showToast(`Logged out: Operator ${opId} logged in from another tab/window!`, 'warning');
    }
  });

  // Startup 4-Digit PIN Lock Screen & Village Operator Controls
  const appLockOverlay = document.getElementById('appLockOverlay');
  const appLockInput = document.getElementById('appLockPinInput');
  if (appLockOverlay && appLockInput) {
    setTimeout(() => appLockInput.focus(), 50);
    appLockInput.addEventListener('input', (e) => {
      if (e.target.value === state.adminPin) {
        state.villageOperator = null;
        appLockOverlay.classList.add('hidden');
        unlockOperator();
      }
    });
  }

  document.getElementById('openVillageOpLoginBtn').addEventListener('click', () => {
    document.getElementById('villageOpModalTitle').textContent = 'Village Operator Login';
    document.getElementById('villageOpLoginForm').classList.remove('hidden');
    document.getElementById('villageOpCreateForm').classList.add('hidden');
    document.getElementById('villageOpLoginForm').reset();
    openModal('villageOpModal');
    setTimeout(() => document.getElementById('voLoginIdInput')?.focus(), 80);
  });

  document.getElementById('openAddVillageOpBtn').addEventListener('click', () => {
    if (state.villages.length === 0) {
      showToast('No villages created yet. Login as Main Operator first.', 'warning');
      return;
    }
    document.getElementById('villageOpModalTitle').textContent = 'Add Village Operator';
    document.getElementById('villageOpLoginForm').classList.add('hidden');
    document.getElementById('villageOpCreateForm').classList.remove('hidden');
    document.getElementById('villageOpCreateForm').reset();

    const vFields = document.getElementById('voCreateVillageFields');
    const vSel = document.getElementById('voVillageSelect');
    const pinInp = document.getElementById('voMainPinInput');
    if (vFields) vFields.classList.add('hidden');
    if (vSel) vSel.innerHTML = '';
    document.getElementById('voCreateIdInput').value = '';
    const updateAutoId = () => {
      const v = state.villages.find((vil) => vil.id === vSel.value);
      document.getElementById('voCreateIdInput').value = v ? `VO-${v.code}` : '';
    };
    vSel.onchange = updateAutoId;
    if (pinInp) {
      pinInp.oninput = () => {
        if (pinInp.value.trim() === state.adminPin) {
          vSel.innerHTML = state.villages.map((v) => `<option value="${v.id}">${v.name} (${v.code})</option>`).join('');
          if (vFields) vFields.classList.remove('hidden');
          updateAutoId();
        } else {
          if (vFields) vFields.classList.add('hidden');
          vSel.innerHTML = '';
          document.getElementById('voCreateIdInput').value = '';
          if (pinInp.value.trim().length >= 4) {
            showToast('Wrong Admin PIN', 'error');
          }
        }
      };
    }
    openModal('villageOpModal');
  });

  document.getElementById('villageOpCreateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const mainPin = document.getElementById('voMainPinInput').value.trim();
    if (mainPin !== state.adminPin) {
      const vFields = document.getElementById('voCreateVillageFields');
      if (vFields) vFields.classList.add('hidden');
      showToast('Wrong Admin PIN', 'error');
      return;
    }
    const villageId = document.getElementById('voVillageSelect').value;
    const opId = document.getElementById('voCreateIdInput').value.trim();
    const password = document.getElementById('voCreatePassInput').value.trim();
    const confirmPass = document.getElementById('voCreateConfirmPassInput').value.trim();
    if (password !== confirmPass) {
      showToast('Passwords do not match!', 'error');
      return;
    }
    // Always pull latest operators from Cloudflare FIRST so adding a new user NEVER overwrites existing users
    await dbHelper.pullFromCloud();
    const rawOps = await dbHelper.getSetting('villageOperators', []);
    const ops = Array.isArray(rawOps) ? [...rawOps] : [];
    if (ops.some((o) => o.villageId === villageId || o.id.toLowerCase() === opId.toLowerCase())) {
      showToast('Already this village has User!!', 'error');
      return;
    }
    const latVal = parseFloat(document.getElementById('voCreateLatInput')?.value);
    const lngVal = parseFloat(document.getElementById('voCreateLngInput')?.value);
    const hasLoc = !Number.isNaN(latVal) && !Number.isNaN(lngVal);
    const passwordHash = window.vdSecurity && window.vdSecurity.hashPassword
      ? await window.vdSecurity.hashPassword(password)
      : null;
    const newOp = passwordHash
      ? { id: opId, passwordHash, villageId, canEditFamily: false, paused: false }
      : { id: opId, password, villageId, canEditFamily: false, paused: false };
    if (hasLoc) {
      newOp.villageLat = latVal;
      newOp.villageLng = lngVal;
      newOp.radiusMeters = 200;
    }
    ops.push(newOp);
    await dbHelper.setSetting('villageOperators', ops);
    closeModal('villageOpModal');
    const vObj = state.villages.find((v) => v.id === villageId);
    const locMsg = hasLoc ? ` (${latVal.toFixed(4)}, ${lngVal.toFixed(4)})` : '';
    showToast(`Operator ${opId} added for ${vObj ? vObj.name : villageId}${locMsg}!`, 'success');
  });

  document.getElementById('villageOpLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const loginBtn = e.target.querySelector('button[type="submit"]');
    const origBtnText = loginBtn ? loginBtn.textContent : 'Login';
    if (loginBtn) {
      loginBtn.disabled = true;
      loginBtn.textContent = '⏳ Verifying...';
    }
    const opId = document.getElementById('voLoginIdInput').value.trim();
    const pass = document.getElementById('voLoginPassInput').value.trim();
    try {
      const pulled = await dbHelper.pullFromCloud();
      if (!pulled && !navigator.onLine) {
        showToast('Connection error. Please check your internet and try again.', 'error');
        return;
      }
      const rawOps = await dbHelper.getSetting('villageOperators', []);
      const ops = Array.isArray(rawOps) ? rawOps : [];
      const opExists = ops.find((o) => o.id.toLowerCase() === opId.toLowerCase());
      if (!opExists) {
        showToast('This village does not exist with User!', 'error');
        return;
      }
      if (opExists.locked) {
        showToast('Your account is locked. Please contact the administrator.', 'error');
        return;
      }
      const passOk = window.vdSecurity && window.vdSecurity.verifyPassword
        ? await window.vdSecurity.verifyPassword(pass, opExists)
        : (opExists.password === pass);
      if (!passOk) {
        opExists.failedAttempts = (Number(opExists.failedAttempts) || 0) + 1;
        if (opExists.failedAttempts >= 5) {
          opExists.locked = true;
          await dbHelper.setSetting('villageOperators', ops);
          showToast('Your account is locked. Please contact the administrator.', 'error');
        } else {
          await dbHelper.setSetting('villageOperators', ops);
          showToast(`Password incorrect! (${5 - opExists.failedAttempts} attempts left)`, 'error');
        }
        return;
      }
      if (opExists.failedAttempts) {
        opExists.failedAttempts = 0;
        await dbHelper.setSetting('villageOperators', ops);
      }
      if (window.vdSecurity && typeof window.vdSecurity.verifyOperatorLoginSecurity === 'function') {
        const sec = await window.vdSecurity.verifyOperatorLoginSecurity(opExists);
        if (!sec.allowed) {
          const msg = sec.message && sec.message.includes('away')
            ? 'Unauthorized Location. Login Not Allowed.'
            : (sec.message || 'Unauthorized Location. Login Not Allowed.');
          showToast(msg, 'error');
          return;
        }
        if (sec.deviceId) {
          const devs = Array.isArray(opExists.registeredDevices) ? opExists.registeredDevices : [];
          if (!devs.includes(sec.deviceId)) {
            opExists.registeredDevices = [...devs, sec.deviceId];
            await dbHelper.setSetting('villageOperators', ops);
          }
        }
      }
      if (opExists.paused) {
        showToast('Your login ID is paused by Admin. Please contact Admin.', 'error');
        return;
      }
      const found = opExists;
      const sessionToken = `${found.id}_${Date.now()}`;
      state.sessionToken = sessionToken;
      localStorage.setItem(`vd_active_session_${found.id}`, sessionToken);
      try {
        const activeSessions = await dbHelper.getSetting('activeSessions', {});
        const nextSessions = activeSessions && typeof activeSessions === 'object' ? { ...activeSessions } : {};
        nextSessions[found.id] = sessionToken;
        await dbHelper.setSetting('activeSessions', nextSessions);
      } catch {}
      state.villageOperator = found;
      state.isAdmin = false;
      state.selectedVillageId = found.villageId;
      closeModal('villageOpModal');
      appLockOverlay.classList.add('hidden');
      updateAdminUI();
      renderAll();
      showToast('Logged Successfully!');
    } catch (err) {
      showToast('Connection error. Please check your internet and try again.', 'error');
    } finally {
      if (loginBtn) {
        loginBtn.disabled = false;
        loginBtn.textContent = origBtnText;
      }
    }
  });
});

if (typeof window !== 'undefined') {
  // Live Date, Day & Digital Clock (HH:MM:SS) in top dashboard row
  const updateLiveClock = () => {
    const el = document.getElementById('liveDateTime');
    if (!el) return;
    const now = new Date();
    const dayStr = now.toLocaleDateString('en-IN', { weekday: 'short' });
    const dateStr = now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const timeStr = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
    el.textContent = `${dayStr}, ${dateStr} • ${timeStr}`;
    const fy = document.getElementById('footerYear');
    if (fy) fy.textContent = String(now.getFullYear());
  };
  updateLiveClock();
  setInterval(updateLiveClock, 1000);

  // Cross-device single-session check every 5 seconds via Cloudflare D1
  let _sessionCheckBusy = false;
  setInterval(async () => {
    if (_sessionCheckBusy || !navigator.onLine) return;
    if (!state.isAdmin && !state.villageOperator) return;
    if (!state.sessionToken) return;
    _sessionCheckBusy = true;
    try {
      await dbHelper.pullFromCloud();
      const activeSessions = await dbHelper.getSetting('activeSessions', {});
      if (!activeSessions || typeof activeSessions !== 'object') return;
      const myKey = state.isAdmin ? 'ADMIN' : state.villageOperator.id;
      const latestToken = activeSessions[myKey];
      if (latestToken && latestToken !== state.sessionToken) {
        state.isAdmin = false;
        state.villageOperator = null;
        state.selectedVillageId = 'ALL';
        state.sessionToken = null;
        updateAdminUI();
        if (typeof renderAll === 'function') renderAll();
        const lockOverlay = document.getElementById('appLockOverlay');
        const lockInput = document.getElementById('appLockPinInput');
        if (lockInput) lockInput.value = '';
        if (lockOverlay) lockOverlay.classList.remove('hidden');
        showToast('Logged out: This account logged in from another device!', 'warning');
      }
    } catch {
      // Silent retry
    } finally {
      _sessionCheckBusy = false;
    }
  }, 5000);

  // Live input sanitization for English Name & Telugu Name
  document.addEventListener('DOMContentLoaded', () => {
    const nameEnEl = document.getElementById('nameEnInput');
    if (nameEnEl) {
      nameEnEl.addEventListener('input', () => {
        const cleaned = nameEnEl.value.replace(/[^A-Za-z\s]/g, '');
        if (cleaned !== nameEnEl.value) {
          nameEnEl.value = cleaned;
          showToast('English Name: only letters (A–Z) and spaces allowed.', 'warning');
        }
      });
    }
    const nameTeEl = document.getElementById('nameTeInput');
    if (nameTeEl) {
      nameTeEl.addEventListener('input', () => {
        const cleaned = nameTeEl.value.replace(/[^\u0C00-\u0C7F\s]/g, '');
        if (cleaned !== nameTeEl.value) {
          nameTeEl.value = cleaned;
          showToast('Telugu Name: only Telugu letters and spaces allowed.', 'warning');
        }
      });
    }

    // Manual DD-MM-YYYY DOB input synced with native #dobInput calendar picker
    const dobNative = document.getElementById('dobInput');
    const dobManual = document.getElementById('dobManualInput');
    if (dobNative && dobManual) {
      const toDisplay = (iso) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
        return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
      };
      const syncFromNative = () => {
        dobManual.value = toDisplay(dobNative.value);
        const ageNow = calculateAge(dobNative.value);
        const jcSel = document.getElementById('jobCardInput_headSel');
        const jcInp = document.getElementById('jobCardInput');
        if (jcSel && jcInp && ageNow !== '' && ageNow < 18 && jcSel.value !== '__MANUAL__') {
          jcSel.value = '__MANUAL__';
          jcInp.value = '';
          jcInp.disabled = false;
          jcInp.classList.remove('hidden');
          jcInp.style.display = 'block';
        }
      };
      dobNative.addEventListener('change', syncFromNative);
      dobManual.addEventListener('input', () => {
        let digits = dobManual.value.replace(/\D/g, '').slice(0, 8);
        if (digits.length > 4) digits = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
        else if (digits.length > 2) digits = `${digits.slice(0, 2)}-${digits.slice(2)}`;
        dobManual.value = digits;
        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(digits);
        if (m) {
          const iso = `${m[3]}-${m[2]}-${m[1]}`;
          dobNative.value = iso;
          dobNative.dispatchEvent(new Event('change'));
        }
      });
      // Also sync whenever opening Edit Member modal
      const origOpen = window.openEditMember;
      if (typeof origOpen === 'function') {
        window.openEditMember = function (id) {
          origOpen(id);
          setTimeout(syncFromNative, 0);
        };
      }
    }

    // Sync Education & Remarks dropdowns strictly for Add Family Member mode (hidden for new_family)
    const eduSelInit = document.getElementById('educationSelect');
    const eduInpInit = document.getElementById('educationInput');
    const remSelInit = document.getElementById('remarksSelect');
    const remInpInit = document.getElementById('remarksInput');
    if (eduSelInit && eduInpInit) {
      eduSelInit.addEventListener('change', () => {
        if (eduSelInit.value === 'Any Other') {
          eduInpInit.classList.remove('hidden');
          eduInpInit.style.display = 'block';
          eduInpInit.value = '';
          eduInpInit.placeholder = 'Enter custom education...';
          eduInpInit.focus();
        } else {
          eduInpInit.value = eduSelInit.value;
          eduInpInit.classList.add('hidden');
          eduInpInit.style.display = 'none';
        }
      });
    }
    if (remSelInit && remInpInit) {
      remSelInit.addEventListener('change', () => {
        if (remSelInit.value === 'Any Other') {
          remInpInit.classList.remove('hidden');
          remInpInit.style.display = 'block';
          remInpInit.value = '';
          remInpInit.placeholder = 'Enter custom remarks...';
          remInpInit.focus();
        } else {
          remInpInit.value = remSelInit.value;
          remInpInit.classList.add('hidden');
          remInpInit.style.display = 'none';
        }
      });
    }

    // Show ST Subcaste <select> dropdown (same style as Panchayat) when ST is selected
    const casteEl = document.getElementById('casteInput');
    const subcasteEl = document.getElementById('subcasteInput');
    const subcasteSelEl = document.getElementById('subcasteSelect');
    if (casteEl && subcasteEl && subcasteSelEl) {
      const syncStSubcasteList = () => {
        if ((casteEl.value || '').toUpperCase() === 'ST') {
          subcasteSelEl.classList.remove('hidden');
          subcasteEl.classList.add('hidden');
          if (subcasteEl.value) subcasteSelEl.value = subcasteEl.value;
        } else {
          subcasteSelEl.classList.add('hidden');
          subcasteEl.classList.remove('hidden');
        }
      };
      subcasteSelEl.addEventListener('change', () => {
        subcasteEl.value = subcasteSelEl.value;
      });
      casteEl.addEventListener('change', syncStSubcasteList);
      syncStSubcasteList();
    }
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

async function loadAllData() {
  // Remove known duplicate IDs from local IndexedDB before syncing so they never resurrect
  for (const dupId of ['mem_1798296952514_rz9gy', 'mem_1798296953572_t729v']) {
    try { await dbHelper.delete('members', dupId); } catch {}
  }

  // Flush pending offline changes, pull latest data from Cloudflare D1 FIRST (so new devices
  // immediately receive security questions, household data, and settings), then sync local-only records
  await dbHelper.flushPendingSync();
  await dbHelper.pullFromCloud();
  await dbHelper.syncAllToCloud();

  state.villages = await dbHelper.getAll('villages');
  state.members = await dbHelper.getAll('members');
  state.customColumns = await dbHelper.getAll('customColumns');
  state.adminPin = await dbHelper.getSetting('adminPin', '2852');
  const savedCloudUrl = await dbHelper.getSetting('cloudDbUrl', dbHelper.getCloudUrl());
  const cloudInput = document.getElementById('cloudDbUrlInput');
  if (cloudInput) cloudInput.value = savedCloudUrl;

  // Ensure all 33 Hukumpeta mandal panchayats are present & fix Bakkuru -> Bakuru
  const HUKUMPETA_PANCHAYATS = [
    'Addumanda', 'Andiba', 'Bakuru', 'Baramasi', 'Bheemavaram', 'Boddaputtu',
    'Boorja', 'Cheekumaddula', 'Durgam', 'Gadikinchumanda', 'Ganneruputtu',
    'Gattum', 'Guda', 'Hukumpeta', 'Jarrakonda', 'Konthili', 'Kotnapalli',
    'Matsyapuram', 'Mattam', 'Merakachinta', 'Mettujoru', 'Muliaputtu', 'Olda',
    'Pathakota', 'Pattam', 'Rangaseela', 'Rapa', 'Santhari', 'Sobakota',
    'Sukuru', 'Tadigiri', 'Teegalavalasa', 'Thadiputtu'
  ];
  const importedMap = await dbHelper.getSetting('importedPanchayats', {});
  let hukumpetaList = Array.isArray(importedMap['hukumpeta']) ? [...importedMap['hukumpeta']] : [];
  let changed = false;
  hukumpetaList = hukumpetaList.map((p) => {
    if (p.toLowerCase() === 'bakkuru') { changed = true; return 'Bakuru'; }
    return p;
  });
  HUKUMPETA_PANCHAYATS.forEach((p) => {
    if (!hukumpetaList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      hukumpetaList.push(p);
      changed = true;
    }
  });
  if (changed) {
    importedMap['hukumpeta'] = hukumpetaList.sort((a, b) => a.localeCompare(b));
  }

  // Ensure all 21 Addateegala mandal panchayats are present
  const ADDATEEGALA_PANCHAYATS = [
    'Addateegala', 'Ankampalem', 'Bodduluru', 'D. Bhimavaram', 'D. Ramavaram',
    'D. Veeralankapalli', 'Dummangi', 'G. Yerrampalem', 'Gangavaram',
    'Gondugudem', 'J. Annavaram', 'Kanithivada', 'Kimmuru', 'L.K.V. Palem',
    'Mallapuram', 'Molleru', 'N. Bhimavaram', 'P. Ramavaram',
    'P. Veeralankapalli', 'R.K.V. Palem', 'Rayapalli'
  ];
  let addateegalaList = Array.isArray(importedMap['addateegala']) ? [...importedMap['addateegala']] : [];
  let addateegalaChanged = false;
  ADDATEEGALA_PANCHAYATS.forEach((p) => {
    if (!addateegalaList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      addateegalaList.push(p);
      addateegalaChanged = true;
    }
  });
  if (addateegalaChanged) {
    importedMap['addateegala'] = addateegalaList.sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Ensure all 14 Araku Valley mandal panchayats are present
  const ARAKU_VALLEY_PANCHAYATS = [
    'Araku', 'Basangi', 'Bosubeda', 'Chinalabudu', 'Gannela', 'Iragai',
    'Kothavalasa', 'Lotheru', 'Madagada', 'Padmapuram', 'Peda Labudu',
    'Sirtubandha', 'Sunkarametta', 'Yendapallivalasa'
  ];
  let arakuList = Array.isArray(importedMap['araku valley']) ? [...importedMap['araku valley']] : [];
  let arakuChanged = false;
  ARAKU_VALLEY_PANCHAYATS.forEach((p) => {
    if (!arakuList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      arakuList.push(p);
      arakuChanged = true;
    }
  });
  if (arakuChanged) {
    importedMap['araku valley'] = arakuList.sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Ensure all 21 Chintapalli mandal panchayats are present
  const CHINTAPALLI_PANCHAYATS = [
    'Annavaram', 'Balapam', 'Bennavaram', 'Chintapalli', 'Chitralagoppu',
    'Chowdupalli', 'Gondipakalu', 'Gudem Kothaveedhi', 'Jerrila', 'Kithalangi',
    'Kolapari', 'Korukonda', 'Kothapalem', 'Lambasingi', 'Lothugedda',
    'Pedabarada', 'Rallagedda', 'Sapparla', 'Tajangi', 'Thammangi',
    'Yerrabommalu'
  ];
  let chintapalliList = Array.isArray(importedMap['chintapalli']) ? [...importedMap['chintapalli']] : [];
  let chintapalliChanged = false;
  CHINTAPALLI_PANCHAYATS.forEach((p) => {
    if (!chintapalliList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      chintapalliList.push(p);
      chintapalliChanged = true;
    }
  });
  if (chintapalliChanged) {
    importedMap['chintapalli'] = chintapalliList.sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Ensure all 17 G.Madugula mandal panchayats are present
  const GMADUGULA_PANCHAYATS = [
    'Bheeram', 'Boithala', 'G.Madugula', 'Gaduthuru', 'Gemmeli', 'K.Kodapalli',
    'Killamkota', 'Korapalli', 'Kumbidisingi', 'Nurmathi', 'Palamamidi',
    'Pedalochili', 'Pedaluvvasingi P', 'Singarbha', 'Solabham', 'Vanjari',
    'Vanthala'
  ];
  let gmadugulaList = Array.isArray(importedMap['g.madugula']) ? [...importedMap['g.madugula']] : [];
  let gmadugulaChanged = false;
  GMADUGULA_PANCHAYATS.forEach((p) => {
    if (!gmadugulaList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      gmadugulaList.push(p);
      gmadugulaChanged = true;
    }
  });
  if (gmadugulaChanged) {
    importedMap['g.madugula'] = gmadugulaList.sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Ensure all 23 Peda Bayalu mandal panchayats are present
  const PEDA_BAYALU_PANCHAYATS = [
    'Adugula Puttu', 'Aradakota', 'Bondapalli', 'Bongaram', 'Galagonda',
    'Gamparai', 'Ginnelakota', 'Gomangi', 'Gullelu', 'Injari', 'Jamiguda',
    'Kimudupalli', 'Koravangi', 'Kuntharla', 'Laxmipeta', 'Lingeti', 'Parreda',
    'Pedakodapalli', 'Poipalle', 'Rudakota', 'Seekari', 'Seethagunta',
    'Vanabangi'
  ];
  let pedaBayaluList = Array.isArray(importedMap['peda bayalu']) ? [...importedMap['peda bayalu']] : [];
  let pedaBayaluChanged = false;
  PEDA_BAYALU_PANCHAYATS.forEach((p) => {
    if (!pedaBayaluList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      pedaBayaluList.push(p);
      pedaBayaluChanged = true;
    }
  });
  if (pedaBayaluChanged) {
    importedMap['peda bayalu'] = pedaBayaluList.sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Ensure all 18 Dumbriguda mandal panchayats are present
  const DUMBRIGUDA_PANCHAYATS = [
    'Araku', 'Arma', 'Gasaba', 'Guntagennela', 'Guntaseema', 'Kandrum',
    'Kinchumanda', 'Kithalangi', 'Kollaputtu', 'Korra', 'Korrai', 'Kuridi',
    'Lygonda', 'Pothangi', 'Rangilisingi', 'Sagara', 'Sovva', 'Thutangi'
  ];
  let dumbrigudaList = Array.isArray(importedMap['dumbriguda']) ? [...importedMap['dumbriguda']] : [];
  let dumbrigudaChanged = false;
  DUMBRIGUDA_PANCHAYATS.forEach((p) => {
    if (!dumbrigudaList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      dumbrigudaList.push(p);
      dumbrigudaChanged = true;
    }
  });
  if (dumbrigudaChanged) {
    importedMap['dumbriguda'] = dumbrigudaList.sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Ensure all 22 Paderu mandal panchayats are present
  const PADERU_PANCHAYATS = [
    'Badimela', 'Chintalaveedhi', 'Degalapalem', 'Dokuluru', 'Gaddibanda',
    'Gonduru', 'Gutthulaputtu', 'Iradapalli', 'Kinchuru', 'Kindangi',
    'Kothavalasa', 'Lagisapalli', 'Minumuluru', 'Modapalli', 'Paderu',
    'Pedapalem', 'Sundruputtu', 'Thumpada', 'Uppa', 'Vancharangi',
    'Vanthalamamidi', 'Vattigedda'
  ];
  let paderuList = Array.isArray(importedMap['paderu']) ? [...importedMap['paderu']] : [];
  let paderuChanged = false;
  PADERU_PANCHAYATS.forEach((p) => {
    if (!paderuList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      paderuList.push(p);
      paderuChanged = true;
    }
  });
  if (paderuChanged) {
    importedMap['paderu'] = paderuList.sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Ensure all 23 Munchingiputtu mandal panchayats are present
  const MUNCHINGIPUTTU_PANCHAYATS = [
    'Babusala', 'Bangarumetta', 'Barada', 'Bungaput', 'Busiputtu', 'Darela',
    'Doddiputtu', 'Jarjula', 'Jerrala', 'Jolaputtu', 'Karimukhiputtu',
    'Kilagada', 'Kinchaiput', 'Kumada', 'Laxmipuram', 'Makavaram', 'Panasaput',
    'Pedaguda', 'Rangabayalu', 'Sujanakota', 'Vanabhasingi', 'Vanugumma',
    'Yenugurai'
  ];
  let munchingiputtuList = Array.isArray(importedMap['munchingiputtu']) ? [...importedMap['munchingiputtu']] : [];
  let munchingiputtuChanged = false;
  MUNCHINGIPUTTU_PANCHAYATS.forEach((p) => {
    if (!munchingiputtuList.some((existing) => existing.toLowerCase() === p.toLowerCase())) {
      munchingiputtuList.push(p);
      munchingiputtuChanged = true;
    }
  });
  if (munchingiputtuChanged) {
    importedMap['munchingiputtu'] = munchingiputtuList.sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  if (changed) {
    await dbHelper.setSetting('importedPanchayats', importedMap);
  }
  for (const v of state.villages) {
    if (v.mandal && v.mandal.toLowerCase() === 'hukumpeta' && v.panchayat && v.panchayat.toLowerCase() === 'bakkuru') {
      v.panchayat = 'Bakuru';
      await dbHelper.put('villages', v);
    }
  }
}

// ==================== SECURITY & CRYPTO HELPERS ====================
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function deriveAesKey(passphrase, salt) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptPayload(plainText, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plainText));
  const toB64 = (arr) => btoa(String.fromCharCode(...new Uint8Array(arr)));
  return JSON.stringify({ encrypted: true, alg: 'AES-GCM-256', salt: toB64(salt), iv: toB64(iv), data: toB64(cipher) });
}

async function decryptPayload(encryptedJson, passphrase) {
  const obj = JSON.parse(encryptedJson);
  if (!obj.encrypted) return encryptedJson;
  const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const key = await deriveAesKey(passphrase, fromB64(obj.salt));
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(obj.iv) }, key, fromB64(obj.data));
  return new TextDecoder().decode(plainBuf);
}

// ==================== HELPERS ====================
function generateId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function calculateAge(dobStr) {
  if (!dobStr) return '';
  const dob = new Date(dobStr);
  if (isNaN(dob.getTime())) return '';
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
    age--;
  }
  return age >= 0 ? age : 0;
}

function formatDOB(dobStr) {
  if (!dobStr) return '-';
  const parts = dobStr.split('-');
  if (parts.length === 3) {
    return `${parts[2]}-${parts[1]}-${parts[0]}`;
  }
  return dobStr;
}

function maskNumber(val) {
  if (!val) return '-';
  const str = String(val);
  if (!state.maskAadhaar) return str;
  if (str.length <= 4) return 'XXXX';
  return 'X'.repeat(str.length - 4) + str.slice(-4);
}

function formatAadhaar(num) {
  if (!num) return '-';
  if (state.maskAadhaar && num.length === 12) {
    return `XXXX-XXXX-${num.slice(8)}`;
  }
  return num;
}

window.copyFamilyId = function (familyId) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(familyId).then(() => {
      showToast(`Copied: ${familyId}`);
    }).catch(() => {
      showToast(`Family ID: ${familyId}`);
    });
  } else {
    showToast(`Family ID: ${familyId}`);
  }
};

let _loadingPopupTimer = null;

function showLoadingPopup(message = 'Please wait...') {
  hideLoadingPopup();
  _loadingPopupTimer = setTimeout(() => {
    _loadingPopupTimer = null;
    const overlay = document.createElement('div');
    overlay.className = 'loading-popup-overlay no-print';
    const safeMsg = String(message).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    overlay.innerHTML = `
      <div class="success-check-card">
        <div class="loading-popup-spinner" aria-hidden="true"></div>
        <div class="success-check-text">${safeMsg}</div>
      </div>`;
    document.body.appendChild(overlay);
  }, 1000);
}

function hideLoadingPopup() {
  if (_loadingPopupTimer) {
    clearTimeout(_loadingPopupTimer);
    _loadingPopupTimer = null;
  }
  document.querySelectorAll('.loading-popup-overlay').forEach((el) => el.remove());
}

function showSuccessCheckPopup(message) {
  document.querySelectorAll('.success-check-overlay').forEach((el) => el.remove());
  const overlay = document.createElement('div');
  overlay.className = 'success-check-overlay no-print';
  const safeMsg = String(message || 'Success').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  overlay.innerHTML = `
    <div class="success-check-card">
      <svg class="success-check-svg" viewBox="0 0 52 52" aria-hidden="true">
        <circle class="success-check-circle" cx="26" cy="26" r="24" />
        <path class="success-check-tick" d="M14 27l7.5 7.5L38 18" />
      </svg>
      <div class="success-check-text">${safeMsg}</div>
    </div>`;
  document.body.appendChild(overlay);
  setTimeout(() => overlay.remove(), 1550);
}

function showToast(message, type = 'success') {
  if (type === 'success') {
    showSuccessCheckPopup(message);
    return;
  }
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3200);
}

const modalStack = [];

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden');
  if (id === 'printPreviewModal' && typeof window.buildPrintMaskBar === 'function') {
    window.buildPrintMaskBar();
    if (typeof window.applyColumnVisibility === 'function') window.applyColumnVisibility();
  }
  const existingIdx = modalStack.indexOf(id);
  if (existingIdx !== -1) modalStack.splice(existingIdx, 1);
  modalStack.push(id);
  el.style.zIndex = String(10000 + modalStack.length * 10);
  if (typeof history !== 'undefined' && history.pushState) {
    history.pushState({ modalId: id }, '');
  }
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('hidden');
  el.style.zIndex = '';
  const idx = modalStack.indexOf(id);
  if (idx !== -1) modalStack.splice(idx, 1);
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (modalStack.length > 0) {
      const topId = modalStack.pop();
      const el = document.getElementById(topId);
      if (el) {
        el.classList.add('hidden');
        el.style.zIndex = '';
      }
    }
  });
}

function showConfirm(message, onConfirm) {
  document.getElementById('confirmMessage').textContent = message;
  const okBtn = document.getElementById('confirmOkBtn');
  const newBtn = okBtn.cloneNode(true);
  okBtn.parentNode.replaceChild(newBtn, okBtn);
  newBtn.addEventListener('click', () => {
    closeModal('confirmModal');
    onConfirm();
  });
  openModal('confirmModal');
}

// ==================== THEME & LANGUAGE ====================
function applyTheme(theme) {
  state.theme = theme;
  localStorage.setItem('vd_theme', theme);
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('themeIcon').textContent = theme === 'dark' ? '☀️' : '🌙';
  if (typeof renderAll === 'function' && state.members) renderAll();
}

function applyLanguage(lang) {
  state.lang = lang;
  localStorage.setItem('vd_lang', lang);
  document.documentElement.lang = lang === 'te' ? 'te' : 'en';
  document.getElementById('langLabel').textContent = lang === 'en' ? 'తెలుగు' : 'English';

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    el.textContent = t(key, lang);
  });

  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    el.placeholder = t(key, lang);
  });

  updateAdminUI();
  renderAll();
}

function updateAdminUI() {
  const lockBtn = document.getElementById('adminLockBtn');
  const lockIcon = document.getElementById('adminLockIcon');
  const lockText = document.getElementById('adminLockText');

  const logoutBtn = document.getElementById('logoutBtn');
  const subtitleEl = document.querySelector('.brand-subtitle');
  if (state.isAdmin) {
    lockBtn.className = 'btn btn-pill btn-lock-unlocked';
    lockBtn.classList.remove('hidden');
    lockIcon.textContent = '🔓';
    lockText.textContent = t('adminUnlocked', state.lang);
    if (logoutBtn) logoutBtn.classList.remove('hidden');
    if (subtitleEl) subtitleEl.textContent = 'Household Data Management System';
  } else if (state.villageOperator) {
    lockBtn.classList.add('hidden');
    if (logoutBtn) logoutBtn.classList.remove('hidden');
    if (subtitleEl) {
      const opIdUpper = (state.villageOperator.id || '').toUpperCase();
      const v = state.villages.find((vil) => vil.id === state.villageOperator.villageId)
        || state.villages.find((vil) => vil.code && opIdUpper.includes(vil.code.toUpperCase()));
      subtitleEl.textContent = v ? `${v.name} Household Data Management` : 'Household Data Management';
    }
  } else {
    lockBtn.className = 'btn btn-pill btn-lock-locked';
    lockBtn.classList.remove('hidden');
    lockIcon.textContent = '🔒';
    lockText.textContent = t('viewOnly', state.lang);
    if (logoutBtn) logoutBtn.classList.add('hidden');
    if (subtitleEl) subtitleEl.textContent = t('appSubtitle', state.lang);
  }

  document.querySelectorAll('.admin-only').forEach((el) => {
    if (state.isAdmin) {
      el.classList.remove('hidden');
    } else if (state.villageOperator) {
      // Village Operator can Add Families / Add Family Members / Sync / Refresh / Backup / Restore / Change Password
      const allowed = el.id === 'addFamilyBtn' || el.id === 'familyDetailsAddMemberBtn' || el.id === 'topbarSyncBtn' || el.id === 'topbarRefreshBtn' || el.id === 'topbarBackupBtn' || el.id === 'topbarRestoreBtn' || el.id === 'opChangeOwnPassBtn';
      el.classList.toggle('hidden', !allowed);
    } else {
      el.classList.add('hidden');
    }
  });
  updateSyncStatusUI();
}

function updateSyncStatusUI() {
  const count = typeof dbHelper.getPendingCount === 'function' ? dbHelper.getPendingCount() : 0;
  const syncBtn = document.getElementById('topbarSyncBtn');
  if (syncBtn && !syncBtn.disabled) {
    syncBtn.textContent = count > 0 ? `🔄 Sync (${count})` : '🔄 Sync';
  }
  const banner = document.getElementById('offlineSyncBanner');
  const bannerText = document.getElementById('offlineSyncBannerText');
  const canSync = state.isAdmin || Boolean(state.villageOperator);
  if (banner) {
    if (canSync && count > 0) {
      banner.classList.remove('hidden');
      banner.style.display = 'flex';
      if (bannerText) {
        bannerText.textContent = `⚠️ ${count} change(s) saved offline. Please upload/sync your offline data to Cloudflare.`;
      }
    } else {
      banner.classList.add('hidden');
      banner.style.display = 'none';
    }
  }
}

function updateViewToggleUI() {
  const isTable = state.viewMode === 'table';
  document.getElementById('viewTableBtn').classList.toggle('active', isTable);
  document.getElementById('viewCardBtn').classList.toggle('active', !isTable);
  document.getElementById('tableViewContainer').classList.toggle('hidden', !isTable);
  document.getElementById('cardViewContainer').classList.toggle('hidden', isTable);
}

// ==================== RENDERING ====================
function getFilteredMembers() {
  let list = [...state.members];

  if (state.selectedVillageId !== 'ALL') {
    list = list.filter((m) => m.villageId === state.selectedVillageId);
  }

  if (state.searchQuery.trim()) {
    const q = state.searchQuery.trim().toLowerCase();
    list = list.filter((m) => {
      const village = state.villages.find((v) => v.id === m.villageId);
      const vName = village ? village.name.toLowerCase() : '';
      return (
        (m.nameEn && m.nameEn.toLowerCase().includes(q)) ||
        (m.nameTe && m.nameTe.toLowerCase().includes(q)) ||
        (m.familyId && m.familyId.toLowerCase().includes(q)) ||
        (m.riceCard && m.riceCard.toLowerCase().includes(q)) ||
        (m.mobile && m.mobile.includes(q)) ||
        vName.includes(q)
      );
    });
  }

  // Sort strictly by Family ID, then Head first, then creation order
  list.sort((a, b) => {
    if (a.familyId !== b.familyId) {
      return a.familyId.localeCompare(b.familyId, undefined, { numeric: true });
    }
    if (a.relation === 'Head' && b.relation !== 'Head') return -1;
    if (b.relation === 'Head' && a.relation !== 'Head') return 1;
    return (a.createdAt || 0) - (b.createdAt || 0);
  });

  return list;
}

function renderAll() {
  renderVillageDropdown();
  renderStats();
  const filtered = getFilteredMembers();
  const emptyEl = document.getElementById('emptyState');

  if (filtered.length === 0) {
    emptyEl.classList.remove('hidden');
    document.getElementById('tableViewContainer').classList.add('hidden');
    document.getElementById('cardViewContainer').classList.add('hidden');
  } else {
    emptyEl.classList.add('hidden');
    updateViewToggleUI();
    renderTable(filtered);
    renderCards(filtered);
  }
}

function renderStats() {
  const effectiveVillageId = state.villageOperator
    ? state.villageOperator.villageId
    : state.selectedVillageId;
  const scopedMembers = effectiveVillageId === 'ALL'
    ? state.members
    : state.members.filter((m) => m.villageId === effectiveVillageId);

  const villageCount = state.villageOperator
    ? (state.villages.some((v) => v.id === state.villageOperator.villageId) ? 1 : 0)
    : state.villages.length;
  document.getElementById('statVillages').textContent = villageCount;
  const uniqueFamilies = new Set(scopedMembers.map((m) => m.familyId));
  document.getElementById('statFamilies').textContent = uniqueFamilies.size;
  document.getElementById('statMembers').textContent = scopedMembers.length;
  document.getElementById('statPopulation').textContent = scopedMembers.length;

  let male = 0;
  let female = 0;
  let children = 0;
  scopedMembers.forEach((m) => {
    if (m.gender === 'Male') male++;
    else if (m.gender === 'Female') female++;
    const age = calculateAge(m.dob);
    if (age !== '' && age < 18) children++;
  });

  document.getElementById('statMale').textContent = male;
  document.getElementById('statFemale').textContent = female;
  document.getElementById('statChildren').textContent = children;
}

function renderVillageDropdown() {
  const select = document.getElementById('villageSelect');
  const current = state.selectedVillageId;
  if (state.villageOperator) {
    const v = state.villages.find((vil) => vil.id === state.villageOperator.villageId);
    select.innerHTML = v ? `<option value="${v.id}">${v.name} (${v.code})</option>` : '';
    select.value = v ? v.id : '';
    state.selectedVillageId = select.value;
    return;
  }
  select.innerHTML = `<option value="ALL">${t('allVillages', state.lang)}</option>`;
  state.villages.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = `${v.name} (${v.code})`;
    select.appendChild(opt);
  });
  select.value = state.villages.some((v) => v.id === current) ? current : 'ALL';
}

function renderTable(members) {
  const thead = document.getElementById('tableHead');
  const tbody = document.getElementById('tableBody');
  const lang = state.lang;

  // Build Header
  let headerHtml = `<tr>
    <th>${t('sno', lang)}</th>
    <th>Fam S.No</th>
    <th>${t('familyId', lang)}</th>
    <th>${t('name', lang)}</th>
    <th>${t('gender', lang)}</th>
    <th>${t('relation', lang).replace(' *', '')}</th>
    <th>${t('dob', lang).replace(' *', '')}</th>
    <th>${t('age', lang).replace(' (Auto)', '').replace(' (ఆటో)', '')}</th>
    <th>${t('caste', lang)}</th>
    <th>${t('riceCard', lang)}</th>
    <th>${t('aadhaar', lang)}</th>
    <th>${t('jobCard', lang)}</th>
    <th>${t('bankAcc', lang)}</th>
    <th>${t('ifsc', lang)}</th>
    <th>${t('mobile', lang)}</th>
    <th>${t('education', lang)}</th>`;

  state.customColumns.forEach((col) => {
    const colLabel = lang === 'te' && col.nameTe ? col.nameTe : col.nameEn;
    headerHtml += `<th>${colLabel}</th>`;
  });

  headerHtml += `<th>${t('remarks', lang)}</th>
    <th>${t('actions', lang)}</th></tr>`;
  thead.innerHTML = headerHtml;

  // Build Rows
  let bodyHtml = '';
  let lastFamilyId = null;
  let famSno = 0;
  const totalDashCols = 17 + state.customColumns.length;

  members.forEach((m, index) => {
    const isNewFamily = m.familyId !== lastFamilyId;
    if (isNewFamily && lastFamilyId !== null) {
      bodyHtml += `<tr class="table-family-gap"><td colspan="${totalDashCols}" style="height:8px; border:none; background:transparent; padding:0;"></td></tr>`;
    }
    famSno = isNewFamily ? 1 : famSno + 1;
    lastFamilyId = m.familyId;
    const displayName = lang === 'te' ? (m.nameTe || m.nameEn) : m.nameEn;
    const age = calculateAge(m.dob);

    bodyHtml += `<tr class="${isNewFamily ? 'family-group-row' : ''}">
      <td>${index + 1}</td>
      <td>${famSno}</td>
      <td><span class="family-badge">${m.familyId}</span> <button class="btn btn-outline btn-sm" style="padding:2px 5px; font-size:0.7rem;" onclick="copyFamilyId('${m.familyId}')" title="Copy Family ID">📋</button></td>
      <td><strong>${displayName}</strong></td>
      <td>${m.gender || '-'}</td>
      <td><span class="relation-badge ${m.relation === 'Head' ? 'relation-head' : ''}">${m.relation}</span></td>
      <td>${formatDOB(m.dob)}</td>
      <td>${age !== '' ? age : '-'}</td>
      <td>${m.caste ? (m.subcaste ? `${m.caste} (${m.subcaste})` : m.caste) : (m.subcaste || '-')}</td>
      <td>${maskNumber(m.riceCard)}</td>
      <td>${formatAadhaar(m.aadhaar)}</td>
      <td>${maskNumber(m.jobCard)}</td>
      <td>${maskNumber(m.bankAcc)}</td>
      <td>${m.ifsc || '-'}</td>
      <td>${maskNumber(m.mobile)}</td>
      <td>${m.education || '-'}</td>`;

    state.customColumns.forEach((col) => {
      const val = (m.customFields && m.customFields[col.id]) || '-';
      bodyHtml += `<td>${val}</td>`;
    });

    bodyHtml += `<td>${m.remarks || '-'}</td>
      <td>
      <div class="row-actions">
        <button class="btn btn-outline btn-sm" onclick="printFamily('${m.familyId}')" title="Print Family PDF">🖨️</button>
        ${state.isAdmin || (state.villageOperator && state.villageOperator.canEditFamily) ? `
          <button class="btn btn-outline btn-sm" onclick="openEditMember('${m.id}')" title="Edit">✏️</button>
        ` : ''}
        ${state.isAdmin ? `
          <button class="btn btn-danger btn-sm" onclick="deleteMember('${m.id}')" title="Delete">🗑️</button>
        ` : ''}
      </div>
    </td></tr>`;
  });

  tbody.innerHTML = bodyHtml;
  if (typeof window.applyColumnVisibility === 'function') {
    window.applyColumnVisibility();
  }
}

function renderCards(members) {
  const container = document.getElementById('cardViewContainer');
  const lang = state.lang;
  const familyColors = state.theme === 'dark'
    ? ['#11221c', '#131d2e', '#1c162e', '#261e12', '#291521', '#12222b', '#142419', '#261a12']
    : ['#ecfdf5', '#eff6ff', '#f5f3ff', '#fef3c7', '#fce7f3', '#e0f2fe', '#f0fdf4', '#fff7ed'];
  const cardTextColor = state.theme === 'dark' ? '#f9fafb' : '#111827';
  const subTextColor = state.theme === 'dark' ? '#d1d5db' : '#4b5563';

  // Group members by familyId and pick Head of the Family for each card
  const familiesMap = new Map();
  members.forEach((m) => {
    if (!familiesMap.has(m.familyId)) {
      familiesMap.set(m.familyId, []);
    }
    familiesMap.get(m.familyId).push(m);
  });

  let colorIdx = 0;
  let html = '';

  familiesMap.forEach((famMembers, familyId) => {
    const head = famMembers.find((m) => m.relation === 'Head') || famMembers[0];
    const cardBg = familyColors[colorIdx % familyColors.length];
    colorIdx++;

    const displayName = lang === 'te' ? (head.nameTe || head.nameEn) : head.nameEn;
    const age = calculateAge(head.dob);

    html += `<div class="member-card" style="background-color: ${cardBg}; color: ${cardTextColor};">
      <div class="member-card-header">
        <div>
          <span class="family-badge">${familyId}</span> <button class="btn btn-outline btn-sm" style="padding:2px 5px; font-size:0.7rem;" onclick="copyFamilyId('${familyId}')" title="Copy Family ID">📋</button>
          <h4 style="margin-top:4px;">${displayName}</h4>
        </div>
        <div style="text-align:right;">
          <span class="relation-badge relation-head">${head.relation}</span>
          <div style="font-size:0.72rem; color:${subTextColor}; margin-top:4px;">👥 ${famMembers.length} ${famMembers.length === 1 ? 'Member' : 'Members'}</div>
        </div>
      </div>
      <div class="member-card-body">
        <div class="member-card-field"><span>${t('gender', lang)}</span>${head.gender || '-'}</div>
        <div class="member-card-field"><span>${t('age', lang)}</span>${age !== '' ? age : '-'} (${formatDOB(head.dob)})</div>
        <div class="member-card-field"><span>${t('caste', lang)}</span>${head.caste ? (head.subcaste ? `${head.caste} (${head.subcaste})` : head.caste) : (head.subcaste || '-')}</div>
        <div class="member-card-field"><span>${t('mobile', lang)}</span>${maskNumber(head.mobile)}</div>
        <div class="member-card-field"><span>${t('riceCard', lang)}</span>${maskNumber(head.riceCard)}</div>
        <div class="member-card-field"><span>${t('aadhaar', lang)}</span>${formatAadhaar(head.aadhaar)}</div>
        ${state.customColumns.filter((c) => !c.hidden).map((col) => {
          const label = lang === 'te' && col.nameTe ? col.nameTe : col.nameEn;
          const val = (head.customFields && head.customFields[col.id]) || '-';
          return `<div class="member-card-field"><span>${label}</span>${val}</div>`;
        }).join('')}
      </div>
      <div class="row-actions" style="margin-top:8px; justify-content:space-between; align-items:center;">
        <button class="btn btn-primary btn-sm" onclick="openFamilyDetails('${familyId}')">👁️ View Family (${famMembers.length})</button>
        <button class="btn btn-outline btn-sm" onclick="printFamily('${familyId}')">🖨️ PDF</button>
      </div>
    </div>`;
  });

  container.innerHTML = html;
}

window.openFamilyDetails = function (familyId) {
  const lang = state.lang;
  const famMembers = state.members
    .filter((m) => m.familyId === familyId)
    .sort((a, b) => (a.relation === 'Head' ? -1 : b.relation === 'Head' ? 1 : (a.createdAt || 0) - (b.createdAt || 0)));

  if (famMembers.length === 0) return;

  const head = famMembers.find((m) => m.relation === 'Head') || famMembers[0];
  const headName = lang === 'te' ? (head.nameTe || head.nameEn) : head.nameEn;

  document.getElementById('familyDetailsTitle').textContent = `${familyId} — ${headName}`;
  document.getElementById('familyDetailsSubtitle').textContent = `${t('totalMembers', lang)}: ${famMembers.length}`;

  const body = document.getElementById('familyDetailsBody');
  let html = '';
  famMembers.forEach((m, idx) => {
    const displayName = lang === 'te' ? (m.nameTe || m.nameEn) : m.nameEn;
    const age = calculateAge(m.dob);
    html += `<div class="member-card" style="margin:0;">
      <div class="member-card-header">
        <div>
          <strong>#${idx + 1} ${displayName}</strong>
        </div>
        <span class="relation-badge ${m.relation === 'Head' ? 'relation-head' : ''}">${m.relation}</span>
      </div>
      <div class="member-card-body">
        <div class="member-card-field"><span>${t('gender', lang)}</span>${m.gender || '-'}</div>
        <div class="member-card-field"><span>${t('age', lang)}</span>${age !== '' ? age : '-'} (${formatDOB(m.dob)})</div>
        <div class="member-card-field"><span>${t('caste', lang)}</span>${m.caste ? (m.subcaste ? `${m.caste} (${m.subcaste})` : m.caste) : (m.subcaste || '-')}</div>
        <div class="member-card-field"><span>${t('mobile', lang)}</span>${maskNumber(m.mobile)}</div>
        <div class="member-card-field"><span>${t('riceCard', lang)}</span>${maskNumber(m.riceCard)}</div>
        <div class="member-card-field"><span>${t('aadhaar', lang)}</span>${formatAadhaar(m.aadhaar)}</div>
        <div class="member-card-field"><span>${t('jobCard', lang)}</span>${maskNumber(m.jobCard)}</div>
        <div class="member-card-field"><span>${t('education', lang)}</span>${m.education || '-'}</div>
        ${state.customColumns.filter((c) => !c.hidden).map((col) => {
          const label = lang === 'te' && col.nameTe ? col.nameTe : col.nameEn;
          const val = (m.customFields && m.customFields[col.id]) || '-';
          return `<div class="member-card-field"><span>${label}</span>${val}</div>`;
        }).join('')}
      </div>
      ${state.isAdmin || (state.villageOperator && state.villageOperator.canEditFamily) ? `
      <div class="row-actions" style="margin-top:6px; justify-content:flex-end;">
        <button class="btn btn-outline btn-sm" onclick="closeModal('familyDetailsModal'); openEditMember('${m.id}')">✏️ Edit</button>
        ${state.isAdmin ? `<button class="btn btn-danger btn-sm" onclick="closeModal('familyDetailsModal'); deleteMember('${m.id}')">🗑️</button>` : ''}
      </div>` : ''}
    </div>`;
  });

  body.innerHTML = html;
  const famMaskBtn = document.getElementById('familyDetailsMaskBtn');
  const famMaskText = document.getElementById('familyDetailsMaskText');
  if (famMaskBtn && famMaskText) {
    famMaskText.textContent = t(state.maskAadhaar ? 'maskAadhaar' : 'unmaskAadhaar', lang);
    famMaskBtn.onclick = () => {
      state.maskAadhaar = !state.maskAadhaar;
      document.getElementById('maskAadhaarText').textContent = t(
        state.maskAadhaar ? 'maskAadhaar' : 'unmaskAadhaar',
        state.lang
      );
      renderAll();
      openFamilyDetails(familyId);
    };
  }
  const addMemBtn = document.getElementById('familyDetailsAddMemberBtn');
  addMemBtn.classList.toggle('hidden', !state.isAdmin && !state.villageOperator);
  addMemBtn.onclick = () => {
    closeModal('familyDetailsModal');
    openMemberModal('add_member', null, familyId);
  };
  const printBtn = document.getElementById('familyDetailsPrintBtn');
  printBtn.onclick = () => printFamily(familyId);

  openModal('familyDetailsModal');
};

// ==================== EVENTS & WORKFLOWS ====================
function bindEvents() {
  // Theme & Language
  document.getElementById('themeToggleBtn').addEventListener('click', () => {
    applyTheme(state.theme === 'light' ? 'dark' : 'light');
  });

  document.getElementById('langToggleBtn').addEventListener('click', () => {
    applyLanguage(state.lang === 'en' ? 'te' : 'en');
  });

  // Logout (Main & Village Operators)
  document.getElementById('logoutBtn').addEventListener('click', () => {
    state.isAdmin = false;
    state.villageOperator = null;
    state.selectedVillageId = 'ALL';
    updateAdminUI();
    renderAll();
    const lockOverlay = document.getElementById('appLockOverlay');
    const lockInput = document.getElementById('appLockPinInput');
    if (lockInput) lockInput.value = '';
    if (lockOverlay) {
      lockOverlay.classList.remove('hidden');
      if (lockInput) setTimeout(() => lockInput.focus(), 50);
    }
    showToast('Logged out');
  });

  // Admin Lock
  document.getElementById('adminLockBtn').addEventListener('click', () => {
    if (state.isAdmin) {
      state.isAdmin = false;
      updateAdminUI();
      renderAll();
      showToast('Locked to View-Only Mode');
    } else {
      document.getElementById('pinInput').value = '';
      openModal('pinModal');
      setTimeout(() => document.getElementById('pinInput').focus(), 50);
    }
  });

  // Forgot PIN & Recovery
  let generatedOtp = null;
  document.getElementById('forgotPinBtn').addEventListener('click', () => {
    closeModal('pinModal');
    generatedOtp = null;
    openModal('forgotPinModal');
  });

  document.getElementById('recoveryMethodSelect').addEventListener('change', (e) => {
    const isOtp = e.target.value === 'otp';
    document.getElementById('recoverQuestionsForm').classList.toggle('hidden', isOtp);
    document.getElementById('recoverOtpForm').classList.toggle('hidden', !isOtp);
  });

  document.getElementById('secQuestionsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const dob = document.getElementById('secDobInput').value.trim();
    const book = document.getElementById('secBookInput').value.trim().toLowerCase();
    await dbHelper.setSetting('secDob', dob);
    await dbHelper.setSetting('secBook', book);
    await dbHelper.setSetting('adminSetupComplete', true);
    showToast('Security questions saved');
  });

  document.getElementById('recoverQuestionsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    let savedDob = await dbHelper.getSetting('secDob', '');
    let savedBook = await dbHelper.getSetting('secBook', '');
    if (!savedDob || !savedBook) {
      await dbHelper.pullFromCloud();
      savedDob = await dbHelper.getSetting('secDob', '');
      savedBook = await dbHelper.getSetting('secBook', '');
    }
    if (!savedDob || !savedBook) {
      showToast('Security questions not set yet. Use Free OTP recovery.', 'warning');
      return;
    }
    const dobAns = document.getElementById('recDobInput').value.trim();
    const bookAns = document.getElementById('recBookInput').value.trim().toLowerCase();
    const newPin = document.getElementById('recNewPinQ').value.trim();
    if (!dobAns && !bookAns) {
      showToast('Please answer at least one security question', 'warning');
      return;
    }
    if ((dobAns && dobAns === savedDob) || (bookAns && bookAns === savedBook)) {
      state.adminPin = newPin;
      await dbHelper.setSetting('adminPin', newPin);
      closeModal('forgotPinModal');
      showToast('Operator PIN reset successfully!');
    } else {
      showToast('Incorrect security answer', 'error');
    }
  });

  document.getElementById('sendFreeOtpBtn').addEventListener('click', async () => {
    generatedOtp = String(Math.floor(100000 + Math.random() * 900000));
    const btn = document.getElementById('sendFreeOtpBtn');
    btn.disabled = true;
    btn.textContent = 'Sending...';
    try {
      const formData = new FormData();
      formData.append('_subject', 'Village Data - Operator PIN Recovery OTP');
      formData.append('_captcha', 'false');
      formData.append('email', 'krjh1998@gmail.com');
      formData.append('message', `Your 6-digit Operator PIN recovery OTP is: ${generatedOtp}`);

      const res = await fetch('https://formsubmit.co/ajax/krjh1998@gmail.com', {
        method: 'POST',
        headers: { 'Accept': 'application/json' },
        body: formData
      });
      const data = await res.json();
      if (!res.ok || data.success === 'false') {
        // Fallback to standard POST with no-cors so it works on file:// and localhost
        await fetch('https://formsubmit.co/krjh1998@gmail.com', {
          method: 'POST',
          mode: 'no-cors',
          body: formData
        });
      }
      showToast('OTP sent to your Registered E-MAIL');
    } catch (err) {
      showToast('Failed to send OTP: ' + (err.message || 'Check internet / activate FormSubmit'), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '📧 Send OTP';
    }
  });

  document.getElementById('recoverOtpForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const enteredOtp = document.getElementById('recOtpInput').value.trim();
    const newPin = document.getElementById('recNewPinOtp').value.trim();
    if (generatedOtp && enteredOtp === generatedOtp) {
      state.adminPin = newPin;
      await dbHelper.setSetting('adminPin', newPin);
      generatedOtp = null;
      closeModal('forgotPinModal');
      showToast('Operator PIN reset via OTP!');
    } else {
      showToast('Invalid OTP', 'error');
    }
  });

  window.unlockOperator = async () => {
    const sessionToken = `ADMIN_${Date.now()}`;
    state.sessionToken = sessionToken;
    localStorage.setItem('vd_active_session_ADMIN', sessionToken);
    try {
      await dbHelper.pullFromCloud();
      const activeSessions = await dbHelper.getSetting('activeSessions', {});
      const nextSessions = activeSessions && typeof activeSessions === 'object' ? { ...activeSessions } : {};
      nextSessions.ADMIN = sessionToken;
      await dbHelper.setSetting('activeSessions', nextSessions);
    } catch {}
    state.isAdmin = true;
    closeModal('pinModal');
    updateAdminUI();
    renderAll();
    showToast('Data Entry Operator Mode Unlocked');
    let adminSetupComplete = await dbHelper.getSetting('adminSetupComplete', false);
    let secDob = await dbHelper.getSetting('secDob', '');
    let secBook = await dbHelper.getSetting('secBook', '');
    if (!adminSetupComplete && (!secDob || !secBook)) {
      await dbHelper.pullFromCloud();
      adminSetupComplete = await dbHelper.getSetting('adminSetupComplete', false);
      secDob = await dbHelper.getSetting('secDob', '');
      secBook = await dbHelper.getSetting('secBook', '');
    }
    if (!adminSetupComplete && (!secDob || !secBook)) {
      showToast('First-time setup: Please set your Security Questions!', 'warning');
      openModal('settingsModal');
      setTimeout(() => document.getElementById('secDobInput').focus(), 100);
    }
  };

  document.getElementById('pinInput').addEventListener('input', (e) => {
    if (e.target.value === state.adminPin) {
      unlockOperator();
    }
  });

  document.getElementById('pinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const entered = document.getElementById('pinInput').value;
    if (entered === state.adminPin) {
      await unlockOperator();
    } else {
      showToast('Incorrect PIN', 'error');
    }
  });

  // Modal Close Buttons
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close')));
  });

  // Village Filter & Search
  document.getElementById('villageSelect').addEventListener('change', (e) => {
    state.selectedVillageId = e.target.value;
    renderAll();
  });

  const searchInput = document.getElementById('globalSearch');
  const clearBtn = document.getElementById('clearSearchBtn');
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    clearBtn.classList.toggle('hidden', !state.searchQuery);
    renderAll();
  });
  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    clearBtn.classList.add('hidden');
    renderAll();
  });

  // View Mode
  document.getElementById('viewTableBtn').addEventListener('click', () => {
    state.viewMode = 'table';
    updateViewToggleUI();
  });
  document.getElementById('viewCardBtn').addEventListener('click', () => {
    state.viewMode = 'card';
    updateViewToggleUI();
  });

  // Number Masking
  const maskAadhaarBtnEl = document.getElementById('maskAadhaarBtn');
  if (maskAadhaarBtnEl) maskAadhaarBtnEl.addEventListener('click', () => {
    state.maskAadhaar = !state.maskAadhaar;
    document.getElementById('maskAadhaarText').textContent = t(
      state.maskAadhaar ? 'maskAadhaar' : 'unmaskAadhaar',
      state.lang
    );
    renderAll();
  });

  document.getElementById('villageDistrictInput').addEventListener('change', (e) => {
    const dist = e.target.value;
    const mandalSelect = document.getElementById('villageMandalInput');
    const panchayatSelect = document.getElementById('villagePanchayatInput');
    const savedMandals = state.villages.filter((v) => v.district === dist && v.mandal).map((v) => v.mandal);
    const allMandals = Array.from(new Set([...((window.AP_MANDALS && window.AP_MANDALS[dist]) || []), ...savedMandals]));
    mandalSelect.innerHTML = `<option value="">Select Mandal</option>` + allMandals.map((m) => `<option value="${m}">${m}</option>`).join('');
    panchayatSelect.innerHTML = `<option value="">Select Panchayat</option>`;
  });

  document.getElementById('villageMandalInput').addEventListener('change', async (e) => {
    const mandal = e.target.value;
    const panchayatSelect = document.getElementById('villagePanchayatInput');
    const savedPanchayats = state.villages
      .filter((v) => v.mandal && v.mandal.toLowerCase() === mandal.toLowerCase() && v.panchayat)
      .map((v) => v.panchayat);
    const importedMap = await dbHelper.getSetting('importedPanchayats', {});
    const importedForMandal = (mandal && importedMap[mandal.toLowerCase()]) || [];
    const exactList = (window.AP_PANCHAYATS && window.AP_PANCHAYATS[mandal]) || null;
    const defaults = exactList || [];
    const formatPanchayat = (s) => {
      const t = s.trim().toLowerCase();
      return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
    };
    const allPanchayats = Array.from(
      new Set([...defaults, ...importedForMandal, ...savedPanchayats].map(formatPanchayat).filter(Boolean))
    );
    const importLabel = document.getElementById('importPanchayatLabel');
    if (importLabel) {
      const hideImport = mandal === 'Ananthagiri' || importedForMandal.length > 0;
      importLabel.classList.toggle('hidden', hideImport);
    }

    panchayatSelect.innerHTML =
      `<option value="">Select Panchayat</option>` +
      allPanchayats.map((p) => `<option value="${p}">${p}</option>`).join('') +
      (mandal && mandal !== 'Ananthagiri' && mandal !== 'Araku Valley' && importedForMandal.length === 0
        ? `<option value="__CUSTOM__">+ Enter Custom Panchayat...</option>`
        : '');
    panchayatSelect.value = '';
  });

  document.getElementById('importPanchayatFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const mandal = document.getElementById('villageMandalInput').value;
    if (!mandal) {
      showToast('Please select a Mandal first', 'warning');
      e.target.value = '';
      return;
    }
    const text = await file.text();
    const list = text.split(/[\r\n,]+/).map((s) => {
      const t = s.trim().toLowerCase();
      return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
    }).filter(Boolean);
    if (list.length === 0) {
      showToast('No panchayat names found in file', 'warning');
      e.target.value = '';
      return;
    }
    const importedMap = await dbHelper.getSetting('importedPanchayats', {});
    const key = mandal.toLowerCase();
    importedMap[key] = Array.from(new Set([...(importedMap[key] || []), ...list]));
    await dbHelper.setSetting('importedPanchayats', importedMap);
    document.getElementById('villageMandalInput').dispatchEvent(new Event('change'));
    showToast(`Imported ${list.length} panchayat(s) for ${mandal}`);
    e.target.value = '';
  });

  document.getElementById('villagePanchayatInput').addEventListener('change', (e) => {
    if (e.target.value === '__CUSTOM__') {
      const customName = prompt('Enter Gram Panchayat Name:');
      if (customName && customName.trim()) {
        const t = customName.trim().toLowerCase();
        const val = t.charAt(0).toUpperCase() + t.slice(1);
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = val;
        e.target.insertBefore(opt, e.target.lastElementChild);
        e.target.value = val;
      } else {
        e.target.value = '';
      }
    }
  });

  // Add Village
  document.getElementById('addVillageBtn').addEventListener('click', () => {
    document.getElementById('villageForm').reset();
    document.getElementById('editVillageId').value = '';
    document.getElementById('villageModalTitle').textContent = t('createVillage', state.lang);
    openModal('villageModal');
  });

  // Edit Village Details
  document.getElementById('editVillageBtn').addEventListener('click', () => {
    if (state.selectedVillageId === 'ALL') {
      showToast('Please select a specific Village to edit', 'warning');
      return;
    }
    const village = state.villages.find((v) => v.id === state.selectedVillageId);
    if (!village) return;

    document.getElementById('editVillageId').value = village.id;
    document.getElementById('villageModalTitle').textContent = 'Edit Village Details';
    document.getElementById('villageNameInput').value = village.name || '';
    document.getElementById('villageCodeInput').value = village.code || '';

    const distSelect = document.getElementById('villageDistrictInput');
    distSelect.value = village.district || '';
    distSelect.dispatchEvent(new Event('change'));

    const mandalSelect = document.getElementById('villageMandalInput');
    if (village.mandal && !Array.from(mandalSelect.options).some((o) => o.value === village.mandal)) {
      const opt = document.createElement('option');
      opt.value = village.mandal;
      opt.textContent = village.mandal;
      mandalSelect.appendChild(opt);
    }
    mandalSelect.value = village.mandal || '';
    mandalSelect.dispatchEvent(new Event('change'));

    const panchayatSelect = document.getElementById('villagePanchayatInput');
    if (village.panchayat && !Array.from(panchayatSelect.options).some((o) => o.value === village.panchayat)) {
      const opt = document.createElement('option');
      opt.value = village.panchayat;
      opt.textContent = village.panchayat;
      panchayatSelect.insertBefore(opt, panchayatSelect.lastElementChild);
    }
    panchayatSelect.value = village.panchayat || '';

    openModal('villageModal');
  });

  // Remove Village (asks Admin PIN again)
  document.getElementById('deleteVillageBtn').addEventListener('click', () => {
    if (state.selectedVillageId === 'ALL') {
      showToast('Please select a specific Village to remove', 'warning');
      return;
    }
    const village = state.villages.find((v) => v.id === state.selectedVillageId);
    if (!village) return;

    const enteredPin = prompt(`Enter Admin PIN to permanently delete "${village.name}" and all its families:`);
    if (enteredPin === null) return;
    if (enteredPin !== state.adminPin) {
      showToast('Incorrect Admin PIN. Village not deleted.', 'error');
      return;
    }

    showConfirm(`Confirm deleting village "${village.name}" (${village.code}) and all its members?`, async () => {
      const toDelete = state.members.filter((m) => m.villageId === village.id);
      for (const m of toDelete) {
        await dbHelper.delete('members', m.id);
      }
      await dbHelper.delete('villages', village.id);
      state.members = state.members.filter((m) => m.villageId !== village.id);
      state.villages = state.villages.filter((v) => v.id !== village.id);
      state.selectedVillageId = 'ALL';
      renderAll();
      showToast(`Village "${village.name}" removed`);
    });
  });

  document.getElementById('villageForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('editVillageId').value;
    const rawName = document.getElementById('villageNameInput').value.trim().toLowerCase();
    const name = rawName ? rawName.replace(/\b\w/g, (c) => c.toUpperCase()) : '';
    const district = document.getElementById('villageDistrictInput').value;
    const mandal = document.getElementById('villageMandalInput').value.trim();
    const rawPanchayat = document.getElementById('villagePanchayatInput').value.trim().toLowerCase();
    const panchayat = rawPanchayat ? rawPanchayat.charAt(0).toUpperCase() + rawPanchayat.slice(1) : '';
    let code = document.getElementById('villageCodeInput').value.trim().toUpperCase();
    if (!code) {
      code = `VLG${String(state.villages.length + 1).padStart(2, '0')}`;
    }
    const village = { id: editId || generateId('vlg'), name, district, mandal, panchayat, code };
    await dbHelper.put('villages', village);
    if (editId) {
      const idx = state.villages.findIndex((v) => v.id === editId);
      if (idx !== -1) state.villages[idx] = village;
      showToast(`Village "${name}" updated`);
    } else {
      state.villages.push(village);
      showToast(`Village "${name}" created`);
    }
    state.selectedVillageId = village.id;
    closeModal('villageModal');
    renderAll();
  });

  // Add New Family
  document.getElementById('addFamilyBtn').addEventListener('click', () => {
    if (state.villages.length === 0) {
      showToast('Please create a Village first!', 'warning');
      openModal('villageModal');
      return;
    }
    openMemberModal('new_family');
  });

  // Add Family Member (from Card/Table)
  const addMemBtnEl = document.getElementById('addMemberBtn');
  if (addMemBtnEl) {
    addMemBtnEl.addEventListener('click', () => {
      if (state.members.length === 0) {
        showToast('Please add a Family first!', 'warning');
        return;
      }
      openMemberModal('add_member');
    });
  }

  // Auto-calculate Age on DOB change
  document.getElementById('dobInput').addEventListener('change', (e) => {
    document.getElementById('ageInput').value = calculateAge(e.target.value);
  });

  // Offline phonetic English -> Telugu transliterator (fallback when offline/API blocked)
  function offlineEnToTe(input) {
    const words = String(input || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    const vowels = { aa: 'ఆ', ii: 'ఈ', ee: 'ఈ', uu: 'ఊ', oo: 'ఊ', ai: 'ఐ', au: 'ఔ', ou: 'ఔ', a: 'అ', i: 'ఇ', u: 'ఉ', e: 'ఎ', o: 'ఒ' };
    const matras = { aa: 'ా', ii: 'ీ', ee: 'ీ', uu: 'ూ', oo: 'ూ', ai: 'ై', au: 'ౌ', ou: 'ౌ', a: '', i: 'ి', u: 'ు', e: 'ె', o: 'ొ' };
    const cons = {
      ksh: 'క్ష', kh: 'ఖ', gh: 'ఘ', ch: 'చ', jh: 'ఝ', th: 'థ', dh: 'ధ', ph: 'ఫ', bh: 'భ', sh: 'శ',
      k: 'క', g: 'గ', c: 'క', j: 'జ', t: 'ట', d: 'డ', n: 'న', p: 'ప', f: 'ఫ', b: 'బ', m: 'మ',
      y: 'య', r: 'ర', l: 'ల', v: 'వ', w: 'వ', s: 'స', h: 'హ', z: 'జ', q: 'క', x: 'క్స్'
    };
    const cKeys = Object.keys(cons).sort((a, b) => b.length - a.length);
    const vKeys = Object.keys(vowels).sort((a, b) => b.length - a.length);
    return words.map((w) => {
      let out = '', i = 0;
      while (i < w.length) {
        const ck = cKeys.find((k) => w.startsWith(k, i));
        if (ck) {
          out += cons[ck];
          i += ck.length;
          const mk = vKeys.find((k) => w.startsWith(k, i));
          if (mk) {
            out += matras[mk];
            i += mk.length;
          } else if (i < w.length) {
            out += '్';
          }
          continue;
        }
        const vk = vKeys.find((k) => w.startsWith(k, i));
        if (vk) {
          out += vowels[vk];
          i += vk.length;
          continue;
        }
        i += 1;
      }
      return out;
    }).join(' ');
  }

  // Auto-uppercase & Auto-transliterate Name (English) -> పేరు (Telugu) online + offline
  let translateTimer = null;
  document.getElementById('nameEnInput').addEventListener('input', (e) => {
    const start = e.target.selectionStart;
    const end = e.target.selectionEnd;
    e.target.value = e.target.value.toUpperCase();
    if (start !== null && end !== null) e.target.setSelectionRange(start, end);

    const text = e.target.value.trim();
    clearTimeout(translateTimer);
    if (!text) {
      document.getElementById('nameTeInput').value = '';
      return;
    }
    const lowerText = text.toLowerCase();
    translateTimer = setTimeout(async () => {
      const teEl = document.getElementById('nameTeInput');
      if (!teEl) return;
      if (navigator.onLine) {
        try {
          const res = await fetch(`https://inputtools.google.com/request?text=${encodeURIComponent(lowerText)}&itc=te-t-i0-und&num=1&cp=0&cs=1&ie=utf-8&oe=utf-8&app=demopage`);
          const data = await res.json();
          if (Array.isArray(data) && data[0] === 'SUCCESS' && Array.isArray(data[1])) {
            const converted = data[1].map((part) => (part[1] && part[1][0]) || part[0]).join(' ');
            if (converted) {
              teEl.value = converted;
              return;
            }
          }
        } catch (_) {}
      }
      // Offline or API failure fallback
      const offline = offlineEnToTe(lowerText);
      if (offline) teEl.value = offline;
    }, 250);
  });

  // Save Member Form
  document.getElementById('memberForm').addEventListener('submit', saveMember);

  const topbarSyncBtn = document.getElementById('topbarSyncBtn');
  if (topbarSyncBtn) {
    topbarSyncBtn.addEventListener('click', async () => {
      const origText = topbarSyncBtn.textContent;
      topbarSyncBtn.disabled = true;
      topbarSyncBtn.textContent = '🔄 Syncing...';
      try {
        const pushed = await dbHelper.syncAllToCloud();
        const pulled = await dbHelper.pullFromCloud();
        if (pushed || pulled) {
          state.villages = await dbHelper.getAll('villages');
          state.members = await dbHelper.getAll('members');
          state.customColumns = await dbHelper.getAll('customColumns');
          state.adminPin = await dbHelper.getSetting('adminPin', state.adminPin || '2852');
          if (typeof renderAll === 'function') {
            renderAll();
          } else {
            if (typeof renderVillages === 'function') renderVillages();
            if (typeof renderMembers === 'function') renderMembers();
          }
          showToast('Synced with Cloudflare database');
        } else {
          showToast('Sync failed. Check internet connection.', 'error');
        }
      } catch (err) {
        showToast('Sync failed: ' + (err.message || err), 'error');
      } finally {
        topbarSyncBtn.disabled = false;
        topbarSyncBtn.textContent = origText;
        updateSyncStatusUI();
      }
    });
  }

  const bannerSyncNowBtn = document.getElementById('bannerSyncNowBtn');
  if (bannerSyncNowBtn && topbarSyncBtn) {
    bannerSyncNowBtn.addEventListener('click', () => topbarSyncBtn.click());
  }

  const topbarRefreshBtn = document.getElementById('topbarRefreshBtn');
  if (topbarRefreshBtn) {
    topbarRefreshBtn.addEventListener('click', async () => {
      const origText = topbarRefreshBtn.textContent;
      topbarRefreshBtn.disabled = true;
      topbarRefreshBtn.textContent = '↻ Refreshing...';
      try {
        await dbHelper.pullFromCloud();
        state.villages = await dbHelper.getAll('villages');
        state.members = await dbHelper.getAll('members');
        state.customColumns = await dbHelper.getAll('customColumns');
        state.adminPin = await dbHelper.getSetting('adminPin', state.adminPin || '2852');
        if (state.villageOperator) {
          const ops = await dbHelper.getSetting('villageOperators', []);
          const updated = ops.find((o) => o.id === state.villageOperator.id);
          if (updated) state.villageOperator.canEditFamily = Boolean(updated.canEditFamily);
        }
        updateAdminUI();
        if (typeof renderAll === 'function') renderAll();
        updateSyncStatusUI();
        showToast('Dashboard refreshed');
      } catch (err) {
        showToast('Refresh failed: ' + (err.message || err), 'error');
      } finally {
        topbarRefreshBtn.disabled = false;
        topbarRefreshBtn.textContent = origText;
      }
    });
  }

  window.addEventListener('cloud-sync-queue-changed', (e) => {
    updateSyncStatusUI();
    if (e.detail && e.detail.count > 0 && (state.isAdmin || state.villageOperator)) {
      showToast(`Saved offline (${e.detail.count} pending). Please sync when online.`, 'warning');
    }
  });

  // Add Custom Column
  document.getElementById('addColumnBtn').addEventListener('click', () => {
    document.getElementById('columnForm').reset();
    openModal('columnModal');
  });

  // AI Auto-Detect & Fill
  let aiDetectedRecords = [];
  document.getElementById('aiAutoFillBtn').addEventListener('click', () => {
    if (state.villages.length === 0) {
      showToast('Please create a Village first!', 'warning');
      openModal('villageModal');
      return;
    }
    const vSelect = document.getElementById('aiVillageSelect');
    vSelect.innerHTML = '';
    state.villages.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = `${v.name} (${v.code})`;
      vSelect.appendChild(opt);
    });
    if (state.selectedVillageId !== 'ALL') vSelect.value = state.selectedVillageId;
    document.getElementById('aiFileInput').value = '';
    document.getElementById('aiPreviewContainer').classList.add('hidden');
    document.getElementById('aiConfirmImportBtn').classList.add('hidden');
    document.getElementById('aiStatusBox').textContent = 'Upload a document or spreadsheet (JPG, PDF, Excel/CSV, DOC) to auto-detect records.';
    aiDetectedRecords = [];
    openModal('aiImportModal');
  });

  const runAiAnalysis = async () => {
    const file = document.getElementById('aiFileInput').files[0];
    if (!file) {
      showToast('Please select a file first', 'warning');
      return;
    }
    const statusBox = document.getElementById('aiStatusBox');
    const instructions = (document.getElementById('aiInstructionsInput').value || '').trim();
    statusBox.textContent = instructions
      ? `🤖 Analyzing "${file.name}" with your instructions...`
      : `🤖 Scanning "${file.name}"...`;

    try {
      let text = '';
      const isPdf = file.name.toLowerCase().endsWith('.pdf');

      if (isPdf) {
        statusBox.textContent = `🤖 Reading PDF "${file.name}"...`;
        if (!window.pdfjsLib) {
          await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
            s.onload = resolve;
            s.onerror = () => reject(new Error('Failed to load PDF reader (check internet connection)'));
            document.head.appendChild(s);
          });
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        }
        const arrayBuffer = await file.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          const content = await page.getTextContent();
          // Group PDF text items by Y-coordinate to reconstruct exact table rows
          const rowsMap = new Map();
          content.items.forEach((it) => {
            const y = Math.round((it.transform[5] || 0) / 4) * 4;
            if (!rowsMap.has(y)) rowsMap.set(y, []);
            rowsMap.get(y).push({ x: it.transform[4] || 0, str: it.str });
          });
          const sortedYs = Array.from(rowsMap.keys()).sort((a, b) => b - a);
          sortedYs.forEach((y) => {
            const rowText = rowsMap.get(y)
              .sort((a, b) => a.x - b.x)
              .map((it) => it.str)
              .join('  ')
              .trim();
            if (rowText) text += rowText + '\n';
          });
        }
        aiDetectedRecords = parseRecordsFromText(text, instructions);

        // If scanned/image-only PDF, render pages to canvas and run Tesseract OCR
        if (aiDetectedRecords.length === 0) {
          statusBox.textContent = `🤖 Scanned PDF detected. Running AI OCR on "${file.name}"...`;
          if (!window.Tesseract) {
            await new Promise((resolve, reject) => {
              const s = document.createElement('script');
              s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
              s.onload = resolve;
              s.onerror = () => reject(new Error('Failed to load AI OCR engine (check internet connection)'));
              document.head.appendChild(s);
            });
          }
          let ocrText = '';
          for (let p = 1; p <= pdf.numPages; p++) {
            const page = await pdf.getPage(p);
            const viewport = page.getViewport({ scale: 2.0 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
            const ocrRes = await window.Tesseract.recognize(canvas, 'eng');
            ocrText += ((ocrRes && ocrRes.data && ocrRes.data.text) || '') + '\n';
          }
          aiDetectedRecords = parseRecordsFromText(ocrText, instructions);
        }
      } else {
        if (!file.type.startsWith('image/')) {
          text = await file.text();
        }
        aiDetectedRecords = parseRecordsFromText(text);

        // If no selectable text found (e.g., scanned JPG/PNG), use online AI OCR (Tesseract.js)
        if (aiDetectedRecords.length === 0) {
          statusBox.textContent = `🤖 No selectable text found. Running online AI OCR on "${file.name}"...`;
          if (!window.Tesseract) {
            await new Promise((resolve, reject) => {
              const s = document.createElement('script');
              s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
              s.onload = resolve;
              s.onerror = () => reject(new Error('Failed to load AI OCR engine (check internet connection)'));
              document.head.appendChild(s);
            });
          }
          const ocrResult = await window.Tesseract.recognize(file, 'eng');
          aiDetectedRecords = parseRecordsFromText((ocrResult && ocrResult.data && ocrResult.data.text) || '');
        }
      }

      const tbody = document.getElementById('aiPreviewBody');

      if (aiDetectedRecords.length === 0) {
        statusBox.textContent = `No household records could be detected in "${file.name}".`;
        document.getElementById('aiPreviewContainer').classList.add('hidden');
        document.getElementById('aiConfirmImportBtn').classList.add('hidden');
        return;
      }

      tbody.innerHTML = aiDetectedRecords.map((r) => `<tr>
        <td>${r.nameEn}</td>
        <td>${r.relation}</td>
        <td>${r.dob || '-'}</td>
        <td>${r.aadhaar || '-'}</td>
        <td>${r.mobile || '-'}</td>
        <td>${r.riceCard || '-'}</td>
        <td>${r.ifsc || '-'}</td>
      </tr>`).join('');

      statusBox.textContent = `✅ Auto-detected ${aiDetectedRecords.length} record(s) from "${file.name}". Click Import to save.`;
      document.getElementById('aiPreviewContainer').classList.remove('hidden');
      document.getElementById('aiConfirmImportBtn').classList.remove('hidden');
    } catch (err) {
      statusBox.textContent = 'Error reading file: ' + (err && err.message ? err.message : 'Unsupported file or network error.');
    }
  };

  document.getElementById('aiFileInput').addEventListener('change', runAiAnalysis);
  document.getElementById('aiAnalyzeBtn').addEventListener('click', runAiAnalysis);

  document.getElementById('aiConfirmImportBtn').addEventListener('click', async () => {
    if (aiDetectedRecords.length === 0) return;
    const villageId = document.getElementById('aiVillageSelect').value;
    const village = state.villages.find((v) => v.id === villageId);
    const existingFamilies = new Set(
      state.members.filter((m) => m.villageId === villageId).map((m) => m.familyId)
    );
    let famCount = existingFamilies.size;
    let currentFamId = null;

    for (const rec of aiDetectedRecords) {
      if (!currentFamId || rec.relation === 'Head') {
        famCount++;
        currentFamId = `${village.code}-F${String(famCount).padStart(3, '0')}`;
      }
      const memberData = {
        id: generateId('mem'),
        villageId,
        familyId: currentFamId,
        nameEn: rec.nameEn,
        nameTe: rec.nameTe || rec.nameEn,
        relation: rec.relation || 'Head',
        dob: rec.dob || '',
        riceCard: rec.riceCard || '',
        aadhaar: rec.aadhaar || '',
        jobCard: rec.jobCard || '',
        bankAcc: rec.bankAcc || '',
        ifsc: rec.ifsc || '',
        mobile: rec.mobile || '',
        education: rec.education || '',
        remarks: rec.remarks || 'AI Imported',
        customFields: {},
        createdAt: Date.now()
      };
      await dbHelper.put('members', memberData);
      state.members.push(memberData);
    }

    closeModal('aiImportModal');
    renderAll();
    showToast(`Imported ${aiDetectedRecords.length} AI-detected records!`);
  });

  document.getElementById('columnForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameEn = document.getElementById('colNameEnInput').value.trim();
    const nameTe = document.getElementById('colNameTeInput').value.trim();
    const col = { id: generateId('col'), nameEn, nameTe };
    await dbHelper.put('customColumns', col);
    state.customColumns.push(col);
    closeModal('columnModal');
    renderAll();
    showToast(`Column "${nameEn}" added`);
  });

  // Settings & Backup
  const renderVillageOpsManager = async () => {
    const containers = [
      document.getElementById('voManageList'),
      document.getElementById('voManageListTop')
    ].filter(Boolean);
    if (containers.length === 0) return;
    const searchQ = (document.getElementById('voSearchInput') ? document.getElementById('voSearchInput').value : '').trim().toLowerCase();
    const ops = await dbHelper.getSetting('villageOperators', []);
    const filteredOps = ops.filter((op) => {
      if (!searchQ) return true;
      const v = state.villages.find((vil) => vil.id === op.villageId);
      const vText = v ? `${v.name} ${v.code}`.toLowerCase() : '';
      return op.id.toLowerCase().includes(searchQ) || vText.includes(searchQ);
    });
    const bulkBar = `<div style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-bottom:0.5rem;">
      <button type="button" class="btn btn-outline btn-sm" onclick="bulkSetOpsPaused(false)">▶ Resume All</button>
      <button type="button" class="btn btn-outline btn-sm" onclick="bulkSetOpsPaused(true)">⏸ Pause All</button>
    </div>`;
    const html = filteredOps.length === 0
      ? '<span class="text-sm text-muted">No matching Village Operators found.</span>'
      : bulkBar + filteredOps.map((op) => {
          const v = state.villages.find((vil) => vil.id === op.villageId);
          const vName = v ? `${v.name} (${v.code})` : op.villageId;
          const devCount = Array.isArray(op.registeredDevices) ? op.registeredDevices.length : 0;
          const maxDev = Number(op.maxDevices) || 1;
          const bypassActive = op.tempLocationUntil && Number(op.tempLocationUntil) > Date.now();
          return `<div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; padding:0.55rem 0.65rem; border:1px solid var(--border-color); border-radius:8px; background:var(--bg-input);">
            <div>
              <strong class="text-sm">${op.id}</strong> <span class="text-muted text-sm">— ${vName}</span>
              <div class="text-muted" style="font-size:0.72rem;">
                Devices: ${devCount}/${maxDev} | Radius: ${Number(op.radiusMeters) || 200}m${bypassActive ? ' | 🕒 24h Bypass Active' : ''}${op.locked ? ' | <span style="color:#dc2626;font-weight:700;">🔒 LOCKED</span>' : ''}
              </div>
            </div>
            <div style="display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap;">
              <label style="display:inline-flex; align-items:center; gap:0.25rem; font-size:0.76rem;" title="Max allowed devices">
                Max Dev:
                <input type="number" min="1" max="50" value="${maxDev}" style="width:46px; padding:0.15rem 0.3rem; border-radius:6px; border:1px solid var(--border-color);" onchange="setVillageOpMaxDevices('${op.id}', this.value)" />
              </label>
              <label style="display:inline-flex; align-items:center; gap:0.3rem; font-size:0.76rem; cursor:pointer; user-select:none;" title="Allow editing added families">
                <input type="checkbox" ${op.canEditFamily ? 'checked' : ''} onchange="toggleVillageOpEdit('${op.id}', this.checked)" />
                Edit
              </label>
              <label style="display:inline-flex; align-items:center; gap:0.3rem; font-size:0.76rem; cursor:pointer; user-select:none; color:${op.paused ? '#dc2626' : 'inherit'};" title="Pause or allow this operator login">
                <input type="checkbox" ${op.paused ? 'checked' : ''} onchange="toggleVillageOpPause('${op.id}', this.checked)" />
                ${op.paused ? 'Paused' : 'Pause'}
              </label>
              <button type="button" class="btn btn-outline btn-sm" onclick="toggleVillageOpLock('${op.id}', ${op.locked ? 'false' : 'true'})">${op.locked ? '🔓 Unlock' : '🔒 Lock'}</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="configureVillageOpLocation('${op.id}')">📍 Location</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="grantVillageOpTempLocation('${op.id}')">🕒 24h Any Loc</button>
              <span class="temp-loc-timer text-sm" data-until="${op.tempLocationUntil || 0}" style="font-variant-numeric:tabular-nums; font-weight:600; color:${bypassActive ? '#10b981' : 'var(--text-muted)'};">${bypassActive ? 'Active' : (op.tempLocationUntil ? 'Expired' : 'Inactive')}</span>
              ${bypassActive ? `<button type="button" class="btn btn-outline btn-sm" onclick="revokeVillageOpTempLocation('${op.id}')">✕ Revoke</button>` : ''}
              <button type="button" class="btn btn-outline btn-sm" onclick="resetVillageOpPass('${op.id}')">🔑 Reset Pass</button>
            </div>
          </div>`;
        }).join('');
    containers.forEach((c) => { c.innerHTML = html; });
  };

  document.getElementById('adminTopAddOpBtn')?.addEventListener('click', () => {
    document.getElementById('openAddVillageOpBtn')?.click();
  });

  document.getElementById('manageOpsBtn').addEventListener('click', () => {
    const sInp = document.getElementById('voSearchInput');
    if (sInp) sInp.value = '';
    renderVillageOpsManager();
    openModal('manageOpsModal');
  });

  document.getElementById('voSearchInput').addEventListener('input', () => {
    renderVillageOpsManager();
  });

  window.toggleVillageOpEdit = async (opId, enabled) => {
    const ops = await dbHelper.getSetting('villageOperators', []);
    const target = ops.find((o) => o.id === opId);
    if (!target) return;
    target.canEditFamily = Boolean(enabled);
    await dbHelper.setSetting('villageOperators', ops);
    localStorage.setItem('vd_ops_updated', String(Date.now()));
    if (state.villageOperator && state.villageOperator.id === opId) {
      state.villageOperator.canEditFamily = Boolean(enabled);
      updateAdminUI();
      if (typeof renderAll === 'function') renderAll();
    }
    showToast(`Edit family permission ${enabled ? 'enabled' : 'disabled'} for ${opId}`);
  };

  window.bulkSetOpsPaused = async (paused) => {
    if (window.vdSecurity) await window.vdSecurity.setAllOperatorsPaused(paused);
    renderVillageOpsManager();
    showToast(paused ? 'All operators paused' : 'All operators resumed', paused ? 'warning' : 'success');
  };

  window.toggleVillageOpLock = async (opId, locked) => {
    const ops = await dbHelper.getSetting('villageOperators', []);
    const target = ops.find((o) => o.id === opId);
    if (!target) return;
    target.locked = Boolean(locked);
    if (!locked) target.failedAttempts = 0;
    await dbHelper.setSetting('villageOperators', ops);
    localStorage.setItem('vd_ops_updated', String(Date.now()));
    renderVillageOpsManager();
    showToast(`Operator ${opId} ${locked ? 'locked' : 'unlocked'}`, locked ? 'warning' : 'success');
  };

  window.setVillageOpMaxDevices = async (opId, val) => {
    const n = Math.max(1, parseInt(val, 10) || 1);
    const ops = await dbHelper.getSetting('villageOperators', []);
    const target = ops.find((o) => o.id === opId);
    if (!target) return;
    target.maxDevices = n;
    await dbHelper.setSetting('villageOperators', ops);
    renderVillageOpsManager();
    showToast(`Device limit set to ${n} for ${opId}`);
  };

  window.configureVillageOpLocation = async (opId) => {
    const ops = await dbHelper.getSetting('villageOperators', []);
    const target = ops.find((o) => o.id === opId);
    if (!target) return;
    document.getElementById('opLocIdInput').value = opId;
    document.getElementById('opLocTitle').textContent = opId;
    document.getElementById('opLocLatInput').value = target.villageLat ?? '';
    document.getElementById('opLocLngInput').value = target.villageLng ?? '';
    document.getElementById('opLocRadInput').value = target.radiusMeters ?? 200;
    const savedInfo = document.getElementById('opLocSavedInfo');
    if (savedInfo) {
      if (typeof target.villageLat === 'number' && typeof target.villageLng === 'number') {
        savedInfo.textContent = `Saved: ${target.villageLat}, ${target.villageLng} • Radius: ${Number(target.radiusMeters) || 200}m`;
      } else {
        savedInfo.textContent = 'No coordinates saved yet.';
      }
    }
    openModal('opLocationModal');
  };

  document.getElementById('opLocationForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const opId = document.getElementById('opLocIdInput').value;
    const lat = parseFloat(document.getElementById('opLocLatInput').value);
    const lng = parseFloat(document.getElementById('opLocLngInput').value);
    const rad = Math.max(10, parseInt(document.getElementById('opLocRadInput').value, 10) || 200);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      showToast('Invalid latitude or longitude', 'error');
      return;
    }
    const ops = await dbHelper.getSetting('villageOperators', []);
    const target = ops.find((o) => o.id === opId);
    if (!target) return;
    target.villageLat = lat;
    target.villageLng = lng;
    target.radiusMeters = rad;
    await dbHelper.setSetting('villageOperators', ops);
    closeModal('opLocationModal');
    renderVillageOpsManager();
    showToast(`Location (${lat.toFixed(4)}, ${lng.toFixed(4)}, ${rad}m) updated for ${opId}`, 'success');
  });

  window.grantVillageOpTempLocation = async (opId) => {
    if (window.vdSecurity && await window.vdSecurity.grantTempLocationBypass(opId, 24)) {
      renderVillageOpsManager();
      showToast(`24-hour temporary location access granted for ${opId}`);
    }
  };

  window.revokeVillageOpTempLocation = async (opId) => {
    if (window.vdSecurity && await window.vdSecurity.revokeTempLocationBypass(opId)) {
      renderVillageOpsManager();
      showToast(`Temporary location access revoked for ${opId}`, 'warning');
    }
  };

  if (!window._tempLocTimerInterval) {
    window._tempLocTimerInterval = setInterval(() => {
      const now = Date.now();
      document.querySelectorAll('.temp-loc-timer').forEach((el) => {
        const until = Number(el.getAttribute('data-until')) || 0;
        if (!until) {
          el.textContent = 'Inactive';
          el.style.color = 'var(--text-muted)';
          return;
        }
        const diff = until - now;
        if (diff <= 0) {
          el.textContent = 'Expired';
          el.style.color = '#dc2626';
          return;
        }
        const hrs = String(Math.floor(diff / 3600000)).padStart(2, '0');
        const mins = String(Math.floor((diff % 3600000) / 60000)).padStart(2, '0');
        const secs = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');
        el.textContent = `Active (${hrs}:${mins}:${secs})`;
        el.style.color = '#10b981';
      });
    }, 1000);
  }

  window.toggleVillageOpPause = async (opId, paused) => {
    const ops = await dbHelper.getSetting('villageOperators', []);
    const target = ops.find((o) => o.id === opId);
    if (!target) return;
    target.paused = Boolean(paused);
    await dbHelper.setSetting('villageOperators', ops);
    localStorage.setItem('vd_ops_updated', String(Date.now()));
    renderVillageOpsManager();
    showToast(`Login ${paused ? 'paused' : 'resumed'} for ${opId}`, paused ? 'warning' : 'success');
  };

  window.resetVillageOpPass = async (opId) => {
    document.getElementById('opResetIdInput').value = opId;
    document.getElementById('opResetTitle').textContent = opId;
    document.getElementById('opResetNewPass').value = '';
    document.getElementById('opResetConfirmPass').value = '';
    openModal('opResetPassModal');
  };

  document.getElementById('opResetPassForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const opId = document.getElementById('opResetIdInput').value;
    const newPass = document.getElementById('opResetNewPass').value.trim();
    const confirmNew = document.getElementById('opResetConfirmPass').value.trim();
    if (newPass.length < 4) {
      showToast('Password / PIN must be at least 4 characters', 'error');
      return;
    }
    if (newPass !== confirmNew) {
      showToast('Passwords do not match!', 'error');
      return;
    }
    const ops = await dbHelper.getSetting('villageOperators', []);
    const target = ops.find((o) => o.id === opId);
    if (target) {
      if (window.vdSecurity && window.vdSecurity.hashPassword) {
        target.passwordHash = await window.vdSecurity.hashPassword(newPass);
        delete target.password;
      } else {
        target.password = newPass;
      }
      await dbHelper.setSetting('villageOperators', ops);
      closeModal('opResetPassModal');
      showToast(`Password updated for ${opId}`, 'success');
    }
  });

  document.getElementById('settingsBtn').addEventListener('click', () => {
    renderVillageOpsManager();
    openModal('settingsModal');
  });

  document.getElementById('opChangeOwnPassBtn')?.addEventListener('click', () => {
    if (!state.villageOperator) return;
    if (typeof window.resetVillageOpPass === 'function') {
      window.resetVillageOpPass(state.villageOperator.id);
    }
  });

  const topbarBackupBtn = document.getElementById('topbarBackupBtn');
  if (topbarBackupBtn) {
    topbarBackupBtn.addEventListener('click', () => {
      if (typeof exportToJSON === 'function') exportToJSON();
    });
  }
  const topbarRestoreBtn = document.getElementById('topbarRestoreBtn');
  if (topbarRestoreBtn) {
    topbarRestoreBtn.addEventListener('click', () => {
      const inp = document.getElementById('importJsonInput');
      if (inp) inp.click();
    });
  }

  document.getElementById('saveCloudUrlBtn')?.addEventListener('click', async () => {
    const url = document.getElementById('cloudDbUrlInput').value.trim();
    await dbHelper.setSetting('cloudDbUrl', url);
    showToast(url ? 'Cloud Database link saved' : 'Cloud Database link cleared');
  });

  document.getElementById('cloudSyncBtn')?.addEventListener('click', async () => {
    const url = document.getElementById('cloudDbUrlInput').value.trim();
    if (!url) {
      showToast('Please enter your Cloud Database link first', 'warning');
      return;
    }
    try {
      const payload = {
        syncedAt: new Date().toISOString(),
        villages: state.villages,
        members: state.members,
        customColumns: state.customColumns
      };
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showToast('Synced to Cloud Database successfully');
    } catch (err) {
      showToast('Cloud sync failed (saved offline): ' + err.message, 'error');
    }
  });
  document.getElementById('exportExcelBtn')?.addEventListener('click', exportToExcel);
  document.getElementById('exportCsvBtn')?.addEventListener('click', exportToCSV);
  document.getElementById('exportJsonBtn')?.addEventListener('click', exportToJSON);
  document.getElementById('importJsonInput').addEventListener('change', importFromJSON);

  document.getElementById('changePinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const newPin = document.getElementById('newPinInput').value.trim();
    if (newPin.length < 4) return;
    state.adminPin = newPin;
    await dbHelper.setSetting('adminPin', newPin);
    await dbHelper.setSetting('adminSetupComplete', true);
    document.getElementById('newPinInput').value = '';
    showToast('Admin PIN updated');
  });

  // Print Masking Checkboxes (applicable to all users)
  function applyPrintMasks() {
    const maskAadhaar = Boolean(document.getElementById('pmAadhaar')?.checked);
    const maskBank = Boolean(document.getElementById('pmBank')?.checked);
    const maskDob = Boolean(document.getElementById('pmDob')?.checked);
    const maskJobCard = Boolean(document.getElementById('pmJobCard')?.checked);
    const maskMobile = Boolean(document.getElementById('pmMobile')?.checked);
    const maskRice = Boolean(document.getElementById('pmRice')?.checked);

    const maskValue = (val) => {
      const s = (val || '').trim();
      if (!s || s === '-') return s;
      if (s.length <= 4) return '•'.repeat(s.length);
      return '•'.repeat(Math.max(4, s.length - 4)) + s.slice(-4);
    };

    const processTable = (table) => {
      const headers = Array.from(table.querySelectorAll('thead th, tr:first-child th'));
      if (headers.length === 0) return;
      const colTypes = headers.map((th) => {
        const text = (th.textContent || '').toLowerCase();
        if (/aadhaar|ఆధార్/.test(text)) return 'aadhaar';
        if (/bank|ifsc|బ్యాంక్/.test(text)) return 'bank';
        if (/dob|birth|పుట్టిన/.test(text)) return 'dob';
        if (/job|vb-g|mgnregs|జాబ్/.test(text)) return 'job';
        if (/mobile|phone|మొబైల్/.test(text)) return 'mobile';
        if (/rice|రైస్/.test(text)) return 'rice';
        return null;
      });
      table.querySelectorAll('tbody tr').forEach((tr) => {
        const tds = tr.querySelectorAll('td');
        colTypes.forEach((type, idx) => {
          if (!type || !tds[idx]) return;
          const td = tds[idx];
          if (td.dataset.origText === undefined) td.dataset.origText = td.textContent;
          const orig = td.dataset.origText;
          const shouldMask =
            (type === 'aadhaar' && maskAadhaar) ||
            (type === 'bank' && maskBank) ||
            (type === 'dob' && maskDob) ||
            (type === 'job' && maskJobCard) ||
            (type === 'mobile' && maskMobile) ||
            (type === 'rice' && maskRice);
          td.textContent = shouldMask ? maskValue(orig) : orig;
        });
      });
    };

    ['printPreviewContent', 'printArea'].forEach((id) => {
      const root = document.getElementById(id);
      if (!root) return;
      root.querySelectorAll('table').forEach(processTable);
    });
  }

  ['pmAadhaar', 'pmBank', 'pmDob', 'pmJobCard', 'pmMobile', 'pmRice'].forEach((id) => {
    const cb = document.getElementById(id);
    if (cb) cb.addEventListener('change', applyPrintMasks);
  });

  const toggleCustomMaskBtn = document.getElementById('toggleCustomMaskBtn');
  if (toggleCustomMaskBtn) {
    toggleCustomMaskBtn.addEventListener('click', () => {
      const bar = document.getElementById('printMaskBar');
      if (!bar) return;
      buildPrintMaskBar();
      const isHidden = bar.style.display === 'none';
      bar.style.display = isHidden ? 'flex' : 'none';
    });
  }

  // Toolbar Mask Columns Selector (keep headings visible, replace masked cells with X's keeping last 3 chars)
  const COLUMNS_STORAGE_KEY = 'vd_masked_print_cols';
  const loadMaskedCols = () => {
    try { return JSON.parse(localStorage.getItem(COLUMNS_STORAGE_KEY) || '[]'); }
    catch { return []; }
  };
  const saveMaskedCols = (arr) => {
    try { localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(arr)); } catch {}
  };

  function maskKeepLast3(raw) {
    if (raw === null || raw === undefined) return '';
    const s = String(raw).trim();
    if (!s || s === '-') return s;
    if (s.length <= 3) return 'X'.repeat(s.length);
    return 'X'.repeat(s.length - 3) + s.slice(-3);
  }

  const normalizeColLabel = (s) =>
    (s || '')
      .toLowerCase()
      .replace(/\s*\*\s*/g, '')
      .replace(/\s*\(auto\)\s*/gi, '')
      .replace(/\s*\(ఆటో\)\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const NEVER_MASK_REGEX = /^(s\.?\s*no\.?|fam\s*s\.?\s*no\.?|gender|age|remarks|education|actions?|వ\.?\s*సం\.?|లింగం|వయస్సు|వివరణ|గమనికలు|విద్య)$/i;

  function isMaskableColLabel(raw) {
    const label = normalizeColLabel(raw);
    return Boolean(label) && !NEVER_MASK_REGEX.test(label);
  }

  function applyMaskedColumnsToTable(table, maskedSet) {
    if (!table) return;
    const headers = Array.from(table.querySelectorAll('thead th'));
    if (headers.length === 0) return;
    const normalizedMasked = new Set(Array.from(maskedSet).map(normalizeColLabel));
    headers.forEach((th, idx) => {
      const label = normalizeColLabel(th.textContent);
      const shouldMask = isMaskableColLabel(label) && normalizedMasked.has(label);
      th.classList.remove('col-hidden');
      table.querySelectorAll('tbody tr').forEach((tr) => {
        // Skip only colspan divider/gap rows (short rows), NOT Head of Family data rows (.print-family-row)
        if (tr.children.length < headers.length) return;
        const tds = tr.querySelectorAll('td');
        const td = tds[idx];
        if (!td) return;
        td.classList.remove('col-hidden');
        // Do not mask action buttons cell
        if (td.querySelector('button')) return;
        if (td.dataset.origRawText === undefined) td.dataset.origRawText = td.textContent;
        td.textContent = shouldMask ? maskKeepLast3(td.dataset.origRawText) : td.dataset.origRawText;
      });
    });
  }

  function applyMaskedColumnsToCards(container, maskedSet) {
    if (!container) return;
    const normalizedMasked = new Set(Array.from(maskedSet).map(normalizeColLabel));
    const maskName = Array.from(normalizedMasked).some((lbl) => /name|పేరు/.test(lbl));
    // Mask Head of the Family / member card title when Name is masked
    container.querySelectorAll('.family-card-title, .member-card-header h4, .member-card-header strong').forEach((el) => {
      if (el.children.length > 0) return;
      if (el.dataset.origRawText === undefined) el.dataset.origRawText = el.textContent;
      el.textContent = maskName ? maskKeepLast3(el.dataset.origRawText) : el.dataset.origRawText;
    });
    container.querySelectorAll('.member-card-field').forEach((field) => {
      const labelEl = field.querySelector('span');
      if (!labelEl) return;
      const label = normalizeColLabel(labelEl.textContent);
      const shouldMask = label && normalizedMasked.has(label);
      // Extract the text node after the <span> label
      let textNode = null;
      for (const node of field.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          textNode = node;
          break;
        }
      }
      if (!textNode) return;
      if (field.dataset.origRawText === undefined) field.dataset.origRawText = textNode.nodeValue;
      textNode.nodeValue = shouldMask ? maskKeepLast3(field.dataset.origRawText) : field.dataset.origRawText;
    });
  }

  function applyColumnVisibility() {
    const maskedSet = new Set(loadMaskedCols());
    const mainTable = document.querySelector('#tableViewContainer table');
    applyMaskedColumnsToTable(mainTable, maskedSet);
    applyMaskedColumnsToCards(document.getElementById('cardViewContainer'), maskedSet);
    applyMaskedColumnsToCards(document.getElementById('familyDetailsBody'), maskedSet);
    ['printPreviewContent', 'printArea'].forEach((id) => {
      const root = document.getElementById(id);
      if (root) root.querySelectorAll('table').forEach((t) => applyMaskedColumnsToTable(t, maskedSet));
    });
  }
  window.applyColumnVisibility = applyColumnVisibility;

  function buildPrintMaskBar() {
    const bar = document.getElementById('printMaskBar');
    const mainTable = document.querySelector('#tableViewContainer table');
    if (!bar || !mainTable) return;
    bar.style.display = 'flex';
    const headers = Array.from(mainTable.querySelectorAll('thead th'))
      .map((th) => (th.textContent || '').trim())
      .filter((label) => isMaskableColLabel(label));
    const maskedSet = new Set(loadMaskedCols());
    bar.innerHTML = '<strong>Mask in Print:</strong> ' + headers.map((label) => {
      const checked = maskedSet.has(label);
      return `<label style="display:inline-flex; align-items:center; gap:0.3rem; cursor:pointer;"><input type="checkbox" data-pm-label="${label.replace(/"/g, '&quot;')}" ${checked ? 'checked' : ''} /> ${label}</label>`;
    }).join('');
    bar.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const nextMasked = Array.from(bar.querySelectorAll('input[type="checkbox"]'))
          .filter((x) => x.checked)
          .map((x) => x.getAttribute('data-pm-label'));
        saveMaskedCols(nextMasked);
        buildColumnsChecklist();
        applyColumnVisibility();
      });
    });
  }

  window.buildPrintMaskBar = buildPrintMaskBar;

  function buildColumnsChecklist() {
    const checklist = document.getElementById('columnsChecklist');
    const mainTable = document.querySelector('#tableViewContainer table');
    if (!checklist || !mainTable) return;
    const headers = Array.from(mainTable.querySelectorAll('thead th'))
      .map((th) => (th.textContent || '').trim())
      .filter((label) => isMaskableColLabel(label));
    const maskedSet = new Set(loadMaskedCols());
    checklist.innerHTML = headers.map((label) => {
      const checked = !maskedSet.has(label);
      return `<label><input type="checkbox" data-col-label="${label.replace(/"/g, '&quot;')}" ${checked ? 'checked' : ''} /> ${label}</label>`;
    }).join('');
    checklist.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const allCbs = Array.from(checklist.querySelectorAll('input[type="checkbox"]'));
        const nextMasked = allCbs.filter((x) => !x.checked).map((x) => x.getAttribute('data-col-label'));
        saveMaskedCols(nextMasked);
        buildPrintMaskBar();
        applyColumnVisibility();
      });
    });
  }

  const columnsToggleBtn = document.getElementById('columnsToggleBtn');
  const columnsDropdown = document.getElementById('columnsDropdown');
  const columnSelectorWrap = document.getElementById('columnSelectorWrap');
  if (columnsToggleBtn && columnsDropdown) {
    columnsToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = columnsDropdown.classList.contains('hidden');
      if (willOpen) buildColumnsChecklist();
      columnsDropdown.classList.toggle('hidden', !willOpen);
      columnsToggleBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
      if (columnSelectorWrap && !columnSelectorWrap.contains(e.target)) {
        columnsDropdown.classList.add('hidden');
        columnsToggleBtn.setAttribute('aria-expanded', 'false');
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !columnsDropdown.classList.contains('hidden')) {
        columnsDropdown.classList.add('hidden');
        columnsToggleBtn.setAttribute('aria-expanded', 'false');
      }
    });
  }

  const columnsSelectAllBtn = document.getElementById('columnsSelectAllBtn');
  if (columnsSelectAllBtn) {
    columnsSelectAllBtn.addEventListener('click', () => {
      saveMaskedCols([]);
      buildColumnsChecklist();
      buildPrintMaskBar();
      applyColumnVisibility();
    });
  }
  const columnsResetBtn = document.getElementById('columnsResetBtn');
  if (columnsResetBtn) {
    columnsResetBtn.addEventListener('click', () => {
      const mainTable = document.querySelector('#tableViewContainer table');
      if (!mainTable) return;
      const allLabels = Array.from(mainTable.querySelectorAll('thead th'))
        .map((th) => (th.textContent || '').trim())
        .filter((label) => isMaskableColLabel(label));
      saveMaskedCols(allLabels);
      buildColumnsChecklist();
      buildPrintMaskBar();
      applyColumnVisibility();
    });
  }

  // Confirm Print from Preview Modal
  document.getElementById('confirmPrintBtn').addEventListener('click', () => {
    applyColumnVisibility();
    window.print();
  });

  // Print Village PDF
  document.getElementById('printVillageBtn').addEventListener('click', () => {
    const filtered = getFilteredMembers();
    if (filtered.length === 0) {
      showToast('No records to print', 'warning');
      return;
    }
    const village = state.villages.find((v) => v.id === state.selectedVillageId);
    const title = village
      ? `${village.name} (${village.code}) - ${t('villageReport', state.lang)}`
      : `${t('allVillages', state.lang)} - ${t('villageReport', state.lang)}`;
    triggerA4Print(filtered, title);
  });
}

// ==================== MEMBER MODAL & CRUD ====================
function openMemberModal(mode, memberToEdit = null, prefillFamilyId = null) {
  const form = document.getElementById('memberForm');
  form.reset();
  document.getElementById('memberMode').value = mode;
  document.getElementById('editMemberId').value = memberToEdit ? memberToEdit.id : '';

  const vGroup = document.getElementById('modalVillageGroup');
  const fGroup = document.getElementById('modalFamilyGroup');
  const vSelect = document.getElementById('modalVillageSelect');
  const fSearch = document.getElementById('modalFamilySearch');

  // Populate Villages
  vSelect.innerHTML = '';
  state.villages.forEach((v) => {
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = `${v.name} (${v.code})`;
    vSelect.appendChild(opt);
  });
  if (state.selectedVillageId !== 'ALL') {
    vSelect.value = state.selectedVillageId;
  }

  // Populate Family IDs datalist
  const fList = document.getElementById('familyIdList');
  fList.innerHTML = '';
  const familyMap = new Map();
  state.members.forEach((m) => {
    if (!familyMap.has(m.familyId) || m.relation === 'Head') {
      familyMap.set(m.familyId, state.lang === 'te' ? (m.nameTe || m.nameEn) : m.nameEn);
    }
  });
  familyMap.forEach((headName, fId) => {
    const opt = document.createElement('option');
    opt.value = fId;
    opt.label = `${fId} - ${headName}`;
    fList.appendChild(opt);
  });

  const addFamBtn = document.getElementById('modalAddFamMemberBtn');
  if (addFamBtn) addFamBtn.classList.add('hidden');

  // Always show Education & Remarks dropdowns in new_family, add_member & edit modes
  const eduSelReset = document.getElementById('educationSelect');
  const eduInpReset = document.getElementById('educationInput');
  const remSelReset = document.getElementById('remarksSelect');
  const remInpReset = document.getElementById('remarksInput');
  if (eduSelReset && eduInpReset) {
    eduSelReset.classList.remove('hidden');
    eduInpReset.classList.add('hidden');
  }
  if (remSelReset && remInpReset) {
    remSelReset.classList.remove('hidden');
    remInpReset.classList.add('hidden');
  }
  ['riceCardInput_headSel', 'jobCardInput_headSel', 'mobileInput_headSel'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });

  if (mode === 'new_family') {
    if (typeof window._hideHeadDropdowns === 'function') window._hideHeadDropdowns();
    document.getElementById('memberModalTitle').textContent = t('addNewFamily', state.lang);
    vGroup.classList.remove('hidden');
    fGroup.classList.add('hidden');
    fSearch.required = false;
    vSelect.required = true;
    document.getElementById('relationInput').value = 'Head';
  } else if (mode === 'add_member') {
    document.getElementById('memberModalTitle').textContent = t('addFamilyMember', state.lang);
    vGroup.classList.add('hidden');
    fGroup.classList.remove('hidden');
    fSearch.required = true;
    vSelect.required = false;
    if (prefillFamilyId) {
      const head = state.members.find((m) => m.familyId === prefillFamilyId && m.relation === 'Head') ||
        state.members.find((m) => m.familyId === prefillFamilyId);
      const headName = head ? (state.lang === 'te' ? (head.nameTe || head.nameEn) : head.nameEn) : '';
      fSearch.value = headName ? `${prefillFamilyId} — ${headName}` : prefillFamilyId;
    }
    // Ensure Head/New Family always uses normal manual input fields (no dropdowns)
    if (typeof window._hideHeadDropdowns === 'function') window._hideHeadDropdowns();
    document.getElementById('relationInput').value = 'Wife';
    if (typeof window._applyMemberHeadDropdowns === 'function') {
      window._applyMemberHeadDropdowns(prefillFamilyId);
    }
    // Show Education & Remarks dropdowns ONLY when adding a new family member inside an existing household
    const eduSelAdd = document.getElementById('educationSelect');
    const eduInpAdd = document.getElementById('educationInput');
    const remSelAdd = document.getElementById('remarksSelect');
    const remInpAdd = document.getElementById('remarksInput');
    if (eduSelAdd && eduInpAdd) {
      eduSelAdd.value = '';
      eduSelAdd.classList.remove('hidden');
      eduInpAdd.value = '';
      eduInpAdd.classList.add('hidden');
    }
    if (remSelAdd && remInpAdd) {
      remSelAdd.value = '';
      remSelAdd.classList.remove('hidden');
      remInpAdd.value = '';
      remInpAdd.classList.add('hidden');
    }
  } else if (mode === 'edit' && memberToEdit) {
    if (addFamBtn) {
      addFamBtn.classList.remove('hidden');
      addFamBtn.onclick = () => openMemberModal('add_member', null, memberToEdit.familyId);
    }
    document.getElementById('memberModalTitle').textContent = 'Edit Member';
    vGroup.classList.add('hidden');
    fGroup.classList.add('hidden');
    fSearch.required = false;
    vSelect.required = false;

    document.getElementById('nameEnInput').value = memberToEdit.nameEn || '';
    document.getElementById('nameTeInput').value = memberToEdit.nameTe || '';
    document.getElementById('relationInput').value = memberToEdit.relation || 'Other';
    document.getElementById('genderInput').value = memberToEdit.gender || 'Male';
    document.getElementById('dobInput').value = memberToEdit.dob || '';
    document.getElementById('ageInput').value = calculateAge(memberToEdit.dob);
    document.getElementById('casteInput').value = memberToEdit.caste || '';
    document.getElementById('subcasteInput').value = memberToEdit.subcaste || '';
    const casteElEdit = document.getElementById('casteInput');
    const subSelEdit = document.getElementById('subcasteSelect');
    const subInpEdit = document.getElementById('subcasteInput');
    if (casteElEdit && subSelEdit && subInpEdit) {
      if ((casteElEdit.value || '').toUpperCase() === 'ST') {
        subSelEdit.classList.remove('hidden');
        subInpEdit.classList.add('hidden');
        subSelEdit.value = memberToEdit.subcaste || '';
      } else {
        subSelEdit.classList.add('hidden');
        subInpEdit.classList.remove('hidden');
      }
    }
    document.getElementById('riceCardInput').value = memberToEdit.riceCard || '';
    document.getElementById('aadhaarInput').value = memberToEdit.aadhaar || '';
    document.getElementById('jobCardInput').value = memberToEdit.jobCard || '';
    document.getElementById('bankAccInput').value = memberToEdit.bankAcc || '';
    document.getElementById('ifscInput').value = memberToEdit.ifsc || '';
    document.getElementById('mobileInput').value = memberToEdit.mobile || '';
    document.getElementById('educationInput').value = memberToEdit.education || '';
    document.getElementById('remarksInput').value = memberToEdit.remarks || '';
    if (memberToEdit.relation !== 'Head' && typeof window._applyMemberHeadDropdowns === 'function') {
      window._applyMemberHeadDropdowns(memberToEdit.familyId);
    } else if (typeof window._hideHeadDropdowns === 'function') {
      window._hideHeadDropdowns();
    }
  }

  // Render Dynamic Custom Fields
  const customContainer = document.getElementById('customFieldsContainer');
  customContainer.innerHTML = '';
  state.customColumns.forEach((col) => {
    const label = state.lang === 'te' && col.nameTe ? col.nameTe : col.nameEn;
    const val = (memberToEdit && memberToEdit.customFields && memberToEdit.customFields[col.id]) || '';
    const div = document.createElement('div');
    div.className = 'form-group';
    div.innerHTML = `<label>${label}</label>
      <input type="text" class="form-input custom-field-input" data-col-id="${col.id}" value="${val}" />`;
    customContainer.appendChild(div);
  });

  openModal('memberModal');
}

window._hideHeadDropdowns = function () {
  ['riceCardInput', 'jobCardInput', 'mobileInput', 'casteInput'].forEach((id) => {
    const sel = document.getElementById(`${id}_headSel`);
    if (sel) sel.remove();
    const inp = document.getElementById(id);
    if (inp) {
      inp.disabled = false;
      inp.classList.remove('hidden');
      inp.style.display = '';
    }
  });
};

window._applyMemberHeadDropdowns = function (familyId) {
  window._hideHeadDropdowns();
  if (!familyId) return;
  const head = state.members.find((m) => m.familyId === familyId && m.relation === 'Head')
    || state.members.find((m) => m.familyId === familyId);
  if (!head) return;
  [
    { id: 'riceCardInput', val: (head.riceCard || '').trim(), label: 'Ration Card' },
    { id: 'jobCardInput', val: (head.jobCard || '').trim(), label: 'Job Card' },
    { id: 'mobileInput', val: (head.mobile || '').trim(), label: 'Mobile' },
    { id: 'casteInput', val: (head.caste || '').trim(), label: 'Caste' }
  ].forEach(({ id, val, label }) => {
    const inp = document.getElementById(id);
    if (!inp || !val) return;
    const selId = `${id}_headSel`;
    let sel = document.getElementById(selId);
    if (!sel) {
      sel = document.createElement('select');
      sel.id = selId;
      sel.className = 'form-select';
      sel.style.marginBottom = '0.3rem';
      inp.parentNode.insertBefore(sel, inp);
      sel.addEventListener('change', () => {
        if (sel.value === '__MANUAL__') {
          inp.disabled = false;
          inp.readOnly = false;
          inp.classList.remove('hidden');
          inp.style.display = 'block';
          inp.value = '';
          inp.focus();
        } else {
          inp.value = sel.value;
          inp.classList.add('hidden');
          inp.style.display = 'none';
          if (id === 'casteInput') {
            const subVal = (head.subcaste || '').trim();
            const subInp = document.getElementById('subcasteInput');
            const subSel = document.getElementById('subcasteSelect');
            if (subInp) subInp.value = subVal;
            if (subSel) {
              subSel.value = subVal;
              if ((sel.value || '').toUpperCase() === 'ST') {
                subSel.classList.remove('hidden');
                if (subInp) subInp.classList.add('hidden');
              } else {
                subSel.classList.add('hidden');
                if (subInp) subInp.classList.remove('hidden');
              }
            }
          }
        }
      });
    }
    sel.innerHTML = `<option value="${val}">Same as Head of the Family (${val})</option><option value="__MANUAL__">Enter Manually</option>`;
    // Keep Job Card on "Enter Manually" when member is below 18 years old
    const dobForAge = document.getElementById('dobInput')?.value || '';
    const memberAge = calculateAge(dobForAge);
    const isMinorJobCard = id === 'jobCardInput' && memberAge !== '' && memberAge < 18;
    if (!isMinorJobCard && (!inp.value || inp.value.trim() === val)) {
      sel.value = val;
      inp.value = val;
      inp.classList.add('hidden');
      inp.style.display = 'none';
      if (id === 'casteInput') {
        const subVal = (head.subcaste || '').trim();
        const subInp = document.getElementById('subcasteInput');
        const subSel = document.getElementById('subcasteSelect');
        if (subInp) subInp.value = subVal;
        if (subSel) {
          subSel.value = subVal;
          if ((val || '').toUpperCase() === 'ST') {
            subSel.classList.remove('hidden');
            if (subInp) subInp.classList.add('hidden');
          } else {
            subSel.classList.add('hidden');
            if (subInp) subInp.classList.remove('hidden');
          }
        }
      }
    } else {
      sel.value = '__MANUAL__';
      inp.classList.remove('hidden');
      inp.style.display = 'block';
    }
    sel.classList.remove('hidden');
  });
};

window.openEditMember = function (id) {
  const member = state.members.find((m) => m.id === id);
  if (member) openMemberModal('edit', member);
};

window.deleteMember = function (id) {
  const member = state.members.find((m) => m.id === id);
  if (!member) return;
  showConfirm(`Delete ${member.nameEn} (${member.familyId})?`, async () => {
    await dbHelper.delete('members', id);
    state.members = state.members.filter((m) => m.id !== id);
    renderAll();
    showToast('Record deleted');
  });
};

let _isSavingMember = false;
async function saveMember(e) {
  e.preventDefault();
  if (_isSavingMember) return;
  _isSavingMember = true;
  const submitBtn = e.target ? e.target.querySelector('button[type="submit"]') : null;
  if (submitBtn) submitBtn.disabled = true;
  try {
    showLoadingPopup('Saving data...');
    return await _saveMemberInner(e);
  } finally {
    hideLoadingPopup();
    _isSavingMember = false;
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function _saveMemberInner(e) {
  const mode = document.getElementById('memberMode').value;
  const editId = document.getElementById('editMemberId').value;

  // Strict Name Validation (English: A-Z & spaces only; Telugu: Telugu script & spaces only)
  const nameEnVal = (document.getElementById('nameEnInput')?.value || '').trim();
  const nameTeVal = (document.getElementById('nameTeInput')?.value || '').trim();
  if (nameEnVal && !/^[A-Za-z\s]+$/.test(nameEnVal)) {
    showToast('English Name must contain only English letters (A–Z) and spaces.', 'error');
    const el = document.getElementById('nameEnInput');
    if (el) el.focus();
    return;
  }
  if (nameTeVal && !/^[\u0C00-\u0C7F\s]+$/.test(nameTeVal)) {
    showToast('Telugu Name must contain only Telugu letters and spaces.', 'error');
    const el = document.getElementById('nameTeInput');
    if (el) el.focus();
    return;
  }

  const aadhaar = document.getElementById('aadhaarInput').value.trim();
  const riceCard = document.getElementById('riceCardInput').value.trim();

  // Duplicate check (block duplicate Aadhaar for all users)
  const cleanAadhaar = aadhaar.replace(/\D/g, '');
  const dupAadhaarMember = cleanAadhaar
    ? state.members.find((m) => (m.aadhaar || '').replace(/\D/g, '') === cleanAadhaar && m.id !== editId)
    : null;
  if (dupAadhaarMember) {
    showToast(
      `Duplicate Aadhaar ID! Already exists for ${dupAadhaarMember.nameEn} (${dupAadhaarMember.familyId}).`,
      'error'
    );
    const aadhaarEl = document.getElementById('aadhaarInput');
    if (aadhaarEl) aadhaarEl.focus();
    return;
  }
  let villageId, familyId;
  const dupRice = riceCard && state.members.some((m) => m.riceCard === riceCard && m.id !== editId && (!familyId || m.familyId !== familyId));
  if (dupRice) showToast('Warning: Duplicate Rice Card Number detected!', 'warning');

  const addFamBtn = document.getElementById('modalAddFamMemberBtn');
  if (addFamBtn) addFamBtn.classList.add('hidden');

  // Always show Education & Remarks dropdowns in new_family, add_member & edit modes
  const eduSelReset = document.getElementById('educationSelect');
  const eduInpReset = document.getElementById('educationInput');
  const remSelReset = document.getElementById('remarksSelect');
  const remInpReset = document.getElementById('remarksInput');
  if (eduSelReset && eduInpReset) {
    eduSelReset.classList.remove('hidden');
    eduInpReset.classList.add('hidden');
  }
  if (remSelReset && remInpReset) {
    remSelReset.classList.remove('hidden');
    remInpReset.classList.add('hidden');
  }
  ['riceCardInput_headSel', 'jobCardInput_headSel', 'mobileInput_headSel'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });

  if (mode === 'new_family') {
    if (typeof window._hideHeadDropdowns === 'function') window._hideHeadDropdowns();
    villageId = document.getElementById('modalVillageSelect').value || (state.villageOperator ? state.villageOperator.villageId : '');
    const village = state.villages.find((v) => v.id === villageId);
    if (!village) {
      showToast('Please select a valid village.', 'error');
      return;
    }
    // Use max existing numeric suffix + 1 so deleted families never cause ID collision with existing households
    const prefix = `${village.code}-F`;
    let maxNum = 0;
    state.members
      .filter((m) => m.villageId === villageId && typeof m.familyId === 'string' && m.familyId.startsWith(prefix))
      .forEach((m) => {
        const num = parseInt(m.familyId.slice(prefix.length), 10);
        if (!Number.isNaN(num) && num > maxNum) maxNum = num;
      });
    familyId = `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
  } else if (mode === 'add_member') {
    const rawFamInput = document.getElementById('modalFamilySearch').value.trim();
    familyId = rawFamInput.split(' — ')[0].trim();
    const existing = state.members.find((m) => m.familyId === familyId);
    if (!existing) {
      showToast('Invalid Family ID selected', 'error');
      return;
    }
    villageId = existing.villageId;
  } else {
    const existing = state.members.find((m) => m.id === editId);
    villageId = existing.villageId;
    familyId = existing.familyId;
  }

  const customFields = {};
  document.querySelectorAll('.custom-field-input').forEach((inp) => {
    customFields[inp.getAttribute('data-col-id')] = inp.value.trim();
  });

  const memberData = {
    id: editId || generateId('mem'),
    villageId,
    familyId,
    nameEn: document.getElementById('nameEnInput').value.trim(),
    nameTe: document.getElementById('nameTeInput').value.trim(),
    relation: document.getElementById('relationInput').value,
    gender: document.getElementById('genderInput').value,
    dob: document.getElementById('dobInput').value,
    caste: document.getElementById('casteInput').value,
    subcaste: document.getElementById('subcasteInput').value.trim(),
    riceCard,
    aadhaar,
    jobCard: document.getElementById('jobCardInput').value.trim(),
    bankAcc: document.getElementById('bankAccInput').value.trim(),
    ifsc: document.getElementById('ifscInput').value.trim().toUpperCase(),
    mobile: document.getElementById('mobileInput').value.trim(),
    education: document.getElementById('educationInput').value.trim(),
    remarks: document.getElementById('remarksInput').value.trim(),
    customFields,
    createdAt: editId
      ? (state.members.find((m) => m.id === editId)?.createdAt || Date.now())
      : Date.now()
  };

  await dbHelper.put('members', memberData);
  if (editId) {
    const idx = state.members.findIndex((m) => m.id === editId);
    state.members[idx] = memberData;
  } else {
    state.members.push(memberData);
  }

  // When Head of Family is updated, automatically sync Rice Card, Job Card & Mobile to all other members in the same household
  if (memberData.relation === 'Head') {
    const toSync = [];
    state.members.forEach((m, i) => {
      if (m.familyId === memberData.familyId && m.id !== memberData.id) {
        if (m.riceCard !== memberData.riceCard || m.jobCard !== memberData.jobCard || m.mobile !== memberData.mobile) {
          const updated = {
            ...m,
            riceCard: memberData.riceCard,
            jobCard: memberData.jobCard,
            mobile: memberData.mobile
          };
          state.members[i] = updated;
          toSync.push(dbHelper.put('members', updated));
        }
      }
    });
    if (toSync.length > 0) await Promise.all(toSync);
  }

  if (editId) {
    showToast('Member updated successfully');
  } else {
    showToast(`Saved under ${familyId}`);
  }

  closeModal('memberModal');
  renderAll();
}

// ==================== A4 CENTER-FIT BILINGUAL PDF PRINT ====================
window.printFamily = function (familyId) {
  const familyMembers = state.members
    .filter((m) => m.familyId === familyId)
    .sort((a, b) => (a.relation === 'Head' ? -1 : b.relation === 'Head' ? 1 : 0));
  if (familyMembers.length === 0) return;
  const title = `${t('familyReport', state.lang)} - ${familyId}`;
  triggerA4Print(familyMembers, title);
};

function triggerA4Print(members, title) {
  const lang = state.lang;
  const totalCols = 17 + state.customColumns.length;
  const fontSizePt = totalCols > 17 ? 4.4 : 4.8;

  // Inject dynamic @page portrait orientation and single-line auto-adjusted font size
  let styleEl = document.getElementById('dynamicPrintStyle');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'dynamicPrintStyle';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `@page { size: A4 portrait; margin: 5mm; }
    .print-table { font-size: ${fontSizePt}pt !important; width: 100%; table-layout: auto; }
    .print-table th, .print-table td { padding: 2px 2.5px !important; white-space: nowrap !important; }`;

  const todayStr = new Date().toLocaleDateString(lang === 'te' ? 'te-IN' : 'en-IN');

  let male = 0, female = 0, children = 0;
  members.forEach((m) => {
    if (m.gender === 'Male') male++;
    else if (m.gender === 'Female') female++;
    const age = calculateAge(m.dob);
    if (age !== '' && age < 18) children++;
  });

  const vObj = state.villages.find((v) => v.id === (state.selectedVillageId !== 'ALL' ? state.selectedVillageId : (members[0] && members[0].villageId)));
  const locationLine = state.isAdmin && state.selectedVillageId === 'ALL'
    ? `<div style="font-size:8.5pt; font-weight:600; margin-bottom:3px;">Alluri Sitharamaraju District village wise Household Data</div>`
    : (vObj && (vObj.panchayat || vObj.mandal || vObj.district)
        ? `<div style="font-size:8pt; margin-bottom:3px;">Panchayat: <strong>${vObj.panchayat || '-'}</strong> | Mandal: <strong>${vObj.mandal || '-'}</strong> | District: <strong>${vObj.district || '-'}</strong></div>`
        : '');

  let html = `<div class="print-container">
    <div class="print-header">
      <h1>${title}</h1>
      ${locationLine}
      <div class="print-meta">
        <span>${t('totalPopulation', lang)}: <strong>${members.length}</strong> | ${t('maleCount', lang)}: <strong>${male}</strong> | ${t('femaleCount', lang)}: <strong>${female}</strong> | ${t('childrenCount', lang)}: <strong>${children}</strong></span>
        <span>${t('generatedOn', lang)}: ${todayStr}</span>
      </div>
    </div>
    <table class="print-table">
      <thead>
        <tr>
          <th>${t('sno', lang)}</th>
          <th>Fam S.No</th>
          <th>${t('familyId', lang)}</th>
          <th>${t('name', lang)}</th>
          <th>${t('gender', lang)}</th>
          <th>${t('relation', lang).replace(' *', '')}</th>
          <th>${t('dob', lang).replace(' *', '')}</th>
          <th>${t('age', lang).replace(' (Auto)', '').replace(' (ఆటో)', '')}</th>
          <th>${t('caste', lang)}</th>
          <th>${t('riceCard', lang)}</th>
          <th>${t('aadhaar', lang)}</th>
          <th>${t('jobCard', lang)}</th>
          <th>${t('bankAcc', lang)}</th>
          <th>${t('ifsc', lang)}</th>
          <th>${t('mobile', lang)}</th>
          <th>${t('education', lang)}</th>`;

  state.customColumns.forEach((col) => {
    const colLabel = lang === 'te' && col.nameTe ? col.nameTe : col.nameEn;
    html += `<th>${colLabel}</th>`;
  });

  html += `<th>${t('remarks', lang)}</th>
        </tr></thead><tbody>`;

  let lastFam = null;
  let lastVillageId = null;
  let famSno = 0;
  const totalTableCols = 17 + state.customColumns.length;
  const printMembers = state.selectedVillageId === 'ALL'
    ? [...members].sort((a, b) => {
        if (a.villageId !== b.villageId) return (a.villageId || '').localeCompare(b.villageId || '');
        if (a.familyId !== b.familyId) return a.familyId.localeCompare(b.familyId, undefined, { numeric: true });
        if (a.relation === 'Head' && b.relation !== 'Head') return -1;
        if (b.relation === 'Head' && a.relation !== 'Head') return 1;
        return (a.createdAt || 0) - (b.createdAt || 0);
      })
    : members;

  printMembers.forEach((m, i) => {
    if (state.selectedVillageId === 'ALL' && m.villageId !== lastVillageId) {
      const v = state.villages.find((vil) => vil.id === m.villageId);
      const vLabel = v ? `${v.name} (${v.code})` : 'Village';
      html += `<tr class="print-village-row"><td colspan="${totalTableCols}" style="text-align:left !important; font-weight:700; background:#e5e7eb !important; border:0.5px solid #333 !important; padding:4px 6px !important;">🏡 ${vLabel}</td></tr>`;
      lastVillageId = m.villageId;
      lastFam = null;
    }
    const isNew = m.familyId !== lastFam;
    famSno = isNew ? 1 : famSno + 1;
    if (isNew && lastFam !== null) {
      html += `<tr class="print-family-gap"><td colspan="${totalTableCols}" style="height:6px; border:none; padding:0;"></td></tr>`;
    }
    lastFam = m.familyId;
    const displayName = lang === 'te' ? (m.nameTe || m.nameEn) : m.nameEn;
    const age = calculateAge(m.dob);

    html += `<tr class="${isNew ? 'print-family-row' : ''}">
      <td>${i + 1}</td>
      <td>${famSno}</td>
      <td>${m.familyId}</td>
      <td>${displayName}</td>
      <td>${m.gender || '-'}</td>
      <td>${m.relation}</td>
      <td>${formatDOB(m.dob)}</td>
      <td>${age !== '' ? age : '-'}</td>
      <td>${m.caste ? (m.subcaste ? `${m.caste} (${m.subcaste})` : m.caste) : (m.subcaste || '-')}</td>
      <td>${maskNumber(m.riceCard)}</td>
      <td>${formatAadhaar(m.aadhaar)}</td>
      <td>${maskNumber(m.jobCard)}</td>
      <td>${maskNumber(m.bankAcc)}</td>
      <td>${m.ifsc || '-'}</td>
      <td>${maskNumber(m.mobile)}</td>
      <td>${m.education || '-'}</td>`;

    state.customColumns.forEach((col) => {
      html += `<td>${(m.customFields && m.customFields[col.id]) || '-'}</td>`;
    });
    html += `<td>${m.remarks || '-'}</td></tr>`;
  });

  html += `</tbody></table></div>`;
  document.getElementById('printArea').innerHTML = html;
  if (typeof window.applyColumnVisibility === 'function') {
    window.applyColumnVisibility();
  }

  setTimeout(() => {
    if (typeof window.applyColumnVisibility === 'function') {
      window.applyColumnVisibility();
    }
    window.print();
  }, 150);
}

// ==================== EXPORT / IMPORT ====================
function exportToExcel() {
  const members = getFilteredMembers();
  if (members.length === 0) {
    showToast('No records to export', 'warning');
    return;
  }
  const headers = [
    'S.No', 'Family ID', 'Village', 'Name (EN)', 'Name (TE)', 'Gender', 'Relation',
    'DOB', 'Age', 'Caste', 'Subcaste', 'Rice Card', 'Aadhaar', 'JOB Card (VB-G RAM G)',
    'Bank Account', 'IFSC', 'Mobile', 'Education', 'Remarks',
    ...state.customColumns.map((c) => c.nameEn)
  ];
  const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  let html = `<html><head><meta charset="utf-8" /></head><body><table border="1"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>`;
  members.forEach((m, i) => {
    const v = state.villages.find((vil) => vil.id === m.villageId);
    const row = [
      i + 1, m.familyId, v ? v.name : '', m.nameEn, m.nameTe, m.gender || '', m.relation,
      m.dob, calculateAge(m.dob), m.caste || '', m.subcaste || '', m.riceCard, m.aadhaar, m.jobCard,
      m.bankAcc, m.ifsc, m.mobile, m.education, m.remarks,
      ...state.customColumns.map((c) => (m.customFields && m.customFields[c.id]) || '')
    ];
    html += `<tr>${row.map((val) => `<td>${esc(val)}</td>`).join('')}</tr>`;
  });
  html += '</tbody></table></body></html>';
  const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `village_data_${new Date().toISOString().slice(0, 10)}.xls`;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast('Excel (.xls) downloaded');
}

function exportToCSV() {
  const members = getFilteredMembers();
  if (members.length === 0) {
    showToast('No data to export', 'warning');
    return;
  }

  const headers = [
    'S.No', 'Family ID', 'Name (English)', 'Name (Telugu)', 'Gender', 'Relation',
    'DOB', 'Age', 'Caste', 'Subcaste', 'Rice Card', 'Aadhaar', 'JOB Card', 'Bank Account',
    'IFSC', 'Mobile', 'Education',
    ...state.customColumns.map((c) => c.nameEn),
    'Remarks'
  ];

  const rows = members.map((m, i) => [
    i + 1, m.familyId, m.nameEn, m.nameTe, m.gender || '', m.relation,
    m.dob, calculateAge(m.dob), m.caste || '', m.subcaste || '', m.riceCard, m.aadhaar, m.jobCard,
    m.bankAcc, m.ifsc, m.mobile, m.education,
    ...state.customColumns.map((c) => (m.customFields && m.customFields[c.id]) || ''),
    m.remarks
  ]);

  const csvContent = '\uFEFF' + [headers, ...rows]
    .map((r) => r.map((v) => `"${String(v || '').replace(/"/g, '""')}"`).join(','))
    .join('\n');

  downloadFile(csvContent, `village_data_${Date.now()}.csv`, 'text/csv;charset=utf-8;');
  showToast('CSV exported');
}

async function exportToJSON() {
  const backup = {
    version: 1,
    exportedAt: new Date().toISOString(),
    villages: state.villages,
    members: state.members,
    customColumns: state.customColumns
  };
  const encrypted = await encryptPayload(JSON.stringify(backup), state.adminPin);
  downloadFile(encrypted, `village_backup_${Date.now()}.vlr`, 'application/octet-stream');
  showToast('Encrypted Backup (.vlr) downloaded');
}

async function importFromJSON(e) {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.vlr')) {
    showToast('Only .vlr backup files are accepted!', 'error');
    e.target.value = '';
    return;
  }
  try {
    showLoadingPopup('Restoring backup...');
    const rawText = await file.text();
    const decryptedText = await decryptPayload(rawText, state.adminPin);
    const data = JSON.parse(decryptedText);
    if (!Array.isArray(data.villages) || !Array.isArray(data.members)) {
      throw new Error('Invalid .vlr backup format');
    }
    await Promise.all(data.villages.map((v) => dbHelper.put('villages', v)));
    await Promise.all(data.members.map((m) => dbHelper.put('members', m)));
    if (Array.isArray(data.customColumns)) {
      await Promise.all(data.customColumns.map((c) => dbHelper.put('customColumns', c)));
    }
    await loadAllData();
    hideLoadingPopup();
    closeModal('settingsModal');
    renderAll();
    showToast('Restore Successful! All data restored from .vlr backup', 'success');
  } catch (err) {
    hideLoadingPopup();
    showToast('Failed to restore .vlr: ' + (err.message || 'Wrong PIN or corrupted file'), 'error');
  } finally {
    hideLoadingPopup();
  }
  e.target.value = '';
}

function normalizeDob(rawDob) {
  if (!rawDob) return '';
  const cleaned = rawDob.trim().replace(/[/.]/g, '-');
  const parts = cleaned.split('-');
  if (parts.length !== 3) return '';
  return parts[0].length === 4 ? cleaned : `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
}

function parseRecordsFromText(text, instructions = '') {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];

  const relations = ['Head', 'Wife', 'Husband', 'Son', 'Daughter', 'Father', 'Mother', 'Other'];
  const defaultRel = relations.find((r) => new RegExp(`relation\\s*(is|:|=)\\s*${r}`, 'i').test(instructions)) || 'Head';

  // Deeply parse user instructions (skip rows, custom separator, column positions)
  const skipMatch = instructions.match(/skip\s+(?:first\s+)?(\d+)\s*(?:rows?|lines?)/i);
  const skipCount = skipMatch ? parseInt(skipMatch[1], 10) : 0;
  const ignoreWords = [];
  const ignoreMatch = instructions.match(/ignore\s+(?:lines?\s+(?:with|containing)\s+)?["']?([a-z0-9\s,]+)["']?/i);
  if (ignoreMatch && !/header/i.test(ignoreMatch[1])) {
    ignoreMatch[1].split(',').forEach((w) => {
      if (w.trim()) ignoreWords.push(w.trim().toLowerCase());
    });
  }

  const filteredLines = lines.slice(skipCount).filter((l) =>
    !ignoreWords.some((w) => l.toLowerCase().includes(w))
  );

  // Check if user specified explicit column positions in instructions (e.g. "col 1 is name, col 2 is mobile")
  const colPosMap = {};
  const posRegex = /(?:col(?:umn)?\s*(\d+)|first|second|third|fourth|fifth|sixth)\s*(?:is|=|:)?\s*(name|telugu|relation|dob|birth|rice|aadhaar|job|bank|ifsc|mobile|phone|education|remarks)/gi;
  let mPos;
  const wordToNum = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 };
  while ((mPos = posRegex.exec(instructions)) !== null) {
    const colNum = mPos[1] ? parseInt(mPos[1], 10) : wordToNum[mPos[0].split(/\s+/)[0].toLowerCase()];
    const field = mPos[2].toLowerCase();
    if (colNum >= 1) colPosMap[field] = colNum - 1;
  }

  // 1. Check if first few lines contain a structured table header
  const headerIdx = lines.findIndex((l) =>
    /name/i.test(l) && (/aadhaar|mobile|dob|rice|relation|bank|ifsc/i.test(l))
  );

  if (headerIdx !== -1 && (lines[headerIdx].includes(',') || lines[headerIdx].includes('\t') || /\s{2,}/.test(lines[headerIdx]))) {
    const sep = lines[headerIdx].includes(',') ? ',' : (lines[headerIdx].includes('\t') ? '\t' : /\s{2,}/);
    const headers = lines[headerIdx].split(sep).map((h) => h.replace(/^"|"$/g, '').trim().toLowerCase());

    const findCol = (patterns, posKey) => {
      if (colPosMap[posKey] !== undefined) return colPosMap[posKey];
      return headers.findIndex((h) => patterns.some((p) => p.test(h)));
    };
    const idxMap = {
      nameEn: findCol([/^name$/, /name.*en/, /candidate/, /member/], 'name'),
      nameTe: findCol([/telugu/, /పేరు/, /name.*te/], 'telugu'),
      relation: findCol([/rel/], 'relation'),
      dob: findCol([/dob/, /birth/], 'dob'),
      riceCard: findCol([/rice/, /ration/], 'rice'),
      aadhaar: findCol([/aadhaar/, /uid/], 'aadhaar'),
      jobCard: findCol([/job/, /mgnregs/], 'job'),
      bankAcc: findCol([/bank/, /account/, /acc/], 'bank'),
      ifsc: findCol([/ifsc/], 'ifsc'),
      mobile: findCol([/mobile/, /phone/, /contact/], 'mobile'),
      education: findCol([/edu/, /qual/], 'education'),
      remarks: findCol([/remark/, /note/], 'remarks')
    };

    const records = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const cols = lines[i].split(sep).map((c) => c.replace(/^"|"$/g, '').trim());
      if (cols.length < 2) continue;

      const getVal = (idx) => (idx >= 0 && cols[idx] ? cols[idx] : '');
      const rawLine = lines[i];

      const aadhaar = getVal(idxMap.aadhaar).replace(/\D/g, '') || (rawLine.match(/\b\d{12}\b/) || [''])[0];
      const mobile = getVal(idxMap.mobile).replace(/\D/g, '') || (rawLine.match(/\b[6-9]\d{9}\b/) || [''])[0];
      const ifsc = (getVal(idxMap.ifsc) || (rawLine.match(/\b[A-Z]{4}0[A-Z0-9]{6}\b/i) || [''])[0]).toUpperCase();
      const dobRaw = getVal(idxMap.dob) || (rawLine.match(/\b(\d{2}[-/]\d{2}[-/]\d{4}|\d{4}[-/]\d{2}[-/]\d{2})\b/) || [''])[0];
      const relRaw = getVal(idxMap.relation);
      const relation = relations.find((r) => new RegExp(`^${r}$`, 'i').test(relRaw)) ||
        relations.find((r) => new RegExp(`\\b${r}\\b`, 'i').test(rawLine)) || 'Head';

      const cleanNameCandidate = (str) => str.replace(/^\d+[\s.):-]*/, '').trim();
      const rawNameCol = cleanNameCandidate(getVal(idxMap.nameEn));
      const nameEn = (rawNameCol && !/^(head|wife|husband|son|daughter|father|mother|other)$/i.test(rawNameCol))
        ? rawNameCol
        : (cols.map(cleanNameCandidate).find((c) => /^[A-Za-z][A-Za-z\s.'-]{2,45}$/.test(c) && !relations.some((r) => r.toLowerCase() === c.toLowerCase()) && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(c)) || `Member ${records.length + 1}`);

      records.push({
        nameEn,
        nameTe: getVal(idxMap.nameTe),
        relation,
        dob: normalizeDob(dobRaw),
        riceCard: getVal(idxMap.riceCard),
        aadhaar,
        jobCard: getVal(idxMap.jobCard),
        bankAcc: getVal(idxMap.bankAcc),
        ifsc,
        mobile,
        education: getVal(idxMap.education),
        remarks: getVal(idxMap.remarks)
      });
    }
    if (records.length > 0) return records;
  }

  // 2. Fallback: Deep Key-Value & Unstructured Line Parser (PDF/DOC/Text)
  const records = [];
  let current = {};
  const flushCurrent = () => {
    if (current.nameEn || current.aadhaar || current.mobile) {
      if (!current.nameEn) current.nameEn = `Member ${records.length + 1}`;
      if (!current.relation) current.relation = 'Head';
      records.push(current);
      current = {};
    }
  };

  lines.forEach((line) => {
    const kv = line.match(/^([A-Za-z\s/().]+)[:\-]\s*(.+)$/);
    if (kv) {
      const key = kv[1].toLowerCase();
      const val = kv[2].trim();
      if (/name/.test(key) && !/telugu/.test(key)) {
        if (current.nameEn) flushCurrent();
        current.nameEn = val;
      } else if (/telugu|పేరు/.test(key)) current.nameTe = val;
      else if (/rel/.test(key)) current.relation = relations.find((r) => new RegExp(r, 'i').test(val)) || 'Other';
      else if (/dob|birth/.test(key)) current.dob = normalizeDob(val);
      else if (/rice|ration/.test(key)) current.riceCard = val;
      else if (/aadhaar|uid/.test(key)) current.aadhaar = val.replace(/\D/g, '');
      else if (/job|mgnregs/.test(key)) current.jobCard = val;
      else if (/bank|acc/.test(key)) current.bankAcc = val;
      else if (/ifsc/.test(key)) current.ifsc = val.toUpperCase();
      else if (/mobile|phone/.test(key)) current.mobile = val.replace(/\D/g, '');
      else if (/edu/.test(key)) current.education = val;
      else if (/remark|note/.test(key)) current.remarks = val;
    } else {
      const aadhaarMatch = line.match(/\b\d{12}\b/);
      const mobileMatch = line.match(/\b[6-9]\d{9}\b/);
      const ifscMatch = line.match(/\b[A-Z]{4}0[A-Z0-9]{6}\b/i);
      const dobMatch = line.match(/\b(\d{2}[-/]\d{2}[-/]\d{4}|\d{4}[-/]\d{2}[-/]\d{2})\b/);
      const riceMatch = line.match(/\b[A-Z]{2,4}\d{6,12}\b/i);
      const foundRel = relations.find((r) => new RegExp(`\\b${r}\\b`, 'i').test(line));

      if (aadhaarMatch || mobileMatch || ifscMatch || dobMatch) {
        const cleanParts = line.split(/\s{2,}|\t|,/).map((p) => p.replace(/^\d+[\s.):-]*/, '').trim());
        const detectedName = cleanParts.find((c) =>
          /^[A-Za-z][A-Za-z\s.'-]{2,45}$/.test(c) &&
          !relations.some((r) => r.toLowerCase() === c.toLowerCase()) &&
          !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(c) &&
          !/^[A-Z]{2,4}\d{6,12}$/i.test(c)
        ) || `Member ${records.length + 1}`;
        const detectedTe = (line.match(/[\u0C00-\u0C7F][\u0C00-\u0C7F\s]{1,40}/) || [''])[0].trim();

        records.push({
          nameEn: detectedName,
          nameTe: detectedTe,
          relation: foundRel || defaultRel,
          dob: dobMatch ? normalizeDob(dobMatch[1]) : '',
          aadhaar: aadhaarMatch ? aadhaarMatch[0] : '',
          mobile: mobileMatch ? mobileMatch[0] : '',
          ifsc: ifscMatch ? ifscMatch[0].toUpperCase() : '',
          riceCard: riceMatch ? riceMatch[0].toUpperCase() : ''
        });
      }
    }
  });
  flushCurrent();

  return records;
}

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
