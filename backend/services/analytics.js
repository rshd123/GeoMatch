// Geographic coverage: hotspots (many open requests close together), coverage gaps
// (open requests with no suitable free volunteer nearby) and low stock.

const { query } = require('../config/database');

const GAP_RADIUS_M = 3000;
const LOW_STOCK = { food_packets: 30, drinking_water: 30, medical_kit: 3, boat: 1, vehicle: 1 };

/**
 * Hotspots with ST_ClusterDBSCAN over open requests (projected to UTM 44N, metres).
 * @param {number} epsM       max distance between neighbours in a cluster
 * @param {number} minPoints  requests needed to form a hotspot
 */
const hotspots = async ({ epsM = 1500, minPoints = 2 } = {}) => {
  const { rows } = await query(
    `WITH open AS (
       SELECT h.id, h.people_count, h.priority_score, ST_Transform(h.location::geometry, 32644) AS g
       FROM help_requests h
       WHERE h.status IN ('new', 'assigned') AND h.location IS NOT NULL
     ),
     clustered AS (
       SELECT ST_ClusterDBSCAN(g, eps := $1, minpoints := $2) OVER () AS cid, open.*
       FROM open
     ),
     groups AS (
       SELECT cid,
              COUNT(*)::int AS requests,
              SUM(COALESCE(people_count, 0))::int AS people,
              MAX(priority_score) AS max_priority,
              array_agg(id ORDER BY priority_score DESC) AS request_ids,
              ST_Transform(ST_Centroid(ST_Collect(g)), 4326) AS centre
       FROM clustered WHERE cid IS NOT NULL
       GROUP BY cid
     )
     SELECT g.cid AS hotspot_id, g.requests, g.people, g.max_priority, g.request_ids,
            ST_Y(g.centre) AS lat, ST_X(g.centre) AS lng,
            (SELECT ca.name FROM chennai_areas ca ORDER BY ca.location <-> g.centre::geography LIMIT 1) AS area
     FROM groups g
     ORDER BY g.requests DESC, g.people DESC`,
    [epsM, minPoints]
  );
  return rows;
};

/**
 * Coverage gaps: open, unassigned requests where no FREE volunteer holding a SUITABLE resource
 * is within 3 km. Also reports how far the nearest suitable volunteer is.
 */
const gaps = async ({ radiusM = GAP_RADIUS_M } = {}) => {
  const { rows } = await query(
    `WITH open AS (
       SELECT h.id, h.area_id, h.need_type, h.people_count, h.flood_risk, h.location, h.created_at,
              relief_priority(h.urgency, h.people_count, h.special_needs, h.flood_risk, h.created_at) AS priority,
              needed_resources(h.need_type, h.flood_risk) AS needed
       FROM help_requests h
       WHERE h.status = 'new' AND h.location IS NOT NULL
     ),
     suitable AS (
       SELECT DISTINCT v.id, v.location, r.resource_type
       FROM volunteers v JOIN resources r ON r.volunteer_id = v.id
       WHERE v.is_available AND r.quantity_total - r.quantity_reserved > 0
     )
     SELECT o.id AS request_id, ca.name AS area, o.need_type, o.people_count, o.flood_risk,
            ROUND(o.priority, 1) AS priority,
            ST_Y(o.location::geometry) AS lat, ST_X(o.location::geometry) AS lng,
            (SELECT ROUND((MIN(ST_Distance(s.location, o.location)) / 1000)::numeric, 1)
             FROM suitable s WHERE s.resource_type = ANY(o.needed)) AS nearest_suitable_km
     FROM open o
     LEFT JOIN chennai_areas ca ON ca.id = o.area_id
     WHERE NOT EXISTS (
       SELECT 1 FROM suitable s
       WHERE s.resource_type = ANY(o.needed) AND ST_DWithin(s.location, o.location, $1)
     )
     ORDER BY o.priority DESC`,
    [radiusM]
  );
  // group by area for the "send more volunteers to X" message
  const byArea = {};
  for (const r of rows) {
    const key = r.area || 'Unknown area';
    byArea[key] = byArea[key] || { area: key, requests: 0, people: 0, needs: new Set() };
    byArea[key].requests += 1;
    byArea[key].people += r.people_count || 0;
    byArea[key].needs.add(r.need_type);
  }
  const areas = Object.values(byArea)
    .map((a) => ({ ...a, needs: [...a.needs] }))
    .sort((a, b) => b.requests - a.requests);
  return { radius_m: radiusM, requests: rows, areas };
};

/** Resource availability per holder, flagging low stock */
const resourceSummary = async () => {
  const { rows } = await query(
    `SELECT r.id, r.resource_type, r.quantity_total, r.quantity_reserved,
            r.quantity_total - r.quantity_reserved AS available,
            COALESCE(v.name, c.name) AS holder,
            CASE WHEN v.id IS NOT NULL THEN 'volunteer' ELSE 'centre' END AS holder_type,
            (SELECT ca.name FROM chennai_areas ca
             ORDER BY ca.location <-> COALESCE(v.location, c.location) LIMIT 1) AS area
     FROM resources r
     LEFT JOIN volunteers v ON v.id = r.volunteer_id
     LEFT JOIN relief_centres c ON c.id = r.centre_id
     ORDER BY r.resource_type, available`
  );
  const items = rows.map((r) => ({ ...r, low_stock: r.available < (LOW_STOCK[r.resource_type] ?? 0) }));
  const totals = {};
  for (const r of items) {
    totals[r.resource_type] = totals[r.resource_type] || { total: 0, reserved: 0, available: 0 };
    totals[r.resource_type].total += r.quantity_total;
    totals[r.resource_type].reserved += r.quantity_reserved;
    totals[r.resource_type].available += r.available;
  }
  return { totals, low_stock: items.filter((r) => r.low_stock), items };
};

module.exports = { hotspots, gaps, resourceSummary, LOW_STOCK, GAP_RADIUS_M };
