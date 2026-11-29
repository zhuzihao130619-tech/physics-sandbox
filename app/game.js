/* Wreck Yard — a Matter.js physics sandbox. Original code, no network use.
 * All layout positions are fixed constants, so the opening scene is identical
 * on every load. */
(function () {
  'use strict';

  var Engine = Matter.Engine,
      Render = Matter.Render,
      Runner = Matter.Runner,
      Bodies = Matter.Bodies,
      Body = Matter.Body,
      Composite = Matter.Composite,
      Constraint = Matter.Constraint,
      Mouse = Matter.Mouse,
      MouseConstraint = Matter.MouseConstraint,
      Query = Matter.Query,
      Events = Matter.Events,
      Vector = Matter.Vector;

  var W = 1280, H = 800;
  var FLOOR_Y = 760;
  var KNOCK_DIST = 60;          // px a tracked block must move to count as knocked
  var EXPLODE_RADIUS = 280;
  var EXPLODE_POWER = 0.09;

  var COLORS = {
    box: '#f5a623',
    ball: '#4da3ff',
    plank: '#b07a3f',
    wheel: '#8a94a6',
    tower: '#e5534b',
    bridge: '#c98a4b',
    wrecking: '#2f333a',
    ground: '#3a4150',
    support: '#5a6270'
  };

  var canvas = document.getElementById('world');
  var engine = Engine.create();
  engine.gravity.y = 1;
  engine.gravity.x = 0;

  var render = Render.create({
    canvas: canvas,
    engine: engine,
    options: {
      width: W,
      height: H,
      wireframes: false,
      background: '#20262e',
      pixelRatio: 1,
      showAngleIndicator: false
    }
  });

  var mouse = Mouse.create(canvas);
  // NOTE: MouseConstraint.create takes (engine, options) — engine first.
  var mouseConstraint = MouseConstraint.create(engine, {
    mouse: mouse,
    constraint: { stiffness: 0.2, render: { visible: false } }
  });
  // Note: Matter.Mouse already maps CSS pixels to the canvas's internal
  // 1280x800 space (it divides by clientWidth / canvas width), so no extra
  // mouse scaling is needed even though the canvas is CSS-scaled.

  var runner = Runner.create();
  Runner.run(runner, engine);
  Render.run(render);

  // ---------------------------------------------------------------- state
  var state = {
    tool: 'select',       // select | box | ball | plank | wheel | explode | delete
    paused: false,
    gravityMag: 1,
    gravityDir: 'down',   // down | up | left | right
    prevGravityMag: 1,
    selected: null,
    score: 0,
    knocked: 0
  };

  var tracked = [];       // { body, startX, startY, knocked }
  var particles = [];     // explosion debris, drawn in afterRender
  var flashes = [];       // explosion flash rings
  var wreckingBall = null;
  var craneAnchor = { x: 640, y: 70 };
  var spawnedBodies = []; // bodies the player added (for Clear)
  var lastKnockCheck = 0;

  // ---------------------------------------------------------------- helpers
  function $(id) { return document.getElementById(id); }

  function canvasPoint(e) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (W / rect.width),
      y: (e.clientY - rect.top) * (H / rect.height)
    };
  }

  function addTracked(body) {
    tracked.push({ body: body, startX: body.position.x, startY: body.position.y, knocked: false });
  }

  function spawnBody(type, x, y) {
    var body = null;
    if (type === 'box') {
      body = Bodies.rectangle(x, y, 52, 52, { render: { fillStyle: COLORS.box } });
    } else if (type === 'ball') {
      body = Bodies.circle(x, y, 28, { restitution: 0.55, render: { fillStyle: COLORS.ball } });
    } else if (type === 'plank') {
      body = Bodies.rectangle(x, y, 130, 16, { render: { fillStyle: COLORS.plank } });
    } else if (type === 'wheel') {
      body = Bodies.circle(x, y, 32, {
        friction: 0.9, frictionStatic: 1.0, restitution: 0.15,
        render: { fillStyle: COLORS.wheel }
      });
    }
    if (!body) return null;
    body.label = 'spawned-' + type;
    Composite.add(engine.world, body);
    spawnedBodies.push(body);
    return body;
  }

  // ---------------------------------------------------------------- scene
  function buildScene() {
    // Static shell: floor, walls, ceiling.
    var ground = Bodies.rectangle(W / 2, FLOOR_Y + 20, W + 40, 40, {
      isStatic: true, label: 'ground', render: { fillStyle: COLORS.ground }
    });
    var leftWall = Bodies.rectangle(-20, H / 2, 40, H * 2, {
      isStatic: true, label: 'wall', render: { fillStyle: COLORS.ground }
    });
    var rightWall = Bodies.rectangle(W + 20, H / 2, 40, H * 2, {
      isStatic: true, label: 'wall', render: { fillStyle: COLORS.ground }
    });
    var ceiling = Bodies.rectangle(W / 2, -20, W + 40, 40, {
      isStatic: true, label: 'ceiling', render: { fillStyle: COLORS.ground }
    });
    Composite.add(engine.world, [ground, leftWall, rightWall, ceiling]);

    // Crane arm across the top.
    var crane = Bodies.rectangle(W / 2, 44, 900, 22, {
      isStatic: true, label: 'crane', render: { fillStyle: COLORS.support }
    });
    var cranePost = Bodies.rectangle(190, 150, 22, 220, {
      isStatic: true, label: 'crane', render: { fillStyle: COLORS.support }
    });
    Composite.add(engine.world, [crane, cranePost]);

    // Tower of stacked boxes (left-center), fixed pyramid layout.
    var towerX = 470, box = 54, gap = 2;
    var rows = [4, 3, 3, 2, 1];
    rows.forEach(function (count, r) {
      var y = FLOOR_Y - box / 2 - r * (box + gap);
      var rowW = count * (box + gap) - gap;
      for (var i = 0; i < count; i++) {
        var x = towerX - rowW / 2 + box / 2 + i * (box + gap);
        var b = Bodies.rectangle(x, y, box, box, {
          render: { fillStyle: COLORS.tower }
        });
        b.label = 'tower-block';
        Composite.add(engine.world, b);
        addTracked(b);
      }
    });

    // Bridge: two supports + planks spanning the gap (right side).
    var sup1 = Bodies.rectangle(880, FLOOR_Y - 55, 36, 110, {
      isStatic: true, label: 'support', render: { fillStyle: COLORS.support }
    });
    var sup2 = Bodies.rectangle(1150, FLOOR_Y - 55, 36, 110, {
      isStatic: true, label: 'support', render: { fillStyle: COLORS.support }
    });
    Composite.add(engine.world, [sup1, sup2]);
    var bridgeY = FLOOR_Y - 118;
    // One long deck plank spanning both supports, with four short cross
    // planks laid on top of it — a segmented plank bridge with no overlaps
    // or constraints, so it sits perfectly still until something hits it.
    var deck = Bodies.rectangle(1015, bridgeY, 280, 14, {
      render: { fillStyle: COLORS.bridge }
    });
    deck.label = 'bridge-plank';
    Composite.add(engine.world, deck);
    addTracked(deck);
    [915, 980, 1045, 1110].forEach(function (x) {
      var p = Bodies.rectangle(x, bridgeY - 13, 60, 12, {
        render: { fillStyle: COLORS.bridge }
      });
      p.label = 'bridge-plank';
      Composite.add(engine.world, p);
      addTracked(p);
    });

    // Wrecking ball on a rope from the crane, hanging over the tower.
    wreckingBall = Bodies.circle(640, 330, 42, {
      density: 0.02, frictionAir: 0.008,
      render: { fillStyle: COLORS.wrecking }
    });
    wreckingBall.label = 'wrecking-ball';
    Composite.add(engine.world, wreckingBall);
    Composite.add(engine.world, Constraint.create({
      pointA: { x: craneAnchor.x, y: craneAnchor.y },
      bodyB: wreckingBall,
      length: 260, stiffness: 1, damping: 0.01,
      render: { visible: false }
    }));

    updateKnocked(true);
  }

  function clearWorld() {
    Composite.clear(engine.world, false, true);
    tracked = [];
    spawnedBodies = [];
    particles = [];
    flashes = [];
    wreckingBall = null;
    state.selected = null;
    state.score = 0;
    state.knocked = 0;
  }

  function resetScene() {
    clearWorld();
    buildScene();
    setStatus('Scene rebuilt — drag the wrecking ball and smash the tower.');
  }

  function clearSpawned() {
    var removed = 0;
    spawnedBodies.slice().forEach(function (b) {
      Composite.remove(engine.world, b);
      removed++;
    });
    spawnedBodies = [];
    if (state.selected && spawnedBodies.indexOf(state.selected) === -1 &&
        Composite.get(engine.world, state.selected.id, 'body') === null) {
      state.selected = null;
    }
    // Re-count in case the selected body was among the removed ones.
    if (state.selected && !Composite.allBodies(engine.world).includes(state.selected)) {
      state.selected = null;
    }
    setStatus('Removed ' + removed + ' spawned ' + (removed === 1 ? 'body' : 'bodies') + '.');
  }

  // ---------------------------------------------------------------- knockdown
  function updateKnocked(force) {
    var now = Date.now();
    if (!force && now - lastKnockCheck < 400) return;
    lastKnockCheck = now;
    var knocked = 0;
    tracked.forEach(function (t) {
      if (t.knocked) { knocked++; return; }
      var dx = t.body.position.x - t.startX;
      var dy = t.body.position.y - t.startY;
      if (Math.sqrt(dx * dx + dy * dy) > KNOCK_DIST || Math.abs(t.body.angle) > 0.6) {
        t.knocked = true;
        knocked++;
      }
    });
    state.knocked = knocked;
    state.score = knocked * 10;
  }

  // ---------------------------------------------------------------- explosion
  function explode(x, y) {
    flashes.push({ x: x, y: y, r: 10, maxR: EXPLODE_RADIUS, life: 1 });
    for (var i = 0; i < 26; i++) {
      var a = (i / 26) * Math.PI * 2 + Math.random() * 0.3;
      var sp = 4 + Math.random() * 10;
      particles.push({
        x: x, y: y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 1, size: 3 + Math.random() * 5,
        color: ['#ffcf5c', '#ff8a3d', '#e5534b', '#ffffff'][i % 4]
      });
    }
    var bodies = Composite.allBodies(engine.world);
    bodies.forEach(function (b) {
      if (b.isStatic) return;
      var d = Vector.magnitude(Vector.sub(b.position, { x: x, y: y }));
      if (d < EXPLODE_RADIUS && d > 1) {
        var dir = Vector.normalise(Vector.sub(b.position, { x: x, y: y }));
        var force = EXPLODE_POWER * (1 - d / EXPLODE_RADIUS) * b.mass;
        Body.applyForce(b, b.position, { x: dir.x * force, y: dir.y * force - force * 0.25 });
      }
    });
    updateKnocked(true);
  }

  // ---------------------------------------------------------------- selection
  function bodyAt(point) {
    var found = Query.point(Composite.allBodies(engine.world), point);
    for (var i = 0; i < found.length; i++) {
      if (!found[i].isStatic) return found[i];
    }
    return null;
  }

  function selectBody(body) {
    state.selected = body;
    if (body) setStatus('Selected a ' + (body.label || 'body') + ' — press Delete to remove it.');
  }

  function deleteBody(body) {
    if (!body || body.isStatic) return false;
    if (body === wreckingBall) {
      // Removing the wrecking ball also drops its rope.
      Composite.allConstraints(engine.world).forEach(function (c) {
        if (c.bodyB === body) Composite.remove(engine.world, c);
      });
      wreckingBall = null;
    }
    Composite.remove(engine.world, body);
    var i = spawnedBodies.indexOf(body);
    if (i !== -1) spawnedBodies.splice(i, 1);
    if (state.selected === body) state.selected = null;
    return true;
  }

  // ---------------------------------------------------------------- gravity
  function applyGravity() {
    var mag = state.gravityMag;
    var x = 0, y = 0;
    if (state.gravityDir === 'down') y = mag;
    else if (state.gravityDir === 'up') y = -mag;
    else if (state.gravityDir === 'left') x = -mag;
    else if (state.gravityDir === 'right') x = mag;
    engine.gravity.x = x;
    engine.gravity.y = y;
    var arrow = { down: '\u2193', up: '\u2191', left: '\u2190', right: '\u2192' }[state.gravityDir];
    $('statGravity').textContent = mag.toFixed(1) + ' ' + arrow;
    $('gravityValue').textContent = mag.toFixed(1);
    $('gravitySlider').value = String(mag);
    document.querySelectorAll('.dir-btn').forEach(function (b) { b.classList.remove('active'); });
    var dirBtn = { down: 'gravDown', up: 'gravUp', left: 'gravLeft', right: 'gravRight' }[state.gravityDir];
    if (mag > 0 && dirBtn) $(dirBtn).classList.add('active');
    $('gravZero').classList.toggle('active', mag === 0);
  }

  function setGravity(mag, dir) {
    if (typeof mag === 'number') {
      state.gravityMag = Math.max(0, Math.min(2, mag));
      if (state.gravityMag > 0) state.prevGravityMag = state.gravityMag;
    }
    if (dir) state.gravityDir = dir;
    applyGravity();
  }

  // ---------------------------------------------------------------- tools / UI
  var TOOL_LABELS = {
    select: 'Select tool: drag bodies with the mouse',
    box: 'Box tool: click the yard to place a box',
    ball: 'Ball tool: click the yard to place a ball',
    plank: 'Plank tool: click the yard to place a plank',
    wheel: 'Wheel tool: click the yard to place a wheel',
    explode: 'Bomb tool: click the yard to detonate',
    delete: 'Delete tool: click a body to remove it'
  };

  function setStatus(msg) { $('stageStatus').textContent = msg; }

  function syncMouseConstraint() {
    // MouseConstraint is a composite; check membership via its constraint.
    var present = engine.world.constraints.indexOf(mouseConstraint.constraint) !== -1;
    if (state.tool === 'select' && !present) {
      Composite.add(engine.world, mouseConstraint);
    } else if (state.tool !== 'select' && present) {
      Composite.remove(engine.world, mouseConstraint);
    }
  }

  function setTool(tool) {
    state.tool = tool;
    document.querySelectorAll('[data-tool]').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tool') === tool);
    });
    syncMouseConstraint();
    setStatus(TOOL_LABELS[tool] || TOOL_LABELS.select);
    if (tool !== 'select') state.selected = null;
  }

  function setPaused(paused) {
    state.paused = paused;
    runner.enabled = !paused;
    $('btnPause').innerHTML = paused ? '&#9654; Resume' : '&#10074;&#10074; Pause';
    setStatus(paused ? 'Paused — press Space or Resume to continue.' : 'Running.');
  }

  // Toolbar buttons.
  document.querySelectorAll('[data-tool]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var tool = btn.getAttribute('data-tool');
      setTool(state.tool === tool ? 'select' : tool);
    });
  });

  $('btnPause').addEventListener('click', function () { setPaused(!state.paused); });
  $('btnReset').addEventListener('click', resetScene);
  $('btnClear').addEventListener('click', clearSpawned);

  $('gravitySlider').addEventListener('input', function (e) {
    setGravity(parseFloat(e.target.value), state.gravityDir);
  });
  $('gravUp').addEventListener('click', function () { setGravity(state.gravityMag || state.prevGravityMag, 'up'); });
  $('gravDown').addEventListener('click', function () { setGravity(state.gravityMag || state.prevGravityMag, 'down'); });
  $('gravLeft').addEventListener('click', function () { setGravity(state.gravityMag || state.prevGravityMag, 'left'); });
  $('gravRight').addEventListener('click', function () { setGravity(state.gravityMag || state.prevGravityMag, 'right'); });
  $('gravZero').addEventListener('click', function () {
    if (state.gravityMag === 0) setGravity(state.prevGravityMag, state.gravityDir);
    else setGravity(0, state.gravityDir);
  });

  // Canvas clicks: place / explode / delete / select, depending on the tool.
  canvas.addEventListener('mousedown', function (e) {
    var p = canvasPoint(e);
    if (state.tool === 'box' || state.tool === 'ball' ||
        state.tool === 'plank' || state.tool === 'wheel') {
      spawnBody(state.tool, p.x, p.y);
    } else if (state.tool === 'explode') {
      explode(p.x, p.y);
      setStatus('Boom! Bodies within ' + EXPLODE_RADIUS + ' px were blasted away.');
    } else if (state.tool === 'delete') {
      var victim = bodyAt(p);
      if (victim) {
        deleteBody(victim);
        setStatus('Body removed.');
      } else {
        setStatus('Nothing there to delete — static walls and supports stay put.');
      }
    } else {
      selectBody(bodyAt(p));
    }
  });

  // Keyboard shortcuts.
  document.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    var k = e.key.toLowerCase();
    if (k === 'b') setTool('box');
    else if (k === 'c') setTool('ball');
    else if (k === 'p') setTool('plank');
    else if (k === 'w') setTool('wheel');
    else if (k === 'e') setTool('explode');
    else if (k === ' ') { e.preventDefault(); setPaused(!state.paused); }
    else if (k === 'r') resetScene();
    else if (k === 'escape') setTool('select');
    else if (k === 'delete' || k === 'backspace') {
      if (state.selected) {
        deleteBody(state.selected);
        setStatus('Selected body removed.');
      }
    }
  });

  // ---------------------------------------------------------------- effects
  Events.on(render, 'afterRender', function () {
    var ctx = render.context;
    // Rope from the crane anchor to the wrecking ball.
    if (wreckingBall) {
      ctx.strokeStyle = '#c9ced6';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(craneAnchor.x, craneAnchor.y);
      ctx.lineTo(wreckingBall.position.x, wreckingBall.position.y);
      ctx.stroke();
    }
    // Selected-body outline.
    if (state.selected) {
      var b = state.selected;
      ctx.save();
      ctx.translate(b.position.x, b.position.y);
      ctx.rotate(b.angle);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      var bounds = b.bounds;
      var w = bounds.max.x - bounds.min.x;
      var h = bounds.max.y - bounds.min.y;
      ctx.strokeRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8);
      ctx.restore();
    }
    // Explosion particles.
    particles = particles.filter(function (pt) { return pt.life > 0; });
    particles.forEach(function (pt) {
      pt.x += pt.vx; pt.y += pt.vy; pt.vy += 0.25; pt.life -= 0.03;
      ctx.globalAlpha = Math.max(0, pt.life);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    // Explosion flash rings.
    flashes = flashes.filter(function (f) { return f.life > 0; });
    flashes.forEach(function (f) {
      f.r += (f.maxR - f.r) * 0.18;
      f.life -= 0.05;
      ctx.globalAlpha = Math.max(0, f.life) * 0.8;
      ctx.strokeStyle = '#ffcf5c';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = Math.max(0, f.life) * 0.25;
      ctx.fillStyle = '#ffcf5c';
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  });

  // ---------------------------------------------------------------- HUD
  var frames = 0, lastFpsTime = performance.now(), fps = 60;
  function hudLoop() {
    frames++;
    var now = performance.now();
    if (now - lastFpsTime >= 500) {
      fps = Math.round(frames * 1000 / (now - lastFpsTime));
      frames = 0;
      lastFpsTime = now;
    }
    updateKnocked(false);
    $('statScore').textContent = String(state.score);
    $('statKnocked').textContent = state.knocked + ' / ' + tracked.length;
    $('statBodies').textContent = String(Composite.allBodies(engine.world).length);
    $('statFps').textContent = String(fps);
    requestAnimationFrame(hudLoop);
  }

  // ---------------------------------------------------------------- boot
  buildScene();
  setTool('select');
  applyGravity();
  syncMouseConstraint();
  hudLoop();

  // Debug / automation hooks (harmless in normal play).
  window.__game = {
    state: state,
    spawn: spawnBody,
    explode: explode,
    reset: resetScene,
    clear: clearSpawned,
    setPaused: setPaused,
    setTool: setTool,
    setGravity: setGravity,
    selectAt: function (x, y) { selectBody(bodyAt({ x: x, y: y })); },
    deleteSelected: function () { if (state.selected) deleteBody(state.selected); },
    bodyCount: function () { return Composite.allBodies(engine.world).length; },
    knocked: function () { updateKnocked(true); return state.knocked; },
    wreckingBall: function () { return wreckingBall; },
    mousePos: function () { return { x: mouse.position.x, y: mouse.position.y, button: mouse.button }; },
    dragBody: function () { return mouseConstraint.body; },
    mouseConstraintInWorld: function () {
      return engine.world.constraints.indexOf(mouseConstraint.constraint) !== -1;
    }
  };
})();
