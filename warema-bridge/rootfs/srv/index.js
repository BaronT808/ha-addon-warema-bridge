const warema = require('./warema-wms-venetian-blinds');
const log = require('./logger');
const mqtt = require('mqtt');

process.on('SIGINT', function () {
    process.exit(0);
});

const mqttServer = process.env.MQTT_SERVER || 'mqtt://localhost'
const ignoredDevices = process.env.IGNORED_DEVICES ? process.env.IGNORED_DEVICES.split(',') : [];
const forceDevices = process.env.FORCE_DEVICES ? process.env.FORCE_DEVICES.split(',') : [];
const pollingInterval = process.env.POLLING_INTERVAL || 30000;
const movingInterval = process.env.MOVING_INTERVAL || 1000;

const settingsPar = {
    wmsChannel: process.env.WMS_CHANNEL || 17,
    wmsKey: process.env.WMS_KEY || '00112233445566778899AABBCCDDEEFF',
    wmsPanid: process.env.WMS_PAN_ID || 'FFFF',
    wmsSerialPort: process.env.WMS_SERIAL_PORT || '/dev/ttyUSB0',
};

const devices = [];

// Commands that arrive while their blind is not known yet: only the latest one per blind is kept.
const COMMAND_MAX_AGE_MS = 10000;
const pendingCommands = new Map();

// true as soon as the stick is initialised and the first device scan is finished
let ready = false;

function registerDevice(element) {
    log.info('Registering ' + element.snr)
    var topic = 'homeassistant/cover/' + element.snr + '/' + element.snr + '/config'
    var availability_topic = 'warema/' + element.snr + '/availability'

    var base_payload = {
        availability: [
            {topic: 'warema/bridge/state'},
            {topic: availability_topic}
        ],
        unique_id: element.snr,
        name: null
    }

    var base_device = {
        identifiers: element.snr,
        manufacturer: "Warema",
        name: element.snr
    }

    var model
    var payload
    switch (parseInt(element.type)) {
        case 6:
            model = 'Weather station eco'
            payload = {
                ...base_payload,
                device: {
                    ...base_device,
                    model: model
                }
            }

            const illuminance_payload = {
                ...payload,
                state_topic: 'warema/' + element.snr + '/illuminance/state',
                device_class: 'illuminance',
                unique_id: element.snr + '_illuminance',
                object_id: element.snr + '_illuminance',
                unit_of_measurement: 'lx',
            };
            client.publish('homeassistant/sensor/' + element.snr + '/illuminance/config', JSON.stringify(illuminance_payload), {retain: true})

            //No temp on weather station eco
            const temperature_payload = {
                ...payload,
                state_topic: 'warema/' + element.snr + '/temperature/state',
                device_class: 'temperature',
                unique_id: element.snr + '_temperature',
                object_id: element.snr + '_temperature',
                unit_of_measurement: '°C',
            }
            client.publish('homeassistant/sensor/' + element.snr + '/temperature/config', JSON.stringify(temperature_payload), {retain: true})

            const wind_payload = {
                ...payload,
                state_topic: 'warema/' + element.snr + '/wind/state',
                device_class: 'wind_speed',
                unique_id: element.snr + '_wind',
                object_id: element.snr + '_wind',
                unit_of_measurement: 'm/s',
            }
            client.publish('homeassistant/sensor/' + element.snr + '/wind/config', JSON.stringify(wind_payload), {retain: true})

            //No rain on weather station eco
            const rain_payload = {
                ...payload,
                state_topic: 'warema/' + element.snr + '/rain/state',
                device_class: 'moisture',
                unique_id: element.snr + '_rain',
                object_id: element.snr + '_rain',
            }
            client.publish('homeassistant/binary_sensor/' + element.snr + '/rain/config', JSON.stringify(rain_payload), {retain: true})

            client.publish(availability_topic, 'online', {retain: true})

            devices[element.snr] = {};
            // No need to add to stick, updates are broadcasted

            return;
        case 7:
            // WMS Remote pro
            return;
        case 9:
            // WMS WebControl Pro - while part of the network, we have no business to do with it.
            return;
        case 20:
            model = 'Plug receiver'
            payload = {
                ...base_payload,
                device: {
                    ...base_device,
                    model: model
                },
                position_open: 0,
                position_closed: 100,
                command_topic: 'warema/' + element.snr + '/set',
                state_topic: 'warema/' + element.snr + '/state',
                position_topic: 'warema/' + element.snr + '/position',
                tilt_status_topic: 'warema/' + element.snr + '/tilt',
                set_position_topic: 'warema/' + element.snr + '/set_position',
                tilt_command_topic: 'warema/' + element.snr + '/set_tilt',
                tilt_closed_value: -100,
                tilt_opened_value: 100,
                tilt_min: -100,
                tilt_max: 100,
            }
            break;
        case 21:
            model = 'Actuator UP'
            payload = {
                ...base_payload,
                device: {
                    ...base_device,
                    model: model
                },
                position_open: 0,
                position_closed: 100,
                command_topic: 'warema/' + element.snr + '/set',
                position_topic: 'warema/' + element.snr + '/position',
                tilt_status_topic: 'warema/' + element.snr + '/tilt',
                set_position_topic: 'warema/' + element.snr + '/set_position',
                tilt_command_topic: 'warema/' + element.snr + '/set_tilt',
                tilt_closed_value: -100,
                tilt_opened_value: 100,
                tilt_min: -100,
                tilt_max: 100,
            }

            break;
        case 24:
            // TODO: Smart socket
            model = 'Smart socket';
            payload = {
                ...base_payload,
                device: {
                    ...base_device,
                    model: model
                },
                state_topic: 'warema/' + element.snr + '/state',
                command_topic: 'warema/' + element.snr + '/set',
            }

            break;
        case 25:
            model = 'Vertical awning';
            payload = {
                ...base_payload,
                device: {
                    ...base_device,
                    model: model
                },
                position_open: 0,
                position_closed: 100,
                state_topic: 'warema/' + element.snr + '/state',
                command_topic: 'warema/' + element.snr + '/set',
                position_topic: 'warema/' + element.snr + '/position',
                set_position_topic: 'warema/' + element.snr + '/set_position',
            }

            break;
        default:
            log.info('Unrecognized device type: ' + element.type)
            model = 'Unknown model ' + element.type
            return
    }

    if (ignoredDevices.includes(element.snr.toString())) {
        log.info('Ignoring and removing device ' + element.snr + ' (type ' + element.type + ')')
    } else if (devices[element.snr]) {
        log.debug('Device ' + element.snr + ' is already registered')
    } else {
        log.info('Adding device ' + element.snr + ' (type ' + element.type + ')')

        stickUsb.vnBlindAdd(parseInt(element.snr), element.snr.toString());

        devices[element.snr] = {};

        client.publish(availability_topic, 'online', {retain: true})
        client.publish(topic, JSON.stringify(payload), {retain: true})
    }
}

function callback(err, msg) {
    if (err) {
        log.error(err);
    }
    if (msg) {
        switch (msg.topic) {
            case 'wms-vb-init-completion':
                log.info('Warema init completed')

                stickUsb.setPosUpdInterval(pollingInterval);
                stickUsb.setWatchMovingBlindsInterval(movingInterval);

                log.info('Scanning...')

                stickUsb.scanDevices({autoAssignBlinds: false});
                break;
            case 'wms-vb-init-failed':
                // Never report "online" with a stick that is not set up: restart and try again
                warema.fatal('WMS stick did not confirm: ' + msg.payload.unconfirmed.join(', ') + '.');
                break;
            case 'wms-vb-scanned-devices':
                log.info('Scanned devices:\n' + JSON.stringify(msg.payload, null, 2));
                if (forceDevices && forceDevices.length) {
                    forceDevices.forEach(deviceString => {
                        const [snr, type] = deviceString.split(':');

                        registerDevice({snr: snr, type: type || 25})
                    })
                } else {
                    msg.payload.devices.forEach(element => registerDevice(element))
                }
                log.info('Registered devices:\n' + JSON.stringify(stickUsb.vnBlindsList(), null, 2))

                ready = true;
                runPendingCommands();
                break;
            case 'wms-vb-rcv-weather-broadcast':
                log.silly('Weather broadcast:\n' + JSON.stringify(msg.payload, null, 2))

                if (!devices[msg.payload.weather.snr]) {
                    registerDevice({snr: msg.payload.weather.snr, type: 6});
                }

                client.publish('warema/' + msg.payload.weather.snr + '/illuminance/state', msg.payload.weather.lumen.toString(), {retain: true})
                client.publish('warema/' + msg.payload.weather.snr + '/temperature/state', msg.payload.weather.temp.toString(), {retain: true})
                client.publish('warema/' + msg.payload.weather.snr + '/wind/state', msg.payload.weather.wind.toString(), {retain: true})
                client.publish('warema/' + msg.payload.weather.snr + '/rain/state', msg.payload.weather.rain ? 'ON' : 'OFF', {retain: true})

                break;
            case 'wms-vb-blind-position-update':
                log.debug('Position update: \n' + JSON.stringify(msg.payload, null, 2))

                if (typeof msg.payload.position !== "undefined") {
                    devices[msg.payload.snr].position = msg.payload.position;
                    client.publish('warema/' + msg.payload.snr + '/position', '' + msg.payload.position, {retain: true})

                    if (msg.payload.moving === false) {
                        if (msg.payload.position === 0)
                            client.publish('warema/' + msg.payload.snr + '/state', 'open', {retain: true});
                        else if (msg.payload.position === 100)
                            client.publish('warema/' + msg.payload.snr + '/state', 'closed', {retain: true});
                        else
                            client.publish('warema/' + msg.payload.snr + '/state', 'stopped', {retain: true});
                    }
                }
                // Position -1: nothing reported yet. Angle out of range (FF on the radio): blind has no angle.
                if (msg.payload.position >= 0 && Math.abs(msg.payload.angle) <= 100) {
                    devices[msg.payload.snr].angle = msg.payload.angle;
                    client.publish('warema/' + msg.payload.snr + '/tilt', '' + msg.payload.angle, {retain: true})
                }
                break;
            default:
                log.info('UNKNOWN MESSAGE: ' + JSON.stringify(msg, null, 2));
        }

        if (ready) {
            client.publish('warema/bridge/state', 'online', {retain: true})
        }
    }
}

// Runs a command now, or keeps it until the blind is known.
function handleCommand(device, command, message) {
    if (!ready) {
        log.info('Not ready yet, keeping command ' + command + ' ' + message + ' for ' + device);
        pendingCommands.set(device, {command, message, ts: performance.now(), rescanned: false});
    } else if (stickUsb.vnBlindGet(device)) {
        executeCommand(device, command, message);
    } else if (canRescan(device)) {
        // e.g. weak reception: the blind did not answer the scan at startup
        log.warn('Blind ' + device + ' is not known yet, scanning again');
        pendingCommands.set(device, {command, message, ts: performance.now(), rescanned: true});
        stickUsb.scanDevices({autoAssignBlinds: false});
    } else {
        log.warn('Command ' + command + ' ' + message + ' ignored, unknown blind ' + device);
    }
}

function canRescan(device) {
    return forceDevices.length === 0 && !ignoredDevices.includes(device);
}

// Called after every device scan.
function runPendingCommands() {
    const commands = [...pendingCommands];
    pendingCommands.clear();

    commands.forEach(([device, pending]) => {
        const {command, message, ts, rescanned} = pending;
        try {
            if (performance.now() - ts > COMMAND_MAX_AGE_MS) {
                log.warn('Command ' + command + ' ' + message + ' for ' + device + ' discarded, too old');
            } else if (stickUsb.vnBlindGet(device)) {
                log.info('Running kept command ' + command + ' ' + message + ' for ' + device);
                executeCommand(device, command, message);
            } else if (!rescanned && canRescan(device)) {
                pendingCommands.set(device, {...pending, rescanned: true});
                stickUsb.scanDevices({autoAssignBlinds: false});
            } else {
                log.warn('Command ' + command + ' ' + message + ' discarded, blind ' + device + ' not found');
            }
        } catch (err) {
            logCommandError(device, command, err);
        }
    });
}

function logCommandError(device, command, err) {
    log.error('Command ' + command + ' for ' + device + ' failed: ' + (err && err.stack || err));
}

const stickUsb = new warema(settingsPar.wmsSerialPort,
    settingsPar.wmsChannel,
    settingsPar.wmsPanid,
    settingsPar.wmsKey,
    {},
    callback
);

//Do not attempt connecting to MQTT if trying to discover network parameters
if (settingsPar.wmsPanid === 'FFFF') return;

const client = mqtt.connect(mqttServer,
    {
        username: process.env.MQTT_USER,
        password: process.env.MQTT_PASSWORD,
        will: {
            topic: 'warema/bridge/state',
            payload: 'offline',
            retain: true
        }
    }
)

client.on('connect', function () {
    log.info('Connected to MQTT')

    client.subscribe([
        'warema/+/set',
        'warema/+/set_position',
        'warema/+/set_tilt',
        'homeassistant/status'
    ]);

    // Covers reconnects too: the broker has published our last will ("offline") in the meantime
    client.publish('warema/bridge/state', ready ? 'online' : 'offline', {retain: true})
})

client.on('error', function (error) {
    log.error('MQTT Error: ' + error.toString())
})

client.on('message', function (topic, message) {
    let [scope, device, command] = topic.split('/');
    message = message.toString();

    log.debug('Received message on topic')
    log.debug('scope: ' + scope + ', device: ' + device + ', command: ' + command)
    log.debug('message: ' + message)

    if (topic === 'homeassistant/status') {
        if (message === 'online') {
            log.info('Home Assistant is online');
        }
        return;
    }

    //scope === 'warema'
    try {
        handleCommand(device, command, message);
    } catch (err) {
        // A failing command must never take the bridge down
        logCommandError(device, command, err);
    }
});

function executeCommand(device, command, message) {
    switch (command) {
        case 'set':
            switch (message) {
                case 'ON':
                case 'OFF':
                    //TODO: use stick to turn on/off
                    break;
                case 'CLOSE':
                    log.debug('Closing ' + device);
                    stickUsb.vnBlindSetPosition(device, 100)
                    client.publish('warema/' + device + '/state', 'closing');
                    break;
                case 'OPEN':
                    log.debug('Opening ' + device);
                    stickUsb.vnBlindSetPosition(device, 0);
                    client.publish('warema/' + device + '/state', 'opening');
                    break;
                case 'STOP':
                    log.debug('Stopping ' + device);
                    stickUsb.vnBlindStop(device);
                    break;
            }
            break;
        case 'set_position':
            log.debug('Setting ' + device + ' to ' + message + '%, angle ' + devices[device].angle);
            stickUsb.vnBlindSetPosition(device, parseInt(message), devices[device].angle)
            break;
        case 'set_tilt':
            if (!(devices[device].position >= 0)) {
                // Without a known position the radio command would be invalid
                log.warn('Tilt command for ' + device + ' ignored, position not known yet');
                break;
            }
            log.debug('Setting ' + device + ' to ' + message + '°, position ' + devices[device].position);
            stickUsb.vnBlindSetPosition(device, parseInt(devices[device]['position']), parseInt(message))
            break;
        default:
            log.info('Unrecognised command from HA')
    }
}
