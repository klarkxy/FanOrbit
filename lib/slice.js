// Adaptive vertical slices. A requested count is a wish, not a platform
// maximum and not the extension's old odd-only 19-strip planCuts cap.
// Cuts that would pass through an avatar or the center are not used.
var FanOrbitSlice = (function () {
  function normalizeRequested(value) {
    var n = parseInt(value, 10);
    if (!isFinite(n) || n <= 1) return 1;
    return n;
  }

  function names(count) {
    var width = String(Math.max(1, count)).length;
    var out = [];
    for (var i = 1; i <= count; i++) {
      out.push(String(i).padStart(width, '0') + '.jpg');
    }
    return out;
  }

  function blocksOf(obstacles, center) {
    var blocks = [];
    (obstacles || []).forEach(function (rect) {
      if (!rect || !(rect.w > 0)) return;
      blocks.push([rect.x, rect.x + rect.w]);
    });
    if (center && center.w > 0) blocks.push([center.x, center.x + center.w]);
    blocks.sort(function (a, b) { return a[0] - b[0]; });
    var merged = [];
    blocks.forEach(function (block) {
      // Ranges that only touch at an edge stay separate so the shared
      // boundary can be a cut. Overlapping ranges still merge.
      if (!merged.length || block[0] >= merged[merged.length - 1][1]) merged.push(block.slice());
      else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], block[1]);
    });
    return merged;
  }

  function cutsInside(cuts, blocks) {
    for (var i = 0; i < cuts.length; i++) {
      var cut = cuts[i];
      for (var b = 0; b < blocks.length; b++) {
        if (blocks[b][0] < cut && cut < blocks[b][1]) return true;
      }
    }
    return false;
  }

  function plan(spec) {
    var width = spec.width;
    var height = spec.height;
    var requested = normalizeRequested(spec.requested);
    var minStrip = spec.minStrip > 0 ? spec.minStrip : 1;
    var blocks = blocksOf(spec.obstacles, spec.center);
    if (!(width > 1) || !(height > 0)) {
      return { cuts: [], parts: 1, strips: [], names: names(1), reduced: false, note: '画面尺寸无效' };
    }
    if (requested === 1) return finish(width, height, [], 1, false, '');

    function attempt(parts) {
      var cuts = [];
      for (var i = 1; i < parts; i++) {
        var ideal = width * i / parts;
        var cut = snap(ideal, cuts, blocks, width);
        if (cut == null) return null;
        cuts.push(cut);
      }
      cuts.sort(function (a, b) { return a - b; });
      for (var c = 1; c < cuts.length; c++) {
        if (cuts[c] <= cuts[c - 1]) return null;
      }
      if (cutsInside(cuts, blocks)) return null;
      var bounds = [0].concat(cuts, [width]);
      for (var w = 0; w < bounds.length - 1; w++) {
        if (bounds[w + 1] - bounds[w] < minStrip) return null;
      }
      if (spec.center && spec.center.w > 0) {
        var held = false;
        for (var s = 0; s < bounds.length - 1; s++) {
          if (bounds[s] <= spec.center.x && spec.center.x + spec.center.w <= bounds[s + 1]) held = true;
        }
        if (!held) return null;
      }
      return cuts;
    }

    var parts = requested;
    var cuts = null;
    while (parts >= 1) {
      cuts = parts === 1 ? [] : attempt(parts);
      if (cuts) break;
      parts -= 1;
    }
    if (!cuts) cuts = [];
    var note = cuts.length + 1 === requested ? '' : '请求 ' + requested + ' 条，按头像和中心之间的空隙排到 ' + (cuts.length + 1) + ' 条';
    return finish(width, height, cuts, cuts.length + 1, cuts.length + 1 !== requested, note);
  }

  function snap(ideal, used, blocks, width) {
    var best = null;
    var bestDist = Infinity;
    var cursor = 0;
    var ranges = blocks.concat([[width, width]]);
    for (var i = 0; i < ranges.length; i++) {
      var start = Math.ceil(cursor);
      var end = Math.floor(ranges[i][0]);
      for (var x = start; x <= end; x++) {
        if (x <= 0 || x >= width || used.indexOf(x) !== -1) continue;
        var dist = Math.abs(x - ideal);
        if (dist < bestDist) {
          bestDist = dist;
          best = x;
        }
      }
      cursor = ranges[i][1];
    }
    return best;
  }

  function finish(width, height, cuts, parts, reduced, note) {
    var bounds = [0].concat(cuts, [width]);
    var strips = [];
    for (var i = 0; i < bounds.length - 1; i++) {
      strips.push({
        index: i,
        x: bounds[i],
        y: 0,
        w: bounds[i + 1] - bounds[i],
        h: height
      });
    }
    return {
      cuts: cuts,
      parts: parts,
      strips: strips,
      names: names(parts),
      reduced: reduced,
      note: note
    };
  }

  // Orbit corridors: drop slots near these lines before drawing. Any
  // requested count is allowed. The result can be even, and it is not
  // capped at 19. The center block stays inside one strip.
  function planCorridor(W, cx, selfExtentHalf, margin, avatarSize, requested) {
    var want = normalizeRequested(requested);
    if (want <= 1) return { cuts: [], parts: 1, reduced: false, note: '' };
    var L = Math.round(cx - selfExtentHalf - margin - 1);
    var R = Math.round(cx + selfExtentHalf + margin + 1);
    var center = { x: L, w: Math.max(1, R - L) };
    var minSide = Math.max(8, Math.round(avatarSize + margin * 2));
    var obstacles = [];
    if (L > minSide) obstacles.push({ x: 0, w: 0 });
    var planned = plan({
      width: W,
      height: 1,
      requested: want,
      obstacles: [],
      center: center,
      minStrip: minSide
    });
    // Reject a plan whose side strips cannot hold one avatar when the
    // canvas is wide enough to do better by asking for fewer strips.
    function sidesOk(result) {
      if (result.parts <= 1) return true;
      return result.strips.every(function (strip) {
        var holdsCenter = strip.x <= center.x && center.x + center.w <= strip.x + strip.w;
        return holdsCenter || strip.w >= minSide;
      });
    }
    var parts = want;
    var result = planned;
    while (result.parts > 1 && !sidesOk(result)) {
      parts -= 1;
      result = plan({ width: W, height: 1, requested: parts, obstacles: obstacles, center: center, minStrip: minSide });
    }
    if (!sidesOk(result)) {
      return { cuts: [], parts: 1, reduced: true, note: '当前宽度排不开所请求的条数' };
    }
    var note = result.parts === want ? '' : '请求 ' + want + ' 条，按中心块和头像列宽排到 ' + result.parts + ' 条';
    return { cuts: result.cuts, parts: result.parts, reduced: result.parts !== want, note: note || result.note };
  }

  function audit(width, strips, obstacles, center, height) {
    var problems = [];
    if (!strips.length) problems.push('没有切片');
    var horizontal = strips.length > 1 && strips.every(function (strip) { return strip.x === 0; }) && strips.some(function (strip) { return strip.y > 0; });
    var cover = 0;
    for (var i = 0; i < strips.length; i++) {
      var strip = strips[i];
      if (!(strip.w >= 1) || !(strip.h >= 1)) problems.push('切片尺寸无效');
      if (!horizontal && i > 0 && strip.x !== strips[i - 1].x + strips[i - 1].w) problems.push('切片没有接上');
      if (horizontal && i > 0 && strip.y !== strips[i - 1].y + strips[i - 1].h) problems.push('切片没有接上');
      cover += horizontal ? strip.h : strip.w;
    }
    if (!horizontal && strips.length && (strips[0].x !== 0 || cover !== width)) problems.push('切片没有覆盖整幅宽度');
    if (horizontal) {
      var fullH = height > 0 ? height : cover;
      if (strips[0].y !== 0 || cover !== fullH || strips.some(function (strip) { return strip.w !== width; })) {
        problems.push('切片没有覆盖整幅高度');
      }
    }
    var cuts = [];
    for (var c = 1; c < strips.length; c++) cuts.push(horizontal ? strips[c].y : strips[c].x);
    (obstacles || []).forEach(function (rect) {
      cuts.forEach(function (cut) {
        if (!horizontal && rect.w > 0 && rect.x < cut && cut < rect.x + rect.w) problems.push('切线穿过头像');
        if (horizontal && rect.h > 0 && rect.y < cut && cut < rect.y + rect.h) problems.push('切线穿过头像');
      });
    });
    if (!horizontal && center && center.w > 0) {
      var held = strips.some(function (strip) {
        return strip.x <= center.x && center.x + center.w <= strip.x + strip.w;
      });
      if (!held) problems.push('中心没有完整落在一条里');
    }
    if (horizontal && center && center.h > 0) {
      var heldY = strips.some(function (strip) {
        return strip.y <= center.y && center.y + center.h <= strip.y + strip.h;
      });
      if (!heldY) problems.push('中心没有完整落在一条里');
    }
    return { ok: problems.length === 0, problems: problems };
  }

  function deliveryLines(info, plan, audit) {
    info = info || {};
    plan = plan || { parts: 1, note: '' };
    var output = info.output;
    var flat = output === 'mosaic' || output === 'grid';
    var shape = output === 'mosaic' ? '角色马赛克'
      : output === 'grid' ? '普通头像墙'
      : output === 'square' ? '方形环'
      : '圆形同心环';
    var stats = flat ? (info.note || '') : '';
    var sliceExtra = plan.note || '';
    if (flat && sliceExtra === stats) sliceExtra = '';
    var dir = plan.axis === 'y' ? '横切 ' : '竖裁 ';
    var sliceLine = plan.parts > 1
      ? dir + plan.parts + ' 条' + (sliceExtra ? '。' + sliceExtra : '')
      : (sliceExtra || '不分图');
    var lines = [((info.ordered && info.ordered.length) || 0) + ' 位已绘制', shape];
    if (!flat) {
      lines.push(info.colorSort ? '颜色排序（彩虹环）' : ('互动排序 ' + (info.scored || 0) + ' 位'));
      lines.push('中心 ' + info.selfScale + ' 倍');
    }
    lines.push(sliceLine);
    if (stats) lines.push(stats);
    if (audit && audit.ok === false) lines.push('切图校验失败：' + (audit.problems || []).join('；'));
    else lines.push('切线没有穿过头像或中心');
    return lines;
  }

  // Pick a strip count inside an inclusive range that divides the cell
  // count exactly. Ties go to the count nearer the middle of the range,
  // then to the smaller count so each strip stays wider. A 72-cell side
  // and a 10–15 request resolves to 12.
  function chooseDividingCount(cellCount, minCount, maxCount) {
    var cells = parseInt(cellCount, 10);
    var lo = parseInt(minCount, 10);
    var hi = parseInt(maxCount, 10);
    if (!isFinite(cells) || cells < 1) return { count: null, reason: '格数无效' };
    if (!isFinite(lo) || !isFinite(hi)) return { count: null, reason: '条数范围无效' };
    if (lo > hi) {
      var swap = lo;
      lo = hi;
      hi = swap;
    }
    if (hi < 1) return { count: null, reason: '条数范围无效' };
    // Distance is measured from the requested range, not from the counts
    // that can actually divide the grid. Clamping the loop must not move it.
    var mid = (lo + hi) / 2;
    if (lo < 1) lo = 1;
    if (hi > cells) hi = cells;
    if (lo > hi) return { count: null, reason: '条数范围无效' };
    var best = null;
    var bestDist = Infinity;
    for (var n = lo; n <= hi; n++) {
      if (cells % n !== 0) continue;
      var dist = Math.abs(n - mid);
      if (best == null || dist < bestDist || (dist === bestDist && n < best)) {
        best = n;
        bestDist = dist;
      }
    }
    if (best == null) {
      return { count: null, reason: '范围 ' + lo + '–' + hi + ' 内没有能整除 ' + cells + ' 格的条数' };
    }
    return { count: best, reason: best + ' 条整除 ' + cells + ' 格' };
  }

  // Even grid slices for a finished photomosaic or wall. This is bot
  // post-processing: it is not layout.planCuts, and it will not cut a cell
  // to force a count the grid does not divide.
  function planEvenGrid(spec) {
    spec = spec || {};
    var cells = parseInt(spec.cells, 10);
    var cellSize = Number(spec.cellSize);
    if (!isFinite(cellSize) || cellSize <= 0) cellSize = 1;
    var cross = Number(spec.cross);
    if (!isFinite(cross) || cross <= 0) cross = cellSize;
    var axis = spec.axis === 'y' ? 'y' : 'x';
    var chosen;
    if (spec.minCount != null && spec.maxCount != null) {
      chosen = chooseDividingCount(cells, spec.minCount, spec.maxCount);
    } else {
      var count = parseInt(spec.count, 10);
      if (!isFinite(cells) || cells < 1) chosen = { count: null, reason: '格数无效' };
      else if (!isFinite(count) || count < 1) chosen = { count: null, reason: '条数无效' };
      else if (cells % count !== 0) chosen = { count: null, reason: count + ' 条不能整除 ' + cells + ' 格' };
      else chosen = { count: count, reason: count + ' 条整除 ' + cells + ' 格' };
    }
    var spanCells = isFinite(cells) && cells > 0 ? cells : 1;
    var span = spanCells * cellSize;
    var fullW = axis === 'x' ? span : cross;
    var fullH = axis === 'y' ? span : cross;
    if (!chosen.count) {
      return {
        ok: false,
        kind: 'bot-postprocess',
        cuts: [],
        cellCuts: [],
        parts: 1,
        strips: [{ index: 0, x: 0, y: 0, w: fullW, h: fullH }],
        names: names(1),
        reduced: true,
        axis: axis,
        note: chosen.reason + '。未切开格子，不是 planCuts'
      };
    }
    var perCells = cells / chosen.count;
    var per = perCells * cellSize;
    var cuts = [];
    var cellCuts = [];
    for (var i = 1; i < chosen.count; i++) {
      cellCuts.push(i * perCells);
      cuts.push(i * per);
    }
    var strips = [];
    for (var s = 0; s < chosen.count; s++) {
      if (axis === 'x') strips.push({ index: s, x: s * per, y: 0, w: per, h: cross });
      else strips.push({ index: s, x: 0, y: s * per, w: cross, h: per });
    }
    return {
      ok: true,
      kind: 'bot-postprocess',
      cuts: cuts,
      cellCuts: cellCuts,
      parts: chosen.count,
      strips: strips,
      names: names(chosen.count),
      reduced: false,
      axis: axis,
      note: chosen.reason + '。沿整格边界后切，不是 planCuts'
    };
  }

  return {
    normalizeRequested: normalizeRequested,
    names: names,
    plan: plan,
    planCorridor: planCorridor,
    planEvenGrid: planEvenGrid,
    chooseDividingCount: chooseDividingCount,
    audit: audit,
    deliveryLines: deliveryLines
  };
})();
