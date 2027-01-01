// The WMS key must never reach the log. Keys here are made up.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const srv = path.join(__dirname, '../rootfs/srv');
const KEY = '0123456789ABCDEF00112233445566AA';
const REVERSED = KEY.match(/../g).reverse().join('');

// Starts the stick at the most detailed log level; it never answers, so the key command times out too.
function output(panId) {
    const script = `
        const Stick = require(${JSON.stringify(path.join(srv, 'warema-wms-venetian-blinds/stick.js'))});
        const stick = new Stick('test', 17, '${panId}', '${KEY}', {}, () => {}, () => {});
        stick.initWmsNetwork();
        stick.comDataReceive('{r1234565018' + 'ABCD' + '${REVERSED}' + 'FF11}');
        require(${JSON.stringify(path.join(srv, 'logger.js'))}).info('lower ${KEY.toLowerCase()} end');
        setTimeout(() => process.exit(0), 6500);`;
    const result = spawnSync(process.execPath, ['-e', script], {
        cwd: require('node:os').tmpdir(), encoding: 'utf8',
        env: {...process.env, NODE_ENV: '', LOG_LEVEL: 'silly', WMS_KEY: KEY, WMS_PAN_ID: panId},
    });
    assert.strictEqual(result.status, 0, result.stderr);
    return result.stdout;
}

test('the key is hidden at every log level', () => {
    const text = output('ABCD');
    assert.match(text, /wmsTimeout 2000 stickSetKey/);
    assert.match(text, /joinNetworkRequest/);
    assert.match(text, /lower \*{8} end/);
    assert.ok(!text.toUpperCase().includes(KEY));
    assert.ok(!text.toUpperCase().includes(REVERSED));
});

test('the search for the network parameters still shows the key', () => {
    assert.ok(output('FFFF').includes(`Key:     ${KEY}`));
});
