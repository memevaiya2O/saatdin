'use strict';
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync } = require('./util');

/**
 * Site registry — data/registry.json
 * In-memory in a single process, atomic file writes.
 */
class Registry {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'registry.json');
    this.sites = {};
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.sites = raw.sites || {};
    } catch (_) {
      this.sites = {};
    }
    return this;
  }

  save() {
    atomicWriteFileSync(this.file, JSON.stringify({ sites: this.sites }, null, 2));
  }

  all() {
    return Object.values(this.sites).sort((a, b) => b.createdAt - a.createdAt);
  }

  get(id) { return this.sites[id] || null; }

  getBySlug(slug) {
    return this.all().find((s) => s.slug === slug) || null;
  }

  getByHost(host) {
    return this.all().find((s) => s.host === host) || null;
  }

  put(site) {
    this.sites[site.id] = site;
    this.save();
    return site;
  }

  update(id, patch) {
    const s = this.sites[id];
    if (!s) return null;
    Object.assign(s, patch);
    this.save();
    return s;
  }

  remove(id) {
    delete this.sites[id];
    this.save();
  }

  usedPorts() {
    return new Set(this.all().map((s) => s.port).filter(Boolean));
  }
}

module.exports = { Registry };
