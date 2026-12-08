import handler from '../server/handlers/register.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

export default adaptHandler(handler);