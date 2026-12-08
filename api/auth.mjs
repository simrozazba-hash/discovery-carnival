import handler from '../netlify/functions/auth.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

export default adaptHandler(handler);