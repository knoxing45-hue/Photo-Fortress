/* ============================================================================
   CLOUD VAULT GALLERY — MULTI-DRIVE FAILOVER ENGINE & UI CONTROLLER
   ============================================================================ */

(() => {
  'use strict';

  const STORAGE_KEYS = {
    THEME: 'cv_theme',
    FB_CONFIG: 'cv_firebase_config',
    SESSION_ROLE: 'cv_session_role',
    SESSION_HASH: 'cv_session_hash'
  };

  // Auto-failover threshold: switch to next Gmail node when free space < 200 MB
  const AUTO_FAILOVER_BUFFER_BYTES = 200 * 1024 * 1024;

  // Default initial passwords (SHA-256 hashed automatically on first boot)
  const DEFAULT_FRIEND_PASS = 'friends123';
  const DEFAULT_ADMIN_PASS = 'admin1234';

  let db = null;
  let state = {
    role: null, // 'friend' | 'admin'
    selectedLoginRole: 'friend',
    settings: {
      title: 'Private Cloud Vault',
      friendHash: '',
      adminHash: '',
      usingDefaults: true
    },
    nodes: {},   // { nodeId: { label, scriptUrl, email, limitBytes, usedBytes, freeBytes, status, order } }
    photos: {},  // { photoId: { fileId, fileName, fileSize, mimeType, album, caption, nodeId, nodeLabel, createdAt } }
    activeAlbum: 'ALL',
    searchQuery: '',
    filteredPhotoList: [],
    lightboxIndex: 0
  };

  // ==========================================================================
  // 1. CINEMATIC 60FPS STARFIELD PARTICLE ENGINE (DARK THEME)
  // ==========================================================================
  function initStarfield() {
    const canvas = document.getElementById('starfieldCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);

    const starCount = Math.min(140, Math.floor((width * height) / 11000));
    const stars = Array.from({ length: starCount }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 1.5 + 0.3,
      vx: (Math.random() - 0.5) * 0.14,
      vy: -Math.random() * 0.18 - 0.04,
      alpha: Math.random() * 0.7 + 0.2,
      twinkle: Math.random() * 0.02 + 0.005
    }));

    window.addEventListener('resize', () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    });

    function animate() {
      if (document.documentElement.getAttribute('data-theme') === 'dark') {
        ctx.clearRect(0, 0, width, height);
        for (const s of stars) {
          s.x += s.vx;
          s.y += s.vy;
          s.alpha += s.twinkle;
          if (s.alpha > 0.95 || s.alpha < 0.15) s.twinkle *= -1;
          if (s.y < 0) s.y = height;
          if (s.x < 0) s.x = width;
          if (s.x > width) s.x = 0;

          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(186, 230, 253, ${s.alpha.toFixed(2)})`;
          ctx.fill();
        }
      }
      requestAnimationFrame(animate);
    }
    animate();
  }

  // ==========================================================================
  // 2. THEME CONTROLLER (DARK / LIGHT)
  // ==========================================================================
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
    const meta = document.getElementById('metaThemeColor');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#040508' : '#eef4fb');
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.THEME) || 'dark';
    applyTheme(saved);
    const toggle = () => {
      const current = document.documentElement.getAttribute('data-theme');
      applyTheme(current === 'dark' ? 'light' : 'dark');
    };
    document.getElementById('themeToggleBtn')?.addEventListener('click', toggle);
    document.getElementById('lockThemeToggle')?.addEventListener('click', toggle);
  }

  // ==========================================================================
  // 3. UTILITIES (TOASTS, SHA-256 HASHING, BYTES FORMATTER, DRIVE URLS)
  // ==========================================================================
  function showToast(msg, duration = 3200) {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, duration);
  }

  async function sha256(text) {
    const enc = new TextEncoder().encode(text);
    const buf = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 2 : 0)} ${units[i]}`;
  }

  function getThumbUrl(fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w800`;
  }

  function getFullViewUrl(fileId) {
    return `https://lh3.googleusercontent.com/d/${fileId}=s0`;
  }

  function getFallbackViewUrl(fileId) {
    return `https://drive.google.com/thumbnail?id=${fileId}&sz=w2400`;
  }

  function getOriginalDownloadUrl(fileId) {
    return `https://drive.google.com/uc?export=download&id=${fileId}`;
  }

  // ==========================================================================
  // 4. FIREBASE INITIALIZATION & FIRST-TIME SETUP
  // ==========================================================================
  function getActiveFirebaseConfig() {
    if (window.VAULT_FIREBASE_CONFIG && window.VAULT_FIREBASE_CONFIG.databaseURL) {
      return window.VAULT_FIREBASE_CONFIG;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.FB_CONFIG) || 'null');
      if (saved && saved.databaseURL) return saved;
    } catch (_) {}
    return null;
  }

  function parseFirebaseInput(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // Direct URL pasted
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return { databaseURL: trimmed.replace(/\/$/, '') };
    }

    // Extract key-value pairs from JS object snippet or JSON
    const extract = (key) => {
      const regex = new RegExp(`["']?${key}["']?\s*:\s*["']([^"']+)["']`);
      const match = trimmed.match(regex);
      return match ? match[1].trim() : '';
    };

    const databaseURL = extract('databaseURL');
    if (!databaseURL) return null;

    return {
      apiKey: extract('apiKey'),
      authDomain: extract('authDomain'),
      databaseURL: databaseURL.replace(/\/$/, ''),
      projectId: extract('projectId'),
      storageBucket: extract('storageBucket'),
      messagingSenderId: extract('messagingSenderId'),
      appId: extract('appId')
    };
  }

  function bindSetupEvents() {
    document.querySelectorAll('[data-setup-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-setup-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const tab = btn.getAttribute('data-setup-tab');
        document.getElementById('setupTabJson').classList.toggle('hidden', tab !== 'json');
        document.getElementById('setupTabFields').classList.toggle('hidden', tab !== 'fields');
      });
    });

    document.getElementById('saveFirebaseSetupBtn').addEventListener('click', () => {
      const isJsonTab = !document.getElementById('setupTabJson').classList.contains('hidden');
      let cfg = null;

      if (isJsonTab) {
        cfg = parseFirebaseInput(document.getElementById('firebaseSnippetInput').value);
      } else {
        const dbUrl = document.getElementById('cfgDatabaseUrl').value.trim();
        if (dbUrl) {
          cfg = {
            databaseURL: dbUrl.replace(/\/$/, ''),
            apiKey: document.getElementById('cfgApiKey').value.trim(),
            projectId: document.getElementById('cfgProjectId').value.trim()
          };
        }
      }

      if (!cfg || !cfg.databaseURL) {
        showToast('Please enter a valid Firebase databaseURL.');
        return;
      }

      localStorage.setItem(STORAGE_KEYS.FB_CONFIG, JSON.stringify(cfg));
      location.reload();
    });

    document.getElementById('resetDbConfigBtn').addEventListener('click', () => {
      localStorage.removeItem(STORAGE_KEYS.FB_CONFIG);
      sessionStorage.clear();
      location.reload();
    });
  }

  async function bootFirebase(cfg) {
    try {
      if (!firebase.apps.length) {
        firebase.initializeApp(cfg);
      }
      db = firebase.database();

      // Ensure initial settings & hashed passwords exist on first run
      const settingsSnap = await db.ref('vault/settings').once('value');
      const existing = settingsSnap.val();

      if (!existing || !existing.friendHash || !existing.adminHash) {
        const defaultFriendHash = await sha256(DEFAULT_FRIEND_PASS);
        const defaultAdminHash = await sha256(DEFAULT_ADMIN_PASS);
        const initSettings = {
          title: 'Private Cloud Vault',
          friendHash: existing?.friendHash || defaultFriendHash,
          adminHash: existing?.adminHash || defaultAdminHash,
          usingDefaults: true
        };
        await db.ref('vault/settings').set(initSettings);
        state.settings = initSettings;
      } else {
        state.settings = existing;
      }

      updateTitleUI();
      checkSavedSession();
    } catch (err) {
      console.error(err);
      showToast('Firebase connection failed. Check your databaseURL & rules.');
      document.getElementById('setupScreen').classList.remove('hidden');
    }
  }

  // ==========================================================================
  // 5. AUTHENTICATION & LOCK SCREEN
  // ==========================================================================
  function updateTitleUI() {
    const title = state.settings.title || 'Private Cloud Vault';
    document.getElementById('vaultTitleDisplay').textContent = title;
    document.getElementById('headerVaultName').textContent = title;
    document.getElementById('settingVaultTitle').value = title;
  }

  function checkSavedSession() {
    const savedRole = sessionStorage.getItem(STORAGE_KEYS.SESSION_ROLE);
    const savedHash = sessionStorage.getItem(STORAGE_KEYS.SESSION_HASH);

    if (savedRole === 'admin' && savedHash === state.settings.adminHash) {
      enterVault('admin');
      return;
    }
    if (savedRole === 'friend' && savedHash === state.settings.friendHash) {
      enterVault('friend');
      return;
    }

    document.getElementById('lockScreen').classList.remove('hidden');
  }

  function bindLockEvents() {
    document.querySelectorAll('.role-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.role-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.selectedLoginRole = btn.getAttribute('data-role');
        const input = document.getElementById('vaultPasswordInput');
        input.placeholder =
          state.selectedLoginRole === 'admin'
            ? 'Enter admin password...'
            : 'Enter friend access password...';
        document.getElementById('lockErrorMsg').classList.add('hidden');
      });
    });

    document.getElementById('togglePasswordVis').addEventListener('click', () => {
      const inp = document.getElementById('vaultPasswordInput');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    document.getElementById('unlockForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawPass = document.getElementById('vaultPasswordInput').value;
      const errBox = document.getElementById('lockErrorMsg');
      errBox.classList.add('hidden');

      const hash = await sha256(rawPass);
      const role = state.selectedLoginRole;

      if (role === 'admin' && hash === state.settings.adminHash) {
        sessionStorage.setItem(STORAGE_KEYS.SESSION_ROLE, 'admin');
        sessionStorage.setItem(STORAGE_KEYS.SESSION_HASH, hash);
        enterVault('admin');
      } else if (role === 'friend' && hash === state.settings.friendHash) {
        sessionStorage.setItem(STORAGE_KEYS.SESSION_ROLE, 'friend');
        sessionStorage.setItem(STORAGE_KEYS.SESSION_HASH, hash);
        enterVault('friend');
      } else {
        errBox.textContent =
          role === 'admin'
            ? 'Incorrect Admin Password.'
            : 'Incorrect Password. Ask the vault owner for the access code.';
        errBox.classList.remove('hidden');
      }
    });

    document.getElementById('lockVaultBtn').addEventListener('click', () => {
      sessionStorage.removeItem(STORAGE_KEYS.SESSION_ROLE);
      sessionStorage.removeItem(STORAGE_KEYS.SESSION_HASH);
      location.reload();
    });
  }

  function enterVault(role) {
    state.role = role;
    document.getElementById('lockScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');

    const isAdmin = role === 'admin';
    document.getElementById('adminToggleBtn').classList.toggle('hidden', !isAdmin);
    document.getElementById('quickUploadHeaderBtn').classList.toggle('hidden', !isAdmin);
    document.getElementById('lbDeleteBtn').classList.toggle('hidden', !isAdmin);
    document.getElementById('lbNodeTag').classList.toggle('hidden', !isAdmin);

    const fab = document.getElementById('mobileFabUpload');
    if (isAdmin) fab.classList.add('is-admin');

    if (isAdmin && state.settings.usingDefaults) {
      document.getElementById('defaultPassBanner').classList.remove('hidden');
    }

    startRealtimeListeners();
  }

  // ==========================================================================
  // 6. REALTIME FIREBASE LISTENERS (PHOTOS, NODES, SETTINGS)
  // ==========================================================================
  function startRealtimeListeners() {
    db.ref('vault/settings').on('value', (snap) => {
      if (snap.val()) {
        state.settings = snap.val();
        updateTitleUI();
        if (state.role === 'admin') {
          document
            .getElementById('defaultPassBanner')
            .classList.toggle('hidden', !state.settings.usingDefaults);
        }
      }
    });

    db.ref('vault/photos').on('value', (snap) => {
      state.photos = snap.val() || {};
      renderAlbumPills();
      renderGallery();
    });

    if (state.role === 'admin') {
      db.ref('vault/nodes').on('value', (snap) => {
        state.nodes = snap.val() || {};
        renderNodes();
      });
    }
  }

  // ==========================================================================
  // 7. MULTI-DRIVE STORAGE NODES & AUTO-FAILOVER ENGINE
  // ==========================================================================
  function getSortedNodes() {
    return Object.entries(state.nodes)
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  function getNextAvailableNode() {
    const sorted = getSortedNodes();
    for (const node of sorted) {
      const free = Number(node.freeBytes || 0);
      if (node.status !== 'FULL' && free >= AUTO_FAILOVER_BUFFER_BYTES) {
        return node;
      }
    }
    return null;
  }

  function renderNodes() {
    const sorted = getSortedNodes();
    document.getElementById('nodeCountBadge').textContent = sorted.length;

    let totalLimit = 0;
    let totalUsed = 0;

    sorted.forEach((n) => {
      totalLimit += Number(n.limitBytes || 0);
      totalUsed += Number(n.usedBytes || 0);
    });

    const pct = totalLimit > 0 ? Math.min(100, (totalUsed / totalLimit) * 100) : 0;
    document.getElementById('poolStorageText').textContent = `${formatBytes(totalUsed)} / ${formatBytes(totalLimit)} Used`;
    document.getElementById('poolProgressFill').style.width = `${pct.toFixed(1)}%`;

    const activeNode = getNextAvailableNode();
    document.getElementById('activeNodeIndicator').textContent = activeNode
      ? `Active Upload Target: ${activeNode.label} (${formatBytes(activeNode.freeBytes)} free)`
      : 'Active Upload Target: None available (Add or sync a Gmail node)';

    const container = document.getElementById('nodesListContainer');
    container.innerHTML = '';

    if (sorted.length === 0) {
      container.innerHTML = `<p class="subtitle-sm">No Gmail storage nodes connected yet. Add your first 15 GB Gmail Web App URL above.</p>`;
      return;
    }

    sorted.forEach((node, idx) => {
      const limit = Number(node.limitBytes || 16106127360);
      const used = Number(node.usedBytes || 0);
      const free = Number(node.freeBytes || 0);
      const isFull = node.status === 'FULL' || free < AUTO_FAILOVER_BUFFER_BYTES;
      const usedPct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;

      const card = document.createElement('div');
      card.className = 'node-card';
      card.innerHTML = `
        <div class="node-card-top">
          <div>
            <strong>#${idx + 1} ${escapeHtml(node.label)}</strong>
            <div class="node-email">${escapeHtml(node.email || 'Connected Google Drive Node')}</div>
          </div>
          <span class="node-badge ${isFull ? 'badge-full' : 'badge-active'}">
            ${isFull ? 'FULL' : 'ACTIVE'}
          </span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width: ${usedPct.toFixed(1)}%"></div>
        </div>
        <div class="pool-sub">
          <span>Used: ${formatBytes(used)}</span>
          <span>Free: ${formatBytes(free)}</span>
        </div>
        <div class="node-actions">
          <button type="button" class="btn btn-sm btn-outline" data-sync-node="${node.id}">🔄 Sync Quota</button>
          <button type="button" class="btn btn-sm btn-outline" data-del-node="${node.id}">Remove</button>
        </div>
      `;
      container.appendChild(card);
    });

    container.querySelectorAll('[data-sync-node]').forEach((btn) => {
      btn.addEventListener('click', () => syncSingleNode(btn.getAttribute('data-sync-node')));
    });

    container.querySelectorAll('[data-del-node]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-node');
        if (confirm('Remove this Gmail node from the rotation? Existing photos stay safe on Google Drive.')) {
          await db.ref(`vault/nodes/${id}`).remove();
          showToast('Storage node removed.');
        }
      });
    });
  }

  async function queryNodeQuota(scriptUrl) {
    const res = await fetch(scriptUrl, { method: 'GET' });
    const data = await res.json();
    if (data.status !== 'ok') {
      throw new Error(data.message || 'Node verification failed');
    }
    return data;
  }

  async function syncSingleNode(nodeId) {
    const node = state.nodes[nodeId];
    if (!node) return;
    showToast(`Checking quota on ${node.label}...`);
    try {
      const info = await queryNodeQuota(node.scriptUrl);
      const isFull = Number(info.storageFree) < AUTO_FAILOVER_BUFFER_BYTES;
      await db.ref(`vault/nodes/${nodeId}`).update({
        limitBytes: info.storageLimit,
        usedBytes: info.storageUsed,
        freeBytes: info.storageFree,
        email: info.email || node.email || '',
        status: isFull ? 'FULL' : 'ACTIVE'
      });
      showToast(`${node.label}: ${formatBytes(info.storageFree)} free.`);
    } catch (err) {
      showToast(`Sync error: ${err.message}`);
    }
  }

  // ==========================================================================
  // 8. ORIGINAL-QUALITY UPLOAD QUEUE WITH AUTOMATIC NODE FAILOVER
  // ==========================================================================
  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result || '';
        const base64 = result.split(',')[1];
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function handleFileUploadBatch(fileList) {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (!files.length) {
      showToast('Please select image files.');
      return;
    }

    const firstNode = getNextAvailableNode();
    if (!firstNode) {
      showToast('No active Gmail storage node with free space! Add one in Gmail Nodes tab.');
      switchAdminTab('nodes');
      return;
    }

    const queueWrap = document.getElementById('uploadQueueWrap');
    const queueList = document.getElementById('uploadQueueList');
    const summaryText = document.getElementById('queueSummaryText');
    queueWrap.classList.remove('hidden');

    const album = document.getElementById('uploadAlbumInput').value.trim() || 'General';
    const caption = document.getElementById('uploadCaptionInput').value.trim();

    let completed = 0;
    summaryText.textContent = `Uploading 0 / ${files.length} original files...`;

    for (const file of files) {
      const row = document.createElement('div');
      row.className = 'queue-item';
      row.innerHTML = `
        <span class="queue-item-name">${escapeHtml(file.name)} (${formatBytes(file.size)})</span>
        <span class="queue-status-run">Uploading...</span>
      `;
      queueList.prepend(row);
      const statusSpan = row.querySelector('span:last-child');

      let uploaded = false;
      let attempts = 0;

      while (!uploaded && attempts < 15) {
        attempts++;
        const targetNode = getNextAvailableNode();
        if (!targetNode) {
          statusSpan.className = 'queue-status-err';
          statusSpan.textContent = 'All Gmail nodes full!';
          break;
        }

        statusSpan.textContent = `→ ${targetNode.label}...`;

        try {
          const base64 = await fileToBase64(file);
          // text/plain avoids CORS preflight OPTIONS on Google Apps Script
          const response = await fetch(targetNode.scriptUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
              action: 'upload',
              fileName: file.name,
              mimeType: file.type || 'image/jpeg',
              base64: base64
            })
          });

          const result = await response.json();

          if (result.status === 'quota_full') {
            // Mark this Gmail node FULL and immediately retry on next Gmail node
            await db.ref(`vault/nodes/${targetNode.id}`).update({
              status: 'FULL',
              freeBytes: result.storageFree || 0,
              usedBytes: result.storageUsed || targetNode.usedBytes
            });
            showToast(`${targetNode.label} reached limit. Switching to next Gmail node...`);
            continue;
          }

          if (result.status !== 'ok') {
            throw new Error(result.message || 'Upload failed');
          }

          // Update Gmail node live quota stats
          const nodeNowFull = Number(result.storageFree) < AUTO_FAILOVER_BUFFER_BYTES;
          await db.ref(`vault/nodes/${targetNode.id}`).update({
            limitBytes: result.storageLimit,
            usedBytes: result.storageUsed,
            freeBytes: result.storageFree,
            email: result.email || targetNode.email || '',
            status: nodeNowFull ? 'FULL' : 'ACTIVE'
          });

          // Save photo metadata in Firebase Realtime Database
          await db.ref('vault/photos').push({
            fileId: result.fileId,
            fileName: result.fileName || file.name,
            fileSize: result.fileSize || file.size,
            mimeType: file.type || 'image/jpeg',
            album: album,
            caption: caption,
            nodeId: targetNode.id,
            nodeLabel: targetNode.label,
            createdAt: Date.now()
          });

          uploaded = true;
          completed++;
          statusSpan.className = 'queue-status-ok';
          statusSpan.textContent = `✓ Saved (${targetNode.label})`;
          summaryText.textContent = `Uploaded ${completed} / ${files.length} original files`;
        } catch (err) {
          statusSpan.className = 'queue-status-err';
          statusSpan.textContent = `Failed: ${err.message}`;
          break;
        }
      }
    }

    if (completed > 0) {
      showToast(`${completed} original-quality photo(s) saved to cloud!`);
    }
  }

  // ==========================================================================
  // 9. ADMIN PANEL CONTROLS
  // ==========================================================================
  function switchAdminTab(tabName) {
    document.querySelectorAll('.admin-tab').forEach((t) => {
      t.classList.toggle('active', t.getAttribute('data-admin-tab') === tabName);
    });
    document.getElementById('adminTabUpload').classList.toggle('hidden', tabName !== 'upload');
    document.getElementById('adminTabNodes').classList.toggle('hidden', tabName !== 'nodes');
    document.getElementById('adminTabSecurity').classList.toggle('hidden', tabName !== 'security');
  }

  function bindAdminEvents() {
    const panel = document.getElementById('adminPanel');
    const openAdmin = (tab = 'upload') => {
      panel.classList.remove('hidden');
      switchAdminTab(tab);
      panel.scrollIntoView({ behavior: 'smooth' });
    };

    document.getElementById('adminToggleBtn').addEventListener('click', () => {
      panel.classList.toggle('hidden');
    });
    document.getElementById('quickUploadHeaderBtn').addEventListener('click', () => openAdmin('upload'));
    document.getElementById('mobileFabUpload').addEventListener('click', () => openAdmin('upload'));
    document.getElementById('openSecurityFromBanner').addEventListener('click', () => openAdmin('security'));
    document.getElementById('closeAdminBtn').addEventListener('click', () => panel.classList.add('hidden'));

    document.querySelectorAll('.admin-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchAdminTab(tab.getAttribute('data-admin-tab')));
    });

    // Dropzone & File Input
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileDropInput');

    fileInput.addEventListener('change', (e) => {
      if (e.target.files?.length) {
        handleFileUploadBatch(e.target.files);
        fileInput.value = '';
      }
    });

    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      if (e.dataTransfer?.files?.length) {
        handleFileUploadBatch(e.dataTransfer.files);
      }
    });

    document.getElementById('clearCompletedBtn').addEventListener('click', () => {
      document.getElementById('uploadQueueList').innerHTML = '';
      document.getElementById('uploadQueueWrap').classList.add('hidden');
    });

    // Add Gmail Node
    document.getElementById('addNodeBtn').addEventListener('click', async () => {
      const labelInput = document.getElementById('newNodeLabel');
      const urlInput = document.getElementById('newNodeUrl');
      const btn = document.getElementById('addNodeBtn');

      const scriptUrl = urlInput.value.trim();
      const label = labelInput.value.trim() || `Gmail Node #${Object.keys(state.nodes).length + 1}`;

      if (!scriptUrl.startsWith('https://script.google.com/')) {
        showToast('Please paste a valid Google Apps Script Web App URL.');
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Verifying...';

      try {
        const info = await queryNodeQuota(scriptUrl);
        const isFull = Number(info.storageFree) < AUTO_FAILOVER_BUFFER_BYTES;
        await db.ref('vault/nodes').push({
          label,
          scriptUrl,
          email: info.email || '',
          limitBytes: info.storageLimit,
          usedBytes: info.storageUsed,
          freeBytes: info.storageFree,
          status: isFull ? 'FULL' : 'ACTIVE',
          order: Date.now()
        });
        labelInput.value = '';
        urlInput.value = '';
        showToast(`Connected ${label} (${formatBytes(info.storageFree)} free)!`);
      } catch (err) {
        showToast(`Could not connect node: ${err.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Verify & Add Node';
      }
    });

    document.getElementById('syncAllNodesBtn').addEventListener('click', async () => {
      const ids = Object.keys(state.nodes);
      for (const id of ids) {
        await syncSingleNode(id);
      }
    });

    // Settings & Password Updates
    document.getElementById('saveTitleBtn').addEventListener('click', async () => {
      const title = document.getElementById('settingVaultTitle').value.trim();
      if (!title) return;
      await db.ref('vault/settings/title').set(title);
      showToast('Gallery title updated!');
    });

    document.getElementById('saveFriendPassBtn').addEventListener('click', async () => {
      const pass = document.getElementById('newFriendPassword').value.trim();
      if (pass.length < 4) {
        showToast('Friend password must be at least 4 characters.');
        return;
      }
      const hash = await sha256(pass);
      await db.ref('vault/settings').update({
        friendHash: hash,
        usingDefaults: false
      });
      document.getElementById('newFriendPassword').value = '';
      showToast('Friend access password updated!');
    });

    document.getElementById('saveAdminPassBtn').addEventListener('click', async () => {
      const pass = document.getElementById('newAdminPassword').value.trim();
      if (pass.length < 6) {
        showToast('Admin password must be at least 6 characters.');
        return;
      }
      const hash = await sha256(pass);
      await db.ref('vault/settings').update({
        adminHash: hash,
        usingDefaults: false
      });
      sessionStorage.setItem(STORAGE_KEYS.SESSION_HASH, hash);
      document.getElementById('newAdminPassword').value = '';
      showToast('Admin master password updated!');
    });
  }

  // ==========================================================================
  // 10. GALLERY RENDERING, ALBUM FILTERS & SEARCH
  // ==========================================================================
  function getAllPhotosSorted() {
    return Object.entries(state.photos)
      .map(([id, data]) => ({ id, ...data }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function renderAlbumPills() {
    const photos = getAllPhotosSorted();
    const albums = new Set(['ALL']);
    photos.forEach((p) => {
      if (p.album) albums.add(p.album);
    });

    const container = document.getElementById('albumPills');
    container.innerHTML = '';

    albums.forEach((album) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill ${state.activeAlbum === album ? 'active' : ''}`;
      btn.textContent = album === 'ALL' ? `All Photos (${photos.length})` : album;
      btn.addEventListener('click', () => {
        state.activeAlbum = album;
        renderAlbumPills();
        renderGallery();
      });
      container.appendChild(btn);
    });
  }

  function renderGallery() {
    const all = getAllPhotosSorted();
    const q = state.searchQuery.toLowerCase();

    const filtered = all.filter((p) => {
      const matchAlbum = state.activeAlbum === 'ALL' || p.album === state.activeAlbum;
      const matchSearch =
        !q ||
        (p.caption && p.caption.toLowerCase().includes(q)) ||
        (p.fileName && p.fileName.toLowerCase().includes(q)) ||
        (p.album && p.album.toLowerCase().includes(q));
      return matchAlbum && matchSearch;
    });

    state.filteredPhotoList = filtered;
    document.getElementById('headerStats').textContent = `${all.length} Photo${all.length === 1 ? '' : 's'} • Original Quality`;

    const grid = document.getElementById('galleryGrid');
    const empty = document.getElementById('emptyGalleryState');
    grid.innerHTML = '';

    if (filtered.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    filtered.forEach((photo, idx) => {
      const card = document.createElement('article');
      card.className = 'photo-card';
      const thumbUrl = getThumbUrl(photo.fileId);
      const dlUrl = getOriginalDownloadUrl(photo.fileId);

      card.innerHTML = `
        <img src="${thumbUrl}" alt="${escapeHtml(photo.caption || photo.fileName)}" loading="lazy" />
        <div class="photo-overlay">
          <span class="photo-card-caption">${escapeHtml(photo.caption || photo.fileName)}</span>
          <a href="${dlUrl}" class="photo-card-dl" title="Download Original Quality" target="_blank" rel="noopener">⬇</a>
        </div>
      `;

      // Prevent card lightbox open when tapping direct download icon
      card.querySelector('.photo-card-dl').addEventListener('click', (e) => {
        e.stopPropagation();
        showToast('Downloading untouched original file...');
      });

      card.addEventListener('click', () => openLightbox(idx));
      grid.appendChild(card);
    });
  }

  // ==========================================================================
  // 11. FULL-SCREEN ORIGINAL-QUALITY LIGHTBOX (WITH TOUCH SWIPE & ZOOM)
  // ==========================================================================
  function openLightbox(index) {
    if (!state.filteredPhotoList.length) return;
    state.lightboxIndex = index;
    document.getElementById('lightboxModal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderLightboxPhoto();
  }

  function closeLightbox() {
    document.getElementById('lightboxModal').classList.add('hidden');
    document.body.style.overflow = '';
    const img = document.getElementById('lbImage');
    img.classList.remove('zoomed');
    document.getElementById('lbZoomBtn').textContent = '🔍 1x';
  }

  function renderLightboxPhoto() {
    const list = state.filteredPhotoList;
    if (!list.length) {
      closeLightbox();
      return;
    }
    if (state.lightboxIndex < 0) state.lightboxIndex = list.length - 1;
    if (state.lightboxIndex >= list.length) state.lightboxIndex = 0;

    const photo = list[state.lightboxIndex];
    const img = document.getElementById('lbImage');
    const spinner = document.getElementById('lbSpinner');

    img.classList.remove('zoomed');
    document.getElementById('lbZoomBtn').textContent = '🔍 1x';
    spinner.classList.remove('hidden');
    img.style.opacity = '0.35';

    img.onload = () => {
      spinner.classList.add('hidden');
      img.style.opacity = '1';
    };
    img.onerror = () => {
      // Fallback to Drive high-res thumbnail endpoint if lh3 fails
      if (!img.dataset.triedFallback) {
        img.dataset.triedFallback = '1';
        img.src = getFallbackViewUrl(photo.fileId);
      } else {
        spinner.classList.add('hidden');
        img.style.opacity = '1';
      }
    };

    delete img.dataset.triedFallback;
    img.src = getFullViewUrl(photo.fileId);

    document.getElementById('lbCounter').textContent = `${state.lightboxIndex + 1} / ${list.length}`;
    document.getElementById('lbFileName').textContent = photo.fileName || 'Original Photo';
    document.getElementById('lbCaption').textContent = photo.caption || '';
    document.getElementById('lbAlbumTag').textContent = photo.album || 'General';
    document.getElementById('lbSizeTag').textContent = formatBytes(photo.fileSize);
    document.getElementById('lbDateTag').textContent = photo.createdAt
      ? new Date(photo.createdAt).toLocaleDateString()
      : '';
    document.getElementById('lbNodeTag').textContent = photo.nodeLabel || 'Drive Node';

    const dlBtn = document.getElementById('lbDownloadBtn');
    dlBtn.href = getOriginalDownloadUrl(photo.fileId);
    dlBtn.setAttribute('download', photo.fileName || 'original.jpg');
  }

  function bindLightboxEvents() {
    document.getElementById('lbCloseBtn').addEventListener('click', closeLightbox);
    document.getElementById('lbPrevBtn').addEventListener('click', () => {
      state.lightboxIndex--;
      renderLightboxPhoto();
    });
    document.getElementById('lbNextBtn').addEventListener('click', () => {
      state.lightboxIndex++;
      renderLightboxPhoto();
    });

    const toggleZoom = () => {
      const img = document.getElementById('lbImage');
      const zoomed = img.classList.toggle('zoomed');
      document.getElementById('lbZoomBtn').textContent = zoomed ? '🔍 1.75x' : '🔍 1x';
    };

    document.getElementById('lbZoomBtn').addEventListener('click', toggleZoom);
    document.getElementById('lbImage').addEventListener('dblclick', toggleZoom);

    document.getElementById('lbDownloadBtn').addEventListener('click', () => {
      showToast('Downloading untouched original quality...');
    });

    // Delete photo (Admin)
    document.getElementById('lbDeleteBtn').addEventListener('click', async () => {
      const photo = state.filteredPhotoList[state.lightboxIndex];
      if (!photo) return;
      if (!confirm(`Delete "${photo.fileName}" permanently from Google Drive & Gallery?`)) return;

      showToast('Deleting from Google Drive...');
      const node = state.nodes[photo.nodeId];
      if (node && node.scriptUrl) {
        try {
          const res = await fetch(node.scriptUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'delete', fileId: photo.fileId })
          });
          const data = await res.json();
          if (data.status === 'ok') {
            await db.ref(`vault/nodes/${photo.nodeId}`).update({
              usedBytes: data.storageUsed,
              freeBytes: data.storageFree,
              status: Number(data.storageFree) >= AUTO_FAILOVER_BUFFER_BYTES ? 'ACTIVE' : 'FULL'
            });
          }
        } catch (_) {}
      }

      await db.ref(`vault/photos/${photo.id}`).remove();
      showToast('Photo deleted.');
    });

    // Keyboard navigation
    document.addEventListener('keydown', (e) => {
      if (document.getElementById('lightboxModal').classList.contains('hidden')) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') {
        state.lightboxIndex--;
        renderLightboxPhoto();
      }
      if (e.key === 'ArrowRight') {
        state.lightboxIndex++;
        renderLightboxPhoto();
      }
    });

    // Touch swipe left/right on mobile
    let touchStartX = 0;
    const stage = document.getElementById('lbStage');
    stage.addEventListener('touchstart', (e) => {
      touchStartX = e.changedTouches[0].screenX;
    }, { passive: true });

    stage.addEventListener('touchend', (e) => {
      if (document.getElementById('lbImage').classList.contains('zoomed')) return;
      const diff = e.changedTouches[0].screenX - touchStartX;
      if (Math.abs(diff) > 48) {
        if (diff > 0) state.lightboxIndex--;
        else state.lightboxIndex++;
        renderLightboxPhoto();
      }
    }, { passive: true });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ==========================================================================
  // 12. BOOTSTRAP
  // ==========================================================================
  document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    initStarfield();
    bindSetupEvents();
    bindLockEvents();
    bindAdminEvents();
    bindLightboxEvents();

    document.getElementById('searchInput').addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderGallery();
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    const fbConfig = getActiveFirebaseConfig();
    if (!fbConfig) {
      document.getElementById('setupScreen').classList.remove('hidden');
    } else {
      bootFirebase(fbConfig);
    }
  });
})();
