import handler from '../netlify/functions/admin.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

export default adaptHandler(handler);