import { loadLocalEnvOnce } from '../netlify/functions/lib/config.mjs';
import { db } from '../netlify/functions/lib/db.mjs';

loadLocalEnvOnce();

try {
  const health = await db.checkHealth();
  console.log(JSON.stringify(health, null, 2));
  if (!health.ok || !health.schemaVerified) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`Database check failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.closeForTests();
}