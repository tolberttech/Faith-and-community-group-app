// Gives an existing account the safety team (admin) role: npm run make-admin -- 0770123456
import { openDb } from '../server/db.js';
import { normalizePhone } from '../server/util.js';

try { process.loadEnvFile(); } catch { /* .env is optional */ }
const db = openDb(process.env.DATA_DIR || './data');
const phone = normalizePhone(process.argv[2]);
const { changes } = db.run("UPDATE users SET is_admin = 1 WHERE phone = ? AND status = 'active'", phone);
console.log(changes ? `${phone} is now an admin.` : `No account uses ${phone}. Sign up in the app first.`);
db.close();
process.exit(changes ? 0 : 1);
