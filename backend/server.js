import express from "express";
import cors from "cors";
import pg from "pg";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});
const app = express();
app.use(cors(), express.json());
const INTERVAL = 10;

const auth = (req, res, next) =>
  req.get("x-api-key") === process.env.API_KEY ? next() : res.sendStatus(401);

async function checkLeak(unitId) {
  const { rows: [u] } = await pool.query("SELECT name, leak_minutes FROM units WHERE id=$1", [unitId]);
  if (!u) return;
  const { rows: [s] } = await pool.query(
    `SELECT count(*)::int total, count(*) FILTER (WHERE litres = 0)::int idle
     FROM readings WHERE unit_id=$1 AND created_at > now() - make_interval(mins => $2)`,
    [unitId, u.leak_minutes]);
  const needed = Math.floor((u.leak_minutes * 60 / INTERVAL) * 0.9);
  if (s.total >= needed && s.idle === 0) {
    const open = await pool.query("SELECT 1 FROM alerts WHERE unit_id=$1 AND NOT resolved", [unitId]);
    if (!open.rowCount)
      await pool.query("INSERT INTO alerts(unit_id, message) VALUES($1,$2)",
        [unitId, `${u.name}: water running non-stop for ${u.leak_minutes}+ min`]);
  }
}

app.post("/api/readings", auth, async (req, res) => {
  try {
    for (const r of req.body) {
      await pool.query("INSERT INTO readings(unit_id, litres, seconds) VALUES($1,$2,$3)",
        [r.unitId, r.litres, r.seconds]);
      await checkLeak(r.unitId);
    }
    res.sendStatus(201);
  } catch (e) { console.error(e); res.sendStatus(500); }
});

app.get("/api/units", async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT u.id, u.name,
      COALESCE((SELECT litres/seconds*60 FROM readings WHERE unit_id=u.id ORDER BY created_at DESC LIMIT 1), 0) AS flow_lpm,
      COALESCE((SELECT sum(litres) FROM readings WHERE unit_id=u.id AND created_at > now() - interval '24 hours'), 0) AS litres_24h,
      EXISTS(SELECT 1 FROM alerts WHERE unit_id=u.id AND NOT resolved) AS leaking
    FROM units u ORDER BY u.id`);
  res.json(rows);
});

app.get("/api/units/:id/history", async (req, res) => {
  const { rows } = await pool.query(
    `SELECT date_trunc('hour', created_at) AS t, sum(litres) AS litres
     FROM readings WHERE unit_id=$1 AND created_at > now() - interval '24 hours'
     GROUP BY 1 ORDER BY 1`, [req.params.id]);
  res.json(rows);
});

app.get("/api/alerts", async (_req, res) => {
  const { rows } = await pool.query("SELECT * FROM alerts WHERE NOT resolved ORDER BY created_at DESC");
  res.json(rows);
});

app.post("/api/alerts/:id/resolve", async (req, res) => {
  await pool.query("UPDATE alerts SET resolved=true WHERE id=$1", [req.params.id]);
  res.sendStatus(204);
});

app.listen(4000, () => console.log("API on :4000"));