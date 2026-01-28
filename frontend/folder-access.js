const FA_DICTIONARY = {
  en: {
    fa_title: "Folder Access",
    fa_create_user: "Create User",
    fa_username: "Username",
    fa_username_ph: "Username",
    fa_password: "Password",
    fa_password_ph: "Password",
    fa_full_name: "Full name (optional)",
    fa_full_name_ph: "Full name (optional)",
    fa_role: "Role",
    fa_create_user_btn: "Create User",
    fa_select_user: "Select User",
    fa_refresh: "Refresh",
    fa_folder_permissions: "Folder Permissions",
    fa_select_all_read: "Select All View",
    fa_select_all_write: "Select All Edit",
    fa_select_user_hint: "Select a user to load folder access.",
    fa_no_folders: "No folders available.",
    fa_no_users: "No users",
    fa_read: "Read",
    fa_write: "Write",
    fa_save: "Save",
    fa_user_created: "User created",
    fa_saved: "Saved",
    fa_select_user_first: "Select a user first",
    fa_username_password_required: "Username and password required",
    fa_no_permission: "Access denied",
    fa_delete_user_btn: "Delete",
    fa_delete_confirm: "Delete selected user?",
    fa_user_deleted: "User disabled"
  },
  uz: {
    fa_title: "Papkaga kirish",
    fa_create_user: "Foydalanuvchi yaratish",
    fa_username: "Login",
    fa_username_ph: "Login",
    fa_password: "Parol",
    fa_password_ph: "Parol",
    fa_full_name: "To'liq ism (ixtiyoriy)",
    fa_full_name_ph: "To'liq ism (ixtiyoriy)",
    fa_role: "Rol",
    fa_create_user_btn: "Yaratish",
    fa_select_user: "Foydalanuvchini tanlash",
    fa_refresh: "Yangilash",
    fa_folder_permissions: "Folder ruxsatlari",
    fa_select_all_read: "Barchasiga ko'rish",
    fa_select_all_write: "Barchasiga tahrirlash",
    fa_select_user_hint: "Folder ruxsatlarini yuklash uchun foydalanuvchini tanlang.",
    fa_no_folders: "Folderlar mavjud emas.",
    fa_no_users: "Foydalanuvchi yo'q",
    fa_read: "Ko'rish",
    fa_write: "Tahrirlash",
    fa_save: "Saqlash",
    fa_user_created: "Foydalanuvchi yaratildi",
    fa_saved: "Saqlandi",
    fa_select_user_first: "Avval foydalanuvchini tanlang",
    fa_username_password_required: "Login va parol majburiy",
    fa_no_permission: "Ruxsat yo'q",
    fa_delete_user_btn: "O'chirish",
    fa_delete_confirm: "Tanlangan foydalanuvchini o'chirasizmi?",
    fa_user_deleted: "Foydalanuvchi o'chirildi"
  },
  ru: {
    fa_title: "Доступ к папкам",
    fa_create_user: "Создать пользователя",
    fa_username: "Логин",
    fa_username_ph: "Логин",
    fa_password: "Пароль",
    fa_password_ph: "Пароль",
    fa_full_name: "Полное имя (необязательно)",
    fa_full_name_ph: "Полное имя (необязательно)",
    fa_role: "Роль",
    fa_create_user_btn: "Создать",
    fa_select_user: "Выбрать пользователя",
    fa_refresh: "Обновить",
    fa_folder_permissions: "Права доступа к папкам",
    fa_select_all_read: "Выбрать все: просмотр",
    fa_select_all_write: "Выбрать все: редактирование",
    fa_select_user_hint: "Выберите пользователя, чтобы загрузить доступ к папкам.",
    fa_no_folders: "Папки отсутствуют.",
    fa_no_users: "Нет пользователей",
    fa_read: "Просмотр",
    fa_write: "Редактирование",
    fa_save: "Сохранить",
    fa_user_created: "Пользователь создан",
    fa_saved: "Сохранено",
    fa_select_user_first: "Сначала выберите пользователя",
    fa_username_password_required: "Логин и пароль обязательны",
    fa_no_permission: "Нет доступа",
    fa_delete_user_btn: "Удалить",
    fa_delete_confirm: "Удалить выбранного пользователя?",
    fa_user_deleted: "Пользователь отключен"
  }
};

let faCurrentLang = localStorage.getItem('dkz_lang') || 'uz';

function faT(key) {
  const dict = FA_DICTIONARY[faCurrentLang] || FA_DICTIONARY.uz;
  return dict[key] || FA_DICTIONARY.en[key] || key;
}

function applyTranslations() {
  document.documentElement.lang = faCurrentLang;
  document.title = `DKZcloud - ${faT('fa_title')}`;
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = faT(key);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.placeholder = faT(key);
  });
}

function showToast(message, type = 'normal') {
  let toast = document.querySelector('.fa-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'fa-toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add('show');
  toast.setAttribute('data-type', type);
  setTimeout(() => {
    toast.classList.remove('show');
  }, 2500);
}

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

  const base = window.API_BASE || '/api/v1';
  const url = endpoint.startsWith('http') ? endpoint : `${base}${endpoint}`;

  try {
    const response = await fetch(url, { ...options, headers });

    if (response.status === 401) {
      console.warn("API 401 Unauthorized:", url);
      localStorage.removeItem('dkz_token');
      localStorage.removeItem('dkz_auth');
      window.location.replace('auth.html');
      return;
    }

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`API Error[${response.status}] ${url}: `, errorText);
      if (response.status === 403) {
        const msg = extractErrorDetail(errorText) || "Access denied";
        showToast(msg, 'danger');
      } else {
        const msg = extractErrorDetail(errorText) || "Request failed";
        showToast(msg, 'danger');
      }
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

document.addEventListener('DOMContentLoaded', () => {
  faCurrentLang = localStorage.getItem('dkz_lang') || 'uz';
  applyTranslations();

  const createUserBtn = document.getElementById('faCreateUserBtn');
  const refreshBtn = document.getElementById('faRefreshBtn');
  const saveBtn = document.getElementById('faSaveBtn');
  const closeBtn = document.getElementById('faCloseBtn');
  const deleteUserBtn = document.getElementById('faDeleteUserBtn');
  const userSelect = document.getElementById('faUserSelect');
  const folderList = document.getElementById('faFolderList');
  const selectAllReadBtn = document.getElementById('faSelectAllRead');
  const selectAllWriteBtn = document.getElementById('faSelectAllWrite');

  let users = [];
  let folders = [];

  async function loadUsers(selectUserId = null) {
    const res = await apiFetch('/admin/users');
    if (!res) return;
    users = await res.json();
    userSelect.innerHTML = '';
    if (!users.length) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = faT('fa_no_users');
      option.disabled = true;
      option.selected = true;
      userSelect.appendChild(option);
      return;
    }
    users.forEach(user => {
      const option = document.createElement('option');
      option.value = String(user.id);
      option.textContent = `${user.username} (${user.role})`;
      userSelect.appendChild(option);
    });

    if (selectUserId) {
      userSelect.value = String(selectUserId);
    }
  }

  async function loadFolders() {
    const res = await apiFetch('/admin/folders');
    if (!res) return;
    folders = await res.json();
    folders.sort((a, b) => a.name.localeCompare(b.name));
  }

  function renderFolders(accessMap) {
    folderList.innerHTML = '';
    if (!folders.length) {
      const empty = document.createElement('div');
      empty.className = 'fa-empty';
      empty.textContent = faT('fa_no_folders');
      folderList.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    folders.forEach(folder => {
      const row = document.createElement('div');
      row.className = 'fa-item';
      row.dataset.folderId = folder.id;

      const name = document.createElement('div');
      name.className = 'fa-folder-name';
      const dot = document.createElement('span');
      dot.className = 'fa-dot';
      const text = document.createElement('span');
      text.textContent = folder.name;
      name.appendChild(dot);
      name.appendChild(text);

      const readLabel = document.createElement('label');
      readLabel.className = 'fa-check';
      const readInput = document.createElement('input');
      readInput.type = 'checkbox';
      readInput.className = 'fa-read';
      readInput.dataset.folderId = folder.id;
      readLabel.appendChild(readInput);
      readLabel.appendChild(document.createTextNode(faT('fa_read')));

      const writeLabel = document.createElement('label');
      writeLabel.className = 'fa-check';
      const writeInput = document.createElement('input');
      writeInput.type = 'checkbox';
      writeInput.className = 'fa-write';
      writeInput.dataset.folderId = folder.id;
      writeLabel.appendChild(writeInput);
      writeLabel.appendChild(document.createTextNode(faT('fa_write')));

      const access = accessMap.get(folder.id);
      if (access) {
        readInput.checked = Boolean(access.can_read || access.can_write);
        writeInput.checked = Boolean(access.can_write);
      }

      row.appendChild(name);
      row.appendChild(readLabel);
      row.appendChild(writeLabel);
      fragment.appendChild(row);
    });

    folderList.appendChild(fragment);
  }

  async function loadAccess(userId) {
    if (!userId) {
      folderList.innerHTML = `<div class="fa-empty">${faT('fa_select_user_hint')}</div>`;
      return;
    }
    if (!folders.length) {
      await loadFolders();
    }
    try {
      const res = await apiFetch(`/admin/folder-access/${userId}`);
      if (!res) return;
      const data = await res.json();
      const accessMap = new Map();
      data.forEach(item => {
        accessMap.set(item.folder_id, item);
      });
      renderFolders(accessMap);
    } catch (e) {
      renderFolders(new Map());
    }
  }

  async function saveAccess(userId, items) {
    if (!userId) {
      showToast(faT('fa_select_user_first'), 'danger');
      return;
    }
    const res = await apiFetch(`/admin/folder-access/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entries: items
      })
    });
    if (!res) return;
    showToast(faT('fa_saved'), 'success');
  }

  async function createUser(payload) {
    const res = await apiFetch('/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res) return;
    const created = await res.json();
    showToast(faT('fa_user_created'), 'success');
    await loadUsers(created.id);
    if (!folders.length) {
      await loadFolders();
    }
    await loadAccess(created.id);
  }

  async function deleteUser(userId) {
    if (!userId) {
      showToast(faT('fa_select_user_first'), 'danger');
      return;
    }
    if (!confirm(faT('fa_delete_confirm'))) return;
    const res = await apiFetch(`/admin/users/${userId}`, { method: 'DELETE' });
    if (!res) return;
    showToast(faT('fa_user_deleted'), 'success');
    await loadUsers();
    await loadFolders();
    if (userSelect.options.length > 0) {
      userSelect.value = userSelect.options[0].value;
      await loadAccess(userSelect.value);
    } else {
      folderList.innerHTML = `<div class="fa-empty">${faT('fa_select_user_hint')}</div>`;
    }
  }

  folderList.addEventListener('change', (e) => {
    const target = e.target;
    if (!target || target.tagName !== 'INPUT') return;
    const folderId = target.dataset.folderId;
    const readInput = folderList.querySelector(`.fa-read[data-folder-id="${folderId}"]`);
    const writeInput = folderList.querySelector(`.fa-write[data-folder-id="${folderId}"]`);

    if (target.classList.contains('fa-write') && target.checked) {
      if (readInput) readInput.checked = true;
    }
    if (target.classList.contains('fa-read') && !target.checked) {
      if (writeInput) writeInput.checked = false;
    }
  });

  selectAllReadBtn.addEventListener('click', () => {
    folderList.querySelectorAll('.fa-read').forEach(input => {
      input.checked = true;
    });
  });

  selectAllWriteBtn.addEventListener('click', () => {
    folderList.querySelectorAll('.fa-write').forEach(input => {
      input.checked = true;
      const folderId = input.dataset.folderId;
      const readInput = folderList.querySelector(`.fa-read[data-folder-id="${folderId}"]`);
      if (readInput) readInput.checked = true;
    });
  });

  userSelect.addEventListener('change', async () => {
    const userId = userSelect.value;
    await loadAccess(userId);
  });

  refreshBtn.addEventListener('click', async () => {
    const current = userSelect.value;
    await loadUsers(current);
    await loadFolders();
    await loadAccess(userSelect.value);
  });

  if (deleteUserBtn) {
    deleteUserBtn.addEventListener('click', async () => {
      await deleteUser(userSelect.value);
    });
  }

  saveBtn.addEventListener('click', async () => {
    const userId = userSelect.value;
    const items = [];
    folderList.querySelectorAll('.fa-item').forEach(row => {
      const folderId = row.dataset.folderId;
      const readInput = row.querySelector('.fa-read');
      const writeInput = row.querySelector('.fa-write');
      const canRead = readInput && readInput.checked;
      const canWrite = writeInput && writeInput.checked;
      if (canRead || canWrite) {
        items.push({
          folder_id: folderId,
          can_read: canRead || canWrite,
          can_write: canWrite
        });
      }
    });
    await saveAccess(userId, items);
  });

  createUserBtn.addEventListener('click', async () => {
    const username = document.getElementById('faUsername').value.trim();
    const password = document.getElementById('faPassword').value.trim();
    const fullName = document.getElementById('faFullName').value.trim();

    if (!username || !password) {
      showToast(faT('fa_username_password_required'), 'danger');
      return;
    }

    await createUser({
      username,
      password,
      full_name: fullName || null
    });
  });

  closeBtn.addEventListener('click', () => {
    window.location.href = 'index.html';
  });

  async function init() {
    try {
      const meRes = await apiFetch('/auth/me');
      const me = await meRes.json();
      if (me.role !== 'superadmin') {
        showToast(faT('fa_no_permission'), 'danger');
        setTimeout(() => {
          window.location.href = 'index.html';
        }, 1200);
        return;
      }
      await loadUsers();
      await loadFolders();
      if (userSelect.options.length > 0) {
        userSelect.value = userSelect.options[0].value;
        await loadAccess(userSelect.value);
      }
    } catch (e) {
      // error handled by apiFetch
    }
  }

  init();
});
