import 'reflect-metadata';
import 'dotenv/config';
import { hash } from 'bcryptjs';
import { DataSource } from 'typeorm';
import { dbOptions } from '../src/db';
import { User, UserRole } from '../src/entities';

async function seed() {
  if (!process.env.HC_RUN || dbOptions.type !== 'postgres' || dbOptions.host !== '127.0.0.1' || dbOptions.database !== 'hc2_'+process.env.HC_RUN || dbOptions.synchronize) throw Error('Use demo.ps1 Prepare');
  const db = new DataSource(dbOptions);
  await db.initialize();
  try {
    const password = process.env.DEMO_PASSWORD;
    if (!password || password.length < 10) throw new Error('Set DEMO_PASSWORD in .env (minimum 10 characters)');
    const users: Array<{ email: string, name: string, role: UserRole }> = [
      { email: 'admin@example.test', name: 'Адміністратор', role: 'admin' },
      { email: 'family@example.test', name: 'Родич', role: 'family' },
      { email: 'caregiver@example.test', name: 'Доглядальник', role: 'caregiver' },
    ];
    for (const u of users) {
      const current = await db.getRepository(User).findOneBy({ email: u.email });
      if (current) { console.log(`Exists: ${u.email}`); continue; }
      await db.getRepository(User).save({ ...u, passwordHash: await hash(password, 11) });
      console.log(`Created: ${u.email}`);
    }
  } finally { await db.destroy(); }
}
seed().catch(e => { console.error(e); process.exit(1); });
