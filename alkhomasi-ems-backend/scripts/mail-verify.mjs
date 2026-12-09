/**
 * Checks the SMTP settings: connects, upgrades to TLS and signs in, without
 * sending anything. With `--to <address>` it also sends one test email.
 *
 *   npm run mail:verify
 *   npm run mail:verify -- --to you@example.com
 */
import { env } from '../src/config/env.js';
import { mailStatus, verifyMailTransport, sendMail } from '../src/services/mail.service.js';

const args = process.argv.slice(2);
const toIndex = args.indexOf('--to');
const to = toIndex >= 0 ? args[toIndex + 1] : null;
if (toIndex >= 0 && !to) {
  console.error('--to needs an address.');
  process.exit(2);
}

const status = mailStatus();
if (!status.configured) {
  console.error(`Mail is not configured:\n  - ${status.reasons.join('\n  - ')}`);
  process.exit(1);
}

const { host, port, secure, user } = env.mail;
console.log(`SMTP ${host}:${port} (${secure ? 'TLS' : 'STARTTLS required'}), ${user ? `signing in as ${user}` : 'no login'}, from ${env.mail.from}`);
try {
  await verifyMailTransport();
  console.log('Connected and signed in.');
  if (to) {
    const { messageId } = await sendMail({
      to,
      subject: 'Al Khomasi EMS: test email',
      text: `This is a test email from Al Khomasi EMS (${env.nodeEnv}). Mail delivery is working.`,
    });
    console.log(`Test email accepted for ${to} (${messageId ?? 'no message id'}).`);
  }
  process.exit(0);
} catch (err) {
  console.error(`Mail check failed: ${err.message}`);
  process.exit(1);
}
