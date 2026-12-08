import handler from '../netlify/functions/register.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

export default adaptHandler(handler);