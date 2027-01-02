// Runs the real bridge (index.js) against a simulated WMS stick and a simulated MQTT broker.
// Run with "npm test" in warema-bridge/ after "npm install". All ids and keys are made up.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const Module = require('node:module');
const {EventEmitter} = require('node:events');

const A = 1111111, B = 1222222;
const srv = path.join(__dirname, '../rootfs/srv');
const util = require(path.join(srv, 'warema-wms-venetian-blinds/wms-util.js'));
const log = require(path.join(srv, 'logger.js'));
const hex = util.snrNumToHex;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// answersScan(snr, n): does the blind answer the n-th scan request?
// confirms(cmd, n): does the stick confirm the n-th key (K) or channel (M) command?
// angle: angle byte the blinds report (7F = 0 %, FF = no angle)
function startBridge(t, {answersScan = () => true, confirms = () => true, angle = '7F', env = {}} = {}) {
    const sent = [], published = [], warnings = [], intervals = [], exits = [], setups = {K: 0, M: 0};
    let scans = 0;

    class FakePort extends EventEmitter {
        constructor() {
            super();
            this.isOpen = true;
            setImmediate(() => this.emit('open'));
        }
        pipe() { return this.parser = new EventEmitter(); }
        answer(text) { setTimeout(() => this.parser.emit('data', Buffer.from(text)), 1); }
        write(cmd) {
            sent.push(cmd);
            if (cmd === '{G}') this.answer('{gWMS USB-Stick');
            else if (cmd === '{V}') this.answer('{v1');
            else if (/^\{(K|M)/.test(cmd)) {
                if (confirms(cmd[1], ++setups[cmd[1]])) this.answer('{a');
            }
            else if (cmd.startsWith('{R04FFFFFF7020')) {
                scans++;
                [A, B].filter(snr => answersScan(snr, scans))
                    .forEach(snr => this.answer('{r' + hex(snr) + '7021' + 'ABCD' + '25' + '0'.repeat(32)));
            } else if (/8010/.test(cmd)) {
                // position 100 %, standing still
                this.answer('{r' + cmd.slice(4, 10) + '8011' + '01000005' + 'C8' + angle + 'FFFF00');
            } else if (/7070/.test(cmd)) {
                this.answer('{r' + cmd.slice(4, 10) + '7071' + '0'.repeat(20));
            }
        }
    }

    const client = new EventEmitter();
    client.subscribe = () => {};
    client.publish = (topic, payload) => published.push([topic, payload]);
    const fakes = {
        serialport: {SerialPort: FakePort},
        '@serialport/parser-delimiter': {DelimiterParser: class {}},
        mqtt: {connect: () => client},
    };

    const originalLoad = Module._load;
    const originalSetInterval = global.setInterval;
    const originalWarn = log.warn, originalError = log.error;
    t.mock.method(process, 'exit', code => exits.push(code));
    // do not wait the full 2 s for each missing confirmation
    const WmsMsg = util.wmsMsgNew;
    util.wmsMsgNew = function (...args) {
        const msg = new WmsMsg(...args);
        if (msg.msgType.startsWith('stick')) msg.timeout = 100;
        return msg;
    };
    Module._load = (name, ...rest) => fakes[name] || originalLoad(name, ...rest);
    global.setInterval = (...args) => { const i = originalSetInterval(...args); intervals.push(i); return i; };
    log.warn = log.error = text => warnings.push(String(text));
    Object.assign(process.env, {WMS_PAN_ID: 'ABCD', WMS_KEY: '0'.repeat(32), FORCE_DEVICES: '', IGNORED_DEVICES: ''}, env);
    Object.keys(require.cache).filter(f => /srv\/(index|warema-wms-venetian-blinds\/(index|stick|stick-usb))\.js$/.test(f))
        .forEach(f => delete require.cache[f]);
    require(path.join(srv, 'index.js'));
    client.emit('connect');

    t.after(() => {
        intervals.forEach(clearInterval);
        Module._load = originalLoad;
        util.wmsMsgNew = WmsMsg;
        global.setInterval = originalSetInterval;
        log.warn = originalWarn;
        log.error = originalError;
    });

    const states = () => published.filter(([topic]) => topic === 'warema/bridge/state').map(([, p]) => p);
    return {
        sent, published, warnings, client, states, exits, setups,
        scans: () => scans,
        command: (snr, command, message) => client.emit('message', `warema/${snr}/${command}`, Buffer.from(message)),
        moves: () => sent.filter(cmd => /7070/.test(cmd)),
        online: async () => { while (!states().includes('online')) await sleep(10); },
    };
}

const OPEN = snr => '{R06' + hex(snr) + '70700300';
const CLOSE = snr => '{R06' + hex(snr) + '707003C8';
const STOP = snr => '{R06' + hex(snr) + '707001';
const starts = (actual, expected) => {
    assert.strictEqual(actual.length, expected.length, actual.join());
    expected.forEach((e, i) => assert.ok(actual[i].startsWith(e), actual[i] + ' vs ' + e));
};

test('logger has every function the code calls', () => {
    const fs = require('node:fs');
    for (const file of fs.readdirSync(srv, {recursive: true}).filter(f => f.endsWith('.js') && !f.includes('node_modules'))) {
        for (const [, name] of fs.readFileSync(path.join(srv, file), 'utf8').matchAll(/\blog\.(\w+)\(/g)) {
            assert.strictEqual(typeof log[name], 'function', `${file}: log.${name}`);
        }
    }
});

test('stick not ready: direct calls do not throw', () => {
    const Stick = require(path.join(srv, 'warema-wms-venetian-blinds/stick.js'));
    const stick = new Stick('test', 17, 'ABCD', '0'.repeat(32), {}, () => {}, () => {});
    stick.vnBlindSetPosition(String(A), 0);
    stick.vnBlindStop(String(A));
    stick.vnBlindGetPosition(String(A));
});

test('commands during startup: latest per blind runs once ready, online only then', async t => {
    const bridge = startBridge(t);
    bridge.command(A, 'set', 'CLOSE');
    bridge.command(A, 'set', 'OPEN');
    bridge.command(B, 'set', 'OPEN');
    bridge.command(B, 'set', 'STOP');
    await sleep(500);
    assert.deepStrictEqual(bridge.states(), ['offline']);
    starts(bridge.moves(), []);
    await bridge.online();
    await sleep(1000);
    starts([...bridge.moves()].sort(), [OPEN(A), STOP(B)].sort());
});

test('a kept command that is too old is discarded', async t => {
    const bridge = startBridge(t);
    const now = performance.now.bind(performance);
    t.mock.method(performance, 'now', () => now() - 11000);
    bridge.command(A, 'set', 'OPEN');
    t.mock.restoreAll();
    await bridge.online();
    await sleep(400);
    starts(bridge.moves(), []);
    assert.ok(bridge.warnings.some(w => w.includes('too old')));
});

test('blind missed by the startup scan is found by a new scan, STOP in between does not break it', async t => {
    const bridge = startBridge(t, {answersScan: (snr, n) => snr === A || n > 3});
    await bridge.online();
    bridge.command(B, 'set', 'CLOSE');
    await sleep(200);
    bridge.command(A, 'set', 'STOP');
    await sleep(3500);
    starts(bridge.moves(), [STOP(A), CLOSE(B)]);
    assert.strictEqual(bridge.scans(), 6);
});

test('STOP for one blind keeps the waiting command of another and drops its own', async t => {
    const bridge = startBridge(t);
    await bridge.online();
    await sleep(50);
    bridge.command(B, 'set', 'CLOSE');
    bridge.command(A, 'set', 'OPEN');
    bridge.command(A, 'set', 'STOP');
    await sleep(1500);
    starts(bridge.moves(), [STOP(A), CLOSE(B)]);
});

test('normal drive reports state and position', async t => {
    const bridge = startBridge(t);
    await bridge.online();
    bridge.command(A, 'set', 'CLOSE');
    await sleep(2500);
    starts(bridge.moves(), [CLOSE(A)]);
    const last = topic => bridge.published.filter(([name]) => name === `warema/${A}/${topic}`).pop()[1];
    assert.strictEqual(last('position'), '100');
    assert.strictEqual(last('state'), 'closed');
});

test('errors in a command, unknown blinds and early tilt commands do not crash', async t => {
    const bridge = startBridge(t, {env: {FORCE_DEVICES: `${A}:25`}});
    await bridge.online();
    bridge.command(B, 'set', 'OPEN');
    bridge.command(B, 'set_position', '50');
    bridge.command(A, 'set_tilt', '50');
    const publish = bridge.client.publish;
    bridge.client.publish = () => { throw new Error('boom'); };
    bridge.command(A, 'set', 'OPEN');
    bridge.client.publish = publish;
    await sleep(300);
    starts(bridge.moves(), [OPEN(A)]);
    assert.ok(bridge.warnings.some(w => w.includes('boom')));
});

test('set_position keeps the reported slat angle, which is also published as tilt', async t => {
    const bridge = startBridge(t, {angle: 'A5', env: {FORCE_DEVICES: `${A}:20`}});
    const tilts = () => bridge.published.filter(([topic]) => topic === `warema/${A}/tilt`).map(([, p]) => p);
    await bridge.online();
    bridge.command(A, 'set_position', '50'); // angle not known yet: 0 %
    await sleep(2500);
    bridge.command(A, 'set_position', '25');
    await sleep(500);
    assert.deepStrictEqual(bridge.moves(), ['64', '32'].map((pos, i) => '{R06' + hex(A) + '707003' + pos + ['7F', 'A5'][i] + 'FFFF}'));
    assert.ok(tilts().length > 0);
    assert.ok(tilts().every(tilt => tilt === '51'), tilts().join());
});

test('set_position uses angle 0 for blinds that report no angle', async t => {
    const bridge = startBridge(t, {angle: 'FF'});
    await bridge.online();
    bridge.command(A, 'set', 'CLOSE');
    await sleep(2500);
    bridge.command(A, 'set_position', '50');
    await sleep(500);
    assert.strictEqual(bridge.moves().pop(), '{R06' + hex(A) + '707003647FFFFF}');
    assert.ok(!bridge.published.some(([topic]) => topic === `warema/${A}/tilt`));
});

test('a restart of Home Assistant is not taken for a blind command', async t => {
    const bridge = startBridge(t);
    await bridge.online();
    const scans = bridge.scans();
    bridge.client.emit('message', 'homeassistant/status', Buffer.from('offline'));
    bridge.client.emit('message', 'homeassistant/status', Buffer.from('online'));
    await sleep(300);
    assert.strictEqual(bridge.scans(), scans);
    assert.deepStrictEqual(bridge.warnings, []);
});

for (const silent of ['K', 'M']) {
    test(`stick never confirms ${silent}: no scan, never online, no command, restart`, async t => {
        const bridge = startBridge(t, {confirms: cmd => cmd !== silent});
        bridge.command(A, 'set', 'OPEN');
        await sleep(3500);
        assert.deepStrictEqual(bridge.states(), ['offline']);
        assert.strictEqual(bridge.scans(), 0);
        starts(bridge.moves(), []);
        assert.deepStrictEqual(bridge.setups, {K: 3, M: 3});
        assert.deepStrictEqual(bridge.exits, [1]);
        assert.ok(!bridge.warnings.some(w => w.includes('0'.repeat(32))), 'key in log');
    });

    test(`stick confirms ${silent} only at the second attempt: bridge gets ready without restart`, async t => {
        const bridge = startBridge(t, {confirms: (cmd, n) => cmd !== silent || n > 1});
        bridge.command(A, 'set', 'OPEN');
        await bridge.online();
        await sleep(500);
        assert.deepStrictEqual(bridge.setups, {K: 2, M: 2});
        assert.deepStrictEqual(bridge.exits, []);
        starts(bridge.moves(), [OPEN(A)]);
    });
}

test('scan without any answer is no error: the stick works, bridge is online', async t => {
    const bridge = startBridge(t, {answersScan: () => false});
    await bridge.online();
    assert.strictEqual(bridge.scans(), 3);
    assert.deepStrictEqual(bridge.setups, {K: 1, M: 1});
    assert.deepStrictEqual(bridge.exits, []);
});

test('search for the network parameters still starts without confirmation', async t => {
    const bridge = startBridge(t, {confirms: () => false, env: {WMS_PAN_ID: 'FFFF'}});
    const infos = [];
    t.mock.method(log, 'info', text => infos.push(String(text)));
    await sleep(2000);
    assert.ok(infos.some(i => i.includes('Starting getting network')));
    assert.deepStrictEqual(bridge.exits, []);
});
