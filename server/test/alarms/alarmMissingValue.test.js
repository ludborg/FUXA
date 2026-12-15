'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const sinon = require('sinon');
const alarms = require('../../runtime/alarms');
const storage = require('../../runtime/alarms/alarmstorage');

const NC_CONTACT = 'nc-contact';        // raised at 0 (normally closed contact, e.g. a motor protection switch)
const BIT = 'bit';                      // raised when a bit of a DWord is 1

describe('Alarms of Tags without value (device not connected)', () => {
    let workDir, manager, clock, tick, values, overload;

    afterEach(async () => {
        if (clock) clock.restore();
        if (manager) await manager.stop();
        await storage.close();
        sinon.restore();
        if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
        manager = clock = null;
    });

    beforeEach(async () => {
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuxa-alarm-novalue-'));
        values = { [NC_CONTACT]: null, [BIT]: null };
        const off = { enabled: false };
        const definition = (name, range, bitmask) => ({
            name, property: { variableId: name, permission: 0, bitmask },
            highhigh: { enabled: true, ...range, checkdelay: 1, timedelay: 0, ackmode: 'ackactive', text: name },
            high: off, low: off, info: off
        });
        const runtime = {
            settings: { workDir }, events: new EventEmitter(),
            logger: { info() {}, warn() { overload = true; }, error() {} },
            devices: {
                getDeviceIdFromTag: () => 'device',
                getDeviceValue: (_, id) => ({ id, value: values[id], ts: Date.now() })
            },
            project: { getAlarms: async () => [definition(NC_CONTACT, { min: 0, max: 0 }), definition(BIT, { min: 1, max: 1 }, 0x20000000)] },
            checkPermission: () => ({ show: true, enabled: true })
        };
        clock = sinon.useFakeTimers({ now: 1700000000000, toFake: ['Date'] });
        manager = alarms.create(runtime);
        const timer = sinon.stub(global, 'setInterval').callsFake(callback => { tick = callback; return null; });
        manager.start();
        timer.restore();
        await cycles(4);
    });

    // Run the state machine. A check started while the previous one is still writing to the storage is refused
    // (warning 'overload'): it is repeated, the last one accepted guarantees that the previous ones are completed.
    async function cycles(count = 4) {
        while (count > 0) {
            clock.setSystemTime(Date.now() + 2000);
            overload = false;
            tick();
            if (!overload) count--;
            await new Promise(resolve => setTimeout(resolve, 5));
        }
    }

    const status = () => Object.fromEntries(manager.getAlarmsValues(null, -1).map(a => [a.name.split('^~^')[0], a.status]));

    it('does not raise an alarm with 0 in range while the value is missing', async () => {
        assert.deepEqual(status(), {});
        values[NC_CONTACT] = undefined;
        await cycles();
        assert.deepEqual(status(), {});
    });

    it('raises the alarm when the value is really 0', async () => {
        for (const zero of [0, false]) {
            values[NC_CONTACT] = zero;
            await cycles();
            assert.deepEqual(status(), { [NC_CONTACT]: 'N' });
        }
    });

    it('keeps an active alarm while the device is not connected, and closes it on the real value', async () => {
        values[NC_CONTACT] = 1;
        values[BIT] = 0x20000000;
        await cycles();
        assert.deepEqual(status(), { [BIT]: 'N' });
        values[NC_CONTACT] = values[BIT] = null;
        await cycles();
        assert.deepEqual(status(), { [BIT]: 'N' });
        values[NC_CONTACT] = 1;
        values[BIT] = 0;
        await cycles();
        assert.deepEqual(status(), { [BIT]: 'NF' });
    });

    it('removes a passive alarm acknowledged while the device is not connected', async () => {
        values[NC_CONTACT] = 0;
        await cycles();
        values[NC_CONTACT] = 1;
        await cycles();
        assert.deepEqual(status(), { [NC_CONTACT]: 'NF' });
        values[NC_CONTACT] = null;
        await cycles();
        assert.deepEqual(status(), { [NC_CONTACT]: 'NF' });
        await manager.setAlarmAck(null, 'operator', -1);
        await cycles();
        assert.deepEqual(status(), {});
    });
});
