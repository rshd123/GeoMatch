// Chennai areas (cached) and turning a parsed message into a location.

const { query } = require('../config/database');

const CACHE_MS = 5 * 60 * 1000;
let cache = { at: 0, rows: [] };

const getAreas = async () => {
  if (Date.now() - cache.at < CACHE_MS && cache.rows.length) return cache.rows;
  const { rows } = await query('SELECT id, name, tamil_name, aliases FROM chennai_areas ORDER BY name');
  cache = { at: Date.now(), rows };
  return rows;
};

const clearAreaCache = () => {
  cache = { at: 0, rows: [] };
};

/**
 * Where is this request? For now only area-level: the area's centre point.
 * Street-level geocoding is future work.
 * @returns {{ area_id: number|null, precision: 'area'|'unknown', note: string, risk_radius_m: number }}
 */
const locate = async (parsed) => {
  const areas = await getAreas();
  const area = parsed.area ? areas.find((a) => a.name === parsed.area) : null;
  if (!area) {
    return {
      area_id: null,
      precision: 'unknown',
      note: parsed.area_raw
        ? `Place "${parsed.area_raw}" is not in the Chennai area list: call back to confirm location`
        : 'No Chennai area named in the message: call back to confirm location',
      risk_radius_m: 0,
    };
  }
  return {
    area_id: area.id,
    precision: 'area',
    note: `Approximate: centre of ${area.name} (about 1-2 km)${parsed.address ? `, near ${parsed.address}` : ''}`,
    // centre point is only approximate, so take the highest flood risk within 500 m of it
    risk_radius_m: 500,
  };
};

module.exports = { getAreas, clearAreaCache, locate };
