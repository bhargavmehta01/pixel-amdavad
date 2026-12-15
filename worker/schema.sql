-- Pixel Amdavad D1 Schema

CREATE TABLE IF NOT EXISTS visitors (
  sid TEXT PRIMARY KEY,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_visitors_last_seen ON visitors(last_seen);

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  x REAL NOT NULL,
  y REAL NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  text TEXT NOT NULL,
  author TEXT DEFAULT '',
  year TEXT DEFAULT '',
  token TEXT NOT NULL,
  flags INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'approved',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memories_visible ON memories(hidden, created_at);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  x REAL NOT NULL,
  y REAL NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  category TEXT NOT NULL,
  note TEXT NOT NULL,
  token TEXT DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS flight_fixes (
  hex TEXT NOT NULL,
  ts REAL NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  alt REAL NOT NULL,
  gs REAL NOT NULL,
  track REAL NOT NULL,
  on_ground INTEGER NOT NULL DEFAULT 0,
  cs TEXT DEFAULT '',
  reg TEXT DEFAULT '',
  ac_type TEXT DEFAULT '',
  PRIMARY KEY (hex, ts)
);

CREATE INDEX IF NOT EXISTS idx_flight_fixes_ts ON flight_fixes(ts);

CREATE TABLE IF NOT EXISTS flight_meta (
  key TEXT PRIMARY KEY,
  val TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Seed 8 authentic Amdavad memories so the community map layer starts alive (32768x16384 pixel coords)
INSERT OR REPLACE INTO memories (id, x, y, lat, lng, text, author, year, token, flags, hidden, created_at) VALUES
  ('seed-manek-chowk', 19241.1, 9042.7, 23.0265, 72.5835, 'Midnight bhaji pav and pineapple-cheese sandwich under the bullion market shutters at Manek Chowk — nothing beats Amdavad after 11 PM.', 'Kavan P.', '2024', 'seed', 0, 0, 1730000001),
  ('seed-atal-bridge', 19574.3, 10080.5, 23.0155, 72.5752, 'Golden hour breeze across Atal Bridge watching the Sabarmati reflect the kite-truss colours.', 'Meera S.', '2025', 'seed', 0, 0, 1730000002),
  ('seed-khadia-uttarayan', 20096.6, 8890.4, 23.0241, 72.5892, 'Every terrace in Khadia shouting "Kai Po Che!" on 14 January while Undhiyu and Jalebi warm downstairs.', 'Bhargav M.', '2019', 'seed', 0, 0, 1730000003),
  ('seed-lucky-tea', 18840.3, 9367.4, 23.0253, 72.5784, 'Hot bun-maska and cardamom chai between the historic graves at Lucky Tea Stall before morning lectures.', 'Rohan D.', '2016', 'seed', 0, 0, 1730000004),
  ('seed-sabarmati-ashram', 15213.2, 7263.4, 23.0607, 72.5806, 'Morning silence under the neem trees outside Hriday Kunj — you can still hear the Sabarmati breeze.', 'Ananya V.', '2023', 'seed', 0, 0, 1730000005),
  ('seed-kankaria-lake', 23286.5, 9287.4, 23.0063, 72.6012, 'Walking the straight bridge out to Nagina Wadi at dusk while families queue for the Atal Express toy train.', 'Nikhil T.', '2022', 'seed', 0, 0, 1730000006),
  ('seed-iima-plaza', 13634.6, 11056.5, 23.0329, 72.5364, 'Late-night discussions at Louis Kahn Plaza surrounded by warm red-brick arches.', 'Devika K.', '2021', 'seed', 0, 0, 1730000007),
  ('seed-law-garden', 17004.0, 10212.0, 23.0257, 72.5612, 'Buying mirror-work chaniya cholis before Navratri and sharing kulfi along Happy Street.', 'Priya J.', '2024', 'seed', 0, 0, 1730000008);
