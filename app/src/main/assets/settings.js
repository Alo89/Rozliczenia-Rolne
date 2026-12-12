'use strict';

const defaultSettings = {
    theme: 'light', palette: 'forest', layout: 'standard', summary: true, report: true, categories: []
};

const themes = [
    ['system', 'Systemowy'], ['light', 'Jasny'], ['dark', 'Ciemny']
];

const palettes = [
    ['forest', 'Leśny', '#165338'], ['ocean', 'Morski', '#116276'],
    ['slate', 'Grafitowy', '#485567'], ['cobalt', 'Kobaltowy', '#245ad1'],
    ['burgundy', 'Bordowy', '#943b50'], ['turquoise', 'Turkusowy', '#00786e'],
    ['steel', 'Stalowy', '#486d87'], ['mono', 'Monochrom', '#444444']
];

let settings = { ...defaultSettings };

function applyAppearance() {
    const root = document.documentElement;
    root.dataset.theme = settings.theme === 'system' ? (Native.systemDark() ? 'dark' : 'light') : settings.theme;
    root.dataset.palette = settings.palette;
    root.dataset.layout = settings.layout;
    for (const screen of ['summary', 'report']) {
        const tab = document.querySelector(`nav [data-page="${screen}"]`);
        tab.hidden = !settings[screen];
        if (tab.hidden && tab.hasAttribute('aria-current')) {
            document.querySelector('nav [data-page="register"]').click();
        }
    }
}

function showSettingsStatus(message, id = 'settingsStatus') {
    const status = $(id);
    status.textContent = message;
    status.hidden = !message;
}

function changeSettings(change, statusId) {
    const updated = { ...settings, ...change };
    if (!Native.saveSettings(JSON.stringify(updated))) {
        showSettingsStatus('Nie udało się zapisać ustawień.', statusId);
        return false;
    }
    settings = updated;
    showSettingsStatus('', statusId);
    return true;
}

function renderTiles(id, choices, key) {
    const container = $(id);
    for (const [value, label, swatch] of choices) {
        const button = element('button', label, 'appearance-tile');
        button.type = 'button';
        button.value = value;
        if (swatch) {
            const sample = element('span', '', 'palette-swatch');
            sample.style.backgroundColor = swatch;
            sample.setAttribute('aria-hidden', 'true');
            button.prepend(sample);
        }
        button.addEventListener('click', () => {
            if (changeSettings({ [key]: value })) {
                applyAppearance();
                markTiles();
            }
        });
        container.append(button);
    }
}

function markTiles() {
    for (const [id, current] of [['themeTiles', settings.theme], ['paletteTiles', settings.palette]]) {
        for (const button of $(id).children) button.setAttribute('aria-pressed', String(button.value === current));
    }
}

function saveCategory(category) {
    const key = categoryKey(category.name);
    const saved = settings.categories.filter(item => categoryKey(item.name) !== key);
    if (!changeSettings({ categories: [...saved, category] }, 'categoryStatus')) return false;
    renderEntries();
    return true;
}

function categorySwitch(category, key, label) {
    const wrapper = element('label', '', 'check');
    const control = document.createElement('input');
    control.type = 'checkbox';
    control.checked = !category[key];
    control.setAttribute('aria-label', label + ' — ' + category.name);
    control.addEventListener('change', () => {
        const current = categories.get(categoryKey(category.name));
        if (!saveCategory({ ...current, [key]: !control.checked })) control.checked = !control.checked;
    });
    wrapper.append(control, document.createTextNode(label));
    return wrapper;
}

function renderCategories() {
    const list = $('categoryList');
    list.replaceChildren();
    for (const category of sortedCategories()) {
        const row = element('div', '', 'card category-card');
        row.append(element('strong', category.name), categorySwitch(category, 'excludeSummary', 'W podsumowaniach'),
            categorySwitch(category, 'excludeReport', 'W raporcie faktur'));
        list.append(row);
    }
    if (!list.childElementCount) list.append(element('p', 'Brak kategorii.', 'muted'));
}

$('categoryForm').addEventListener('submit', event => {
    event.preventDefault();
    const name = $('categoryName').value.trim();
    if (!name) {
        showSettingsStatus('Podaj nazwę kategorii.', 'categoryStatus');
        return;
    }
    if (categories.has(categoryKey(name))) {
        showSettingsStatus('Kategoria o tej nazwie już istnieje.', 'categoryStatus');
        return;
    }
    if (saveCategory({ name })) {
        $('categoryName').value = '';
        renderCategories();
    }
});

document.querySelector('nav [data-page="categories"]').addEventListener('click', () => {
    showSettingsStatus('', 'categoryStatus');
    renderCategories();
});

$('settingsButton').addEventListener('click', () => {
    $('version').textContent = 'Wersja ' + Native.version();
    showSettingsStatus('');
    $('settings').showModal();
});
$('closeSettings').addEventListener('click', () => $('settings').close());
$('checkUpdate').addEventListener('click', () => Native.checkUpdate());

for (const [id, key, property] of [
    ['registryLayout', 'layout', 'value'], ['showSummary', 'summary', 'checked'], ['showReport', 'report', 'checked']
]) {
    const control = $(id);
    control.addEventListener('change', () => {
        if (changeSettings({ [key]: control[property] })) applyAppearance();
        else control[property] = settings[key];
    });
}

try {
    Object.assign(settings, JSON.parse(Native.getSettings()));
} catch {
    window.notifyUser('Nie udało się odczytać ustawień.');
}
$('registryLayout').value = settings.layout;
$('showSummary').checked = settings.summary;
$('showReport').checked = settings.report;
renderTiles('themeTiles', themes, 'theme');
renderTiles('paletteTiles', palettes, 'palette');
markTiles();
window.updateSystemTheme = applyAppearance;
applyAppearance();
refresh();
