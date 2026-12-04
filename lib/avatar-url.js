// Official avatar URLs only. Hostname must match exactly: a suffix such as
// evilpbs.twimg.com is not Twitter. HD variants apply to profile images on
// pbs.twimg.com. Default avatars on abs.twimg.com stay on that host.
var FanOrbitAvatarUrl = (function () {
  var PROFILE_HOST = 'pbs.twimg.com';
  var DEFAULT_HOST = 'abs.twimg.com';

  function hostnameOf(url) {
    try {
      return new URL(url).hostname.toLowerCase();
    } catch (e) {
      return '';
    }
  }

  function isProfileHost(url) {
    return hostnameOf(url) === PROFILE_HOST;
  }

  function isDefaultHost(url) {
    return hostnameOf(url) === DEFAULT_HOST;
  }

  function isOfficialAvatarUrl(url) {
    return isProfileHost(url) || isDefaultHost(url);
  }

  function hdVariant(url) {
    if (!isProfileHost(url)) return null;
    var u;
    try {
      u = new URL(url);
    } catch (e) {
      return null;
    }
    if (u.pathname.indexOf('/profile_images/') === -1) return null;
    var next = u.pathname
      .replace(/_normal(\.[a-z]+)$/i, '_400x400$1')
      .replace(/_mini(\.[a-z]+)$/i, '_400x400$1')
      .replace(/_bigger(\.[a-z]+)$/i, '_400x400$1')
      .replace(/_reasonably_small(\.[a-z]+)$/i, '_400x400$1')
      .replace(/_200x200(\.[a-z]+)$/i, '_400x400$1');
    if (next === u.pathname) return null;
    u.pathname = next;
    return u.toString();
  }

  // URLs to try, HD first. The caller must discard a candidate that does
  // not return a decodable image and continue down the list.
  function fetchPlan(url) {
    if (!isOfficialAvatarUrl(url)) {
      return { ok: false, reason: '不是官方头像主机', try: [] };
    }
    var hd = hdVariant(url);
    return { ok: true, reason: '', try: hd ? [hd, url] : [url] };
  }

  // Full decoded size. A fixed thumbnail would drop detail and collide
  // different avatars. Average color is not a substitute either.
  function contentSampleSize(width, height) {
    var w = width | 0;
    var h = height | 0;
    if (w < 1 || h < 1) return null;
    return { width: w, height: h };
  }

  // Clear first. A reused canvas composites transparent pixels over the
  // previous avatar when the size does not change.
  function paintContentSample(ctx, source, width, height) {
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
  }

  function mixDimension(hash, value) {
    var n = value | 0;
    hash ^= n & 255;
    hash = Math.imul(hash, 16777619);
    hash ^= (n >>> 8) & 255;
    hash = Math.imul(hash, 16777619);
    hash ^= (n >>> 16) & 255;
    return Math.imul(hash, 16777619);
  }

  function contentKey(pixels, width, height) {
    if (!pixels || !pixels.length) return '';
    var h1 = 2166136261;
    var h2 = 2166136261 ^ pixels.length;
    if (width != null && height != null) {
      h1 = mixDimension(h1, width);
      h2 = mixDimension(h2, height);
    }
    for (var i = 0; i < pixels.length; i++) {
      var b = pixels[i] & 255;
      h1 ^= b;
      h1 = Math.imul(h1, 16777619);
      h2 ^= b + i;
      h2 = Math.imul(h2, 16777619);
    }
    return 'px:' + (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }

  // Run visit across items, but give the browser a turn at least every
  // budgetMs so a full-pixel fingerprint pass can paint and take input.
  // visit itself stays synchronous and must not keep pixel buffers.
  function mapInTimeSlices(items, visit, options) {
    var opts = options || {};
    var budget = opts.budgetMs > 0 ? opts.budgetMs : 16;
    var now = opts.now || function () { return Date.now(); };
    var pause = opts.pause || function () {
      return new Promise(function (resolve) { setTimeout(resolve, 0); });
    };
    var list = items || [];
    return new Promise(function (resolve, reject) {
      var out = new Array(list.length);
      var last = now();
      var i = 0;
      function step() {
        try {
          while (i < list.length) {
            out[i] = visit(list[i], i);
            i += 1;
            if (i < list.length && now() - last >= budget) {
              if (opts.onSlice) opts.onSlice(i, list.length);
              last = now();
              Promise.resolve(pause()).then(step, reject);
              return;
            }
          }
          resolve(out);
        } catch (err) {
          reject(err);
        }
      }
      step();
    });
  }

  function imageKey(url) {
    try {
      var u = new URL(url);
      u.pathname = u.pathname.replace(
        /_(normal|mini|bigger|reasonably_small|200x200|400x400)(\.[a-z]+)$/i,
        '$2'
      );
      return u.hostname.toLowerCase() + u.pathname;
    } catch (e) {
      return String(url || '');
    }
  }

  return {
    PROFILE_HOST: PROFILE_HOST,
    DEFAULT_HOST: DEFAULT_HOST,
    hostnameOf: hostnameOf,
    isOfficialAvatarUrl: isOfficialAvatarUrl,
    hdVariant: hdVariant,
    fetchPlan: fetchPlan,
    imageKey: imageKey,
    contentSampleSize: contentSampleSize,
    paintContentSample: paintContentSample,
    contentKey: contentKey,
    mapInTimeSlices: mapInTimeSlices
  };
})();
