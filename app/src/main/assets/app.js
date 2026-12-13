'use strict';

const $ = id => document.getElementById(id);
const form = $('entryForm');
const field = name => form.elements.namedItem(name);
const editor = $('editor');
const formatter = new Intl.NumberFormat('pl-PL', { style: 'currency', currency: 'PLN' });
let entries = [];
let editing = null;
let photo = '';
let reading = false;
let recognized = {};
let selected = new Set();
let categories = new Map();
const reportFilter = { id: 'reportCategoryFilters', excluded: 'excludeReport', selected: null };
const summaryFilter = { id: 'summaryCategoryFilters', excluded: 'excludeSummary', selected: null };

function element(tag, value, classes = '') {
    const node = document.createElement(tag);
    node.textContent = value;
    node.className = classes;
    return node;
}

function decimal(cents) {
    return cents == null ? '' : (cents / 100).toFixed(2).replace('.', ',');
}

function description(entry) {
    const category = categories.get(categoryKey(entry.group));
    return [entry.date, category?.name || entry.group, entry.type === 'invoice' ? 'Faktura' : '',
        entry.excluded || category?.excludeSummary ? 'Poza podsumowaniem' : '']
        .filter(Boolean).join(' · ');
}

window.notifyUser = message => {
    $('status').textContent = message;
    $('status').hidden = !message;
};

function renderRegister() {
    const list = $('entryList');
    list.replaceChildren();
    const search = $('search').value.trim().toLocaleLowerCase('pl');
    const group = $('groupFilter').value;
    for (const entry of entries) {
        if (group && categoryKey(entry.group) !== group) continue;
        if (![entry.party, entry.number, entry.note].some(value => value.toLocaleLowerCase('pl').includes(search))) continue;
        const button = element('button', '', 'card entry');
        const details = element('div', '');
        details.append(element('strong', entry.party || entry.note || entry.number || 'Pozycja'),
            element('small', [entry.party && entry.number, description(entry)].filter(Boolean).join(' · ')));
        const amount = formatter.format((entry.kind === 'income' ? 1 : -1) * entry.gross / 100);
        button.append(details, element('span', amount, 'amount ' + entry.kind));
        button.addEventListener('click', () => openEditor(entry));
        list.append(button);
    }
    if (!list.childElementCount) list.append(element('p', 'Brak pozycji.', 'card empty'));
}

function refresh() {
    try {
        const response = JSON.parse(Native.list());
        if (!Array.isArray(response)) throw new Error(response.error);
        entries = response;
        renderEntries();
    } catch (error) {
        window.notifyUser(error.message || 'Nie udało się odczytać rejestru.');
    }
}

function renderEntries() {
    categories = categoryCatalog(entries, settings.categories);
    const sorted = sortedCategories();
    const previous = $('groupFilter').value;
    $('groupFilter').replaceChildren(new Option('Wszystkie kategorie', ''), ...sorted.map(category =>
        new Option(category.name, categoryKey(category.name))));
    if (categories.has(previous)) $('groupFilter').value = previous;
    renderRegister();
    renderSummary();
    renderCategoryFilters(reportFilter, renderReport);
    renderCategoryFilters(summaryFilter, renderSummary);
    renderReport();
}

function sortedCategories() {
    return [...categories.values()].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
}

function setupPeriod(id, initial, render) {
    const root = $(id);
    root.append($('periodTemplate').content.cloneNode(true));
    const from = root.querySelector('[data-date=from]');
    const to = root.querySelector('[data-date=to]');
    const set = period => {
        const now = new Date();
        if (period === 'month') {
            from.value = localDate(new Date(now.getFullYear(), now.getMonth(), 1));
            to.value = localDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));
        } else if (period === 'year') {
            from.value = now.getFullYear() + '-01-01';
            to.value = now.getFullYear() + '-12-31';
        } else {
            from.value = '';
            to.value = '';
        }
    };
    set(initial);
    for (const button of root.querySelectorAll('[data-period]')) button.addEventListener('click', () => {
        set(button.dataset.period);
        render();
    });
    from.addEventListener('change', render);
    to.addEventListener('change', render);
}

function setupFuelPeriods() {
    const root = $('reportPeriod');
    root.prepend($('fuelPeriodsTemplate').content.cloneNode(true));
    const input = $('fuelSeasonYear');
    const error = $('fuelSeasonError');
    const apply = season => {
        error.hidden = input.checkValidity();
        if (!error.hidden) return;
        const { from, to } = fuelPeriod(input.valueAsNumber, season);
        root.querySelector('[data-date=from]').value = from;
        root.querySelector('[data-date=to]').value = to;
        renderReport();
    };
    const previous = latestClosedFuelPeriod();
    input.value = previous.year;
    for (const button of root.querySelectorAll('[data-fuel-season]')) {
        button.addEventListener('click', () => apply(button.dataset.fuelSeason));
    }
    input.addEventListener('input', () => { error.hidden = true; });
    const dates = fuelPeriod(previous.year, previous.season);
    root.querySelector('[data-date=from]').value = dates.from;
    root.querySelector('[data-date=to]').value = dates.to;
}

function periodRange(id) {
    const root = $(id);
    const from = root.querySelector('[data-date=from]').value;
    const to = root.querySelector('[data-date=to]').value;
    return { from, to };
}

function forPeriod(id, getDate) {
    const root = $(id);
    const { from, to } = periodRange(id);
    const valid = !from || !to || from <= to;
    root.querySelector('.period-error').hidden = valid;
    return valid ? periodEntries(entries, from, to, getDate) : [];
}

function totalCard(title, cents, type) {
    const card = element('div', title, 'card total ' + type);
    card.append(element('strong', formatter.format(cents / 100)));
    return card;
}

function renderSummary() {
    const period = forPeriod('summaryPeriod');
    const included = summaryFilter.selected;
    const total = summarize(included === null ? period : period.filter(entry => included.has(categoryKey(entry.group))), categories);
    $('totals').replaceChildren(totalCard('Przychody', total.income, 'income'),
        totalCard('Wydatki', total.expense, 'expense'), totalCard('Różnica', total.balance, 'balance'));
    const groups = $('groupTotals');
    groups.replaceChildren();
    for (const [name, amounts] of [...total.groups].sort(([a], [b]) => a.localeCompare(b, 'pl'))) {
        const row = element('div', '', 'card');
        const detail = element('div', '', 'group-amounts');
        detail.append(element('span', 'Przychód ' + formatter.format(amounts.income / 100), 'income'),
            element('span', 'Wydatek ' + formatter.format(amounts.expense / 100), 'expense'));
        row.append(element('strong', name), detail);
        groups.append(row);
    }
    if (!groups.childElementCount) groups.append(element('p', 'Brak pozycji w podsumowaniu.', 'card empty'));
}

function categoryChoices(filter) {
    const choices = new Map(sortedCategories().filter(category => !category[filter.excluded])
        .map(category => [categoryKey(category.name), category.name]));
    if (filter === reportFilter && !categories.has(settings.reportFuelCategory)) {
        choices.set(settings.reportFuelCategory, settings.reportFuelName);
    }
    choices.set('', 'Bez kategorii');
    return choices;
}

function renderCategoryFilters(filter, render) {
    const root = $(filter.id);
    const all = root.querySelector('[data-filter-all]');
    const summary = root.querySelector('[data-filter-summary]');
    const options = root.querySelector('[data-filter-options]');
    const choices = categoryChoices(filter);
    const updateLabels = () => {
        all.checked = filter.selected === null;
        const labels = [...choices].filter(([key]) => filter.selected?.has(key)).map(([, label]) => label);
        summary.textContent = all.checked ? 'Wszystkie' : labels.join(', ') || 'Brak wyboru';
    };
    options.replaceChildren();
    for (const [key, name] of choices) {
        const row = element('label', '', 'check');
        const control = document.createElement('input');
        control.type = 'checkbox';
        control.checked = filter.selected === null || filter.selected.has(key);
        control.addEventListener('change', () => {
            filter.selected ??= new Set(choices.keys());
            if (control.checked) filter.selected.add(key);
            else filter.selected.delete(key);
            updateLabels();
            render();
        });
        row.append(control, document.createTextNode(name));
        options.append(row);
    }
    updateLabels();
}

function setupCategoryFilters(filter, title, render) {
    const root = $(filter.id);
    root.append($('categoryFiltersTemplate').content.cloneNode(true));
    root.querySelector('[data-filter-title]').textContent = title;
    root.querySelector('[data-filter-all]').addEventListener('change', event => {
        filter.selected = event.target.checked ? null : new Set();
        renderCategoryFilters(filter, render);
        render();
    });
}

function reportEntries() {
    return invoicesForReport(forPeriod('reportPeriod', reportDate), categories, reportFilter.selected);
}

function reportButtons(list) {
    const allSelected = list.length > 0 && list.every(entry => selected.has(entry.id));
    $('toggleAll').textContent = allSelected ? 'Odznacz wszystkie' : 'Zaznacz wszystkie';
    $('toggleAll').disabled = list.length === 0;
    $('export').disabled = selected.size === 0;
}

function renderReport() {
    const list = reportEntries();
    selected = new Set(list.filter(entry => selected.has(entry.id)).map(entry => entry.id));
    $('reportList').replaceChildren();
    for (const entry of list) {
        const row = element('label', '', 'card check report-row');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = selected.has(entry.id);
        checkbox.addEventListener('change', () => {
            if (checkbox.checked) selected.add(entry.id);
            else selected.delete(entry.id);
            reportButtons(list);
        });
        row.append(checkbox, element('span', [reportDate(entry), entry.number, entry.party,
            formatter.format(entry.gross / 100)].filter(Boolean).join(' · ')));
        $('reportList').append(row);
    }
    if (!list.length) $('reportList').append(element('p', 'Brak faktur dla wybranych dat i kategorii.', 'card empty'));
    reportButtons(list);
}

function toggleInvoice() {
    const active = field('type').value === 'invoice';
    $('invoiceFields').hidden = !active;
    $('taxFields').hidden = !active;
    field('number').required = active;
    field('due').disabled = !active;
    renderPhoto();
}

function renderPhoto() {
    $('photoState').hidden = !photo;
    for (const id of ['camera', 'gallery', 'removePhoto', 'saveEntry']) $(id).disabled = reading;
}

function toggleNewEntryCategory() {
    const creating = field('category').value === 'new';
    $('newEntryCategory').hidden = !creating;
    field('group').required = creating;
}

function setEntryCategories(entry) {
    const picker = field('category');
    picker.replaceChildren(new Option('Bez kategorii', ''), ...sortedCategories().map(category =>
        new Option(category.name, 'category:' + categoryKey(category.name))), new Option('+ Nowa kategoria', 'new'));
    const key = categoryKey(entry?.group);
    picker.value = key ? 'category:' + key : '';
    toggleNewEntryCategory();
}

function openEditor(entry, type = 'other') {
    editing = entry;
    photo = entry?.photo || '';
    recognized = {};
    form.reset();
    field('kind').value = entry?.kind || 'expense';
    field('type').value = entry?.type || type;
    field('date').value = entry?.date || localDate();
    for (const name of ['party', 'note', 'number', 'due', 'purchaseDate']) field(name).value = entry?.[name] || '';
    field('quantity').value = formatLiters(entry?.quantityMilli);
    for (const name of ['gross', 'net', 'tax']) field(name).value = decimal(entry?.[name]);
    field('excluded').checked = entry?.excluded || false;
    setEntryCategories(entry);
    $('editorTitle').textContent = entry ? 'Edytuj pozycję' : 'Nowa pozycja';
    $('editorError').hidden = true;
    $('ocrStatus').hidden = true;
    $('ocrDetails').hidden = true;
    $('ocrText').textContent = '';
    $('deleteEntry').hidden = !entry;
    toggleInvoice();
    editor.showModal();
}

function requestPhoto(camera) {
    reading = true;
    renderPhoto();
    $('ocrStatus').textContent = 'Odczytywanie zdjęcia…';
    $('ocrStatus').hidden = false;
    Native.pickPhoto(camera);
}

function applyPhotoResult(id, text, message) {
    reading = false;
    if (!editor.open) {
        Native.discardPhoto();
        return;
    }
    let filled = 0;
    if (id) {
        photo = id;
        $('ocrText').textContent = text;
        $('ocrDetails').hidden = !text.trim();
        recognized = readInvoice(text);
        for (const name of ['number', 'date', 'purchaseDate', 'due', 'gross', 'net', 'tax']) {
            if (recognized[name] == null || recognized[name] === '') continue;
            if (field(name).value && !(name === 'date' && !editing && field(name).value === localDate())) continue;
            field(name).value = ['gross', 'net', 'tax'].includes(name) ? decimal(recognized[name]) : recognized[name];
            filled++;
        }
        const hadParty = field('party').value;
        applyParty();
        if (!hadParty && field('party').value) filled++;
    }
    $('ocrStatus').textContent = message || (id ? (filled
        ? 'Uzupełniono pól: ' + filled + '. Sprawdź dane przed zapisem.'
        : text.trim() ? 'Odczytano tekst, ale nie rozpoznano pól faktury. Otwórz odczytany tekst i uzupełnij dane.'
            : 'Nie udało się odczytać tekstu. Spróbuj wyraźniejszego zdjęcia lub uzupełnij dane ręcznie.') : '');
    $('ocrStatus').hidden = !$('ocrStatus').textContent;
    renderPhoto();
};

const ocrFields = [
    { key: 'number', label: 'Numer faktury', color: '#e32b39', pattern: /faktura|numer|\bnr\b/i },
    { key: 'date', label: 'Data wystawienia', color: '#125fe0', pattern: /wystaw/i },
    { key: 'purchaseDate', label: 'Data zakupu', color: '#8a32c7', pattern: /sprzedaży|zakupu/i },
    { key: 'due', label: 'Termin płatności', color: '#d97400', pattern: /termin.*(?:płatności|zapłaty)/i },
    { key: 'gross', label: 'Brutto', color: '#058544', pattern: /brutto|do zapłaty/i },
    { key: 'net', label: 'Netto', color: '#007b83', pattern: /netto/i },
    { key: 'tax', label: 'VAT', color: '#be0086', pattern: /kwota VAT|razem VAT/i },
    { key: 'party', label: 'Kontrahent', color: '#795548', pattern: /sprzedawca|nabywca/i }
];
let pendingOcr = null;

window.photoResult = (id, text, message, rawLines, image) => {
    if (!id || !rawLines || !image || !editor.open) {
        applyPhotoResult(id, text, message);
        return;
    }
    let lines;
    try { lines = JSON.parse(rawLines); } catch { applyPhotoResult(id, text, message); return; }
    reading = false;
    renderPhoto();
    const parsed = readInvoice(text);
    const party = field('kind').value === 'income' ? parsed.buyer : parsed.seller;
    pendingOcr = { id, text, message, values: { ...parsed, party } };
    $('ocrPreviewImage').src = 'data:image/jpeg;base64,' + image;
    $('ocrBoxes').replaceChildren();
    $('ocrSuggestions').replaceChildren();
    for (const spec of ocrFields) {
        const value = pendingOcr.values[spec.key];
        if (value == null || value === '') continue;
        const matchingLine = lines.find(line => spec.pattern.test(line.text));
        if (matchingLine && [matchingLine.x, matchingLine.y, matchingLine.w, matchingLine.h].every(Number.isFinite)) {
            const box = element('div', '', 'ocr-box');
            box.style.setProperty('--box-color', spec.color);
            for (const [css, key] of [['left','x'], ['top','y'], ['width','w'], ['height','h']]) {
                box.style[css] = Math.max(0, Math.min(1, matchingLine[key])) * 100 + '%';
            }
            $('ocrBoxes').append(box);
        }
        const label = element('label', spec.label, 'ocr-suggestion');
        label.style.setProperty('--box-color', spec.color);
        const input = document.createElement('input');
        input.value = ['net','tax','gross'].includes(spec.key) ? decimal(value) : value;
        input.dataset.ocrKey = spec.key;
        label.append(input);
        $('ocrSuggestions').append(label);
    }
    if (!$('ocrSuggestions').childElementCount) {
        $('ocrSuggestions').append(element('p', 'Nie rozpoznano pól. Uzupełnij dane w formularzu.', 'muted'));
    }
    $('ocrPreview').showModal();
};

$('ocrCancel').addEventListener('click', () => {
    pendingOcr = null;
    Native.discardPhoto();
    $('ocrPreview').close();
});
$('ocrPreview').addEventListener('cancel', event => {
    event.preventDefault();
    $('ocrCancel').click();
});
$('ocrApply').addEventListener('click', () => {
    if (!pendingOcr) return;
    photo = pendingOcr.id;
    $('ocrText').textContent = pendingOcr.text;
    $('ocrDetails').hidden = !pendingOcr.text.trim();
    for (const input of $('ocrSuggestions').querySelectorAll('input')) {
        const target = field(input.dataset.ocrKey);
        if (!target) continue;
        if (!target.value || (input.dataset.ocrKey === 'date' && !editing && target.value === localDate())) {
            target.value = input.value.trim();
        }
    }
    $('ocrStatus').textContent = 'Sprawdź dane faktury przed zapisem.';
    $('ocrStatus').hidden = false;
    pendingOcr = null;
    $('ocrPreview').close();
    renderPhoto();
});

function applyParty() {
    const candidate = field('kind').value === 'income' ? recognized.buyer : recognized.seller;
    if (candidate && (!field('party').value || [recognized.seller, recognized.buyer].includes(field('party').value))) {
        field('party').value = candidate.slice(0, 150);
    }
}

function showEditorError(message) {
    $('editorError').textContent = message;
    $('editorError').hidden = false;
}

form.addEventListener('submit', event => {
    event.preventDefault();
    if (reading) return;
    const type = field('type').value;
    const invoice = type === 'invoice';
    const value = name => field(name).value.trim();
    const category = field('category').value;
    const group = category === 'new' ? value('group') : categories.get(category.slice('category:'.length))?.name || '';
    if (category === 'new' && !group) {
        showEditorError('Podaj nazwę nowej kategorii.');
        return;
    }
    const gross = moneyToCents(value('gross'));
    const net = invoice ? moneyToCents(value('net')) : null;
    const tax = invoice ? moneyToCents(value('tax')) : null;
    const quantity = invoice ? value('quantity') : '';
    const quantityMilli = litersToMilliliters(quantity);
    if (quantity && quantityMilli === null) {
        showEditorError('Podaj ilość w litrach z dokładnością do trzech miejsc po przecinku.');
        return;
    }
    if (!gross || invoice && (!value('number') || (value('net') && net === null) || (value('tax') && tax === null))) {
        showEditorError('Sprawdź dane i kwoty. Kwota brutto musi być większa od zera.');
        return;
    }
    const result = JSON.parse(Native.save(JSON.stringify({
        id: editing?.id || '', kind: value('kind'), type, date: value('date'), gross, net, tax, quantityMilli,
        number: invoice ? value('number') : '', due: invoice ? value('due') : '',
        purchaseDate: invoice ? value('purchaseDate') : '',
        party: value('party'), group: categories.get(categoryKey(group))?.name || group, note: value('note'),
        excluded: field('excluded').checked, photo: invoice ? photo : ''
    })));
    if (result.error) {
        showEditorError(result.error);
        return;
    }
    editor.close();
    window.notifyUser('Pozycja zapisana.');
    refresh();
});

$('deleteEntry').addEventListener('click', () => {
    if (!editing || !confirm('Usunąć tę pozycję z rejestru?')) return;
    const result = JSON.parse(Native.remove(editing.id));
    if (result.error) {
        showEditorError(result.error);
        return;
    }
    editor.close();
    window.notifyUser('Pozycja usunięta.');
    refresh();
});

$('toggleAll').addEventListener('click', () => {
    const list = reportEntries();
    selected = list.every(entry => selected.has(entry.id)) ? new Set() : new Set(list.map(entry => entry.id));
    renderReport();
});
function reportTotalRow(invoices, columns) {
    const amounts = reportNumericTotals(invoices);
    const cells = columns.map(key => key === 'quantityMilli' ? formatLiters(amounts.get(key)) : decimal(amounts.get(key)));
    const labelIndex = columns.findIndex(key => key !== 'ordinal' && !amounts.has(key));
    if (labelIndex >= 0) {
        cells[labelIndex] = 'Razem';
    } else {
        const firstAmount = columns.findIndex(key => amounts.has(key));
        const index = firstAmount < 0 ? 0 : firstAmount;
        cells[index] = cells[index] ? 'Razem: ' + cells[index] : 'Razem';
    }
    return cells;
}

$('export').addEventListener('click', () => {
    const columns = reportColumnLayout(settings.reportColumns).filter(column => column.enabled).map(column => column.key);
    const invoices = reportEntries().filter(entry => selected.has(entry.id));
    const rows = invoices.map((entry, index) => {
        const values = {
            ...entry, ordinal: String(index + 1), kind: entry.kind === 'income' ? 'Przychód' : 'Wydatek',
            group: categories.get(categoryKey(entry.group))?.name || entry.group,
            quantityMilli: formatLiters(entry.quantityMilli),
            net: decimal(entry.net), tax: decimal(entry.tax), gross: decimal(entry.gross)
        };
        return columns.map(key => values[key] || '');
    });
    if (rows.length) {
        const { from, to } = periodRange('reportPeriod');
        const headings = columns.map(key => reportColumnLabels[key]);
        const totals = reportTotalRow(invoices, columns);
        Native.exportReport(JSON.stringify({ rows, columns: headings, totals, from, to }));
    }
});

setupPeriod('summaryPeriod', 'year', renderSummary);
setupPeriod('reportPeriod', 'all', renderReport);
setupFuelPeriods();
setupCategoryFilters(reportFilter, 'Kategorie raportu', renderReport);
setupCategoryFilters(summaryFilter, 'Kategorie podsumowania', renderSummary);
$('search').addEventListener('input', renderRegister);
$('groupFilter').addEventListener('change', renderRegister);
$('add').addEventListener('click', () => openEditor(null));
$('addInvoice').addEventListener('click', () => openEditor(null, 'invoice'));
$('closeEditor').addEventListener('click', () => editor.close());
editor.addEventListener('close', () => {
    if (!reading) Native.discardPhoto();
});
$('camera').addEventListener('click', () => requestPhoto(true));
$('gallery').addEventListener('click', () => requestPhoto(false));
$('viewPhoto').addEventListener('click', () => Native.viewPhoto(photo));
$('removePhoto').addEventListener('click', () => {
    Native.discardPhoto();
    photo = '';
    $('ocrStatus').hidden = true;
    $('ocrDetails').hidden = true;
    $('ocrText').textContent = '';
    renderPhoto();
});
field('kind').addEventListener('change', applyParty);
field('type').addEventListener('change', toggleInvoice);
field('category').addEventListener('change', toggleNewEntryCategory);
const navigation = document.querySelectorAll('nav button');
for (const button of navigation) button.addEventListener('click', () => {
    for (const item of navigation) {
        $(item.dataset.page).hidden = item !== button;
        if (item === button) item.setAttribute('aria-current', 'page');
        else item.removeAttribute('aria-current');
    }
    window.scrollTo(0, 0);
});
