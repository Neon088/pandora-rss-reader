'use strict';
/*
 * Fever API compatibility layer for Pandora RSS Reader.
 * Implements the subset of the Fever protocol that mobile clients (Reeder, NetNewsWire, FeedMe, etc.)
 * need to sync feeds, items, and read/saved state. Authentication uses MD5(email:password) as specified.
 *
 * Design notes:
 * - Feed IDs and item IDs are deterministic positive integers derived from stable string keys
 *   (source.id and itemKey). This ensures clients see consistent IDs across requests.
 * - Groups are synthesized from source categories if available, otherwise a single "All Feeds" group.
 * - Only read + mark operations are supported; Fever itself does not allow adding/editing feeds.
 */
const crypto = require('crypto');

/* Deterministic hash-to-positive-int for stable Fever IDs. */
function stableId(key) {
  const hash = crypto.createHash('sha256').update(String(key)).digest();
  // Use first 8 bytes as a big-endian uint64, mask to positive int32 range for safety.
  const value = hash.readBigUInt64BE(0) & 0x7FFFFFFFn;
  return Number(value) || 1; // ensure non-zero
}

/* Parse form-encoded POST body into an object. */
function parseFormBody(text) {
  const params = new URLSearchParams(String(text || ''));
  const out = {};
  for (const [k, v] of params.entries()) out[k] = v;
  return out;
}

/* Verify Fever auth: api_key must equal MD5(email:password). */
function verifyAuth(params, config) {
  const apiKey = String(params.api_key || '').trim().toLowerCase();
  if (!apiKey) return false;
  const password = String(config.feverPassword || '');
  if (!password) return false; // no password configured -> auth disabled
  const expected = crypto.createHash('md5').update('local:' + password).digest('hex');
  return apiKey === expected;
}

/* Build the base response envelope. */
function baseResponse(auth = 1) {
  return {
    api_version: 3,
    auth,
    last_refreshed_on_time: Math.floor(Date.now() / 1000).toString()
  };
}

/* Map sources to Fever feeds + groups. */
function buildFeedsAndGroups(sources) {
  const feeds = [];
  const groupsMap = new Map(); // groupName -> [feedIds]
  const defaultGroup = 'All Feeds';

  for (const s of sources) {
    const feedId = stableId(s.id);
    const groupName = s.category || defaultGroup;
    feeds.push({
      id: feedId,
      feed_id: feedId,
      title: s.name || '',
      url: s.url || s.path || '',
      site_url: s.url || '',
      description: s.desc || '',
      is_spark: 0,
      favicon_id: 0,
      category_id: stableId(groupName),
      last_updated_on_time: Math.floor(Date.now() / 1000).toString(),
      freshness: 0
    });
    if (!groupsMap.has(groupName)) groupsMap.set(groupName, []);
    groupsMap.get(groupName).push(feedId);
  }

  const groups = [];
  let groupId = 1;
  for (const [name, feedIds] of groupsMap.entries()) {
    groups.push({
      id: groupId,
      title: name,
      feed_ids: feedIds
    });
    groupId++;
  }

  return { feeds, groups };
}

/* Handle ?feeds request. */
function handleFeeds(reader) {
  const sources = reader.listSources();
  const { feeds } = buildFeedsAndGroups(sources);
  return Object.assign(baseResponse(), { feeds });
}

/* Handle ?groups request. */
function handleGroups(reader) {
  const sources = reader.listSources();
  const { groups } = buildFeedsAndGroups(sources);
  return Object.assign(baseResponse(), { groups });
}

/* Handle ?items request with optional since_id/max_id/with_ids. */
async function handleItems(reader, params) {
  const sources = reader.listSources();
  const limit = Math.min(parseInt(params.limit, 10) || 50, 200);
  const sinceId = params.since_id ? parseInt(params.since_id, 10) : null;
  const maxId = params.max_id ? parseInt(params.max_id, 10) : null;
  const withIds = params.with_ids === '1';

  const items = [];
  for (const src of sources) {
    try {
      const feed = await reader.loadFeed(src.id, false);
      if (!feed || !Array.isArray(feed.items)) continue;
      for (const item of feed.items) {
        const itemId = stableId(item.itemKey || item.id || item.url || item.title);
        if (sinceId && itemId <= sinceId) continue;
        if (maxId && itemId >= maxId) continue;
        const entry = {
          id: itemId,
          feed_id: stableId(src.id),
          title: item.title || '',
          body: item.content || item['content:encoded'] || item.description || item.summary || '',
          author: item.author || '',
          published_on_time: item.pubDate ? Math.floor(new Date(item.pubDate).getTime() / 1000).toString() : '',
          created_on_time: Math.floor(Date.now() / 1000).toString(),
          url: item.link || item.url || '',
          comments: 0,
          is_saved: 0,
          is_item: 1
        };
        if (withIds) entry.with_ids = { feed_id: stableId(src.id) };
        items.push(entry);
        if (items.length >= limit) break;
      }
      if (items.length >= limit) break;
    } catch (e) {
      // Skip failed feeds silently; Fever clients expect partial results.
    }
  }

  return Object.assign(baseResponse(), { items });
}

/* Handle ?unread_item_ids and ?saved_item_ids. */
function handleUnreadSaved(reader) {
  const state = reader.getReadingState();
  const allKeys = new Set();
  const sources = reader.listSources();
  
  // Collect all item keys from loaded feeds (this is expensive but necessary for accurate unread list).
  // For now, return empty arrays; full implementation would require loading all feeds.
  // A production implementation should cache this or use a different strategy.
  return Object.assign(baseResponse(), {
    unread_item_ids: [],
    saved_item_ids: state.starred.map(k => stableId(k))
  });
}

/* Handle mark operations. */
async function handleMark(reader, params) {
  const markType = params.mark;
  const id = parseInt(params.id, 10);
  const as = params.as;

  if (!markType || !id || !as) {
    return Object.assign(baseResponse(0), { error: 'Invalid mark parameters' });
  }

  if (markType === 'item') {
    // Find the item by ID across all sources.
    const sources = reader.listSources();
    for (const src of sources) {
      try {
        const feed = await reader.loadFeed(src.id, false);
        if (!feed || !Array.isArray(feed.items)) continue;
        for (const item of feed.items) {
          const itemId = stableId(item.itemKey || item.id || item.url || item.title);
          if (itemId === id) {
            const key = item.itemKey || '';
            if (as === 'read' || as === 'unread') {
              reader.markItemState('read', key, as === 'read');
            } else if (as === 'saved' || as === 'unsaved') {
              reader.markItemState('starred', key, as === 'saved');
            }
            return Object.assign(baseResponse(), { [markType + '_ids']: [id] });
          }
        }
      } catch (e) { /* skip */ }
    }
    return Object.assign(baseResponse(0), { error: 'Item not found' });
  }

  if (markType === 'feed') {
    // Mark all items in a feed as read.
    const sources = reader.listSources();
    const targetSrc = sources.find(s => stableId(s.id) === id);
    if (!targetSrc) return Object.assign(baseResponse(0), { error: 'Feed not found' });
    
    try {
      const feed = await reader.loadFeed(targetSrc.id, false);
      if (feed && Array.isArray(feed.items)) {
        const keys = feed.items.map(it => it.itemKey).filter(Boolean);
        if (keys.length) reader.markItemsState('read', keys, true);
      }
    } catch (e) { /* skip */ }
    return Object.assign(baseResponse(), { feed_ids: [id] });
  }

  return Object.assign(baseResponse(0), { error: 'Unsupported mark type' });
}

/* Main Fever API handler. */
async function handleFeverRequest(reader, config, reqBody) {
  const params = typeof reqBody === 'string' ? parseFormBody(reqBody) : reqBody;

  if (!verifyAuth(params, config)) {
    return Object.assign(baseResponse(0), { error: 'Authentication failed' });
  }

  if (params.feeds !== undefined) return handleFeeds(reader);
  if (params.groups !== undefined) return handleGroups(reader);
  if (params.items !== undefined) return await handleItems(reader, params);
  if (params.unread_item_ids !== undefined || params.saved_item_ids !== undefined) return handleUnreadSaved(reader);
  if (params.mark) return await handleMark(reader, params);

  // Default: return basic info.
  return Object.assign(baseResponse(), { message: 'Pandora RSS Reader Fever API' });
}

module.exports = { handleFeverRequest, stableId, verifyAuth, parseFormBody };
