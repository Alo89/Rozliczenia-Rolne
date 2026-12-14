'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { moneyToCents, periodEntries, summarize, readInvoice } = require('../app/src/main/assets/model');

test('converts Polish currency to whole grosze', () => {
    assert.equal(moneyToCents('1 234,56'), 123456);
    assert.equal(moneyToCents('0,05'), 5);
    assert.equal(moneyToCents('12.3'), 1230);
    for (const invalid of ['', '-2', '1,234', '3 PLN', '1e3']) {
        assert.equal(moneyToCents(invalid), null);
    }
});

test('filters inclusive dates and omits excluded entries only from totals', () => {
    const entries = [
        { date: '2026-01-01', kind: 'income', gross: 450, group: 'Zboże' },
        { date: '2026-12-31', kind: 'expense', gross: 120, group: 'Paliwo' },
        { date: '2026-11-30', kind: 'expense', gross: 60, group: 'Paliwo', excluded: true },
        { date: '2027-01-01', kind: 'income', gross: 999, group: 'Zboże' }
    ];
    const period = periodEntries(entries, '2026-01-01', '2026-12-31');
    assert.equal(period.length, 3);
    const total = summarize(period);
    assert.equal(total.balance, 330);
    assert.deepEqual(total.groups.get('Paliwo'), { income: 0, expense: 120 });
});

test('extracts labelled Polish invoice data and ignores unrelated dates and values', () => {
    const parsed = readInvoice(['Faktura VAT nr FV/2/2026', 'Data wystawienia: 7.12.2026',
        'Termin płatności: 2026-12-21', 'Sprzedawca: Firma A', 'Nabywca:', 'Firma B',
        'Razem netto: 1 000,00 PLN', 'Kwota VAT 230,00', 'Do zapłaty 1 230,00 PLN'].join('\n'));
    assert.deepEqual(parsed, { number: 'FV/2/2026', date: '2026-12-07', purchaseDate: '', due: '2026-12-21',
        gross: 123000, net: 100000, tax: 23000, seller: 'Firma A', buyer: 'Firma B' });
    const unreliable = readInvoice('Data wystawienia: 31.02.2026\n08.01.2026\nKwota 100,00');
    assert.deepEqual(unreliable, { date: '', purchaseDate: '', due: '' });
});

test('existing groups and newly defined categories apply independent exclusions', () => {
    const { categoryCatalog, categoryKey, invoicesForReport } = require('../app/src/main/assets/model');
    const entries = [
        { id: 'legacy', type: 'invoice', group: 'Paliwo', gross: 400, kind: 'expense' },
        { id: 'report-only', type: 'invoice', group: 'Nawozy', gross: 200, kind: 'expense' },
        { id: 'summary-only', type: 'invoice', group: ' NASIONA ', gross: 100, kind: 'expense' },
        { id: 'individual', type: 'invoice', group: '', gross: 900, kind: 'income', excluded: true },
        { id: 'manual', type: 'other', group: '', gross: 300, kind: 'income' }
    ];
    const catalog = categoryCatalog(entries, [
        { name: 'Nawozy', excludeSummary: true },
        { name: 'Nasiona', excludeReport: true },
        { name: 'Zboże' }
    ]);
    assert.equal(catalog.get(categoryKey(' PALIWO ')).name, 'Paliwo');
    assert.equal(catalog.get(categoryKey('Zboże')).name, 'Zboże');
    assert.equal(catalog.size, 4);
    const total = summarize(entries, catalog);
    assert.deepEqual([total.income, total.expense, total.balance], [300, 500, -200]);
    assert.deepEqual(total.groups.get('Nasiona'), { income: 0, expense: 100 });
    assert.equal(total.groups.has('Nawozy'), false);
    assert.deepEqual(invoicesForReport(entries, catalog).map(entry => entry.id), ['legacy', 'report-only']);
    assert.equal(entries.length, 5);
});

test('renaming preserves exclusions and identifies every matching historical entry by ID', () => {
    const { categoryRename } = require('../app/src/main/assets/model');
    const entries = [
        { id: 'existing-id', group: 'Paliwo', gross: 1900 },
        { id: 'legacy-id', group: ' PALIWO ', gross: 2300 },
        { id: 'another-id', group: 'Części', gross: 3000 }
    ];
    const saved = [{ name: 'Paliwo', excludeSummary: true, excludeReport: false }, { name: 'Nasiona' }];
    const renamed = categoryRename(entries, saved, 'paliwo', 'Olej napędowy');
    assert.deepEqual(renamed.categories, [
        { name: 'Nasiona' }, { name: 'Olej napędowy', excludeSummary: true, excludeReport: false }
    ]);
    assert.deepEqual(renamed.entries, [
        { id: 'existing-id', group: 'Paliwo' }, { id: 'legacy-id', group: ' PALIWO ' }
    ]);
    assert.equal(entries[0].gross, 1900);
    assert.deepEqual(categoryRename(entries, saved, 'paliwo', 'PALIWO').entries, renamed.entries);
    assert.deepEqual(categoryRename(entries, saved, 'nasiona', 'Zboże').entries, []);
    assert.deepEqual(categoryRename(entries, saved, 'części', 'Narzędzia').entries, [
        { id: 'another-id', group: 'Części' }
    ]);
    assert.match(categoryRename(entries, saved, 'paliwo', 'Części').error, /już istnieje/);
    assert.match(categoryRename(entries, saved, 'paliwo', 'NASIONA').error, /już istnieje/);
    assert.match(categoryRename(entries, saved, 'paliwo', ' ').error, /Podaj nazwę/);
});

test('fuel presets use the application year and end in January or July', () => {
    const { fuelPeriod, latestClosedFuelPeriod } = require('../app/src/main/assets/model');
    assert.deepEqual(fuelPeriod(2026, 'february'), { from: '2025-08-01', to: '2026-01-31' });
    assert.deepEqual(fuelPeriod(2026, 'august'), { from: '2026-02-01', to: '2026-07-31' });
    assert.deepEqual(latestClosedFuelPeriod(new Date(2026, 0, 31)), { year: 2025, season: 'august' });
    assert.deepEqual(latestClosedFuelPeriod(new Date(2026, 1, 1)), { year: 2026, season: 'february' });
    assert.deepEqual(latestClosedFuelPeriod(new Date(2026, 6, 31)), { year: 2026, season: 'february' });
    assert.deepEqual(latestClosedFuelPeriod(new Date(2026, 7, 1)), { year: 2026, season: 'august' });
});

test('report columns keep saved order and old invoices remain searchable by date', () => {
    const { reportColumnLayout, reportDate } = require('../app/src/main/assets/model');
    const chosen = reportColumnLayout([
        { key:'tax', enabled:true }, { key:'number', enabled:true },
        { key:'tax', enabled:true }, { key:'unknown', enabled:true }
    ]);
    assert.deepEqual(chosen.filter(column => column.enabled).map(column => column.key), ['ordinal','quantityMilli','tax','number']);
    assert.deepEqual(reportColumnLayout()[0], { key: 'ordinal', enabled: true });
    assert.deepEqual(reportColumnLayout([{ key: 'tax', enabled: true }, { key: 'ordinal', enabled: false }]).slice(1, 3),
        [{ key: 'tax', enabled: true }, { key: 'ordinal', enabled: false }]);
    assert.equal(reportColumnLayout().some(column => column.key === 'purchaseDate' && column.enabled), true);
    const entries = [
        { id:'cross-boundary', date:'2026-08-01', purchaseDate:'2026-07-31' },
        { id:'legacy', date:'2026-02-01' },
        { id:'outside', date:'2026-08-01' }
    ];
    assert.deepEqual(periodEntries(entries, '2026-02-01', '2026-07-31', reportDate).map(entry => entry.id),
        ['cross-boundary','legacy']);
});

test('the VAT report respects both chosen categories and category exclusions', () => {
    const { categoryCatalog, invoicesForReport } = require('../app/src/main/assets/model');
    const entries = [
        { id: 'outside', type: 'invoice', date: '2025-12-31', group: 'Paliwo' },
        { id: 'first', type: 'invoice', date: '2026-01-01', group: 'PALIWO' },
        { id: 'last', type: 'invoice', date: '2026-06-30', group: 'Paliwo' },
        { id: 'seed', type: 'invoice', date: '2026-03-01', group: 'Nasiona' },
        { id: 'excluded', type: 'invoice', date: '2026-03-01', group: 'Części' },
        { id: 'manual', type: 'other', date: '2026-03-01', group: 'Paliwo' }
    ];
    const catalog = categoryCatalog(entries, [{ name: 'Części', excludeReport: true }]);
    const period = periodEntries(entries, '2026-01-01', '2026-06-30');
    const ids = keys => invoicesForReport(period, catalog, keys).map(item => item.id);
    assert.deepEqual(ids(new Set(['paliwo'])), ['first', 'last']);
    assert.deepEqual(ids(new Set(['paliwo', 'nasiona', 'części'])), ['first', 'last', 'seed']);
    assert.deepEqual(ids(null), ['first', 'last', 'seed']);
    assert.deepEqual(ids(new Set()), []);
});

test('report sums integer grosze and preserves missing amounts', () => {
    const { reportNumericTotals } = require('../app/src/main/assets/model');
    const entries = [{ net: 111, tax: null, gross: 123 }, { net: 203, gross: 205 }, { net: 0, gross: 1 }];
    assert.deepEqual([...reportNumericTotals(entries)], [['net', 314], ['tax', null], ['gross', 329], ['quantityMilli', null]]);
    assert.equal(reportNumericTotals([{ tax: 0 }]).get('tax'), 0);
});

test('liters retain three decimal places and sum independently of invoice amounts', () => {
    const { litersToMilliliters, formatLiters, reportNumericTotals, reportColumnLayout } = require('../app/src/main/assets/model');
    assert.equal(litersToMilliliters('1 234,567'), 1234567);
    assert.equal(litersToMilliliters('10.5'), 10500);
    assert.equal(litersToMilliliters('0'), 0);
    for (const invalid of ['', '-2', '1,1234', '12 l', '3e4']) assert.equal(litersToMilliliters(invalid), null);
    assert.equal(formatLiters(null), '');
    assert.equal(formatLiters(0), '0');
    assert.equal(formatLiters(1234567), '1234,567');
    assert.equal(formatLiters(10500), '10,5');
    const totals = reportNumericTotals([{ quantityMilli: 10500 }, {}, { quantityMilli: 1234 }, { quantityMilli: null }]);
    assert.equal(formatLiters(totals.get('quantityMilli')), '11,734');
    assert.equal(reportNumericTotals([{}]).get('quantityMilli'), null);
    assert.equal(reportColumnLayout([{ key: 'quantityMilli', enabled: false }, { key: 'net', enabled: true }])
        .find(column => column.key === 'quantityMilli').enabled, false);
});

test('OCR accepts common labels for invoice number and purchase date', () => {
    const { readInvoice } = require('../app/src/main/assets/model');
    const result = readInvoice('FAKTURA VAT FV/123/2026\nData sprzedaży: 31.07.2026\nSprzedawca\nStacja Paliw');
    assert.equal(result.number, 'FV/123/2026');
    assert.equal(result.purchaseDate, '2026-07-31');
    assert.equal(result.seller, 'Stacja Paliw');
});

test('invoice templates align using stable OCR labels and preserve legacy templates', () => {
    const { invoiceAnchors, fitInvoiceTemplate } = require('../app/src/main/assets/model');
    const source = [{text:'Data wystawienia',x:.1,y:.1,w:.2,h:.05},
        {text:'Sprzedawca',x:.1,y:.5,w:.2,h:.05}];
    const moved = source.map(line => ({...line,x:line.x+.1,y:line.y+.05}));
    const template = {regions:{number:{x:.3,y:.2,w:.1,h:.05}},anchors:invoiceAnchors(source)};
    const result = fitInvoiceTemplate(template, invoiceAnchors(moved));
    assert.equal(result.matches,2);
    assert.ok(Math.abs(result.regions.number.x - .4) < 1e-8);
    assert.ok(Math.abs(result.regions.number.y - .25) < 1e-8);
    assert.deepEqual(fitInvoiceTemplate({regions:template.regions},[]),{regions:template.regions,matches:0});
    assert.equal(invoiceAnchors([...source,source[0]]).some(anchor => anchor.key === 'issue'),false);
});


test('template recommendation requires matching seller or multiple unique anchors', () => {
    const { sellerTaxId, suggestInvoiceTemplate, invoiceAnchors } = require('../app/src/main/assets/model');
    const text = 'Sprzedawca\nNIP: 123-456-78-90\nNabywca\nNIP: 1112223334';
    assert.equal(sellerTaxId(text), '1234567890');
    const lines = [
        {text:'Data wystawienia',x:.1,y:.1,w:.2,h:.05},
        {text:'Sprzedawca',x:.1,y:.4,w:.2,h:.05},
        {text:'Do zapłaty',x:.1,y:.8,w:.2,h:.05}
    ];
    const template = {name:'Stacja',sellerTaxId:'1234567890',anchors:invoiceAnchors(lines),regions:{number:{x:.4,y:.1,w:.2,h:.05}}};
    assert.deepEqual(suggestInvoiceTemplate([template],lines,text),{name:'Stacja',matches:3,strong:true});
    assert.equal(suggestInvoiceTemplate([template],lines,text.replace('123-456-78-90','987-654-32-10')),null);
    assert.equal(suggestInvoiceTemplate([template,{...template,name:'Druga'}],lines,text).strong,false);
    assert.equal(suggestInvoiceTemplate([{name:'Stary',regions:template.regions}],lines,text),null);
});

test('invoice report omits entries without an enabled category', () => {
    const { categoryCatalog, invoicesForReport } = require('../app/src/main/assets/model');
    const rows = [
        { id:'a',type:'invoice',group:'Paliwo' }, { id:'b',type:'invoice',group:'Oleje' },
        { id:'c',type:'invoice',group:'Prywatne' }, { id:'d',type:'invoice',group:'' },
        { id:'e',type:'invoice' }, { id:'f',type:'other',group:'Paliwo' }
    ];
    const catalog = categoryCatalog(rows, [{name:'Paliwo',excludeReport:false},
        {name:'Oleje',excludeReport:false},{name:'Prywatne',excludeReport:true}]);
    assert.deepEqual(invoicesForReport(rows,catalog).map(row=>row.id),['a','b']);
    catalog.get('oleje').excludeReport = true;
    catalog.get('prywatne').excludeReport = false;
    assert.deepEqual(invoicesForReport(rows,catalog).map(row=>row.id),['a','c']);
});

test('spatial invoice extraction links values to labels and fuel table positions', () => {
    const { spatialInvoiceFields } = require('../app/src/main/assets/model');
    const line = (text,x,y,w=.2,h=.03,words=[])=>({text,x,y,w,h,words});
    const word = (text,x,y,w=.04,h=.025)=>({text,x,y,w,h});
    const lines=[
        line('Data sprzedaży',.1,.1),
        line('31.07.2026',.32,.1),
        line('Numer faktury',.1,.18),
        line('FV/123/2026',.32,.18),
        line('Ilość',.65,.3,.08,.03,[word('Ilość',.65,.3)]),
        line('Olej napędowy',.1,.4,.3,.03,[word('Olej',.1,.4)]),
        line('12,345 l',.64,.4,.12,.03,[word('12,345',.64,.4,.06),word('l',.75,.4)]),
        line('Olej napędowy',.1,.5,.3,.03,[word('Olej',.1,.5)]),
        line('20,500 l',.64,.5,.12,.03,[word('20,500',.64,.5,.06),word('l',.75,.5)]),
        line('Do zapłaty 123,00',.1,.8,.4,.03)
    ];
    const result = spatialInvoiceFields(lines);
    assert.equal(result.purchaseDate.value,'2026-07-31');
    assert.equal(result.number.value,'FV/123/2026');
    assert.equal(result.gross.value,12300);
    assert.equal(result.quantity.value,'32,845');
    assert.equal(result.purchaseDate.box.x,.32);
    const ambiguous = [...lines,line('05.07.2026',.32,.1)];
    assert.equal(spatialInvoiceFields(ambiguous).purchaseDate,undefined);
    assert.equal(spatialInvoiceFields(lines.filter(item => item.text !== '20,500 l')).quantity,undefined);
});

test('register periods use rolling months and calendar year with leap-day clamping', () => {
    const { registerPeriod } = require('../app/src/main/assets/model');
    const now = new Date(2024, 2, 31);
    assert.deepEqual(registerPeriod('month', now), { from: '2024-02-29', to: '2024-03-31' });
    assert.deepEqual(registerPeriod('quarter', now), { from: '2023-12-31', to: '2024-03-31' });
    assert.deepEqual(registerPeriod('year', now), { from: '2024-01-01', to: '2024-03-31' });
    assert.deepEqual(registerPeriod('all', now), { from: '', to: '' });
});

test('duplicate warnings compare invoice numbers without changing entries', () => {
    const { duplicateInvoices } = require('../app/src/main/assets/model');
    const entries = [{ id:'1', type:'invoice', number:'FV / 1' }, { id:'2', type:'invoice', number:'fv/1' },
        { id:'3', type:'other', number:'FV/1' }, { id:'4', type:'invoice', number:'' }];
    assert.deepEqual(duplicateInvoices(entries, ' fv/1 ', '1').map(e => e.id), ['2']);
    assert.deepEqual(duplicateInvoices(entries, ''), []);
});

test('notes without an amount do not create groups or affect totals', () => {
    const total = summarize([{kind:'income', gross:null, group:'Notatki'}, {kind:'expense', group:'Inne'},
        {kind:'income', gross:250, group:'Sprzedaż'}]);
    assert.equal(total.balance, 250);
    assert.deepEqual([...total.groups.keys()], ['Sprzedaż']);
});
