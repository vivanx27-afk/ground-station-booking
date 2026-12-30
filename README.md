# Ground Station Booking — OrbitX Hackathon (PS-7)

A browser-based mission-control prototype that predicts satellite ground-station passes over the next 24 hours, schedules them fairly, explains every rejected request, and rebooks live when something fails.

Built with **React + Vite**, **plain CSS**, **`satellite.js`**, **Three.js** (real WebGL 3D Earth with NASA Blue Marble & Night Lights textures), **Framer Motion**, and **Lucide Icons**. Runs 100% client-side with no backend required.

---

## Key Features

- **24-Hour Pass Prediction (`satellite.js`):** Reads satellite TLEs and ground station coordinates from JSON files (no hard-coded schedules) and computes pass start, end, duration, peak elevation, and estimated cost.
- **Fair Priority Scheduling:** Enforces one contact at a time per ground station and per satellite with a **5-minute turnaround gap**. Ranks passes by **priority (3 → 1)**, then **low weather risk**, then **high peak elevation**.
- **Priority vs FCFS Comparison:** Runs First-Come-First-Served on the exact same passes and compares booked counts, urgent (P3) fulfillment, average weather risk, peak elevation, conflict rejections, and estimated cost.
- **Explainable Rejections:** Every rejected pass states the plain-English reason, the exact blocking booking, and the next free pass for that satellite.
- **Live Rebooking & Diff:** Toggle any station online/offline, adjust weather risk sliders (0–100%), or add an urgent P3 request to rebuild immediately and see exactly which bookings were added, removed, or kept.
- **Interactive 3D Earth:** Photorealistic WebGL globe (`RealEarth3D.jsx`) with locally bundled NASA Blue Marble, topography bump, water specular, and Night Lights textures, atmospheric glow shader, pulsing station beacons, and live elevated satellite orbits (with a 2D `<canvas>` fallback if WebGL is unavailable).
- **Custom JSON Upload & CSV Export:** Upload your own `satellites.json` / `stations.json`, reset to clearly labeled sample data, or export booked contacts / all decisions as CSV.

---

## Project Structure

```text
ground-station-booking/
├── public/
│   ├── data/
│   │   ├── satellites.json       # Clearly labeled sample LEO TLEs
│   │   └── stations.json         # Clearly labeled sample ground stations
│   └── textures/                 # Local NASA Blue Marble / Night / Topology maps
├── scripts/
│   ├── check-passes.mjs          # Terminal check for Step 1 (pass prediction)
│   └── check-schedule.mjs        # Terminal demo for Step 2 (scheduler + outage diff)
├── src/
│   ├── lib/
│   │   ├── dataValidator.js      # Validates loaded/uploaded JSON input
│   │   ├── passPredictor.js      # SGP4 pass prediction (next 24 hours)
│   │   ├── scheduler.js          # Priority, FCFS, comparison, explanations & diff
│   │   ├── orbitTracks.js        # Ground track points for the 3D globe
│   │   └── csvExport.js          # Downloadable CSV export utility
│   ├── components/
│   │   ├── RealEarth3D.jsx       # Three.js photorealistic 3D Earth
│   │   ├── GlobeCanvas.jsx       # Lightweight 2D canvas fallback globe
│   │   ├── LandingPage.jsx       # Front page with parallax 3D Earth & scroll effects
│   │   ├── PassTimeline.jsx      # 24-hour station-by-station timeline
│   │   ├── ControlsPanel.jsx     # Outages, weather sliders, urgent requests, CSV
│   │   ├── ComparisonCard.jsx    # Priority vs FCFS table
│   │   ├── DecisionsTable.jsx    # Filterable booking & rejection explanations
│   │   ├── UtilizationPanel.jsx  # Station utilization % & estimated cost
│   │   ├── DiffBanner.jsx        # Live "what changed" diff banner
│   │   └── animations/           # DecryptedText, SpotlightCard, ScrollReveal, Starfield
│   ├── App.jsx
│   ├── main.jsx
│   └── styles.css
├── tests/
│   └── scheduler.test.mjs        # Automated unit & integration tests (node:test)
├── vercel.json
└── package.json
```

---

## Running Locally

```powershell
# Install dependencies
npm install

# Run the dev server
npm run dev

# Run automated scheduler unit & integration tests (8/8)
npm test

# Run terminal pass-prediction & scheduler checks
npm run test:passes
npm run test:schedule

# Build for production
npm run build
```

---

## Input JSON Format

Both files accept either a plain JSON array `[...]` or a wrapper object `{ "isSample": true, "label": "...", "satellites": [...] }`.

**`satellites.json`:**
```json
{
  "name": "SAT-AQUA",
  "tleLine1": "1 ...",
  "tleLine2": "2 ...",
  "priority": 3,
  "contactsNeeded": 3
}
```

**`stations.json`:**
```json
{
  "name": "Bengaluru",
  "lat": 13.03,
  "lon": 77.57,
  "minElevation": 10,
  "pricePerMin": 18,
  "online": true,
  "weatherRisk": 20
}
```

---

## Sample Data Disclaimer

The default files in `public/data/` contain **clearly labeled sample data** (illustrative LEO TLEs with valid checksums and sample ground stations) so the prototype works reliably offline. No numbers are fabricated — every pass count, elevation, utilization percentage, comparison delta, and cost is computed live from the loaded JSON files.

---

## Deployment (Vercel)

1. Push this repository to GitHub.
2. Import it in **Vercel** (`Add New → Project`).
3. Keep the defaults (**Framework:** `Vite`, **Build Command:** `npm run build`, **Output Directory:** `dist`).
4. Click **Deploy** — no environment variables needed.
