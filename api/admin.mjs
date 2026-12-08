import handler from '../server/handlers/admin.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

export default adaptHandler(handler);