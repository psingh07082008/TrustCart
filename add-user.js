// Usage: npm run add-user -- you@example.com "Your Name" requester|manager 'password-8+chars'
require('dotenv').config();
const { upsertUser } = require('../lib/db');
const [email, name, role, password] = process.argv.slice(2);
if (!email || !name || !['requester', 'manager'].includes(role) || !password) {
  console.error('Usage: npm run add-user -- email "Name" requester|manager password');
  process.exit(1);
}
try { upsertUser(email, name, role, password); console.log('Saved ' + role + ' ' + email); }
catch (e) { console.error(e.message); process.exit(1); }
