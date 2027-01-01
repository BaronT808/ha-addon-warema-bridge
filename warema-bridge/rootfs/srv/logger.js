const winston = require('winston');

// Hides the WMS key in every log line, at every log level. Devices send the key with its bytes in
// reverse order, so that form is hidden too. Not active while searching for the network parameters
// (PAN ID FFFF), because showing the key is the purpose of that mode.
const key = process.env.WMS_KEY || '';
const hideKey = /^[0-9a-f]{32}$/i.test(key) && (process.env.WMS_PAN_ID || 'FFFF').toUpperCase() !== 'FFFF';
const keyPattern = hideKey && new RegExp(key + '|' + key.match(/../g).reverse().join(''), 'gi');

const redactKey = winston.format(info => {
    if (keyPattern && typeof info.message === 'string') {
        info.message = info.message.replace(keyPattern, '********');
    }
    return info;
});

const logger = winston.createLogger({
    level: process.env.LOG_LEVEL || 'info',
    format: winston.format.combine(redactKey(), winston.format.json()),
    transports: [
        //
        // - Write all logs with importance level of `error` or less to `error.log`
        //
        new winston.transports.File({ filename: 'error.log', level: 'error' })
    ],
});

//
// If we're not in production then log to the `console` with the format:
// `${info.level}: ${info.message} JSON.stringify({ ...rest }) `
//
if (process.env.NODE_ENV !== 'production') {
    logger.add(new winston.transports.Console({
        format: winston.format.simple(),
    }));
}

module.exports = logger;
