# GeoMatch API Endpoints

## Authentication
POST /auth/register : Register new user (driver/customer/admin)
POST /auth/login : Login user, return JWT token
GET /auth/me : Get current authenticated user profile

## Drivers
POST /drivers/profile : Create or update driver profile (vehicle, license info)
GET /drivers/profile : Get authenticated driver's profile
PUT /drivers/availability : Toggle driver availability (available/unavailable)
PUT /drivers/location : Update driver's current GPS location (PostGIS point)
GET /drivers/nearby : Find nearby available drivers within radius (admin)

## Trips
POST /trips : Customer creates new trip request with pickup/dropoff locations
GET /trips/:id : Get trip details by ID
GET /trips : List trips with filters (status, date range, user)
PUT /trips/:id/assign : Assign driver to trip (system use)
PUT /trips/:id/status : Update trip status (driver updates: en_route, arrived, in_progress, completed)
POST /trips/:id/cancel : Cancel trip (customer or driver)

## Matching
POST /matching/find-drivers : Find available drivers near pickup using ST_DWithin (radius, limit)
POST /matching/assign : Auto-assign best matched driver to trip

## Analytics
GET /analytics/demand-heatmap : Get high-demand areas via PostGIS clustering (date range, grid size)
GET /analytics/driver-utilization : Get driver efficiency metrics (trips, hours, earnings)
GET /analytics/zone-stats : Get trip statistics per service zone

## Service Zones (Admin)
POST /zones : Create service zone with polygon boundary (GeoJSON)
GET /zones : List all service zones
GET /zones/:id : Get zone details including boundary
PUT /zones/:id : Update zone (name, boundary, active status)
DELETE /zones/:id : Delete service zone