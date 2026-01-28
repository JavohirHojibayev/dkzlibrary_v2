/**
 * DKZcloud Settings Module Logic
 */

document.addEventListener('DOMContentLoaded', () => {
    // i18n Dictionary (reusing keys from auth if applicable)
    const dictionary = {
        uz: {
            edit_profile: "Profilni tahrirlash",
            change_photo: "Rasmni o'zgartirish",
            first_name: "Ism",
            last_name: "Familiya",
            btn_cancel: "Bekor qilish",
            btn_save: "Saqlash",
            save_success: "O'zgarishlar saqlandi!",
        },
        ru: {
            edit_profile: "Редактировать профиль",
            change_photo: "Изменить фото",
            first_name: "Имя",
            last_name: "Фамилия",
            btn_cancel: "Отмена",
            btn_save: "Сохранить",
            save_success: "Изменения сохранены!",
        },
        en: {
            edit_profile: "Edit Profile",
            change_photo: "Change Photo",
            first_name: "First Name",
            last_name: "Last Name",
            btn_cancel: "Cancel",
            btn_save: "Save Changes",
            save_success: "Changes saved successfully!",
        }
    };

    // DOM Elements
    const closeBtn = document.getElementById('dkz-settings-close-btn');
    const cancelBtn = document.getElementById('dkz-cancel-btn');
    const settingsForm = document.getElementById('dkz-settings-form');
    const settingsMessage = document.getElementById('settings-message');

    // --- Language Logic ---
    const currentLang = localStorage.getItem('dkz_lang') || 'uz';

    function setLanguage(lang) {
        document.documentElement.lang = lang;
        const dict = dictionary[lang];

        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (dict[key]) el.textContent = dict[key];
        });
    }

    // --- Handlers ---
    const goBack = () => {
        // Since we are likely in a standalone page or iframe-like setup for this demo,
        // we'll redirect back to index.html.
        window.location.href = 'index.html';
    };

    closeBtn.addEventListener('click', goBack);
    cancelBtn.addEventListener('click', goBack);

    settingsForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const firstName = document.getElementById('first-name').value;
        const lastName = document.getElementById('last-name').value;

        // Mock save animation
        const saveBtn = settingsForm.querySelector('.dkz-settings-btn-save');
        const originalText = saveBtn.textContent;

        saveBtn.disabled = true;
        saveBtn.style.opacity = '0.7';
        saveBtn.textContent = '...';

        try {
            const token = localStorage.getItem('dkz_token');
            const response = await fetch(`${window.API_BASE}/users/me`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({ full_name: `${firstName} ${lastName}` })
            });

            if (!response.ok) throw new Error('Update failed');

            settingsMessage.textContent = dictionary[currentLang].save_success;
            setTimeout(goBack, 1000);
        } catch (error) {
            settingsMessage.textContent = "Error updating profile";
            settingsMessage.style.color = "red";
        } finally {
            saveBtn.disabled = false;
            saveBtn.style.opacity = '1';
            saveBtn.textContent = originalText;
        }
    });

    // Initialize
    setLanguage(currentLang);
});
