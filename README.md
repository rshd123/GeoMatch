<div align="center">

# GeoMatch

### Smarter disaster-relief coordination, mapped in real time.

**GeoMatch** turns incoming emergency messages into prioritized, location-aware relief actions for flood response in Chennai.

[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-Express-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-PostGIS-4169E1?logo=postgresql&logoColor=white)](https://postgis.net/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Leaflet](https://img.shields.io/badge/Maps-Leaflet-199900?logo=leaflet&logoColor=white)](https://leafletjs.com/)

`Emergency intake` · `AI-assisted triage` · `Spatial matching` · `Live operations map`

</div>

---

## Why GeoMatch?

During a flood, coordinators need to make high-stakes decisions quickly: understand a message, identify its location and urgency, detect duplicates, and get the right volunteer and supplies there first. GeoMatch brings that workflow together in one operations dashboard.

```text
Help message → AI / keyword parsing → duplicate detection → flood-risk priority
     → nearest suitable volunteer + resource → live map + coordinator workflow
```

## What it does

- **Understands emergency messages** — extracts area, need, people count, special needs, and urgency. A rule-based parser keeps the flow available when AI is offline.
- **Prioritizes fairly and transparently** — scores requests using urgency, people affected, special needs, flood-zone risk, and waiting time.
- **Prevents duplicate work** — identifies nearby, recent reports of the same situation and merges them into one coordinated response.
- **Matches the right help** — finds available volunteers and suitable resources with PostGIS, widening the search radius only when needed.
- **Shows the whole operation on a map** — visualize flood zones, requests, volunteers, relief centres, hotspots, and coverage gaps.
- **Protects operational state** — assignment, completion, cancellation, and stock reservation run safely inside database transactions.

## Tech stack

| Layer | Technologies |
| --- | --- |
| Frontend | ![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white) ![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white) ![Leaflet](https://img.shields.io/badge/React--Leaflet-Maps-199900?logo=leaflet&logoColor=white) |
| Backend | ![Node.js](https://img.shields.io/badge/Node.js-Express-339933?logo=node.js&logoColor=white) ![REST API](https://img.shields.io/badge/API-REST-FF6C37?logo=fastapi&logoColor=white) |
| Data & geo | ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15-4169E1?logo=postgresql&logoColor=white) ![PostGIS](https://img.shields.io/badge/PostGIS-Geospatial-4169E1?logo=postgresql&logoColor=white) |
| Intelligence | ![Groq](https://img.shields.io/badge/Groq-AI%20parsing-F55036?logo=groq&logoColor=white) ![Fallback](https://img.shields.io/badge/Fallback-Keyword%20parser-6B7280) |
| Infrastructure | ![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white) ![pgAdmin](https://img.shields.io/badge/pgAdmin-Database%20UI-336791?logo=postgresql&logoColor=white) |

## Key capabilities

| Capability | How GeoMatch handles it |
| --- | --- |
| Emergency triage | AI-assisted message parsing with validated output and a keyword fallback |
| Priority scoring | A 0–100 score based on urgency, vulnerable people, flood risk, and waiting time |
| Volunteer allocation | Availability, capacity, resource fit, distance, and flood context inform matching |
| Resource tracking | Food, medical kits, boats, and vehicles are reserved, released, or consumed correctly |
| Geographic intelligence | PostGIS powers radius search, flood-zone checks, hotspots, and coverage-gap detection |
| Coordinator workflow | Review requests, inspect candidates, assign help, manage updates, and resolve cases |

## Quick start

### Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- Node.js 20+ and npm
- Optional: a free [Groq API key](https://console.groq.com/) for AI parsing. GeoMatch still works without one using its local fallback.

### Start everything

On Windows, the simplest option is:

```bat
start.cmd
```

This starts PostGIS, installs dependencies when needed, runs migrations, loads sample data on the first run, and launches both apps.

| Service | Address |
| --- | --- |
| Customer portal | http://localhost:5173/user |
| Coordinator dashboard | http://localhost:5173/admin |
| Backend API | http://localhost:3000 |
| pgAdmin | http://localhost:5050 |

### Configure AI (optional)

The first start copies `backend/.env.example` to `backend/.env`. Add your key there:

```env
GROQ_API_KEY=your_key_here
```

Never commit your `.env` file or API key.

### Start manually

```bash
docker compose up -d postgres
npm --prefix backend install
npm --prefix frontend install
copy backend\.env.example backend\.env
npm --prefix backend run db:setup
```

Then run these in separate terminals:

```bash
npm --prefix backend run dev
npm --prefix frontend run dev
```

## Demo accounts

Seed data includes demo access for the full workflow:

| Role | Name | Mobile |
| --- | --- | --- |
| Coordinator | Relief Manager | `90000 88888` |
| Customer | Demo Customer | `90000 77777` |

> Demo login uses a name and Indian mobile number for speed. Use OTP or another robust authentication method before any real deployment.

## Quality checks

```bash
# Backend unit tests
npm --prefix backend test

# API integration tests (requires the database)
npm --prefix backend run test:api

# Frontend production build
npm --prefix frontend run build

# Evaluate parsing and matching against the sample messages
npm --prefix backend run eval
```

## Project structure

```text
GeoMatch/
├── frontend/          # React + Vite dashboard and customer experience
├── backend/           # Express API, matching services, tests, migrations, seeds
├── init-db/           # PostGIS enablement for the Docker database
├── docs/              # API reference, design notes, and project context
├── docker-compose.yml # PostGIS and pgAdmin services
└── start.cmd          # One-command local startup on Windows
```

## API & data notes

- Full endpoint reference: [docs/ENDPOINTS.md](docs/ENDPOINTS.md)
- Geographic calculations use **PostGIS** spatial indexes and functions such as `ST_DWithin` and `ST_ClusterDBSCAN`.
- The flood, volunteer, resource, and help-message datasets are designed for demonstration and evaluation. They are not a substitute for verified, live emergency data.

## Roadmap

- Route-aware and pooled rescue matching
- Live volunteer GPS updates
- SMS / WhatsApp integrations through approved providers
- Better validated flood-risk and field data feeds

---

<div align="center">

Built to help relief teams see the next best action — when every minute matters. 🌊

</div>
