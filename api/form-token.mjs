import handler from '../netlify/functions/form-token.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

export default adaptHandler(handler);