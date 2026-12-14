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
const summaryFilter = { id: 'summaryCategoryFilters', excluded: 'excludeSummary', selected: null };
const registerFilter = { id: 'registerCategoryFilters', selected: null };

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
    for (const entry of forPeriod('registerPeriod')) {
        if (registerFilter.selected !== null && !registerFilter.selected.has(categoryKey(entry.group))) continue;
        if (![entry.party, entry.number, entry.note].some(value => value.toLocaleLowerCase('pl').includes(search))) continue;
        const button = element('button', '', 'card entry');
        const details = element('div', '');
        details.append(element('strong', entry.party || entry.note || entry.number || 'Pozycja'),
            element('small', [entry.party && entry.number, description(entry)].filter(Boolean).join(' · ')));
        if (entry.type === 'invoice' && duplicateInvoices(entries, entry.number, entry.id).length) details.append(element('small', 'Możliwy duplikat faktury', 'duplicate-warning'));
        const amount = Number.isSafeInteger(entry.gross) ? formatter.format((entry.kind === 'income' ? 1 : -1) * entry.gross / 100) : 'Notatka';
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
    renderCategoryFilters(registerFilter, renderRegister);
    renderRegister();
    renderSummary();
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
            if ([...choices.keys()].every(choice => filter.selected.has(choice))) filter.selected = null;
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
    return invoicesForReport(forPeriod('reportPeriod', reportDate), categories);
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
    field('gross').required = active;
    updateDuplicateWarning();
    field('due').disabled = !active;
    renderPhoto();
}

function updateDuplicateWarning() {
    const matches = field('type').value === 'invoice' ? duplicateInvoices(entries, field('number').value, editing?.id) : [];
    const warning = $('duplicateWarning');
    warning.hidden = !matches.length;
    warning.textContent = matches.length ? 'Możliwy duplikat: istnieje już faktura o tym numerze (' + matches.length + '). Możesz mimo to zapisać.' : '';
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
    updateDuplicateWarning();
    $('ocrStatus').textContent = message || (id ? (filled
        ? 'Uzupełniono pól: ' + filled + '. Sprawdź dane przed zapisem.'
        : text.trim() ? 'Odczytano tekst, ale nie rozpoznano pól faktury. Otwórz odczytany tekst i uzupełnij dane.'
            : 'Nie udało się odczytać tekstu. Spróbuj wyraźniejszego zdjęcia lub uzupełnij dane ręcznie.') : '');
    $('ocrStatus').hidden = !$('ocrStatus').textContent;
    renderPhoto();
};

const ocrFields = [
    { key: 'number', label: 'Numer faktury', color: '#e32b39' },
    { key: 'date', label: 'Data wystawienia', color: '#125fe0' },
    { key: 'purchaseDate', label: 'Data zakupu', color: '#8a32c7' },
    { key: 'due', label: 'Termin płatności', color: '#d97400' },
    { key: 'party', label: 'Kontrahent', color: '#795548' },
    { key: 'quantity', label: 'Ilość (l)', color: '#7c45bb' },
    { key: 'net', label: 'Netto (PLN)', color: '#007b83' },
    { key: 'tax', label: 'VAT (PLN)', color: '#be0086' },
    { key: 'gross', label: 'Brutto (PLN)', color: '#058544' },
    { key: 'note', label: 'Opis', color: '#96621c' }
];
let pendingOcr = null;
let ocrZoom = 1;
let ocrDrag = null;
let selectedOcrField = 'number';
const templatePointers = new Map();
let templateGesture = null;
let ocrSequence = 0;
let ocrAngle = 0;
let ocrCorners = [];
let ocrDocumentRequest = '';
let originalOcrImage = null;
const ocrImageArea = document.querySelector('.ocr-image');

function ocrStatus(message) {
    $('ocrRegionStatus').textContent = message;
}

function ocrZoomTo(value) {
    ocrZoom = Math.max(1, Math.min(4, value));
    ocrImageArea.style.width = (ocrZoom * 100) + '%';
    $('ocrZoomLabel').textContent = Math.round(ocrZoom * 100) + '%';
}

function renderOcrBoxes() {
    $('ocrBoxes').replaceChildren();
    if (!pendingOcr) return;
    for (const [key, region] of Object.entries(pendingOcr.regions)) {
        const spec = ocrFields.find(item => item.key === key);
        const box = element('div', '', key === selectedOcrField ? 'ocr-box active' : 'ocr-box');
        if (key === selectedOcrField) box.append(element('span', '', 'ocr-handle'));
        box.style.setProperty('--box-color', spec.color);
        for (const [name, value] of Object.entries({left:region.x, top:region.y, width:region.w, height:region.h})) {
            box.style[name] = (value * 100) + '%';
        }
        $('ocrBoxes').append(box);
    }
}

window.photoResult = (id, text, message, rawLines, image) => {
    if (!id || !image || !editor.open) {
        applyPhotoResult(id, text, message);
        return;
    }
    reading = false;
    renderPhoto();
    const parsed = readInvoice(text);
    const party = field('kind').value === 'income' ? parsed.buyer : parsed.seller;
    let lines = [];
    try { lines = JSON.parse(rawLines || '[]'); } catch { lines = []; }
    if (!Array.isArray(lines)) lines = [];
    const spatial = spatialInvoiceFields(lines, field('kind').value);
    pendingOcr = { id, text, message, lines, regions: {}, requests: {}, edited: new Set() };
    originalOcrImage = new Image();
    originalOcrImage.src = 'data:image/jpeg;base64,' + image;
    $('ocrPreviewImage').src = originalOcrImage.src;
    ocrCorners = [];
    ocrDocumentRequest = '';
    $('ocrCorners').setAttribute('aria-pressed', 'false');
    $('ocrCornerMarks').replaceChildren();
    ocrAngle = 0;
    $('ocrAngle').textContent = '0°';
    renderOcrTemplates();
    selectedOcrField = 'number';
    $('ocrSuggestions').replaceChildren();
    for (const spec of ocrFields) {
        const label = element('div', '', 'ocr-suggestion');
        const choose = element('button', spec.label);
        choose.type = 'button';
        choose.dataset.ocrSelect = spec.key;
        choose.setAttribute('aria-pressed', String(spec.key === selectedOcrField));
        choose.addEventListener('click', () => selectOcrField(spec.key));
        label.style.setProperty('--box-color', spec.color);
        const input = document.createElement('input');
        const proposed = spatial[spec.key]?.value ?? (lines.length ? null : (spec.key === 'party' ? party : parsed[spec.key]));
        if (spatial[spec.key]) pendingOcr.regions[spec.key] = spatial[spec.key].box;
        const existing = field(spec.key).value;
        const keepExisting = existing && !(spec.key === 'date' && !editing && existing === localDate());
        input.value = keepExisting ? existing : proposed == null ? '' : ['net', 'tax', 'gross'].includes(spec.key) ? decimal(proposed) : proposed;
        if (keepExisting) pendingOcr.edited.add(spec.key);
        input.dataset.ocrKey = spec.key;
        input.setAttribute('aria-label', spec.label);
        input.addEventListener('focus', () => selectOcrField(spec.key));
        input.autocomplete = 'off';
        input.addEventListener('input', () => {
            if (pendingOcr) {
                pendingOcr.edited.add(spec.key);
                delete pendingOcr.requests[spec.key];
            }
        });
        label.append(choose, input);
        $('ocrSuggestions').append(label);
    }
    $('ocrMove').setAttribute('aria-pressed', 'false');
    $('ocrMoveTemplate').setAttribute('aria-pressed', 'false');
    templatePointers.clear();
    templateGesture = null;
    ocrImageArea.classList.remove('moving');
    ocrZoomTo(1);
    selectOcrField(selectedOcrField);
    ocrStatus('Wybierz pole poniżej. Przeciągnij ramkę lub zaznacz nowy obszar.');
    $('ocrPreview').showModal();
    const suggestion = suggestInvoiceTemplate(ocrTemplates(), pendingOcr.lines, text);
    if (suggestion) {
        $('ocrTemplate').value = suggestion.name;
        if (suggestion.strong) {
            const previewImage = $('ocrPreviewImage');
            const attemptRead = () => {
                if (!pendingOcr || !$('ocrPreview').open || $('ocrTemplate').value !== suggestion.name) return;
                $('ocrUseTemplate').click();
                if (Object.keys(pendingOcr.regions).length) {
                    $('ocrReadTemplate').click();
                    ocrStatus('Wzorzec „' + suggestion.name + '” dopasowano automatycznie. Sprawdź ramki i dane.');
                }
            };
            if (previewImage.complete && previewImage.naturalWidth) attemptRead();
            else previewImage.addEventListener('load', attemptRead, { once: true });
        } else {
            ocrStatus('Najbardziej pasuje wzorzec „' + suggestion.name + '”. Zastosuj go i sprawdź ramki.');
        }
    } else if (ocrTemplates().length) {
        ocrStatus('Nie znaleziono pasującego wzorca. Wybierz wzorzec ręcznie i dopasuj ramki.');
    }
};

function selectOcrField(key) {
    selectedOcrField = key;
    for (const button of $('ocrSuggestions').querySelectorAll('[data-ocr-select]')) {
        const active = button.dataset.ocrSelect === key;
        button.setAttribute('aria-pressed', String(active));
        button.closest('.ocr-suggestion').classList.toggle('active', active);
    }
    renderOcrBoxes();
}

function ocrPoint(event) {
    const rect = ocrImageArea.getBoundingClientRect();
    return {
        x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    };
}

function snapshotTemplateGesture() {
    const points = [...templatePointers.values()];
    if (!points.length) { templateGesture = null; return; }
    const a = points[0], b = points[1];
    templateGesture = {
        regions: JSON.parse(JSON.stringify(pendingOcr.regions)),
        center: b ? { x:(a.x + b.x)/2, y:(a.y + b.y)/2 } : a,
        distance: b ? Math.hypot(a.x-b.x, a.y-b.y) : 0
    };
}

function moveTemplateGesture() {
    if (!templateGesture || !pendingOcr) return;
    const points = [...templatePointers.values()], a = points[0], b = points[1];
    if (!a) return;
    const center = b ? { x:(a.x+b.x)/2, y:(a.y+b.y)/2 } : a;
    const distance = b ? Math.hypot(a.x-b.x, a.y-b.y) : 0;
    const scale = b && templateGesture.distance > .005 ? Math.max(.25, Math.min(4, distance/templateGesture.distance)) : 1;
    const changed = {};
    for (const [key, r] of Object.entries(templateGesture.regions)) {
        const next = {
            x:center.x + (r.x-templateGesture.center.x)*scale,
            y:center.y + (r.y-templateGesture.center.y)*scale,
            w:r.w*scale, h:r.h*scale
        };
        if (next.x < 0 || next.y < 0 || next.x + next.w > 1 || next.y + next.h > 1) {
            ocrStatus('Ramki dotarły do krawędzi zdjęcia.');
            return;
        }
        changed[key] = next;
    }
    pendingOcr.requests = {};
    pendingOcr.regions = changed;
    renderOcrBoxes();
    ocrStatus('Sprawdź położenie ramek i wybierz „Odczytaj pola”.');
}

ocrImageArea.addEventListener('pointerdown', event => {
    if (pendingOcr && $('ocrCorners').getAttribute('aria-pressed') === 'true') {
        event.preventDefault();
        const point = ocrPoint(event);
        ocrCorners.push(point);
        const mark = element('span', String(ocrCorners.length), 'ocr-corner');
        mark.style.left = (point.x * 100) + '%';
        mark.style.top = (point.y * 100) + '%';
        $('ocrCornerMarks').append(mark);
        if (ocrCorners.length === 4) rectifyInvoice();
        else ocrStatus(['Wskaż prawy górny róg.', 'Wskaż prawy dolny róg.', 'Wskaż lewy dolny róg.'][ocrCorners.length - 1]);
        return;
    }
    if (pendingOcr && $('ocrMoveTemplate').getAttribute('aria-pressed') === 'true') {
        if (!Object.keys(pendingOcr.regions).length) { ocrStatus('Najpierw zastosuj wzorzec lub zaznacz pola.'); return; }
        event.preventDefault();
        templatePointers.set(event.pointerId, ocrPoint(event));
        ocrImageArea.setPointerCapture(event.pointerId);
        snapshotTemplateGesture();
        return;
    }
    if (!pendingOcr || $('ocrCorners').getAttribute('aria-pressed') === 'true' || $('ocrMove').getAttribute('aria-pressed') === 'true' || !event.isPrimary) return;
    event.preventDefault();
    const point = ocrPoint(event);
    const region = pendingOcr.regions[selectedOcrField];
    const rect = ocrImageArea.getBoundingClientRect();
    const distance = region ? Math.hypot((point.x-region.x-region.w)*rect.width, (point.y-region.y-region.h)*rect.height) : Infinity;
    const inside = region && point.x >= region.x && point.x <= region.x+region.w &&
        point.y >= region.y && point.y <= region.y+region.h;
    const mode = distance <= 24 ? 'resize' : inside ? 'move' : 'draw';
    ocrDrag = { start: point, key: selectedOcrField, pointer: event.pointerId, mode, original: region ? { ...region } : null };
    delete pendingOcr.requests[selectedOcrField];
    ocrImageArea.setPointerCapture(event.pointerId);
});

ocrImageArea.addEventListener('pointermove', event => {
    if (templatePointers.has(event.pointerId)) {
        event.preventDefault();
        templatePointers.set(event.pointerId, ocrPoint(event));
        moveTemplateGesture();
        return;
    }
    if (!ocrDrag || event.pointerId !== ocrDrag.pointer) return;
    const point = ocrPoint(event), start = ocrDrag.start;
    const dx = point.x - start.x, dy = point.y - start.y;
    let region;
    if (ocrDrag.mode === 'move') {
        const old = ocrDrag.original;
        region = { ...old, x:Math.max(0, Math.min(1-old.w, old.x+dx)), y:Math.max(0, Math.min(1-old.h, old.y+dy)) };
    } else if (ocrDrag.mode === 'resize') {
        const old = ocrDrag.original;
        region = { ...old, w:Math.max(.005, Math.min(1-old.x, old.w+dx)), h:Math.max(.005, Math.min(1-old.y, old.h+dy)) };
    } else {
        region = { x:Math.min(start.x, point.x), y:Math.min(start.y, point.y),
            w:Math.abs(dx), h:Math.abs(dy) };
    }
    pendingOcr.regions[ocrDrag.key] = region;
    renderOcrBoxes();
});

ocrImageArea.addEventListener('pointerup', event => {
    if (templatePointers.has(event.pointerId)) {
        templatePointers.delete(event.pointerId);
        snapshotTemplateGesture();
        return;
    }
    if (!ocrDrag || !pendingOcr || event.pointerId !== ocrDrag.pointer) return;
    const key = ocrDrag.key;
    const unchanged = ocrDrag.original && pendingOcr.regions[key] &&
        JSON.stringify(ocrDrag.original) === JSON.stringify(pendingOcr.regions[key]);
    ocrDrag = null;
    if (unchanged) return;
    const region = pendingOcr.regions[key];
    if (!region || region.w < .005 || region.h < .005) {
        delete pendingOcr.regions[key];
        renderOcrBoxes();
        ocrStatus('Zaznacz większy obszar z wartością.');
        return;
    }
    recognizeOcrRegion(key, region);

});
ocrImageArea.addEventListener('pointercancel', event => {
    if (ocrDrag && event.pointerId === ocrDrag.pointer && pendingOcr) {
        if (ocrDrag.original) pendingOcr.regions[ocrDrag.key] = ocrDrag.original;
        else delete pendingOcr.regions[ocrDrag.key];
        renderOcrBoxes();
        ocrDrag = null;
    }
    templatePointers.delete(event.pointerId);
    if (pendingOcr) snapshotTemplateGesture();
});

$('ocrCorners').addEventListener('click', () => {
    if (!pendingOcr || Object.keys(pendingOcr.requests).length || ocrDocumentRequest) {
        ocrStatus('Poczekaj na zakończenie odczytu.');
        return;
    }
    const active = $('ocrCorners').getAttribute('aria-pressed') !== 'true';
    $('ocrCorners').setAttribute('aria-pressed', String(active));
    $('ocrMove').setAttribute('aria-pressed', 'false');
    $('ocrMoveTemplate').setAttribute('aria-pressed', 'false');
    ocrImageArea.classList.remove('moving');
    ocrCorners = [];
    $('ocrCornerMarks').replaceChildren();
    ocrStatus(active ? 'Wskaż lewy górny róg faktury.' : 'Wybierz pole i zaznacz jego wartość.');
});

function rectifyInvoice() {
    const [tl,tr,br,bl] = ocrCorners;
    const cross = (a,b,c) => (b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
    if ([cross(tl,tr,br),cross(tr,br,bl),cross(br,bl,tl),cross(bl,tl,tr)].some(value => value <= .001)) {
        ocrCorners = [];
        $('ocrCornerMarks').replaceChildren();
        ocrStatus('Rogi są nieprawidłowe. Wskaż kolejno lewy górny, prawy górny, prawy dolny i lewy dolny.');
        return;
    }
    const image = $('ocrPreviewImage');
    const distance = (a,b) => Math.hypot((a.x-b.x)*image.naturalWidth,(a.y-b.y)*image.naturalHeight);
    const width = Math.max(100, Math.round(Math.max(distance(tl,tr),distance(bl,br))));
    const height = Math.max(100, Math.round(Math.max(distance(tl,bl),distance(tr,br))));
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    canvas.width = width; canvas.height = height;
    const source = document.createElement('canvas');
    source.width = image.naturalWidth; source.height = image.naturalHeight;
    const sourceContext = source.getContext('2d', { willReadFrequently:true });
    sourceContext.drawImage(image, 0, 0);
    const src = sourceContext.getImageData(0, 0, source.width, source.height);
    const dst = context.createImageData(width, height);
    const dx1 = tr.x-br.x, dx2 = bl.x-br.x, dx3 = tl.x-tr.x+br.x-bl.x;
    const dy1 = tr.y-br.y, dy2 = bl.y-br.y, dy3 = tl.y-tr.y+br.y-bl.y;
    const denominator = dx1*dy2-dx2*dy1;
    const g = Math.abs(denominator) < 1e-10 ? 0 : (dx3*dy2-dx2*dy3)/denominator;
    const h = Math.abs(denominator) < 1e-10 ? 0 : (dx1*dy3-dx3*dy1)/denominator;
    const a=tr.x-tl.x+g*tr.x, b=bl.x-tl.x+h*bl.x;
    const d=tr.y-tl.y+g*tr.y, e=bl.y-tl.y+h*bl.y;
    for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
        const u=x/(width-1), v=y/(height-1), divisor=g*u+h*v+1;
        const sx=Math.max(0,Math.min(source.width-1,Math.round(((a*u+b*v+tl.x)/divisor)*source.width)));
        const sy=Math.max(0,Math.min(source.height-1,Math.round(((d*u+e*v+tl.y)/divisor)*source.height)));
        const from=(sy*source.width+sx)*4, to=(y*width+x)*4;
        dst.data[to]=src.data[from]; dst.data[to+1]=src.data[from+1]; dst.data[to+2]=src.data[from+2]; dst.data[to+3]=255;
    }
    context.putImageData(dst,0,0);
    const data = canvas.toDataURL('image/jpeg',.92);
    originalOcrImage = new Image();
    originalOcrImage.src = data;
    $('ocrPreviewImage').src = data;
    $('ocrCorners').setAttribute('aria-pressed', 'false');
    $('ocrCornerMarks').replaceChildren();
    ocrCorners = [];
    ocrAngle = 0; $('ocrAngle').textContent = '0°';
    pendingOcr.regions = {}; pendingOcr.requests = {}; pendingOcr.lines = [];
    renderOcrBoxes();
    ocrDocumentRequest = String(++ocrSequence);
    ocrStatus('Odczytywanie wyprostowanej faktury…');
    Native.recognizeDocument(data.split(',')[1], ocrDocumentRequest);
}

window.ocrDocumentResult = (requestId,text,rawLines,error) => {
    if (!pendingOcr || requestId !== ocrDocumentRequest) return;
    ocrDocumentRequest = '';
    if (error) { ocrStatus(error); return; }
    let lines; try { lines = JSON.parse(rawLines); } catch { lines = []; }
    if (!Array.isArray(lines)) lines = [];
    pendingOcr.text = text; pendingOcr.lines = lines;
    const spatial = spatialInvoiceFields(lines, field('kind').value);
    for (const input of $('ocrSuggestions').querySelectorAll('input')) {
        if (!pendingOcr.edited.has(input.dataset.ocrKey)) input.value = '';
    }
    for (const [key, proposal] of Object.entries(spatial)) {
        if (pendingOcr.edited.has(key)) continue;
        const input = $('ocrSuggestions').querySelector('[data-ocr-key="' + key + '"]');
        if (input && !input.value) input.value = ['net','tax','gross'].includes(key) ? decimal(proposal.value) : proposal.value;
        pendingOcr.regions[key] = proposal.box;
    }
    renderOcrBoxes();
    ocrStatus('Wyprostowano fakturę. Sprawdź propozycje i zaznaczenia.');
};

function recognizeOcrRegion(key, region) {
    const image = $('ocrPreviewImage');
    const canvas = document.createElement('canvas');
    const left = Math.floor(region.x * image.naturalWidth), top = Math.floor(region.y * image.naturalHeight);
    canvas.width = Math.max(1, Math.min(image.naturalWidth - left, Math.ceil(region.w * image.naturalWidth)));
    canvas.height = Math.max(1, Math.min(image.naturalHeight - top, Math.ceil(region.h * image.naturalHeight)));
    canvas.getContext('2d').drawImage(image, left, top, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    const requestId = String(++ocrSequence);
    pendingOcr.requests[key] = requestId;
    ocrStatus('Odczytywanie zaznaczonych fragmentów…');
    Native.recognizeRegion(canvas.toDataURL('image/jpeg', .9).split(',')[1], requestId);
}

function ocrTemplates() {
    return Array.isArray(settings.ocrTemplates) ? settings.ocrTemplates : [];
}

function renderOcrTemplates(selected = '') {
    $('ocrTemplate').replaceChildren(new Option('Bez wzorca', ''), ...ocrTemplates().map(template => new Option(template.name, template.name)));
    $('ocrTemplate').value = selected;
}

$('ocrSaveTemplate').addEventListener('click', () => {
    if (!pendingOcr || !Object.keys(pendingOcr.regions).length) {
        ocrStatus('Zaznacz przynajmniej jedno pole, zanim zapiszesz wzorzec.');
        return;
    }
    const name = prompt('Nazwa wzorca faktury');
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80) { ocrStatus('Podaj nazwę wzorca (maksymalnie 80 znaków).'); return; }
    if (ocrTemplates().some(template => template.name.toLocaleLowerCase('pl') === trimmed.toLocaleLowerCase('pl'))) {
        ocrStatus('Wzorzec o tej nazwie już istnieje.');
        return;
    }
    const template = { name: trimmed, regions: JSON.parse(JSON.stringify(pendingOcr.regions)),
        anchors: invoiceAnchors(pendingOcr.lines), sellerTaxId: sellerTaxId(pendingOcr.text) };
    if (changeSettings({ ocrTemplates: [...ocrTemplates(), template] })) {
        renderOcrTemplates(trimmed);
        ocrStatus('Wzorzec zapisany. Przy kolejnym zdjęciu wybierz go i zastosuj.');
    } else ocrStatus('Nie udało się zapisać wzorca.');
});

$('ocrUseTemplate').addEventListener('click', () => {
    const template = ocrTemplates().find(item => item.name === $('ocrTemplate').value);
    if (!pendingOcr || !template) { ocrStatus('Wybierz zapisany wzorzec.'); return; }
    if (!$('ocrPreviewImage').complete || !$('ocrPreviewImage').naturalWidth) { ocrStatus('Poczekaj na załadowanie zdjęcia.'); return; }
    if (Object.keys(pendingOcr.requests).length) { ocrStatus('Poczekaj na zakończenie odczytu.'); return; }
    const match = fitInvoiceTemplate(template, invoiceAnchors(pendingOcr.lines));
    pendingOcr.regions = match.regions;
    renderOcrBoxes();
    ocrStatus(match.matches ? 'Dopasowano według znalezionych opisów: ' + match.matches + '. Sprawdź ramki i wybierz „Odczytaj pola”.'
        : 'Brak punktów dopasowania. Ustaw ramki ręcznie i wybierz „Odczytaj pola”.');

});

$('ocrReadTemplate').addEventListener('click', () => {
    if (!pendingOcr || !Object.keys(pendingOcr.regions).length) { ocrStatus('Najpierw zastosuj wzorzec lub zaznacz pola.'); return; }
    if (!$('ocrPreviewImage').complete || !$('ocrPreviewImage').naturalWidth) { ocrStatus('Poczekaj na załadowanie zdjęcia.'); return; }
    for (const [key, region] of Object.entries(pendingOcr.regions)) {
        if (ocrFields.some(field => field.key === key) && region.x >= 0 && region.y >= 0 &&
            region.w > 0 && region.h > 0 && region.x + region.w <= 1.001 && region.y + region.h <= 1.001) recognizeOcrRegion(key, region);
    }
});

function moveOcrTemplate(dx, dy, scale = 1) {
    if (!pendingOcr || !Object.keys(pendingOcr.regions).length) { ocrStatus('Najpierw zastosuj wzorzec.'); return; }
    const changed = {};
    for (const [key, r] of Object.entries(pendingOcr.regions)) {
        const next = { x: .5 + (r.x - .5) * scale + dx, y: .5 + (r.y - .5) * scale + dy, w: r.w * scale, h: r.h * scale };
        if (next.x < 0 || next.y < 0 || next.x + next.w > 1 || next.y + next.h > 1) {
            ocrStatus('Ramki dotarły do krawędzi zdjęcia.');
            return;
        }
        changed[key] = next;
    }
    pendingOcr.requests = {};
    pendingOcr.regions = changed;
    renderOcrBoxes();
    ocrStatus('Sprawdź położenie ramek i wybierz „Odczytaj pola”.');
}
for (const [id, dx, dy, scale] of [
    ['ocrShiftLeft',-.01,0,1], ['ocrShiftRight',.01,0,1], ['ocrShiftUp',0,-.01,1],
    ['ocrShiftDown',0,.01,1], ['ocrShrink',0,0,.98], ['ocrGrow',0,0,1.02]
]) $(id).addEventListener('click', () => moveOcrTemplate(dx, dy, scale));

$('ocrDeleteTemplate').addEventListener('click', () => {
    const name = $('ocrTemplate').value;
    if (!name || !confirm('Usunąć wzorzec „' + name + '”?')) return;
    if (changeSettings({ ocrTemplates: ocrTemplates().filter(template => template.name !== name) })) {
        renderOcrTemplates();
        ocrStatus('Wzorzec usunięty.');
    } else ocrStatus('Nie udało się usunąć wzorca.');
});

function rotateOcrPhoto(delta) {
    if (!pendingOcr || !originalOcrImage || !originalOcrImage.complete || !originalOcrImage.naturalWidth) return;
    if (Object.keys(pendingOcr.requests).length) { ocrStatus('Poczekaj na zakończenie odczytu.'); return; }
    const angle = Math.max(-15, Math.min(15, ocrAngle + delta));
    const canvas = document.createElement('canvas');
    canvas.width = originalOcrImage.naturalWidth;
    canvas.height = originalOcrImage.naturalHeight;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(angle * Math.PI / 180);
    context.drawImage(originalOcrImage, -canvas.width / 2, -canvas.height / 2);
    $('ocrPreviewImage').src = canvas.toDataURL('image/jpeg', .92);
    ocrAngle = angle;
    $('ocrAngle').textContent = angle + '°';
    pendingOcr.regions = {};
    pendingOcr.lines = [];
    renderOcrBoxes();
    ocrStatus('Zdjęcie obrócone. Zaznacz pola lub zastosuj wzorzec.');
}

$('ocrRotateLeft').addEventListener('click', () => rotateOcrPhoto(-1));
$('ocrRotateRight').addEventListener('click', () => rotateOcrPhoto(1));

window.ocrRegionResult = (requestId, text, error) => {
    if (!pendingOcr) return;
    const key = Object.keys(pendingOcr.requests).find(name => pendingOcr.requests[name] === requestId);
    if (!key) return;
    delete pendingOcr.requests[key];
    const value = text.trim().replace(/\s*\n\s*/g, ' ');
    if (value) {
        const input = $('ocrSuggestions').querySelector('[data-ocr-key="' + key + '"]');
        input.value = value;
        pendingOcr.edited.add(key);
        ocrStatus('Odczytano fragment. Sprawdź i popraw wartość w polu ' + ocrFields.find(item => item.key === key).label + '.');
    } else ocrStatus(error || 'Nie odczytano tekstu. Zaznacz ponownie lub wpisz wartość ręcznie.');
};

$('ocrZoomIn').addEventListener('click', () => ocrZoomTo(ocrZoom + .5));
$('ocrZoomOut').addEventListener('click', () => ocrZoomTo(ocrZoom - .5));
$('ocrMove').addEventListener('click', () => {
    const moving = $('ocrMove').getAttribute('aria-pressed') !== 'true';
    $('ocrMove').setAttribute('aria-pressed', String(moving));
    if (moving) $('ocrMoveTemplate').setAttribute('aria-pressed', 'false');
    ocrImageArea.classList.toggle('moving', moving);
});
$('ocrMoveTemplate').addEventListener('click', () => {
    const moving = $('ocrMoveTemplate').getAttribute('aria-pressed') !== 'true';
    $('ocrMoveTemplate').setAttribute('aria-pressed', String(moving));
    $('ocrMove').setAttribute('aria-pressed', 'false');
    ocrImageArea.classList.remove('moving');
    ocrDrag = null;
    templatePointers.clear();
    templateGesture = null;
    ocrStatus(moving ? 'Przesuń ramki jednym palcem albo zmień rozmiar dwoma palcami.' : 'Wybierz pole i zaznacz jego wartość.');
});
$('ocrCancel').addEventListener('click', () => {
    pendingOcr = null;
    Native.discardPhoto();
    $('ocrPreview').close();
});
$('ocrPreview').addEventListener('cancel', event => { event.preventDefault(); $('ocrCancel').click(); });
$('ocrApply').addEventListener('click', () => {
    if (!pendingOcr) return;
    if (Object.keys(pendingOcr.requests).length || ocrDocumentRequest) {
        ocrStatus('Poczekaj na zakończenie odczytu zaznaczenia.');
        return;
    }
    const inputs = [...$('ocrSuggestions').querySelectorAll('input')];
    for (const input of inputs) {
        const value = input.value.trim(), key = input.dataset.ocrKey;
        if (!value) continue;
        if (['date','purchaseDate','due'].includes(key)) {
            const match = value.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})$/);
            if (match) input.value = match[3] + '-' + match[2].padStart(2, '0') + '-' + match[1].padStart(2, '0');
            const date = new Date(input.value + 'T00:00:00Z');
            if (!/^\d{4}-\d{2}-\d{2}$/.test(input.value) || Number.isNaN(date.valueOf()) || date.toISOString().slice(0,10) !== input.value) {
                ocrStatus('Popraw datę w polu ' + ocrFields.find(item => item.key === key).label + '.');
                input.focus();
                return;
            }
        }
        if (['net','tax','gross'].includes(key) && moneyToCents(value) === null || key === 'quantity' && litersToMilliliters(value) === null) {
            ocrStatus('Popraw liczbę w polu ' + ocrFields.find(item => item.key === key).label + '.');
            input.focus();
            return;
        }
    }
    photo = pendingOcr.id;
    $('ocrText').textContent = pendingOcr.text;
    $('ocrDetails').hidden = !pendingOcr.text.trim();
    for (const input of inputs) {
        const target = field(input.dataset.ocrKey);
        if (!target || !input.value.trim()) continue;
        if (pendingOcr.edited.has(input.dataset.ocrKey) || !target.value || (input.dataset.ocrKey === 'date' && !editing && target.value === localDate())) target.value = input.value.trim();
    }
    updateDuplicateWarning();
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
    if ((invoice || value('gross')) && (!gross || gross < 0) || invoice && (!value('number') || (value('net') && net === null) || (value('tax') && tax === null))) {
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

const registerPeriodRoot = $('registerPeriod');
function setRegisterPeriod(period) {
    const range = registerPeriod(period);
    for (const key of ['from', 'to']) registerPeriodRoot.querySelector('[data-date=' + key + ']').value = range[key];
    for (const button of registerPeriodRoot.querySelectorAll('[data-register-period]')) button.setAttribute('aria-pressed', String(button.dataset.registerPeriod === period));
    renderRegister();
}
for (const button of registerPeriodRoot.querySelectorAll('[data-register-period]')) button.addEventListener('click', () => setRegisterPeriod(button.dataset.registerPeriod));
for (const input of registerPeriodRoot.querySelectorAll('[data-date]')) input.addEventListener('change', () => {
    for (const button of registerPeriodRoot.querySelectorAll('[data-register-period]')) button.setAttribute('aria-pressed', 'false');
    renderRegister();
});
setupCategoryFilters(registerFilter, 'Kategorie rejestru', renderRegister);
setRegisterPeriod('month');
setupPeriod('summaryPeriod', 'year', renderSummary);
setupPeriod('reportPeriod', 'all', renderReport);
setupFuelPeriods();
setupCategoryFilters(summaryFilter, 'Kategorie podsumowania', renderSummary);
$('search').addEventListener('input', renderRegister);
field('number').addEventListener('input', updateDuplicateWarning);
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
