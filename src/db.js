import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const q = async (sql, args) => (await pool.query(sql, args)).rows;
// A card joined with its business settings
export const getCard = async id => (await q(
 `SELECT c.*, b.name AS shop, b.required, b.reward, b.lat, b.lng
  FROM cards c JOIN businesses b ON b.id=c.business_id WHERE c.id=$1`, [id]))[0];
