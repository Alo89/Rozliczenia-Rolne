'use strict';

function moneyToCents(value) {
    const normalized = value.trim().replace(/[\s\u00a0]/g, '').replace(',', '.');
    if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(normalized)) return null;
    const [whole, fraction = ''] = normalized.split('.');
    return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function litersToMilliliters(value) {
    const normalized = value.trim().replace(/[ \u00a0\u202f]/g, '').replace(',', '.');
    if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(normalized)) return null;
    const [whole, fraction = ''] = normalized.split('.');
    return Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
}

function formatLiters(milliliters) {
    if (milliliters == null) return '';
    const whole = Math.trunc(milliliters / 1000);
    const fraction = String(milliliters % 1000).padStart(3, '0').replace(/0+$/, '');
    return fraction ? whole + ',' + fraction : String(whole);
}

function localDate(date = new Date()) {
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map(number => String(number).padStart(2, '0')).join('-');
}

function registerPeriod(period, now = new Date()) {
    if (period === 'all') return { from: '', to: '' };
    const to = localDate(now);
    if (period === 'year') return { from: now.getFullYear() + '-01-01', to };
    const months = period === 'quarter' ? 3 : 1;
    const start = new Date(now.getFullYear(), now.getMonth() - months, 1);
    start.setDate(Math.min(now.getDate(), new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()));
    return { from: localDate(start), to };
}

function invoiceNumberKey(number) {
    return (number || '').normalize('NFC').replace(/\s+/g, '').toLocaleLowerCase('pl');
}

function duplicateInvoices(entries, number, excludeId = '') {
    const key = invoiceNumberKey(number);
    return key ? entries.filter(entry => entry.type === 'invoice' && entry.id !== excludeId && invoiceNumberKey(entry.number) === key) : [];
}

function fuelPeriod(year, season) {
    return season === 'february'
        ? { from: localDate(new Date(year - 1, 7, 1)), to: localDate(new Date(year, 0, 31)) }
        : { from: localDate(new Date(year, 1, 1)), to: localDate(new Date(year, 6, 31)) };
}

function latestClosedFuelPeriod(now = new Date()) {
    const month = now.getMonth();
    return { year: now.getFullYear() - (month === 0 ? 1 : 0), season: month >= 1 && month < 7 ? 'february' : 'august' };
}

function reportDate(entry) {
    return entry.purchaseDate || entry.date;
}

function periodEntries(entries, from, to, getDate = entry => entry.date) {
    return entries.filter(entry => {
        const date = getDate(entry);
        return (!from || date >= from) && (!to || date <= to);
    });
}

const reportColumnLabels = {
    ordinal: 'Lp.',
    date: 'Data wystawienia', purchaseDate: 'Data zakupu', number: 'Numer faktury', party: 'Kontrahent',
    kind: 'Rodzaj', group: 'Kategoria', quantityMilli: 'Ilość (l)', net: 'Netto (PLN)', tax: 'VAT (PLN)', gross: 'Brutto (PLN)',
    due: 'Termin płatności', note: 'Opis'
};

function reportColumnLayout(saved) {
    const known = Object.keys(reportColumnLabels);
    const layout = Array.isArray(saved) ? saved : [];
    const result = known.map(key => ({ key, enabled: !['due', 'note'].includes(key) }));
    if (!layout.length) return result;
    const valid = [];
    for (const column of layout) {
        if (column && known.includes(column.key) && !valid.some(existing => existing.key === column.key)) {
            valid.push({ key: column.key, enabled: column.enabled === true });
        }
    }
    if (!valid.some(column => column.key === 'ordinal')) valid.unshift({ key: 'ordinal', enabled: true });
    if (!valid.some(column => column.key === 'quantityMilli')) {
        const firstAmount = valid.findIndex(column => ['net', 'tax', 'gross'].includes(column.key));
        valid.splice(firstAmount < 0 ? valid.length : firstAmount, 0, { key: 'quantityMilli', enabled: true });
    }
    const normalized = [...valid, ...result.filter(column => !valid.some(existing => existing.key === column.key))
        .map(column => ({ ...column, enabled: false }))];
    return normalized.some(column => column.enabled) ? normalized : result;
}

function reportNumericTotals(entries) {
    const totals = new Map([['net', null], ['tax', null], ['gross', null], ['quantityMilli', null]]);
    for (const entry of entries) {
        for (const [key, total] of totals) {
            if (Number.isSafeInteger(entry[key])) totals.set(key, (total ?? 0) + entry[key]);
        }
    }
    return totals;
}

const anchorPatterns = [
    ['issue', /data\s+wystawienia/i],
    ['sale', /data\s+(?:sprzedaży|sprzedazy|zakupu)/i],
    ['seller', /\bsprzedawca\b/i],
    ['buyer', /\bnabywca\b/i],
    ['gross', /(?:razem|wartość|wartosc)\s+brutto|do\s+zapłaty|do\s+zaplaty/i],
    ['net', /(?:razem|wartość|wartosc)\s+netto/i]
];

function invoiceAnchors(lines) {
    const anchors = [];
    for (const [key, pattern] of anchorPatterns) {
        const matches = lines.filter(line => typeof line.text === 'string' && pattern.test(line.text) &&
            [line.x, line.y, line.w, line.h].every(Number.isFinite));
        if (matches.length === 1) {
            const line = matches[0];
            anchors.push({ key, x: line.x + line.w / 2, y: line.y + line.h / 2 });
        }
    }
    return anchors;
}

function fitInvoiceTemplate(template, current) {
    const pairs = (Array.isArray(template.anchors) ? template.anchors : []).flatMap(anchor => {
        const match = current.find(item => item.key === anchor.key);
        return match && [anchor.x, anchor.y, match.x, match.y].every(Number.isFinite)
            ? [{ old: anchor, current: match }] : [];
    });
    if (!pairs.length) return { regions: JSON.parse(JSON.stringify(template.regions)), matches: 0 };
    const mean = (items, side, axis) => items.reduce((sum, item) => sum + item[side][axis], 0) / items.length;
    const ox = mean(pairs, 'old', 'x'), oy = mean(pairs, 'old', 'y');
    const nx = mean(pairs, 'current', 'x'), ny = mean(pairs, 'current', 'y');
    let numerator = 0, denominator = 0;
    for (const pair of pairs) {
        numerator += (pair.old.x - ox) * (pair.current.x - nx) + (pair.old.y - oy) * (pair.current.y - ny);
        denominator += (pair.old.x - ox) ** 2 + (pair.old.y - oy) ** 2;
    }
    const scale = denominator > .0025 ? Math.max(.5, Math.min(2, numerator / denominator)) : 1;
    const regions = {};
    for (const [key, region] of Object.entries(template.regions)) {
        const x = nx + (region.x - ox) * scale, y = ny + (region.y - oy) * scale;
        const w = region.w * scale, h = region.h * scale;
        const left = Math.max(0, Math.min(1, x)), top = Math.max(0, Math.min(1, y));
        const right = Math.max(0, Math.min(1, x + w)), bottom = Math.max(0, Math.min(1, y + h));
        if (right > left && bottom > top) regions[key] = { x: left, y: top, w: right - left, h: bottom - top };
    }
    return { regions, matches: pairs.length };
}

function sellerTaxId(text) {
    const seller = text.search(/\bsprzedawca\b/i);
    if (seller < 0) return '';
    const section = text.slice(seller + 10).split(/\bnabywca\b/i)[0].slice(0, 500);
    const match = section.match(/\bNIP\s*[:.]?\s*((?:\d[\s-]*){10})(?!\d)/i);
    return match ? match[1].replace(/\D/g, '') : '';
}

function suggestInvoiceTemplate(templates, lines, text) {
    const current = invoiceAnchors(lines), taxId = sellerTaxId(text);
    const scores = templates.map(template => {
        const saved = Array.isArray(template.anchors) ? template.anchors : [];
        const fit = fitInvoiceTemplate(template, current);
        const common = fit.matches;
        const idMatch = !!(taxId && template.sellerTaxId && taxId === template.sellerTaxId);
        const idConflict = !!(taxId && template.sellerTaxId && taxId !== template.sellerTaxId);
        return { template, matches: common, idMatch, score: idConflict ? -1 : common + (idMatch ? 10 : 0), saved: saved.length };
    }).filter(item => item.score > 0).sort((a, b) => b.score - a.score);
    if (!scores.length) return null;
    const best = scores[0], tied = scores.length > 1 && scores[1].score === best.score;
    const strong = !tied && (best.idMatch && best.matches >= 2 ||
        !taxId && !best.template.sellerTaxId && best.matches >= 3 && best.matches === best.saved);
    return { name: best.template.name, matches: best.matches, strong };
}

function categoryKey(name) {
    return (name || '').trim().normalize('NFC').toLocaleLowerCase('pl');
}

function categoryCatalog(entries, saved) {
    const categories = new Map();
    for (const category of saved) categories.set(categoryKey(category.name), category);
    for (const { group } of entries) {
        const key = categoryKey(group);
        if (key && !categories.has(key)) categories.set(key, { name: group });
    }
    return categories;
}

function categoryRename(entries, saved, oldKey, name) {
    const key = categoryKey(name);
    if (!key) return { error: 'Podaj nazwę kategorii.' };
    const catalog = categoryCatalog(entries, saved);
    const category = catalog.get(oldKey);
    if (!category) return { error: 'Nie znaleziono kategorii.' };
    if (key !== oldKey && catalog.has(key)) {
        return { error: 'Kategoria o tej nazwie już istnieje.' };
    }
    return {
        categories: [...saved.filter(item => categoryKey(item.name) !== oldKey), { ...category, name }],
        entries: entries.filter(entry => categoryKey(entry.group) === oldKey)
            .map(({ id, group }) => ({ id, group }))
    };
}

function invoicesForReport(entries, categories, included = null) {
    return entries.filter(entry => {
        const key = categoryKey(entry.group);
        return entry.type === 'invoice' && !!key && categories.has(key) && !categories.get(key).excludeReport
            && (included === null || included.has(key));
    });
}

function summarize(entries, categories = new Map()) {
    const totals = { income: 0, expense: 0, balance: 0, groups: new Map() };
    for (const entry of entries) {
        const category = categories.get(categoryKey(entry.group));
        if (entry.excluded || category?.excludeSummary || !Number.isSafeInteger(entry.gross)) continue;
        const group = category?.name || entry.group || 'Bez kategorii';
        if (!totals.groups.has(group)) totals.groups.set(group, { income: 0, expense: 0 });
        totals[entry.kind] += entry.gross;
        totals.groups.get(group)[entry.kind] += entry.gross;
    }
    totals.balance = totals.income - totals.expense;
    return totals;
}

function spatialInvoiceFields(lines, kind = 'expense') {
    const usable = lines.filter(line => typeof line.text === 'string' &&
        [line.x, line.y, line.w, line.h].every(Number.isFinite));
    const proposals = {};
    const specifications = [
        ['number', /(?:faktura(?:\s+VAT)?\s*(?:nr|numer)|numer\s+faktury)/i, /[A-Za-z0-9][A-Za-z0-9./-]*\d[A-Za-z0-9./-]*/],
        ['date', /(?:data\s+wystawienia|wystawiono)/i, /(?:20\d{2}[.\/-]\d{1,2}[.\/-]\d{1,2}|\d{1,2}[.\/-]\d{1,2}[.\/-]20\d{2})/],
        ['purchaseDate', /data\s+(?:sprzedaży|sprzedazy|zakupu)/i, /(?:20\d{2}[.\/-]\d{1,2}[.\/-]\d{1,2}|\d{1,2}[.\/-]\d{1,2}[.\/-]20\d{2})/],
        ['due', /termin\s+(?:płatności|platnosci|zapłaty|zaplaty)/i, /(?:20\d{2}[.\/-]\d{1,2}[.\/-]\d{1,2}|\d{1,2}[.\/-]\d{1,2}[.\/-]20\d{2})/],
        ['gross', /(?:razem\s+brutto|wartość\s+brutto|wartosc\s+brutto|do\s+zapłaty|do\s+zaplaty)/i, /\d[\d \u00a0]*[,.]\d{2}(?!\d)/],
        ['net', /(?:razem\s+netto|wartość\s+netto|wartosc\s+netto)/i, /\d[\d \u00a0]*[,.]\d{2}(?!\d)/],
        ['tax', /(?:kwota\s+VAT|razem\s+VAT)/i, /\d[\d \u00a0]*[,.]\d{2}(?!\d)/],
        ['party', kind === 'income' ? /\bnabywca\s*:?/i : /\bsprzedawca\s*:?/i, /[^\s].+/]
    ];
    for (const [key, label, valuePattern] of specifications) {
        const labels = usable.filter(line => label.test(line.text));
        if (labels.length !== 1) continue;
        const anchor = labels[0], found = anchor.text.match(label);
        const inline = anchor.text.slice(found.index + found[0].length).replace(/^\s*[:.]?\s*/, '');
        let value = inline.match(valuePattern)?.[0], source = anchor;
        if (!value) {
            const nearby = usable.filter(line => line !== anchor &&
                ((Math.abs(line.y - anchor.y) < Math.max(anchor.h, line.h) * .7 && line.x >= anchor.x + anchor.w - .01 && line.x - anchor.x - anchor.w < .18)
                || (line.y > anchor.y && line.y - anchor.y < Math.max(anchor.h * 3, .035) && Math.abs(line.x - anchor.x) < .15)))
                .filter(line => valuePattern.test(line.text) && !/^(?:NIP|data|termin|nabywca|sprzedawca)\b/i.test(line.text));
            if (nearby.length !== 1) continue;
            source = nearby[0]; value = source.text.match(valuePattern)[0];
        }
        if (['date','purchaseDate','due'].includes(key)) {
            const parts = value.split(/[.\/-]/);
            const ordered = parts[0].length === 4 ? parts : [parts[2],parts[1],parts[0]];
            const iso = ordered.map(part => part.padStart(2,'0')).join('-');
            const date = new Date(iso + 'T00:00:00Z');
            if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0,10) !== iso) continue;
            value = iso;
        }
        if (['gross','net','tax'].includes(key)) {
            value = moneyToCents(value);
            if (value === null) continue;
        }
        proposals[key] = { value, box: { x:source.x, y:source.y, w:source.w, h:source.h } };
    }

    // Only propose fuel quantities when the product and quantity column are unambiguous.
    const headers = usable.flatMap(line => (line.words || []).filter(word => /^(?:ilość|ilosc)$/i.test(word.text)));
    const fuel = usable.filter(line => /olej\s+napędowy|olej\s+napedowy/i.test(line.text));
    if (headers.length === 1 && fuel.length) {
        const header = headers[0], quantities = [];
        for (const line of fuel) {
            const words = usable.flatMap(item => item.words || []).filter(word =>
                Math.abs((word.y + word.h/2) - (line.y + line.h/2)) < Math.max(line.h, word.h) * .7 &&
                Math.abs((word.x + word.w/2) - (header.x + header.w/2)) < .06 &&
                /^\d+(?:[,.]\d{1,3})?$/.test(word.text));
            const units = usable.flatMap(item => item.words || []).filter(word =>
                Math.abs((word.y + word.h/2) - (line.y + line.h/2)) < Math.max(line.h, word.h) * .7 &&
                /^(?:l|litr|litry|litrów|litrow)$/i.test(word.text));
            if (words.length !== 1 || units.length !== 1) { quantities.length = 0; break; }
            const amount = litersToMilliliters(words[0].text);
            if (amount === null) { quantities.length = 0; break; }
            quantities.push({ amount, word: words[0] });
        }
        if (quantities.length === fuel.length && quantities.length > 0) {
            const total = quantities.reduce((sum, item) => sum + item.amount, 0);
            const left = Math.min(...quantities.map(item => item.word.x));
            const top = Math.min(...quantities.map(item => item.word.y));
            const right = Math.max(...quantities.map(item => item.word.x + item.word.w));
            const bottom = Math.max(...quantities.map(item => item.word.y + item.word.h));
            proposals.quantity = { value: formatLiters(total), box:{ x:left, y:top, w:right-left, h:bottom-top } };
        }

    }
    return proposals;
}

function readInvoice(text) {
    const fields = {};
    const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const invoice = text.match(/\bfaktura(?:\s+VAT)?\s*(?:(?:nr\.?|numer)\s*[:.]?\s*)?([\w./-]*\d[\w./-]*)/i);
    if (invoice) fields.number = invoice[1];

    const dateFor = label => {
        const line = lines.findIndex(line => label.test(line));
        if (line < 0) return '';
        const pattern = /\b(?:(20\d\d)[.\/-](\d{1,2})[.\/-](\d{1,2})|(\d{1,2})[.\/-](\d{1,2})[.\/-](20\d\d))\b/;
        const next = lines[line + 1] || '';
        const match = lines[line].match(pattern) || (/^\d/.test(next) ? next.match(pattern) : null);
        const parts = !match ? [] : match[1] ? match.slice(1, 4) : match.slice(4, 7).reverse();
        if (!parts.length) return '';
        const result = parts.map(part => part.padStart(2, '0')).join('-');
        const date = new Date(result + 'T00:00:00Z');
        return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === result ? result : '';
    };
    fields.date = dateFor(/(?:data wystawienia|wystawiono dnia|wystawiono)/i);
    fields.purchaseDate = dateFor(/(?:data sprzedaży|data zakupu)/i);
    fields.due = dateFor(/termin (płatności|zapłaty)/i);

    for (const [field, label] of [
        ['gross', /(?:razem brutto|wartość brutto|do zapłaty)\s*:?/i],
        ['net', /(?:razem netto|wartość netto)\s*:?/i],
        ['tax', /(?:kwota VAT|razem VAT)\s*:?/i]
    ]) {
        for (const line of lines) {
            const match = line.match(label);
            if (!match) continue;
            const candidate = line.slice(match.index + match[0].length).match(/^\s*(\d[\d \u00a0]*[,.]\d{2})(?!\d)/);
            if (candidate) {
                const amount = moneyToCents(candidate[1]);
                if (amount !== null) {
                    fields[field] = amount;
                    break;
                }
            }
        }
    }

    for (const [field, role] of [['seller', 'sprzedawca'], ['buyer', 'nabywca']]) {
        const label = new RegExp('^' + role + '\\s*:?', 'i');
        const index = lines.findIndex(line => label.test(line));
        if (index >= 0) {
            const candidate = lines[index].replace(label, '').trim() || lines[index + 1] || '';
            if (!/^(nip|adres|nabywca|sprzedawca|odbiorca)\b/i.test(candidate)) fields[field] = candidate;
        }
    }
    return fields;
}

if (typeof module !== 'undefined') module.exports = { registerPeriod, duplicateInvoices, moneyToCents, periodEntries, summarize, readInvoice, categoryKey, categoryCatalog, invoicesForReport, categoryRename, fuelPeriod, latestClosedFuelPeriod, reportDate, reportColumnLabels, reportColumnLayout, reportNumericTotals, litersToMilliliters, formatLiters, invoiceAnchors, fitInvoiceTemplate, sellerTaxId, suggestInvoiceTemplate, spatialInvoiceFields };
