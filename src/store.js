'use strict';
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync } = require('./util');

/**
 * Per-site likes & reviews storage: data/reviews/<siteId>.json
 * Open to visitors (no login) — same philosophy as publicEdit.
 */
class ReviewStore {
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'reviews');
  }

  file(siteId) {
    return path.join(this.dir, `${siteId}.json`);
  }

  read(siteId) {
    try {
      const d = JSON.parse(fs.readFileSync(this.file(siteId), 'utf8'));
      return {
        likes: Number(d.likes) || 0,
        visitors: Array.isArray(d.visitors) ? d.visitors : [],
        reviews: Array.isArray(d.reviews) ? d.reviews : [],
      };
    } catch (_) {
      return { likes: 0, visitors: [], reviews: [] };
    }
  }

  write(siteId, data) {
    atomicWriteFileSync(this.file(siteId), JSON.stringify(data, null, 2));
  }

  summary(siteId) {
    const d = this.read(siteId);
    const n = d.reviews.length;
    const avg = n ? Math.round((d.reviews.reduce((s, r) => s + (r.rating || 0), 0) / n) * 10) / 10 : 0;
    return { likes: d.likes, count: n, avg, reviews: d.reviews };
  }

  /** one like per visitor id (browser generates a local id) */
  like(siteId, visitorId) {
    const d = this.read(siteId);
    const vid = String(visitorId || '').slice(0, 64);
    if (vid && d.visitors.includes(vid)) {
      return { likes: d.likes, already: true };
    }
    d.likes += 1;
    if (vid) {
      d.visitors.push(vid);
      if (d.visitors.length > 5000) d.visitors = d.visitors.slice(-5000);
    }
    this.write(siteId, d);
    return { likes: d.likes, already: false };
  }

  addReview(siteId, { name, rating, text, visitorId }) {
    const rn = Number(rating);
    if (!Number.isInteger(rn) || rn < 1 || rn > 5) {
      throw Object.assign(new Error('Rating must be an integer 1-5'), { code: 400 });
    }
    const d = this.read(siteId);
    if (d.reviews.length >= 500) throw new Error('Review limit reached (500)');
    const rev = {
      name: String(name || 'Guest').trim().slice(0, 40) || 'Guest',
      rating: rn,
      text: String(text || '').trim().slice(0, 1000),
      visitorId: String(visitorId || '').slice(0, 64),
      at: Date.now(),
    };
    if (!rev.text) throw new Error('Review text is empty');
    d.reviews.unshift(rev);
    this.write(siteId, d);
    return rev;
  }

  removeReview(siteId, at) {
    const d = this.read(siteId);
    const i = d.reviews.findIndex((r) => r.at === Number(at));
    if (i === -1) return false;
    d.reviews.splice(i, 1);
    this.write(siteId, d);
    return true;
  }
}

module.exports = { ReviewStore };
