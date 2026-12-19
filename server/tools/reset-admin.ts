// Emergency: reset (or recreate) the "admin" account password to admin123.
// Usage: npm run reset-admin   (run on the shop PC while the POS server is stopped or running)
import { openDb, get, run, now } from '../db.ts';
import { hashPassword } from '../auth.ts';

const db = openDb();
const u = get(db, "SELECT id FROM users WHERE username = 'admin'");
if (u) run(db, "UPDATE users SET password_hash = ?, active = 1, role = 'admin', must_change_password = 1 WHERE id = ?", hashPassword('admin123'), u.id);
else run(db, "INSERT INTO users(username, full_name, password_hash, role, must_change_password, created_at) VALUES ('admin', 'Administrator', ?, 'admin', 1, ?)", hashPassword('admin123'), now());
console.log('User "admin" password is now "admin123". Change it after logging in.');
db.close();
