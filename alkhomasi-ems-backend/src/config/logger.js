import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import { env } from './env.js';

const { combine, timestamp, printf, colorize, errors, json } = winston.format;

const consoleFormat = printf(({ level, message, timestamp: ts, stack, ...meta }) => {
  const extra = Object.keys(meta).length ? ` ${JSON.stringify(meta)}` : '';
  return `${ts} [${level}] ${stack || message}${extra}`;
});

const transports = [
  new winston.transports.Console({
    format: combine(colorize(), timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }), consoleFormat),
  }),
];

// File transports are noisy during test runs, so only attach them outside of tests.
if (!env.isTest) {
  transports.push(
    new DailyRotateFile({
      dirname: env.logging.dir,
      filename: 'application-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      maxSize: '20m',
      maxFiles: '14d',
      format: combine(timestamp(), json()),
    }),
    new DailyRotateFile({
      dirname: env.logging.dir,
      filename: 'error-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      level: 'error',
      maxSize: '20m',
      maxFiles: '30d',
      format: combine(timestamp(), json()),
    })
  );
}

export const logger = winston.createLogger({
  level: env.logging.level,
  format: combine(errors({ stack: true }), timestamp()),
  transports,
  exitOnError: false,
});

// Stream adapter so morgan can pipe HTTP access logs through winston.
export const morganStream = {
  write: (message) => logger.info(message.trim()),
};

export default logger;
