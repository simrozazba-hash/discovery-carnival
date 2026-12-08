import handler from '../server/handlers/form-token.mjs';
import { adaptHandler } from '../vercel/adapter.mjs';

export default adaptHandler(handler);