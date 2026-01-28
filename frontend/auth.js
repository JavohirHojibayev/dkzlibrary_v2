/**
 * DKZcloud Auth Module Logic - i18n Enhanced
 */

document.addEventListener('DOMContentLoaded', () => {
    // i18n Dictionary
    const dictionary = {
        uz: {
            select_lang: "Tilni tanlash",
            login_title: "Kirish",
            login_subtitle: "Tizimga kirish uchun ma'lumotlaringizni kiriting",
            placeholder_username: "Foydalanuvchi nomi",
            placeholder_password: "Parol",
            remember_me: "Eslab qolish",
            btn_login: "Kirish",
            error_auth: "Login yoki parol noto'g'ri",
        },
        ru: {
            select_lang: "Выбрать язык",
            login_title: "Вход",
            login_subtitle: "Пожалуйста, войдите в свой аккаунт",
            placeholder_username: "Имя пользователя",
            placeholder_password: "Пароль",
            remember_me: "Запомнить меня",
            btn_login: "Войти",
            error_auth: "Неверный логин или пароль",
        },
        en: {
            select_lang: "Select language",
            login_title: "Login",
            login_subtitle: "Welcome back please login to your account",
            placeholder_username: "User Name",
            placeholder_password: "Password",
            remember_me: "Remember me",
            btn_login: "Login",
            error_auth: "Invalid username or password",
        }
    };

    // DOM Elements
    const langBtn = document.getElementById('dkz-lang-btn');
    const langDropdown = document.getElementById('dkz-lang-dropdown');
    const langItems = langDropdown.querySelectorAll('li');

    const loginView = document.getElementById('login-view');

    const loginForm = document.getElementById('login-form');
    const loginUsernameInput = document.getElementById('login-username');
    const loginPasswordInput = document.getElementById('login-password');
    const rememberMeCheckbox = document.getElementById('remember-me');
    const loginError = document.getElementById('login-error');
    const passwordToggles = document.querySelectorAll('.dkz-auth-toggle-password');

    // --- Language Logic ---
    let currentLang = localStorage.getItem('dkz_lang') || 'uz';

    function setLanguage(lang) {
        currentLang = lang;
        localStorage.setItem('dkz_lang', lang);
        document.documentElement.lang = lang;
        const dict = dictionary[lang];

        // Translate text content
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (dict[key]) el.textContent = dict[key];
        });

        // Translate placeholders
        document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const key = el.getAttribute('data-i18n-placeholder');
            if (dict[key]) el.placeholder = dict[key];
        });
    }

    // Toggle Dropdown
    langBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        langDropdown.classList.toggle('show');
    });

    // Select Language
    langItems.forEach(item => {
        item.addEventListener('click', () => {
            setLanguage(item.getAttribute('data-lang'));
            langDropdown.classList.remove('show');
        });
    });

    // Close dropdown on click outside
    document.addEventListener('click', () => {
        langDropdown.classList.remove('show');
    });

    // --- Password Toggle ---
    passwordToggles.forEach(toggle => {
        toggle.addEventListener('click', () => {
            const targetId = toggle.getAttribute('data-target');
            const input = document.getElementById(targetId);
            const icon = toggle.querySelector('img');
            if (input.type === 'password') {
                input.type = 'text';
                icon.src = 'assets/auth/icons/eye-off.svg';
            } else {
                input.type = 'password';
                icon.src = 'assets/auth/icons/eye.svg';
            }
        });
    });

    // --- Login Logic ---
    const rememberedUser = localStorage.getItem('dkz_remembered_user');
    if (rememberedUser) {
        loginUsernameInput.value = rememberedUser;
        rememberMeCheckbox.checked = true;
    }

    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        loginError.textContent = '';

        const username = loginUsernameInput.value.trim();
        const password = loginPasswordInput.value;

        // Defensive fallback
        if (!window.API_BASE || window.API_BASE.includes("null") || !window.API_BASE.startsWith("http")) {
            window.API_BASE = "http://127.0.0.1:8000/api/v1";
            console.warn("DKZlibrary: API_BASE invalid, falling back to local ->", window.API_BASE);
        }

        try {
            const response = await fetch(`${window.API_BASE}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password })
            });

            if (response.ok) {
                const data = await response.json();
                localStorage.setItem('dkz_auth', '1');
                localStorage.setItem('dkz_token', data.access_token);

                if (rememberMeCheckbox.checked) {
                    localStorage.setItem('dkz_remembered_user', username);
                } else {
                    localStorage.removeItem('dkz_remembered_user');
                }
                // Redirect with language param
                window.location.replace(`index.html?lang=${currentLang}`);
            } else {
                const errorData = await response.json().catch(() => ({}));
                console.error("Login failed:", response.status, errorData);
                throw new Error(errorData.detail || 'Unauthorized');
            }
        } catch (error) {
            if (error.name === 'TypeError') {
                console.error("DKZlibrary: Network/CORS/API_BASE issue ->", error);
            } else {
                console.error("DKZlibrary: Auth error ->", error.message);
            }
            loginError.textContent = dictionary[currentLang].error_auth;
            const card = document.getElementById('dkz-auth-card');
            card.style.animation = 'none';
            void card.offsetWidth;
            card.style.animation = 'dkzShake 0.4s ease-in-out';
        }
    });

    // Initialize Language
    setLanguage(currentLang);
});

// Dynamic Shake Style
const style = document.createElement('style');
style.textContent = `
    @keyframes dkzShake {
        0%, 100% { transform: translateX(0); }
        25% { transform: translateX(-8px); }
        50% { transform: translateX(8px); }
        75% { transform: translateX(-8px); }
    }
`;
document.head.appendChild(style);
