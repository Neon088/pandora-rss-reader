'use strict';
/*
 * Offline mainland-China IPv4 lookup for proxy routing.
 * Reads the bundled APNIC-derived range table (cn-ip-ranges.json) once and
 * answers "is this IP in mainland China?" by binary search — no network calls,
 * no new dependencies. Used only to decide domestic sources fetch directly.
 */
const fs = require('fs');
const path = require('path');
const net = require('net');

function toUint32(ip) {
  const p = String(ip).split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0);
}

function createCnIpChecker(dataPath) {
  let ranges = [];
  try {
    const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    if (Array.isArray(data.ranges)) ranges = data.ranges.map((r) => [Number(r[0]), Number(r[1])]).filter((r) => Number.isFinite(r[0]) && Number.isFinite(r[1]));
  } catch { /* no table -> never classify as domestic (safe default: keep proxy behaviour) */ }

  function isCnIp(address) {
    const ip = String(address || '').toLowerCase().split('%')[0].replace(/^\[|\]$/g, '');
    if (!net.isIPv4(ip)) return false; // only IPv4 table; IPv6 -> not domestic -> proxy (safe)
    const value = toUint32(ip);
    if (value === null || !ranges.length) return false;
    let lo = 0, hi = ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const [start, end] = ranges[mid];
      if (value < start) hi = mid - 1;
      else if (value > end) lo = mid + 1;
      else return true;
    }
    return false;
  }

  return { isCnIp, get count() { return ranges.length; } };
}

module.exports = { createCnIpChecker };
