// Character mosaic placement. Coverage and the per-account cap are hard.
// Color is a soft preference applied after every account has one seat.
// Identical images, including shared default avatars, are scattered. Color
// match must not pull them into a clump. Protected seats (named, mutual,
// high-score) are not moved or replaced. Same-image adjacency for those
// seats is settled before they lock.
var FanOrbitMosaic = (function () {
  var NONE = { adj: false, near: 0 };

  function prepare(spec) {
    var cap = spec && spec.cap != null ? spec.cap : 2;
    var accounts = (spec && spec.accounts ? spec.accounts : []).slice();
    var seen = new Set();
    accounts = accounts.filter(function (row) {
      if (!row || row.id == null || seen.has(String(row.id))) return false;
      seen.add(String(row.id));
      return true;
    });
    var N = accounts.length;
    if (!Number.isInteger(cap) || cap < 1) return fail('次数上限无效', N, accounts);
    if (!N) return fail('没有可用头像', 0, []);

    var maxCells = spec && spec.maxCells;
    var cols = spec && spec.cols ? spec.cols : 0;
    var rows = spec && spec.rows ? spec.rows : 0;
    var adjusted = false;
    if (!(cols > 0) || !(rows > 0)) {
      cols = Math.max(1, Math.ceil(Math.sqrt(N)));
      rows = Math.max(1, Math.ceil(N / cols));
    }
    while (cols * rows < N) {
      if (maxCells && (cols + 1) * rows > maxCells && cols * (rows + 1) > maxCells) {
        return fail('格子上限小于账号数，不能靠删人凑图', N, accounts, { cols: cols, rows: rows, maxCells: maxCells });
      }
      if (cols <= rows) cols += 1;
      else rows += 1;
      adjusted = true;
    }
    var gridCells = cols * rows;
    if (maxCells && gridCells > maxCells) {
      return fail('格子上限小于账号数，不能靠删人凑图', N, accounts, { cols: cols, rows: rows, maxCells: maxCells });
    }
    return {
      ok: true,
      problems: [],
      cap: cap,
      accounts: accounts,
      N: N,
      cols: cols,
      rows: rows,
      adjusted: adjusted,
      gridCells: gridCells
    };
  }

  // Columns and rows only. The generator uses this so it does not run a
  // full placement just to learn the grid before sampling the target.
  function gridFor(spec) {
    var ready = prepare(spec);
    if (!ready.ok) return ready;
    return {
      ok: true,
      problems: [],
      cols: ready.cols,
      rows: ready.rows,
      adjusted: ready.adjusted,
      cap: ready.cap
    };
  }

  function plan(spec) {
    var ready = prepare(spec);
    if (!ready.ok) return ready;
    var cap = ready.cap;
    var accounts = ready.accounts;
    var N = ready.N;
    var cols = ready.cols;
    var rows = ready.rows;
    var adjusted = ready.adjusted;
    var gridCells = ready.gridCells;

    var cells = [];
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var dx = c + 0.5 - cols / 2;
        var dy = r + 0.5 - rows / 2;
        cells.push({ c: c, r: r, d: dx * dx + dy * dy, id: null, imageKey: null, locked: false, copy: 0 });
      }
    }
    cells.sort(function (a, b) { return a.d - b.d || a.r - b.r || a.c - b.c; });

    var scores = [];
    for (var s = 0; s < accounts.length; s++) {
      var scoreValue = Number(accounts[s].score) || 0;
      if (scoreValue > 0) scores.push(scoreValue);
    }
    scores.sort(function (a, b) { return a - b; });
    var highCut = scores.length ? scores[Math.floor((scores.length - 1) / 2)] : Infinity;

    function isProtected(row) {
      if (row.named || row.must || row.mutual) return true;
      var score = Number(row.score) || 0;
      return score > 0 && score >= highCut;
    }

    var protectedRows = [];
    var openRows = [];
    for (var a = 0; a < accounts.length; a++) {
      (isProtected(accounts[a]) ? protectedRows : openRows).push(accounts[a]);
    }
    protectedRows.sort(function (a, b) { return (Number(b.score) || 0) - (Number(a.score) || 0); });
    openRows.sort(function (a, b) { return (Number(b.score) || 0) - (Number(a.score) || 0) || String(a.id).localeCompare(String(b.id)); });

    var count = new Map();
    var keyUsers = new Map();
    var keyOfRow = new Map();
    var ownSeats = new Map();
    var occ = [];
    var grid = [];
    for (var gr = 0; gr < rows; gr++) {
      occ[gr] = new Array(cols);
      grid[gr] = new Array(cols);
    }

    function imageKeyOf(row) {
      var cached = keyOfRow.get(row);
      if (cached) return cached;
      var key = (row && row.imageKey != null && String(row.imageKey) !== '') ? String(row.imageKey) : ('id:' + String(row.id));
      keyOfRow.set(row, key);
      return key;
    }

    function localMetrics(key, c, r) {
      if (!keyUsers.get(key)) return NONE;
      var adj = false;
      var near = 0;
      for (var dr = -2; dr <= 2; dr++) {
        var rr = r + dr;
        if (rr < 0 || rr >= rows) continue;
        var rowOcc = occ[rr];
        for (var dc = -2; dc <= 2; dc++) {
          if (dr === 0 && dc === 0) continue;
          var cc = c + dc;
          if (cc < 0 || cc >= cols) continue;
          if (rowOcc[cc] !== key) continue;
          near += 1;
          if ((dr === 0 || dc === 0) && (dr + dc === 1 || dr + dc === -1)) adj = true;
        }
      }
      return { adj: adj, near: near };
    }

    function colorDist(row, cell) {
      if (!row.color || !spec.colorAt) return 0;
      var target = spec.colorAt(cell.c, cell.r);
      if (!target) return 0;
      var dr = row.color[0] - target[0];
      var dg = row.color[1] - target[1];
      var db = row.color[2] - target[2];
      return Math.sqrt(dr * dr + dg * dg + db * db);
    }

    function place(cell, row, locked, copy) {
      var key = imageKeyOf(row);
      cell.id = String(row.id);
      cell.imageKey = key;
      cell.locked = !!locked;
      cell.copy = copy;
      count.set(cell.id, (count.get(cell.id) || 0) + 1);
      keyUsers.set(key, (keyUsers.get(key) || 0) + 1);
      var owned = ownSeats.get(cell.id);
      if (!owned) {
        owned = [];
        ownSeats.set(cell.id, owned);
      }
      owned.push({ c: cell.c, r: cell.r });
      occ[cell.r][cell.c] = key;
      grid[cell.r][cell.c] = cell;
    }

    function retargetSeat(id, fromC, fromR, toC, toR) {
      var list = ownSeats.get(id);
      if (!list) return;
      for (var i = 0; i < list.length; i++) {
        if (list[i].c === fromC && list[i].r === fromR) {
          list[i].c = toC;
          list[i].r = toR;
          return;
        }
      }
    }

    // Minimum distance to this account's own seats. Cap is two, so the list stays short.
    function ownSeparation(id, c, r) {
      var list = ownSeats.get(id);
      if (!list || !list.length) return Infinity;
      var best = Infinity;
      for (var i = 0; i < list.length; i++) {
        var dx = list[i].c - c;
        var dy = list[i].r - r;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < best) best = dist;
      }
      return best;
    }

    function degreeAs(c, r, key, oc, orr, okey) {
      var n = 0;
      if (c > 0 && ((c - 1 === oc && r === orr) ? okey : occ[r][c - 1]) === key) n += 1;
      if (c + 1 < cols && ((c + 1 === oc && r === orr) ? okey : occ[r][c + 1]) === key) n += 1;
      if (r > 0 && ((c === oc && r - 1 === orr) ? okey : occ[r - 1][c]) === key) n += 1;
      if (r + 1 < rows && ((c === oc && r + 1 === orr) ? okey : occ[r + 1][c]) === key) n += 1;
      return n;
    }

    function idAt(c, r, oc, orr, oid) {
      if (c < 0 || r < 0 || c >= cols || r >= rows) return null;
      if (c === oc && r === orr) return oid;
      var cell = grid[r][c];
      return cell && cell.id ? cell.id : null;
    }

    function idDegree(c, r, id, oc, orr, oid) {
      var n = 0;
      if (idAt(c - 1, r, oc, orr, oid) === id) n += 1;
      if (idAt(c + 1, r, oc, orr, oid) === id) n += 1;
      if (idAt(c, r - 1, oc, orr, oid) === id) n += 1;
      if (idAt(c, r + 1, oc, orr, oid) === id) n += 1;
      return n;
    }

    function swapCells(a, b) {
      var id = a.id;
      var key = a.imageKey;
      var copy = a.copy;
      retargetSeat(id, a.c, a.r, b.c, b.r);
      retargetSeat(b.id, b.c, b.r, a.c, a.r);
      a.id = b.id;
      a.imageKey = b.imageKey;
      a.copy = b.copy;
      b.id = id;
      b.imageKey = key;
      b.copy = copy;
      occ[a.r][a.c] = a.imageKey;
      occ[b.r][b.c] = b.imageKey;
    }

    // Swap unlocked seats only when same-image edge contacts go down.
    // Small grids search fully. Large grids sample partners so a crowded
    // default avatar cannot stall the generator thread.
    function uncluster() {
      var small = cells.length <= 256;
      var sweeps = small ? 6 : 2;
      var sample = small ? cells.length : 64;
      for (var s = 0; s < sweeps; s++) {
        var moved = false;
        for (var i = 0; i < cells.length; i++) {
          var a = cells[i];
          if (!a.id || a.locked) continue;
          if (degreeAs(a.c, a.r, a.imageKey, -1, -1, null) === 0) continue;
          var start = small ? 0 : (i * 17) % cells.length;
          var checks = 0;
          for (var step = 0; step < cells.length && checks < sample; step++) {
            var b = cells[(start + step) % cells.length];
            if (!b.id || b.locked || b === a || b.imageKey === a.imageKey) continue;
            checks += 1;
            var before = degreeAs(a.c, a.r, a.imageKey, -1, -1, null) + degreeAs(b.c, b.r, b.imageKey, -1, -1, null);
            var after = degreeAs(a.c, a.r, b.imageKey, b.c, b.r, a.imageKey) + degreeAs(b.c, b.r, a.imageKey, a.c, a.r, b.imageKey);
            var idBefore = idDegree(a.c, a.r, a.id, -1, -1, null) + idDegree(b.c, b.r, b.id, -1, -1, null);
            var idAfter = idDegree(a.c, a.r, b.id, b.c, b.r, a.id) + idDegree(b.c, b.r, a.id, a.c, a.r, b.id);
            // Same-image contacts must fall, and this account's own copies must not become newly adjacent.
            if (after < before && idAfter <= idBefore) {
              swapCells(a, b);
              moved = true;
              break;
            }
          }
        }
        if (!moved) break;
      }
    }

    var cursor = 0;
    for (var p = 0; p < protectedRows.length; p++) {
      place(cells[cursor], protectedRows[p], false, 1);
      cursor += 1;
    }
    uncluster();
    for (var lock = 0; lock < cursor; lock++) {
      if (cells[lock].id) cells[lock].locked = true;
    }

    var pool = openRows;
    var poolKey = new Array(pool.length);
    for (var pk = 0; pk < pool.length; pk++) poolKey[pk] = imageKeyOf(pool[pk]);
    for (var n = cursor; n < cells.length && pool.length; n++) {
      var cell = cells[n];
      var best = 0;
      var bestS = -1;
      var bestNear = 0;
      var bestColor = 0;
      var bestScore = 0;
      var have = false;
      var metricCache = null;
      for (var k = 0; k < pool.length; k++) {
        var keyName = poolKey[k];
        var users = keyUsers.get(keyName) || 0;
        var m = NONE;
        if (users) {
          if (!metricCache) metricCache = new Map();
          m = metricCache.get(keyName);
          if (!m) {
            m = localMetrics(keyName, cell.c, cell.r);
            metricCache.set(keyName, m);
          }
        }
        var scattered = m.adj ? 0 : 1;
        var nearScore = -m.near;
        var color = -colorDist(pool[k], cell);
        var score = Number(pool[k].score) || 0;
        if (!have || scattered > bestS || (scattered === bestS && (nearScore > bestNear || (nearScore === bestNear && (color > bestColor || (color === bestColor && score > bestScore)))))) {
          have = true;
          best = k;
          bestS = scattered;
          bestNear = nearScore;
          bestColor = color;
          bestScore = score;
        }
      }
      place(cell, pool[best], false, 1);
      pool.splice(best, 1);
      poolKey.splice(best, 1);
    }

    var empty = [];
    for (var e = 0; e < cells.length; e++) {
      if (!cells[e].id) empty.push(cells[e]);
    }
    var fillCount = Math.min(empty.length, N * (cap - 1));
    for (var f = 0; f < fillCount; f++) {
      var slot = empty[f];
      var choice = null;
      var choiceS = -1;
      var choiceNear = 0;
      var choiceSep = 0;
      var choiceColor = 0;
      var choiceHave = false;
      var fillCache = null;
      for (var q = 0; q < accounts.length; q++) {
        var row = accounts[q];
        var rowId = String(row.id);
        if ((count.get(rowId) || 0) >= cap) continue;
        var fillKey = imageKeyOf(row);
        var fillUsers = keyUsers.get(fillKey) || 0;
        var fm = NONE;
        if (fillUsers) {
          if (!fillCache) fillCache = new Map();
          fm = fillCache.get(fillKey);
          if (!fm) {
            fm = localMetrics(fillKey, slot.c, slot.r);
            fillCache.set(fillKey, fm);
          }
        }
        var fillScattered = fm.adj ? 0 : 1;
        var fillNear = -fm.near;
        var fillSep = ownSeparation(rowId, slot.c, slot.r);
        var fillColor = -colorDist(row, slot);
        if (!choiceHave || fillScattered > choiceS || (fillScattered === choiceS && (fillNear > choiceNear || (fillNear === choiceNear && (fillSep > choiceSep || (fillSep === choiceSep && fillColor > choiceColor)))))) {
          choiceHave = true;
          choice = row;
          choiceS = fillScattered;
          choiceNear = fillNear;
          choiceSep = fillSep;
          choiceColor = fillColor;
        }
      }
      if (!choice) break;
      place(slot, choice, false, (count.get(String(choice.id)) || 0) + 1);
    }

    uncluster();

    function edgeCount(same) {
      var n = 0;
      for (var er = 0; er < rows; er++) {
        for (var ec = 0; ec < cols; ec++) {
          var here = grid[er][ec];
          if (!here || !here.id) continue;
          if (ec + 1 < cols) {
            var right = grid[er][ec + 1];
            if (right && right.id && same(here, right)) n += 1;
          }
          if (er + 1 < rows) {
            var down = grid[er + 1][ec];
            if (down && down.id && same(here, down)) n += 1;
          }
        }
      }
      return n;
    }

    var placedIds = new Map();
    var avatarCells = 0;
    var repeatCells = 0;
    var maxPer = 0;
    for (var ci = 0; ci < cells.length; ci++) {
      var placed = cells[ci];
      if (!placed.id) continue;
      avatarCells += 1;
      if (placed.copy > 1) repeatCells += 1;
      placedIds.set(placed.id, (placedIds.get(placed.id) || 0) + 1);
    }
    placedIds.forEach(function (n) { if (n > maxPer) maxPer = n; });

    var problems = [];
    var unused = [];
    for (var ui = 0; ui < accounts.length; ui++) {
      var used = placedIds.get(String(accounts[ui].id)) || 0;
      if (used < 1) unused.push(String(accounts[ui].id));
      if (used < 1 || used > cap) problems.push(String(accounts[ui].id) + ' 出现 ' + used + ' 次');
    }
    var T = avatarCells;
    var upper = N * cap;
    if (!(N <= T && T <= upper)) problems.push('有效格数 ' + T + ' 不在 ' + N + '..' + upper);
    var namedMissing = [];
    for (var mi = 0; mi < accounts.length; mi++) {
      if ((accounts[mi].named || accounts[mi].must) && (placedIds.get(String(accounts[mi].id)) || 0) < 1) {
        namedMissing.push(String(accounts[mi].id));
      }
    }
    if (namedMissing.length) problems.push('点名或双向候选缺失');

    var lockedOk = true;
    for (var li = 0; li < cells.length; li++) {
      if (!cells[li].locked || !cells[li].id) continue;
      var owner = null;
      for (var oi = 0; oi < accounts.length; oi++) {
        if (String(accounts[oi].id) === cells[li].id) owner = accounts[oi];
      }
      if (!owner || !isProtected(owner)) lockedOk = false;
    }
    if (!lockedOk) problems.push('保护格被换成了非保护账号');

    return {
      ok: problems.length === 0,
      problems: problems,
      cols: cols,
      rows: rows,
      adjusted: adjusted,
      cap: cap,
      cells: cells,
      stats: {
        gridCells: gridCells,
        avatarCells: avatarCells,
        blankCells: gridCells - avatarCells,
        uniqueAccounts: N,
        repeatCells: repeatCells,
        repeatRatio: avatarCells ? repeatCells / avatarCells : 0,
        maxPerAccount: maxPer,
        unusedAccounts: unused.length,
        duplicateAdjacency: edgeCount(function (a, b) { return a.id === b.id; }),
        sameImageAdjacency: edgeCount(function (a, b) { return a.imageKey && a.imageKey === b.imageKey; }),
        namedMissing: namedMissing
      }
    };
  }

  function fail(reason, N, accounts, extra) {
    return {
      ok: false,
      problems: [reason],
      cols: extra ? extra.cols : 0,
      rows: extra ? extra.rows : 0,
      adjusted: false,
      cap: 0,
      cells: [],
      stats: {
        gridCells: 0,
        avatarCells: 0,
        blankCells: 0,
        uniqueAccounts: N,
        repeatCells: 0,
        repeatRatio: 0,
        maxPerAccount: 0,
        unusedAccounts: accounts.length,
        duplicateAdjacency: 0,
        sameImageAdjacency: 0,
        namedMissing: accounts.filter(function (row) { return row && (row.named || row.must); }).map(function (row) { return String(row.id); })
      }
    };
  }

  return { plan: plan, gridFor: gridFor };
})();
