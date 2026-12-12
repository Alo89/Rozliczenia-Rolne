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
    assert.deepEqual(parsed, { number: 'FV/2/2026', date: '2026-12-07', due: '2026-12-21',
        gross: 123000, net: 100000, tax: 23000, seller: 'Firma A', buyer: 'Firma B' });
    const unreliable = readInvoice('Data wystawienia: 31.02.2026\n08.01.2026\nKwota 100,00');
    assert.deepEqual(unreliable, { date: '', due: '' });
});
