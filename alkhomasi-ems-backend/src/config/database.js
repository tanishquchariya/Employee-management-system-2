import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

mongoose.set('strictQuery', true);

let isConnected = false;

/**
 * The db:* commands pass `autoIndex: false` and `autoCreate: false`: they build
 * indexes explicitly and must write nothing when they refuse.
 */
export async function connectDatabase({ autoIndex = !env.isProduction, autoCreate = true } = {}) {
  if (isConnected) return mongoose.connection;

  mongoose.connection.on('connected', () => logger.info('MongoDB connection established'));
  mongoose.connection.on('error', (err) => logger.error('MongoDB connection error', { error: err.message }));
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));

  await mongoose.connect(env.mongoUri, {
    autoIndex,
    autoCreate,
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 20,
  });

  isConnected = true;
  return mongoose.connection;
}

export async function disconnectDatabase() {
  if (!isConnected) return;
  await mongoose.connection.close();
  isConnected = false;
  logger.info('MongoDB connection closed');
}

export default connectDatabase;
