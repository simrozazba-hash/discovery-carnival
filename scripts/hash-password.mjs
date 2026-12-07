import crypto from 'node:crypto';
import { stdin, stdout } from 'node:process';
import { hashPassword } from '../netlify/functions/lib/crypto.mjs';

function readHiddenInput(prompt) {
	if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
		throw new Error('Run npm run hash-password in an interactive terminal.');
	}

	return new Promise((resolve, reject) => {
		let value = '';
		const setRawMode = stdin.setRawMode.bind(stdin);
		const cleanup = () => {
			stdin.off('data', onData);
			setRawMode(false);
			stdin.pause();
			stdout.write('\n');
		};
		const onData = (chunk) => {
			for (const character of chunk.toString('utf8')) {
				if (character === '\u0003') {
					cleanup();
					reject(new Error('Password entry cancelled.'));
					return;
				}
				if (character === '\r' || character === '\n') {
					cleanup();
					resolve(value);
					return;
				}
				if (character === '\u007f' || character === '\b') {
					value = value.slice(0, -1);
				} else if (character >= ' ') {
					value += character;
				}
			}
		};

		stdout.write(prompt);
		setRawMode(true);
		stdin.resume();
		stdin.on('data', onData);
	});
}

try {
	const adminPassword = await readHiddenInput('Choose an admin password (minimum 8 characters): ');
	const confirmation = await readHiddenInput('Confirm admin password: ');
	if (adminPassword !== confirmation) {
		throw new Error('Passwords do not match. No credentials were generated.');
	}

	const adminPasswordHash = hashPassword(adminPassword);
	const sessionSecret = crypto.randomBytes(32).toString('hex');
	const adminUsername = process.env.ADMIN_USERNAME || 'admin';

	console.log(`Admin sign-in username: ${adminUsername}`);
	console.log('Set these values in Netlify environment variables and your local .env file:');
	console.log(`ADMIN_USERNAME=${adminUsername}`);
	console.log(`ADMIN_PASSWORD_HASH=${adminPasswordHash}`);
	console.log(`SESSION_SECRET=${sessionSecret}`);
	console.log('The password was not displayed. Keep these generated values private and do not commit them.');
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}