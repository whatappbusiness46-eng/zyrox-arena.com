
require('dotenv').config();

const bcrypt = require('bcryptjs');
const db = require('./db');

async function resetDatabase() {
  try {
    if (process.env.CONFIRM_ZYROX_FULL_RESET !== 'YES') {
      throw new Error(
        'RESET BLOCKED: CONFIRM_ZYROX_FULL_RESET must be YES.'
      );
    }

    const adminEmail = String(process.env.ADMIN_EMAIL || '')
      .trim()
      .toLowerCase();

    const adminPassword = String(process.env.ADMIN_PASSWORD || '');

    const adminName = String(
      process.env.ADMIN_NAME || 'ZYROX ARENA Administrator'
    ).trim();

    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL secret is missing.');
    }

    if (!adminEmail || !/^\S+@\S+\.\S+$/.test(adminEmail)) {
      throw new Error('A valid ADMIN_EMAIL is required.');
    }

    if (adminPassword.length < 12) {
      throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
    }

    console.log('Connecting to PostgreSQL...');

    await db.init();

    console.log('Database connected. Starting full reset...');

    await db.transaction(async tx => {
      // Clear only the requested account activity records.
      // Match schedules, slots/joins, results, users and match settings remain.
      await tx.exec(`
        TRUNCATE TABLE
          referral_earnings,
          notifications,
          transactions
        RESTART IDENTITY CASCADE
      `);

      // Keep every wallet row but reset both balances to zero.
      await tx.exec(`
        UPDATE wallets
        SET balance=0, winning_balance=0
      `);

      // Replace old home banners with the new repository destination.
      await tx.exec('TRUNCATE TABLE home_banners RESTART IDENTITY CASCADE');
    });

    console.log('Wallet balances reset; deposit/withdraw/transaction history, referral earnings and notifications cleared.');
    console.log('Existing matches, slots, results, users and other settings preserved.');

    // Reinsert the new default banner and ensure missing defaults exist.
    await db.init();

    const passwordHash = await bcrypt.hash(adminPassword, 12);

    const publicId = String(
      100000 + Math.floor(Math.random() * 900000)
    );

    const referralCode = 'Z' + publicId;

    await db.transaction(async tx => {
      let admin = await tx.one(
        'SELECT id FROM users WHERE lower(email)=?',
        [adminEmail]
      );

      if (admin) {
        await tx.exec(
          `UPDATE users
           SET name=?, password_hash=?, role='admin', active=TRUE
           WHERE id=?`,
          [adminName, passwordHash, admin.id]
        );
      } else {
        admin = await tx.one(
          `INSERT INTO users
            (name, email, password_hash, role, active, referral_code, public_id)
           VALUES (?, ?, ?, 'admin', TRUE, ?, ?)
           RETURNING id`,
          [adminName, adminEmail, passwordHash, referralCode, publicId]
        );
      }

      await tx.exec(
        `INSERT INTO wallets(user_id, balance, winning_balance)
         VALUES (?, 0, 0)
         ON CONFLICT(user_id) DO UPDATE
         SET balance=0, winning_balance=0`,
        [admin.id]
      );
    });

    const adminCheck = await db.one(
      `SELECT id, email, role, active
       FROM users
       WHERE lower(email)=?`,
      [adminEmail]
    );

    const gameCount = await db.one(
      'SELECT COUNT(*)::int AS total FROM games'
    );

    const modeCount = await db.one(
      'SELECT COUNT(*)::int AS total FROM modes'
    );

    const walletCheck = adminCheck
      ? await db.one(
          'SELECT balance, winning_balance FROM wallets WHERE user_id=?',
          [adminCheck.id]
        )
      : null;

    if (
      !adminCheck ||
      adminCheck.role !== 'admin' ||
      !adminCheck.active ||
      !walletCheck
    ) {
      throw new Error('Reset verification failed.');
    }

    console.log('------------------------------------');
    console.log('ZYROX ARENA DATABASE RESET SUCCESS');
    console.log('------------------------------------');
    console.log('Admin account: CREATED');
    console.log('Admin role: VERIFIED');
    console.log('Admin wallet: CREATED');
    console.log('Games preserved:', gameCount.total);
    console.log('Modes preserved:', modeCount.total);
    console.log('Match players and results: PRESERVED');
    console.log('All wallets: RESET TO ZERO');
    console.log('Default rules: RESTORED');
    console.log('Default settings: RESTORED');
    console.log('------------------------------------');

  } catch (error) {
    console.error('------------------------------------');
    console.error('ZYROX ARENA DATABASE RESET FAILED');
    console.error(error.stack || error.message);
    console.error('------------------------------------');

    process.exitCode = 1;

  } finally {
    await db.pool.end();
  }
}

resetDatabase();
  
