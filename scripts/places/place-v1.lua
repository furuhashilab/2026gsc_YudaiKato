-- osm2pgsql flex config for place classification place-v1
-- (docs/analysis-place-genre-plan.md §1.1, §1.4).
--
-- Reads the file filtered by osm-filter.txt and writes one raw table, osm_raw.
-- Each row is one (OSM object, category) pair with its raw geometry:
--   kind = 'area'         polygon used as is
--          'station_area' station/platform polygon, buffered by 30 m later
--          'station_line' open platform way, buffered by 30 m later
--          'station_point' station node, buffered by 150 m later
--          'rail_line'    rail line, buffered by 25 m later
--          'road_line'    major road, buffered by 15 m later
-- Buffering, simplifying and subdividing are done in SQL (sql/02_build_areas.sql).
-- No names or tags other than the one that decided the category are kept
-- (public OSM features only; no participant data is involved here).

local raw = osm2pgsql.define_table({
    name = 'osm_raw',
    ids = { type = 'any', id_column = 'osm_id', type_column = 'osm_type' },
    columns = {
        { column = 'category', type = 'text', not_null = true },
        { column = 'source_tag', type = 'text', not_null = true },
        { column = 'kind', type = 'text', not_null = true },
        { column = 'name', type = 'text' },
        { column = 'geom', type = 'geometry', projection = 4326, not_null = true },
    },
})

-- Area tags: key -> value -> category
local AREA_TAGS = {
    leisure = { park = 'park', garden = 'park', playground = 'park' },
    landuse = {
        grass = 'park', forest = 'park', recreation_ground = 'park',
        reservoir = 'water',
        commercial = 'commercial', retail = 'commercial',
        industrial = 'industrial',
        residential = 'residential',
    },
    natural = { wood = 'park', scrub = 'park', water = 'water' },
    waterway = { riverbank = 'water' },
    amenity = {
        school = 'education', university = 'education', college = 'education',
        marketplace = 'commercial',
    },
    shop = { mall = 'commercial' },
}
local AREA_KEYS = { 'leisure', 'landuse', 'natural', 'waterway', 'amenity', 'shop' }

local RAIL_LINES = { rail = true, light_rail = true, monorail = true }
local MAJOR_ROADS = { motorway = true, trunk = true, primary = true }
-- Underground or covered lines are not "on" the railway/road for a walker above.
local HIDDEN = { yes = true, building_passage = true, covered = true }

-- public_transport=station also tags bus terminals; only rail-type stations count.
local function is_rail_station(tags)
    if tags.railway == 'station' then
        return true
    end
    if tags.public_transport ~= 'station' then
        return false
    end
    return tags.train == 'yes' or tags.subway == 'yes' or tags.light_rail == 'yes'
        or tags.monorail == 'yes' or tags.tram == 'yes' or tags.railway ~= nil
end

local function station_tag(tags)
    if tags.railway == 'station' then
        return 'railway=station'
    end
    return 'public_transport=station'
end

-- Returns list of {category, source_tag} for area tags.
local function area_categories(tags)
    local out = {}
    local seen = {}
    for _, k in ipairs(AREA_KEYS) do
        local v = tags[k]
        local map = AREA_TAGS[k]
        if v and map[v] then
            local c = map[v]
            if not seen[c] then
                seen[c] = true
                out[#out + 1] = { c, k .. '=' .. v }
            end
        end
    end
    return out
end

local function add(object, category, source_tag, kind, geom)
    if geom == nil or geom:is_null() then
        return
    end
    raw:insert({
        category = category,
        source_tag = source_tag,
        kind = kind,
        name = object.tags.name,
        geom = geom,
    })
end

function osm2pgsql.process_node(object)
    local t = object.tags
    if is_rail_station(t) then
        add(object, 'station', station_tag(t), 'station_point', object:as_point())
    end
end

function osm2pgsql.process_way(object)
    local t = object.tags
    local closed = object.is_closed

    -- station / platform
    if is_rail_station(t) then
        if closed then
            add(object, 'station', station_tag(t), 'station_area', object:as_polygon())
        else
            add(object, 'station', station_tag(t), 'station_line', object:as_linestring())
        end
    end
    if t.railway == 'platform' then
        if closed and t.area ~= 'no' then
            add(object, 'station', 'railway=platform', 'station_area', object:as_polygon())
        else
            add(object, 'station', 'railway=platform', 'station_line', object:as_linestring())
        end
    end

    -- lines
    if t.railway and RAIL_LINES[t.railway] and not HIDDEN[t.tunnel or ''] then
        add(object, 'railway', 'railway=' .. t.railway, 'rail_line', object:as_linestring())
    end
    if t.highway and MAJOR_ROADS[t.highway] and not HIDDEN[t.tunnel or ''] and t.area ~= 'yes' then
        add(object, 'major_road', 'highway=' .. t.highway, 'road_line', object:as_linestring())
    end

    -- areas (closed ways only)
    if closed then
        for _, cs in ipairs(area_categories(t)) do
            add(object, cs[1], cs[2], 'area', object:as_polygon())
        end
    end
end

function osm2pgsql.process_relation(object)
    local t = object.tags
    if t.type ~= 'multipolygon' then
        return
    end
    if is_rail_station(t) then
        add(object, 'station', station_tag(t), 'station_area', object:as_multipolygon())
    end
    if t.railway == 'platform' then
        add(object, 'station', 'railway=platform', 'station_area', object:as_multipolygon())
    end
    for _, cs in ipairs(area_categories(t)) do
        add(object, cs[1], cs[2], 'area', object:as_multipolygon())
    end
end
