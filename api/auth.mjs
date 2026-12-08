import handler from '../server/handlers/auth.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

export default adaptHandler(handler);