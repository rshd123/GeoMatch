# GeoMatch — Project Context

## Project Overview

GeoMatch is a geo-based delivery/ride matching system designed to efficiently match users or delivery requests with nearby available drivers using geospatial database technologies.

The system is built around **PostgreSQL + PostGIS**. Geographic information such as driver locations, user/request locations, and service zones is stored and processed directly as spatial data.

The main goal is to provide an efficient, scalable, and location-aware matching system for applications such as:

- Ride-hailing
- Food delivery
- Logistics
- Fleet management
- Location-based services

---

## Core Problem

In ride-hailing and delivery applications, many drivers are distributed across a city while users continuously generate requests from different locations.

The system needs to:

1. Find available drivers near a request.
2. Filter drivers based on a predefined geographical radius.
3. Calculate the distance between the request and candidate drivers.
4. Select a suitable driver.
5. Assign the driver to the request.
6. Track the status of the driver and request.
7. Store historical trip/delivery data.
8. Analyze historical demand geographically.
9. Identify high-demand areas.
10. Support driver allocation and service-zone analysis.

---

## Main Technology

### Database

**PostgreSQL**

Used as the main relational database.

### Geospatial Extension

**PostGIS**

Used for:

- Geographic data types
- Spatial queries
- Distance calculations
- Spatial filtering
- Geofencing
- Spatial relationships
- Spatial indexing

---

## Important PostGIS Functions

The project should make use of the following spatial functions:

### ST_DWithin()

Used to find drivers within a specified radius of a request.

Example:

```sql
ST_DWithin(driver_location, request_location, radius)