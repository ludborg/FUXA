'use strict';

const assert = require('assert').strict;
const utils = require('../../runtime/utils');

describe('custom: S7 read-only switch', function () {
    let previous;
    before(function () { previous = process.env.FUXA_S7_READONLY; process.env.FUXA_S7_READONLY = '1'; });
    after(function () {
        if (previous === undefined) delete process.env.FUXA_S7_READONLY; else process.env.FUXA_S7_READONLY = previous;
    });

    it('nodes7 driver refuses to write', async function () {
        const nodes7 = require('../../runtime/devices/s7/nodes7');
        const warnings = [];
        const logger = { info() {}, error() {}, warn(text) { warnings.push(text); } };
        const device = nodes7.create({ id: 'd', name: 'PLC', property: {}, tags: {} }, logger, { emit() {} }, {});
        assert.equal(await device.setValue('any', 1), false);
        assert.match(warnings.join(' '), /read-only/);
    });
});

describe('custom: DAQ retention limit', function () {
    const days = limit => Math.round((Date.now() - limit.getTime()) / 86400000);

    it('keeps 60 days', function () {
        assert.equal(days(utils.getRetentionLimit('days60')), 60);
    });

    it('deletes nothing when the value is missing or unknown', function () {
        for (const value of [undefined, '', 'none', 'days999']) {
            assert.equal(utils.getRetentionLimit(value).getTime(), 0, String(value));
        }
    });
});
