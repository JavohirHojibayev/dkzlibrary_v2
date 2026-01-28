
// State
let filesData = [];
let activeFileId = null;
let currentView = 'drive';
let isDetailsOpen = false;
let currentFolderId = null;
let selectedIds = new Set();
let lastSelectedIndex = null;

// Search & Filter State
let currentSearchQuery = '';
let currentSortMode = 'sort_az'; // default
let currentFilterType = null; // null or i18n key

const DKZ_TOTAL_BYTES = 15 * 1024 * 1024 * 1024; // 15 GB

// DOM Elements (Cached)
let fileListEl, dropZone, actionPanel, profileDropdown, detailsDrawer, detailsContent, closeDetailsBtn, infoBtn, sidebarOverlay, mobileMenuBtn, sidebarDrawer, langBtn, langList, flagImg, profileTgl, folderInput, emptyTrashBtn;

// API Helper
function extractErrorDetail(errorText) {
  try {
    const data = JSON.parse(errorText);
    if (data && data.detail) return data.detail;
  } catch (e) {
    // ignore JSON parse errors
  }
  return errorText;
}

async function apiFetch(endpoint, options = {}) {
  const token = localStorage.getItem('dkz_token');

  if (!token && !window.location.href.includes('auth.html')) {
    console.warn("DKZlibrary: No token found, redirecting to auth.");
    window.location.replace('auth.html');
    return;
  }

  const headers = {
    'Authorization': `Bearer ${token}`,
    ...options.headers
  };

  const url = endpoint.startsWith('http') ? endpoint : `${window.API_BASE}${endpoint}`;

  try {
    const response = await fetch(url, { ...options, headers });

    if (response.status === 401) {
      console.warn("API 401 Unauthorized:", url);
      localStorage.removeItem('dkz_token');
      window.location.replace('auth.html');
      return;
    }

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`API Error[${response.status}] ${url}: `, errorText);
      if (response.status === 403 && typeof showToast === 'function') {
        const msg = extractErrorDetail(errorText) || "Access denied";
        showToast(msg, 'danger');
      }
      // Throw error so calling code can handle it
      const error = new Error(`API Error: ${response.status}`);
      error.status = response.status;
      error.detail = errorText;
      throw error;
    }

    return response;
  } catch (error) {
    console.error(`Fetch Exception for ${url}: `, error);
    throw error;
  }
}

// Long-press detection removed. Row click now only performs navigation.

// Move Modal State
let destinationFolderId = null;

// Navigation History (Simple Stack)
let navigationHistory = [];
let forwardStack = [];
let isNavigatingInternal = false;

// Navigation Functions - Must be defined before DOMContentLoaded
function pushToHistory() {
  const state = { view: currentView, folderId: currentFolderId };

  // Push to browser history
  const url = state.folderId ? `#/folder/${state.folderId}` : `#/${state.view}`;
  console.log('pushToHistory:', state, url);
  window.history.pushState(state, '', url);
}

function navigateBack() {
  // Let browser handle it
  window.history.back();
}

function navigateForward() {
  // Let browser handle it
  window.history.forward();
}

function applyNavigationState(state) {
  if (!state) return;

  console.log('applyNavigationState:', state, 'Current:', { view: currentView, folderId: currentFolderId });

  // Update current state
  const viewChanged = state.view && state.view !== currentView;
  const folderChanged = state.folderId !== currentFolderId;

  if (viewChanged) {
    currentView = state.view;
  }

  if (folderChanged || state.folderId === null) {
    currentFolderId = state.folderId;
  }

  // Update UI without triggering pushToHistory
  if (viewChanged || folderChanged) {
    // Update nav items
    document.querySelectorAll('.nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.view === currentView);
    });

    // Update main content area classes
    const container = document.querySelector('.main-content');
    if (container) {
      container.classList.toggle('storage-active', currentView === 'storage');
      container.classList.toggle('view-recent', currentView === 'recent');
    }

    // Update view toggles visibility
    const viewToggles = document.getElementById('viewToggles');
    if (viewToggles) {
      viewToggles.classList.toggle('hidden', currentView === 'storage');
    }

    // Update breadcrumb visibility
    const bcLine = document.getElementById('breadcrumb-line');
    if (bcLine) {
      bcLine.classList.toggle('show', currentView === 'drive' && currentFolderId);
    }

    // Render appropriate view
    if (currentView === 'storage') {
      renderStorageView();
    } else {
      renderFiles();
    }

    // Update header title
    const titleKeys = {
      'drive': 'header_my_drive',
      'recent': 'nav_recent',
      'starred': 'nav_starred',
      'trash': 'nav_trash',
      'storage': 'nav_storage'
    };
    updateHeaderTitle(titleKeys[currentView] || 'header_my_drive');

    // Update breadcrumb
    if (typeof updateBreadcrumb === 'function') {
      updateBreadcrumb(currentFolderId);
    }

    updateTrashControls();
    refreshSidebarStats();
  }
}


// Initialization
document.addEventListener('DOMContentLoaded', () => {
  console.log("DKZ App: DOMContentLoaded START");
  try {
    // Cache DOM Elements
    fileListEl = document.getElementById('file-list');
    dropZone = document.getElementById('drop-zone');
    actionPanel = document.getElementById('action-panel');
    profileDropdown = document.getElementById('profileDropdown');
    detailsDrawer = document.getElementById('details-drawer');
    detailsContent = document.getElementById('details-content');
    closeDetailsBtn = document.getElementById('close-details');
    infoBtn = document.getElementById('infoBtn');
    sidebarOverlay = document.getElementById('sidebarOverlay');
    mobileMenuBtn = document.getElementById('mobileMenuBtn');
    sidebarDrawer = document.getElementById('sidebarDrawer');
    langBtn = document.getElementById('langTgl');
    langList = document.getElementById('langList');
    profileTgl = document.getElementById('profileTgl'); // Added missing cache
    folderInput = document.getElementById('folderInput');
    flagImg = langBtn ? langBtn.querySelector('.flag-icon-img') : null;
    emptyTrashBtn = document.getElementById('emptyTrashBtn');

    console.log("DKZ App: Elements Cached", { fileListEl, profileTgl, actionPanel });

    if (emptyTrashBtn) {
      emptyTrashBtn.addEventListener('click', () => emptyTrash());
    }

    // Parse URL hash to restore state
    const hash = window.location.hash;
    if (hash) {
      const folderMatch = hash.match(/#\/folder\/(.+)/);
      const viewMatch = hash.match(/#\/(.+)/);

      if (folderMatch) {
        currentFolderId = folderMatch[1];
        currentView = 'drive';
      } else if (viewMatch && ['drive', 'recent', 'starred', 'trash', 'storage'].includes(viewMatch[1])) {
        currentView = viewMatch[1];
      }
    }

    // Set initial state (use replaceState to not create extra history entry)
    const initialState = { view: currentView, folderId: currentFolderId };
    const initialUrl = initialState.folderId ? `#/folder/${initialState.folderId}` : `#/${initialState.view}`;
    window.history.replaceState(initialState, '', initialUrl);

    setupTouchNavigation();

    // Handle browser back/forward buttons
    window.addEventListener('popstate', (event) => {
      console.log('Popstate event:', event.state);
      if (event.state) {
        isNavigatingInternal = true;
        applyNavigationState(event.state);
        isNavigatingInternal = false;
      } else {
        // Handle initial page load or hash change without state
        const hash = window.location.hash;
        if (hash) {
          const folderMatch = hash.match(/#\/folder\/(.+)/);
          const viewMatch = hash.match(/#\/(.+)/);

          isNavigatingInternal = true;
          if (folderMatch) {
            currentFolderId = folderMatch[1];
            currentView = 'drive';
            renderFiles();
          } else if (viewMatch && ['drive', 'recent', 'starred', 'trash', 'storage'].includes(viewMatch[1])) {
            switchView(viewMatch[1]);
          }
          isNavigatingInternal = false;
        }
      }
    });

    const currentLang = localStorage.getItem('dkz_lang') || 'uz';
    applyTranslations(currentLang);
    console.log("DKZ App: Translations Applied");

    // Update flag icon in header to match lang
    const flagMap = {
      'en': { src: 'assets/images/flags/gb.png', name: 'English' },
      'uz': { src: 'assets/images/flags/uz.png', name: 'O\'zbek' },
      'ru': { src: 'assets/images/flags/ru.png', name: 'Русский' }
    };
    const flagInfo = flagMap[currentLang];
    if (flagInfo && flagImg) {
      flagImg.src = flagInfo.src;
      flagImg.alt = flagInfo.name;
    }

    setupClickOutside();

    if (langBtn) {
      langBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isShowing = langList.classList.contains('show');
        closeAllDropdowns();
        if (!isShowing) {
          langList.classList.add('show');
          langBtn.setAttribute('aria-expanded', 'true');
        } else {
          langBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }

    setupDragAndDrop();
    setupActionListeners();
    setupSearchAndFilters();
    console.log("DKZ App: Listeners Setup");



    // Initialize Profile
    fetchUserProfile();

    // Logout Handler
    const signOutBtn = document.getElementById('signOutBtn');
    if (signOutBtn) {
      signOutBtn.addEventListener('click', (e) => {
        e.preventDefault();
        handleLogout();
      });
    }

    initTheme();

    // Profile Dropdown Interaction
    if (profileTgl && profileDropdown) {
      profileTgl.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = profileDropdown.classList.contains('hidden');
        if (isHidden) {
          profileDropdown.classList.remove('hidden');
        } else {
          profileDropdown.classList.add('hidden');
        }
      });

      // Close on outside click is handled by setupClickOutside() or here?
      // setupClickOutside handles ".custom-context-menu" and ".dropdown-content".
      // We need specific handling for profileDropdown or update setupClickOutside.
      // For safety, adding specific handler here.
      document.addEventListener('click', (e) => {
        if (!profileDropdown.classList.contains('hidden')) {
          if (!profileTgl.contains(e.target) && !profileDropdown.contains(e.target)) {
            profileDropdown.classList.add('hidden');
          }
        }
      });
    }
    setupNavigation();

    // Initial Render
    console.log("DKZ App: Triggering Initial Render");
    renderFiles().catch(e => console.error("Initial Render Failed", e));
    if (typeof updateSidebarStorage === 'function') updateSidebarStorage();

    // Setup Global Event Delegation for File List
    fileListEl.addEventListener('click', (e) => {
      const row = e.target.closest('.file-row');
      if (!row) return;
      const fileId = row.dataset.id;
      const index = parseInt(row.dataset.index);

      if (e.target.closest('.left-select-indicator')) {
        e.preventDefault();
        e.stopPropagation();
        toggleSelect(fileId, index);
      } else if (e.target.closest('.item-more-btn')) {
        e.preventDefault();
        e.stopPropagation();
        openContextMenu(e, fileId, row, e.target.closest('.item-more-btn'));
      } else {
        handleRowClick(e, fileId, row);
      }
    });

    fileListEl.addEventListener('contextmenu', (e) => {
      const row = e.target.closest('.file-row');
      if (!row) return;
      e.preventDefault();
      e.stopPropagation();
      openContextMenu(e, row.dataset.id, row);
    });

    // Initial Data Load
    console.log("DKZ App: calling setView", currentView);
    setView(currentView).catch(e => console.error("DKZ App: setView FAIL", e));

  } catch (err) {
    console.error("DKZ CRITICAL INIT FAILURE:", err);
    alert("DKZ App Initialization Failed: " + err.message);
  }
});

// Icon Mapping
function getIconClass(type) {
  const map = {
    'folder': 'ph-folder-simple-fill', // Folders usually solid
    'docx': 'ph-file-doc',
    'doc': 'ph-file-doc',
    'pdf': 'ph-file-pdf',
    'xlsx': 'ph-file-xls',
    'xls': 'ph-file-xls',
    'pptx': 'ph-file-ppt',
    'ppt': 'ph-file-ppt',
    'jpg': 'ph-image',
    'jpeg': 'ph-image',
    'png': 'ph-image',
    'gif': 'ph-image',
    'webp': 'ph-image',
    'mp4': 'ph-film-strip',
    'mov': 'ph-film-strip',
    'avi': 'ph-film-strip',
    'zip': 'ph-file-archive',
    'rar': 'ph-file-archive',
    '7z': 'ph-file-archive',
    'txt': 'ph-file-text',
    'default': 'ph-file'
  };
  return map[type.toLowerCase()] || map['default'];
}

function getIconColorClass(type) {
  const map = {
    'folder': 'folder',
    'docx': 'word', 'doc': 'word',
    'pdf': 'pdf',
    'xlsx': 'excel', 'xls': 'excel',
    'pptx': 'ppt', 'ppt': 'ppt',
    'jpg': 'image', 'png': 'image', 'jpeg': 'image', 'gif': 'image', 'webp': 'image',
    'mp4': 'video', 'mov': 'video', 'avi': 'video',
    'zip': 'archive', 'rar': 'archive', '7z': 'archive'
  };
  return map[type.toLowerCase()] || 'default';
}

// Formatting Helpers
function formatBytes(bytes, decimals = 2) {
  if (!+bytes) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]} `;
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    return d.toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    return dateStr;
  }
}


function updateTrashControls(fileCount = filesData.length) {
  if (!emptyTrashBtn) return;
  const isTrash = currentView === 'trash';
  emptyTrashBtn.classList.toggle('hidden', !isTrash);
  const disabled = !isTrash || fileCount === 0;
  emptyTrashBtn.disabled = disabled;
  emptyTrashBtn.setAttribute('aria-disabled', disabled ? 'true' : 'false');
}

async function emptyTrash() {
  if (currentView !== 'trash') return;

  const currentLang = localStorage.getItem('dkz_lang') || 'uz';
  const dict = translations[currentLang] || translations.en;
  const confirmMsg = dict.confirm_empty_trash || "Empty trash? This will permanently delete all items.";

  if (!confirm(confirmMsg)) return;

  if (emptyTrashBtn) emptyTrashBtn.disabled = true;

  try {
    await apiFetch('/files/trash?force=1', { method: 'DELETE' });
    selectedIds.clear();
    updateBulkBar();
    showToast(dict.toast_trash_emptied || "Trash emptied");
    await renderFiles();
    if (typeof refreshSidebarStats === 'function') refreshSidebarStats();
  } catch (error) {
    console.error("Empty trash failed:", error);
    const detail = extractErrorDetail(error?.detail || "");
    showToast(detail || dict.toast_trash_empty_failed || "Failed to empty trash", "danger");
  } finally {
    updateTrashControls();
  }
}

async function renderFiles() {
  if (currentView === 'storage') {
    return renderStorageView();
  }
  fileListEl.innerHTML = '<div class="loading-state">Loading...</div>';

  try {
    let url = '/files';
    if (currentView === 'drive') {
      url = currentFolderId ? `/folders/${currentFolderId}` : '/folders/root';
    } else if (currentView === 'trash') {
      url = '/files/trash';
    } else if (currentView === 'recent') {
      url = '/files/recent?limit=50';
    } else if (currentView === 'starred') {
      url = '/files/starred';
    }

    const response = await apiFetch(url);
    if (!response || !response.ok) {
      // Error logged in apiFetch
      fileListEl.innerHTML = '<div class="error-state">Failed to load files.</div>';
      updateTrashControls(0);
      return;
    }
    const data = await response.json();
    console.log("DKZ Debug: renderFiles data", data); // DEBUG

    // Map backend Response fields to UI fields
    const mapItem = (item, typeOverride = null) => {
      const type = typeOverride || (item.extension || '').replace('.', '').toLowerCase() || 'file';
      const name = item.name || item.original_name || 'Unnamed';
      return {
        ...item,
        name: name,
        type: type,
        size: formatBytes(item.size_bytes || 0),
        date: formatDate(item.updated_at || item.created_at)
      };
    };

    if (currentView === 'drive') {
      filesData = [
        ...data.subfolders.map(f => mapItem(f, 'folder')),
        ...data.files.map(f => mapItem(f))
      ];
    } else if (currentView === 'trash') {
      // Trash returns mixed list with structure aligned to dictionary
      filesData = data.map(f => mapItem(f, f.type === 'folder' ? 'folder' : null));
    } else {
      filesData = data.map(f => mapItem(f, f.type === 'folder' ? 'folder' : null));
    }

    updateTrashControls(filesData.length);
    console.log("DKZ Debug: filesData mapped", filesData.length, filesData);

    if (filesData.length === 0) {
      console.warn("DKZlibrary: No items returned from API ->", url, data);

      // Explicitly handle empty Trash to ensure we don't accidentally render something else or redirect
      if (currentView === 'trash') {
        fileListEl.innerHTML = '<div class="empty-state">Trash is empty.</div>';
        return;
      }

      fileListEl.innerHTML = '<div class="empty-state">No items found.</div>';
      return;
    }

    fileListEl.innerHTML = '';
    let displayData = [...filesData];

    // 1. Search Filter
    if (currentSearchQuery) {
      const q = currentSearchQuery.toLowerCase();
      displayData = displayData.filter(f => f.name.toLowerCase().includes(q));
    }

    // 2. Type Filter
    if (currentFilterType && currentFilterType !== 'type_all') {
      const typeMap = {
        'type_folder': (f) => f.type === 'folder',
        'type_word': (f) => ['docx', 'doc', 'docm', 'dotx', 'dotm'].includes((f.extension || '').toLowerCase().replace('.', '')),
        'type_excel': (f) => ['xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'xls'].includes((f.extension || '').toLowerCase().replace('.', '')),
        'type_pdf': (f) => ['pdf'].includes((f.extension || '').toLowerCase().replace('.', '')),
        'type_ppt': (f) => ['ppt'].includes((f.extension || '').toLowerCase().replace('.', '')),
        'type_image': (f) => ['jpeg', 'jpg', 'png', 'svg'].includes((f.extension || '').toLowerCase().replace('.', '')),
        'type_video': (f) => ['mp4', 'mov', 'wmv', 'gif'].includes((f.extension || '').toLowerCase().replace('.', '')),
        'type_archive': (f) => ['zip', '7z', 'rar', 'jar', 'iso'].includes((f.extension || '').toLowerCase().replace('.', '')),
        'type_txt': (f) => ['txt', 'ascii', 'utf-8', 'utf-16', 'rtf'].includes((f.extension || '').toLowerCase().replace('.', ''))
      };
      if (typeMap[currentFilterType]) {
        displayData = displayData.filter(typeMap[currentFilterType]);
      }
    }

    // 3. Sorting
    // 3. Sorting
    if (currentSortMode) {
      const compareFoldersFirst = (a, b) => {
        if (a.type === 'folder' && b.type !== 'folder') return -1;
        if (a.type !== 'folder' && b.type === 'folder') return 1;
        return 0;
      };

      const sortMap = {
        'sort_az': (a, b) => compareFoldersFirst(a, b) || a.name.localeCompare(b.name),
        'sort_za': (a, b) => compareFoldersFirst(a, b) || b.name.localeCompare(a.name),
        'sort_newest': (a, b) => compareFoldersFirst(a, b) || new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0),
        'sort_oldest': (a, b) => compareFoldersFirst(a, b) || new Date(a.updated_at || a.created_at || 0) - new Date(b.updated_at || b.created_at || 0),
        'sort_biggest': (a, b) => compareFoldersFirst(a, b) || (b.size_bytes || 0) - (a.size_bytes || 0),
        'sort_smallest': (a, b) => compareFoldersFirst(a, b) || (a.size_bytes || 0) - (b.size_bytes || 0)
      };
      if (sortMap[currentSortMode]) {
        displayData.sort(sortMap[currentSortMode]);
      }
    }

    displayData.forEach((file, index) => {
      // console.log("Rendering file:", file.name); // Verbose debug
      const row = document.createElement('div');
      row.className = 'file-row' + (selectedIds.has(file.id) ? ' selected' : '');
      row.dataset.id = file.id;
      row.dataset.index = index;

      // Determine icon
      const iconClass = getIconClass(file.type);
      const colorClass = getIconColorClass(file.type);

      let iconHtml;

      if (file.type === 'folder') {
        iconHtml = `<img src="assets/images/folder.svg" alt="Folder" class="custom-folder-icon">`;
      } else {
        iconHtml = `<i class="ph-fill ${iconClass}"></i>`;
      }

      // Activity Badge
      let activityHtml = '';
      if (file.lastActivityType) {
        const badgeKey = file.lastActivityType === 'opened' ? 'activity_opened' : 'activity_edited';
        activityHtml = `<span class="activity-badge ${file.lastActivityType}" data-i18n="${badgeKey}"></span>`;
      }

      // Left Selection Indicator
      const isChecked = selectedIds.has(file.id);
      const indicatorHtml = `
      <div class="left-select-indicator ${isChecked ? 'checked' : ''}">
        <i class="ph-bold ph-check"></i>
      </div>
  `;


      row.innerHTML = `
      <div class="col-name">
        ${indicatorHtml}
        <div class="file-icon ${colorClass}">
          ${iconHtml}
        </div>
        <div class="file-info-cell">
          <div class="file-name-wrapper">
            <span class="file-name-text">${file.name}</span>
            ${activityHtml}
          </div>
          <div class="item-meta">
            <span class="meta-date">${file.date || "—"}</span>
            <span class="meta-sep">•</span>
            <span class="meta-size">${file.size || "—"}</span>
          </div>
        </div>
      </div>
      <div class="col-date">${file.date}</div>
      <div class="col-size">${file.size}</div>
      <div class="col-actions">
           <button class="item-more-btn" aria-label="More actions">
             <i class="ph-bold ph-dots-three-vertical"></i>
           </button>
      </div>
`;


      fileListEl.appendChild(row);
    });

    updateBulkBar();
  } catch (error) {
    console.error('Error rendering files:', error);
    fileListEl.innerHTML = '<div class="error-state">Failed to load files.</div>';
    updateTrashControls(0);
  }
}

// Redundant view wrappers removed

function updateHeaderTitle(i18nKey) {
  const headerTitle = document.querySelector('#headerDriveBtn span');
  if (headerTitle) {
    headerTitle.setAttribute('data-i18n', i18nKey);
    const currentLang = localStorage.getItem('dkz_lang') || 'en';
    const dict = translations[currentLang];
    if (dict && dict[i18nKey]) {
      headerTitle.innerHTML = dict[i18nKey];
    }
  }
}


function parseSize(sizeStr) {
  if (!sizeStr || sizeStr === '--') return 0;
  const parts = sizeStr.split(' ');
  if (parts.length < 2) return 0;
  const val = parseFloat(parts[0]);
  const unit = parts[1].toUpperCase();
  const k = 1024;
  const units = { 'BYTES': 1, 'KB': k, 'MB': k * k, 'GB': k * k * k, 'TB': k * k * k * k };
  return val * (units[unit] || 1);
}

function calculateStorageUsage() {
  const categories = {
    documents: { bytes: 0, extensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'pptx', 'ppt', 'txt'], color: '#4285f4', label: 'Documents' },
    images: { bytes: 0, extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'], color: '#34a853', label: 'Images' },
    videos: { bytes: 0, extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm'], color: '#fbbc04', label: 'Videos' },
    archives: { bytes: 0, extensions: ['zip', 'rar', '7z', 'tar', 'gz'], color: '#ea4335', label: 'Archives' },
    other: { bytes: 0, color: '#9da0a6', label: 'Other' }
  };

  let totalUsed = 0;
  filesData.forEach(file => {
    if (file.type === 'folder') return;
    const bytes = parseSize(file.size);
    totalUsed += bytes;

    let categorized = false;
    for (const key in categories) {
      if (categories[key].extensions && categories[key].extensions.includes(file.type.toLowerCase())) {
        categories[key].bytes += bytes;
        categorized = true;
        break;
      }
    }
    if (!categorized) {
      categories.other.bytes += bytes;
    }
  });

  return { totalUsed, categories };
}

async function refreshSidebarStats() {
  try {
    const res = await apiFetch('/files/storage-usage');
    if (res && res.ok) {
      const { used_bytes, total_bytes, quota_gb } = await res.json();
      const used = used_bytes || total_bytes || 0;
      const quota = (quota_gb || 15) * 1024 * 1024 * 1024;
      const percent = Math.min((used / quota) * 100, 100);
      updateSidebarUsageUI(used, quota, percent);
    }
  } catch (e) {
    console.warn("Sidebar stats fetch failed");
  }
}

async function renderStorageView() {
  fileListEl.innerHTML = '<div class="loading-state">Loading storage stats...</div>';

  try {
    const res = await apiFetch('/files/storage-usage');
    if (!res || !res.ok) throw new Error("Storage fetch failed");
    const { used_bytes, quota_gb, breakdown } = await res.json();

    const used = used_bytes || 0;
    const quota = (quota_gb || 15) * 1024 * 1024 * 1024;
    const percent = Math.min((used / quota) * 100, 100);

    const usedFormatted = formatBytes(used);
    const quotaFormatted = formatBytes(quota);

    updateSidebarUsageUI(used, quota, percent);

    const currentLang = localStorage.getItem('dkz_lang') || 'uz';
    const dict = translations[currentLang];

    // Fallbacks
    const navStorage = dict.nav_storage || "Storage";
    let summaryText = dict.storage_text || "{used} of {total} used";
    summaryText = summaryText.replace('{used}', usedFormatted).replace('{total}', quotaFormatted);

    // Color Map
    const colors = {
      documents: '#4285f4', // Blue
      images: '#34a853',    // Green (Wait, image usually red/yellow in drive? Let's follow dot logic or standard)
      // Visual provided: Docs(Blue), Images(Green), Videos(Yellow), Archives(Red)
      // Wait, let me check standard. My previous thought was wrong. I will follow common pattern or just distinct colors.
      // Docs: Blue (#4a89f6), Images: Red (#ea4335) or Green from user example?
      // User image shows: Blue(Docs), Green(Images), Yellow(Videos), Red(Archives)?
      // I will assume logic based on file icon colors I used elsewhere
      videos: '#fbbc04',    // Yellow
      archives: '#ea4335',  // Red
      other: '#9da0a6'      // Gray
    };

    // Calculate segments
    const categories = ['documents', 'images', 'videos', 'archives', 'other'];
    let barsHtml = '';
    let legendHtml = '';

    categories.forEach(cat => {
      const size = breakdown ? (breakdown[cat] || 0) : 0;
      if (size > 0) {
        const catPercent = (size / quota) * 100;
        const color = colors[cat] || colors.other;

        // Bar Segment
        barsHtml += `<div class="storage-segment" style="width: ${catPercent}%; background-color: ${color};" title="${dict['type_' + cat] || cat}: ${formatBytes(size)}"></div>`;

        // Legend Item
        let label = cat.charAt(0).toUpperCase() + cat.slice(1);
        // Try translating if possible. We added keys like 'type_video' before?
        // Let's add mapping:
        const labelKey = {
          documents: 'type_word', // Close enough proxy or generic? 
          // Actually let's use hardcoded English fallback or proper keys if exist
          images: 'type_image',
          videos: 'type_video',
          archives: 'type_archive',
          other: 'other' // generic key?
        }[cat];

        if (dict[labelKey]) label = dict[labelKey];
        if (cat === 'documents') label = dict.menu_docs || 'Documents'; // Override

        legendHtml += `
      <div class="legend-item" style="display: flex; align-items: center; gap: 10px; min-width: 140px; margin-bottom: 8px;">
               <span class="legend-dot" style="width: 10px; height: 10px; border-radius: 50%; background-color: ${color}; display: inline-block;"></span>
               <span class="legend-label" style="color: var(--text-secondary); font-size: 14px;">${label}</span>
               <span class="legend-size" style="color: var(--text-subtle); font-size: 14px;">${formatBytes(size)}</span>
            </div>
      `;
      }
    });

    // Empty state logic handled by non-rendering segments

    fileListEl.innerHTML = `
      <div class="storage-dashboard scale-in" style="padding: 0; max-width: 800px; margin: 0;">
        <p class="storage-summary" style="font-size: 16px; color: var(--text-secondary); margin-bottom: 24px;">${summaryText}</p>
        
        <div class="storage-stacked-bar" style="height: 10px; background: #e0e0e0; border-radius: 5px; overflow: hidden; margin-bottom: 30px; display: flex;">
          ${barsHtml}
        </div>

        <div class="storage-legend" style="display: flex; flex-wrap: wrap; gap: 24px;">
           ${legendHtml}
           ${legendHtml === '' ? '<p style="color: var(--text-subtle);">Storage empty.</p>' : ''}
        </div>
      </div>
  `;

  } catch (err) {
    console.error("DKZlibrary: Storage render error", err);
    fileListEl.innerHTML = '<div class="error-state">Failed to load storage data.</div>';
  }
}

function updateSidebarUsageUI(used, quota, percent) {
  const bar = document.querySelector('.storage-bar .storage-used');
  if (bar) bar.style.width = `${percent}% `;

  const textEl = document.querySelector('.storage-info p');
  if (textEl) {
    const usedF = formatBytes(used);
    const quotaF = formatBytes(quota);
    const currentLang = localStorage.getItem('dkz_lang') || 'uz';
    const dict = translations[currentLang];
    textEl.textContent = dict.storage_text.replace('{used}', usedF).replace('{total}', quotaF);
  }
}
// Header Title logic moved to setView

function setupNavigation() {
  const navItems = {
    'nav-my-drive': 'drive',
    'nav-recent': 'recent',
    'nav-starred': 'starred',
    'nav-trash': 'trash',
    'nav-storage': 'storage'
  };

  Object.entries(navItems).forEach(([id, view]) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        switchView(view);
      });
    }
  });

  if (sidebarDrawer) {
    sidebarDrawer.addEventListener('click', (e) => {
      const navItem = e.target.closest('.nav-item');
      if (navItem) {
        const view = Object.entries(navItems).find(([id, v]) => id === navItem.id)?.[1];
        if (view) {
          e.preventDefault();
          switchView(view);
        }
      }
    });
  }

  // Logo click navigates to My Drive
  const logo = document.getElementById('logo');
  if (logo) {
    logo.addEventListener('click', () => {
      switchView('drive');
    });
  }
}

/**
 * Centralized View Router
 * @param {string} view - 'drive', 'recent', 'starred', 'trash', 'storage'
 * @param {string|null} folderId - Specific folder to enter
 */
async function setView(view, folderId = null) {
  console.log(`DKZlibrary: Switching view to[${view}]`, folderId ? `Folder: ${folderId} ` : '');

  // State Update
  currentView = view;
  if (view === 'drive') {
    currentFolderId = folderId;
  } else {
    currentFolderId = null;
  }

  // UI Reset
  clearSelection();
  hideDropZone();
  if (sidebarDrawer) sidebarDrawer.classList.remove('open');
  if (sidebarOverlay) sidebarOverlay.classList.add('hidden');

  // Sidebar Active State
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.id === `nav-${view.replace('drive', 'my-drive')}`);
  });

  // Header Title & Caret
  const headerCaret = document.getElementById('headerCaret');
  if (headerCaret) {
    headerCaret.classList.toggle('hidden', view !== 'drive');
  }

  const headerTitle = document.getElementById('headerDriveBtn');
  if (headerTitle) {
    headerTitle.style.color = ''; // Always reset to default (black/dark)
  }

  // View Containers
  const container = document.querySelector('.file-view-container');
  if (container) {
    container.classList.toggle('storage-active', view === 'storage');
    container.classList.toggle('view-recent', view === 'recent');
  }

  // Toggles
  const viewToggles = document.getElementById('viewToggles');
  if (viewToggles) {
    viewToggles.classList.toggle('hidden', view === 'storage');
  }

  // Breadcrumb show/hide
  const bcLine = document.getElementById('breadcrumb-line');
  if (bcLine) {
    bcLine.classList.toggle('show', view === 'drive' && currentFolderId);
  }

  // Trigger Render
  if (view === 'storage') {
    await renderStorageView();
  } else {
    await renderFiles();
  }

  // Header Text
  const titleKeys = {
    'drive': 'header_my_drive',
    'recent': 'nav_recent',
    'starred': 'nav_starred',
    'trash': 'nav_trash',
    'storage': 'nav_storage'
  };
  updateHeaderTitle(titleKeys[view] || 'header_my_drive');

  // Breadcrumb
  if (typeof updateBreadcrumb === 'function') {
    await updateBreadcrumb(currentFolderId);
  }

  updateTrashControls();
  refreshSidebarStats();

  if (!isNavigatingInternal) {
    pushToHistory();
  }
}

// Backward compatibility or internal usage
function switchView(view) {
  setView(view);
}


// Touch Navigation Logic
function setupTouchNavigation() {
  const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  if (!isTouchDevice) return;

  const contentArea = document.querySelector('.main-content') || document.body;

  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;

  contentArea.addEventListener('touchstart', (e) => {
    // Safety checks
    if (selectedIds.size > 0) return;

    const target = e.target;
    if (target.closest('input, textarea, select, button, .action-panel, .modal, [data-ignore-swipe="true"]')) return;

    touchStartX = e.changedTouches[0].screenX;
    touchStartY = e.changedTouches[0].screenY;
    touchStartTime = Date.now();
  }, { passive: true });

  contentArea.addEventListener('touchend', (e) => {
    if (selectedIds.size > 0) return;

    const touchEndX = e.changedTouches[0].screenX;
    const touchEndY = e.changedTouches[0].screenY;
    const touchEndTime = Date.now();

    const dx = touchEndX - touchStartX;
    const dy = touchEndY - touchStartY;
    const dt = touchEndTime - touchStartTime;

    const minDistanceX = 80;
    const maxDistanceY = 40;
    const maxTime = 700;

    if (dt < maxTime && Math.abs(dx) > minDistanceX && Math.abs(dy) < maxDistanceY) {
      if (dx > 0) {
        // Swipe Right -> Back
        navigateBack();
      } else {
        // Swipe Left -> Forward
        navigateForward();
      }
    }
  }, { passive: true });
}

// Interactions
function handleRowClick(e, fileId, rowElement) {
  e.stopPropagation();

  // If selection exists, row click toggles selection instead of opening
  if (selectedIds.size > 0) {
    const index = parseInt(rowElement.dataset.index);
    toggleSelect(fileId, index);
    return;
  }

  // Left Click = Open File / Enter Folder simulation
  removeAllActiveStates();
  rowElement.classList.add('active-state');
  activeFileId = fileId;

  const file = filesData.find(f => f.id === fileId);
  if (file) {
    if (currentView !== 'trash') {
      addToRecent(file, 'opened');
    }
    if (file.type === 'folder') {
      enterFolder(file.id);
    } else {
      open_file(file.id);
    }
  }

  if (isDetailsOpen) {
    renderDetails();
  }
}

async function open_file(fileId) {
  const isLocalApi = window.API_BASE && (window.API_BASE.includes('127.0.0.1') || window.API_BASE.includes('localhost'));

  // Try to open locally first (only for local dev)
  if (isLocalApi) {
    try {
      const resp = await apiFetch(`/files/${fileId}/open-local`, { method: 'POST' });
      if (resp && resp.ok) {
        showToast("Opening file...", "success");
        return;
      } else {
        console.warn("Local open not supported or failed, falling back to browser open");
      }
    } catch (e) {
      console.warn("Local open check failed", e);
    }
  }

  // Fetch file with Authorization and open in new tab
  const popup = window.open('', '_blank');
  try {
    const resp = await apiFetch(`/files/${fileId}/open`, { method: 'GET' });
    if (!resp) return;
    const blob = await resp.blob();
    const blobUrl = window.URL.createObjectURL(blob);
    if (popup) {
      popup.location = blobUrl;
    } else {
      window.open(blobUrl, '_blank');
    }
    // Clean up after a short delay
    setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60_000);
  } catch (e) {
    console.error("Failed to open file", e);
    showToast("Failed to open file", "danger");
    if (popup) popup.close();
  }
}

function enterFolder(folderId) {
  currentFolderId = folderId;
  renderFiles();
  if (!isNavigatingInternal) {
    pushToHistory();
  }
}

function goBackToRoot() {
  currentFolderId = null;
  renderFiles();
}

function addToRecent(item, activityType = 'opened') {
  let recent = getRecentItems();

  // Dedupe: remove if existing
  recent = recent.filter(i => i.id !== item.id);

  // Create object with activity info
  const recentItem = {
    ...item,
    lastActivityAt: Date.now(),
    lastActivityType: activityType
  };

  // Add to top
  recent.unshift(recentItem);

  // Limit to 10
  if (recent.length > 10) {
    recent = recent.slice(0, 10);
  }

  localStorage.setItem('dkz_recent', JSON.stringify(recent));

  // If we are currently in recent view, re-render immediately
  if (currentView === 'recent') {
    renderFiles();
  }
}

function getRecentItems() {
  const data = localStorage.getItem('dkz_recent');
  return data ? JSON.parse(data) : [];
}

function openContextMenu(e, fileId, rowElement, triggerElement = null) {
  rowElement.classList.add('active-state');
  activeFileId = fileId;

  // Prepare Menu Data
  const currentLang = localStorage.getItem('dkz_lang') || 'en';
  const dict = translations[currentLang];

  // Select/Deselect Action Toggle
  const selectActionItem = document.getElementById('action-select');
  const selectText = document.getElementById('select-text');
  const selectIcon = document.getElementById('select-icon');

  if (selectActionItem && selectText && selectIcon) {
    const isSelected = selectedIds.has(fileId);
    if (isSelected) {
      selectText.textContent = dict.action_deselect || "Deselect";
      selectIcon.className = "ph-fill ph-check-square";
    } else {
      selectText.textContent = dict.action_select || "Select";
      selectIcon.className = "ph ph-check-square";
    }
  }

  const openActionItem = actionPanel.querySelector('[data-action="open"]');
  const downloadActionItem = actionPanel.querySelector('[data-action="download"]');
  const file = filesData.find(f => f.id === fileId);

  if (openActionItem) {
    openActionItem.classList.toggle('hidden', currentView === 'trash');
  }
  if (downloadActionItem) {
    downloadActionItem.classList.toggle('hidden', currentView === 'trash');
  }

  const starred = isStarred(fileId);
  const starText = document.getElementById('star-text');
  const starIcon = document.getElementById('star-icon');

  if (starText && starIcon) {
    if (starred) {
      starText.setAttribute('data-i18n', 'remove_from_starred');
      starText.textContent = dict.remove_from_starred;
      starIcon.className = 'ph-fill ph-star';
    } else {
      starText.setAttribute('data-i18n', 'add_to_starred');
      starText.textContent = dict.add_to_starred;
      starIcon.className = 'ph ph-star';
    }
  }

  // Selection management visibility
  const clearSelectItem = document.getElementById('action-clear-selection');
  if (clearSelectItem) clearSelectItem.classList.toggle('hidden', selectedIds.size === 0);

  // Trash handling
  updateContextMenuForTrash();

  // Position
  actionPanel.classList.remove('hidden');
  positionContextMenu(e, triggerElement);
  actionPanel.classList.add('scale-in');
}

function positionContextMenu(e, triggerElement) {
  const panelWidth = actionPanel.offsetWidth || 220;
  const panelHeight = actionPanel.offsetHeight || 280;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  let x, y;

  if (triggerElement) {
    // Positioning near the 3-dots button
    const rect = triggerElement.getBoundingClientRect();
    x = rect.right - panelWidth;
    y = rect.bottom + 8;
  } else {
    // Right click position
    x = e.clientX;
    y = e.clientY;
  }

  // Boundary checks (Horizontal)
  if (x + panelWidth > viewportWidth - 10) {
    x = viewportWidth - panelWidth - 10;
  }
  if (x < 10) x = 10;

  // Boundary checks (Vertical)
  if (y + panelHeight > viewportHeight - 10) {
    // If it's a 3-dots click, open above button
    if (triggerElement) {
      const rect = triggerElement.getBoundingClientRect();
      y = rect.top - panelHeight - 8;
    } else {
      y = viewportHeight - panelHeight - 10;
    }
  }
  if (y < 10) y = 10;

  actionPanel.style.left = `${x}px`;
  actionPanel.style.top = `${y}px`;
}

function updateContextMenuForTrash() {
  const deleteItem = document.getElementById('action-delete');
  const restoreItemBtn = document.getElementById('action-restore');
  const permanentDeleteBtn = document.getElementById('action-permanent-delete');
  const starActionItem = document.getElementById('star-action-item');
  const renameActionItem = document.querySelector('[data-action="rename"]');
  const shareActionItem = document.querySelector('[data-action="share"]');

  if (currentView === 'trash') {
    if (deleteItem) deleteItem.classList.add('hidden');
    if (starActionItem) starActionItem.classList.add('hidden');
    if (renameActionItem) renameActionItem.classList.add('hidden');
    if (shareActionItem) shareActionItem.classList.add('hidden');

    if (restoreItemBtn) restoreItemBtn.classList.remove('hidden');
    if (permanentDeleteBtn) permanentDeleteBtn.classList.remove('hidden');
  } else {
    if (deleteItem) deleteItem.classList.remove('hidden');
    if (starActionItem) starActionItem.classList.remove('hidden');
    if (renameActionItem) renameActionItem.classList.remove('hidden');
    if (shareActionItem) shareActionItem.classList.remove('hidden');

    if (restoreItemBtn) restoreItemBtn.classList.add('hidden');
    if (permanentDeleteBtn) permanentDeleteBtn.classList.add('hidden');
  }
}

function removeAllActiveStates() {
  document.querySelectorAll('.file-row').forEach(row => row.classList.remove('active-state'));
  activeFileId = null;
}

function closeActionPanel() {
  actionPanel.classList.add('hidden');
  actionPanel.classList.remove('scale-in');
  removeAllActiveStates();
}

function setupClickOutside() {
  document.addEventListener('click', (e) => {
    if (!actionPanel.contains(e.target) && !e.target.closest('.item-more-btn')) {
      closeActionPanel();
    }
  });

  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest('.file-row')) {
      closeActionPanel();
    }
  });

  // ESC key to close
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeActionPanel();
    }
  });
}

function setupActionListeners() {
  actionPanel.querySelectorAll('li').forEach(li => {
    li.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation(); // Don't bubble to doc
      const action = li.dataset.action;
      performAction(action);
      closeActionPanel();
    });
  });
}

async function performAction(action) {
  // If action is 'select', always handle it for the active item
  if (action === 'select') {
    const index = parseInt(filesData.findIndex(f => f.id === activeFileId));
    toggleSelect(activeFileId, index);
    return;
  }

  // Handle bulk action ONLY if the active item is part of the selection
  if (selectedIds.size > 0 && selectedIds.has(activeFileId)) {
    performBulkAction(action);
    return;
  }

  if (!activeFileId) return;
  const file = filesData.find(f => f.id === activeFileId);
  if (!file) return;

  try {
    if (action === 'open') {
      if (file.type === 'folder') enterFolder(file.id);
      else open_file(file.id);
    } else if (action === 'download') {
      download_file(file.id, file.type);
    } else if (action === 'delete') {
      const endpoint = file.type === 'folder' ? `/folders/${activeFileId}` : `/files/${activeFileId}`;
      await apiFetch(endpoint, { method: 'DELETE' });
      showToast(`${file.name} moved to trash`, 'danger');
    } else if (action === 'restore') {
      // FIX: Use correct endpoints for restore
      const endpoint = file.type === 'folder'
        ? `/folders/trash/${activeFileId}/restore`
        : `/files/trash/${activeFileId}/restore`;
      await apiFetch(endpoint, { method: 'POST' });
      showToast(`Restored ${file.name}`);
    } else if (action === 'permanent-delete') {
      // FIX: Use correct endpoints for permanent delete
      const endpoint = file.type === 'folder'
        ? `/folders/trash/${activeFileId}`
        : `/files/trash/${activeFileId}`;
      await apiFetch(endpoint, { method: 'DELETE' });
      showToast(`${file.name} deleted permanently`, 'danger');
    } else if (action === 'rename') {
      const currentLang = localStorage.getItem('dkz_lang') || 'uz';
      const dict = translations[currentLang];
      const newName = prompt("Rename file:", file.name);
      if (newName && newName.trim() !== "" && newName !== file.name) {
        if (file.type === 'folder') {
          await apiFetch(`/folders/${activeFileId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: newName })
          });
        } else {
          await apiFetch(`/files/${activeFileId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: newName })
          });
        }
        showToast(dict.toast_renamed);
      }
    } else if (action === 'starred') {
      const starred = isStarred(activeFileId);
      if (file.type === 'folder') {
        await apiFetch(`/folders/${activeFileId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_starred: !starred })
        });
      } else {
        await apiFetch(`/files/${activeFileId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_starred: !starred })
        });
      }
      showToast("Starred toggled");
    } else if (action === 'share') {
      const currentLang = localStorage.getItem('dkz_lang') || 'uz';

      if (!navigator.onLine) {
        showToast("No connection", "danger");
        return;
      }
      if (!activeFileId) return;
      const file = filesData.find(f => f.id === activeFileId);
      if (!file) return;

      if (file.type === 'folder') {
        showToast("Folder sharing coming soon", "info");
        return;
      }

      openShareModal(file);
    } else if (action === 'clear-selection') {
      clearSelection();
    }

    // Capture view state to prevent accidental redirects
    const wasTrash = currentView === 'trash';

    // Wait for render only if NOT sharing (Share is modal, doesn't change view)
    if (action !== 'share') {
      await renderFiles();
      if (wasTrash && currentView !== 'trash') {
        currentView = 'trash';
        await renderFiles();
      }
    }

    if (typeof refreshSidebarStats === 'function') refreshSidebarStats();

  } catch (error) {
    showToast("Action failed", "danger");
    console.error("Action failed:", error);
  }
}

// Helper function for MIME types
function getMimeType(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  const types = {
    'txt': 'text/plain',
    'pdf': 'application/pdf',
    'doc': 'application/msword',
    'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'xls': 'application/vnd.ms-excel',
    'xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'ppt': 'application/vnd.ms-powerpoint',
    'pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'png': 'image/png',
    'gif': 'image/gif',
    'webp': 'image/webp',
    'svg': 'image/svg+xml',
    'mp3': 'audio/mpeg',
    'wav': 'audio/wav',
    'mp4': 'video/mp4',
    'webm': 'video/webm',
    'zip': 'application/zip',
    'rar': 'application/x-rar-compressed',
    '7z': 'application/x-7z-compressed'
  };
  return types[ext] || 'application/octet-stream';
}

// Ensure updateSidebarStorage is defined (alias)
if (typeof window.updateSidebarStorage === 'undefined') {
  window.updateSidebarStorage = typeof refreshSidebarStats === 'function' ? refreshSidebarStats : () => { };
}

// Shared Modal Logic
function openShareModal(file) {
  const currentLang = localStorage.getItem('dkz_lang') || 'uz';
  const dict = translations[currentLang];

  const modal = document.getElementById('sh-modal');
  const input = document.getElementById('sh-link-input');
  const copyBtn = document.getElementById('sh-copy-btn');
  const closeBtn = document.getElementById('sh-close');
  const filenameEl = document.getElementById('sh-filename');
  const nativeContainer = document.getElementById('sh-native-container');
  const nativeBtn = document.getElementById('sh-native-btn');
  const iconEl = document.getElementById('sh-icon');

  if (!modal || !input) {
    showToast("Share modal missing", "danger");
    return;
  }

  // Reset UI
  input.value = "Generating link...";
  copyBtn.disabled = true;
  copyBtn.innerText = "Copy";
  if (filenameEl) filenameEl.textContent = file.name;
  if (nativeContainer) nativeContainer.classList.add('hidden');
  if (iconEl) {
    iconEl.className = `sh-icon ${getIconClass(file.type || 'default')} ${getIconColorClass(file.type || 'default')}`;
    iconEl.innerHTML = '';
  }

  modal.classList.remove('hidden');

  const closeModal = () => modal.classList.add('hidden');
  closeBtn.onclick = closeModal;
  modal.onclick = (e) => { if (e.target === modal) closeModal(); };

  (async () => {
    try {
      // 1. Prepare Data
      let shareUrl = "";
      let fileShareData = null;
      let blobPromise = null;

      // 2. Start Link Gen
      const linkPromise = apiFetch(`/files/${file.id}/share`, { method: 'POST' })
        .then(res => res.json())
        .then(data => {
          shareUrl = data.share_url;
          input.value = shareUrl;
          copyBtn.disabled = false;
          return shareUrl;
        })
        .catch(e => {
          input.value = "Error generating link";
          console.error(e);
        });

      // 3. Start Blob Fetch (if small enough)
      const MAX_SIZE = 25 * 1024 * 1024;
      if (file.size_bytes < MAX_SIZE) {
        blobPromise = apiFetch(`/files/${file.id}/download`)
          .then(res => res.ok ? res.blob() : null)
          .then(blob => {
            if (blob) {
              const mime = getMimeType(file.name);
              const sFile = new File([blob], file.name, { type: mime });
              const data = { files: [sFile], title: file.name, text: file.name };
              if (navigator.canShare && navigator.canShare(data)) {
                fileShareData = data;
              }
            }
          })
          .catch(e => console.warn("Blob fetch failed", e));
      }

      await linkPromise; // Wait for link first as fallback

      // 4. Copy Handler
      copyBtn.onclick = async () => {
        try {
          if (shareUrl) {
            await navigator.clipboard.writeText(shareUrl);
            copyBtn.innerText = "Copied!";
            setTimeout(() => copyBtn.innerText = "Copy", 2000);
            showToast("Copied");
          }
        } catch (e) { showToast("Copy failed", "danger"); }
      };

      if (nativeContainer) nativeContainer.classList.remove('hidden');

      // 4. Copy Handler
      copyBtn.onclick = () => {
        input.select();
        navigator.clipboard.writeText(input.value);
        showToast("Link nusxalandi", "success");
      };

      if (nativeContainer && navigator.share) nativeContainer.classList.remove('hidden');

      // 5. App Handlers
      // Improved Mobile Check
      const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
        (navigator.userAgent.includes('Mac') && "ontouchend" in document);

      const handleAppShare = async (appName, fallbackUrl) => {
        // Desktop -> Link Immediately
        if (!isMobile) {
          if (fallbackUrl.startsWith('http')) window.open(fallbackUrl, '_blank');
          else window.location.href = fallbackUrl;
          return;
        }

        // Mobile -> File Logic (Wait if downloading)
        if (fileShareData && navigator.share) {
          try {
            await navigator.share(fileShareData);
            return;
          } catch (e) { }
        } else if (blobPromise) {
          showToast(`Fayl yuklanmoqda... Kuting va qayta bosing.`, "info");
        } else {
          // Fallback to link if blob failed
          window.location.href = fallbackUrl;
        }
      };

      const tgBtn = document.getElementById('btn-share-tg');
      if (tgBtn) {
        tgBtn.onclick = () => {
          const tgUrl = `tg://msg?text=${encodeURIComponent(file.name + '\n' + shareUrl)}`;
          handleAppShare("Telegram", tgUrl);
        };
      }

      const waBtn = document.getElementById('btn-share-wa');
      if (waBtn) {
        waBtn.onclick = () => {
          const text = encodeURIComponent(`Shared file: ${file.name}\n${shareUrl}`);
          const waUrl = `whatsapp://send?text=${text}`;
          handleAppShare("WhatsApp", waUrl);
        };
      }

      const mailBtn = document.getElementById('btn-share-mail');
      if (mailBtn) {
        mailBtn.onclick = () => {
          const subject = encodeURIComponent(`Shared file: ${file.name}`);
          const body = encodeURIComponent(`Here is the file: ${shareUrl}`);
          const mailUrl = `mailto:?subject=${subject}&body=${body}`;
          handleAppShare("Mail", mailUrl);
        };
      }

      const btBtn = document.getElementById('btn-share-bt');
      if (btBtn) {
        btBtn.onclick = () => {
          handleAppShare("Bluetooth", shareUrl);
        };
      }

      if (nativeBtn) {
        nativeBtn.onclick = () => {
          handleAppShare("System", shareUrl);
        };
      }

    } catch (e) {
      console.error("Share Init Error", e);
      showToast("Failed to init share", "danger");
      closeModal();
    }
  })();
}

async function performBulkAction(action) {
  const currentLang = localStorage.getItem('dkz_lang') || 'uz';
  const dict = translations[currentLang];
  const ids = Array.from(selectedIds);
  if (ids.length === 0) return;

  const files = filesData.filter(f => ids.includes(f.id) && f.type !== 'folder').map(f => f.id);
  const folders = filesData.filter(f => ids.includes(f.id) && f.type === 'folder').map(f => f.id);

  try {
    if (action === 'delete') {
      await apiFetch('/bulk/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files, folders })
      });
      showToast(dict.moved_toast.replace('{count}', ids.length), 'danger');
    } else if (action === 'restore') {
      await apiFetch('/bulk/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files, folders })
      });
      showToast(dict.toast_restored);
    } else if (action === 'permanent-delete') {
      await apiFetch('/bulk/purge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files, folders })
      });
      showToast(dict.toast_perm_deleted, 'danger');
    } else if (action === 'starred') {
      const isStarredAction = !isStarred(ids[0]);
      await apiFetch('/bulk/star', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_ids: files, starred: isStarredAction })
      });
      showToast("Bulk star updated");
    }

    // Capture view before clearing to ensure we stay in Trash if that's where we are
    const wasTrash = currentView === 'trash';

    clearSelection();

    // Restore view state if it somehow got reset
    if (wasTrash) currentView = 'trash';

    await renderFiles();
    updateSidebarStorage();
  } catch (error) {
    showToast("Bulk action failed", "danger");
    console.error("Bulk action error:", error);
  }
}




// Helper Actions
function enterFolder(folderId) {
  setView('drive', folderId);
}

// Select All / Unselect All Helper
function getVisibleFileIds() {
  // Read directly from DOM to ensure we only select what is currently rendered/visible
  // This respects current search, filters, and sort order automatically.
  const rows = document.querySelectorAll('.file-row');
  return Array.from(rows).map(row => row.dataset.id).filter(id => id);
}

function areAllVisibleSelected() {
  const visibleIds = getVisibleFileIds();
  if (visibleIds.length === 0) return false;
  return visibleIds.every(id => selectedIds.has(id));
}

function toggleSelectAllVisible() {
  const visibleIds = getVisibleFileIds();
  if (visibleIds.length === 0) return;

  const allSelected = areAllVisibleSelected();

  if (allSelected) {
    // Unselect all visible
    visibleIds.forEach(id => selectedIds.delete(id));
  } else {
    // Select all visible
    visibleIds.forEach(id => selectedIds.add(id));
  }

  renderFiles();
  updateBulkBar();
}

// --- Download Manager & Progress UI ---
const DownloadManager = {
  container: document.getElementById('download-progress-container'),
  list: document.getElementById('download-list'),
  minimizeBtn: document.getElementById('minimizeDownloadBtn'),
  closeBtn: document.getElementById('closeDownloadBtn'),
  isMinimized: false,

  init() {
    if (this.minimizeBtn) {
      this.minimizeBtn.onclick = () => {
        this.isMinimized = !this.isMinimized;
        this.list.style.display = this.isMinimized ? 'none' : 'block';
        this.minimizeBtn.innerHTML = this.isMinimized ? '<i class="ph ph-plus"></i>' : '<i class="ph ph-minus"></i>';
      };
    }
    if (this.closeBtn) {
      this.closeBtn.onclick = () => {
        this.hide();
      };
    }
  },

  show() {
    if (this.container) this.container.classList.remove('hidden');
    if (this.list) this.list.style.display = this.isMinimized ? 'none' : 'block';
  },

  hide() {
    if (this.container) this.container.classList.add('hidden');
  },

  addDownload(filename) {
    this.show();
    const id = Date.now() + Math.random().toString(36).substr(2, 9);

    const item = document.createElement('div');
    item.className = 'download-item';
    item.id = `download-${id}`;

    const ext = filename.split('.').pop() || 'file';
    const iconClass = getIconClass(ext);
    const colorClass = getIconColorClass(ext);

    item.innerHTML = `
      <div class="download-icon ${colorClass}">
        <i class="${iconClass}"></i>
      </div>
      <div class="download-info">
        <div class="download-filename">${filename}</div>
        <div class="download-status-row">
          <div class="download-progress-track">
            <div class="download-progress-fill" style="width: 0%"></div>
          </div>
          <span class="download-percent">0%</span>
        </div>
      </div>
    `;

    if (this.list) this.list.prepend(item);
    return { id, element: item };
  },

  updateProgress(id, percent, loaded, total) {
    const item = document.getElementById(`download-${id}`);
    if (item) {
      const fill = item.querySelector('.download-progress-fill');
      const text = item.querySelector('.download-percent');
      if (fill) fill.style.width = `${percent}%`;
      if (text) {
        if (total > 0) {
          const loadedMB = (loaded / (1024 * 1024)).toFixed(1);
          const totalMB = (total / (1024 * 1024)).toFixed(1);
          text.textContent = `${loadedMB}/${totalMB} MB`;
        } else {
          text.textContent = `${Math.round(percent)}%`;
        }
      }
    }
  },

  markSuccess(id) {
    const item = document.getElementById(`download-${id}`);
    if (item) {
      item.classList.add('success');
      const text = item.querySelector('.download-percent');
      if (text) {
        text.textContent = 'Completed';
        text.style.color = '#34a853';
      }
    }
  },

  markError(id, msg) {
    const item = document.getElementById(`download-${id}`);
    if (item) {
      item.classList.add('error');
      const text = item.querySelector('.download-percent');
      if (text) {
        text.textContent = 'Failed';
        text.style.color = '#ea4335';
        item.title = msg;
      }
    }
  }
};

// Initialize DownloadManager
DownloadManager.init();

function download_file(fileId, type) {
  const token = localStorage.getItem('dkz_token');
  let url;
  if (type === 'folder') {
    url = `${window.API_BASE}/folders/${fileId}/download`;
  } else {
    url = `${window.API_BASE}/files/${fileId}/download`;
  }

  // Find filename from filesData
  const fileData = filesData.find(f => f.id === fileId);
  let filename = fileData ? fileData.name : 'file';

  // Add .zip extension for folders
  if (type === 'folder' && !filename.endsWith('.zip')) {
    filename = filename + '.zip';
  }

  const downloadRef = DownloadManager.addDownload(filename);

  const xhr = new XMLHttpRequest();
  xhr.open('GET', url, true);
  xhr.setRequestHeader('Authorization', `Bearer ${token}`);
  xhr.responseType = 'blob';

  xhr.onprogress = (e) => {
    if (e.lengthComputable) {
      const percent = (e.loaded / e.total) * 100;
      DownloadManager.updateProgress(downloadRef.id, percent, e.loaded, e.total);
    }
  };

  xhr.onload = () => {
    if (xhr.status >= 200 && xhr.status < 300) {
      DownloadManager.markSuccess(downloadRef.id);

      // Create download link
      const blob = xhr.response;
      const downloadUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(downloadUrl);
    } else {
      DownloadManager.markError(downloadRef.id, `Error: ${xhr.status}`);
    }
  };

  xhr.onerror = () => {
    DownloadManager.markError(downloadRef.id, 'Network error');
  };

  xhr.send();
}

// Toast Notificaton System
function showToast(message, type = 'normal') {
  let toast = document.getElementById('toast-notification');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast-notification';
    document.body.appendChild(toast);
  }

  toast.textContent = message;
  toast.className = `toast show ${type}`;

  // Reset after 3s
  setTimeout(() => {
    toast.classList.remove('show');
  }, 3000);
}


// Drag & Drop Simulation
let dragCounter = 0;
function setupDragAndDrop() {
  // Prevent defaults for whole window
  ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
    document.body.addEventListener(eventName, preventDefaults, false);
  });

  // Toggle Overlay using counter for stability
  document.body.addEventListener('dragenter', (e) => {
    if (e.dataTransfer.types && e.dataTransfer.types.includes('Files')) {
      dragCounter++;
      showDropZone();
    }
  }, false);

  document.body.addEventListener('dragleave', (e) => {
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      hideDropZone();
    }
  }, false);

  document.body.addEventListener('drop', (e) => {
    dragCounter = 0;
    handleDrop(e);
  }, false);
}

function preventDefaults(e) {
  e.preventDefault();
  e.stopPropagation();
}

function showDropZone() {
  dropZone.classList.remove('hidden');
}

function hideDropZone() {
  dropZone.classList.add('hidden');
}

function handleDrop(e) {
  hideDropZone();
  const dt = e.dataTransfer;
  const files = dt.files;

  handleFiles(files);
}

function isStarred(fileId) {
  const file = filesData.find(f => f.id === fileId);
  return file ? file.is_starred : false;
}

// --- Upload Manager & Progress UI ---
const UploadManager = {
  container: document.getElementById('upload-progress-container'),
  list: document.getElementById('upload-list'),
  minimizeBtn: document.getElementById('minimizeUploadBtn'),
  closeBtn: document.getElementById('closeUploadBtn'),
  isMinimized: false,
  activeUploads: new Map(), // id -> { xhr, file, element }

  init() {
    if (this.minimizeBtn) {
      this.minimizeBtn.onclick = () => {
        this.isMinimized = !this.isMinimized;
        this.list.style.display = this.isMinimized ? 'none' : 'block';
        this.minimizeBtn.innerHTML = this.isMinimized ? '<i class="ph ph-plus"></i>' : '<i class="ph ph-minus"></i>';
      };
    }
    if (this.closeBtn) {
      this.closeBtn.onclick = () => {
        this.hide();
      };
    }
  },

  show() {
    if (this.container) this.container.classList.remove('hidden');
    if (this.list) this.list.style.display = this.isMinimized ? 'none' : 'block';
  },

  hide() {
    if (this.container) this.container.classList.add('hidden');
  },

  addUpload(file) {
    this.show();
    const id = Date.now() + Math.random().toString(36).substr(2, 9);

    // Create UI Element
    const item = document.createElement('div');
    item.className = 'upload-item';
    item.id = `upload-${id}`;

    const iconClass = getIconClass(file.name.split('.').pop() || 'file');
    const colorClass = getIconColorClass(file.name.split('.').pop() || 'file');

    item.innerHTML = `
      <div class="upload-icon ${colorClass}">
        <i class="${iconClass}"></i>
      </div>
      <div class="upload-info">
        <div class="upload-filename">${file.name}</div>
        <div class="upload-status-row">
            <div class="upload-progress-track">
                <div class="upload-progress-fill" style="width: 0%"></div>
            </div>
            <span class="upload-percent">0%</span>
        </div>
      </div>
      <div class="upload-actions">
        <button class="upload-cancel-btn" data-upload-id="${id}" title="Cancel upload">
          <i class="ph ph-x"></i>
        </button>
      </div>
    `;

    // Add cancel button event listener
    const cancelBtn = item.querySelector('.upload-cancel-btn');
    if (cancelBtn) {
      cancelBtn.onclick = (e) => {
        e.stopPropagation();
        this.cancelUpload(id);
      };
    }

    if (this.list) this.list.prepend(item); // Newest top

    // Store in active uploads
    this.activeUploads.set(id, { file, element: item, xhr: null });

    return { id, element: item };
  },

  setXhr(id, xhr) {
    const upload = this.activeUploads.get(id);
    if (upload) {
      upload.xhr = xhr;
    }
  },

  cancelUpload(id) {
    const upload = this.activeUploads.get(id);
    if (upload && upload.xhr) {
      upload.xhr.abort();
      this.markCancelled(id);
    }
  },

  updateProgress(id, percent) {
    const item = document.getElementById(`upload-${id}`);
    if (item) {
      const fill = item.querySelector('.upload-progress-fill');
      const text = item.querySelector('.upload-percent');
      if (fill) fill.style.width = `${percent}%`;
      if (text) text.textContent = `${Math.round(percent)}%`;
    }
  },

  markSuccess(id) {
    const item = document.getElementById(`upload-${id}`);
    if (item) {
      item.classList.add('success');
      const text = item.querySelector('.upload-percent');
      const cancelBtn = item.querySelector('.upload-cancel-btn');
      if (text) {
        text.textContent = 'Completed';
        text.style.color = '#34a853';
      }
      if (cancelBtn) cancelBtn.style.display = 'none';
    }
    this.activeUploads.delete(id);
  },

  markError(id, msg) {
    const item = document.getElementById(`upload-${id}`);
    if (item) {
      item.classList.add('error');
      const text = item.querySelector('.upload-percent');
      const cancelBtn = item.querySelector('.upload-cancel-btn');
      if (text) {
        text.textContent = 'Failed';
        text.style.color = '#ea4335';
        item.title = msg;
      }
      if (cancelBtn) cancelBtn.style.display = 'none';
    }
    this.activeUploads.delete(id);
  },

  markCancelled(id) {
    const item = document.getElementById(`upload-${id}`);
    if (item) {
      item.classList.add('cancelled');
      const text = item.querySelector('.upload-percent');
      const cancelBtn = item.querySelector('.upload-cancel-btn');
      if (text) {
        text.textContent = 'Cancelled';
        text.style.color = '#f59e0b';
      }
      if (cancelBtn) cancelBtn.style.display = 'none';
    }
    this.activeUploads.delete(id);
  }
};

// Initialize UploadManager listeners
UploadManager.init();


async function handleFiles(files) {
  const currentLang = localStorage.getItem('dkz_lang') || 'uz';

  for (const file of files) {
    const uploadRef = UploadManager.addUpload(file);

    try {
      await uploadSingleFileXHR(file, uploadRef);
      UploadManager.markSuccess(uploadRef.id);
    } catch (e) {
      // Don't show error toast for cancelled uploads
      if (e.message === 'Upload cancelled') {
        UploadManager.markCancelled(uploadRef.id);
      } else {
        console.error("Upload error:", e);
        UploadManager.markError(uploadRef.id, e.message);
        showToast(`Failed to upload ${file.name}: ${e.message}`, 'danger');
      }
    }
  }

  // After all done
  await renderFiles();
  await updateSidebarStorage();
}

function uploadSingleFileXHR(file, uploadRef) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('file', file);

    if (file.webkitRelativePath) {
      formData.append('relative_path', file.webkitRelativePath);
    }

    let uploadUrl = `${window.API_BASE}/files/upload`;

    // Auth Token
    const token = localStorage.getItem('dkz_token');

    // Query params
    const params = [];
    if (currentFolderId) params.push(`folder_id=${encodeURIComponent(currentFolderId)}`);

    if (params.length > 0) {
      uploadUrl += `?${params.join('&')}`;
    }

    xhr.open('POST', uploadUrl, true);

    // Store XHR in UploadManager for cancel functionality
    UploadManager.setXhr(uploadRef.id, xhr);

    // Timeout: 2 hours for large files (up to 10GB)
    xhr.timeout = 7200000;

    // Headers
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    // Timeout handler
    xhr.ontimeout = () => reject(new Error('Upload timeout - file too large or slow connection'));

    // Progress
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const percent = (e.loaded / e.total) * 100;
        UploadManager.updateProgress(uploadRef.id, percent);
      }
    };

    // Completion
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText);
          resolve(data);
        } catch (e) {
          resolve(xhr.responseText);
        }
      } else {
        let msg = 'Upload failed';
        try {
          const err = JSON.parse(xhr.responseText);
          if (err.detail) msg = err.detail;
        } catch (e) { }
        reject(new Error(msg));
      }
    };

    xhr.onerror = (e) => {
      console.error('XHR Network Error:', e);
      reject(new Error('Network error - connection lost'));
    };

    xhr.onabort = () => {
      reject(new Error('Upload cancelled'));
    };

    xhr.send(formData);
  });
}

async function toggleSelect(id, index) {
  if (selectedIds.has(id)) {
    selectedIds.delete(id);
  } else {
    selectedIds.add(id);
  }
  lastSelectedIndex = index;
  renderFiles();
  updateBulkBar();
}

function clearSelection() {
  selectedIds.clear();
  lastSelectedIndex = null;
  renderFiles();
  updateBulkBar();
}

// function updateBulkBar() { ... } removed (duplicate)


// Language Switcher Logic
// langBtn, langList, flagImg are now cached globally

// Translation Dictionary


// Translation Dictionary
const translations = {
  en: {
    nav_my_drive: "Community Documents",
    nav_recent: "Recent",
    nav_starred: "Starred",
    nav_trash: "Trash",
    nav_storage: "Storage",
    select_all: "Select all",
    unselect_all: "Unselect all",
    storage_text: "{used} of {total} used",
    search_placeholder: "Search documents",
    header_my_drive: "Community Documents",
    empty_recent: "No recent activity",
    activity_opened: "Opened",
    activity_edited: "Edited",
    add_to_starred: "Add to Starred",
    remove_from_starred: "Remove from Starred",
    col_name: "Name",
    col_date: "Last modified",
    col_size: "File size",
    action_rename: "Rename",
    action_share: "Share",
    action_download: "Download",
    downloading_items: "Downloading...",
    action_delete: "Move to trash",
    action_restore: "Restore",
    action_permanent_delete: "Delete permanently",
    empty_trash: "Empty trash",
    confirm_empty_trash: "Empty trash? This will permanently delete all items.",
    toast_trash_emptied: "Trash emptied",
    toast_trash_empty_failed: "Failed to empty trash",
    aria_empty_trash: "Empty trash",
    drop_text: "Drop files to upload",
    menu_new_folder: "New folder",
    menu_file_upload: "File upload",
    menu_folder_upload: "Folder upload",
    menu_camera_upload: "Upload from camera",
    menu_docs: "Google Docs",
    menu_new_excel: "New Document",
    menu_sheets: "Google Sheets",
    menu_slides: "Google Slides",
    menu_forms: "Google Forms",
    sign_out: "Sign out",
    menu_settings: "Settings",
    menu_folder_access: "Folder Access",
    menu_help: "Help",
    sort_by: "Sort by",
    sort_az: "A - Z",
    sort_za: "Z - A",
    sort_newest: "Newest first",
    sort_oldest: "Oldest first",
    sort_biggest: "Biggest first",
    sort_smallest: "Smallest first",
    filter_type: "Type",
    type_folder: "Folder",
    type_word: "Word",
    type_excel: "Excel",
    type_pdf: "Pdf",
    type_ppt: "Ppt",
    type_image: "Image",
    type_video: "Movie",
    type_archive: "Archive",
    type_txt: "Txt",
    type_all: "All",
    modal_edit_profile: "Edit Profile",
    label_first_name: "First Name",
    label_last_name: "Last Name",
    placeholder_first_name: "Enter first name",
    placeholder_last_name: "Enter last name",
    header_my_drive: "Community Documents",
    btn_cancel: "Cancel",
    btn_save: "Save Changes",
    aria_theme_toggle: "Switch theme",
    toast_renamed: "File renamed successfully",
    toast_copied: "Link copied to clipboard",
    toast_deleted: "moved to trash",
    toast_restored: "Item restored",
    toast_perm_deleted: "Item deleted permanently",
    toast_profile_updated: "Profile updated successfully",
    select_item_for_details: "Select a file or folder to see details",
    type: "Type",
    size: "Size",
    storage_used: "Storage used",
    owner: "Owner",
    modified: "Modified",
    opened: "Opened",
    created: "Created",
    last_modified_by: "last modified by",
    folder: "Folder",
    activity_edited_toast: "Edited",
    selected_count: "{count} selected",
    bulk_share: "Share",
    bulk_move: "Move",
    bulk_delete: "Delete",
    bulk_restore: "Restore",
    bulk_delete_permanently: "Delete permanently",
    clear_selection: "Clear selection",
    move_to: "Move to...",
    move_here: "Move here",
    cancel: "Cancel",
    moved_toast: "Moved {count} items",
    folder_move_error: "Cannot move a folder into itself or its descendant",
    action_select: "Select",
    action_deselect: "Deselect",
    action_clear_selection: "Clear selection",
    free_space: "Free space",
    camera_mode_photo: "Photo",
    camera_mode_video: "Video",
    camera_retake: "Retake",
    camera_upload: "Upload",
    menu_new_document: "New Document"
  },
  uz: {
    nav_my_drive: "Jamiyat hujatlari",
    nav_recent: "Oxirgi amaliyot",
    nav_starred: "Tanlangan",
    nav_trash: "Savatcha",
    nav_storage: "Xotira",
    select_all: "Barchasini tanlash",
    unselect_all: "Bekor qilish",
    storage_text: "{total} dan {used} ishlatildi",
    search_placeholder: "Hujjatlarni qidirish",
    header_my_drive: "Jamiyat hujjatlari",
    empty_recent: "Oxirgi harakatlar yo'q",
    activity_opened: "Ochildi",
    activity_edited: "Tahrirlandi",
    add_to_starred: "Tanlash",
    remove_from_starred: "Tanlashni bekor qilish",
    col_name: "Nomi",
    col_date: "So'nggi o'zgarish",
    col_size: "Hajmi",
    action_rename: "Qayta nomlash",
    action_share: "Ulashish",
    action_download: "Yuklab olish",
    downloading_items: "Yuklab olinmoqda...",
    action_delete: "Chiqindi qutisiga",
    action_restore: "Qayta tiklash",
    action_permanent_delete: "Butunlay o'chirish",
    empty_trash: "Savatchani tozalash",
    confirm_empty_trash: "Savatchadagi barcha fayllar butunlay o'chiriladi. Davom etasizmi?",
    toast_trash_emptied: "Savatcha tozalandi",
    toast_trash_empty_failed: "Savatchani tozalab bo'lmadi",
    aria_empty_trash: "Savatchani tozalash",
    drop_text: "Yuklash uchun fayllarni tashlang",
    menu_new_folder: "Yangi papka",
    menu_file_upload: "Fayl yuklash",
    menu_folder_upload: "Papka yuklash",
    menu_camera_upload: "Kameradan yuklash",
    menu_docs: "Google Hujjatlar",
    menu_new_excel: "Yangi Hujjat",
    menu_sheets: "Google jadvallar",
    menu_slides: "Google taqdimotlar",
    menu_forms: "Google shakllar",
    sign_out: "Chiqish",
    menu_settings: "Sozlamalar",
    menu_folder_access: "Papkaga kirish",
    menu_help: "Yordam",
    sort_by: "Saralash",
    sort_az: "A - Z",
    sort_za: "Z - A",
    sort_newest: "Avval yangilari",
    sort_oldest: "Avval eskiri",
    sort_biggest: "Avval kattalari",
    sort_smallest: "Avval kichiklari",
    filter_type: "Tur",
    type_folder: "Papka",
    type_word: "Hujjat",
    type_excel: "Jadval",
    type_pdf: "Pdf",
    type_ppt: "Taqdimot",
    type_image: "Rasm",
    type_video: "Video",
    type_archive: "Arxiv",
    type_txt: "Matn",
    type_all: "Barchasi",
    modal_edit_profile: "Profilni tahrirlash",
    label_first_name: "Ism",
    label_last_name: "Familiya",
    placeholder_first_name: "Ismni kiriting",
    placeholder_last_name: "Familiyani kiriting",
    change_photo: "Rasmni o'zgartirish",
    btn_cancel: "Bekor qilish",
    btn_save: "Saqlash",
    aria_theme_toggle: "Mavzuni o'zgartirish",
    toast_renamed: "Fayl nomi muvaffaqiyatli o'zgartirildi",
    toast_copied: "Havola nusxalandi",
    toast_deleted: "chiqindi qutisiga tashlandi",
    toast_restored: "Fayl qayta tiklandi",
    toast_perm_deleted: "Fayl butunlay o'chirildi",
    toast_profile_updated: "Profil muvaffaqiyatli yangilandi",
    select_item_for_details: "Tafsilotlarni ko'rish uchun fayl yoki papkani tanlang",
    type: "Turi",
    size: "Hajmi",
    storage_used: "Ishlatilgan joy",
    owner: "Ega",
    modified: "O'zgartirildi",
    opened: "Ochildi",
    created: "Yaratildi",
    last_modified_by: "oxirgi marta o'zgartirgan",
    folder: "Papka",
    activity_edited_toast: "Tahrirlandi",
    selected_count: "{count} ta tanlandi",
    bulk_share: "Ulashish",
    bulk_move: "Ko'chirish",
    bulk_delete: "O'chirish",
    bulk_restore: "Tiklash",
    bulk_delete_permanently: "Butunlay o'chirish",
    clear_selection: "Tanlashni bekor qilish",
    move_to: "Ko'chirish...",
    move_here: "Shu yerga ko'chirish",
    cancel: "Bekor qilish",
    moved_toast: "{count} ta element ko'chirildi",
    folder_move_error: "Papkani o'ziga yoki ichki papkasiga ko'chirib bo'lmaydi",
    action_select: "Tanlash",
    action_deselect: "Tanlashni bekor qilish",
    action_clear_selection: "Tanlashni tozalash",
    free_space: "Bo'sh joy",
    camera_mode_photo: "Rasm",
    camera_mode_video: "Video",
    camera_retake: "Qayta olish",
    camera_upload: "Yuklash",
    menu_new_document: "Yangi Hujjat"
  },
  ru: {
    nav_my_drive: "Документы сообщества",
    nav_recent: "Недавние",
    nav_starred: "Помеченные",
    nav_trash: "Корзина",
    nav_storage: "Хранилище",
    select_all: "Выбрать все",
    unselect_all: "Снять выделение",
    storage_text: "Использовано {used} из {total}",
    search_placeholder: "Поиск документов",
    header_my_drive: "Документы сообщества",
    empty_recent: "Нет недавних действий",
    activity_opened: "Открыто",
    activity_edited: "Изменено",
    add_to_starred: "Добавить в помеченные",
    remove_from_starred: "Удалить из помеченных",
    col_name: "Имя",
    col_date: "Дата изменения",
    col_size: "Размер",
    action_rename: "Переименовать",
    action_share: "Поделиться",
    action_download: "Скачать",
    downloading_items: "Скачивание...",
    action_delete: "Удалить в корзину",
    action_restore: "Восстановить",
    action_permanent_delete: "Удалить навсегда",
    empty_trash: "Очистить корзину",
    confirm_empty_trash: "Очистить корзину? Все элементы будут удалены навсегда.",
    toast_trash_emptied: "Корзина очищена",
    toast_trash_empty_failed: "Не удалось очистить корзину",
    aria_empty_trash: "Очистить корзину",
    drop_text: "Перетащите файлы для загрузки",
    menu_new_folder: "Создать папку",
    menu_file_upload: "Загрузить файлы",
    menu_folder_upload: "Загрузить папку",
    menu_camera_upload: "Загрузить с камеры",
    menu_docs: "Google Документы",
    menu_new_excel: "Новый Документ",
    menu_sheets: "Google Таблицы",
    menu_slides: "Google Презентации",
    menu_forms: "Google Формы",
    sign_out: "Выйти",
    menu_settings: "Настройки",
    menu_folder_access: "Доступ к папкам",
    menu_help: "Справка",
    sort_by: "Сортировка",
    sort_az: "А - Я",
    sort_za: "Я - А",
    sort_newest: "Сначала новые",
    sort_oldest: "Сначала старые",
    sort_biggest: "Сначала крупные",
    sort_smallest: "Сначала мелкие",
    filter_type: "Тип",
    type_folder: "Папка",
    type_word: "Документ",
    type_excel: "Таблица",
    type_pdf: "Pdf",
    type_ppt: "Презентация",
    type_image: "Изображение",
    type_video: "Видео",
    type_archive: "Архив",
    type_txt: "Текст",
    type_all: "Все",
    modal_edit_profile: "Редактировать профиль",
    label_first_name: "Имя",
    label_last_name: "Фамилия",
    placeholder_first_name: "Введите имя",
    placeholder_last_name: "Введите фамилию",
    change_photo: "Изменить фото",
    btn_cancel: "Отмена",
    btn_save: "Сохранить",
    aria_theme_toggle: "Сменить тему",
    toast_renamed: "Файл успешно переименован",
    toast_copied: "Ссылка скопирована",
    toast_deleted: "перемещен в корзину",
    toast_restored: "Файл восстановлен",
    toast_perm_deleted: "Файл удален навсегда",
    toast_profile_updated: "Профиль успешно обновлен",
    select_item_for_details: "Выберите файл или папку, чтобы просмотреть сведения",
    type: "Тип",
    size: "Размер",
    storage_used: "Использовано места",
    owner: "Владелец",
    modified: "Изменено",
    opened: "Открыто",
    created: "Создано",
    last_modified_by: "последнее изменение выполнил(а)",
    folder: "Папка",
    activity_edited_toast: "Изменено",
    selected_count: "Выбрано: {count}",
    bulk_share: "Поделиться",
    bulk_move: "Переместить",
    bulk_delete: "Удалить",
    bulk_restore: "Восстановить",
    bulk_delete_permanently: "Удалить навсегда",
    clear_selection: "Сбросить выбор",
    move_to: "Переместить в...",
    move_here: "Переместить сюда",
    cancel: "Отмена",
    moved_toast: "Перемещено элементов: {count}",
    folder_move_error: "Нельзя переместить папку в саму себя или в ее подпапку",
    action_select: "Выбрать",
    action_deselect: "Отменить выбор",
    action_clear_selection: "Очистить выбор",
    free_space: "Свободно",
    camera_mode_photo: "Фото",
    camera_mode_video: "Видео",
    camera_retake: "Переснять",
    camera_upload: "Загрузить",
    menu_new_document: "Новый Документ"
  }
};

// Logic moved to DOMContentLoaded
// ...

function selectLang(code, flagSrc, name) {
  if (flagImg) flagImg.src = flagSrc;
  if (flagImg) flagImg.alt = name;
  localStorage.setItem('dkz_lang', code);
  if (langList) langList.classList.remove('show');
  applyTranslations(code);
}

function applyTranslations(code) {
  const dict = translations[code];
  if (!dict) return;

  const headerDriveBtn = document.getElementById('headerDriveBtn');
  if (headerDriveBtn) {
    headerDriveBtn.classList.toggle('nowrap-mobile', code === 'uz');
  }

  // Text content
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (dict[key]) el.innerHTML = dict[key];
  });

  // Placeholders
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (dict[key]) el.placeholder = dict[key];
  });

  // Aria labels
  document.querySelectorAll('[data-i18n-aria]').forEach(el => {
    const key = el.getAttribute('data-i18n-aria');
    if (dict[key]) el.setAttribute('aria-label', dict[key]);
  });

  // Dynamic Elements
  if (typeof updateBulkBar === 'function') updateBulkBar();

  // Refresh Sidebar Stats (Storage Used text)
  if (typeof refreshSidebarStats === 'function') refreshSidebarStats();

  // Re-render Views if needed
  if (currentView === 'storage' && typeof renderStorageView === 'function') {
    renderStorageView();
  } else if (currentView === 'drive' && typeof renderFiles === 'function') {
    // If we want to refresh file list (e.g. if it had translatable parts), but mainly update header/breadcrumb
    if (typeof updateBreadcrumb === 'function') updateBreadcrumb(currentFolderId);
    // Maybe re-render files if sorting/filtering dropdowns need refresh inside?
    // Actually renderFiles just uses filesData, but context menu etc are separate.
  }

  // Update Breadcrumb if visible
  if (currentView === 'drive' && typeof renderBreadcrumb === 'function' && folderPath.length > 0) {
    // Breadcrumbs
    renderBreadcrumbs();


    // Original breadcrumb call, if still needed, but renderBreadcrumbs() likely replaces it.
    // renderBreadcrumb(folderPath); // Ensure "My Drive" is translated in breadcrumb
  }

  // Update Details Panel if open
  const detailsDrawer = document.querySelector('.details-drawer');
  if (detailsDrawer && !detailsDrawer.classList.contains('hidden') && typeof renderDetails === 'function' && selectedIds.size === 1) {
    const fileId = Array.from(selectedIds)[0];
    const file = filesData.find(f => f.id === fileId);
    if (file) renderDetails(file);
  } else if (detailsDrawer && !detailsDrawer.classList.contains('hidden')) {
    // If multiple or none selected, maybe just refresh text? But renderDetails handles single file.
  }

  // Update Header Title (Redundant logic but ensures safety)
  const headerSpan = document.querySelector('#headerDriveBtn span');
  if (headerSpan) {
    const key = headerSpan.getAttribute('data-i18n');
    if (key && translations[code][key]) {
      headerSpan.innerHTML = translations[code][key];
    }
  }
}


function renderBreadcrumb() {
  const bcLine = document.getElementById('breadcrumb-line');
  if (!bcLine) return;

  if (currentView !== 'drive' || !currentFolderId) {
    bcLine.classList.remove('show');
    bcLine.innerHTML = '';
    return;
  }

  bcLine.classList.add('show');
  const path = getFolderPath(currentFolderId);
  const currentLang = localStorage.getItem('dkz_lang') || 'uz';
  const dict = translations[currentLang];

  let html = `<span class="dkz-bc-item" onclick="goBackToRoot()">${dict.nav_my_drive}</span>`;

  path.forEach((folder, index) => {
    html += `<span class="dkz-bc-separator">/</span>`;
    const isLast = index === path.length - 1;
    html += `<span class="dkz-bc-item ${isLast ? 'active' : ''}" onclick="${isLast ? '' : `enterFolder('${folder.id}')`}">${folder.name}</span>`;
  });

  bcLine.innerHTML = html;
}

function getFolderPath(folderId) {
  const path = [];
  let current = filesData.find(f => f.id === folderId);

  while (current) {
    path.unshift({ id: current.id, name: current.name });
    if (!current.parentId) break;
    current = filesData.find(f => f.id === current.parentId);
  }

  return path;
}

// Make functions available globally for HTML onclick
window.selectLang = selectLang;
window.enterFolder = enterFolder;
window.goBackToRoot = goBackToRoot;

// View Toggle Logic
const viewListBtn = document.getElementById('viewListBtn');
const viewGridBtn = document.getElementById('viewGridBtn');
const fileListContainer = document.getElementById('file-list');
const fileViewContainer = document.querySelector('.file-view-container');

function setViewMode(mode) {
  if (!fileListContainer || !fileViewContainer) return;

  if (mode === 'list') {
    fileListContainer.classList.remove('grid-view');
    fileViewContainer.classList.remove('grid-active');
    viewListBtn?.classList.add('active');
    viewGridBtn?.classList.remove('active');
  } else if (mode === 'grid') {
    fileListContainer.classList.add('grid-view');
    fileViewContainer.classList.add('grid-active');
    viewGridBtn?.classList.add('active');
    viewListBtn?.classList.remove('active');
  }
}

if (viewListBtn && viewGridBtn) {
  viewListBtn.addEventListener('click', () => setViewMode('list'));
  viewGridBtn.addEventListener('click', () => setViewMode('grid'));
}


// Dropdown Elements
const sortBtn = document.getElementById('sortBtn');
const sortDropdown = document.getElementById('sortDropdown');
const typeInputBtn = document.getElementById('typeInputBtn');
const typeDropdown = document.getElementById('typeDropdown');
const headerDriveBtn = document.getElementById('headerDriveBtn');
const headerDropdown = document.getElementById('headerDropdown');

function closeAllDropdowns() {
  if (sortDropdown) {
    sortDropdown.classList.remove('show');
    sortBtn.classList.remove('active');
  }
  if (typeDropdown) {
    typeDropdown.classList.remove('show');
    typeInputBtn.classList.remove('active');
  }
  if (headerDropdown) {
    headerDropdown.classList.remove('show');
    if (headerDriveBtn) headerDriveBtn.classList.remove('active');
  }

  if (typeof langList !== 'undefined' && langList) {
    langList.classList.remove('show');
    document.getElementById('langTgl')?.setAttribute('aria-expanded', 'false');
  }

  // Profile Dropdown
  const profileDropdown = document.getElementById('profileDropdown');
  if (profileDropdown) {
    profileDropdown.classList.add('hidden');
    document.getElementById('profileTgl')?.setAttribute('aria-expanded', 'false');
  }

  // New: Details Drawer
  const detailsDrawer = document.getElementById('details-drawer');
  if (detailsDrawer) {
    detailsDrawer.classList.add('hidden');
    isDetailsOpen = false;
  }
}

if (headerDriveBtn && headerDropdown) {
  headerDriveBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentView !== 'drive') return;
    const isShowing = headerDropdown.classList.contains('show');
    closeAllDropdowns();
    if (!isShowing) {
      headerDropdown.classList.add('show');
      headerDriveBtn.classList.add('active');
    }
  });

  headerDropdown.querySelectorAll('.menu-item').forEach(item => {
    item.addEventListener('click', async () => {
      const action = item.dataset.action;
      closeAllDropdowns();

      if (action === 'new-folder') {
        const name = prompt("New folder name:", "Untitled folder");
        if (name && name.trim()) {
          try {
            await apiFetch('/folders/', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name: name.trim(),
                parent_id: currentFolderId
              })
            });
            showToast('Folder created successfully');
            renderFiles();
          } catch (err) {
            console.error(err);
            showToast('Failed to create folder: ' + err.message, 'error');
          }
        }
      } else if (action === 'new-document') {
        createAndOpenWordDoc();
      } else if (action === 'new-excel') {
        createAndOpenExcelDoc();
      } else if (action === 'file-upload') {
        const fileInput = document.getElementById('fileInput');
        if (fileInput) {
          fileInput.value = ''; // Reset
          fileInput.click();
        }
      } else if (action === 'folder-upload') {
        if (folderInput) {
          folderInput.value = ''; // Reset
          folderInput.click();
        }
      }
    });
  });
}

// Global listen for folder input
const globalFolderInput = document.getElementById('folderInput');
if (globalFolderInput) {
  globalFolderInput.addEventListener('change', (e) => {
    handleFiles(e.target.files);
  });
}

// Global listen for file input (all file types including ZIP)
const globalFileInput = document.getElementById('fileInput');
if (globalFileInput) {
  globalFileInput.addEventListener('change', (e) => {
    handleFiles(e.target.files);
  });
}

// Search & Filter Listeners
function setupSearchAndFilters() {
  const searchInput = document.querySelector('.search-bar input');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      currentSearchQuery = e.target.value;
      renderFiles();
    });
  }

  if (sortBtn && sortDropdown) {
    sortBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isShowing = sortDropdown.classList.contains('show');
      closeAllDropdowns();
      if (!isShowing) {
        sortDropdown.classList.add('show');
        sortBtn.classList.add('active');
      }
    });

    sortDropdown.querySelectorAll('.dropdown-item').forEach(item => {
      item.addEventListener('click', () => {
        closeAllDropdowns();
        sortDropdown.querySelectorAll('.dropdown-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');

        const itemSpan = item.querySelector('span');
        const btnSpan = sortBtn.querySelector('span');
        if (itemSpan && btnSpan) {
          const i18nKey = itemSpan.getAttribute('data-i18n');
          btnSpan.setAttribute('data-i18n', i18nKey);

          // Update State & Render
          currentSortMode = i18nKey;
          renderFiles();

          applyTranslations(localStorage.getItem('dkz_lang') || 'uz');
        }
      });
    });
  }

  if (typeInputBtn && typeDropdown) {
    typeInputBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isShowing = typeDropdown.classList.contains('show');
      closeAllDropdowns();
      if (!isShowing) {
        typeDropdown.classList.add('show');
        typeInputBtn.classList.add('active');
      }
    });

    typeDropdown.querySelectorAll('.dropdown-item').forEach(item => {
      item.addEventListener('click', () => {
        closeAllDropdowns();
        typeDropdown.querySelectorAll('.dropdown-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');

        const itemSpan = item.querySelector('span');
        const btnSpan = typeInputBtn.querySelector('span');
        if (itemSpan && btnSpan) {
          const i18nKey = itemSpan.getAttribute('data-i18n');
          btnSpan.setAttribute('data-i18n', i18nKey);

          // Update State & Render
          currentFilterType = i18nKey; // e.g., 'type_folder', 'type_pdf'
          renderFiles();

          applyTranslations(localStorage.getItem('dkz_lang') || 'uz');
        }
      });
    });
  }
}

document.addEventListener('click', (e) => {
  const elements = [
    sortBtn, sortDropdown,
    typeInputBtn, typeDropdown,
    headerDriveBtn, headerDropdown,
    document.getElementById('profileDropdown'), document.getElementById('profileTgl'),
    document.getElementById('langTgl'), document.getElementById('langList'),
    document.getElementById('infoBtn'), document.getElementById('details-drawer')
  ];
  if (!elements.some(el => el && el.contains(e.target))) {
    closeAllDropdowns();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeAllDropdowns();
    const sidebar = document.getElementById('sidebarDrawer');
    if (sidebar && sidebar.classList.contains('is-open')) {
      sidebar.classList.remove('is-open');
      document.getElementById('sidebarOverlay')?.classList.remove('active');
      document.body.classList.remove('dkz-no-scroll');
    }
  }
});

// Theme Toggle Logic
function initTheme() {
  const savedTheme = localStorage.getItem('dkz_theme') || 'light';
  applyTheme(savedTheme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('dkz_theme', theme);

  const themeIcon = document.getElementById('themeIcon');
  const themeTgl = document.getElementById('themeTgl');

  if (themeIcon) {
    themeIcon.className = theme === 'dark' ? 'ph-fill ph-moon' : 'ph ph-sun';
  }
  if (themeTgl) {
    themeTgl.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }
}

function toggleTheme() {
  const currentTheme = document.documentElement.getAttribute('data-theme') || 'light';
  const newTheme = currentTheme === 'light' ? 'dark' : 'light';
  applyTheme(newTheme);
}

// Listen for toggle click
document.getElementById('themeTgl')?.addEventListener('click', toggleTheme);

// Profile Toggle
// profileTgl, profileDropdown are now cached globally

if (profileTgl && profileDropdown) {
  profileTgl.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = profileDropdown.classList.contains('hidden');
    closeAllDropdowns();
    if (isHidden) {
      profileDropdown.classList.remove('hidden');
      profileTgl.setAttribute('aria-expanded', 'true');
    } else {
      profileTgl.setAttribute('aria-expanded', 'false');
    }
  });
}

// Sign Out Redirect
const signOutBtn = document.getElementById('signOutBtn');
if (signOutBtn) {
  signOutBtn.addEventListener('click', () => {
    localStorage.removeItem('dkz_auth');
    window.location.replace('auth.html');
  });
}

// --- File Details Panel Logic ---
// infoBtn, detailsDrawer, detailsContent, closeDetailsBtn are now cached globally

function toggleDetails() {
  const isShowing = !detailsDrawer.classList.contains('hidden');
  closeAllDropdowns();
  if (!isShowing) {
    detailsDrawer.classList.remove('hidden');
    isDetailsOpen = true;
    renderDetails();
  } else {
    isDetailsOpen = false;
  }
}

function renderDetails() {
  if (!detailsContent) return;
  const currentLang = localStorage.getItem('dkz_lang') || 'en';
  const dict = translations[currentLang];

  if (!activeFileId) {
    detailsContent.innerHTML = `<div class="details-empty-state">${dict.select_item_for_details}</div>`;
    return;
  }

  const file = filesData.find(f => f.id === activeFileId);

  if (!file) {
    detailsContent.innerHTML = `<div class="details-empty-state">${dict.select_item_for_details}</div>`;
    return;
  }

  // Get "Opened" date from dkz_recent
  const recentItems = getRecentItems();
  const recentInfo = recentItems.find(i => i.id === file.id && i.lastActivityAt === 'opened');
  const openedDate = recentInfo ? new Date(recentInfo.lastActivityAt).toLocaleString() : '—';

  const iconClass = getIconClass(file.type);
  const colorClass = getIconColorClass(file.type);
  let iconHtml = file.type === 'folder'
    ? `<img src="assets/images/folder.svg" alt="Folder" class="custom-folder-icon">`
    : `<i class="ph-fill ${iconClass}"></i>`;

  const sizeVal = file.type === 'folder' ? '—' : file.size;
  const modifiedBy = file.owner || 'me'; // Mock user

  detailsContent.innerHTML = `
    <div class="details-item-icon ${colorClass}">${iconHtml}</div>
    <div class="details-item-name">${file.name}</div>
    <div class="details-section">
      <div class="details-row">
        <span class="details-label">${dict.type}</span>
        <span class="details-value">${file.type === 'folder' ? dict.folder : file.type.toUpperCase()}</span>
      </div>
      <div class="details-row">
        <span class="details-label">${dict.size}</span>
        <span class="details-value">${sizeVal}</span>
      </div>
      <div class="details-row">
        <span class="details-label">${dict.storage_used}</span>
        <span class="details-value">${sizeVal}</span>
      </div>
      <div class="details-row">
        <span class="details-label">${dict.owner}</span>
        <span class="details-value">${file.owner || 'me'}</span>
      </div>
      <div class="details-row">
        <span class="details-label">${dict.modified}</span>
        <span class="details-value">${file.date}, ${dict.last_modified_by} ${modifiedBy}</span>
      </div>
      <div class="details-row">
        <span class="details-label">${dict.opened}</span>
        <span class="details-value">${openedDate}</span>
      </div>
      <div class="details-row">
        <span class="details-label">${dict.created}</span>
        <span class="details-value">${file.createdAt || file.date}</span>
      </div>
    </div>
  `;
}

if (infoBtn) infoBtn.addEventListener('click', toggleDetails);
if (closeDetailsBtn) closeDetailsBtn.addEventListener('click', () => {
  isDetailsOpen = false;
  detailsDrawer.classList.add('hidden');
});

// ESC key to close
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isDetailsOpen) {
    isDetailsOpen = false;
    detailsDrawer.classList.add('hidden');
  }
});

// Profile Edit Modal Logic
const profileEditModal = document.getElementById('profileEditModal');
const closeProfileModalBtn = document.getElementById('closeProfileModal');
const cancelProfileEditBtn = document.getElementById('cancelProfileEdit');
const saveProfileEditBtn = document.getElementById('saveProfileEdit');
const settingsBtn = document.getElementById('settingsBtn');
const folderAccessBtn = document.getElementById('folderAccessBtn');
const avatarInput = document.getElementById('avatarInput');
const previewAvatar = document.getElementById('previewAvatar');
const firstNameInput = document.getElementById('firstNameInput');
const lastNameInput = document.getElementById('lastNameInput');

// Elements to update on save
const profileNameEl = document.querySelector('.user-name');
const profileAvatarEl = document.getElementById('profileTgl');
const headerAvatarEl = document.querySelector('.header-avatar');

function openProfileModal() {
  if (profileEditModal) {
    profileEditModal.classList.remove('hidden');
    // Pre-fill data if needed (mock)
    if (firstNameInput && profileNameEl) {
      const names = profileNameEl.textContent.trim().split(' ');
      firstNameInput.value = names[0] || '';
      lastNameInput.value = names.slice(1).join(' ') || '';
    }
  }
}

function closeProfileModal() {
  if (profileEditModal) {
    profileEditModal.classList.add('hidden');
  }
}

if (settingsBtn) {
  settingsBtn.addEventListener('click', (e) => {
    e.preventDefault();
    openProfileModal();
  });
}

if (folderAccessBtn) {
  folderAccessBtn.addEventListener('click', (e) => {
    e.preventDefault();
    window.location.href = 'folder-access.html';
  });
}

if (closeProfileModalBtn) {
  closeProfileModalBtn.addEventListener('click', closeProfileModal);
}

if (cancelProfileEditBtn) {
  cancelProfileEditBtn.addEventListener('click', closeProfileModal);
}

// Avatar Preview
if (avatarInput) {
  avatarInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = function (e) {
        previewAvatar.innerHTML = `<img src="${e.target.result}" alt="Avatar Preview">`;
      }
      reader.readAsDataURL(file);
    }
  });
}

// Save Changes
if (saveProfileEditBtn) {
  saveProfileEditBtn.addEventListener('click', () => {
    const newFirstName = firstNameInput.value.trim();
    const newLastName = lastNameInput.value.trim();
    const fullName = `${newFirstName} ${newLastName}`.trim();

    if (fullName) {
      if (profileNameEl) profileNameEl.textContent = fullName;
    }

    // Handle Avatar Update (Mock)
    // In a real app, this would upload to server.
    // Here we just take the preview image src if it exists
    const previewImg = previewAvatar.querySelector('img');
    if (previewImg) {
      const newSrc = previewImg.src;
      // Update top bar avatar
      if (profileAvatarEl) {
        profileAvatarEl.innerHTML = `<img src="${newSrc}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">`;
        profileAvatarEl.style.backgroundColor = 'transparent'; // Remove placeholder color
      }
      // Update header avatar in dropdown
      if (headerAvatarEl) {
        headerAvatarEl.innerHTML = `<img src="${newSrc}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">`;
        headerAvatarEl.style.backgroundColor = 'transparent';
      }
    } else {
      // If no image, maybe revert to initials?
      // For now, keep as is unless logic needed
    }

    showToast('Profile updated successfully');
    closeProfileModal();
  });
}

// Close modal on click outside
if (profileEditModal) {
  profileEditModal.addEventListener('click', (e) => {
    if (e.target === profileEditModal) {
      closeProfileModal();
    }
  });
}

// Sidebar Mobile Toggle Logic
function setupMobileMenu() {
  const menuBtn = document.getElementById('mobileMenuBtn');
  const sidebar = document.getElementById('sidebarDrawer');
  const overlay = document.getElementById('sidebarOverlay');

  if (menuBtn && sidebar && overlay) {
    const openDrawer = (e) => {
      if (e) e.preventDefault();
      sidebar.classList.add('is-open');
      overlay.classList.add('active');
      document.body.classList.add('dkz-no-scroll');
    };

    const closeDrawer = (e) => {
      if (e) e.preventDefault();
      sidebar.classList.remove('is-open');
      overlay.classList.remove('active');
      document.body.classList.remove('dkz-no-scroll');
    };

    // Toggle on hamburger click
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation(); // Avoid triggering document click
      if (sidebar.classList.contains('is-open')) {
        closeDrawer();
      } else {
        openDrawer();
      }
    });

    // Close on overlay click
    overlay.addEventListener('click', closeDrawer);

    // Close on navigation item click
    sidebar.querySelectorAll('.nav-item').forEach(item => {
      item.addEventListener('click', closeDrawer);
    });

    // Close on ESC key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeDrawer();
      }
    });

    // Handle outside clicks without breaking existing dropdown logic
    document.addEventListener('click', (e) => {
      if (sidebar.classList.contains('is-open')) {
        const isClickInsideSidebar = sidebar.contains(e.target);
        const isClickOnMenuBtn = menuBtn.contains(e.target);

        if (!isClickInsideSidebar && !isClickOnMenuBtn) {
          closeDrawer();
        }
      }
    });

    console.log("Mobile menu initialized with IDs: mobileMenuBtn, sidebarDrawer, sidebarOverlay");
  } else {
    console.warn("Mobile menu elements not found. Check index.html for IDs.");
  }
}

// Initialize Mobile Menu
setupMobileMenu();

// --- Multi-Select Helpers ---

function toggleSelect(id, index) {
  if (selectedIds.has(id)) {
    selectedIds.delete(id);
    if (lastSelectedIndex === index) lastSelectedIndex = null;
  } else {
    selectedIds.add(id);
    lastSelectedIndex = index;
  }

  // Selection mode state variables removed.

  updateBulkBar();
  renderFiles();
}

function selectOnly(id, index) {
  selectedIds.clear();
  selectedIds.add(id);
  lastSelectedIndex = index;

  // Row click selection toggle logic removed.

  updateBulkBar();
  renderFiles();
}

function selectRange(startIndex, endIndex, visibleIds) {
  if (startIndex === null) {
    toggleSelect(visibleIds[endIndex], endIndex);
    return;
  }

  const start = Math.min(startIndex, endIndex);
  const end = Math.max(startIndex, endIndex);

  for (let i = start; i <= end; i++) {
    selectedIds.add(visibleIds[i]);
  }
  updateBulkBar();
  renderFiles();
}

function clearSelection() {
  selectedIds.clear();
  lastSelectedIndex = null;

  // Selection logic now independent of mode triggers.

  updateBulkBar();
  renderFiles();
}

function getVisibleFileIds() {
  const rows = Array.from(fileListEl.querySelectorAll('.file-row'));
  return rows.map(r => r.dataset.id);
}

// Bulk Action Handler
async function performBulkAction(action) {
  const ids = Array.from(selectedIds);
  if (ids.length === 0) return;

  const currentLang = localStorage.getItem('dkz_lang') || 'uz';
  const dict = translations[currentLang];

  if (action === 'share') {
    if (ids.length >= 1) {
      // Open for the first valid file found (satisfies "must open")
      const file = filesData.find(f => f.id === ids[0]);
      if (file) openShareModal(file);
    }
  }
  else if (action === 'delete' || action === 'permanent-delete' || action === 'restore') {
    // Reuse single action logic loop or specific bulk endpoint if available
    // For now, iterate and call endpoints
    if (!confirm(dict ? (dict.confirm_bulk_action || "Are you sure?") : "Are you sure?")) return;

    let successCount = 0;
    for (const id of ids) {
      try {
        const item = filesData.find(f => f.id === id);
        if (!item) continue;

        let url = '';
        let method = 'DELETE';

        if (action === 'restore') {
          method = 'POST';
          url = item.type === 'folder'
            ? `/folders/trash/${id}/restore`
            : `/files/trash/${id}/restore`;
        } else if (action === 'permanent-delete') {
          method = 'DELETE';
          url = item.type === 'folder'
            ? `/folders/trash/${id}`
            : `/files/trash/${id}`;
        } else {
          // Default soft delete
          method = 'DELETE';
          url = item.type === 'folder'
            ? `/folders/${id}`
            : `/files/${id}`;
        }

        const res = await apiFetch(url, { method });
        if (res.ok) successCount++;
      } catch (e) { console.error(e); }
    }

    if (successCount > 0) {
      showToast(`${action} completed for ${successCount} items`);
      clearSelection();
      renderFiles();
      if (typeof refreshSidebarStats === 'function') refreshSidebarStats();
    }
  }
}

function updateBulkBar() {
  const bar = document.getElementById('bulk-bar');
  if (!bar) return;

  if (selectedIds.size === 0) {
    bar.classList.add('hidden');
    document.body.classList.remove('any-selected');
    return;
  }

  document.body.classList.add('any-selected');
  bar.classList.remove('hidden');

  const currentLang = localStorage.getItem('dkz_lang') || 'uz';
  const dict = translations[currentLang];
  const countText = dict.selected_count.replace('{count}', selectedIds.size);

  let actionsHtml = '';
  if (currentView === 'trash') {
    actionsHtml = `
      <button type="button" class="bulk-btn" onclick="performBulkAction('restore')">
        <i class="ph ph-arrow-u-up-left"></i>
        <span>${dict.bulk_restore}</span>
      </button>
      <button type="button" class="bulk-btn text-danger" onclick="performBulkAction('permanent-delete')">
        <i class="ph ph-x-circle"></i>
        <span>${dict.bulk_delete_permanently}</span>
      </button>
    `;
  } else {
    actionsHtml = `
      <button type="button" class="bulk-btn" onclick="performBulkAction('share')">
        <i class="ph ph-share-network"></i>
        <span>${dict.bulk_share}</span>
      </button>
      <button type="button" class="bulk-btn" onclick="openMoveModal()">
        <i class="ph ph-folder-notch-open"></i>
        <span>${dict.bulk_move}</span>
      </button>
      <button type="button" class="bulk-btn text-danger" onclick="performBulkAction('delete')">
        <i class="ph ph-trash"></i>
        <span>${dict.bulk_delete}</span>
      </button>
    `;
  }

  bar.innerHTML = `
    <div class="bulk-left">
      <button class="icon-btn" onclick="clearSelection()" style="margin-right: 8px;" title="${dict.clear_selection}">
        <i class="ph ph-x"></i>
      </button>
      <button class="icon-btn" onclick="toggleSelectAllVisible()" style="margin-right: 8px;" title="${areAllVisibleSelected() ? dict.unselect_all : dict.select_all}">
        <i class="ph ph-checks"></i>
      </button>
      <span>${countText}</span>
    </div>
    <div class="bulk-right">
      ${actionsHtml}
    </div>
  `;
}

// Global exposure for bulk actions
window.clearSelection = clearSelection;
window.performBulkAction = performBulkAction;
window.openMoveModal = openMoveModal;
window.closeMoveModal = closeMoveModal;
window.performBulkMove = performBulkMove;
window.setDestination = (id) => {
  destinationFolderId = id;
  renderMoveDestinations();
};

function openMoveModal() {
  const modal = document.getElementById('moveModal');
  if (modal) {
    modal.classList.remove('hidden');
    destinationFolderId = null; // Start at root
    renderMoveDestinations();
  }
}

function closeMoveModal() {
  const modal = document.getElementById('moveModal');
  if (modal) modal.classList.add('hidden');
}

function renderMoveDestinations() {
  const listEl = document.getElementById('move-folder-list');
  const titleEl = document.getElementById('move-modal-title');
  if (!listEl) return;

  const currentLang = localStorage.getItem('dkz_lang') || 'uz';
  const dict = translations[currentLang];

  // Title
  if (titleEl) {
    if (!destinationFolderId) {
      titleEl.innerHTML = dict.nav_my_drive;
    } else {
      const folder = filesData.find(f => f.id === destinationFolderId);
      titleEl.innerHTML = folder ? folder.name : dict.nav_my_drive;
    }
  }

  listEl.innerHTML = '';

  // Back button if not root
  if (destinationFolderId) {
    const backBtn = document.createElement('div');
    backBtn.className = 'move-folder-item back';
    backBtn.innerHTML = `
      <i class="ph ph-arrow-left"></i>
      <span>..</span>
    `;
    backBtn.onclick = () => {
      const current = filesData.find(f => f.id === destinationFolderId);
      destinationFolderId = current ? (current.parentId || null) : null;
      renderMoveDestinations();
    };
    listEl.appendChild(backBtn);
  }

  // List folders in current destination
  const folders = filesData.filter(f => f.type === 'folder' && (f.parentId || null) === destinationFolderId);
  folders.forEach(folder => {
    // Basic skip: if this folder is among selected, we can't move into it anyway (validation does more)
    if (selectedIds.has(folder.id)) return;

    const item = document.createElement('div');
    item.className = 'move-folder-item';
    item.innerHTML = `
      <i class="ph-fill ph-folder"></i>
      <span>${folder.name}</span>
      <i class="ph ph-caret-right"></i>
    `;
    item.onclick = () => {
      destinationFolderId = folder.id;
      renderMoveDestinations();
    };
    listEl.appendChild(item);
  });
}

function isDescendant(parentFolderId, possibleChildId) {
  let current = filesData.find(f => f.id === possibleChildId);
  while (current && current.parentId) {
    if (current.parentId === parentFolderId) return true;
    current = filesData.find(f => f.id === current.parentId);
  }
  return false;
}

async function performBulkMove() {
  const currentLang = localStorage.getItem('dkz_lang') || 'uz';
  const dict = translations[currentLang];

  const ids = Array.from(selectedIds);
  let moveCount = 0;

  try {
    for (const id of ids) {
      const item = filesData.find(f => f.id === id);
      if (!item) continue;

      if (item.type === 'folder') {
        if (id === destinationFolderId || isDescendant(id, destinationFolderId)) continue;
        await apiFetch(`/folders/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parent_id: destinationFolderId })
        });
      } else {
        await apiFetch(`/files/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folder_id: destinationFolderId })
        });
      }
      moveCount++;
    }

    if (moveCount > 0) {
      showToast(dict.moved_toast.replace('{count}', moveCount));
      clearSelection();
      renderFiles();
      closeMoveModal();
    }
  } catch (e) {
    showToast("Move failed", "danger");
  }
}

// Keyboard Shortcuts
document.addEventListener('keydown', (e) => {
  // Ignore if typing in input
  const isInput = ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName) || document.activeElement.isContentEditable;
  if (isInput) return;

  if (e.key === 'Escape') {
    if (selectedIds.size > 0) {
      clearSelection();
    }
  }
});

// --- Breadcrumb Logic ---
const folderCache = new Map();
let folderPath = [];

async function updateBreadcrumb(folderId) {
  const bcLine = document.getElementById('breadcrumb-line');
  const headerBtn = document.getElementById('headerDriveBtn');
  if (!bcLine) return;

  // Only show in Drive view
  if (currentView !== 'drive') {
    bcLine.classList.remove('show');
    bcLine.innerHTML = '';
    if (headerBtn) headerBtn.style.display = '';
    return;
  }

  // If root
  if (!folderId) {
    const lang = localStorage.getItem('dkz_lang') || 'uz';
    const rootName = translations[lang] ? (translations[lang].nav_my_drive || "My Drive") : "My Drive";
    folderPath = [{ id: null, name: rootName }];
    bcLine.classList.remove('show');
    if (headerBtn) headerBtn.style.display = '';
    return;
  }

  // Deep folder
  // Header remains visible as per user request
  // if (headerBtn) headerBtn.style.display = 'none'; 
  if (headerBtn) headerBtn.style.display = '';
  bcLine.classList.add('show');

  let path = [];
  let currId = folderId;
  let safety = 0;

  while (currId && safety < 10) {
    if (folderCache.has(currId)) {
      const f = folderCache.get(currId);
      path.unshift({ id: f.id, name: f.name });
      currId = f.parent_id;
    } else {
      try {
        const res = await apiFetch(`/folders/${currId}`);
        if (!res.ok) {
          // If 404 or other error, break to avoid infinite loop
          break;
        }
        const f = await res.json();
        folderCache.set(f.id, { id: f.id, name: f.name, parent_id: f.parent_id });
        path.unshift({ id: f.id, name: f.name });
        currId = f.parent_id;
      } catch (e) {
        console.error("Breadcrumb fetch error", e);
        break;
      }
    }
    safety++;
  }

  const lang = localStorage.getItem('dkz_lang') || 'uz';
  const rootName = translations[lang] ? (translations[lang].nav_my_drive || "My Drive") : "My Drive";
  path.unshift({ id: null, name: rootName });

  folderPath = path;
  renderBreadcrumb(path);
}

function renderBreadcrumb(path) {
  const bcLine = document.getElementById('breadcrumb-line');
  if (!bcLine) return;

  bcLine.innerHTML = '';

  // If path has only 1 item (Root), do not show breadcrumbs
  if (path.length <= 1) {
    bcLine.classList.remove('show');
    bcLine.style.display = 'none';
    return;
  }

  // Otherwise show
  bcLine.classList.add('show');
  bcLine.style.display = '';

  path.forEach((segment, index) => {
    // Determine if this is the first item (Home/My Drive)
    const isHome = index === 0;

    if (index > 0) {
      const sep = document.createElement('i');
      sep.className = 'ph-bold ph-caret-right dkz-bc-separator';
      bcLine.appendChild(sep);
    }

    const el = document.createElement('div');
    el.className = 'dkz-bc-item';

    // Render content
    if (isHome) {
      // Simple Home Icon (Folder Only)
      const wrapper = document.createElement('div');
      wrapper.className = 'bc-home-icon-wrapper';

      const homeIcon = document.createElement('i');
      homeIcon.className = 'ph-fill ph-house';
      // Keep icon size consistent with previous folder icon
      homeIcon.style.fontSize = '28px';
      homeIcon.style.color = '#5f6368';

      wrapper.appendChild(homeIcon);
      el.appendChild(wrapper);
      el.title = segment.name;

    } else {
      el.textContent = segment.name;
    }

    if (index === path.length - 1) {
      el.classList.add('active');
    }

    el.onclick = (e) => {
      if (e) e.stopPropagation();

      // If it's the home icon (index 0), go to root and confirm breadcrumb hides
      if (isHome) {
        // Explicitly pass null for root to avoid any ambiguity
        setView('drive', null);
      } else if (segment.id !== currentFolderId) {
        setView('drive', segment.id);
      }
    };

    bcLine.appendChild(el);
  });

  if (path.length > 0) {
    requestAnimationFrame(() => {
      bcLine.scrollLeft = bcLine.scrollWidth;
    });
  }
}

// Alias for compatibility with language switcher
window.renderBreadcrumbs = function () {
  if (typeof renderBreadcrumb === 'function') {
    renderBreadcrumb(folderPath);
  }
};

// --- User Profile Integration ---

async function fetchUserProfile() {
  try {
    const response = await apiFetch('/auth/me');
    if (response && response.ok) {
      const user = await response.json();
      renderUserProfile(user);
    }
  } catch (error) {
    console.error("Failed to fetch user profile", error);
  }
}

function renderUserProfile(user) {
  if (!user) return;

  const name = user.full_name || user.username;
  const initial = name.charAt(0).toUpperCase();
  const folderAccessMenuItem = document.getElementById('folderAccessMenuItem');
  if (folderAccessMenuItem) {
    if (user.role === 'superadmin') {
      folderAccessMenuItem.classList.remove('hidden');
    } else {
      folderAccessMenuItem.classList.add('hidden');
    }
  }

  // Update Username in Menu
  const nameEls = document.querySelectorAll('.user-name');
  nameEls.forEach(el => el.textContent = name);

  // Update Avatar (Header and Menu)
  const avatars = document.querySelectorAll('.user-avatar, .header-avatar');
  avatars.forEach(avatar => {
    // If we had image URL support:
    // if (user.avatar_url) { ... } else {
    avatar.textContent = initial;
    // }
  });
}

function handleLogout() {
  localStorage.removeItem('dkz_token');
  window.location.replace('auth.html');
}

// --- Camera Upload Functionality ---

const cameraModal = document.getElementById('cameraModal');
const closeCameraModal = document.getElementById('closeCameraModal');
const cameraVideo = document.getElementById('cameraVideo');
const cameraCanvas = document.getElementById('cameraCanvas');
const previewVideo = document.getElementById('previewVideo');
const cameraPreviewContainer = document.getElementById('cameraPreviewContainer');
const captureBtn = document.getElementById('captureBtn');
const retakeBtn = document.getElementById('retakeBtn');
const uploadCaptureBtn = document.getElementById('uploadCaptureBtn');
const modePhotoBtn = document.getElementById('modePhoto');
const modeVideoBtn = document.getElementById('modeVideo');
const postCaptureActions = document.getElementById('postCaptureActions');
const switchCameraBtn = document.getElementById('switchCameraBtn');

let mediaStream = null;
let currentCameraMode = 'photo'; // 'photo' or 'video'
let currentFacingMode = 'environment'; // default to rear
let mediaRecorder = null;
let recordedChunks = [];
let capturedBlob = null;
let isRecording = false;

function ensurePlaysInline(videoEl) {
  if (!videoEl) return;
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) {
    videoEl.setAttribute('playsinline', '');
    videoEl.playsInline = true;
  }
}

// Initialize Camera Action Listener
// Note: The generic headerDropdown listener might conflict or we can just double-bind.
// Since the generic one checks for 'new-folder', 'file-upload', etc., it won't handle 'camera-upload'.
// We add a specific listener here.
const cameraUploadItems = document.querySelectorAll('[data-action="camera-upload"]');
cameraUploadItems.forEach(item => {
  item.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeAllDropdowns();
    openCameraModal();
  });
});

async function openCameraModal() {
  if (!cameraModal) return;
  cameraModal.classList.remove('hidden');
  resetCameraState();
  await startCamera();
}

function closeCameraModalFunc() {
  stopCamera();
  if (cameraModal) cameraModal.classList.add('hidden');
}

if (switchCameraBtn) {
  switchCameraBtn.addEventListener('click', () => {
    currentFacingMode = currentFacingMode === 'user' ? 'environment' : 'user';
    stopCamera();
    startCamera();
  });
}

if (closeCameraModal) closeCameraModal.addEventListener('click', closeCameraModalFunc);

// Switch Modes
if (modePhotoBtn) modePhotoBtn.addEventListener('click', () => switchCameraMode('photo'));
if (modeVideoBtn) modeVideoBtn.addEventListener('click', () => switchCameraMode('video'));

function switchCameraMode(mode) {
  currentCameraMode = mode;
  if (modePhotoBtn) modePhotoBtn.classList.toggle('active', mode === 'photo');
  if (modeVideoBtn) modeVideoBtn.classList.toggle('active', mode === 'video');

  // Animate mode slider
  const modeSlider = document.querySelector('.mode-slider');
  if (modeSlider) {
    modeSlider.style.transform = mode === 'video' ? 'translateX(100%)' : 'translateX(0)';
  }

  resetCameraState();
  stopCamera();
  startCamera();
}

async function startCamera() {
  if (!cameraVideo) return;
  ensurePlaysInline(cameraVideo);

  const constraints = {
    video: {
      facingMode: currentFacingMode,
      width: { ideal: 1920 },
      height: { ideal: 1080 }
    },
    audio: currentCameraMode === 'video'
  };

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    cameraVideo.srcObject = mediaStream;

    // Apply mirroring only for front camera
    if (currentFacingMode === 'user') {
      cameraVideo.classList.add('mirrored');
    } else {
      cameraVideo.classList.remove('mirrored');
    }

    // Play is needed for some browsers to start stream
    cameraVideo.play().catch(e => console.error("Video play error:", e));

    cameraVideo.classList.remove('hidden');
    if (cameraPreviewContainer) cameraPreviewContainer.classList.add('hidden');
    if (cameraCanvas) cameraCanvas.classList.add('hidden');
  } catch (err) {
    console.warn("Camera access failed for mode:", currentFacingMode, err);

    // Fallback logic: if environment fails, try user
    if (currentFacingMode === 'environment') {
      console.log("Falling back to user camera...");
      currentFacingMode = 'user';
      return startCamera();
    }

    showToast("Camera access denied: " + err.message, 'danger');
    closeCameraModalFunc();
  }
}

function stopCamera() {
  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }
}

function resetCameraState() {
  capturedBlob = null;
  recordedChunks = [];
  isRecording = false;
  if (cameraVideo) cameraVideo.classList.remove('hidden');
  if (cameraCanvas) cameraCanvas.classList.add('hidden');
  if (cameraPreviewContainer) cameraPreviewContainer.classList.add('hidden');
  if (postCaptureActions) postCaptureActions.classList.add('hidden');
  if (captureBtn) {
    captureBtn.classList.remove('hidden');
    captureBtn.classList.remove('recording');
  }
  // Reset new design elements
  const spacer = document.getElementById('captureSpacerRight');
  if (spacer) spacer.classList.remove('hidden');
  const thumbnail = document.getElementById('cameraThumbnail');
  if (thumbnail) thumbnail.classList.remove('hidden');
  const recordingTimer = document.getElementById('recordingTimer');
  if (recordingTimer) recordingTimer.classList.add('hidden');

  document.body.classList.remove('recording');
  stopRecordingTimer();
}

// Capture / Record Logic
if (captureBtn) {
  captureBtn.addEventListener('click', () => {
    if (currentCameraMode === 'photo') {
      capturePhoto();
    } else {
      toggleRecording();
    }
  });
}

function capturePhoto() {
  if (!cameraVideo || !cameraCanvas) return;

  const width = cameraVideo.videoWidth;
  const height = cameraVideo.videoHeight;
  cameraCanvas.width = width;
  cameraCanvas.height = height;
  const ctx = cameraCanvas.getContext('2d');

  // Mirror if selfie
  if (currentFacingMode === 'user') {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }

  ctx.drawImage(cameraVideo, 0, 0, width, height);

  cameraCanvas.toBlob(blob => {
    capturedBlob = blob;
    showPostCapture();
    cameraVideo.classList.add('hidden');
    cameraCanvas.classList.remove('hidden');
  }, 'image/png');
}

function toggleRecording() {
  if (!isRecording) {
    startRecording();
  } else {
    stopRecording();
  }
}

function startRecording() {
  recordedChunks = [];
  try {
    mediaRecorder = new MediaRecorder(mediaStream);
  } catch (e) {
    showToast("MediaRecorder not supported", 'danger');
    return;
  }

  mediaRecorder.ondataavailable = (e) => {
    if (e.data.size > 0) recordedChunks.push(e.data);
  };

  mediaRecorder.onstop = () => {
    capturedBlob = new Blob(recordedChunks, { type: 'video/webm' });
    showPostCapture();
    cameraVideo.classList.add('hidden');
    cameraPreviewContainer.classList.remove('hidden');
    if (previewVideo) {
      previewVideo.classList.remove('hidden');
      previewVideo.src = URL.createObjectURL(capturedBlob);
      previewVideo.controls = true;
    }
  };

  mediaRecorder.start();
  isRecording = true;
  document.body.classList.add('recording');
  if (captureBtn) captureBtn.classList.add('recording');

  // Show and start recording timer
  const recordingTimer = document.getElementById('recordingTimer');
  if (recordingTimer) {
    recordingTimer.classList.remove('hidden');
    startRecordingTimer();
  }
}

let recordingTimerInterval = null;
let recordingSeconds = 0;

function startRecordingTimer() {
  recordingSeconds = 0;
  const timeDisplay = document.querySelector('.recording-time');
  if (timeDisplay) timeDisplay.textContent = '00:00';

  recordingTimerInterval = setInterval(() => {
    recordingSeconds++;
    const mins = Math.floor(recordingSeconds / 60).toString().padStart(2, '0');
    const secs = (recordingSeconds % 60).toString().padStart(2, '0');
    if (timeDisplay) timeDisplay.textContent = `${mins}:${secs}`;
  }, 1000);
}

function stopRecordingTimer() {
  if (recordingTimerInterval) {
    clearInterval(recordingTimerInterval);
    recordingTimerInterval = null;
  }
  recordingSeconds = 0;
  const recordingTimer = document.getElementById('recordingTimer');
  if (recordingTimer) recordingTimer.classList.add('hidden');
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  isRecording = false;
  document.body.classList.remove('recording');
  if (captureBtn) captureBtn.classList.remove('recording');
  stopRecordingTimer();
}

function showPostCapture() {
  // Hide capture button and spacer, show post capture actions
  if (captureBtn) captureBtn.classList.add('hidden');
  const spacer = document.getElementById('captureSpacerRight');
  if (spacer) spacer.classList.add('hidden');
  const thumbnail = document.getElementById('cameraThumbnail');
  if (thumbnail) thumbnail.classList.add('hidden');
  if (postCaptureActions) postCaptureActions.classList.remove('hidden');
}

// Retake
if (retakeBtn) {
  retakeBtn.addEventListener('click', () => {
    resetCameraState();
    // Ensure stream is active if we stopped it (but we didn't stop it yet in logic above)
    // If we wanted to save battery we could have stopped it. 
    // Since we didn't, let's just make sure UI is reset.
    // If stream died for some reason:
    if (!mediaStream || !mediaStream.active) startCamera();
  });
}

// Upload
if (uploadCaptureBtn) {
  uploadCaptureBtn.addEventListener('click', async () => {
    if (!capturedBlob) return;

    // Generate filename
    const ext = currentCameraMode === 'photo' ? 'png' : 'webm';
    const type = currentCameraMode === 'photo' ? 'image/png' : 'video/webm';
    const now = new Date();
    const timestamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
    const filename = `Camera_${timestamp}.${ext}`;

    const file = new File([capturedBlob], filename, { type: type });

    closeCameraModalFunc(); // Close UI immediately

    // Use existing upload logic
    await handleFiles([file]);
  });
}

// --- Document Editor Functionality (Native Word) ---


async function createAndOpenWordDoc() {
  const title = "New Document";
  // Using .rtf for compatibility
  const filename = `${title}.rtf`;

  // Base64 of a valid empty .docx file (Zip structure)
  const base64Content = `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`;

  // Helper code to convert Base64 literal to Blob
  const byteCharacters = atob(base64Content);
  const byteNumbers = new Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i++) {
    byteNumbers[i] = byteCharacters.charCodeAt(i);
  }
  const byteArray = new Uint8Array(byteNumbers);
  const blob = new Blob([byteArray], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  const file = new File([blob], filename, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

  showToast("Creating document...", "info");

  try {
    // 1. Upload to Server immediately
    const formData = new FormData();
    formData.append('file', file);
    let uploadUrl = '/files/upload';
    if (currentFolderId) {
      uploadUrl += `?folder_id=${encodeURIComponent(currentFolderId)}`;
    }

    const response = await apiFetch(uploadUrl, {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      throw new Error("Upload failed");
    }

    const savedFile = await response.json();

    // 2. Refresh UI to show the new file
    await renderFiles();
    if (typeof updateSidebarStorage === 'function') updateSidebarStorage();

    // 3. Launch Word via ms-word: scheme pointing to a share URL
    const shareRes = await apiFetch(`/files/${savedFile.id}/share`, { method: 'POST' });
    const shareData = await shareRes.json();
    const fileUrl = shareData.share_url;

    console.log("Launching Word with URL:", fileUrl);
    // Note: 'ms-word:ofe|u|' tells Word to Open for Editing (ofe) from URL (u)
    window.location.href = `ms-word:ofe|u|${fileUrl}`;

    showToast("Launching Word...", "success");


  } catch (e) {
    console.error("Failed to create document", e);
    const msg = parseErrorDetail(e);
    showToast(isQuotaError(msg) ? "Not enough space" : "Failed to create document", "danger");
  }
}

async function createAndOpenExcelDoc() {
  const title = "New Excel Document";
  const filename = `${title}.xls`;

  // Minimal HTML Table disguised as XLS to ensure it opens in Excel
  const content = `
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=ProgId content=Excel.Sheet>
<meta name=Generator content="Microsoft Excel 11">
</head>
<body>
<table>
<tr><td></td></tr>
</table>
</body>
</html>`;

  const blob = new Blob([content], { type: 'application/vnd.ms-excel' });
  const file = new File([blob], filename, { type: 'application/vnd.ms-excel' });

  showToast("Creating Excel document...", "info");

  try {
    // 1. Upload to Server
    const formData = new FormData();
    formData.append('file', file);
    let uploadUrl = '/files/upload';
    if (typeof currentFolderId !== 'undefined' && currentFolderId) {
      uploadUrl += `?folder_id=${encodeURIComponent(currentFolderId)}`;
    }

    const response = await apiFetch(uploadUrl, {
      method: 'POST',
      body: formData
    });

    if (!response.ok) {
      throw new Error("Upload failed");
    }

    const savedFile = await response.json();

    // 2. Refresh UI
    if (typeof renderFiles === 'function') await renderFiles();
    if (typeof updateSidebarStorage === 'function') updateSidebarStorage();

    // 3. Open Locally
    // We call a new backend endpoint that triggers os.startfile on the server (User's PC)
    const openRes = await apiFetch(`/files/${savedFile.id}/open-local`, {
      method: 'POST'
    });

    if (!openRes.ok) {
      // Fallback: try ms-excel scheme or standard open if local fail (not expected on localhost)
      console.warn("Local open failed, trying standard open");
      open_file(savedFile.id);
    } else {
      showToast("Excel launched on device", "success");
    }

  } catch (e) {
    console.error("Failed to create/open excel", e);
    const msg = parseErrorDetail(e);
    showToast(isQuotaError(msg) ? "Not enough space" : "Failed to create Excel document", "danger");
  }
}


// ============================================
// DRAG AND DROP INITIALIZATION
// ============================================

// Drop zone is defined in HTML; setup occurs during DOMContentLoaded

