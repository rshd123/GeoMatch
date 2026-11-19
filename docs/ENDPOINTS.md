# GeoMatch API Endpoints

Base URL: `http://localhost:3000/api` (the frontend dev server proxies `/api` to it).

**Errors** always look like `{ "error": { "status": 400, "message": "..." } }`.
**Login:** name + mobile number (no email, no password). Send `Authorization: Bearer <token>` from `/auth/login`. Tokens last 12 h.
Two roles: **customer** (sends help messages, sees only their own requests) and **manager** / admin (everything else).
Public without login: `/auth/login`, `/flood-zones`, `/weather`, `/health`.
Demo accounts (created by the seed): admin **Relief Manager / 90000 88888**, customer **Demo Customer / 90000 77777**.
⚠ Name + phone is not a secret: anyone who knows both can log in. Fine for the demo; add an SMS one-time code (OTP) before real use.

## Accounts
| Method | Path | Who | What it does |
|---|---|---|---|
| POST | `/auth/login` | anyone | Body `{ full_name, phone, role: "customer" \| "manager" }`. Phone: 10-digit Indian mobile, any format (`+91 98400 12345`, `09840012345`). **Customer:** first login creates the account (201), later logins need the same name (case and spaces ignored). **Admin:** must already exist. Returns `{ token, user, created }`. 10 attempts/min per IP |
| GET | `/auth/me` | logged in | Current user |
| POST | `/auth/managers` | admin | Body `{ full_name, phone }`: add another admin |

## Customers
| Method | Path | What it does |
|---|---|---|
| POST | `/requests/parse` | Send a help message (see below). Linked to your account; your profile phone is used for call-back. 5/min per customer |
| GET | `/my/nearby?lat=&lng=` | Riders within 5 km: free relief volunteers + available drivers, the one coming to you first (`coming_to_you`). Centre = your browser location (Chennai only) or your latest request. No phone numbers |
| GET | `/my/messages` | **Every** message you sent and what happened to it: `outcome` (request / duplicate / update / ignored), request status, assigned volunteer |
| GET | `/my/requests` | Your requests with plain status (`effective_status`: new / assigned / done / cancelled), assigned volunteer and distance. Duplicates show the merged request's progress |

## Disaster relief (managers, except where marked)

### Help requests
| Method | Path | What it does |
|---|---|---|
| POST | `/requests/parse` | **Customers only.** Body `{ "message": "..." }` (max 2,000 chars). AI reads it → locate → flood risk → priority → save → duplicate check. Returns `{ type: "request" \| "update" \| "ignored", parsed, request?, duplicate?, update?, ai_error }`. 201 when a request is created. Rate-limited (default 20/min, `AI_LIMIT_PER_MIN`) |
| GET | `/requests?status=new,assigned&limit=200` | Requests, highest live priority first. Status any of `new, assigned, done, duplicate, cancelled` |
| GET | `/requests/:id` | One request + merged duplicates + latest assignment (volunteer, reserved stock, explanation) |
| GET | `/requests/:id/candidates` | Best free volunteers with a suitable resource (search widens 3 → 6 → 12 → 25 km) |
| POST | `/requests/:id/assign` | Body `{ "volunteer_id"?: n }` (default: best candidate). Reserves stock, marks volunteer busy, writes an AI explanation. 409 if already assigned |
| PUT | `/requests/:id/status` | Body `{ "status": "done" \| "cancelled" }`. Only for unassigned requests (assigned ones close via their assignment) |

### Simulate heavy rain (start / stop the relief operation)
| Method | Path | What it does |
|---|---|---|
| GET | `/relief/rain` | Any logged-in user. `{ active, pending, processing_message_id }` |
| POST | `/relief/rain` | Admin. Body `{ "active": true \| false }`. **Off:** customer messages are saved as `pending` and not processed (`POST /requests/parse` returns **202** `{ type: "pending" }`). **On:** pending messages are processed one by one in arrival order (AI, duplicates, auto-assign), then new ones as they arrive. Stored in the database; `/demo/reset` turns it off |

### Messages and workflow
| Method | Path | What it does |
|---|---|---|
| GET | `/messages` | Admin inbox: every customer message, newest first, with customer name and progress |
| GET | `/messages/:id` | Workflow card: the message, the request it created / joined / updates, and the timeline of every step |
| GET | `/requests/:id/timeline` | Timeline of one request: received, parsed, located, duplicate_check, duplicate_joined, auto_assigned / assigned, no_volunteer, completed, unassigned, closed, update_received, update_confirmed |

**Automatic assignment:** a new (non-duplicate) request with a known area is assigned to the best volunteer straight away, with an AI explanation. If nobody suitable is found, the timeline records `no_volunteer` and the request waits (coverage gap). Turn off with `AUTO_ASSIGN=false`.

### Assignments
| Method | Path | What it does |
|---|---|---|
| POST | `/assignments/:id/complete` | Request → done; food/water/medical kits used up; boat/vehicle returned; volunteer free |
| POST | `/assignments/:id/cancel` | Request back to `new`; all reserved stock released; volunteer free |

### Status updates ("they were rescued")
| Method | Path | What it does |
|---|---|---|
| GET | `/updates` | Updates, unconfirmed first, with the request each was matched to |
| POST | `/updates/:id/confirm` | Coordinator confirms: closes the linked request (completing its assignment if active) |

### Map layers and coverage
| Method | Path | What it does |
|---|---|---|
| GET | `/flood-zones` | **Public.** GeoJSON FeatureCollection of hexagon flood zones (`risk_level` high/medium/low). Cached 10 min |
| GET | `/volunteers` | Volunteers with location, availability, stock and active request |
| GET | `/relief-centres` | Relief centres with location |
| GET | `/resources` | Stock totals per type (total / reserved / available), low-stock list, every holder |
| GET | `/hotspots?eps_m=1500&min_points=2` | Clusters of open requests (`ST_ClusterDBSCAN`) |
| GET | `/gaps?radius_m=3000` | Open requests with no free suitable volunteer within the radius, plus a per-area summary |
| GET | `/stats` | Counts for the top bar: open, assigned, done, duplicates merged, people waiting, free volunteers, pending updates, AI status |
| GET | `/weather` | **Public.** Live Chennai rainfall (now and next 6 h) from Open-Meteo. Cached 10 min |

### Demo
| Method | Path | What it does |
|---|---|---|
| POST | `/demo/reset` | Wipes all relief data and reloads the sample data. Disabled when `NODE_ENV=production` |
| POST | `/demo/next` | Feeds the next of the 26 sample messages through the pipeline (not used by the website: "Simulate heavy rain" is now visual only) |

## Drivers (existing live-drivers map)
Drivers are seeded automatically and need no login. The `/drivers/profile`, `/availability` and `/location` endpoints are kept for a future driver app and are not used by the website.

| Method | Path | What it does |
|---|---|---|
| GET | `/drivers` | **Manager.** All drivers with live locations |
| POST | `/drivers/profile` | **Driver login.** Create or update own driver profile |
| GET | `/drivers/profile` | Authenticated driver's profile |
| PUT | `/drivers/availability` | Body `{ "is_available": bool }` |
| PUT | `/drivers/location` | Body `{ "latitude", "longitude", "heading"?, "speed_kmh"? }` |
| GET | `/drivers/nearby?lat=&lng=&radius=&limit=` | **Manager.** Nearby available drivers as GeoJSON |

## Health
`GET /health`, `GET /health/db` (outside `/api`).

## Not built (from the original plan)
Drivers are seed data by design (created by `npm run db:seed`, shown on the live map) and do not log in; only customers and admins have accounts. Trips, ride matching, ride analytics and service-zone CRUD were in the first version of this file. They are not part of the disaster-relief scope.
