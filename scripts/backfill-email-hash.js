/**
 * One-off backfill: computes the email blind index (`emailHash`) for leads created before
 * email search existed, so they can be found by exact email in the dashboard.
 *
 *   node scripts/backfill-email-hash.js            # dry run, reports how many leads need it
 *   node scripts/backfill-email-hash.js --apply    # writes emailHash
 *
 * Safe to re-run. Requires the same ENCRYPTION_KEY (or JWT_SECRET) the service runs with.
 */
import { connectDB } from '../src/config/db.js';
import mongoose from 'mongoose';
import Lead from '../src/models/Lead.js';
import { blindIndex } from '../src/utils/encryption.js';

const apply = process.argv.includes('--apply');

await connectDB();
const cursor = Lead.find({ $or: [{ emailHash: { $exists: false } }, { emailHash: null }] }).select('+emailHash email').cursor();
let missing = 0;
let updated = 0;
for await (const lead of cursor) {
  missing += 1;
  const hash = blindIndex(lead.email);
  if (!hash) continue;
  if (apply) {
    await Lead.updateOne({ _id: lead._id }, { $set: { emailHash: hash } });
    updated += 1;
  }
}
console.log(apply ? `Updated ${updated} of ${missing} leads.` : `${missing} leads need emailHash. Re-run with --apply to write.`);
await mongoose.disconnect();
